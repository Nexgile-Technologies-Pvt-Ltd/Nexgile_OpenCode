/**
 * The runner's persistent volume (RUN-04 step 2): its identity file and its lease, checked before the
 * runner writes anything to it.
 *
 * - `<data>/.nexgile-volume.json` `{ formatVersion: 1, workspaceId, createdAt }` (mode 0600) names the
 *   cloud workspace the volume belongs to. Written on the first start, when `<data>/config` is empty.
 *   Another workspace's volume, or a volume with data and no identity file, is refused (exit 78) and
 *   nothing is written. MCH-3: a new workspace's disk can begin as the copy of a build's; the platform names the
 *   workspace that built it (`from`), and a disk of that one is taken over.
 * - `<data>/.lease` `{ runnerId, heartbeatAt }` (mode 0600) says which runner uses the volume. The first
 *   one is created exclusively (`wx`), so two runners starting on one empty volume cannot both take it;
 *   the holder rewrites it every 30 s. Another runner's lease younger than 90 s makes a new runner wait
 *   up to 120 s for it to expire, then exit 75. A lease 90 s old belongs to a runner that is gone
 *   (`kill -9`, a lost node): it is taken over, one taker at a time (it is renamed away first). So is, at
 *   once, the lease of a runner that platform-api knows to have ended (`endedRunnerIds`, #591): its
 *   process reported an exit code, so nobody waits for a lease that no one will release.
 * - The identity is written atomically (`<name>.tmp-<pid>`, fsync, rename), followed by an fsync of the folder. A
 *   renewed lease is written in place: a rename would take away the mounts that hide it from commands (#1199).
 *
 * - The volume of a thread's machine is a copy of its workspace's (MCH-1): with `copyOf`, a volume that names that workspace
 *   is taken, cleaned and given this workspace's identity (`volume-copy.ts`), and an empty one is refused.
 *
 * It runs in `platform` mode, and in `dev` mode only when `NEXGILE_RUNNER_DATA_DIR` is set. The times
 * assume the runners sharing a volume have clocks within a few seconds of each other.
 */
