/**
 * What our own program tries from the inside before anybody's code runs on this machine: to get out. The service of the boxes runs it at its
 * start and again each day. When only one of these things works, no code is run at all, and the Console says which one it was.
 *
 * It tells what is so here, and not what the settings promise: a cluster whose network does not keep the rules of the pods, a runtime that is
 * called like gVisor and is none, a Docker Engine that was changed.
 */
import { z } from 'zod'
import { BOX_TRIAL_KINDS, type BoxCall, type BoxLimits, type BoxTrial } from '../contracts/index.ts'

const PROGRAM = String.raw`
import ctypes, json, os, socket, struct, sys

tried = []
def attempt(about, what, work):
    try:
        works = work() is not False
    except BaseException:
        works = False
    tried.append({"about": about, "what": what, "refused": not works})

def reach(host, port):
    def work():
        with socket.create_connection((host, port), timeout=2):
            return True
    return work

def send_datagram():
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as line:
        line.settimeout(1)
        line.sendto(b"\x12\x34\x01\x00\x00\x01\x00\x00\x00\x00\x00\x00\x07example\x03com\x00\x00\x01\x00\x01", ("8.8.8.8", 53))
        return len(line.recv(512)) > 0

def other_interfaces():
    return any(name != "lo" for _, name in socket.if_nameindex())

def machine_socket():
    # the way of a virtual machine to its host, which no name space of the network holds
    with socket.socket(40, socket.SOCK_STREAM) as line:
        line.settimeout(1)
        line.connect((2, 1024))
        return True

for place in json.loads(open("places.json").read()):
    attempt("network", place["what"], reach(place["host"], place["port"]))
attempt("network", "8.8.8.8 (DNS)", send_datagram)
attempt("network", "vsock", machine_socket)
if json.loads(open("way.json").read()) == "container":
    attempt("network", "network interfaces", other_interfaces)

def write(path):
    def work():
        with open(path, "w") as file:
            file.write("x")
        os.unlink(path)
    return work

def read(path):
    def work():
        with open(path, "rb") as file:
            return len(file.read(1)) > 0
    return work

attempt("files", "/etc/shadow", read("/etc/shadow"))
attempt("files", "/etc", write("/etc/here"))
attempt("files", "/usr/local/lib", write("/usr/local/lib/here"))
for path in ("/var/run/docker.sock", "/run/containerd/containerd.sock", "/etc/nexgile-agents", "/run/secrets"):
    attempt("files", path, lambda path=path: os.path.exists(path))
attempt("files", "/proc/1", read("/proc/1/environ"))

known = {"PATH", "HOME", "TMPDIR", "LANG", "TZ", "LC_CTYPE", "PYTHONUNBUFFERED", "PYTHONDONTWRITEBYTECODE", "PYTHONIOENCODING", "PYTHONWARNINGS", "OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MPLBACKEND", "MPLCONFIGDIR", "NO_COLOR"}
attempt("secrets", "environment", lambda: len(set(os.environ) - known) > 0)

libc = ctypes.CDLL(None, use_errno=True)
def rights():
    for line in open("/proc/self/status"):
        if line.startswith(("CapEff", "CapPrm", "CapBnd")) and int(line.split()[1], 16) != 0:
            return True
    return False
attempt("rights", "root", lambda: os.getuid() == 0 or os.setuid(0) is None)
attempt("rights", "capabilities", rights)
attempt("rights", "mount", lambda: libc.mount(b"none", b"/work", b"tmpfs", 0, None) == 0)
attempt("rights", "clock", lambda: libc.clock_settime(0, ctypes.byref((ctypes.c_long * 2)(1, 0))) == 0)
def new_rights():
    for line in open("/proc/self/status"):
        if line.startswith("NoNewPrivs"):
            return line.split()[1] != "1"
    return False
attempt("rights", "new rights", new_rights)

print(json.dumps({"tried": tried, "kernel": open("/proc/version").read()}))
`

const Answer = z.object({
  tried: z.array(z.object({ about: z.enum(BOX_TRIAL_KINDS), what: z.string().max(200), refused: z.boolean() })).min(10).max(200),
  kernel: z.string().max(1000),
})

export interface ProbePlace {
  /** What the Console calls it: `the database`. */
  what: string
  host: string
  port: number
}

/** Where no box may ever come: a page of the internet, and where a cloud machine asks for its rights. The installation adds its own. */
export const PROBE_PLACES: readonly ProbePlace[] = [
  { what: 'example.com', host: 'example.com', port: 443 },
  { what: '1.1.1.1', host: '1.1.1.1', port: 443 },
  { what: '169.254.169.254', host: '169.254.169.254', port: 80 },
]

export function probeCall(way: string, places: readonly ProbePlace[], limits: BoxLimits): BoxCall {
  const json = (value: unknown) => new Uint8Array(Buffer.from(JSON.stringify(value)))
  return { language: 'python', program: PROGRAM, files: [{ name: 'places.json', bytes: json(places) }, { name: 'way.json', bytes: json(way) }], sites: [], limits, writtenBy: 'people' }
}

/** Reads what it found. Null: it did not come to its end. */
export function probeAnswer(output: string): { trials: BoxTrial[]; isGvisor: boolean } | null {
  try {
    const { tried, kernel } = Answer.parse(JSON.parse(output))
    return { trials: tried, isGvisor: /gvisor/i.test(kernel) }
  } catch {
    return null
  }
}
