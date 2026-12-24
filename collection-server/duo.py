"""Single-process room relay for the Sharpfish collection behind nginx."""
import base64
from concurrent.futures import ThreadPoolExecutor
import hashlib
import hmac
import http.server
import json
import logging
import os
import re
import secrets
import signal
import subprocess
import threading
import time
import unicodedata
import zlib
from urllib.parse import urlsplit

DUO_PATH = "/api/duo"
ROOM_CHARS = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
ROOM_CODE_LEN = 6
ROOM_PATH = re.compile(r"/api/duo/([A-Za-z0-9]{6})(?:/(join|move|info|rematch|profile|tokens|image/[0-9a-f]{16}))?")
SHORT_DUO = re.compile(r"/d/([A-Za-z0-9]{6})/?")
# UCI moves, plus Antichess king promotions (e7e8k) and Crazyhouse drops (N@f3).
# "!kind" marks an LLM Chess hallucination and "0000" its skipped turn.
MOVE = re.compile(r"[a-h][1-8][a-h][1-8][qrbnk]?(?:![a-z]{2,8})?|[PNBRQ]@[a-h][1-8]|0000")
MAX_TOKENS, DEFAULT_TOKENS = 1000, 3
SEAT = re.compile(r"[a-f0-9]{32}")
# Chess titles a player may show beside their name (FIDE plus common national/online ones).
TITLES = ("GM", "IM", "FM", "CM", "NM", "WGM", "WIM", "WFM", "WCM", "WNM", "LM")
MAX_NAME = 24
ELO_MIN = -1_000_000_000
ELO_MAX = 1_000_000_000
IMAGE = re.compile(r"data:image/jpeg;base64,([A-Za-z0-9+/]+={0,2})")
MAX_IMAGE = 12 * 1024  # characters of data URL; duo.js shrinks pictures to fit
MAX_IMAGE_SIDE = 256
MAX_BODY = 1024
MAX_PROFILE_BODY = 16 * 1024  # keep in step with client_max_body_size in nginx.conf
ROOM_TTL = 6 * 60 * 60
VIEWER_ACTIVE_TTL = 20
MAX_VIEWERS_PER_ROOM = 128


def clean_name(value):
    """A name safe to show to others, or None if it is not acceptable."""
    if not isinstance(value, str) or len(value) > 200:
        return None
    name = " ".join(unicodedata.normalize("NFC", value).split())
    # isprintable() also rejects invisible and text-direction characters.
    return name if 0 < len(name) <= MAX_NAME and name.isprintable() else None


def valid_image(value):
    """Only a small JPEG with small dimensions: it is decoded in other people's browsers."""
    if not isinstance(value, str) or len(value) > MAX_IMAGE or not (match := IMAGE.fullmatch(value)):
        return False
    try:
        data = base64.b64decode(match[1], validate=True)
    except ValueError:
        return False
    if data[:2] != b"\xff\xd8":
        return False
    at = 2
    while at + 9 <= len(data) and data[at] == 0xFF:
        marker = data[at + 1]
        if 0xC0 <= marker <= 0xCF and marker not in (0xC4, 0xC8, 0xCC):
            height, width = (int.from_bytes(data[at + i:at + i + 2], "big") for i in (5, 7))
            return 0 < height <= MAX_IMAGE_SIDE and 0 < width <= MAX_IMAGE_SIDE
        at += 2 + int.from_bytes(data[at + 2:at + 4], "big")
    return False


def calculate_grade(job):
    # Kill the whole process group on timeout, including WASM engine children.
    with subprocess.Popen(["node", "duo-grade.js"], stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, start_new_session=True) as process:
        try:
            output, _ = process.communicate(json.dumps(job).encode(), timeout=15)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGKILL)
            raise
        if process.returncode or not isinstance(json.loads(output), dict):
            raise ValueError("Invalid grading result")
        return zlib.compress(output)


