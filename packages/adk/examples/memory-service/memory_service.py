# A memory service for Nexgile agents. Start it with: MEMORY_KEY=<a long key> python3 memory_service.py
import hmac
import json
import os
import re
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qsl, unquote

KEY, FILE = os.environ.get("MEMORY_KEY", ""), os.environ.get("MEMORY_FILE", "memory.json")
if len(KEY) < 16:
    raise SystemExit("Set MEMORY_KEY to a key of at least 16 characters.")
# -- Your own memory goes here: a database, a graph, a service that you have. This one keeps everything in a file --
one_at_a_time = threading.Lock()
entries = json.load(open(FILE, encoding="utf-8")) if os.path.exists(FILE) else {}

def save(changed):  # first the file, then the memory: what could not be written counts for nothing
    global entries
    with open(FILE + ".new", "w", encoding="utf-8") as file:
        json.dump(changed, file)
    os.replace(FILE + ".new", FILE)
    entries = changed

def likeness(question, text):
    asked, there = (set(re.findall(r"\w+", some.lower())) for some in (question, text))
    return len(asked & there) / max(len(asked), 1)

def within(area, owner=None, memory=None):
    return [one for one in entries.values() if one["area"] == area and owner in (None, one["owner"]) and memory in (None, one["memory"])]

# -- The seven calls. Each gives a status, and what goes into the answer --
PAGE = 100

def write(area, _id, _query, body):  # with a key that is there already, it is the same entry
    id = next((one["id"] for one in within(area, body["owner"]) if one["key"] == body["key"]), None) or str(uuid.uuid4())
    save({**entries, id: {"id": id, "area": area, **{name: body[name] for name in ("key", "owner", "memory", "text", "until")}}})
    return 201, {"id": id}

def find(area, _id, _query, body):
    found = [{"id": one["id"], "likeness": likeness(body["question"], one["text"])} for one in within(area, body.get("owner"), body.get("memory"))]
    return 200, {"entries": sorted(found, key=lambda one: one["likeness"], reverse=True)[: body["most"]]}

def read_or_list(area, id, query, _body):
    if id:
        one = entries.get(id)
        return (200, one) if one and one["area"] == area else (404, None)
    start, all = int(query.get("after", 0)), within(area, query.get("owner"), query.get("memory"))
    return 200, {"entries": all[start : start + PAGE], "next": str(start + PAGE) if start + PAGE < len(all) else None}

def change_or_delete(area, id, _query, body):
    if id not in entries or entries[id]["area"] != area:
        return 404, None
    others = {other: one for other, one in entries.items() if other != id}
    save({**others, id: {**entries[id], "text": body["text"], "until": body["until"]}} if body else others)
    return 204, None

def forget(area, owner, _query, _body):  # everything about one owner
    save({id: one for id, one in entries.items() if (one["area"], one["owner"]) != (area, owner)})
    return 204, None

CALLS = {("POST", "entries"): write, ("POST", "find"): find, ("GET", "entries"): read_or_list, ("PUT", "entries"): change_or_delete, ("DELETE", "entries"): change_or_delete, ("DELETE", "owners"): forget}

# -- Over HTTP --
class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def answer(self):
        body = self.rfile.read(int(self.headers.get("content-length") or 0))
        if not hmac.compare_digest((self.headers.get("authorization") or "").encode(), f"Bearer {KEY}".encode()):
            return 401, None
        path, _, query = self.path.partition("?")
        _, areas, area, what, id, *_ = [unquote(part) for part in path.split("/")] + ["", "", ""]
        call = CALLS.get((self.command, what)) if areas == "areas" else None
        if not call:
            return 501, None
        with one_at_a_time:
            return call(area, id, dict(parse_qsl(query)), json.loads(body or "{}"))

    def handle_any(self):
        try:
            status, value = self.answer()
        except (AttributeError, KeyError, TypeError, ValueError):  # a mistake of the one who asks
            status, value = 400, None
        except OSError:  # one of this service, such as a full disk: the Runtime asks again
            status, value = 500, None
        sent = b"" if value is None else json.dumps(value).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(sent)))
        self.end_headers()
        self.wfile.write(sent)

    do_GET = do_POST = do_PUT = do_DELETE = handle_any
ThreadingHTTPServer(("127.0.0.1", int(os.environ.get("PORT", "8080"))), Handler).serve_forever()
