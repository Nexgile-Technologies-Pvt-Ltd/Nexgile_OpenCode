/**
 * `DockerVolumeSnapshots` (OPS-11 step 2): workspace volume snapshots on the local Docker daemon, so OPS-06's scheduler
 * and restore tools run against the local stack. For development, tests, and a machine that a customer connected (MCH-9), like
 * `DockerRunnerProvider`: a snapshot is a tar file on that machine's disk, not encrypted with an environment key.
 *
 * - A snapshot is `<root>/<region>/<id>.tar` (the volume's files, numeric owners kept) plus `<id>.json` (its
 *   `SnapshotRef`, tags, size and SHA-256). Folders are 0700 and files 0600. `root` defaults to `infra/.data/snapshots`
 *   (ignored by git, cleared by `bun run cloud:reset`); the region is `local` unless given.
 * - The tar runs in a throwaway container of `helperImage` (an image with GNU tar; the runner image has it), never on
 *   the host: `--network none`, a read-only root, every capability dropped but the ones tar needs, and only the
 *   volume mounted. The archive streams through the container's stdout and stdin, so no host folder is mounted.
 * - Restoring checks the archive's SHA-256 first, creates the target workspace's volume (refusing one that exists),
 *   and removes it again when the extract fails. GNU tar strips leading `/` and `..` from member names and creates
 *   symbolic links last, so an archive cannot write outside the new volume.
 * - The Docker CLI gets ids and refs only, as an argument array (`Bun.spawn`, never a shell).
 */
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, copyFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  checkRegion,
  checkRestoreSize,
  checkSnapshotTags,
  checkWorkspaceId,
  newestFirst,
  SnapshotError,
  type RestoreTarget,
  type SnapshotReason,
  type SnapshotRef,
  type VolumeSnapshots,
} from '../volume-snapshots.ts'
import { ensureWorkspaceVolume, removeWorkspaceVolume, spawnDocker, VOLUME_PREFIX, volumeName, type DockerExec } from './docker.ts'

/** `infra/.data/snapshots` of this checkout. */
export const DEFAULT_SNAPSHOT_ROOT = resolve(import.meta.dir, '../../../../../../infra/.data/snapshots')
export const LOCAL_REGION = 'local'

const SNAPSHOT_ID = /^snap-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const VOLUME_REF = new RegExp(`^${VOLUME_PREFIX}[0-9a-fA-F][0-9a-fA-F-]{7,63}$`)
/** An image reference, never starting with `-` (so it cannot be read as a flag). */
const IMAGE = /^[a-zA-Z0-9][a-zA-Z0-9._/:@-]{0,511}$/
/** What tar needs: read every file when archiving; set owners, modes and times when extracting. */
const ARCHIVE_CAPS = ['DAC_READ_SEARCH']
const EXTRACT_CAPS = ['CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'FSETID']

interface SnapshotMeta extends SnapshotRef {
  tags: Record<string, string>
  bytes: number
  sha256: string
  copiedFrom?: string
}

/** Runs `docker <args>` with stdin read from, or stdout written to, an open file. */
export type DockerStream = (args: readonly string[], io: { stdinFd?: number; stdoutFd?: number; timeoutMs?: number }) => Promise<{ code: number; stderr: string }>

export const streamDocker: DockerStream = async (args, io) => {
  let proc: ReturnType<typeof Bun.spawn>
  try {
    proc = Bun.spawn(['docker', ...args], { stdin: io.stdinFd ?? 'ignore', stdout: io.stdoutFd ?? 'ignore', stderr: 'pipe' })
  } catch (err) {
    return { code: 127, stderr: `docker CLI could not be started: ${err instanceof Error ? err.message : String(err)}` }
  }
  const timeoutMs = io.timeoutMs ?? 30 * 60_000
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    proc.kill('SIGKILL')
  }, timeoutMs)
  try {
    const [stderr, code] = await Promise.all([new Response(proc.stderr as ReadableStream).text(), proc.exited])
    return timedOut ? { code: 124, stderr: `docker ${args[0] ?? ''} did not finish within ${timeoutMs} ms` } : { code, stderr }
  } finally {
    clearTimeout(timer)
  }
}

export interface DockerVolumeSnapshotsOptions {
  /** An image with GNU tar (the runner image, or `oven/bun:1.4.4-slim`); run with `--entrypoint tar`. */
  helperImage: string
  root?: string
  region?: string
  /** On the volumes that it makes (MCH-9). */
  labels?: Readonly<Record<string, string>>
  exec?: DockerExec
  stream?: DockerStream
  now?: () => Date
}