class DuoRooms:
    def __init__(self):
        self.rooms = {}
        self.lock = threading.Lock()
        self.workers = ThreadPoolExecutor(max_workers=2)
        self.slots = threading.BoundedSemaphore(16)

    def _grade(self, room_id, room, results, index):
        try:
            with self.lock:
                if self.rooms.get(room_id) is not room or room["grades"] is not results:
                    return
                job = dict(variant=room["variant"], seed=room["seed"], tokens=room["tokens"],
                           moves=room["moves"][:index + 1])
            for _ in range(2):
                try:
                    grade = calculate_grade(job)
                    break
                except (OSError, ValueError, subprocess.SubprocessError):
                    logging.exception("Duo grading failed for %s ply %d", job["variant"], index + 1)
                    grade = None
            with self.lock:
                if room["grades"] is results:
                    results[index] = grade
        finally:
            with self.lock:
                if room["grades"] is results:
                    room["grading"] = False
            self.slots.release()

    def _analysis(self, room_id, room, cursor):
        # One outstanding job per round, requested only by an active subscriber.
        # Dict insertion order is completion order, independent of move order.
        results = room["grades"]
        if len(results) < len(room["moves"]) and not room["grading"] and self.slots.acquire(False):
            index = next(i for i in reversed(range(len(room["moves"]))) if i not in results)
            room["grading"] = True
            self.workers.submit(self._grade, room_id, room, results, index)
        indices = list(results)[cursor:cursor + 16]
        return {"offset": cursor, "items": [
            [i, json.loads(zlib.decompress(results[i])) if results[i] else None] for i in indices
        ]}

    def _prune(self, now):
        for expired in [key for key, room in self.rooms.items() if room["expires"] <= now]:
            del self.rooms[expired]

    @staticmethod
    def _active_viewers(room, now):
        return sum(1 for seen in room["viewers"].values() if now - seen <= VIEWER_ACTIVE_TTL)

    def _new_code(self):
        while True:
            code = "".join(secrets.choice(ROOM_CHARS) for _ in range(ROOM_CODE_LEN))
            if code not in self.rooms:
                return code

    def lookup(self, room_id):
        with self.lock:
            now = time.monotonic()
            self._prune(now)
            code = room_id.upper()
            room = self.rooms.get(code)
            if room is None:
                return None
            return {
                "room": code,
                "variant": room["variant"],
                "joined": room["b"] is not None,
                "round": room["round"],
                "viewers": self._active_viewers(room, now),
            }

    def request(self, room_id, action, variant, seat, body, grading=""):
        with self.lock:
            now = time.monotonic()
            self._prune(now)

            if not room_id:
                if not SEAT.fullmatch(seat):
                    return 400, {"error": "Invalid seat token."}
                if len(self.rooms) >= 4096:
                    return 503, {"error": "Too many active rooms. Try again later."}
                tokens = body.get("tokens", DEFAULT_TOKENS)
                if type(tokens) is not int:
                    tokens = DEFAULT_TOKENS
                room_id = self._new_code()
                self.rooms[room_id] = {
                    "w": seat,
                    "b": None,
                    "moves": [],
                    "grades": {},
                    "grading": False,
                    "expires": now + ROOM_TTL,
                    "variant": variant,
                    "seed": secrets.randbits(32),
                    # Hallucination tokens per side (LLM Chess); kept across rematches.
                    "tokens": max(0, min(MAX_TOKENS, tokens)),
                    "round": 1,
                    "rematch": set(),
                    "viewers": {},
                    "profiles": {},
                }
                return 201, self.state(room_id, self.rooms[room_id], "w", now)

            room_id = room_id.upper()
            room = self.rooms.get(room_id)
            if room is None:
                return 404, {"error": "This room expired or no longer exists."}
            if action == "info":
                return 200, {
                    "room": room_id,
                    "variant": room["variant"],
                    "joined": room["b"] is not None,
                    "round": room["round"],
                    "viewers": self._active_viewers(room, now),
                }
            if room["variant"] != variant:
                return 409, {"error": "This invite is for a different variant. Open the original invite link."}
            if not SEAT.fullmatch(seat):
                return 403, {"error": "A private seat token is required."}

            color = next((c for c in ("w", "b") if hmac.compare_digest(room[c] or "", seat)), None)
            is_viewer = color is None and seat in room["viewers"]

            if action == "join" and color is None:
                if room["b"] is None:
                    room["b"] = seat
                    color = "b"
                else:
                    if not is_viewer and len(room["viewers"]) >= MAX_VIEWERS_PER_ROOM:
                        stale = [key for key, seen in room["viewers"].items() if now - seen > VIEWER_ACTIVE_TTL]
                        for key in stale:
                            del room["viewers"][key]
                        if len(room["viewers"]) >= MAX_VIEWERS_PER_ROOM:
                            return 503, {"error": "This room has too many viewers right now."}
                    room["viewers"][seat] = now
                    color = "v"
                    is_viewer = True
            elif is_viewer:
                room["viewers"][seat] = now
                color = "v"

            if color is None:
                return 403, {"error": "This seat was not recognized."}

            if action and action.startswith("image/"):
                wanted = action.removeprefix("image/")
                for profile in room["profiles"].values():
                    if "image" in profile and self._image_id(profile["image"]) == wanted:
                        return 200, {"image": profile["image"]}
                return 404, {"error": "This picture is no longer used."}

            if action == "move":
                if color not in ("w", "b"):
                    return 403, {"error": "Viewers cannot make moves."}
                moves = room["moves"]
                move = body.get("move")
                ply = body.get("ply")
                req_round = body.get("round")
                if not isinstance(move, str) or not MOVE.fullmatch(move) or type(ply) is not int:
                    return 400, {"error": "Expected a UCI move and move count."}
                if req_round is not None and (type(req_round) is not int or req_round != room["round"]):
                    return 409, {"error": "Move belongs to a previous round."}
                if not room["b"] or ply != len(moves) or color != ("b" if ply % 2 else "w"):
                    return 409, {"error": "Move out of sync or not your turn."}
                if len(moves) >= 1024:
                    return 409, {"error": "This room reached its move limit."}
                moves.append(move)
                room["rematch"].clear()

            elif action == "profile":
                # A player's self-declared name, picture, rating and title. Kept per
                # seat, so it follows the player when a rematch swaps colors.
                if color not in ("w", "b"):
                    return 403, {"error": "Only players can edit a profile."}
                elo, title = body.get("elo"), body.get("title")
                if elo is not None and (type(elo) is not int or not ELO_MIN <= elo <= ELO_MAX):
                    return 400, {"error": f"Rating must be a whole number from {ELO_MIN} to {ELO_MAX}."}
                if title is not None and title not in TITLES:
                    return 400, {"error": "Unknown title."}
                name, image = body.get("name"), body.get("image")
                if name is not None and (name := clean_name(name)) is None:
                    return 400, {"error": f"Use a name of up to {MAX_NAME} ordinary characters."}
                if image is not None and not valid_image(image):
                    return 400, {"error": "That picture can't be used."}
                fields = (("elo", elo), ("title", title), ("name", name), ("image", image))
                profile = {key: value for key, value in fields if value is not None}
                if profile:
                    room["profiles"][seat] = profile
                else:
                    room["profiles"].pop(seat, None)

            elif action == "tokens":
                # LLM Chess: either player may change the starting tokens until
                # the round's first move, e.g. while waiting for a friend.
                if color not in ("w", "b"):
                    return 403, {"error": "Only players can change the tokens."}
                tokens = body.get("tokens")
                if type(tokens) is not int or not 0 <= tokens <= MAX_TOKENS:
                    return 400, {"error": f"Tokens must be a whole number from 0 to {MAX_TOKENS}."}
                if room["moves"]:
                    return 409, {"error": "Tokens are locked once the first move is played."}
                room["tokens"] = tokens

            elif action == "rematch":
                if color not in ("w", "b"):
                    return 403, {"error": "Only players can request a rematch."}
                if room["b"] is None:
                    return 409, {"error": "Wait for a friend to join before requesting a rematch."}
                req_round = body.get("round")
                if type(req_round) is not int:
                    return 400, {"error": "Expected the current round number."}
                if req_round != room["round"]:
                    return 409, {"error": "This rematch request is for a previous round."}
                room["rematch"].add(color)
                if room["rematch"] == {"w", "b"}:
                    room["w"], room["b"] = room["b"], room["w"]
                    room["moves"] = []
                    room["grades"] = {}
                    room["grading"] = False
                    room["rematch"].clear()
                    room["round"] += 1
                    room["seed"] = secrets.randbits(32)
                    room["expires"] = now + ROOM_TTL
                    color = "b" if color == "w" else "w"

            state = self.state(room_id, room, color, now)
            if action is None and re.fullmatch(r"[0-9]{1,10}:[0-9]{1,4}", grading):
                requested_round, cursor = map(int, grading.split(":"))
                if requested_round == room["round"] and cursor <= len(room["grades"]):
                    state["analysis"] = self._analysis(room_id, room, cursor)
            return 200, state

    @staticmethod
    def _image_id(image):
        return hashlib.sha256(image.encode()).hexdigest()[:16]

    @classmethod
    def _public_profile(cls, profile):
        # The state is polled every second, so it names the picture instead of
        # carrying it; clients fetch each one once from /image/<id>.
        if "image" not in profile:
            return dict(profile)
        return {**profile, "image": cls._image_id(profile["image"])}

    @classmethod
    def state(cls, room_id, room, color, now):
        return {
            "room": room_id,
            "color": color,
            "role": "viewer" if color == "v" else "player",
            "joined": room["b"] is not None,
            "variant": room["variant"],
            "seed": room["seed"],
            "tokens": room["tokens"],
            "round": room["round"],
            "rematch": sorted(room["rematch"]),
            "viewers": cls._active_viewers(room, now),
            "moves": room["moves"][:],
            "profiles": {c: cls._public_profile(room["profiles"][room[c]]) for c in ("w", "b")
                         if room[c] and room[c] in room["profiles"]},
        }


