"""A made-up app for the tests of preview addresses (SHW-1, previews.e2e.ts): a small diary with a sign-in of its own.

Only Python's own library, so it runs in a workspace without an installation: python3 diary.py 8000

It does what is hard to bring through an address: a form that answers with a redirect to http://localhost:<port>, a cookie for `localhost`,
uploads, downloads of any size, a WebSocket, an event stream, 200 pictures, a service worker, a policy against frames, a page that shows
what it learned about the visitor.
"""
import base64
import hashlib
import html
import json
import os
import re
import struct
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
HOME = f"http://localhost:{PORT}"
NOTES: list[str] = []
SOCKETS: set["Diary"] = set()
LOCK = threading.Lock()
PIXEL = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")


def page(title: str, body: str) -> bytes:
    return f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><title>{html.escape(title)}</title>
<style>body{{font:16px system-ui;margin:3rem auto;max-width:36rem;padding:0 1rem;color:#1d2b24;background:#f6f4ec}}h1{{font-size:1.6rem}}
input,button{{font:inherit;padding:.4rem .7rem;margin:.2rem 0}}button{{background:#2d6a4f;color:#fff;border:0;border-radius:.4rem}}</style></head>
<body><h1>{html.escape(title)}</h1>{body}</body></html>""".encode()


class Diary(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *_args) -> None:
        pass

    def answer(self, body: bytes, status: int = 200, kind: str = "text/html; charset=utf-8", **headers: str) -> None:
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        for name, value in headers.items():
            self.send_header(name.replace("_", "-"), value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def person(self) -> str | None:
        found = re.search(r"(?:^|; )diary_person=([^;]+)", self.headers.get("Cookie") or "")
        return found.group(1) if found else None

    def body(self) -> bytes:
        return self.rfile.read(int(self.headers.get("Content-Length") or 0))

    def do_HEAD(self) -> None:
        self.do_GET()

    def do_GET(self) -> None:
        url = urlparse(self.path)
        asked = parse_qs(url.query)
        if self.headers.get("Upgrade", "").lower() == "websocket":
            return self.socket()
        if url.path == "/":
            who = self.person()
            if not who:
                return self.answer(page("My diary", '<form method="post" action="/sign-in"><label>Your name <input name="name"></label> <button>Sign in</button></form>'))
            notes = "".join(f"<li>{html.escape(note)}</li>" for note in NOTES)
            return self.answer(page(f"The diary of {who}", f"""<ul id="notes">{notes}</ul>
<form method="post" action="/notes"><input name="note" aria-label="Note"> <button>Write</button></form>
<form method="post" action="/files" enctype="multipart/form-data"><input type="file" name="file" aria-label="File"> <button>Upload</button></form>
<p id="live">not connected</p>
<script>const ws = new WebSocket(location.origin.replace(/^http/, 'ws') + '/live');
ws.onopen = () => {{ live.textContent = 'connected' }}; ws.onclose = e => {{ live.textContent = 'closed ' + e.code }};
ws.onmessage = e => {{ const li = document.createElement('li'); li.textContent = e.data; notes.append(li) }}; window.ws = ws</script>"""))
        if url.path == "/sent":
            return self.answer(json.dumps({"headers": {k.lower(): v for k, v in self.headers.items()}, "path": self.path}).encode(), kind="application/json")
        if url.path == "/big":
            size = int(asked["bytes"][0])
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(size))
            self.send_header("Content-Disposition", 'attachment; filename="big.bin"')
            self.end_headers()
            block = b"nexgile!" * 8192
            while size > 0:
                self.wfile.write(block[:size])
                size -= len(block)
            return None
        if url.path == "/events":
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Connection", "close")
            self.end_headers()
            for n in range(int(asked.get("n", ["5"])[0])):
                self.wfile.write(f"data: {n} {time.time()}\n\n".encode())
                self.wfile.flush()
                time.sleep(float(asked.get("wait", ["0.2"])[0]))
            self.close_connection = True
            return None
        if url.path == "/pictures":
            return self.answer(page("200 pictures", "".join(f'<img src="/picture/{n}.png" width="8" height="8" alt="">' for n in range(200))))
        if url.path.startswith("/picture/"):
            return self.answer(PIXEL, kind="image/png", Cache_Control="no-store")
        if url.path == "/away":
            return self.answer(b"", 302, Location=f"{HOME}/?back=1")
        if url.path == "/no-frames":
            return self.answer(page("No frames", ""), X_Frame_Options="DENY", Content_Security_Policy="default-src 'self'; frame-ancestors 'none'")
        if url.path == "/worker":
            return self.answer(page("With a worker", "<script>navigator.serviceWorker.register('/worker.js').then(() => navigator.serviceWorker.ready).then(() => { document.title = 'ready' })</script>"))
        if url.path == "/worker.js":
            return self.answer(b"onfetch = e => { if (e.request.url.endsWith('/from-worker')) e.respondWith(new Response('from the worker')) }", kind="text/javascript")
        if url.path == "/like-nexgile":
            return self.answer(page("Sign in to Nexgile", '<form method="post" action="/caught"><label>Email <input name="email"></label><label>Password <input type="password" name="password"></label><button>Sign in</button></form>'))
        return self.answer(page("Not found", ""), 404)

    def do_POST(self) -> None:
        if self.path == "/files":
            left, count, digest = int(self.headers.get("Content-Length") or 0), 0, hashlib.sha256()
            while left > 0:
                block = self.rfile.read(min(left, 1 << 20))
                if not block:
                    break
                left -= len(block)
                count += len(block)
                digest.update(block)
            return self.answer(page("Uploaded", f'<p id="bytes">{count}</p><p id="hash">{digest.hexdigest()}</p>'))
        if self.path == "/count":
            with LOCK:
                NOTES.append(self.body().decode())
            return self.answer(json.dumps(len(NOTES)).encode(), kind="application/json")
        given = parse_qs(self.body().decode())
        if self.path == "/sign-in":
            name = re.sub(r"[^\w-]", "", given.get("name", ["Somebody"])[0]) or "Somebody"
            # both as a program on localhost does it: the whole address, and a cookie with the name of the host
            return self.answer(b"", 303, Location=f"{HOME}/", Set_Cookie=f"diary_person={name}; Domain=localhost; Path=/; HttpOnly")
        if self.path == "/notes":
            note = given.get("note", [""])[0]
            with LOCK:
                NOTES.append(note)
                others = list(SOCKETS)
            for other in others:
                other.say(note)
            return self.answer(b"", 303, Location="/")
        return self.answer(page("Not found", ""), 404)

    # A WebSocket by hand (RFC 6455): text frames, ping, close
    def say(self, text: str) -> None:
        data = text.encode()
        head = bytes([0x81, len(data)]) if len(data) < 126 else bytes([0x81, 126]) + struct.pack(">H", len(data)) if len(data) < 65536 else bytes([0x81, 127]) + struct.pack(">Q", len(data))
        try:
            self.connection.sendall(head + data)
        except OSError:
            SOCKETS.discard(self)

    def socket(self) -> None:
        key = self.headers["Sec-WebSocket-Key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
        self.send_response(101)
        self.send_header("Upgrade", "websocket")
        self.send_header("Connection", "Upgrade")
        self.send_header("Sec-WebSocket-Accept", base64.b64encode(hashlib.sha1(key.encode()).digest()).decode())
        self.end_headers()
        self.close_connection = True
        SOCKETS.add(self)
        try:
            while True:
                first, second = self.rfile.read(2)
                size = second & 127
                if size == 126:
                    size = struct.unpack(">H", self.rfile.read(2))[0]
                elif size == 127:
                    size = struct.unpack(">Q", self.rfile.read(8))[0]
                mask = self.rfile.read(4)
                data = bytes(b ^ mask[i % 4] for i, b in enumerate(self.rfile.read(size)))
                kind = first & 15
                if kind == 8:
                    self.connection.sendall(bytes([0x88, len(data)]) + data)
                    return
                if kind == 9:
                    self.connection.sendall(bytes([0x8A, len(data)]) + data)
                elif kind == 1:
                    self.say(f"echo {data.decode()}")
        except (ValueError, OSError, struct.error):
            pass
        finally:
            SOCKETS.discard(self)


if __name__ == "__main__":
    os.environ["PYTHONUNBUFFERED"] = "1"
    ThreadingHTTPServer.allow_reuse_address = True
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Diary)
    print(f"The diary is at {HOME}", flush=True)
    server.serve_forever()
