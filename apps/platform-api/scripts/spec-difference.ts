#!/usr/bin/env bun
/**
 * Differences between code and documents for the journeys of the web suite (`apps/web/e2e/specs/support/differences.ts`), on the local
 * stack: they are found by an agent, which the suite has no model for. The suite runs it through `platformScript`, with the stack's env:
 *
 *   bun --env-file=../../infra/.env.local scripts/spec-difference.ts record --org <org id> --project <project id> --file <path.json>
 *
 * The file is `{ "by": …, "found": [ … ] }`, the two arguments of `recordDifferences` as JSON (src/drift/differences/record.ts), and that
 * is what writes: the same checks, the same row, the same jobs that mark the documents and tell people as after a real check. It prints
 * one JSON line, what became of each. It answers no question of the Git host: give each piece of code its file.
 */
import { readFileSync } from 'node:fs'
import { createAuditSink } from '../src/audit/sink.ts'
import { ConfigError, loadConfig } from '../src/config.ts'
import { connectDatabase } from '../src/database.ts'
import { recordDifferences, type FoundBy, type FoundDifference } from '../src/drift/differences/index.ts'
import { createLogger } from '../src/observability/logger.ts'
import { parseArgs } from './collab-harness.ts'

const USAGE = 'Usage: bun scripts/spec-difference.ts record --org <org id> --project <project id> --file <path.json>'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const fail = (message: string): never => {
  console.error(`spec-difference.ts: ${message}\n${USAGE}`)
  process.exit(2)
}

async function record(orgId: string, projectId: string, { by, found }: { by: FoundBy; found: FoundDifference[] }): Promise<void> {
  let config
  try {
    config = loadConfig(process.env)
  } catch (e) {
    if (e instanceof ConfigError) fail(e.message)
    throw e
  }
  if (config.env !== 'development') fail('only for the local stack')
  const db = await connectDatabase(config)
  // the one line on standard output is the answer
  const logger = createLogger({ env: config.env, version: 'script', level: 'warn', format: 'json', write: (line) => console.error(line) })
  try {
    const env = {
      db,
      now: Date.now,
      logger,
      events: { audit: createAuditSink({ db, env: config.env, logger }) },
      notifier: { notify: async () => {} } as never,
      enabled: () => true,
      host: () => {
        throw new Error('the Git host is not asked here: give the code its file')
      },
    }
    // the merge of a pull request is a moment, which JSON has as text
    if ('pullRequest' in by && by.pullRequest?.mergedAt) by.pullRequest.mergedAt = new Date(by.pullRequest.mergedAt)
    console.log(JSON.stringify(await recordDifferences(env, orgId, projectId, by, found)))
  } finally {
    await db.close()
  }
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2)
  let args: ReturnType<typeof parseArgs>
  try {
    args = parseArgs(rest, USAGE)
  } catch (e) {
    return fail(e instanceof Error ? e.message.split('\n')[0]! : 'bad arguments')
  }
  if (command !== 'record') return fail(command ? `unknown command ${command.slice(0, 40)}` : 'name a command')
  const [org, project] = [args.str('org') ?? '', args.str('project') ?? '']
  if (!UUID.test(org) || !UUID.test(project)) fail('--org and --project are ids')
  await record(org, project, JSON.parse(readFileSync(args.str('file') ?? fail('--file <path.json>'), 'utf8')))
}

await main().catch((e) => {
  console.error(`spec-difference.ts: ${e instanceof Error ? e.message : String(e)}`)
  process.exit(1)
})
process.exit(0)
