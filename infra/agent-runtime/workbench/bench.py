"""The program that works in a workbench (TOL-4, #2153): it runs commands, reads and writes files, and says what has changed in the folder.

infra/agent-runtime/box/inside.py starts it as the one program of its box and passes its lines on. It is asked in frames, as every box is: four bytes
with the length of the head, the head as JSON, and as many bytes after it as the head says in "bytes". Each ask has a "key", and each answer names the
key that it belongs to. `packages/agent-runtime/src/box/benches.ts` is the other end, and packages/agent-runtime/src/contracts/benches.ts says what can be
asked.

Nothing here is a wall. The commands belong to the same user as this program and can end it, and then the box is gone, and another one gets the folder as
it was after the last command. So nobody outside believes more of what it says than can be counted.
"""
import bisect
import codecs
import ctypes
import errno
import fnmatch
import json
import os
import re
import resource
import selectors
import signal
import stat
import struct
import subprocess
import sys
import time

# A test on a developer's machine has other folders than a box
WORK = os.environ.get("NEXGILE_BENCH_WORK", "/work")
RUN = os.environ.get("NEXGILE_BENCH_RUN", "/run/box")
OTHER = os.environ.get("NEXGILE_BENCH_TMP", "/tmp")
HERE = os.path.dirname(os.path.abspath(__file__))
HOME = f"{WORK}/.home"
MOST_HEAD = 64 * 1024
MOST_BODY = 1 << 20
PIECE = 64 * 1024
# of what a command prints, its beginning and its end are kept, and between them it is counted
HEAD_KEPT = 64 * 1024
TAIL_KEPT = 192 * 1024
LOOK_SECONDS = 0.05
COUNT_SECONDS = 0.2
# between the wish that a command ends and its end
MERCY_SECONDS = 2.0
DOOR = os.environ.get("NEXGILE_BENCH_DOOR", "http://127.0.0.1:8118")
PACKAGES = "http://packages.box"
# a command that is over is remembered for so long, and an ask that has changed something too: whoever asks again gets the same answer
REMEMBERED = 400
# processes: of this program, and between two looks at how many there are
SPARE = 50
MOST_HITS = 200
SEARCH_SECONDS = 10.0
MOST_READ = 20 * (1 << 20)
# what Git says for the Runtime itself is remembered when it is no longer than this
MOST_KEPT = 64 * 1024
# nothing that stands in the repository is started, and nothing goes on behind the back of whoever asks
GIT = ["git", "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "gc.auto=0", "-c", "maintenance.auto=false"]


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
            head = json.loads(bytes(self.kept[4:4 + size]))
            end = 4 + size + head["bytes"]
            if len(self.kept) < end:
                return
            body = bytes(self.kept[4 + size:end])
            del self.kept[:end]
            yield head, body


class No(Exception):
    """The ask cannot be done, and the text says why in words for whoever asked."""


# --- Commands ------------------------------------------------------------------------------------------------------------------------------------


class Output:
    """What a command prints: the beginning, the end, and how much it was."""

    def __init__(self):
        self.head = bytearray()
        self.tail = bytearray()
        self.total = 0

    def add(self, piece):
        self.total += len(piece)
        room = HEAD_KEPT - len(self.head)
        if room > 0:
            self.head += piece[:room]
            piece = piece[room:]
        self.tail += piece
        if len(self.tail) > 2 * TAIL_KEPT:
            del self.tail[:len(self.tail) - TAIL_KEPT]

    def kept(self):
        """The bytes that are left, and how many of them stand before the gap. Without a gap that is all of them."""
        tail = bytes(self.tail[-TAIL_KEPT:])
        gap = self.total - len(self.head) - len(tail)
        return bytes(self.head) + tail, (len(self.head) if gap > 0 else len(self.head) + len(tail)), gap


class Whole(Output):
    """All of it, as long as it is no more than somebody wants. Then `total` is more than what is kept."""

    def __init__(self, most):
        super().__init__()
        self.most = most

    def add(self, piece):
        self.total += len(piece)
        self.head += piece[:max(0, self.most - len(self.head))]


def stats():
    """Every process of the box: its parent and its memory."""
    found = {}
    page = resource.getpagesize()
    for name in os.listdir("/proc"):
        if not name.isdigit():
            continue
        try:
            with open(f"/proc/{name}/stat", "rb") as file:
                rest = file.read().rpartition(b")")[2].split()
            # 0 the state, 1 the parent, 21 the pages in memory
            found[int(name)] = (int(rest[1]), 0 if rest[0] in (b"Z", b"X") else int(rest[21]) * page, rest[0] in (b"Z", b"X"))
        except (OSError, IndexError, ValueError):
            continue
    return found


def weight(pids, there):
    """The memory of these processes together. What several of them share, such as a program that runs forty times, counts once. Where the system does not say what is shared, it counts for each."""
    total = 0
    for pid in pids:
        try:
            with open(f"/proc/{pid}/smaps_rollup", "rb") as file:
                total += next(int(line.split()[1]) for line in file if line.startswith(b"Pss:")) * 1024
        except ProcessLookupError:
            # it is about to end and has given its memory back already
            continue
        except (OSError, StopIteration, IndexError, ValueError):
            if not has_ended(pid):
                total += there.get(pid, (0, 0))[1]
    return total


def has_ended(pid):
    try:
        with open(f"/proc/{pid}/stat", "rb") as file:
            return file.read().rpartition(b")")[2].split()[0] in (b"Z", b"X")
    except (OSError, IndexError):
        return True


class Job:
    """One command with everything that it starts."""

    # one of the Runtime itself is not shown among those of the agent
    is_own = False

    def __init__(self, bench, ask, command):
        self.id = ask["id"]
        self.command = command
        self.background = self.is_own or bool(ask.get("background"))
        self.seconds = float(ask["seconds"])
        self.folder = bench.folder_of(ask.get("folder"))
        self.output = Output()
        self.pids = set()
        self.began = time.monotonic()
        self.ended = None
        self.code = self.signal = self.why = None
        self.wish = None
        bench.begun += 1
        self.after = f"{RUN}/after-{bench.begun}"
        inside, outside = os.pipe()
        try:
            self.child = self.start(environment(bench.task), outside, limits_of(bench.task["limits"]))
        except OSError as error:
            os.close(inside)
            raise No(f"The command cannot begin: {os.strerror(error.errno or 0)}.") from None
        finally:
            os.close(outside)
        self.pipe = inside
        os.set_blocking(inside, False)
        self.pids.add(self.child.pid)

    def start(self, env, outside, before):
        # what stands in the folder of the last command is where the next one begins, also when the command ends the shell itself
        program = f"trap 'pwd -P > {self.after}' EXIT; eval \"$1\""
        return subprocess.Popen(["/bin/bash", "-c", program, "bash", self.command], cwd=self.folder, env=env, stdin=subprocess.DEVNULL, stdout=outside, stderr=outside,
                                close_fds=True, start_new_session=True, preexec_fn=before)

    def read(self):
        """False: there is no more to come."""
        for _ in range(16):
            try:
                piece = os.read(self.pipe, PIECE)
            except BlockingIOError:
                return True
            except OSError:
                piece = b""
            if piece == b"":
                os.close(self.pipe)
                self.pipe = None
                return False
            self.output.add(piece)
        return True

    def left(self, there):
        return [pid for pid in self.pids if pid in there and not there[pid][2]]

    def end(self, why):
        """Asks everything of it to end, and does not wait."""
        if self.why is None:
            self.why = why
        if self.wish is None:
            self.wish = time.monotonic()
            self.tell(signal.SIGTERM)

    def tell(self, what):
        """Everybody hears it before anybody goes on: a shell whose program has ended already would begin the next one."""
        for one in (signal.SIGSTOP, what, signal.SIGCONT):
            for pid in list(self.pids):
                try:
                    os.kill(pid, one)
                except OSError:
                    pass


class Git(Job):
    """Git for the Runtime itself: what it writes goes back as it is, and what it says beside that stands on its own."""

    is_own = True
    words_said = None

    def __init__(self, bench, ask, body):
        self.args = [str(one) for one in ask["args"]]
        self.body = body
        super().__init__(bench, ask, " ".join(["git", *self.args])[:500])
        self.output = Whole(ask["most"])

    def start(self, env, outside, before):
        aside = os.open(f"{self.after}-in", os.O_RDWR | os.O_CREAT | os.O_TRUNC, 0o600)
        self.errors = os.open(f"{self.after}-errors", os.O_RDWR | os.O_CREAT | os.O_TRUNC, 0o600)
        try:
            view = memoryview(self.body)
            while view:
                view = view[os.write(aside, view):]
            os.lseek(aside, 0, os.SEEK_SET)
            # a look changes nothing in the repository, also not what Git remembers about the files
            return subprocess.Popen([*GIT, *self.args], cwd=self.folder, env={**env, "GIT_OPTIONAL_LOCKS": "0"}, stdin=aside, stdout=outside, stderr=self.errors,
                                    close_fds=True, start_new_session=True, preexec_fn=before)
        finally:
            os.close(aside)
            os.unlink(f"{self.after}-in")
            os.unlink(f"{self.after}-errors")
            self.body = b""

    def words(self):
        """What it said beside its answer: the end of it."""
        size = os.fstat(self.errors).st_size
        words = os.pread(self.errors, 8_000, max(0, size - 8_000))
        os.close(self.errors)
        return words.decode("utf-8", "replace")


def limits_of(limits):
    known = [
        (resource.RLIMIT_CORE, 0),
        (resource.RLIMIT_NOFILE, 4096),
        (resource.RLIMIT_FSIZE, limits["disk"]),
        # a single program that wants more than all may have hears it from the system, and can say so. The sum of all of them is counted
        (resource.RLIMIT_DATA, limits["memory"]),
    ]
    if is_gvisor():
        # the kernel of the box counts the processes of this box alone. It has a few more than the commands may have, so that this program sees when there are too many
        known.append((resource.RLIMIT_NPROC, limits["processes"] + SPARE))

    def before():
        for what, most in known:
            hard = resource.getrlimit(what)[1]
            most = most if hard == resource.RLIM_INFINITY else min(most, hard)
            resource.setrlimit(what, (most, most))
        for number in (signal.SIGHUP, signal.SIGINT, signal.SIGQUIT, signal.SIGALRM, signal.SIGTERM, signal.SIGUSR1, signal.SIGUSR2, signal.SIGPIPE):
            signal.signal(number, signal.SIG_DFL)
        try:
            # when the memory of the box is gone, the system ends the command and not this program, which then says why
            with open("/proc/self/oom_score_adj", "w") as file:
                file.write("1000")
        except OSError:
            pass

    return before


def is_gvisor():
    with open("/proc/version") as file:
        return "gvisor" in file.read()


def environment(task):
    known = {
        "PATH": f"{HOME}/.local/bin:{HOME}/.npm/bin:/usr/local/bin:/usr/bin:/bin", "HOME": HOME, "TMPDIR": OTHER, "LANG": "C.UTF-8", "TZ": "UTC", "TERM": "dumb", "SHELL": "/bin/bash", "USER": "agent", "LOGNAME": "agent",
        # nobody reads page by page here, nobody answers a question, and colours are signs that nobody can read
        "PAGER": "cat", "GIT_PAGER": "cat", "GIT_TERMINAL_PROMPT": "0", "NO_COLOR": "1", "CI": "1", "DEBIAN_FRONTEND": "noninteractive", "PYTHONUNBUFFERED": "1", "PYTHONDONTWRITEBYTECODE": "1",
        # what can be loaded again is not kept with the case
        "XDG_CACHE_HOME": f"{OTHER}/cache", "PIP_CACHE_DIR": f"{OTHER}/cache/pip", "npm_config_cache": f"{OTHER}/cache/npm",
        "PIP_DISABLE_PIP_VERSION_CHECK": "1", "PIP_NO_INPUT": "1", "npm_config_prefix": f"{HOME}/.npm", "npm_config_update_notifier": "false", "npm_config_fund": "false", "npm_config_audit": "false",
        "MAVEN_ARGS": f"--batch-mode --no-transfer-progress --settings {HERE}/maven.xml -Dmaven.repo.local={OTHER}/cache/maven", "MAVEN_OPTS": "-Djansi.mode=strip",
    }
    if task.get("network"):
        for name in ("http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY"):
            known[name] = DOOR
        # programs of Node ask the door too, and do not say each time that this is new
        known["NODE_USE_ENV_PROXY"], known["NODE_OPTIONS"] = "1", "--disable-warning=UNDICI-EHPA"
        known["no_proxy"] = known["NO_PROXY"] = "localhost,127.0.0.1"
        # the first program of the box has put them together, when the company has authorities of its own
        for name in ("NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "REQUESTS_CA_BUNDLE", "CURL_CA_BUNDLE"):
            if os.environ.get(name):
                known[name] = os.environ[name]
        if known.get("SSL_CERT_FILE"):
            known["GIT_SSL_CAINFO"] = known["SSL_CERT_FILE"]
    git = task.get("git")
    if git:
        known["GIT_AUTHOR_NAME"], known["GIT_COMMITTER_NAME"] = git["name"], git["committer"]
        known["GIT_AUTHOR_EMAIL"] = known["GIT_COMMITTER_EMAIL"] = git["email"]
        # large files are fetched when somebody asks for them
        known["GIT_LFS_SKIP_SMUDGE"] = "1"
        # a repository has the address of its server, and only the door gives it
        rules = [(f"url.{door}.insteadOf", address) for address, door in git["at"]] + [("commit.gpgSign", "false"), ("advice.detachedHead", "false"), ("core.quotePath", "false"), ("init.defaultBranch", "main")]
        known["GIT_CONFIG_COUNT"] = str(len(rules))
        for number, (name, value) in enumerate(rules):
            known[f"GIT_CONFIG_KEY_{number}"], known[f"GIT_CONFIG_VALUE_{number}"] = name, value
    if "npm" in task.get("packages", ()):
        known["npm_config_registry"] = f"{PACKAGES}/npm/"
        # a list with versions keeps the addresses of the mirror, and npm asks the door in their place
        known["npm_config_replace_registry_host"] = "always"
    if "pypi" in task.get("packages", ()):
        known["PIP_INDEX_URL"] = known["UV_DEFAULT_INDEX"] = f"{PACKAGES}/pypi/simple/"
        known["PIP_TRUSTED_HOST"] = "packages.box"
    return known


# --- The folder ----------------------------------------------------------------------------------------------------------------------------------


def inside(path):
    """Where a name leads. What does not begin with a slash lies in the folder."""
    if not isinstance(path, str) or path == "" or "\0" in path:
        raise No("This is no name of a file.")
    return os.path.normpath(os.path.join(WORK, path))


def name_of(path):
    """As people and agents read it: without the folder, when it lies there."""
    if path == WORK:
        return "."
    return path[len(WORK) + 1:] if path.startswith(f"{WORK}/") else path


def why(error):
    known = {
        errno.ENOENT: "There is no such file.", errno.EISDIR: "This is a folder.", errno.ENOTDIR: "A part of this name is a file and no folder.", errno.EACCES: "Nobody may read or write this here.", errno.EROFS: "Only /work and /tmp can be written.",
        errno.ENOSPC: "The disk of the workbench is full.", errno.EDQUOT: "The disk of the workbench is full.", errno.ENAMETOOLONG: "This name is too long.", errno.ELOOP: "This is a link that leads nowhere.", errno.EFBIG: "This is larger than the disk of the workbench.",
        errno.EEXIST: "There is something else with this name.",
    }
    return known.get(error.errno, f"{os.strerror(error.errno or 0)}.")


class Changes:
    """What is new in the folder since the last time that somebody kept it."""

    def __init__(self, number, entries, gone, seen):
        self.number = number
        self.gone = gone
        self.seen = seen
        self.entries = entries
        self.files = [entry for entry in entries if entry["kind"] == "file"]
        self.ends = []
        at = 0
        for entry in self.files:
            entry["at"] = at
            at += entry["size"]
            self.ends.append(at)
        self.size = at


def scan():
    """Every entry of the folder with what it is, and what tells that it has changed. The time of the last change of a file cannot be set by a program."""
    entries, seen = [], {}
    left = [""]
    while left:
        folder = left.pop()
        try:
            with os.scandir(f"{WORK}/{folder}" if folder else WORK) as names:
                found = list(names)
        except OSError:
            continue
        for one in found:
            path = f"{folder}/{one.name}" if folder else one.name
            try:
                about = one.stat(follow_symlinks=False)
            except OSError:
                continue
            mode = stat.S_IMODE(about.st_mode) & 0o777
            if stat.S_ISDIR(about.st_mode):
                left.append(path)
                entry = {"path": path, "kind": "folder", "mode": mode}
                sign = (mode,)
            elif stat.S_ISREG(about.st_mode):
                entry = {"path": path, "kind": "file", "mode": mode, "size": about.st_size, "time": about.st_mtime_ns // 1_000_000}
                sign = (mode, about.st_size, about.st_mtime_ns, about.st_ctime_ns, about.st_ino)
            elif stat.S_ISLNK(about.st_mode):
                try:
                    to = os.readlink(os.path.join(WORK, path))
                except OSError:
                    continue
                entry = {"path": path, "kind": "link", "to": to}
                sign = (to,)
            else:
                # a pipe or a socket belongs to a program that is no more
                continue
            entries.append(entry)
            seen[path] = (entry["kind"], *sign)
    return entries, seen


class Bench:
    def __init__(self, task):
        self.task = task
        self.jobs = {}
        self.front = None
        self.folder = WORK
        self.answers = {}
        self.waiting = []
        self.known = {}
        self.pending = None
        self.number = 0
        self.begun = 0
        self.counted = 0.0
        self.selector = selectors.DefaultSelector()
        self.writing = None

    # --- What can be asked

    def folder_of(self, given):
        """Where a command begins. Without a word: where the last one ended."""
        folder = self.folder if given is None else inside(given)
        if given is None and not os.path.isdir(folder):
            folder = WORK
        if not os.path.isdir(folder):
            raise No(f"There is no folder {name_of(folder)}.")
        return folder

    def answer(self, ask, body):
        do = getattr(self, f"do_{ask.get('do')}", None)
        if do is None:
            raise No("Nobody here knows what this asks for.")
        return do(ask, body)

    def do_hello(self, ask, body):
        with open("/proc/version") as file:
            kernel = file.read().strip()[:200]
        return {"kernel": kernel}, b""

    def do_run(self, ask, body):
        if ask["id"] in self.jobs:
            return {}, b""
        if not ask.get("background") and self.front is not None:
            raise No("Another command is still at work.")
        job = Job(self, ask, body.decode("utf-8"))
        self.jobs[job.id] = job
        for old in [one for one in self.jobs.values() if one.ended is not None][:-REMEMBERED]:
            del self.jobs[old.id]
        if not job.background:
            self.front = job
        self.selector.register(job.pipe, selectors.EVENT_READ, job)
        return {}, b""

    def job(self, ask):
        job = self.jobs.get(ask["id"])
        if job is None:
            raise No("There is no such command here.")
        return job

    def do_look(self, ask, body):
        job = self.job(ask)
        bytes_, head, gap = job.output.kept()
        most = ask.get("most")
        if most is not None and len(bytes_) > most:
            gap, head, bytes_ = job.output.total - most, 0, bytes_[-most:]
        took = (job.ended or time.monotonic()) - job.began
        return {"running": job.ended is None, "code": job.code, "signal": job.signal, "why": job.why if job.ended is not None else None, "ms": round(took * 1000), "total": job.output.total, "head": head, "gap": gap, "folder": name_of(self.folder)}, bytes_

    def do_stop(self, ask, body):
        job = self.job(ask)
        if job.ended is None:
            job.end(ask.get("why", "stopped"))
        return {}, b""

    def do_state(self, ask, body):
        there = stats()
        own = {pid for job in self.jobs.values() for pid in job.left(there)}
        return {
            "memory": sum(there[pid][1] for pid in own), "processes": len(own), "disk": used(),
            "jobs": [{"id": job.id, "command": job.command[:500], "running": job.ended is None, "code": job.code, "signal": job.signal, "why": job.why, "ms": round(((job.ended or time.monotonic()) - job.began) * 1000), "total": job.output.total} for job in self.jobs.values() if job.background and not job.is_own][-50:],
        }, b""

    def begin_git(self, ask, body):
        """Whoever asks hears of it when it is over."""
        if ask["id"] not in self.jobs:
            job = Git(self, ask, body)
            self.jobs[job.id] = job
            self.selector.register(job.pipe, selectors.EVENT_READ, job)
        self.waiting.append((ask, None))

    def end_git(self, ask, job):
        if job is None:
            return say({"key": ask["key"], "is": "no", "why": "This was asked for again after it was over."})
        if job.words_said is None:
            job.words_said = job.words()
        bytes_ = bytes(job.output.head)
        self.more(ask, bytes_)
        say({"key": ask["key"], "is": "done", "code": job.code, "signal": job.signal, "why": job.why, "ms": round((job.ended - job.began) * 1000), "total": job.output.total, "errors": job.words_said})
        # a look that was long is made again when somebody asks for it once more
        if len(bytes_) > MOST_KEPT:
            self.jobs.pop(job.id, None)

    def do_put(self, ask, body):
        path = inside(ask["path"])
        kind = ask.get("kind", "file")
        if kind == "folder":
            os.makedirs(path, exist_ok=True)
            os.chmod(path, ask.get("mode", 0o755) | 0o700)
            return {}, b""
        os.makedirs(os.path.dirname(path), exist_ok=True)
        if kind == "link":
            self.clear(path)
            os.symlink(ask["to"], path)
            return {}, b""
        if ask.get("first", True):
            self.clear(path)
            # in place of what is there, and not through a link to somewhere else
            self.writing = (path, os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o644))
        if self.writing is None or self.writing[0] != path:
            raise No("The beginning of this file is missing.")
        handle = self.writing[1]
        try:
            view = memoryview(body)
            while view:
                view = view[os.write(handle, view):]
            if ask.get("last", True):
                os.fchmod(handle, ask.get("mode", 0o644) | 0o600)
                if ask.get("time") is not None:
                    os.utime(handle, ns=(ask["time"] * 1_000_000, ask["time"] * 1_000_000))
        except OSError:
            os.close(handle)
            self.writing = None
            raise
        if ask.get("last", True):
            os.close(handle)
            self.writing = None
        return {}, b""

    def do_put_all(self, ask, body):
        """Many small ones in one ask."""
        entries, at = json.loads(body[:ask["list"]]), ask["list"]
        for entry in entries:
            size = entry.get("size", 0)
            self.do_put({**entry, "first": True, "last": True}, body[at:at + size])
            at += size
        return {}, b""

    @staticmethod
    def clear(path):
        try:
            if stat.S_ISDIR(os.lstat(path).st_mode):
                raise No("There is a folder with this name.")
            os.unlink(path)
        except FileNotFoundError:
            pass

    def do_bytes_of(self, ask, body):
        """Of a file as it is. Only an ordinary file of the folder, also when a link leads to it."""
        path = os.path.realpath(inside(ask["path"]))
        if not path.startswith(f"{os.path.realpath(WORK)}/"):
            raise No("Only files in the folder of the workbench can be handed out.")
        handle = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(handle, "rb") as file:
            about = os.fstat(handle)
            if not stat.S_ISREG(about.st_mode):
                raise No("This is no file.")
            file.seek(ask.get("at", 0))
            return {"size": about.st_size}, file.read(min(ask.get("most", MOST_BODY), MOST_BODY))

    def text_of(self, path):
        if os.path.isdir(path):
            raise No("This is a folder. List it.")
        handle = os.open(path, os.O_RDONLY | os.O_NONBLOCK)
        with os.fdopen(handle, "rb") as file:
            about = os.fstat(handle)
            if not stat.S_ISREG(about.st_mode):
                raise No("This is no file.")
            if about.st_size > MOST_READ:
                raise No(f"This file has {about.st_size} bytes, which is too much to read in one piece. Look at a part of it with a command, such as head, tail or grep.")
            bytes_ = file.read(MOST_READ)
        for mark, name in ((codecs.BOM_UTF16_LE, "utf-16"), (codecs.BOM_UTF16_BE, "utf-16"), (codecs.BOM_UTF8, "utf-8-sig")):
            if bytes_.startswith(mark):
                return bytes_.decode(name, "replace"), name
        if b"\0" in bytes_[:8192]:
            raise No("This file is no text. Ask for what it is with the command file.")
        try:
            return bytes_.decode("utf-8"), "utf-8"
        except UnicodeDecodeError:
            return bytes_.decode("cp1252", "replace"), "windows-1252"

    def do_read(self, ask, body):
        path = inside(ask["path"])
        text, encoding = self.text_of(path)
        lines = text.splitlines(keepends=True)
        first = max(1, ask.get("from", 1))
        shown, size, taken = [], 0, 0
        for line in lines[first - 1:first - 1 + ask.get("lines", 2000)]:
            cut = line if len(line) <= 4000 else f"{line[:4000]}… ({len(line)} signs)\n"
            size += len(cut.encode("utf-8", "replace"))
            if size > ask.get("most", 100_000):
                break
            shown.append(cut)
            taken += 1
        return {"from": first, "to": first - 1 + taken, "lines": len(lines), "encoding": encoding, "path": name_of(path)}, "".join(shown).encode("utf-8", "replace")

    def do_write(self, ask, body):
        path = inside(ask["path"])
        was = os.path.lexists(path)
        self.write(path, body)
        return {"path": name_of(path), "isNew": not was}, b""

    def write(self, path, bytes_):
        """All of it or nothing: a full disk leaves the file as it was. A link stays one, and what it leads to is written."""
        target = os.path.realpath(path)
        if os.path.isdir(target):
            raise No("This is a folder.")
        os.makedirs(os.path.dirname(target), exist_ok=True)
        try:
            mode = stat.S_IMODE(os.stat(target).st_mode)
        except OSError:
            mode = 0o644
        aside = os.path.join(os.path.dirname(target), f".{self.number}-{time.monotonic_ns()}.part")
        try:
            handle = os.open(aside, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(handle, "wb") as file:
                file.write(bytes_)
            os.chmod(aside, mode)
            os.replace(aside, target)
        except OSError:
            try:
                os.unlink(aside)
            except OSError:
                pass
            raise

    def do_change(self, ask, body):
        """Puts one text in place of another one. The old one stands first in the body, and the head says how long it is."""
        path = inside(ask["path"])
        old, new = body[:ask["old"]].decode("utf-8"), body[ask["old"]:].decode("utf-8")
        text, encoding = self.text_of(path)
        # who read the lines of a file of Windows did not see how they end
        if old not in text and "\r\n" in text and "\r" not in old:
            old, new = old.replace("\n", "\r\n"), new.replace("\r\n", "\n").replace("\n", "\r\n")
        times = text.count(old) if old else 0
        if times == 0:
            raise No("This text does not stand in the file. Read the file again and copy the text exactly, with its spaces.")
        if times > 1 and not ask.get("all"):
            raise No(f"This text stands {times} times in the file. Give more of what stands around it, or say that all are meant.")
        try:
            bytes_ = text.replace(old, new).encode("cp1252" if encoding == "windows-1252" else encoding)
        except UnicodeEncodeError:
            raise No("The file is written in Windows-1252, and the new text has signs that it does not know.") from None
        self.write(path, bytes_)
        line = text[:text.index(old)].count("\n") + 1
        return {"path": name_of(path), "times": times, "line": line}, b""

    def do_list(self, ask, body):
        path = inside(ask.get("path") or ".")
        lines, most = [], ask.get("most", 500)
        deep = max(1, min(ask.get("depth", 1), 10))

        def go(folder, level):
            with os.scandir(folder) as found:
                names = sorted(found, key=lambda one: (not one.is_dir(follow_symlinks=False), one.name))
            for one in names:
                if len(lines) >= most:
                    lines.append(None)
                    return
                if folder == WORK and one.name == ".home":
                    continue
                about = one.stat(follow_symlinks=False)
                name = name_of(one.path)
                if one.is_symlink():
                    lines.append(f"{name} -> {os.readlink(one.path)}")
                elif one.is_dir():
                    lines.append(f"{name}/")
                    if level < deep:
                        go(one.path, level + 1)
                        if lines and lines[-1] is None:
                            return
                else:
                    lines.append(f"{name}  {about.st_size}")

        go(path, 1)
        cut = bool(lines) and lines[-1] is None
        return {"path": name_of(path), "cut": cut, "count": len(lines) - cut}, "\n".join(line for line in lines if line is not None).encode("utf-8", "replace")

    def do_find(self, ask, body):
        """Files by their name, or lines by a text in them."""
        root = inside(ask.get("path") or ".")
        name, words = ask.get("name"), body.decode("utf-8")
        try:
            wanted = re.compile(words if ask.get("pattern") else re.escape(words), re.IGNORECASE if ask.get("any_case") else 0) if words else None
        except re.error as error:
            raise No(f"This is no pattern: {error}.") from None
        if not name and not wanted:
            raise No("Say which name or which text is looked for.")
        if not os.path.exists(root):
            raise No("There is no such folder.")
        hits, looked, until = [], 0, time.monotonic() + SEARCH_SECONDS
        cut = False
        for folder, folders, names in os.walk(root, followlinks=False):
            folders[:] = sorted(one for one in folders if not (folder == WORK and one == ".home") and (ask.get("hidden") or one not in (".git", "node_modules")))
            for one in sorted(names):
                path = os.path.join(folder, one)
                short = name_of(path)
                if name and not (fnmatch.fnmatch(one, name) or fnmatch.fnmatch(short, name)):
                    continue
                if len(hits) >= MOST_HITS or time.monotonic() > until:
                    cut = True
                    break
                if not wanted:
                    hits.append(short)
                    continue
                looked += 1
                try:
                    if not stat.S_ISREG(os.lstat(path).st_mode):
                        continue
                    text, _ = self.text_of(path)
                except (No, OSError):
                    continue
                for number, line in enumerate(text.splitlines(), 1):
                    if wanted.search(line[:20_000]):
                        hits.append(f"{short}:{number}: {line.strip()[:300]}")
                        if len(hits) >= MOST_HITS:
                            break
            if cut:
                break
        return {"cut": cut or len(hits) >= MOST_HITS, "count": len(hits), "looked": looked}, "\n".join(hits).encode("utf-8", "replace")

    # --- Keeping the folder

    def do_changes(self, ask, body):
        """What is new since the folder was kept last. `all`: everything in it. The answer is one JSON in as many pieces as it needs."""
        entries, seen = scan()
        before = {} if ask.get("all") else self.known
        self.number += 1
        changed = [entry for entry in entries if before.get(entry["path"]) != seen[entry["path"]]]
        gone = [path for path in before if path not in seen]
        self.pending = Changes(self.number, changed, gone, seen)
        text = json.dumps({"entries": changed, "gone": gone}, ensure_ascii=True, separators=(",", ":")).encode()
        self.more(ask, text)
        return {"number": self.number, "size": self.pending.size, "all": len(entries)}, b""

    @staticmethod
    def more(ask, bytes_):
        for at in range(0, len(bytes_), MOST_BODY):
            say({"key": ask["key"], "is": "piece"}, bytes_[at:at + MOST_BODY])

    def do_changed_bytes(self, ask, body):
        """A part of what all changed files hold, one behind the other. One that a program writes meanwhile may be a mix, and keeps its length."""
        changes = self.pending
        if changes is None or changes.number != ask["number"]:
            raise No("The folder has been looked at again since then.")
        at, end = ask["at"], min(changes.size, ask["at"] + ask["most"])
        nth = bisect.bisect_right(changes.ends, at)
        while at < end:
            entry = changes.files[nth]
            offset = at - entry["at"]
            size = min(entry["size"] - offset, end - at, MOST_BODY)
            if size > 0:
                piece = b""
                try:
                    handle = os.open(os.path.join(WORK, entry["path"]), os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
                    with os.fdopen(handle, "rb") as file:
                        file.seek(offset)
                        piece = file.read(size)
                except OSError:
                    pass
                say({"key": ask["key"], "is": "piece"}, piece + b"\0" * (size - len(piece)))
                at += size
            if at >= entry["at"] + entry["size"]:
                nth += 1
        return {}, b""

    def do_kept(self, ask, body):
        """Somebody has it, so the next time only what is new since then counts."""
        if ask.get("asItIs"):
            self.known = scan()[1]
        elif self.pending is not None and self.pending.number == ask["number"]:
            self.known = self.pending.seen
            self.pending = None
        return {}, b""

    def do_begin_in(self, ask, body):
        self.folder = self.folder_of(ask["folder"])
        return {}, b""

    # --- Work

    def told(self, ask, body):
        key = ask.get("key")
        if ask["do"] == "look" and ask.get("wait"):
            self.waiting.append((ask, time.monotonic() + ask["wait"] / 1000))
            return
        if ask["do"] == "git":
            try:
                self.begin_git(ask, body)
            except No as no:
                say({"key": key, "is": "no", "why": str(no)})
            except OSError as error:
                say({"key": key, "is": "no", "why": why(error)})
            except (KeyError, TypeError, ValueError):
                say({"key": key, "is": "no", "why": "This ask cannot be read."})
            return
        # what changes something is done once, also when it is asked for again because the answer was lost
        name = ask.get("once")
        once = ask["do"] in ("write", "change") and name is not None
        if once and name in self.answers:
            say({**self.answers[name], "key": key})
            return
        try:
            head, bytes_ = self.answer(ask, body)
            head = {"key": key, "is": "done", **head}
        except No as no:
            head, bytes_ = {"key": key, "is": "no", "why": str(no)}, b""
        except OSError as error:
            head, bytes_ = {"key": key, "is": "no", "why": why(error)}, b""
        except (KeyError, TypeError, ValueError):
            head, bytes_ = {"key": key, "is": "no", "why": "This ask cannot be read."}, b""
        if once:
            self.answers[name] = dict(head)
            for old in list(self.answers)[:-REMEMBERED]:
                del self.answers[old]
        say(head, bytes_)

    def look_after(self):
        """Counts what the commands use, takes away what they leave behind, and answers whoever waits for one."""
        now = time.monotonic()
        if any(job.ended is None for job in self.jobs.values()) and now - self.counted >= COUNT_SECONDS or any(job.ended is None and (job.is_own or job is self.front) and job.child.poll() is not None for job in self.jobs.values()):
            self.counted = now
            self.count(now)
        still = []
        for ask, until in self.waiting:
            job = self.jobs.get(ask["id"])
            if ask["do"] == "git":
                if job is None or job.ended is not None:
                    self.end_git(ask, job)
                else:
                    still.append((ask, until))
            elif job is None or job.ended is not None or now >= until or job.output.total > ask.get("after", job.output.total):
                self.told({**ask, "wait": 0}, b"")
            else:
                still.append((ask, until))
        self.waiting = still

    def count(self, now):
        there = stats()
        me = os.getpid()
        live = [job for job in self.jobs.values() if job.ended is None]
        owner = {pid: job for job in live for pid in job.pids}
        # whoever was started by one of a command belongs to it, and stays with it when its parent goes
        for _ in range(64):
            found = [(pid, owner[parent]) for pid, (parent, _, _) in there.items() if pid not in owner and parent in owner]
            if not found:
                break
            for pid, job in found:
                owner[pid] = job
                job.pids.add(pid)
        for pid, (parent, _, is_over) in there.items():
            if parent == me and pid not in owner and not is_over:
                # its parent went before anybody saw it
                if self.front is not None:
                    self.front.pids.add(pid)
                else:
                    kill(pid)
        limits = self.task["limits"]
        left = {job.id: job.left(there) for job in live}
        for job in live:
            if job.child.poll() is not None and not job.background or job.child.returncode is not None and not left[job.id]:
                self.over(job, there)
            elif job.wish is not None and now - job.wish > MERCY_SECONDS:
                job.tell(signal.SIGKILL)
            elif now - job.began > job.seconds:
                job.end("time")
        live = [job for job in live if job.ended is None and job.why is None]
        # the quick count takes what is shared once for each process, so nothing ends before the exact one
        weights = {job.id: weight(left[job.id], there) for job in live} if sum(there[pid][1] for job in live for pid in left[job.id]) > limits["memory"] else {}
        if sum(weights.values()) > limits["memory"]:
            # they are read one after the other. One that ends meanwhile leaves its part of what is shared to those that are read later, and it counts twice: so it is looked at again
            weights = {job.id: weight(left[job.id], there) for job in live}
        if sum(weights.values()) > limits["memory"]:
            max(live, key=lambda job: weights[job.id]).end("memory")
        elif live and used() > limits["disk"]:
            live[-1].end("disk")
        elif live and sum(len(left[job.id]) for job in live) >= limits["processes"]:
            most = max(live, key=lambda job: len(left[job.id]))
            most.end("processes")
            # there is no room for a kind word: whatever it starts meanwhile takes the place of what has gone
            most.wish = 0
            most.tell(signal.SIGKILL)
        reap(self.jobs.values())

    def over(self, job, there):
        """The command has ended. In front, whatever it has left behind ends too."""
        for _ in range(100):
            job.tell(signal.SIGKILL)
            there = stats()
            for pid, (parent, _, is_over) in there.items():
                if (parent in job.pids or parent == os.getpid() and not job.background and not any(pid in other.pids for other in self.jobs.values())) and not is_over:
                    job.pids.add(pid)
            reap([job])
            if not job.left(there):
                break
            time.sleep(0.01)
        if job.pipe is not None:
            self.selector.unregister(job.pipe)
            job.read()
            if job.pipe is not None:
                os.close(job.pipe)
                job.pipe = None
        code = job.child.wait()
        job.code, job.signal = (code, None) if code >= 0 else (None, -code)
        if job.why is None and job.signal == signal.SIGKILL:
            # nobody here did it, so it was the system, which had no memory left for it
            job.why = "memory"
        job.ended = time.monotonic()
        job.pids.clear()
        if not job.background:
            self.front = None
            try:
                with open(job.after) as file:
                    folder = file.read().rstrip("\n")
                if os.path.isdir(folder):
                    self.folder = folder
            except (OSError, ValueError):
                pass
        try:
            os.unlink(job.after)
        except OSError:
            pass

    def work(self):
        frames = Frames()
        self.selector.register(0, selectors.EVENT_READ, None)
        while True:
            busy = bool(self.waiting) or any(job.ended is None for job in self.jobs.values())
            for key, _ in self.selector.select(LOOK_SECONDS if busy else None):
                job = key.data
                if job is not None:
                    if job.pipe is not None and not job.read():
                        self.selector.unregister(key.fd)
                    continue
                piece = os.read(0, PIECE)
                if piece == b"":
                    return
                for ask, body in frames.add(piece):
                    self.told(ask, body)
            self.look_after()


def used():
    if WORK != "/work":
        return sum(entry.get("size", 0) for entry in scan()[0])
    room = os.statvfs(WORK)
    return (room.f_blocks - room.f_bfree) * room.f_frsize


def kill(pid):
    try:
        os.kill(pid, signal.SIGKILL)
    except OSError:
        pass


def reap(jobs):
    """Orphans of the commands come here when they end. The commands themselves are waited for where they belong."""
    own = {job.child.pid for job in jobs}
    for name in os.listdir("/proc"):
        if not name.isdigit() or int(name) in own:
            continue
        try:
            os.waitpid(int(name), os.WNOHANG)
        except OSError:
            continue


def main():
    libc = ctypes.CDLL(None, use_errno=True)
    # nobody of the same user may look into this program (PR_SET_DUMPABLE), and what a command leaves behind comes to it (PR_SET_CHILD_SUBREAPER)
    libc.prctl(4, 0, 0, 0, 0)
    libc.prctl(36, 1, 0, 0, 0)
    for number in (signal.SIGHUP, signal.SIGINT, signal.SIGQUIT, signal.SIGALRM, signal.SIGTERM, signal.SIGUSR1, signal.SIGUSR2):
        signal.signal(number, lambda *_: None)
    with open(sys.argv[1]) as file:
        task = json.load(file)
    os.makedirs(HOME, exist_ok=True)
    Bench(task).work()


if __name__ == "__main__":
    main()
