"""Check 11 (RUN-09): calls each syscall the runner's seccomp profile must refuse, through ctypes, with arguments that
would fail with another error (EFAULT, EINVAL, EBADF) if the call reached the kernel, and prints `name=<errno name>`
for each. EPERM or ENOSYS means the filter refused it; anything else, or success, means it reached the kernel.
run.sh copies this file into the runner's volume; the agent runs it with the image's Python (uv python find 3.12)."""
import ctypes
import errno
import os
import platform

NUMBERS = {
    "x86_64": {"bpf": 321, "perf_event_open": 298, "keyctl": 250, "add_key": 248, "request_key": 249,
               "kexec_load": 246, "init_module": 175, "finit_module": 313, "delete_module": 176,
               "open_by_handle_at": 304, "userfaultfd": 323},
    "aarch64": {"bpf": 280, "perf_event_open": 241, "keyctl": 219, "add_key": 217, "request_key": 218,
                "kexec_load": 104, "init_module": 105, "finit_module": 273, "delete_module": 106,
                "open_by_handle_at": 265, "userfaultfd": 282},
}
# Arguments per call: null pointers and invalid values, so an unfiltered call fails in the kernel with its own error
ARGS = {
    "bpf": (5, 0, 0),                      # BPF_PROG_LOAD, attr NULL
    "perf_event_open": (0, 0, -1, -1, 0),  # attr NULL
    "keyctl": (0, -3, 0),                  # KEYCTL_GET_KEYRING_ID of the session keyring: succeeds when unfiltered
    "add_key": (0, 0, 0, 0, 0),
    "request_key": (0, 0, 0, 0),
    "kexec_load": (0, 0, 0, 0),
    "init_module": (0, 0, 0),
    "finit_module": (-1, 0, 0),
    "delete_module": (0, 0),
    "open_by_handle_at": (-1, 0, 0),
    "userfaultfd": (0,),
}

libc = ctypes.CDLL(None, use_errno=True)
libc.syscall.restype = ctypes.c_long
numbers = NUMBERS[platform.machine()]
for name, number in numbers.items():
    ctypes.set_errno(0)
    result = libc.syscall(ctypes.c_long(number), *[ctypes.c_long(a) for a in ARGS[name]])
    err = ctypes.get_errno()
    if result >= 0:
        print(f"{name}=SUCCEEDED")
        if name == "userfaultfd":
            os.close(result)
    else:
        print(f"{name}={errno.errorcode.get(err, str(err))}")