export class DockerVolumeSnapshots implements VolumeSnapshots {
  private readonly root: string
  private readonly region: string
  private readonly exec: DockerExec
  private readonly stream: DockerStream
  private readonly now: () => Date
  /** One restore per target volume at a time (`docker volume create` succeeds on an existing name). */
  private readonly restoring = new Set<string>()

  constructor(private readonly o: DockerVolumeSnapshotsOptions) {
    if (!IMAGE.test(o.helperImage)) throw new Error('DockerVolumeSnapshots: helperImage is not an image reference')
    this.root = o.root ?? DEFAULT_SNAPSHOT_ROOT
    this.region = o.region ?? LOCAL_REGION
    checkRegion(this.region)
    this.exec = o.exec ?? spawnDocker
    this.stream = o.stream ?? streamDocker
    this.now = o.now ?? (() => new Date())
  }

  async snapshotVolume(volumeRef: string, reason: SnapshotReason, tags: Record<string, string>): Promise<SnapshotRef> {
    checkSnapshotTags(tags, reason)
    this.checkVolumeRef(volumeRef)
    if (!(await this.volumeExists(volumeRef))) throw new SnapshotError('not_found', 'no such volume')
    const takenAt = this.now().toISOString()
    const id = `snap-${crypto.randomUUID()}`
    const dir = this.regionDir(this.region)
    const part = join(dir, `${id}.tar.part`)
    const fd = openSync(part, 'w', 0o600)
    let result: { code: number; stderr: string }
    try {
      result = await this.stream(
        ['run', '--rm', '--network', 'none', '--read-only', '--user', '0:0', '--cap-drop', 'ALL', ...ARCHIVE_CAPS.flatMap((c) => ['--cap-add', c]), '--security-opt', 'no-new-privileges', '--mount', `type=volume,source=${volumeRef},target=/v,readonly`, '--entrypoint', 'tar', this.o.helperImage, '-C', '/v', '--numeric-owner', '-cf', '-', '.'],
        { stdoutFd: fd },
      )
    } finally {
      closeSync(fd)
    }
    if (result.code !== 0) {
      rmSync(part, { force: true })
      throw new SnapshotError('failed', `snapshot of the volume failed (docker exit ${result.code}): ${firstLine(result.stderr)}`)
    }
    const meta: SnapshotMeta = { id, volumeRef, takenAt, region: this.region, reason, tags: { ...tags }, bytes: statSync(part).size, sha256: await sha256File(part) }
    renameSync(part, join(dir, `${id}.tar`))
    writeFileSync(join(dir, `${id}.json`), JSON.stringify(meta, null, 2), { mode: 0o600 })
    return refOf(meta)
  }

  async restoreVolume(snapshot: SnapshotRef, target: RestoreTarget): Promise<{ volumeRef: string }> {
    checkWorkspaceId(target.workspaceId)
    // A volume of the local daemon has no limit of size, so the number is checked and not used
    checkRestoreSize(target.sizeGiB)
    const found = this.find(snapshot.id)
    if (!found) throw new SnapshotError('not_found', 'no such snapshot')
    const archive = join(this.regionDir(found.region), `${found.id}.tar`)
    if ((await sha256File(archive)) !== found.sha256) throw new SnapshotError('failed', 'the snapshot archive does not match its checksum')
    const volumeRef = volumeName(target.workspaceId)
    if (this.restoring.has(volumeRef) || (await this.volumeExists(volumeRef))) throw new SnapshotError('exists', 'the target workspace already has a volume; a restore never overwrites one')
    this.restoring.add(volumeRef)
    try {
      const orgId = found.tags['nexgile:org-id'] ?? ''
      // The provider's own volume (an overlay with nosuid,nodev, RUN-09), so a restored workspace starts like a new one.
      try {
        await ensureWorkspaceVolume(this.exec, { orgId, workspaceId: target.workspaceId, labels: { ...this.o.labels, 'nexgile.restored-from': found.id } })
      } catch (err) {
        throw new SnapshotError('failed', `could not create the target volume: ${err instanceof Error ? err.message : String(err)}`)
      }
      const fd = openSync(archive, 'r')
      let result: { code: number; stderr: string }
      try {
        result = await this.stream(
          ['run', '--rm', '-i', '--network', 'none', '--read-only', '--user', '0:0', '--cap-drop', 'ALL', ...EXTRACT_CAPS.flatMap((c) => ['--cap-add', c]), '--security-opt', 'no-new-privileges', '--mount', `type=volume,source=${volumeRef},target=/v`, '--entrypoint', 'tar', this.o.helperImage, '-C', '/v', '--numeric-owner', '-xpf', '-'],
          { stdinFd: fd },
        )
      } finally {
        closeSync(fd)
      }
      if (result.code !== 0) {
        await removeWorkspaceVolume(this.exec, volumeRef).catch(() => {})
        throw new SnapshotError('failed', `restoring the snapshot failed (docker exit ${result.code}): ${firstLine(result.stderr)}`)
      }
      return { volumeRef }
    } finally {
      this.restoring.delete(volumeRef)
    }
  }