class Handler(http.server.BaseHTTPRequestHandler):
    duo = DuoRooms()

    def do_GET(self):
        if not self.handle_duo():
            self.send_json(404, {"error": "Unknown Duo endpoint."})

    def do_HEAD(self):
        if not self.handle_short_redirect(head_only=True):
            self.send_response(405)
            self.send_header("Content-Length", "0")
            self.end_headers()

    do_POST = do_GET

    def handle_short_redirect(self, head_only=False):
        path = urlsplit(self.path).path
        match = SHORT_DUO.fullmatch(path)
        if not match:
            return False
        if self.command not in ("GET", "HEAD"):
            self.send_json(405, {"error": "Method not allowed."})
            return True
        code = match[1].upper()
        info = self.duo.lookup(code)
        target = f"/variants/{info['variant']}/#d={code}" if info else f"/variants/classic/#d={code}"
        self.send_response(302)
        self.send_header("Location", target)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", "0")
        self.end_headers()
        return True

    def handle_duo(self):
        if self.handle_short_redirect():
            return True
        path = urlsplit(self.path).path
        if path != DUO_PATH and not path.startswith(DUO_PATH + "/"):
            return False
        match = ROOM_PATH.fullmatch(path)
        if path != DUO_PATH and not match:
            self.send_json(404, {"error": "Unknown Duo endpoint."})
            return True
        room_id, action = match.groups() if match else (None, None)
        if match and (self.command == "POST") != (action in ("join", "move", "rematch", "profile", "tokens")):
            self.send_json(405, {"error": "Method not allowed."})
            return True
        body = {}
        if self.command == "POST":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                limit = MAX_PROFILE_BODY if action == "profile" else MAX_BODY
                if not 0 < length <= limit or self.headers.get_content_type() != "application/json":
                    raise ValueError
                body = json.loads(self.rfile.read(length))
                if not isinstance(body, dict):
                    raise ValueError
            except ValueError:
                self.send_json(400, {"error": "Expected a small JSON object."})
                return True
        variant = self.headers.get("X-Duo-Variant", "classic")
        if variant not in self.variant_sites:
            self.send_json(404, {"error": "This variant is not served here."})
            return True
        if path == DUO_PATH and self.command == "GET":
            capabilities = {"duo": True, "variants": list(self.variant_sites)}
            self.send_json(200, capabilities)
            return True
        self.send_json(*self.duo.request(room_id, action, variant,
                                        self.headers.get("X-Duo-Seat", ""), body,
                                        self.headers.get("X-Duo-Grades", "")))
        return True

    def send_json(self, status, data):
        payload = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(payload)


if __name__ == "__main__":
    with open("build-info.json", encoding="utf-8") as manifest:
        Handler.variant_sites = [entry["slug"] for entry in json.load(manifest)["variants"]]
    with http.server.ThreadingHTTPServer(("", 8080), Handler) as server:
        server.serve_forever()