import { closeSync, existsSync, fsyncSync, ftruncateSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { RUNNER_VOLUME_LEASE_EXPIRY_MS, THREAD_COPY_ENVIRONMENT_FILE } from '@nexgile/platform-client/internal'
import { z } from 'zod'
import { EXIT_CONFIG } from './config.ts'
import { logEvent } from './log.ts'
import { cleanCopy, COPY_MARKER_FILE } from './volume-copy.ts'

/** Exit code when the volume or the platform is not available yet; the provider starts the runner again (sysexits EX_TEMPFAIL). */
export const EXIT_TEMPFAIL = 75

export const VOLUME_IDENTITY_FILE = '.nexgile-volume.json'
export const VOLUME_LEASE_FILE = '.lease'
export const VOLUME_FORMAT_VERSION = 1

export interface VolumeTimings {
  /** How often the holder rewrites its lease (30 s). */
  refreshMs: number
  /** A lease whose `heartbeatAt` is this old belongs to a runner that is gone (90 s). */
  expiryMs: number
  /** How long a new runner waits for another runner's lease (120 s). */
  waitMs: number
  /** How often a waiting runner reads the lease again (10 s). */
  pollMs: number
}

export const DEFAULT_VOLUME_TIMINGS: VolumeTimings = { refreshMs: 30_000, expiryMs: RUNNER_VOLUME_LEASE_EXPIRY_MS, waitMs: 120_000, pollMs: 10_000 }

/** Scales every time (test environments only, `NEXGILE_RUNNER_TEST_TIME_SCALE`). */
export function scaledVolumeTimings(scale: number): VolumeTimings {
  const t = DEFAULT_VOLUME_TIMINGS
  return { refreshMs: t.refreshMs * scale, expiryMs: t.expiryMs * scale, waitMs: t.waitMs * scale, pollMs: t.pollMs * scale }
}

export type VolumeClaimResult = 'first_start' | 'ok' | 'no_copy' | 'other_workspace' | 'no_identity' | 'unreadable_identity' | 'in_use' | 'lease_failed'

export class VolumeClaimError extends Error {
  constructor(
    readonly result: Exclude<VolumeClaimResult, 'first_start' | 'ok'>,
    readonly exitCode: typeof EXIT_CONFIG | typeof EXIT_TEMPFAIL,
    message: string,
  ) {
    super(message)
    this.name = 'VolumeClaimError'
  }
}

const VolumeIdentity = z.object({
  formatVersion: z.number().int(),
  workspaceId: z.string().min(1).max(100),
  createdAt: z.string().max(64),
})
export type VolumeIdentity = z.infer<typeof VolumeIdentity>

const Lease = z.object({
  runnerId: z.string().min(1).max(100),
  heartbeatAt: z.string().max(64),
})
type Lease = z.infer<typeof Lease>

export interface ClaimVolumeOptions {
  dataDir: string
  configDir: string
  workspaceId: string
  runnerId: string
  /** Earlier runners of this workspace whose process is known to have ended: their lease does not hold. */
  endedRunnerIds?: readonly string[]
  /** MCH-1: the volume is a copy of this workspace's, or was one before a runner of `workspaceId` made it its own (`volume-copy.ts`). */
  copyOf?: string
  /**
   * MCH-3: the volume is new and began as the copy of another workspace's (the build of an environment). While its
   * identity is still that one's, `takeOver` runs under the lease and the identity is written afterwards, so a start that
   * is cut off does all of it again.
   */
  from?: { workspaceId: string; takeOver: () => void }
  timings?: VolumeTimings
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  /** Called when another runner took the lease while this one held it (the runner exits 75). */
  onLeaseLost?: (holder: string | null) => void
}

export interface VolumeClaim {
  firstStart: boolean
  /** Stops the lease refresh and deletes the lease if it is still this runner's (shutdown). */
  release(): void
  /** The lease is this runner's and fresh (a readiness check). */
  holdsLease(): boolean
}

/**
 * Checks the volume's identity, takes its lease (waiting for another runner's), and writes the identity
 * file on a first start. Throws `VolumeClaimError` naming the exit code; writes nothing on a refusal.
 */
export async function claimVolume(opts: ClaimVolumeOptions): Promise<VolumeClaim> {
  const timings = opts.timings ?? DEFAULT_VOLUME_TIMINGS
  const now = opts.now ?? Date.now
  const sleep = opts.sleep ?? (ms => new Promise<void>(r => setTimeout(r, ms)))
  const identityFile = join(opts.dataDir, VOLUME_IDENTITY_FILE)
  const leaseFile = join(opts.dataDir, VOLUME_LEASE_FILE)

  // Read-only checks first: a refused volume is left byte for byte as it was.
  checkIdentity(opts, identityFile)
  // The lease on a fresh copy is that of the other workspace's runner, which writes another volume
  const marker = join(opts.dataDir, COPY_MARKER_FILE)
  const copied = opts.copyOf ?? opts.from?.workspaceId
  if (copied && !existsSync(marker) && readIdentity(identityFile)?.workspaceId === copied) rmSync(leaseFile, { force: true })

  const started = now()
  let waitLogged = false
  for (;;) {
    const taken = tryTakeLease(leaseFile, opts.runnerId, timings, now, opts.endedRunnerIds)
    if (taken.ok) break
    const waited = now() - started
    if (waited >= timings.waitMs) {
      logEvent('volume.claim', { result: 'in_use', holder: taken.holder, waitedSeconds: Math.round(waited / 1000) }, 'error')
      throw new VolumeClaimError('in_use', EXIT_TEMPFAIL, `volume in use by runner ${taken.holder}`)
    }
    if (!waitLogged) {
      logEvent('volume.lease_wait', { holder: taken.holder, seconds: Math.round(taken.ageMs / 1000), maxWaitSeconds: Math.round(timings.waitMs / 1000) }, 'warn')
      waitLogged = true
    }
    // Read again at the next poll, or just after the lease would expire, whichever comes first.
    const untilExpiry = Math.max(0, timings.expiryMs - taken.ageMs)
    await sleep(Math.max(10, Math.min(timings.pollMs, untilExpiry + 50, timings.waitMs - waited)))
    // A runner that held it may have written the identity of another workspace meanwhile.
    checkIdentity(opts, identityFile)
  }

  // The lease is ours. The identity may have appeared between the check and the take.
  let firstStart = false
  /** Makes the volume this workspace's. What is removed from a copy goes first and the identity comes last: until it is there, the next start does all of it again. */
  const begin = (own?: () => void) => {
    if (own) writeAtomic(marker, `${JSON.stringify({ workspaceId: opts.workspaceId, copyOf: opts.copyOf ?? opts.from?.workspaceId, startedAt: new Date(now()).toISOString() })}\n`)
    own?.()
    const record: VolumeIdentity = { formatVersion: VOLUME_FORMAT_VERSION, workspaceId: opts.workspaceId, createdAt: new Date(now()).toISOString() }
    writeAtomic(identityFile, `${JSON.stringify(record, null, 2)}\n`)
    if (own) rmSync(marker, { force: true })
    firstStart = true
  }
  try {
    const identity = readIdentity(identityFile)
    if (identity === null) {
      if (!folderEmpty(opts.configDir)) throw noIdentity()
      begin(opts.from?.takeOver)
    } else if (identity.workspaceId !== opts.workspaceId) {
      if (identity.workspaceId === opts.copyOf) {
        begin(() => {
          const at = now()
          const cleaned = cleanCopy(opts.dataDir, [VOLUME_IDENTITY_FILE, VOLUME_LEASE_FILE, COPY_MARKER_FILE, THREAD_COPY_ENVIRONMENT_FILE])
          logEvent('volume.copy', { result: 'cleaned', removed: cleaned.removed.length, branches: cleaned.branches, settings: cleaned.settings, ms: now() - at })
        })
      } else if (identity.workspaceId === opts.from?.workspaceId) begin(opts.from.takeOver)
      else throw otherWorkspace(identity.workspaceId, opts.workspaceId)
    }
  } catch (error) {
    releaseLease(leaseFile, opts.runnerId)
    throw error
  }
  logEvent('volume.claim', { result: firstStart ? 'first_start' : 'ok', workspaceId: opts.workspaceId })

  let released = false
  let lastRefresh = now()
  const timer = setInterval(() => {
    if (released) return
    const current = readLease(leaseFile)
    if (!current.lease || current.lease.runnerId !== opts.runnerId) {
      released = true
      clearInterval(timer)
      logEvent('volume.claim', { result: 'lease_lost', holder: current.lease?.runnerId ?? null }, 'error')
      opts.onLeaseLost?.(current.lease?.runnerId ?? null)
      return
    }
    try {
      rewriteLease(leaseFile, leaseText(opts.runnerId, now()))
      lastRefresh = now()
    } catch (error) {
      // A full disk: keep the lease we have; it expires only after 90 s.
      logEvent('volume.claim', { result: 'lease_refresh_failed', error: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
    }
  }, timings.refreshMs)
  timer.unref?.()

  return {
    firstStart,
    release() {
      if (released) return
      released = true
      clearInterval(timer)
      releaseLease(leaseFile, opts.runnerId)
    },
    holdsLease: () => !released && now() - lastRefresh < timings.expiryMs,
  }
}

function checkIdentity(opts: ClaimVolumeOptions, identityFile: string): void {
  const identity = readIdentity(identityFile)
  if (identity === null) {
    if (!folderEmpty(opts.configDir)) throw noIdentity()
    // A thread's machine never begins on an empty disk: it would work without the code, and nobody would see why
    if (opts.copyOf) {
      logEvent('volume.claim', { result: 'no_copy', copyOf: opts.copyOf }, 'error')
      throw new VolumeClaimError('no_copy', EXIT_CONFIG, 'the volume of this thread is not a copy of its workspace\'s volume')
    }
    return
  }
  if (![opts.workspaceId, opts.copyOf, opts.from?.workspaceId].includes(identity.workspaceId)) throw otherWorkspace(identity.workspaceId, opts.workspaceId)
}

function noIdentity(): VolumeClaimError {
  logEvent('volume.claim', { result: 'no_identity' }, 'error')
  return new VolumeClaimError('no_identity', EXIT_CONFIG, `volume has data but no identity file (${VOLUME_IDENTITY_FILE})`)
}

function otherWorkspace(found: string, expected: string): VolumeClaimError {
  logEvent('volume.claim', { result: 'other_workspace', volumeWorkspaceId: found, workspaceId: expected }, 'error')
  return new VolumeClaimError('other_workspace', EXIT_CONFIG, `volume belongs to another workspace (volume ${found}, runner ${expected})`)
}

/** The identity file, or null when there is none. Throws `VolumeClaimError` (78) for one the runner cannot read. */
export function readIdentity(file: string): VolumeIdentity | null {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw unreadable(`cannot be read (${(error as NodeJS.ErrnoException).code ?? 'error'})`)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw unreadable('is not JSON')
  }
  const identity = VolumeIdentity.safeParse(parsed)
  if (!identity.success) throw unreadable('does not hold a volume identity')
  if (identity.data.formatVersion !== VOLUME_FORMAT_VERSION) throw unreadable(`has format version ${identity.data.formatVersion}, which this runner does not know`)
  return identity.data
}

function unreadable(why: string): VolumeClaimError {
  logEvent('volume.claim', { result: 'unreadable_identity', why }, 'error')
  return new VolumeClaimError('unreadable_identity', EXIT_CONFIG, `volume identity file ${VOLUME_IDENTITY_FILE} ${why}`)
}

function folderEmpty(dir: string): boolean {
  try {
    return readdirSync(dir).length === 0
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true
    throw error
  }
}

function leaseText(runnerId: string, at: number): string {
  return `${JSON.stringify({ runnerId, heartbeatAt: new Date(at).toISOString() } satisfies Lease)}\n`
}

function readLease(file: string): { lease: Lease | null; exists: boolean; mtimeMs: number } {
  let text: string
  let mtimeMs = 0
  try {
    text = readFileSync(file, 'utf8')
    mtimeMs = statSync(file).mtimeMs
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { lease: null, exists: false, mtimeMs: 0 }
    throw new VolumeClaimError('lease_failed', EXIT_TEMPFAIL, `volume lease ${VOLUME_LEASE_FILE} cannot be read (${(error as NodeJS.ErrnoException).code ?? 'error'})`)
  }
  try {
    const lease = Lease.safeParse(JSON.parse(text))
    return { lease: lease.success ? lease.data : null, exists: true, mtimeMs }
  } catch {
    // A lease cut short (a crash during an exclusive create): judged by the file's own time
    return { lease: null, exists: true, mtimeMs }
  }
}

type TakeResult = { ok: true } | { ok: false; holder: string; ageMs: number }

function tryTakeLease(file: string, runnerId: string, timings: VolumeTimings, now: () => number, ended: readonly string[] = []): TakeResult {
  // 1. No lease: create it exclusively.
  if (createExclusive(file, leaseText(runnerId, now()))) return { ok: true }
  const current = readLease(file)
  if (!current.exists) return tryTakeLease(file, runnerId, timings, now, ended) // released meanwhile
  // 2. Our own lease (the same runner instance started again): refresh it.
  if (current.lease?.runnerId === runnerId) {
    rewriteLease(file, leaseText(runnerId, now()))
    return { ok: true }
  }
  const at = current.lease ? Date.parse(current.lease.heartbeatAt) : current.mtimeMs
  const ageMs = Number.isFinite(at) ? Math.max(0, now() - at) : timings.expiryMs
  const holder = current.lease?.runnerId ?? 'unknown'
  if (ageMs < timings.expiryMs && !ended.includes(holder)) return { ok: false, holder, ageMs }
  // 3. Expired, or its runner ended: move it away (only one taker's rename succeeds), then create ours exclusively.
  const aside = `${file}.expired-${process.pid}-${Math.random().toString(36).slice(2, 8)}`
  try {
    renameSync(file, aside)
  } catch {
    return { ok: false, holder, ageMs: 0 } // another taker moved it first; read again at the next poll
  }
  try { unlinkSync(aside) } catch { /* removed already */ }
  logEvent('volume.claim', { result: 'lease_taken_over', holder, ageSeconds: Math.round(ageMs / 1000) }, 'warn')
  if (createExclusive(file, leaseText(runnerId, now()))) return { ok: true }
  const next = readLease(file)
  return { ok: false, holder: next.lease?.runnerId ?? 'unknown', ageMs: 0 }
}

function createExclusive(file: string, text: string): boolean {
  let fd: number
  try {
    fd = openSync(file, 'wx', 0o600)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false
    throw new VolumeClaimError('lease_failed', EXIT_TEMPFAIL, `volume lease ${VOLUME_LEASE_FILE} cannot be created (${(error as NodeJS.ErrnoException).code ?? 'error'})`)
  }
  try {
    writeAll(fd, Buffer.from(text))
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  syncFolder(file)
  return true
}

function releaseLease(file: string, runnerId: string): void {
  try {
    const current = readLease(file)
    if (current.lease?.runnerId === runnerId) unlinkSync(file)
  } catch {
    // It expires on its own
  }
}

/**
 * Writes a lease of ours in its own file, never with a rename over it. Every command's sandbox hides the lease by a
 * mount on the file (sandbox-launcher.ts), and Linux takes away the mounts on a file that is replaced: a sandbox that is
 * starting then fails ("Can't bind mount /dev/null on /data/.lease"), and a running command sees the file (#1199). The
 * text of one runner always has the same length, and one cut short is judged by the file's time (`readLease`).
 */
function rewriteLease(file: string, text: string): void {
  const data = Buffer.from(text)
  const fd = openSync(file, 'r+')
  try {
    writeAll(fd, data)
    ftruncateSync(fd, data.length)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

/** `<file>.tmp-<pid>` (0600), fsync, rename over `file`, fsync of the folder. */
export function writeAtomic(file: string, text: string): void {
  const tmp = `${file}.tmp-${process.pid}`
  let fd: number | null = null
  try {
    fd = openSync(tmp, 'w', 0o600)
    writeAll(fd, Buffer.from(text))
    fsyncSync(fd)
    closeSync(fd)
    fd = null
    renameSync(tmp, file)
  } catch (error) {
    if (fd !== null) try { closeSync(fd) } catch { /* reported below */ }
    try { unlinkSync(tmp) } catch { /* not created */ }
    throw error
  }
  syncFolder(file)
}

function writeAll(fd: number, data: Buffer): void {
  let offset = 0
  while (offset < data.length) offset += writeSync(fd, data, offset, data.length - offset)
}

function syncFolder(file: string): void {
  try {
    const fd = openSync(join(file, '..'), 'r')
    try { fsyncSync(fd) } finally { closeSync(fd) }
  } catch {
    // Not every file system allows it
  }
}
