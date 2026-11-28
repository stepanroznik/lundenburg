import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location(
    "elastic_ts", Path(__file__).resolve().parents[1] / "scripts/elastic_ts.py"
)
elastic = importlib.util.module_from_spec(spec)
spec.loader.exec_module(elastic)

RATE = elastic.dvbt_transport_bitrate() / (8 * elastic.PACKET_SIZE)


class Clock:
    def __init__(self):
        self.now = 0.0

    def __call__(self):
        return self.now


def programme_packet(number):
    """A content packet carrying its sequence number; PID 0x100."""
    return bytes([0x47, 0x01, 0x00, 0x10]) + number.to_bytes(4, "big") + bytes(180)


class Source:
    """Playout-like input: every sixth packet is stuffing, as with CBR muxing."""

    def __init__(self):
        self.count = 0
        self.programme = 0

    def packets(self, count):
        output = bytearray()
        for _ in range(count):
            if self.count % 6 == 5:
                output += elastic.NULL_PACKET
            else:
                output += programme_packet(self.programme)
                self.programme += 1
            self.count += 1
        return bytes(output)


def programme_numbers(data):
    numbers = []
    for offset in range(0, len(data), elastic.PACKET_SIZE):
        packet = data[offset:offset + elastic.PACKET_SIZE]
        assert packet[0] == 0x47
        if not elastic.is_null(packet):
            numbers.append(int.from_bytes(packet[4:8], "big"))
    return numbers


def simulate(buffer, clock, source, input_rate, output_rate, seconds, step=0.02):
    """Write at the Pi rate and read at the modulator rate, in fractional packets."""
    owed_in = owed_out = 0.0
    output = bytearray()
    levels = []
    for _ in range(int(seconds / step)):
        clock.now += step
        owed_in += input_rate * step
        owed_out += output_rate * step
        if int(owed_in):
            buffer.write(source.packets(int(owed_in)))
            owed_in -= int(owed_in)
        if int(owed_out):
            output += buffer.read(int(owed_out))
            owed_out -= int(owed_out)
        levels.append(buffer.level_packets())
    return bytes(output), levels


class ElasticTransportBufferTest(unittest.TestCase):
    def test_dvbt_rate_matches_configured_mux_rate(self):
        self.assertAlmostEqual(elastic.dvbt_transport_bitrate(), 4_976_470.588, places=2)

    def check_drift(self, ppm):
        clock = Clock()
        buffer = elastic.ElasticTransportBuffer(RATE, clock=clock)
        source = Source()
        output, levels = simulate(buffer, clock, source, RATE, RATE * (1 + ppm / 1e6), 1800)
        numbers = programme_numbers(output)
        # Every programme packet arrives once, in order; none are rewritten.
        self.assertEqual(numbers, list(range(len(numbers))))
        stats = buffer.snapshot()
        self.assertEqual(stats["underruns"], 0)
        late = levels[len(levels) // 2:]
        self.assertLess(max(abs(level - buffer.target) for level in late), 0.15 * RATE)
        return stats

    def test_faster_modulator_receives_inserted_nulls_instead_of_underruns(self):
        stats = self.check_drift(100)
        self.assertGreater(stats["inserted"], 0)
        self.assertEqual(stats["dropped"], 0)

    def test_slower_modulator_removes_only_stuffing_and_keeps_latency_bounded(self):
        stats = self.check_drift(-100)
        self.assertGreater(stats["dropped"], 0)
        self.assertEqual(stats["inserted"], 0)

    def test_stall_pads_with_nulls_then_refills_before_content_resumes(self):
        clock = Clock()
        buffer = elastic.ElasticTransportBuffer(RATE, clock=clock)
        source = Source()
        simulate(buffer, clock, source, RATE, RATE, 30)
        before = buffer.snapshot()["primingPackets"]
        stalled, _ = simulate(buffer, clock, source, 0, RATE, 2)
        self.assertGreater(buffer.snapshot()["underruns"], 0)
        self.assertEqual(len(stalled) % elastic.PACKET_SIZE, 0)
        output, _ = simulate(buffer, clock, source, RATE, RATE, 60)
        self.assertGreater(buffer.snapshot()["primingPackets"], before)
        self.assertTrue(programme_numbers(output))
        self.assertEqual(buffer.snapshot()["underruns"], 1)

    def test_startup_sends_valid_null_packets_until_the_target_is_buffered(self):
        clock = Clock()
        buffer = elastic.ElasticTransportBuffer(RATE, clock=clock)
        first = buffer.read(10)
        self.assertEqual(first, elastic.NULL_PACKET * 10)
        buffer.write(Source().packets(int(buffer.target) + 1))
        self.assertTrue(programme_numbers(buffer.read(10)))

    def test_misaligned_input_is_resynchronised(self):
        clock = Clock()
        buffer = elastic.ElasticTransportBuffer(RATE, target_seconds=0.001, clock=clock)
        buffer.write(b"\x00\x01garbage" + Source().packets(20))
        self.assertEqual(buffer.snapshot()["discardedBytes"], 9)
        self.assertEqual(programme_numbers(buffer.read(20)), list(range(17)))

    def test_end_of_input_drains_then_finishes(self):
        clock = Clock()
        buffer = elastic.ElasticTransportBuffer(RATE, clock=clock)
        buffer.write(Source().packets(5))
        buffer.close()
        self.assertEqual(len(buffer.read(5)), 5 * elastic.PACKET_SIZE)
        self.assertIsNone(buffer.read(5))

    def test_full_buffer_applies_backpressure(self):
        clock = Clock()
        buffer = elastic.ElasticTransportBuffer(RATE, target_seconds=0.001, max_seconds=0.002, clock=clock)
        buffer.write(Source().packets(buffer.maximum))
        clock.now += 1
        buffer.write(Source().packets(1), timeout=0)  # returns without waiting forever
        self.assertLessEqual(buffer.level_packets(), buffer.maximum + 1)


if __name__ == "__main__":
    unittest.main()
