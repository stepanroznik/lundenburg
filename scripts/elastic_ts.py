"""Elastic MPEG-TS buffer between the paced playout FIFO and the RF modulator.

Playout paces the transport stream on the Pi's clock. The HackRF consumes it on
its own crystal, which can differ by tens of ppm. Without adaptation, a faster
HackRF slowly drains every buffer and then underruns, which drops the RF signal
for a moment. A slower HackRF lets latency grow without limit.

This buffer is read by the modulator, so the HackRF clock sets the pace. It
keeps a small target backlog by inserting null packets when the backlog runs
low and removing input null packets when it grows. Programme packets are never
removed, reordered or changed. PCR values are not rewritten: average PCR
arrival keeps following the content clock, and each adjustment moves arrival by
one packet, so adjustments stay far below what a TV would notice.

The target is a reserve against pauses in playout. After a pause, playout sends
what it owes faster than real time, which refills the reserve without touching
the clock. If a pause outlasts the reserve, null packets keep the carrier on air
and content resumes as soon as a little is buffered again. Waiting for the whole
reserve would turn a short hiccup into a freeze as long as the reserve.

The module has no GNU Radio dependency so it can be tested on any machine.
"""

import math
import threading
import time

PACKET_SIZE = 188
SYNC_BYTE = 0x47
NULL_PID = 0x1FFF
NULL_PACKET = bytes([SYNC_BYTE, 0x1F, 0xFF, 0x10]) + bytes([0xFF] * (PACKET_SIZE - 4))


def dvbt_transport_bitrate(bandwidth_hz=8_000_000, carriers=1512, bits_per_symbol=2,
                           code_rate=0.5, guard_interval=0.25):
    """Useful MPEG-TS bitrate for a non-hierarchical DVB-T 2k/8k channel."""
    useful_symbol_seconds = 2048 / (bandwidth_hz * 8 / 7)
    return carriers * bits_per_symbol * code_rate * 188 / 204 / (useful_symbol_seconds * (1 + guard_interval))


def is_null(packet):
    return ((packet[1] & 0x1F) << 8 | packet[2]) == NULL_PID


