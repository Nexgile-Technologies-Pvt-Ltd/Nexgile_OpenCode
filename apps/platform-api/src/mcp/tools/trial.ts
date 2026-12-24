/**
 * The trial of a call that waits for a person (AUTO-1.2's Confirm, TRC-9's restricted files): the tool runs as it would later, and
 * every transaction is rolled back at its end. What it refuses is the agent's to correct now, not something that the person reads
 * after they said yes, when the agent is gone and the text with it.
 *
 * For tools that write in the database alone, in one transaction (`defineSpecsTool`, `isTried`): nothing of a trial reaches the
 * audit log, counts against a limit or sends anything (jobs are rows, and go with the transaction). A tool that changes a document
 * somebody may have open, or stores a file, has a check of its own (`beforeHold`).
 */
import type { Db } from '@nexgile/db'
import { ApiError } from '../../http/errors.ts'
import { McpToolFailure, toolErrorOf } from '../errors.ts'
import type { McpToolDeps } from './define.ts'

class TrialOver extends Error {
  override name = 'TrialOver'
}

/** The database whose organisation transactions answer what they made, and keep nothing. */
function forgettingDb(db: Db): Db {
  const withOrg: Db['withOrg'] = async (orgId, fn, opts) => {
    let made: { value: Awaited<ReturnType<typeof fn>> } | undefined
    try {
      return await db.withOrg(
        orgId,
        async (tx) => {
          made = { value: await fn(tx) }
          throw new TrialOver()
        },
        opts,
      )
    } catch (err) {
      if (err instanceof TrialOver && made) return made.value
      throw err
    }
  }
  return Object.create(db, { withOrg: { value: withOrg, enumerable: true } }) as Db
}

/** What passes by itself: the call may go through when the person has decided. */
const PASSES: ReadonlySet<string> = new Set(['unavailable', 'timeout', 'rate_limited'])

/** Runs a tool's work without keeping anything. Throws its refusal when the agent can do something about it. */
export async function tryOut(deps: McpToolDeps, run: (deps: McpToolDeps) => Promise<unknown>): Promise<void> {
  const { app } = deps
  const { rateLimitStore: limits } = app
  try {
    await run({
      ...deps,
      app: Object.create(app, {
        db: { value: forgettingDb(app.db), enumerable: true },
        auditSink: { value: { record: async () => {} }, enumerable: true },
        rateLimitStore: { value: { factor: limits.factor, hit: limits.peek.bind(limits), peek: limits.peek.bind(limits) }, enumerable: true },
      }) as McpToolDeps['app'],
    })
  } catch (err) {
    if (!(err instanceof McpToolFailure || err instanceof ApiError)) return
    const code = (toolErrorOf(err)?.structuredContent as { code?: string } | undefined)?.code
    if (code !== undefined && !PASSES.has(code)) throw err
  }
}
