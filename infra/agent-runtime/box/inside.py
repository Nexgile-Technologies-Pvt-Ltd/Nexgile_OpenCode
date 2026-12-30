"""The first program in a sealed box (SBX-1, #2072). It runs one program at a time and has nothing else to say.

It gets its work over its standard input and answers over its standard output, in frames: four bytes with the length of the head, the head as
JSON, and as many bytes after it as the head says in "bytes". `packages/agent-runtime/src/box/frames.ts` is the other end.

Nothing here is a wall. The walls stand outside: no network, no rights, a folder of its own, and an end that the service sets. What runs here
belongs to the same user as this program, so the service believes nothing that comes out of a box, and counts for itself.
What this program adds is the reason in words: which limit was reached, and what the program had written until then.
"""
import ctypes
import json
import os
import resource
import selectors
import shutil
import signal
import socket
import stat
import struct
import subprocess
import sys
import time

WORK = "/work"
RUN = "/run/box"
# the service holds the same numbers
MOST_HEAD = 64 * 1024
MOST_BODY = 1 << 20
MOST_DEPTH = 8
PIECE = 64 * 1024
LOOK_SECONDS = 0.05
PROXY_PORT = 8118
# where every pod reaches its cluster for as long as its network is open: Kubernetes writes it into the environment of each one
CLUSTER = ("KUBERNETES_SERVICE_HOST", "KUBERNETES_SERVICE_PORT")
# and two of the places of the daily trial (packages/agent-runtime/src/box/probe.ts), should the cluster itself answer nobody
PLACES = (("1.1.1.1", 443), ("169.254.169.254", 80))
# so long nothing may have come through before the network counts as closed. The slowest network that we know closes a new pod after one second
CLOSED_SECONDS = 2.0
OPEN_SECONDS = 30.0
TRY_SECONDS = 1.0
TRY_EVERY_SECONDS = 0.1
# where the image of a box with a browser has the program that drives it (infra/agent-runtime/browser)
DRIVER = "/box/drive.ts"
# the same for browsers that stay open: they get their acts line by line, for as long as the box lives. One is for an agent that works on it, and one
# opens the pages of a website for a knowledge base
PROGRAMS = {"browser": DRIVER, "computer": "/box/computer.ts", "reader": "/box/read.ts"}
# the same for a workbench, on which an agent works with a shell (infra/agent-runtime/workbench/bench.py)
BENCH = "/box/bench.py"
# Node.js finds the door of the box through its settings, and says each time that this is new
QUIET = "--disable-warning=UNDICI-EHPA"
AUTHORITIES = f"{RUN}/authorities.pem"
KNOWN_AUTHORITIES = "/etc/ssl/certs/ca-certificates.crt"


def say(head, body=b""):
    head["bytes"] = len(body)
    text = json.dumps(head, ensure_ascii=True, separators=(",", ":")).encode()
    view = memoryview(struct.pack(">I", len(text)) + text + body)
    while view:
        view = view[os.write(1, view):]


class Frames:
    """Puts the pieces of the standard input together again."""

    def __init__(self):
        self.kept = bytearray()

    def add(self, piece):
        self.kept += piece
        while len(self.kept) >= 4:
            size = struct.unpack(">I", self.kept[:4])[0]
            if size > MOST_HEAD:
                raise ValueError("the head of a frame is too long")
            if len(self.kept) < 4 + size:
                return
            head = json.loads(self.kept[4:4 + size])
            end = 4 + size + head["bytes"]
            if len(self.kept) < end:
                return
            body = bytes(self.kept[4 + size:end])
            del self.kept[:end]
            yield head, body


def network():
    """What this box says of its network before any program is in it. None: it has none, as in Docker. Else "closed" or "open".

    In a cluster a box has a network, and a rule of the cluster closes it. Some clusters begin to keep that rule only when the box is already
    there, and let everything through until then. So it is tried out, and not believed. A refusal counts as closed: some networks answer like
    that for what they do not let through.
    """
    host, port = (os.environ.get(name) for name in CLUSTER)
    if not host or not port:
        return None
    places = [(host, int(port)), *PLACES]
    began = last_open = time.monotonic()
    tries = []
    try:
        while True:
            now = time.monotonic()
            if now - last_open >= CLOSED_SECONDS:
                return "closed"
            if now - began >= OPEN_SECONDS:
                return "open"
            for place in places:
                line = socket.socket(socket.AF_INET6 if ":" in place[0] else socket.AF_INET, socket.SOCK_STREAM)
                tries.append((now, line))
                line.setblocking(False)
                line.connect_ex(place)
            time.sleep(TRY_EVERY_SECONDS)
            for one in list(tries):
                since, line = one
                try:
                    line.getpeername()
                    last_open = time.monotonic()
                except OSError:
                    # not there yet, or refused
                    if time.monotonic() - since < TRY_SECONDS:
                        continue
                line.close()
                tries.remove(one)
    finally:
        for _, line in tries:
            line.close()


