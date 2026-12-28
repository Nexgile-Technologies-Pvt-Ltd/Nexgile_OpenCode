/**
 * What a box may ask the kernel of the machine for. It matters where no kernel of its own stands between (`container`): the list of Docker
 * itself lets a program do much that nobody needs to calculate something. What is not named here answers "not permitted".
 *
 * docs/security/sealed-box-threat-model.md names what is left out on purpose: other name spaces, tracing, the keys of the kernel, its own
 * programs (bpf), io_uring, userfaultfd, modules, and every kind of socket but those inside the box.
 */

const CALLS = `
  accept accept4 access alarm arch_prctl bind brk capget chdir chmod clock_getres clock_gettime clock_nanosleep close close_range connect
  copy_file_range creat dup dup2 dup3 epoll_create epoll_create1 epoll_ctl epoll_ctl_old epoll_pwait epoll_pwait2 epoll_wait epoll_wait_old eventfd
  eventfd2 execve exit exit_group faccessat faccessat2 fadvise64 fallocate fchdir fchmod fchmodat fcntl fdatasync flock fork fstat fstatfs
  fsync ftruncate futex futex_requeue futex_wait futex_waitv futex_wake get_robust_list get_thread_area getcpu getcwd getdents getdents64 getegid
  geteuid getgid getgroups getitimer getpeername getpgid getpgrp getpid getppid getpriority getrandom getresgid getresuid getrlimit getrusage getsid
  getsockname getsockopt gettid gettimeofday getuid inotify_add_watch inotify_init inotify_init1 inotify_rm_watch ioctl kill lgetxattr link linkat
  listen listxattr llistxattr lseek lstat madvise membarrier mincore mkdir mkdirat mlock mmap mprotect mremap msync munlock munmap nanosleep
  newfstatat open openat openat2 pause pipe pipe2 poll ppoll prctl pread64 preadv preadv2 prlimit64 pselect6 pwrite64 pwritev pwritev2 read readahead
  readlink readlinkat readv recvfrom recvmmsg recvmsg rename renameat renameat2 restart_syscall rmdir rseq rt_sigaction rt_sigpending rt_sigprocmask
  rt_sigqueueinfo rt_sigreturn rt_sigsuspend rt_sigtimedwait rt_tgsigqueueinfo sched_get_priority_max sched_get_priority_min sched_getaffinity
  sched_getattr sched_getparam sched_getscheduler sched_setaffinity sched_yield select sendfile sendmmsg sendmsg sendto set_robust_list set_thread_area
  set_tid_address setitimer setpgid setpriority setrlimit setsid setsockopt shutdown sigaltstack signalfd signalfd4 socketpair splice stat statfs statx
  symlink symlinkat sync_file_range sysinfo tgkill time timer_create timer_delete timer_getoverrun timer_gettime timer_settime timerfd_create
  timerfd_gettime timerfd_settime times tkill truncate umask uname unlink unlinkat utime utimensat utimes vfork wait4 waitid write writev`
  .trim().split(/\s+/)

const NOT_PERMITTED = 1
const NOT_THERE = 38
/** Every flag of `clone` that makes a new name space: mounts, cgroups, names, talks, users, processes, networks, and time. */
const NEW_NAME_SPACES = 0x7e02_0080
const UNIX = 1
const INTERNET = 2
const INTERNET_6 = 10

/** The profile, as Docker and containerd take it. */
export const SECCOMP = {
  defaultAction: 'SCMP_ACT_ERRNO',
  defaultErrnoRet: NOT_PERMITTED,
  archMap: [
    { architecture: 'SCMP_ARCH_X86_64', subArchitectures: [] },
    { architecture: 'SCMP_ARCH_AARCH64', subArchitectures: [] },
  ],
  syscalls: [
    { names: CALLS, action: 'SCMP_ACT_ALLOW' },
    { names: ['clone'], action: 'SCMP_ACT_ALLOW', args: [{ index: 0, value: NEW_NAME_SPACES, valueTwo: 0, op: 'SCMP_CMP_MASKED_EQ' }] },
    // its flags lie in the memory of the program, where nobody can look at them. Libraries that hear "not there" take `clone`
    { names: ['clone3'], action: 'SCMP_ACT_ERRNO', errnoRet: NOT_THERE },
    ...[UNIX, INTERNET, INTERNET_6].map((family) => ({ names: ['socket'], action: 'SCMP_ACT_ALLOW', args: [{ index: 0, value: family, op: 'SCMP_CMP_EQ' }] })),
  ],
} as const
