/**
 * A folder of an area whose releases are installed by themselves: a pipeline, or a person, copies `refund-1.2.0.release.tar.gz` there. It
 * never makes one active.
 *
 * It looks again and again and does not wait for a signal of the system, because a folder on another machine sends none. The files stay
 * as they are. After a new start each is looked at once more, which changes nothing.
 */
import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { unpackPackage } from '@nexgile/agent-spec/release'
import { pause } from '../clock/index.ts'
import type { Clock } from '../contracts/index.ts'
import type { StoredReleases } from './releases.ts'
import { LARGEST_RELEASE } from './types.ts'

export const LOOK_EVERY_MS = 5_000
/** A file that cannot be unpacked may still be on its way, over a line that hangs. Only when nothing was added for so long is it damaged. */
export const COPYING_MS = 120_000

/** An administrator allows code in an area, and the file is still there. */
export const ALLOWED_MEANWHILE_MS = 60_000

export interface FolderLog {
  info(event: string, fields: Record<string, string | number | boolean>): void
  warn(event: string, fields: Record<string, string | number | boolean>): void
}

interface Seen {
  size: number
  changedAt: number
  /** Since when it is like this, by our clock: the time of a file can be that of the machine where it was made. */
  since: number
  isDone: boolean
  /** It was refused for something that a person can change meanwhile. */
  againAt?: number
}

export class ReleaseFolder {
  private readonly seen = new Map<string, Seen>()
  /** The error of the last look: the same one is said once. */
  private failure: string | null = null

  constructor(private readonly options: { areaId: string; folder: string; releases: Pick<StoredReleases, 'install'>; clock: Clock; log: FolderLog }) {}

  /** Looks until the signal comes. It never throws. */
  async run(signal: AbortSignal): Promise<void> {
    const { areaId, clock, log } = this.options
    while (!signal.aborted) {
      const failure = await this.look(signal).then(() => null, codeOf)
      if (failure !== null && failure !== this.failure) log.warn('releases_folder_not_read', { area: areaId, code: failure })
      if (failure === null && this.failure !== null) log.info('releases_folder_read_again', { area: areaId })
      this.failure = failure
      await pause(clock, LOOK_EVERY_MS, signal).catch(() => {})
    }
  }

  /** Installs each file that is new and has come to rest. Throws when the folder or the database is away; the next look goes on. */
  async look(signal?: AbortSignal): Promise<void> {
    const names = (await readdir(this.options.folder)).filter(isRelease).sort()
    for (const name of this.seen.keys()) if (!names.includes(name)) this.seen.delete(name)
    for (const name of names) {
      if (signal?.aborted) return
      await this.lookAt(name)
    }
  }

  private async lookAt(name: string): Promise<void> {
    const { areaId, folder, releases, clock, log } = this.options
    const path = join(folder, name)
    const now = clock.now().getTime()
    const file = await sizeOf(path)
    if (file === null) return
    const before = this.seen.get(name)
    if (!before || !isSame(before, file)) return void this.seen.set(name, { ...file, since: now, isDone: false })
    if (before.isDone || now < (before.againAt ?? 0)) return
    // One byte more than a release can have is enough to know that it is none
    const archive = await Bun.file(path).slice(0, LARGEST_RELEASE + 1).bytes()
    if (now - before.since < COPYING_MS && !unpackPackage(archive).ok) return

    const result = await releases.install({ areaId, archive, actor: { kind: 'system' }, from: name })
    const isFirst = before.againAt === undefined
    if (result.kind === 'refused' && result.reason === 'code_not_allowed') before.againAt = now + ALLOWED_MEANWHILE_MS
    else before.isDone = true
    if (result.kind === 'refused' && !isFirst && !before.isDone) return
    if (result.kind === 'refused') log.warn('release_refused', { area: areaId, file: name, reason: result.reason })
    else if (result.isNew) log.info('release_installed', { area: areaId, file: name, release: result.release.id, package: result.release.package, version: result.release.version })
  }
}

/** What begins with a dot is on its way (`.refund.tar.gz.Xy12`), or belongs to Kubernetes (`..data`). */
const isRelease = (name: string): boolean => name.endsWith('.tar.gz') && !name.startsWith('.')

const isSame = (a: { size: number; changedAt: number }, b: { size: number; changedAt: number }): boolean => a.size === b.size && a.changedAt === b.changedAt

/** Null: it is no file, or it was taken away in the meantime. */
async function sizeOf(path: string): Promise<{ size: number; changedAt: number } | null> {
  const found = await stat(path).catch((error: unknown) => {
    if (codeOf(error) === 'ENOENT') return null
    throw error
  })
  return found?.isFile() ? { size: found.size, changedAt: found.mtimeMs } : null
}

const codeOf = (error: unknown): string => String((error as { code?: unknown } | null)?.code ?? (error instanceof Error ? error.name : 'unknown'))