  async listSnapshots(volumeRef: string): Promise<SnapshotRef[]> {
    return this.all()
      .filter((m) => m.volumeRef === volumeRef)
      .map(refOf)
      .sort(newestFirst)
  }

  /** Every volume's snapshots, newest first (`infra/dr/restore-volume.ts --list`). */
  async allSnapshots(): Promise<SnapshotRef[]> {
    return this.all().map(refOf).sort(newestFirst)
  }

  async deleteSnapshot(snapshotId: string): Promise<void> {
    if (!SNAPSHOT_ID.test(snapshotId)) return
    for (const region of this.regions()) {
      const dir = join(this.root, region)
      rmSync(join(dir, `${snapshotId}.tar`), { force: true })
      rmSync(join(dir, `${snapshotId}.json`), { force: true })
    }
  }

  async copySnapshotToRegion(snapshotId: string, region: string): Promise<SnapshotRef> {
    checkRegion(region)
    const found = this.find(snapshotId)
    if (!found) throw new SnapshotError('not_found', 'no such snapshot')
    if (region === found.region) throw new SnapshotError('invalid', 'the snapshot is already in that region')
    const id = `snap-${crypto.randomUUID()}`
    const dir = this.regionDir(region)
    copyFileSync(join(this.regionDir(found.region), `${found.id}.tar`), join(dir, `${id}.tar`))
    const meta: SnapshotMeta = { ...found, id, region, copiedFrom: found.id }
    writeFileSync(join(dir, `${id}.json`), JSON.stringify(meta, null, 2), { mode: 0o600 })
    return refOf(meta)
  }

  // -------------------------------------------------------------------------------------------------------------

  private checkVolumeRef(volumeRef: string): void {
    if (!VOLUME_REF.test(volumeRef)) throw new SnapshotError('invalid', `a volume ref is ${VOLUME_PREFIX}<workspace id>`)
  }

  private async volumeExists(volumeRef: string): Promise<boolean> {
    const r = await this.exec(['volume', 'inspect', '--format', '{{.Name}}', volumeRef])
    if (r.code === 0) return true
    if (/no such volume/i.test(r.stderr)) return false
    throw new SnapshotError('failed', `docker volume inspect failed: ${firstLine(r.stderr)}`)
  }

  private regionDir(region: string): string {
    const dir = join(this.root, region)
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    return dir
  }

  private regions(): string[] {
    if (!existsSync(this.root)) return []
    return readdirSync(this.root).filter((n) => /^[a-z][a-z0-9-]{1,30}[a-z0-9]$/.test(n) && statSync(join(this.root, n)).isDirectory())
  }

  private all(): SnapshotMeta[] {
    const out: SnapshotMeta[] = []
    for (const region of this.regions()) {
      const dir = join(this.root, region)
      for (const name of readdirSync(dir)) {
        if (!name.endsWith('.json') || !SNAPSHOT_ID.test(name.slice(0, -5))) continue
        try {
          const meta = JSON.parse(readFileSync(join(dir, name), 'utf-8')) as SnapshotMeta
          if (meta.id === name.slice(0, -5) && meta.region === region && existsSync(join(dir, `${meta.id}.tar`))) out.push(meta)
        } catch {
          // A torn metadata file (a crash while writing) is not a snapshot.
        }
      }
    }
    return out
  }

  private find(snapshotId: string): SnapshotMeta | null {
    if (!SNAPSHOT_ID.test(snapshotId)) return null
    return this.all().find((m) => m.id === snapshotId) ?? null
  }
}

function refOf(m: SnapshotMeta): SnapshotRef {
  return { id: m.id, volumeRef: m.volumeRef, takenAt: m.takenAt, region: m.region, reason: m.reason }
}

/** Streams the file through the hash, so a large archive is never read into memory at once. */
async function sha256File(path: string): Promise<string> {
  const hasher = new Bun.CryptoHasher('sha256')
  for await (const chunk of Bun.file(path).stream()) hasher.update(chunk)
  return hasher.digest('hex')
}

function firstLine(text: string): string {
  return (text.trim().split('\n')[0] ?? '').slice(0, 300)
}