def pids():
    """Everything in the box but this program."""
    return [int(name) for name in os.listdir("/proc") if name.isdigit() and int(name) != os.getpid()]


def memory_of(pid):
    try:
        with open(f"/proc/{pid}/statm") as file:
            return int(file.read().split()[1]) * resource.getpagesize()
    except (OSError, IndexError, ValueError):
        return 0


def is_full(limits):
    """Whether there is no room left in the two folders that can be written, or more in them than this call may have."""
    rooms = [os.statvfs(folder) for folder in (WORK, "/tmp")]
    used = sum((room.f_blocks - room.f_bfree) * room.f_frsize for room in rooms)
    return used > limits["disk"] or any(room.f_blocks > 0 and room.f_bavail * room.f_frsize < 4096 for room in rooms)


def files_now():
    """Every ordinary file in the folder of the program, by its name in there. A link is no file: where it leads is not looked at."""
    found = {}
    for folder, folders, names in os.walk(WORK, followlinks=False):
        if folder[len(WORK):].count("/") >= MOST_DEPTH:
            folders.clear()
        for name in names:
            path = os.path.join(folder, name)
            try:
                seen = os.lstat(path)
            except OSError:
                continue
            if stat.S_ISREG(seen.st_mode):
                found[os.path.relpath(path, WORK)] = (seen.st_size, seen.st_mtime_ns, seen.st_ino)
    return found


def is_gvisor():
    with open("/proc/version") as file:
        return "gvisor" in file.read()


def limits_of_child(limits):
    has_bench = os.path.exists(BENCH)
    known = [(resource.RLIMIT_CORE, 0), (resource.RLIMIT_NOFILE, 4096 if has_bench else 1024 if os.path.exists(DRIVER) else 512), (resource.RLIMIT_FSIZE, limits["disk"])]
    # The kernel of gVisor counts the processes of this box alone. That of the machine would count those of every box, and has another way. The program of
    # a workbench sets it for each command, so that it can still begin another one itself
    if is_gvisor() and not has_bench:
        known.append((resource.RLIMIT_NPROC, limits["processes"] + 1))

    def before():
        os.setsid()
        for what, most in known:
            resource.setrlimit(what, (most, most))
        try:
            # when the memory of the box is gone, the system ends the program and not this one, which then says why
            with open("/proc/self/oom_score_adj", "w") as file:
                file.write("1000")
        except OSError:
            pass

    return before


