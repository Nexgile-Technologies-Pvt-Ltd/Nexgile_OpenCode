/**
 * Rebuild SPC-14's search chunks (src/specs/search/reindex.ts). Run it from apps/platform-api, so it reads the
 * service's settings (`DATABASE_URL` from the environment); against the local stack, read `infra/.env.local`:
 *
 *   bun run --cwd apps/platform-api specs:search:reindex [--project <id>] [--state <file>] [--restart]
 *   NEXGILE_REPO_ROOT=$PWD/../.. bun --env-file=../../infra/.env.local run specs:search:reindex   (local stack)
 *
 * Every document, comment thread and work item (of every organisation, or of the one project) is indexed again, in
 * batches of 500. Only what differs from the source is written, so a second run writes nothing. The position after
 * each batch is kept in the state file (default: one per scope in the system's temporary folder); a run that was
 * stopped resumes from it, `--restart` starts over, and a finished run removes it. Each organisation finished gets an
 * audit row `specs.search.reindexed`.
 *
 * Prints counts only, never a word of the documents. Exit code 0 when done, 1 when something failed, 2 for usage.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Db } from '@nexgile/db'
import { createAuditSink } from '../src/audit/sink.ts'
import { ConfigError, loadConfig } from '../src/config.ts'
import { connectDatabase } from '../src/database.ts'
import { createLogger } from '../src/observability/logger.ts'
import { REINDEX_TYPES, ReindexError, reindexSearch, type ReindexCursor } from '../src/specs/search/reindex.ts'

export const SPECS_SEARCH_REINDEX_USAGE = `Usage (from apps/platform-api):
  bun run specs:search:reindex [--project <id>] [--state <file>] [--restart]`

type Io = { out(line: string): void; err(line: string): void }

export interface ReindexArgs {
  projectId: string | null
  statePath: string | null
  restart: boolean
}

export function parseReindexArgs(argv: readonly string[]): ReindexArgs | null {
  const out: ReindexArgs = { projectId: null, statePath: null, restart: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--restart') out.restart = true
    else if ((a === '--project' || a === '--state') && argv[i + 1] && !argv[i + 1]!.startsWith('--')) {
      if (a === '--project') out.projectId = argv[++i]!
      else out.statePath = argv[++i]!
    } else return null
  }
  return out
}

interface StateFile {
  version: 1
  projectId: string | null
  cursor: ReindexCursor
}

/** The saved position, if it is one of this scope. */
export function readState(path: string, projectId: string | null): ReindexCursor | null {
  if (!existsSync(path)) return null
  try {
    const s = JSON.parse(readFileSync(path, 'utf8')) as Partial<StateFile>
    const c = s.cursor
    if (s.version !== 1 || s.projectId !== projectId || !c || typeof c.orgId !== 'string' || !REINDEX_TYPES.includes(c.type as never)) return null
    return { orgId: c.orgId, type: c.type, afterId: typeof c.afterId === 'string' ? c.afterId : null }
  } catch {
    return null
  }
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

export async function runSpecsSearchReindex(
  argv: readonly string[],
  env: Record<string, string | undefined> = process.env,
  io: Io = { out: (l) => process.stdout.write(`${l}\n`), err: (l) => process.stderr.write(`${l}\n`) },
  deps: { db?: Db } = {},
): Promise<number> {
  const args = parseReindexArgs(argv)
  if (!args) {
    io.err(SPECS_SEARCH_REINDEX_USAGE)
    return 2
  }
  let config
  try {
    config = loadConfig(env)
  } catch (e) {
    if (e instanceof ConfigError) {
      io.err(e.message)
      return 1
    }
    throw e
  }
  const logger = createLogger({ env: config.env, version: config.version, level: 'warn', format: 'json', write: (line) => io.err(line.replace(/\n$/, '')) })
  let db: Db
  try {
    db = deps.db ?? (await connectDatabase(config))
  } catch {
    io.err('specs-search-reindex.ts: cannot reach the database of DATABASE_URL (see docs/cloud/database.md)')
    return 1
  }
  const statePath = args.statePath ?? join(tmpdir(), `nexgile-specs-search-reindex-${args.projectId ?? 'all'}.json`)
  const from = args.restart ? null : readState(statePath, args.projectId)
  if (from) io.err(`specs-search-reindex.ts: resuming from ${statePath}`)
  const started = performance.now()
  try {
    const result = await reindexSearch(
      { db, auditSink: createAuditSink({ db, env: config.env, logger }) },
      {
        projectId: args.projectId,
        from,
        onBatch: (cursor, counts) => {
          writeFileSync(statePath, JSON.stringify({ version: 1, projectId: args.projectId, cursor } satisfies StateFile))
          io.err(`specs-search-reindex.ts: ${counts.documents + counts.threads + counts.workItems + counts.testCases + counts.openPoints + counts.feedback} objects so far`)
        },
      },
    )
    rmSync(statePath, { force: true })
    io.out(
      `indexed ${plural(result.documents, 'document', 'documents')}, ${plural(result.threads, 'comment thread', 'comment threads')}, ${plural(result.workItems, 'work item', 'work items')}, ${plural(result.testCases, 'test case', 'test cases')}, ${plural(result.openPoints, 'open point', 'open points')} and ${plural(result.feedback, 'message of Feedback', 'messages of Feedback')} ` +
        `in ${plural(result.organisations, 'organisation', 'organisations')} (${((performance.now() - started) / 1000).toFixed(1)} s)`,
    )
    io.out(`${plural(result.chunks, 'search chunk', 'search chunks')}; written: ${result.write.inserted} inserted, ${result.write.updated} updated, ${result.write.deleted} deleted`)
    return 0
  } catch (e) {
    if (e instanceof ReindexError) {
      io.err(`specs-search-reindex.ts: ${e.message}`)
      return 2
    }
    io.err(`specs-search-reindex.ts: stopped (${e instanceof Error ? e.name : typeof e}); run it again to resume from ${statePath}`)
    return 1
  } finally {
    if (!deps.db) await db.close()
  }
}

if (import.meta.main) process.exit(await runSpecsSearchReindex(process.argv.slice(2)))
