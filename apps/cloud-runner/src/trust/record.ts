/**
 * The trust record (RUN-05 step 2): `<config>/cloud-trust.json`, next to the engine's `trusted-folders.json`.
 *
 *   { "version": 1, "repositories": { "<checkout path>": { "by": "<principal.sub>", "at": "<ISO>", "commitSha": "<sha>" } },
 *     "notified": { "<checkout path>": ["<file>", …] } }
 *
 * The engine's list stays the source of truth for `isFolderTrusted`; this file adds who trusted a checkout and at
 * which commit, and `notified` keeps the changed files a `repository.trust_files_changed` event already reported,
 * so a restart does not report them again. Written atomically (a temporary file renamed over it, mode 0600).
 *
 * A file that cannot be read or is of another version counts as empty: every trusted folder then has no record
 * and the start-up reconcile untrusts it (fail closed); it is rewritten at the next change.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { CloudRepositoryTrust } from '@nexgile/shared/protocol'

export const TRUST_RECORD_FILE = 'cloud-trust.json'

interface TrustRecordFile {
  version: 1
  repositories: Record<string, CloudRepositoryTrust>
  notified?: Record<string, string[]>
}

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})?$/

function validTrust(value: unknown): value is CloudRepositoryTrust {
  const v = value as Partial<CloudRepositoryTrust> | null
  return !!v && typeof v.by === 'string' && v.by.length > 0 && typeof v.at === 'string' && typeof v.commitSha === 'string' && SHA.test(v.commitSha)
}

export class TrustRecord {
  readonly file: string
  /** Set when the file existed but could not be read as a version 1 record. */
  unreadable = false

  constructor(configDir: string) {
    this.file = join(configDir, TRUST_RECORD_FILE)
  }

  read(): TrustRecordFile {
    let text: string
    try {
      text = readFileSync(this.file, 'utf8')
    } catch {
      this.unreadable = false
      return { version: 1, repositories: {}, notified: {} }
    }
    try {
      const raw = JSON.parse(text) as Partial<TrustRecordFile>
      if (raw?.version !== 1 || typeof raw.repositories !== 'object' || raw.repositories === null) throw new Error('not a version 1 record')
      const repositories: Record<string, CloudRepositoryTrust> = {}
      for (const [path, trust] of Object.entries(raw.repositories)) {
        if (validTrust(trust)) repositories[path] = { by: trust.by, at: trust.at, commitSha: trust.commitSha }
      }
      const notified: Record<string, string[]> = {}
      for (const [path, files] of Object.entries(raw.notified ?? {})) {
        if (Array.isArray(files)) notified[path] = files.filter((f): f is string => typeof f === 'string')
      }
      this.unreadable = false
      return { version: 1, repositories, notified }
    } catch {
      this.unreadable = true
      return { version: 1, repositories: {}, notified: {} }
    }
  }

  private write(data: TrustRecordFile): void {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 })
    const tmp = `${this.file}.tmp-${process.pid}`
    writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 })
    renameSync(tmp, this.file)
    this.unreadable = false
  }

  get(path: string): CloudRepositoryTrust | null {
    return this.read().repositories[path] ?? null
  }

  all(): Record<string, CloudRepositoryTrust> {
    return this.read().repositories
  }

  set(path: string, trust: CloudRepositoryTrust): void {
    const data = this.read()
    data.repositories[path] = trust
    if (data.notified) delete data.notified[path]
    this.write(data)
  }

  delete(path: string): void {
    const data = this.read()
    if (!(path in data.repositories) && !(data.notified && path in data.notified) && !this.unreadable) return
    delete data.repositories[path]
    if (data.notified) delete data.notified[path]
    this.write(data)
  }

  /** An empty record in place of one that could not be read. */
  reset(): void {
    this.write({ version: 1, repositories: {}, notified: {} })
  }

  notified(path: string): string[] {
    return this.read().notified?.[path] ?? []
  }

  setNotified(path: string, files: string[]): void {
    const data = this.read()
    if (!(path in data.repositories)) return
    data.notified = { ...(data.notified ?? {}), [path]: files }
    if (files.length === 0) delete data.notified[path]
    this.write(data)
  }
}