class ElasticTransportBuffer:
    """Thread-safe packet backlog; one writer thread and one modulator reader."""

    def __init__(self, packet_rate, target_seconds=3.0, max_seconds=6.0, deadband_seconds=0.05,
                 correction_seconds=20.0, smoothing_seconds=5.0, max_adjust_per_second=2.0, resume_seconds=0.25,
                 clock=time.monotonic):
        if packet_rate <= 0 or not 0 < target_seconds < max_seconds:
            raise ValueError("invalid elastic buffer configuration")
        self.target = target_seconds * packet_rate
        self.maximum = max(int(max_seconds * packet_rate), int(self.target) + 1)
        self.resume = min(self.target, resume_seconds * packet_rate)
        self.started = False
        self.deadband = deadband_seconds * packet_rate
        self.correction_seconds = correction_seconds
        self.smoothing_seconds = smoothing_seconds
        self.max_adjust = max_adjust_per_second
        self.packet_rate = packet_rate
        self.clock = clock
        self.condition = threading.Condition()
        self.data = bytearray()
        self.pending = bytearray()
        self.closed = False
        self.primed = False
        self.level_estimate = 0.0
        self.last_update = None
        self.insert_budget = 0.0
        self.drop_budget = 0.0
        self.stats = {"inserted": 0, "dropped": 0, "underrunPackets": 0, "underruns": 0,
                      "primingPackets": 0, "discardedBytes": 0}

    # Writer side -----------------------------------------------------------

    def write(self, chunk, timeout=None):
        """Append input; blocks while the backlog is at its ceiling (backpressure)."""
        with self.condition:
            self.pending += chunk
            packets = self._aligned_packets()
            deadline = None if timeout is None else self.clock() + timeout
            while len(self.data) // PACKET_SIZE >= self.maximum and not self.closed:
                remaining = None if deadline is None else deadline - self.clock()
                if remaining is not None and remaining <= 0:
                    break
                self.condition.wait(remaining)
            if not self.closed:
                self.data += packets

    def close(self):
        with self.condition:
            self.closed = True
            self.condition.notify_all()

    def _aligned_packets(self):
        pending = self.pending
        usable = len(pending) - len(pending) % PACKET_SIZE
        if usable and pending[0] == SYNC_BYTE and pending[0:usable:PACKET_SIZE].count(SYNC_BYTE) == usable // PACKET_SIZE:
            packets = bytes(pending[:usable])
            del pending[:usable]
            return packets
        # Rare path: resynchronise on two consecutive sync bytes.
        output = bytearray()
        while len(pending) >= PACKET_SIZE:
            if pending[0] == SYNC_BYTE and (len(pending) < 2 * PACKET_SIZE or pending[PACKET_SIZE] == SYNC_BYTE):
                output += pending[:PACKET_SIZE]
                del pending[:PACKET_SIZE]
                continue
            next_sync = pending.find(bytes([SYNC_BYTE]), 1)
            discard = len(pending) if next_sync < 0 else next_sync
            self.stats["discardedBytes"] += discard
            del pending[:discard]
        return bytes(output)

    # Modulator side --------------------------------------------------------

    def level_packets(self):
        with self.condition:
            return len(self.data) // PACKET_SIZE

    def read(self, packets):
        """Return exactly `packets` whole packets, or None after input ended and drained."""
        with self.condition:
            available = len(self.data) // PACKET_SIZE
            if self.closed and available == 0:
                return None
            self._update_control(available)
            if not self.primed:
                if available >= (self.resume if self.started else self.target) or (self.closed and available):
                    self.primed = self.started = True
                    self.level_estimate = float(available)
                    self.insert_budget = self.drop_budget = 0.0
                else:
                    self.stats["primingPackets"] += packets
                    return NULL_PACKET * packets
            output = bytearray()
            remaining = packets
            consumed = 0
            while remaining:
                if self.insert_budget >= 1:
                    output += NULL_PACKET
                    self.insert_budget -= 1
                    self.stats["inserted"] += 1
                    remaining -= 1
                    continue
                offset = consumed * PACKET_SIZE
                if offset >= len(self.data):
                    break
                if self.drop_budget >= 1:
                    packet = self.data[offset:offset + PACKET_SIZE]
                    consumed += 1
                    if is_null(packet):
                        self.drop_budget -= 1
                        self.stats["dropped"] += 1
                    else:
                        output += packet
                        remaining -= 1
                    continue
                count = min(remaining, len(self.data) // PACKET_SIZE - consumed)
                output += self.data[offset:offset + count * PACKET_SIZE]
                consumed += count
                remaining -= count
            del self.data[:consumed * PACKET_SIZE]
            if remaining:
                # True underrun: keep the carrier valid and wait for a small
                # cushion before content resumes, instead of many tiny gaps.
                output += NULL_PACKET * remaining
                self.stats["underrunPackets"] += remaining
                self.stats["underruns"] += 1
                if not self.closed:
                    self.primed = False
            self.condition.notify_all()
            return bytes(output)

    def _update_control(self, level):
        now = self.clock()
        elapsed = 0.0 if self.last_update is None else max(0.0, now - self.last_update)
        self.last_update = now
        if not self.primed:
            return
        alpha = 1 - math.exp(-elapsed / self.smoothing_seconds) if self.smoothing_seconds > 0 else 1.0
        self.level_estimate += alpha * (level - self.level_estimate)
        error = self.level_estimate - self.target
        excess = abs(error) - self.deadband
        rate = min(self.max_adjust, excess / self.correction_seconds) if excess > 0 else 0.0
        cap = max(1.0, rate)
        if error > 0:
            self.insert_budget = 0.0
            self.drop_budget = min(cap, self.drop_budget + rate * elapsed)
        else:
            self.drop_budget = 0.0
            self.insert_budget = min(cap, self.insert_budget + rate * elapsed)

    def snapshot(self):
        with self.condition:
            level = len(self.data) // PACKET_SIZE
            return {"levelMs": round(level * 1000 / self.packet_rate),
                    "targetMs": round(self.target * 1000 / self.packet_rate),
                    "primed": self.primed, **self.stats}