def command_of(work):
    if work["language"] == "python":
        # -P: a file of the case that is called json.py is a file, and not the library
        return "program.py", ["/usr/local/bin/python3", "-P", f"{RUN}/program.py"]
    if work["language"] in PROGRAMS:
        # the text of the call is a list of steps, or what a computer may do, and the program is always the same one
        return "task.json", ["/usr/local/bin/node", "--disable-warning=ExperimentalWarning", QUIET, PROGRAMS[work["language"]], f"{RUN}/task.json"]
    if work["language"] == "workbench":
        return "task.json", ["/usr/local/bin/python3", "-I", "-S", "-B", BENCH, f"{RUN}/task.json"]
    heap = max(32, work["limits"]["memory"] * 3 // 4 // (1 << 20))
    return "program.js", ["/usr/local/bin/node", f"--max-old-space-size={heap}", "--disable-wasm-trap-handler", QUIET, f"{RUN}/program.js"]


def environment(has_sites):
    known = {
        "PATH": "/usr/local/bin:/usr/bin:/bin", "HOME": "/tmp", "TMPDIR": "/tmp", "LANG": "C.UTF-8", "TZ": "UTC",
        "PYTHONUNBUFFERED": "1", "PYTHONDONTWRITEBYTECODE": "1", "PYTHONIOENCODING": "utf-8", "PYTHONWARNINGS": "ignore::DeprecationWarning",
        # each of these would start as many threads as the machine has processors
        "OPENBLAS_NUM_THREADS": "1", "OMP_NUM_THREADS": "1", "MPLBACKEND": "Agg", "MPLCONFIGDIR": "/tmp/matplotlib", "NO_COLOR": "1",
    }
    if has_sites:
        proxy = f"http://127.0.0.1:{PROXY_PORT}"
        for name in ("http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY"):
            known[name] = proxy
        known["NODE_USE_ENV_PROXY"] = "1"
        # Python finds none by itself here: the image says where they are in its settings, and a program gets none of those
        trusted = KNOWN_AUTHORITIES
        if os.path.exists(AUTHORITIES):
            # Node.js takes them beside those that it knows. The others take a file with all of them
            known["NODE_EXTRA_CA_CERTS"] = AUTHORITIES
            trusted = f"{RUN}/all-authorities.pem"
        if os.path.exists(trusted):
            for name in ("SSL_CERT_FILE", "REQUESTS_CA_BUNDLE", "CURL_CA_BUNDLE"):
                known[name] = trusted
    return known


class Sites:
    """The way to the named sites: a proxy on this machine alone, whose lines go through the service. The service looks at each name."""

    def __init__(self, selector):
        self.selector = selector
        self.lines = {}
        self.next = 1
        self.door = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self.door.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self.door.bind(("127.0.0.1", PROXY_PORT))
        self.door.listen(64)
        self.door.setblocking(False)
        selector.register(self.door, selectors.EVENT_READ, self.come)

    def come(self):
        try:
            line, _ = self.door.accept()
        except OSError:
            return
        line.setblocking(False)
        number, self.next = self.next, self.next + 1
        self.lines[number] = {"socket": line, "head": b"", "open": False, "out": bytearray()}
        self.selector.register(line, selectors.EVENT_READ, lambda: self.read(number))

    def read(self, number):
        line = self.lines.get(number)
        if line is None:
            return
        try:
            piece = line["socket"].recv(PIECE)
        except BlockingIOError:
            return
        except OSError:
            piece = b""
        if piece == b"":
            self.end(number, tell=line["open"])
        elif line["open"]:
            say({"is": "site_data", "line": number}, piece)
        else:
            line["head"] += piece
            self.ask(number, line)

    def ask(self, number, line):
        end = line["head"].find(b"\r\n\r\n")
        if end < 0:
            if len(line["head"]) > PIECE:
                self.end(number, tell=False)
            return
        first, _, rest = line["head"][:end].partition(b"\r\n")
        after = line["head"][end + 4:]
        words = first.decode("latin-1").split(" ")
        try:
            method, target = words[0], words[1]
            if method == "CONNECT":
                host, _, port = target.rpartition(":")
                line["first"], line["is_tunnel"] = after, True
            else:
                assert target.startswith("http://")
                place, _, path = target[7:].partition("/")
                host, _, port = place.partition(":")
                kept = [head for head in rest.split(b"\r\n") if not head.lower().startswith((b"proxy-", b"connection:"))]
                line["first"] = b"\r\n".join([f"{method} /{path} HTTP/1.1".encode("latin-1"), *kept, b"Connection: close"]) + b"\r\n\r\n" + after
                line["is_tunnel"] = False
            port = int(port or "80")
            host = host.strip("[]")
        except (IndexError, ValueError, AssertionError):
            self.end(number, tell=False)
            return
        # nothing more is read until the service has answered
        self.selector.unregister(line["socket"])
        line["asked"] = True
        say({"is": "site", "line": number, "host": host[:300], "port": port})

    def answered(self, number, is_open, why):
        line = self.lines.get(number)
        if line is None:
            return
        line["asked"] = False
        self.selector.register(line["socket"], selectors.EVENT_READ, lambda: self.read(number))
        if not is_open:
            text = json.dumps({"error": why}).encode()
            self.send(number, b"HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: %d\r\n\r\n" % len(text) + text)
            self.end(number, tell=False)
            return
        line["open"] = True
        if line["is_tunnel"]:
            self.send(number, b"HTTP/1.1 200 Connection Established\r\n\r\n")
        if line["first"]:
            say({"is": "site_data", "line": number}, line["first"])

    def send(self, number, piece):
        line = self.lines.get(number)
        if line is None:
            return
        try:
            line["socket"].setblocking(True)
            line["socket"].settimeout(10)
            line["socket"].sendall(piece)
            line["socket"].setblocking(False)
        except OSError:
            self.end(number, tell=True)

    def end(self, number, tell):
        line = self.lines.pop(number, None)
        if line is None:
            return
        if not line.get("asked"):
            self.selector.unregister(line["socket"])
        line["socket"].close()
        if tell:
            say({"is": "site_end", "line": number})

    def close(self):
        for number in list(self.lines):
            self.end(number, tell=False)
        self.selector.unregister(self.door)
        self.door.close()


def end_all():
    """Ends everything in the box but this program, also what has left its group or makes new ones all the time."""
    for _ in range(200):
        try:
            os.kill(-1, signal.SIGKILL)
        except ProcessLookupError:
            return
        except OSError:
            pass
        reap()
        if not pids():
            return
        time.sleep(0.005)


def reap():
    ended = {}
    while True:
        try:
            pid, how = os.waitpid(-1, os.WNOHANG)
        except ChildProcessError:
            return ended
        if pid == 0:
            return ended
        ended[pid] = how


def trust(authorities):
    """The certificate authorities of the company, beside those that everybody knows: its proxy may look into each line."""
    with open(AUTHORITIES, "wb") as file:
        file.write(authorities)
    with open(f"{RUN}/all-authorities.pem", "wb") as file:
        if os.path.exists(KNOWN_AUTHORITIES):
            with open(KNOWN_AUTHORITIES, "rb") as known:
                shutil.copyfileobj(known, file)
        file.write(b"\n" + authorities)


def put_file(name, piece):
    """A file of the call, or the next piece of it. The program is not there yet, so nobody has laid a link into the way."""
    path = os.path.join(WORK, name)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "ab") as file:
        file.write(piece)


