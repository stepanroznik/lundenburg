"""Runs the elastic MPEG-TS block inside real GNU Radio flowgraphs.

Skipped where GNU Radio is not installed (the PC). Never opens the HackRF:
the transmitter chain is terminated with a null sink.

Each flowgraph runs in a child process with a hard timeout. A Python block
that GNU Radio calls after it was garbage-collected hangs the scheduler or
segfaults, which would otherwise freeze or kill the whole test run.
"""
import gc
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import unittest

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
HAVE_GNURADIO = all(importlib.util.find_spec(name) is not None for name in ("gnuradio", "numpy", "pmt"))
CHILD_TIMEOUT_SECONDS = 30


def programme_packet(number):
    return bytes([0x47, 0x01, 0x00, 0x10]) + number.to_bytes(4, "big") + bytes(180)


def feed_fifo(path, packets, hold=None, chunk_packets=64):
    """Write packets into a FIFO from a background thread, then close it.

    With `hold`, the FIFO stays open (the block keeps running on null
    packets) until the event is set or five seconds pass.
    """
    def writer():
        descriptor = os.open(path, os.O_WRONLY)
        try:
            for start in range(0, len(packets), chunk_packets * 188):
                os.write(descriptor, packets[start:start + chunk_packets * 188])
            if hold is not None:
                hold.wait(5)
        finally:
            os.close(descriptor)
    thread = threading.Thread(target=writer, daemon=True)
    thread.start()
    return thread


def churn_allocator():
    """Reuse freed memory the way the production crash did (Thread objects)."""
    gc.collect()
    return [threading.Thread(target=print) for _ in range(200)]


# Child-process scenarios ---------------------------------------------------

def scenario_block(fifo):
    """lkp_elastic_ts -> vector sink: packets pass unchanged and reports run."""
    from gnuradio import blocks, gr
    import transmit
    from elastic_ts import PACKET_SIZE, is_null

    reported = threading.Event()

    def capture(level, message, **fields):
        if message == "DVB-T elastic buffer":
            reported.set()
    transmit.log = capture

    class Graph(gr.top_block):
        def __init__(graph):
            super().__init__("elastic block test", catch_exceptions=True)
            source = transmit.ElasticFifoSource(fifo, 100, report_seconds=0.05)
            graph.sink = blocks.vector_sink_b()
            graph.connect(source, graph.sink)
            graph.source = source  # GNU Radio does not own Python blocks

    count = 3000
    writer = feed_fifo(fifo, b"".join(programme_packet(number) for number in range(count)), hold=reported)
    graph = Graph()
    junk = churn_allocator()
    graph.start()
    graph.wait()
    writer.join(5)
    del junk
    output = bytes(graph.sink.data())
    numbers = [int.from_bytes(output[offset + 4:offset + 8], "big")
               for offset in range(0, len(output), PACKET_SIZE)
               if not is_null(output[offset:offset + PACKET_SIZE])]
    return {"aligned": len(output) % PACKET_SIZE == 0, "inOrder": numbers == list(range(count)),
            "reported": reported.is_set()}


def scenario_transmitter(fifo):
    """The production Transmitter chain with a null sink instead of the HackRF.

    Only the top block is referenced from here, exactly as main() does. Kept
    short because the modulator runs unthrottled.
    """
    from gnuradio import blocks, gr
    import transmit
    from elastic_ts import NULL_PACKET

    transmit.log = lambda *args, **fields: None
    packets = NULL_PACKET * 200 + b"".join(programme_packet(number) for number in range(400))
    writer = feed_fifo(fifo, packets)
    sink = blocks.null_sink(gr.sizeof_gr_complex)
    flowgraph = transmit.Transmitter(fifo, 618e6, 0, 0.8, 0, elastic_target_ms=100, sink=sink)
    junk = churn_allocator()
    flowgraph.start()
    flowgraph.wait()
    writer.join(5)
    del junk
    return {"packets": len(packets) // 188, "samples": sink.nitems_read(0)}


SCENARIOS = {"block": scenario_block, "transmitter": scenario_transmitter}


@unittest.skipUnless(HAVE_GNURADIO, "GNU Radio is not installed")
class ElasticBlockFlowgraphTest(unittest.TestCase):
    def run_scenario(self, name):
        with tempfile.TemporaryDirectory() as directory:
            fifo = os.path.join(directory, "ts.fifo")
            os.mkfifo(fifo)
            try:
                child = subprocess.run([sys.executable, __file__, name, fifo], capture_output=True,
                                       text=True, timeout=CHILD_TIMEOUT_SECONDS)
            except subprocess.TimeoutExpired as error:
                stderr = error.stderr.decode(errors="replace") if isinstance(error.stderr, bytes) else (error.stderr or "")
                self.fail(f"{name} flowgraph did not finish within {CHILD_TIMEOUT_SECONDS} s:\n{stderr[-2000:]}")
        self.assertEqual(child.returncode, 0, f"{name} flowgraph failed:\n{child.stderr[-2000:]}")
        self.assertNotIn("thread_body_wrapper", child.stderr)
        return json.loads(child.stdout.strip().splitlines()[-1])

    def test_elastic_block_passes_packets_and_reports(self):
        result = self.run_scenario("block")
        self.assertEqual(result, {"aligned": True, "inOrder": True, "reported": True})

    def test_transmitter_chain_keeps_elastic_block_alive(self):
        result = self.run_scenario("transmitter")
        self.assertGreater(result["samples"], 0)


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] in SCENARIOS:
        sys.path.insert(0, str(SCRIPTS))
        print(json.dumps(SCENARIOS[sys.argv[1]](sys.argv[2])), flush=True)
    else:
        unittest.main()
