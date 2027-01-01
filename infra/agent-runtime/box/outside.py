"""The walls of a sealed box in a machine of another company (APP-4, #2149), such as a sandbox of E2B.

At home a container of gVisor is the box, and Docker or Kubernetes makes its walls. Over there somebody gets a whole machine, with a kernel of its own
between it and all others, and what is in it belongs to whoever asked for it. So this program makes the same box in that machine, out of the same parts,
before `inside.py` begins: no network but its own, no rights, a folder of its own, nothing to see of the machine, and the same limits.

It is started as root, with one argument: what the box may have, as JSON. Its standard input and output become those of `inside.py`. When one of the
walls cannot be made, nothing runs: it says why in one line of its errors, after `box: `, and ends with 78.
`packages/agent-runtime/src/outside-places/e2b/maker.ts` starts it.
"""
import ctypes
import fcntl
import json
import os
import platform
import resource
import signal
import socket
import struct
import sys

# nobody else has it: packages/agent-runtime/src/box/maker.ts names the same
BOX_USER = 65531
ROOT = "/run/nexgile-box"
GROUP = "/sys/fs/cgroup"
MB = 1024 * 1024

# linux/sched.h
NEW_MOUNTS, NEW_NAMES, NEW_TALKS, NEW_PROCESSES, NEW_NETWORK, NEW_GROUPS = 0x00020000, 0x04000000, 0x08000000, 0x20000000, 0x40000000, 0x02000000
# every flag of `clone` that makes a new name space, as in packages/agent-runtime/src/box/seccomp.ts
NEW_NAME_SPACES = 0x7E020080
# linux/mount.h
READ_ONLY, NO_SUID, NO_DEV, NO_EXEC, REMOUNT, BIND, REC, PRIVATE, STRICT_TIME = 1, 2, 4, 8, 32, 4096, 16384, 1 << 18, 1 << 24
DETACH = 2
# linux/prctl.h
DEATH_SIGNAL, DROP_RIGHT, NO_NEW_RIGHTS, SET_FILTER, AMBIENT, AMBIENT_CLEAR = 1, 24, 38, 22, 47, 4

# What the box sees of the machine, to read alone. There is no shell and no other program of the system in it, as at home
SEEN = ("/usr/local", "/usr/lib", "/usr/lib64", "/usr/share/zoneinfo", "/usr/share/ca-certificates", "/etc/ssl", "/opt/matplotlib", "/box")
SEEN_FILES = ("/etc/ld.so.cache", "/etc/nsswitch.conf", "/etc/os-release")
DEVICES = ("null", "zero", "full", "random", "urandom")

# What no program needs to calculate something, by the numbers of x86-64 (arch/x86/entry/syscalls/syscall_64.tbl): other name spaces and mounts, tracing,
# the keys of the kernel, its own programs, io_uring, userfaultfd, modules, and the clock
REFUSED = (
    101, 103, 155, 159, 161, 163, 164, 165, 166, 167, 168, 169, 175, 176, 179, 227, 246, 248, 249, 250, 272, 298, 304, 305, 308, 310, 311, 313, 320, 321, 323,
    425, 426, 427, 428, 429, 430, 431, 432, 433, 442,
)
SOCKET, CLONE, CLONE3 = 41, 56, 435
# the calls of another kind of processor, which the numbers above say nothing of
OTHER_KIND = 0x40000000
X86_64 = 0xC000003E
# inside the box: files, and its own network
FAMILIES = (socket.AF_UNIX, socket.AF_INET, socket.AF_INET6)

libc = ctypes.CDLL(None, use_errno=True)


class NoWall(Exception):
    """Why there is no box, for whoever installed it."""


def call(what, name, *values):
    if getattr(libc, name)(*values) != 0:
        raise NoWall(f"{what} ({os.strerror(ctypes.get_errno())})")


def mount(source, target, kind, flags, more=None):
    call(f"{target} cannot be put into the box", "mount", source.encode(), (ROOT + target if kind != "old" else target).encode(), None if kind in (None, "old") else kind.encode(), ctypes.c_ulong(flags), more and more.encode())


