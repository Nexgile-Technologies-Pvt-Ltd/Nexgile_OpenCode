/**
 * Reports what only this runner can see of a repository's files to platform-api (CIX-5,
 * `POST /internal/v1/runner/code-index`): the files whose content says that they are generated, no text, no
 * template (`.vm`), or the pointer of a large file (RPO-11). platform-api
 * counts a repository's files from GitHub's list and leaves out the same ones. RPO-6: of a repository with more files
 * than the index has room for, also how often each folder changed in the last year (`changes`).
 *
 * The newest report of each repository is sent after the index job that made it. One that could not be sent is kept and
 * tried again after the next job or sync; an answer of 4xx (the repository is no longer the workspace's) drops it. A
 * restart needs no memory of it: the first job of a process reports again. Paths go into the request only, never into a
 * log line.
 */
import type { CodeIndexContentRead, CodeIndexRoot } from '@nexgile/server-core/services/code-index'
import { CODE_INDEX_REPORT_LIMITS, CODE_INDEX_REPORT_ROUTE, CodeIndexContentReportResponse, type CodeIndexContentReport } from '@nexgile/platform-client/internal'
import { logEvent } from './log.ts'
import { PlatformApiError, type PlatformApi } from './platform-api.ts'

export interface CodeIndexReporterOptions {
  api: Pick<PlatformApi, 'call'>
  token: () => string
  /** The platform's id of a connected repository; null once it is not connected. */
  repositoryId: (repository: string) => string | null
}

export interface CodeIndexReporter {
  /** Takes the newest report of a repository and sends it. */
  report(root: Pick<CodeIndexRoot, 'repository'>, read: CodeIndexContentRead): void
  /** Sends what is still waiting; resolves when nothing is being sent. */
  flush(): Promise<void>
}

/** At most this much of a body is for the folders' changes. */
const CHANGES_BYTES = 200_000

/** The request of a report: the rows for the most files first, as many as fit. */
export function reportBody(repositoryId: string, read: CodeIndexContentRead): CodeIndexContentReport {
  let bytes = 0
  let cut = read.cut
  const fit = (rows: readonly string[] = []): string[] => rows.filter(row => {
    if (row.length > CODE_INDEX_REPORT_LIMITS.pathChars || bytes + row.length * 3 > CODE_INDEX_REPORT_LIMITS.bytes) {
      cut = true
      return false
    }
    bytes += Buffer.byteLength(row) + 4
    return true
  }).slice(0, CODE_INDEX_REPORT_LIMITS.rows)
  // The changes first, in a part of their own: a repository this large may well have rows for the whole body
  const changes = (read.changes ?? []).slice(0, CODE_INDEX_REPORT_LIMITS.changes).filter(({ folder }) => {
    if (folder.length > CODE_INDEX_REPORT_LIMITS.pathChars || bytes + folder.length * 3 > CHANGES_BYTES) return false
    // the other half of a row: `{"folder":"","changes":12345},`
    bytes += Buffer.byteLength(folder) + 32
    return true
  })
  const generated = fit(read.report.generated)
  const binary = fit(read.report.binary)
  const tooLarge = fit(read.report.too_large)
  const unknownType = fit(read.report.unknown_type)
  const pointers = fit(read.report.pointer)
  const damaged = fit(read.report.damaged)
  const members = fit(read.report.member)
  const namesOnly = fit(read.report.names_only)
  return {
    repositoryId,
    commit: read.commit,
    generated,
    binary,
    tooLarge,
    ...(unknownType.length > 0 ? { unknownType } : {}),
    ...(pointers.length > 0 ? { pointers } : {}),
    ...(damaged.length > 0 ? { damaged } : {}),
    ...(members.length > 0 ? { members } : {}),
    ...(namesOnly.length > 0 ? { namesOnly } : {}),
    ...(changes.length > 0 ? { changes } : {}),
    cut,
  }
}

export function createCodeIndexReporter(opts: CodeIndexReporterOptions): CodeIndexReporter {
  const waiting = new Map<string, CodeIndexContentRead>()
  let sending: Promise<void> | null = null

  async function sendAll(): Promise<void> {
    for (const [repository, read] of [...waiting]) {
      const id = opts.repositoryId(repository)
      if (id === null) {
        waiting.delete(repository)
        continue
      }
      const body = reportBody(id, read)
      try {
        await opts.api.call({ method: 'POST', route: CODE_INDEX_REPORT_ROUTE, token: opts.token(), body, schema: CodeIndexContentReportResponse })
      } catch (error) {
        const status = error instanceof PlatformApiError ? error.status : null
        const refused = status !== null && status >= 400 && status < 500 && status !== 401 && status !== 429
        logEvent('code_index.report', { repository, commit: read.commit.slice(0, 12), result: refused ? 'refused' : 'waiting', status }, 'warn')
        if (!refused) continue
      }
      // a newer one that came meanwhile stays
      if (waiting.get(repository) === read) waiting.delete(repository)
    }
  }

  function flush(): Promise<void> {
    if (sending) return sending
    if (waiting.size === 0) return Promise.resolve()
    const before = new Set(waiting.values())
    sending = sendAll().finally(() => {
      sending = null
      // what arrived while the others were on their way
      if ([...waiting.values()].some(read => !before.has(read))) void flush()
    })
    return sending
  }

  return {
    report(root, read) {
      waiting.set(root.repository, read)
      void flush()
    },
    flush,
  }
}
