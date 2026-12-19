"""Room-level grading tests with a controlled engine."""
import json
from pathlib import Path
import sys
import threading
import unittest
from unittest.mock import patch
import zlib

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "collection-server"))
import duo


class GradingTest(unittest.TestCase):
    def setUp(self):
        self.service = duo.DuoRooms()
        self.addCleanup(self.service.workers.shutdown)
        self.white, self.black, self.viewer = ("a"*32, "b"*32, "c"*32)
        self.code = self.service.request(None, None, "classic", self.white, {})[1]["room"]
        self.request(self.black, "join")
        self.request(self.viewer, "join")
        self.request(self.white, "move", {"move": "e2e4", "ply": 0})

    def request(self, seat, action=None, body=None, cursor=""):
        status, result = self.service.request(self.code, action, "classic", seat, body or {}, cursor)
        self.assertEqual(status, 200)
        return result

    def test_demand_deduplication_backfill_and_incremental_delivery(self):
        started, release = threading.Event(), threading.Event()

        def grade(job):
            started.set()
            release.wait(5)
            return zlib.compress(json.dumps({"playedMove": job["moves"][-1]}).encode())

        with patch.object(duo, "calculate_grade", side_effect=grade) as calculate:
            self.assertNotIn("analysis", self.request(self.white))
            self.assertNotIn("analysis", self.request(self.black, cursor="0:0"))
            self.assertEqual(self.service.request(self.code, None, "classic", "d"*32, {}, "1:0")[0], 403)
            self.assertFalse(self.service.rooms[self.code]["grading"])
            self.request(self.black, "move", {"move": "e7e5", "ply": 1})
            self.request(self.viewer, cursor="1:0")
            self.assertTrue(started.wait(2))
            self.assertEqual(self.request(self.white, cursor="1:0")["analysis"]["items"], [])
            self.assertEqual(calculate.call_count, 1)
            release.set()
            self.wait_for_idle()
            first = self.request(self.black, cursor="1:0")["analysis"]["items"]
            self.assertEqual(first, [[1, {"playedMove": "e7e5"}]])
            self.wait_for_idle()
            second = self.request(self.viewer, cursor="1:1")["analysis"]["items"]
            self.assertEqual(second, [[0, {"playedMove": "e2e4"}]])
            self.assertEqual(self.request(self.white, cursor="1:0")["analysis"]["items"], first + second)
            self.assertEqual(calculate.call_count, 2)

    def wait_for_idle(self):
        for _ in range(200):
            with self.service.lock:
                if not self.service.rooms[self.code]["grading"]:
                    return
            threading.Event().wait(.01)
        self.fail("worker did not finish")

    def test_stale_result_cannot_cross_rounds(self):
        started, release = threading.Event(), threading.Event()

        def grade(job):
            started.set()
            release.wait(5)
            return zlib.compress(b'{}')

        with patch.object(duo, "calculate_grade", side_effect=grade):
            self.request(self.white, cursor="1:0")
            self.assertTrue(started.wait(2))
            for seat in (self.white, self.black):
                self.request(seat, "rematch", {"round": 1})
            release.set()
            self.service.workers.shutdown()
            self.assertNotIn("analysis", self.request(self.viewer, cursor="1:0"))
            self.assertEqual(self.request(self.white, cursor="2:0")["analysis"]["items"], [])

    def test_engine_failure_is_bounded_and_does_not_block_play(self):
        with patch.object(duo, "calculate_grade", side_effect=ValueError) as calculate, self.assertLogs():
            self.request(self.black, cursor="1:0")
            self.wait_for_idle()
            self.assertEqual(self.request(self.white, cursor="1:0")["analysis"]["items"], [[0, None]])
            self.assertEqual(calculate.call_count, 2)
            self.request(self.black, "move", {"move": "c7c5", "ply": 1})


if __name__ == "__main__":
    unittest.main()
