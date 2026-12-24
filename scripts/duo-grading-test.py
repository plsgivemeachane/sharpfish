"""Room-level grading tests with a controlled engine."""
import base64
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


class VariantMoveFormatTest(unittest.TestCase):
    def test_server_accepts_drops_and_king_promotions_only_in_uci_shape(self):
        for move in ("e2e4", "e7e8q", "e7e8k", "P@e4", "N@f3", "Q@h8"):
            self.assertTrue(duo.MOVE.fullmatch(move), move)
        for move in ("K@e4", "p@e4", "P@e9", "e7e8x", "e2e4k5", "@e4", "P@"):
            self.assertFalse(duo.MOVE.fullmatch(move), move)

    def test_crazyhouse_drop_is_relayed_to_the_opponent(self):
        service = duo.DuoRooms()
        self.addCleanup(service.workers.shutdown)
        white, black = "a"*32, "b"*32
        code = service.request(None, None, "crazyhouse", white, {})[1]["room"]
        self.assertEqual(service.request(code, "join", "crazyhouse", black, {})[0], 200)
        with patch.object(duo, "calculate_grade", return_value=None):
            for ply, (seat, move) in enumerate([(white, "e2e4"), (black, "d7d5"), (white, "e4d5"), (black, "g8f6"), (white, "P@e4")]):
                status, result = service.request(code, "move", "crazyhouse", seat, {"move": move, "ply": ply})
                self.assertEqual(status, 200, result)
        self.assertEqual(service.request(code, None, "crazyhouse", black, {})[1]["moves"][-1], "P@e4")


class ProfileTest(unittest.TestCase):
    def test_players_set_rating_and_title_that_follow_them_across_rematch(self):
        service = duo.DuoRooms()
        self.addCleanup(service.workers.shutdown)
        white, black, viewer = "a"*32, "b"*32, "c"*32
        code = service.request(None, None, "classic", white, {})[1]["room"]
        service.request(code, "join", "classic", black, {})
        service.request(code, "join", "classic", viewer, {})
        status, state = service.request(code, "profile", "classic", white, {"elo": 2450, "title": "IM"})
        self.assertEqual((status, state["profiles"]), (200, {"w": {"elo": 2450, "title": "IM"}}))
        self.assertEqual(service.request(code, "profile", "classic", viewer, {"elo": 1500})[0], 403)
        for bad in ({"elo": -1_000_000_001}, {"elo": 1_000_000_001}, {"elo": 12.5}, {"elo": "2000"}, {"elo": True}, {"title": "XX"}):
            self.assertEqual(service.request(code, "profile", "classic", black, bad)[0], 400, bad)
        for edge in (-1_000_000_000, 0, 1_000_000_000):
            edge_status, edge_state = service.request(code, "profile", "classic", black, {"elo": edge})
            self.assertEqual((edge_status, edge_state["profiles"]["b"]), (200, {"elo": edge}))
        service.request(code, "profile", "classic", black, {"elo": 1800})
        self.assertEqual(service.request(code, None, "classic", viewer, {})[1]["profiles"],
                         {"w": {"elo": 2450, "title": "IM"}, "b": {"elo": 1800}})
        for seat in (white, black):
            service.request(code, "rematch", "classic", seat, {"round": 1})
        self.assertEqual(service.request(code, None, "classic", viewer, {})[1]["profiles"],
                         {"w": {"elo": 1800}, "b": {"elo": 2450, "title": "IM"}})
        service.request(code, "profile", "classic", white, {})  # the first host now plays Black
        self.assertEqual(service.request(code, None, "classic", viewer, {})[1]["profiles"], {"w": {"elo": 1800}})

    def test_names_and_pictures_are_checked_and_pictures_fetched_once(self):
        service = duo.DuoRooms()
        self.addCleanup(service.workers.shutdown)
        white, viewer = "a"*32, "c"*32
        code = service.request(None, None, "classic", white, {})[1]["room"]
        service.request(code, "join", "classic", "b"*32, {})
        service.request(code, "join", "classic", viewer, {})

        def jpeg(width, height, padding=0):
            frame = b"\xff\xc0\x00\x0b\x08" + height.to_bytes(2, "big") + width.to_bytes(2, "big") + b"\x01\x01\x11\x00"
            data = b"\xff\xd8\xff\xe0\x00\x04ab" + frame + b"\0"*padding + b"\xff\xd9"
            return "data:image/jpeg;base64," + base64.b64encode(data).decode()

        image = jpeg(96, 96)
        status, state = service.request(code, "profile", "classic", white, {"name": "  Nguyễn   An ", "image": image})
        self.assertEqual((status, state["profiles"]["w"]["name"]), (200, "Nguyễn An"))
        picture = state["profiles"]["w"]["image"]
        self.assertRegex(picture, "^[0-9a-f]{16}$")
        self.assertTrue(duo.ROOM_PATH.fullmatch(f"/api/duo/{code}/image/{picture}"))
        self.assertEqual(service.request(code, "image/" + picture, "classic", viewer, {}), (200, {"image": image}))
        self.assertEqual(service.request(code, "image/" + "0"*16, "classic", viewer, {})[0], 404)
        self.assertEqual(service.request(code, "image/" + picture, "classic", "d"*32, {})[0], 403)
        for bad in ({"name": ""}, {"name": "x"*25}, {"name": "a\u202eb"}, {"name": 5}, {"image": 5},
                    {"image": "https://example.com/a.jpg"}, {"image": "data:image/svg+xml;base64,PHN2Zz4="},
                    {"image": "data:image/jpeg;base64,PHN2Zz4="}, {"image": "data:image/jpeg;base64,abc"},
                    {"image": jpeg(60000, 60000)}, {"image": jpeg(96, 0)}, {"image": jpeg(96, 96, 12000)}):
            self.assertEqual(service.request(code, "profile", "classic", white, bad)[0], 400, bad)
        self.assertEqual(service.request(code, None, "classic", viewer, {})[1]["profiles"]["w"]["image"], picture)


if __name__ == "__main__":
    unittest.main()