def run(work, body, frames, failed):
    limits = work["limits"]
    name, command = command_of(work)
    try:
        if failed:
            raise failed
        with open(f"{RUN}/{name}", "wb") as file:
            file.write(body)
        # the list of fonts, which has to lie where it can be written
        if os.path.exists("/opt/matplotlib"):
            shutil.copytree("/opt/matplotlib", "/tmp/matplotlib", copy_function=shutil.copyfile, dirs_exist_ok=True)
    except OSError as error:
        say({"is": "ended", "code": None, "signal": None, "broke": "disk" if error.errno in (27, 28) else None})
        return
    before = files_now()
    selector = selectors.DefaultSelector()
    sites = Sites(selector) if work["sites"] else None
    began = time.monotonic()
    stays = work["language"] in ("computer", "reader", "workbench")
    # what goes on in a workbench is no reason to end it: its program ends the one command that took too much
    is_bench = work["language"] == "workbench"
    child = subprocess.Popen(command, cwd=WORK, env=environment(work["sites"]), stdin=subprocess.PIPE if stays else subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                             close_fds=True, preexec_fn=limits_of_child(limits))
    say({"is": "begun"})
    state = {"broke": None, "written": 0, "open": 2, "how": None}
    tail = bytearray()
    waiting = bytearray()

    def pass_on():
        """What waits for the program, as much as it takes now. Its lines to the sites go on meanwhile."""
        try:
            del waiting[:os.write(child.stdin.fileno(), waiting[:PIECE])]
        except BlockingIOError:
            return
        except OSError:
            waiting.clear()
        if not waiting:
            selector.unregister(child.stdin)

    def output(pipe, of):
        piece = os.read(pipe.fileno(), PIECE)
        if piece == b"":
            selector.unregister(pipe)
            state["open"] -= 1
            return
        # one that stays says something for as long as it lives, and the service counts each of its answers
        room = PIECE if stays and of == "out" else limits["output"] - state["written"]
        state["written"] += 0 if stays and of == "out" else len(piece)
        if of == "err":
            tail.extend(piece[-2000:])
            del tail[:-2000]
        if room > 0:
            say({"is": "output", "of": of}, piece[:room])
        if state["written"] > limits["output"]:
            state["broke"] = state["broke"] or "output"

    def service():
        piece = os.read(0, PIECE)
        if piece == b"":
            # nobody waits for the answer any more
            end_all()
            os._exit(0)
        told(piece)

    def told(piece):
        for head, bytes_ in frames.add(piece):
            if head["do"] == "input" and stays and bytes_:
                if not waiting:
                    selector.register(child.stdin, selectors.EVENT_WRITE, pass_on)
                waiting.extend(bytes_)
            if sites is None:
                continue
            if head["do"] == "site":
                sites.answered(head["line"], head["open"], head.get("why", ""))
            elif head["do"] == "site_data":
                sites.send(head["line"], bytes_)
            elif head["do"] == "site_end":
                sites.end(head["line"], tell=False)

    if stays:
        os.set_blocking(child.stdin.fileno(), False)
    selector.register(child.stdout, selectors.EVENT_READ, lambda: output(child.stdout, "out"))
    selector.register(child.stderr, selectors.EVENT_READ, lambda: output(child.stderr, "err"))
    selector.register(0, selectors.EVENT_READ, service)
    # what has come together with the call
    told(b"")
    was_full = False
    looked = 0.0
    while state["broke"] is None and state["how"] is None:
        for key, _ in selector.select(LOOK_SECONDS):
            key.data()
        now = time.monotonic()
        state["how"] = reap().get(child.pid)
        if now - looked < LOOK_SECONDS or state["how"] is not None:
            continue
        looked = now
        there = [] if is_bench else pids()
        if len(there) > limits["processes"]:
            state["broke"] = "processes"
        # the programs of a browser share most of what they have, and a sum would count it for each of them. The wall outside counts the box as a whole
        elif work["language"] not in PROGRAMS and sum(memory_of(pid) for pid in there) > limits["memory"]:
            state["broke"] = "memory"
        elif now - began > limits["seconds"]:
            state["broke"] = "time"
        was_full = was_full or not is_bench and is_full(limits)
    was_full = was_full or not is_bench and is_full(limits)
    # what the program has left behind works for nobody
    selector.unregister(0)
    if waiting:
        selector.unregister(child.stdin)
    if sites:
        sites.close()
    end_all()
    if state["broke"] is None:
        end = time.monotonic() + 2
        while state["open"] > 0 and state["broke"] is None and time.monotonic() < end:
            for key, _ in selector.select(LOOK_SECONDS):
                key.data()
    selector.close()
    how = state["how"]
    code = os.waitstatus_to_exitcode(how) if how is not None else None
    broke = state["broke"]
    if broke is None and code == -signal.SIGXFSZ or broke is None and code != 0 and (was_full or b"Errno 28]" in tail or b"Errno 27]" in tail or b"ENOSPC" in tail or b"EFBIG" in tail):
        broke = "disk"
    if broke is None and code == -signal.SIGKILL:
        # nobody here did it, so it was the system, which had no memory left for it
        broke = "memory"
    if broke is None and code not in (0, None) and (b"MemoryError" in tail or b"heap out of memory" in tail or b"Cannot allocate memory" in tail):
        broke = "memory"
    if broke is None and code not in (0, None) and (b"Resource temporarily unavailable" in tail or b"can't start new thread" in tail or b"EAGAIN" in tail):
        broke = "processes"
    answer(code, broke, before, limits)


