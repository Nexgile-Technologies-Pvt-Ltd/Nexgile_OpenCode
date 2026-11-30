/**
 * The one Bun workaround the host needs for its children, apart from `chromium.ts` so that a process can apply it
 * without loading Playwright (the root `bun test` preload, `scripts/test-preload.ts`, does).
 */
import { createRequire } from 'node:module'

/** Bun's handle of each child started with extra pipes, kept for the life of the process (keepBunChildPipes). */
const keptChildHandles: object[] = []
let keepingChildPipes = false

/**
 * Under Bun, keeps every child process started with extra pipes reachable for the life of the process.
 * Playwright drives Chromium over two extra pipes (its file descriptors 3 and 4). Bun 1.3.10 closes those
 * numbers when the pipes end and again when it garbage-collects the child's handle, and by then a number may
 * belong to something else, which that second close takes away: the browser proxy's listening socket
 * (Chromium then fails every page with ERR_PROXY_CONNECTION_FAILED), a session's connection, or the pipe of
 * a newer Chromium, which then reads end-of-file and makes Playwright wait out its 3-minute launch timeout
 * (about the 23rd start in one process). A runner starts Chromium again after every idle close and every
 * crash, so a long-lived runner meets it. A handle that is never collected never closes anything: this
 * wraps `child_process.spawn` once and keeps the handle (its pipes are closed already; Bun's stdout and
 * stderr pipes are not affected). Node and Electron are left alone.
 */
export function keepBunChildPipes(): void {
  if (keepingChildPipes || !(globalThis as { Bun?: unknown }).Bun) return
  keepingChildPipes = true
  const childProcess = createRequire(import.meta.url)('node:child_process') as typeof import('node:child_process')
  const spawn = childProcess.spawn
  childProcess.spawn = function spawnKeepingPipes(this: unknown, ...args: unknown[]) {
    const child = (spawn as (...a: unknown[]) => import('node:child_process').ChildProcess).apply(this, args)
    const handle = bunChildHandle(child)
    if (handle && hasExtraPipes(handle)) keptChildHandles.push(handle)
    return child
  } as typeof spawn
}

/** How many children's handles keepBunChildPipes keeps (tests). */
export function keptChildHandleCount(): number {
  return keptChildHandles.length
}

/** Bun's own handle of a child_process child (its `kHandle`), or undefined outside Bun. */
function bunChildHandle(child: object): object | undefined {
  const key = Object.getOwnPropertySymbols(Object.getPrototypeOf(child)).find(symbol => symbol.description === 'kHandle')
  const handle = key ? (child as Record<symbol, unknown>)[key] : undefined
  return handle && typeof handle === 'object' ? handle : undefined
}

function hasExtraPipes(handle: object): boolean {
  const stdio = (handle as { stdio?: unknown }).stdio
  return Array.isArray(stdio) && stdio.slice(3).some(fd => typeof fd === 'number')
}
