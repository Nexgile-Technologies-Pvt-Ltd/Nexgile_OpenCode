/**
 * The runner process is not dumpable (RUN-16 step 4).
 *
 * `prctl(PR_SET_DUMPABLE, 0)` at start, before any secret is read: `/proc/<runner pid>/{environ,mem,maps}` are then
 * owned by root and unreadable to the processes that share the runner's user id (every command it starts), and a
 * `ptrace` attach is refused (https://man7.org/linux/man-pages/man2/PR_SET_DUMPABLE.2const.html). A program started
 * by `exec` is dumpable again, which is fine: it holds no runner secret, and it can still read its own
 * `/proc/self/environ`. `harden-process.test.ts` checks both on the machine it runs on.
 *
 * In `platform` mode a start where this fails stops with exit 78 (index.ts); in `dev` mode it is logged.
 */
import { dlopen, FFIType } from 'bun:ffi'

export const PR_GET_DUMPABLE = 3
export const PR_SET_DUMPABLE = 4

export type Prctl = (option: number, arg2: bigint, arg3: bigint, arg4: bigint, arg5: bigint) => number

export interface HardenResult {
  ok: boolean
  /** Why it did not apply (no Linux, no libc, prctl refused). */
  reason?: string
}

let loaded: Prctl | null | undefined

/** libc's `prctl` through `bun:ffi`, or null where it cannot be loaded (not Linux, no glibc). */
export function libcPrctl(platform: NodeJS.Platform = process.platform): Prctl | null {
  if (platform !== 'linux') return null
  if (loaded !== undefined) return loaded
  try {
    const lib = dlopen('libc.so.6', {
      prctl: { args: [FFIType.i32, FFIType.u64, FFIType.u64, FFIType.u64, FFIType.u64], returns: FFIType.i32 },
    })
    loaded = (option, a, b, c, d) => lib.symbols.prctl(option, a, b, c, d) as number
  } catch {
    loaded = null
  }
  return loaded
}

/** Marks this process non-dumpable, and checks that the kernel now reports it so. */
export function makeProcessNonDumpable(prctl: Prctl | null = libcPrctl()): HardenResult {
  if (!prctl) return { ok: false, reason: process.platform === 'linux' ? 'libc prctl could not be loaded' : `not Linux (${process.platform})` }
  const set = prctl(PR_SET_DUMPABLE, 0n, 0n, 0n, 0n)
  if (set !== 0) return { ok: false, reason: `prctl(PR_SET_DUMPABLE, 0) returned ${set}` }
  const now = prctl(PR_GET_DUMPABLE, 0n, 0n, 0n, 0n)
  if (now !== 0) return { ok: false, reason: `the process is still dumpable (PR_GET_DUMPABLE returned ${now})` }
  return { ok: true }
}
