/**
 * Withdrawing SAG-02's knowledge files (src/knowledge/rollback.ts). Run it from apps/platform-api, so it reads the
 * service's settings; against the local stack put `--env-file=../../infra/.env.local` before the script path:
 *
 *   bun --env-file=../../infra/.env.local scripts/knowledge-rollback.ts
 *       Counts the knowledge objects (every version of every file and note) and their organisations. Changes nothing.
 *
 *   bun --env-file=../../infra/.env.local scripts/knowledge-rollback.ts --apply
 *       Deletes each of them with PLT-17's `delete`, then purges its stored versions and its row, and prints the
 *       totals. Run it only to withdraw the feature: turn `specs.knowledge` off and stop the uploads first, and run a
 *       contract migration that drops the knowledge tables after it (the migrations are forward only,
 *       docs/cloud/database.md). Safe to run again; a run that reports failed purges is finished by the next one.
 *
 * Prints counts only, never a file name. Exit code 0 when done, 1 when something refused it or a purge failed, 2 for
 * usage.
 */
import { createJobQueue, type Db } from '@nexgile/db'
import { createAuditSink } from '../src/audit/sink.ts'
import { ConfigError, loadConfig } from '../src/config.ts'
import { connectDatabase } from '../src/database.ts'
import { countKnowledgeObjects, removeKnowledgeObjects } from '../src/knowledge/rollback.ts'
import { createObjectStore, storageProblems } from '../src/modules/storage/index.ts'
import { createObjectsService } from '../src/modules/storage/objects-service.ts'
import { createLogger } from '../src/observability/logger.ts'

export const KNOWLEDGE_ROLLBACK_USAGE = `Usage (from apps/platform-api):
  bun scripts/knowledge-rollback.ts            count the knowledge objects
  bun scripts/knowledge-rollback.ts --apply    delete and purge them`

type Io = { out(line: string): void; err(line: string): void }

/** `--apply` or nothing; anything else is a usage error (null). */
export function parseKnowledgeRollbackArgs(argv: readonly string[]): { apply: boolean } | null {
  if (argv.length === 0) return { apply: false }
  if (argv.length === 1 && argv[0] === '--apply') return { apply: true }
  return null
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export async function runKnowledgeRollback(
  argv: readonly string[],
  env: Record<string, string | undefined> = process.env,
  io: Io = { out: (l) => process.stdout.write(`${l}\n`), err: (l) => process.stderr.write(`${l}\n`) },
): Promise<number> {
  const args = parseKnowledgeRollbackArgs(argv)
  if (!args) {
    io.err(KNOWLEDGE_ROLLBACK_USAGE)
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
    db = await connectDatabase(config)
  } catch {
    io.err('knowledge-rollback.ts: cannot reach the database of DATABASE_URL (see docs/cloud/database.md)')
    return 1
  }
  try {
    const found = await countKnowledgeObjects(db)
    io.out(`${plural(found.objects, 'knowledge object', 'knowledge objects')} in ${plural(found.organisations, 'organisation', 'organisations')}`)
    if (!args.apply || found.objects === 0) return 0
    const store = createObjectStore(config.storage, { baseUrl: config.publicUrl })
    const problems = await storageProblems(store)
    if (problems.length > 0) {
      io.err(`knowledge-rollback.ts: object storage is not usable: ${problems.join('; ')}`)
      return 1
    }
    const objects = createObjectsService({
      db,
      store,
      env: config.env,
      queue: createJobQueue(db),
      defaultBytesMax: config.storage.defaultBytesMax,
      auditSink: createAuditSink({ db, env: config.env, logger }),
      log: logger,
    })
    const done = await removeKnowledgeObjects({ db, objects }, { onBatch: (s) => io.err(`knowledge-rollback.ts: ${s.objects} of ${found.objects} purged`) })
    io.out(`purged ${plural(done.objects, 'object', 'objects')} (${plural(done.versions, 'stored version', 'stored versions')}) in ${plural(done.organisations, 'organisation', 'organisations')}`)
    if (done.failed > 0) {
      io.err(`knowledge-rollback.ts: ${plural(done.failed, 'purge', 'purges')} failed; run it again`)
      return 1
    }
    return 0
  } finally {
    await db.close()
  }
}

if (import.meta.main) process.exit(await runKnowledgeRollback(process.argv.slice(2)))