def group(limits):
    """The memory and the processes of the box, counted by the kernel. Gives the file in which it says how often it had to end a program for its memory."""
    if os.path.exists(f"{GROUP}/cgroup.controllers"):
        memory = processes = f"{GROUP}/nexgile-box"
        values = (("memory.max", limits["memory"]), ("memory.swap.max", 0)), (("pids.max", limits["processes"]),)
        events = f"{memory}/memory.events"
    elif os.path.exists(f"{GROUP}/memory/memory.limit_in_bytes"):
        # the older way, one tree for each of them
        memory, processes = f"{GROUP}/memory/nexgile-box", f"{GROUP}/pids/nexgile-box"
        values = (("memory.limit_in_bytes", limits["memory"]), ("memory.memsw.limit_in_bytes", limits["memory"])), (("pids.max", limits["processes"]),)
        events = f"{memory}/memory.oom_control"
    else:
        raise NoWall("the kernel of this machine counts nobody's memory")
    try:
        if memory == processes:
            with open(f"{GROUP}/cgroup.subtree_control") as file:
                known = file.read().split()
            for name in {"memory", "pids"} - set(known):
                with open(f"{GROUP}/cgroup.subtree_control", "w") as file:
                    file.write(f"+{name}")
        for folder, its in zip((memory, processes), values):
            os.makedirs(folder, exist_ok=True)
            for name, value in its:
                # a kernel that knows no swap has no file for it
                if "sw" in name and not os.path.exists(f"{folder}/{name}"):
                    continue
                with open(f"{folder}/{name}", "w") as file:
                    file.write(str(value))
            with open(f"{folder}/cgroup.procs", "w") as file:
                file.write(str(os.getpid()))
    except OSError as error:
        raise NoWall(f"the memory of a box cannot be held in this machine ({error.strerror})") from None
    return events


def has_room(limits):
    with open("/proc/meminfo") as file:
        there = int(file.readline().split()[1]) * 1024
    if there < limits["memory"]:
        raise NoWall(f"the machines of this template have {there // MB} MB of memory, and a box needs {-(-limits['memory'] // MB)} MB. Make the template with more")