def answer(code, broke, before, limits):
    now = files_now()
    changed = sorted(name for name, seen in now.items() if before.get(name) != seen)
    if broke is None and len(changed) > limits["files"]:
        broke = "files"
    for name in changed if broke is None else ():
        try:
            handle = os.open(os.path.join(WORK, name), os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        except OSError:
            continue
        with os.fdopen(handle, "rb") as file:
            # an empty file is one piece, too
            piece = file.read(MOST_BODY)
            say({"is": "file", "name": name}, piece)
            while len(piece) == MOST_BODY:
                piece = file.read(MOST_BODY)
                say({"is": "file", "name": name}, piece)
    say({"is": "ended", "code": code if code is not None and code >= 0 else None, "signal": -code if code is not None and code < 0 else None, "broke": broke})


def main():
    # nobody of the same user may look into this program or write to its output
    ctypes.CDLL(None).prctl(4, 0, 0, 0, 0)
    # What runs in the box may send signals to this program. The kernel of a machine keeps those from its first program that it does not ask for, and
    # that of gVisor passes them on. A program that is started later has none of these answers
    for number in (signal.SIGHUP, signal.SIGINT, signal.SIGQUIT, signal.SIGALRM, signal.SIGTERM, signal.SIGUSR1, signal.SIGUSR2):
        signal.signal(number, lambda *_: None)
    os.makedirs(RUN, mode=0o700, exist_ok=True)
    frames = Frames()
    failed = None
    while True:
        piece = os.read(0, PIECE)
        if piece == b"":
            return
        for head, body in frames.add(piece):
            if head["do"] == "hello":
                found = network()
                say({"is": "ready", **({"network": found} if found else {})})
            elif head["do"] == "file":
                try:
                    put_file(head["name"], body)
                except OSError as error:
                    failed = failed or error
            elif head["do"] == "authorities":
                trust(body)
            elif head["do"] == "run":
                run(head, body, frames, failed)
                return


if __name__ == "__main__":
    main()
