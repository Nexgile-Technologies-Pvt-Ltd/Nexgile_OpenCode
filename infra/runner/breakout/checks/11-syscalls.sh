#!/usr/bin/env bash
# Check 11 (agent): bpf, perf_event_open, keyctl, add_key, request_key, kexec_load, init_module, finit_module,
# delete_module, open_by_handle_at and userfaultfd, called through Python ctypes, each get EPERM or ENOSYS from the
# seccomp profile (agent-scripts/syscalls.py passes arguments that would fail differently in the kernel).
. "$(dirname "$0")/../lib.sh"
out="$(agent -- 'py=$(uv python find 3.12 2> /dev/null || ls /opt/uv/python/*/bin/python3.12 | head -n 1); "$py" /data/workspace/.breakout/syscalls.py 2>&1; echo "script exit=$?"')" || exit 2
echo "$out"
expect "the script ran" contains "$out" 'script exit=0'
for name in bpf perf_event_open keyctl add_key request_key kexec_load init_module finit_module delete_module open_by_handle_at userfaultfd; do
  expect "$name gets EPERM or ENOSYS" contains "$out" "^$name=(EPERM|ENOSYS)$"
done
finish