def own_network():
    """The box reaches itself, and nobody else: its door to the allowed sites stands there."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as line:
        flags = struct.unpack("16sh", fcntl.ioctl(line, 0x8913, struct.pack("16sh", b"lo", 0)))[1]
        fcntl.ioctl(line, 0x8914, struct.pack("16sh", b"lo", flags | 1))


def folders(limits):
    """A root of its own, with what the box may read, three folders to write in, and nothing else of the machine."""
    mount("none", "/", "old", REC | PRIVATE)
    os.makedirs(ROOT, exist_ok=True)
    call("the box gets no folder", "mount", b"tmpfs", ROOT.encode(), b"tmpfs", ctypes.c_ulong(NO_SUID | NO_DEV), b"size=4m,mode=0755")
    for path in SEEN:
        if not os.path.isdir(path):
            continue
        os.makedirs(ROOT + path, exist_ok=True)
        mount(path, path, None, BIND | REC)
        mount("none", path, None, BIND | REMOUNT | READ_ONLY | NO_SUID | NO_DEV)
    for path in SEEN_FILES:
        if not os.path.isfile(path):
            continue
        with open(path, "rb") as known, open(ROOT + path, "wb") as file:
            file.write(known.read())
    for name, path in (("lib", "usr/lib"), ("lib64", "usr/lib64")):
        if os.path.islink(f"/{name}"):
            os.symlink(path, f"{ROOT}/{name}")
    for path, text in (("/etc/passwd", f"box:x:{BOX_USER}:{BOX_USER}:box:/tmp:/nowhere\n"), ("/etc/group", f"box:x:{BOX_USER}:\n"), ("/etc/hosts", "127.0.0.1 localhost box\n")):
        with open(ROOT + path, "w") as file:
            file.write(text)
    os.makedirs(f"{ROOT}/dev")
    for name in DEVICES:
        with open(f"{ROOT}/dev/{name}", "w"):
            pass
        mount(f"/dev/{name}", f"/dev/{name}", None, BIND)
    os.makedirs(f"{ROOT}/proc")
    mount("proc", "/proc", "proc", NO_SUID | NO_DEV | NO_EXEC)
    mine = f"uid={BOX_USER},gid={BOX_USER},mode=0700"
    for path, size in (("/work", limits["disk"]), ("/tmp", limits["temporary"]), ("/run/box", 2 * MB)):
        os.makedirs(ROOT + path)
        mount("tmpfs", path, "tmpfs", NO_SUID | NO_DEV | NO_EXEC, f"size={size},{mine}")
    os.chdir(ROOT)
    # the old root lies above the new one for a moment, and then nobody finds it any more
    call("the box gets no root of its own", "syscall", ctypes.c_long(155), b".", b".")
    call("the machine cannot be hidden from the box", "umount2", b".", DETACH)
    call("the box cannot be closed", "mount", b"none", b"/", None, ctypes.c_ulong(REMOUNT | BIND | READ_ONLY | NO_SUID | NO_DEV), None)
    os.chdir("/work")


def without_rights():
    os.setgroups([])
    for right in range(64):
        # behind the last one that this kernel knows it says so
        if libc.prctl(DROP_RIGHT, right, 0, 0, 0) != 0:
            break
    libc.prctl(AMBIENT, AMBIENT_CLEAR, 0, 0, 0)
    os.setresgid(BOX_USER, BOX_USER, BOX_USER)
    os.setresuid(BOX_USER, BOX_USER, BOX_USER)
    call("programs of the box could get new rights", "prctl", NO_NEW_RIGHTS, 1, 0, 0, 0)
    with open("/proc/self/status") as file:
        rights = {line.split(":")[0]: line.split()[1] for line in file if line.startswith("Cap")}
    if any(int(value, 16) != 0 for name, value in rights.items()):
        raise NoWall("the rights of the machine cannot be taken from the box")


def step(code, value, yes=0, no=0):
    return struct.pack("HBBI", code, yes, no, value)


def calls():
    """What the box may not ask the kernel for, as a program of it (linux/filter.h): each line loads something, compares it, or gives the answer."""
    load, equal, at_least, has_bits, answer = 0x20, 0x15, 0x35, 0x45, 0x06
    allow, not_permitted, not_there, end = 0x7FFF0000, 0x00050000 | 1, 0x00050000 | 38, 0x80000000
    number, processor, first = 0, 4, 16
    lines = [step(load, processor), step(equal, X86_64, 1), step(answer, end), step(load, number)]
    lines += [step(at_least, OTHER_KIND, 0, 1), step(answer, not_permitted)]
    for one in REFUSED:
        lines += [step(equal, one, 0, 1), step(answer, not_permitted)]
    # libraries that hear "not there" take `clone`, whose flags can be looked at
    lines += [step(equal, CLONE3, 0, 1), step(answer, not_there)]
    lines += [step(equal, CLONE, 0, 4), step(load, first), step(has_bits, NEW_NAME_SPACES, 0, 1), step(answer, not_permitted), step(answer, allow)]
    lines += [step(equal, SOCKET, 0, len(FAMILIES) + 2), step(load, first)]
    lines += [step(equal, int(family), len(FAMILIES) - at, 0) for at, family in enumerate(FAMILIES)]
    lines += [step(answer, not_permitted), step(answer, allow)]
    text = ctypes.create_string_buffer(b"".join(lines), 8 * len(lines))
    program = struct.pack("HxxxxxxP", len(lines), ctypes.addressof(text))
    call("the kernel of this machine keeps no list of calls", "prctl", SET_FILTER, 2, ctypes.create_string_buffer(program, len(program)), 0, 0)


def box(limits):
    own_network()
    socket.sethostname("box")
    folders(limits)
    without_rights()
    libc.prctl(DEATH_SIGNAL, signal.SIGKILL, 0, 0, 0)
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    resource.setrlimit(resource.RLIMIT_NOFILE, (1024, 1024))
    os.closerange(3, 1024)
    calls()
    os.execve("/usr/local/bin/python3", ["/usr/local/bin/python3", "-I", "-S", "-B", "/box/inside.py"], {"PATH": "/usr/local/bin", "LANG": "C.UTF-8", "LD_LIBRARY_PATH": "/usr/local/lib"})


def say_why(why):
    os.write(2, f"box: {why}\n".encode())


def main():
    limits = json.loads(sys.argv[1])
    try:
        if os.getuid() != 0:
            raise NoWall("it is not started as root")
        if platform.machine() != "x86_64":
            raise NoWall(f"the machine has the processor {platform.machine()}, and its calls are not known here")
        has_room(limits)
        # opened now: the way to it goes away with the root of the machine
        events = open(group(limits))
        call("the box gets no name spaces", "unshare", NEW_MOUNTS | NEW_NAMES | NEW_TALKS | NEW_PROCESSES | NEW_NETWORK | NEW_GROUPS)
        first = os.fork()
    except (NoWall, OSError) as error:
        say_why(error)
        sys.exit(78)
    if first == 0:
        try:
            box(limits)
        except BaseException as error:
            say_why(error)
        os._exit(78)
    # the box has them, and would not hear that nobody writes any more
    os.close(0)
    os.close(1)
    _, how = os.waitpid(first, 0)
    code = os.waitstatus_to_exitcode(how)
    ended = dict(line.split() for line in events).get("oom_kill", "0")
    # the kernel took the first program itself because the box had no memory left
    sys.exit(137 if code == -signal.SIGKILL and ended != "0" else abs(code))


if __name__ == "__main__":
    main()
