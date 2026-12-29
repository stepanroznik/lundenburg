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

    def playout(self, events, seconds, burst=1.3, step=0.02):
        """Playout on a fixed clock: after a pause it sends what it owes at `burst` times real time.

        `events` are (at, duration) pauses. Returns freezes and the slowest and
        fastest programme clock a TV sees, over one second, outside freezes.
        """
        clock = Clock()
        buffer = elastic.ElasticTransportBuffer(RATE, clock=clock)
        source = Source()
        owed_in = owed_out = 0.0
        freezes, silent, levels, output, played = [], 0, [], [], False
        for _ in range(int(seconds / step)):
            clock.now += step
            owed_in += RATE * step
            owed_out += RATE * step
            if not any(at <= clock.now < at + length for at, length in events):
                send = min(int(owed_in), int(RATE * step * burst) + 1)
                buffer.write(source.packets(send))
                owed_in -= send
            adjusted = buffer.stats["inserted"] - buffer.stats["dropped"]
            waiting = buffer.stats["primingPackets"] + buffer.stats["underrunPackets"]
            count = int(owed_out)
            data = buffer.read(count)
            owed_out -= count
            if buffer.stats["primingPackets"] + buffer.stats["underrunPackets"] > waiting:
                silent += step if played else 0
            else:
                played = True
                if silent:
                    freezes.append(round(silent, 2))
                silent = 0
            output.append(buffer.stats["inserted"] - buffer.stats["dropped"] - adjusted)
            levels.append(buffer.level_packets() / RATE)
        window = int(1 / step)
        rates = [sum(output[i:i + window]) / RATE for i in range(0, len(output) - window, window)]
        return freezes, levels, max(abs(rate) for rate in rates), buffer.snapshot()

    def test_a_slow_transmitter_start_settles_at_the_target(self):
        for opening in (0, 4, 9):
            clock = Clock()
            buffer = elastic.ElasticTransportBuffer(RATE, clock=clock)
            source = Source()
            # The modulator fills its own buffers, then waits for the HackRF.
            buffer.read(1000)
            for _ in range(int((3.5 + opening) / 0.02)):
                clock.now += 0.02
                buffer.write(source.packets(int(RATE * 0.02)), timeout=0)
                if clock.now > 3.2:
                    if not buffer.primed:
                        buffer.read(1)
            self.assertLessEqual(buffer.level_packets(), buffer.maximum + 1)
            output, levels = simulate(buffer, clock, source, RATE, RATE, 60)
            stats = buffer.snapshot()
            self.assertAlmostEqual(levels[-1] / RATE, 3, delta=0.3, msg=opening)
            self.assertEqual(stats["underruns"], 0)
            numbers = programme_numbers(output)
            jumps = [index for index in range(1, len(numbers)) if numbers[index] != numbers[index - 1] + 1]
            self.assertLessEqual(len(jumps), 1)
            self.assertTrue(all(index < 11 * RATE for index in jumps), "only shortly after the start")

    def test_pauses_shorter_than_the_reserve_are_invisible(self):
        for length in (0.5, 1, 2):
            freezes, levels, clock_error, stats = self.playout([(30, length)], 90)
            self.assertEqual((freezes, stats["underruns"]), ([], 0), length)
            self.assertAlmostEqual(levels[-1], 3, delta=0.15)
            self.assertLess(clock_error, 0.001, "the programme clock must stay steady while the reserve refills")

    def test_a_pause_longer_than_the_reserve_freezes_only_for_the_rest(self):
        freezes, levels, clock_error, stats = self.playout([(30, 4)], 90)
        self.assertEqual(stats["underruns"], 1)
        self.assertEqual(len(freezes), 1)
        self.assertLess(freezes[0], 1.4)
        self.assertLess(clock_error, 0.001)
        self.assertGreater(levels[-1], 2.8, "the reserve is back")

    def test_long_pauses_do_not_add_up(self):
        one = self.playout([(30, 4)], 90)[1][-1]
        freezes, levels, clock_error, stats = self.playout([(30, 4), (200, 4), (400, 4)], 600)
        self.assertLess(freezes[0], 1.4)
        self.assertLess(sum(freezes[1:]), 0.3, "the larger reserve hides nearly all of the next ones")
        self.assertLess(max(levels), one + 0.1)
        self.assertLess(clock_error, 0.001)

    def test_the_surplus_is_cut_at_a_full_picture(self):
        clock = Clock()
        buffer = elastic.ElasticTransportBuffer(RATE, clock=clock)
        key = bytes([0x47, 0x41, 0x00, 0x30, 7, 0x50]) + bytes(6) + b"\x00\x00\x01\xe0" + bytes(172)
        self.assertEqual(len(key), elastic.PACKET_SIZE)
        self.assertTrue(elastic.starts_picture(key))
        self.assertFalse(elastic.starts_picture(programme_packet(1)))
        gop = int(2 * RATE)
        stream = b"".join(key if number % gop == 0 else programme_packet(number) for number in range(int(9 * RATE)))
        buffer.write(stream)
        buffer.read(100)
        clock.now += 11
        first = buffer.read(1)
        self.assertTrue(elastic.starts_picture(first), "the picture starts at once")
        level = buffer.snapshot()
        self.assertGreaterEqual(level["levelMs"], 2990)
        self.assertLess(level["levelMs"], 5010)
        self.assertLessEqual(level["lowestMs"], level["levelMs"])
        self.assertEqual(buffer.snapshot()["settledPackets"], level["settledPackets"])

    def test_many_joins_do_not_wear_the_reserve_down(self):
        joins = [(20 + 30 * number, 0.2) for number in range(100)]
        freezes, levels, _, stats = self.playout(joins, 3060)
        self.assertEqual((freezes, stats["underruns"]), ([], 0))
        self.assertGreater(min(levels[len(levels) // 2:]), 2.6)

    def test_a_hiccup_right_after_an_underrun_does_not_wait_for_the_whole_reserve(self):
        clock = Clock()
        buffer = elastic.ElasticTransportBuffer(RATE, clock=clock)
        source = Source()
        simulate(buffer, clock, source, RATE, RATE, 10)
        simulate(buffer, clock, source, 0, RATE, 3.5)
        before = buffer.snapshot()["primingPackets"]
        simulate(buffer, clock, source, RATE, RATE, 10)
        self.assertLess((buffer.snapshot()["primingPackets"] - before) / RATE, 0.3)

    def test_stall_pads_with_nulls_then_refills_before_content_resumes(self):
        clock = Clock()
        buffer = elastic.ElasticTransportBuffer(RATE, clock=clock)
        source = Source()
        simulate(buffer, clock, source, RATE, RATE, 30)
        before = buffer.snapshot()["primingPackets"]
        stalled, _ = simulate(buffer, clock, source, 0, RATE, 4)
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
