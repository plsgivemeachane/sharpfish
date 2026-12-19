"""Single-process room relay for the Sharpfish collection behind nginx."""
import hmac
import http.server
import json
import re
import secrets
import threading
import time
from urllib.parse import urlsplit

DUO_PATH = "/api/duo"
ROOM_CHARS = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
ROOM_CODE_LEN = 6
ROOM_PATH = re.compile(r"/api/duo/([A-Za-z0-9]{6})(?:/(join|move|info))?")
SHORT_DUO = re.compile(r"/d/([A-Za-z0-9]{6})/?")
MOVE = re.compile(r"[a-h][1-8][a-h][1-8][qrbn]?")
SEAT = re.compile(r"[a-f0-9]{32}")
ROOM_TTL = 6 * 60 * 60


class DuoRooms:
    def __init__(self):
        self.rooms = {}
        self.lock = threading.Lock()

    def _prune(self, now):
        for expired in [key for key, room in self.rooms.items() if room["expires"] <= now]:
            del self.rooms[expired]

    def _new_code(self):
        while True:
            code = "".join(secrets.choice(ROOM_CHARS) for _ in range(ROOM_CODE_LEN))
            if code not in self.rooms:
                return code

    def lookup(self, room_id):
        with self.lock:
            self._prune(time.monotonic())
            code = room_id.upper()
            room = self.rooms.get(code)
            if room is None:
                return None
            return {"room": code, "variant": room["variant"], "joined": room["b"] is not None}

    def request(self, room_id, action, variant, seat, body):
        with self.lock:
            now = time.monotonic()
            self._prune(now)

            if not room_id:
                if not SEAT.fullmatch(seat):
                    return 400, {"error": "Invalid seat token."}
                if len(self.rooms) >= 4096:
                    return 503, {"error": "Too many active rooms. Try again later."}
                room_id = self._new_code()
                self.rooms[room_id] = {"w": seat, "b": None, "moves": [], "expires": now + ROOM_TTL,
                                       "variant": variant, "seed": secrets.randbits(32)}
                return 201, self.state(room_id, self.rooms[room_id], "w")

            room_id = room_id.upper()
            room = self.rooms.get(room_id)
            if room is None:
                return 404, {"error": "This room expired or no longer exists."}
            if action == "info":
                return 200, {"room": room_id, "variant": room["variant"], "joined": room["b"] is not None}
            if room["variant"] != variant:
                return 409, {"error": "This invite is for a different variant. Open the original invite link."}
            if not SEAT.fullmatch(seat):
                return 403, {"error": "A private seat token is required."}
            color = next((color for color in ("w", "b") if hmac.compare_digest(room[color] or "", seat)), None)
            if action == "join" and color is None:
                if room["b"] is not None:
                    return 409, {"error": "Both seats are already taken."}
                room["b"] = seat
                color = "b"
            if color is None:
                return 403, {"error": "This seat was not recognized."}
            if action == "move":
                moves = room["moves"]
                move = body.get("move")
                ply = body.get("ply")
                if not isinstance(move, str) or not MOVE.fullmatch(move) or type(ply) is not int:
                    return 400, {"error": "Expected a UCI move and move count."}
                if not room["b"] or ply != len(moves) or color != ("b" if ply % 2 else "w"):
                    return 409, {"error": "Move out of sync or not your turn."}
                if len(moves) >= 1024:
                    return 409, {"error": "This room reached its move limit."}
                moves.append(move)
            return 200, self.state(room_id, room, color)

    @staticmethod
    def state(room_id, room, color):
        return {"room": room_id, "color": color, "joined": room["b"] is not None,
                "variant": room["variant"], "seed": room["seed"], "moves": room["moves"][:]}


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
        if match and (self.command == "POST") != (action in ("join", "move")):
            self.send_json(405, {"error": "Method not allowed."})
            return True
        body = {}
        if self.command == "POST":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= 1024 or self.headers.get_content_type() != "application/json":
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
                                        self.headers.get("X-Duo-Seat", ""), body))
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
