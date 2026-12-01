/**
 * Plans from the command line (PLT-11). Run it from apps/platform-api; against the local stack put
 * `--env-file=../../infra/.env.local` before the script path.
 *
 *   bun scripts/plans.ts list
 *       Every plan: id, name, its limits and features.
 *
 *   bun scripts/plans.ts upsert --file <plans file>
 *       Inserts or updates the plans of a JSON file by id (never deletes). The file is an array of
 *       { "id", "name", "limits": { "<limit key>": number | string[] | null }, "features": { "<name>": boolean } }, where
 *       the one feature that is an object is "billing": { "priceRef", "displayPrice"?, "meteredMeters"? } (PLT-16,
 *       docs/cloud/billing.md). An unknown limit key, an unknown field in "billing" or a bad value stops the command
 *       naming it (exit 1), and nothing is written.
 *
 *   bun scripts/plans.ts assign --org <id or slug> --plan <id> [--override key=value]… --operator <name>
 *       Puts the organisation on the plan with these overrides (values are JSON: 5, null, ["small"]); overrides not
 *       given are removed. Audited plan.assigned or plan.overrides_changed with the operator's name.
 *
 * Exit code 0 when done, 1 when something refused it, 2 for usage.
 */
import { readFileSync } from 'node:fs'
import { createAuditSink } from '../src/audit/sink.ts'
import { ConfigError, loadConfig } from '../src/config.ts'
import { connectDatabase } from '../src/database.ts'
import { parseOverride, PlansFile, type LimitKey, type LimitValue } from '../src/modules/usage/limits.ts'
import { assignPlan, listPlans, upsertPlans } from '../src/modules/usage/plans.ts'
import { createLogger } from '../src/observability/logger.ts'

export const PLANS_USAGE = `Usage (from apps/platform-api):
  bun scripts/plans.ts list
  bun scripts/plans.ts upsert --file <plans file>
  bun scripts/plans.ts assign --org <id or slug> --plan <id> [--override key=value]... --operator <name>`

export class PlansUsageError extends Error {
  override readonly name = 'PlansUsageError'
}

export type PlansArgs =
  | { command: 'list' }
  | { command: 'upsert'; file: string }
  | { command: 'assign'; org: string; plan: string; overrides: Partial<Record<LimitKey, LimitValue>>; operator: string }

const ORG = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$|^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/
const PLAN = /^[a-z0-9-]{1,40}$/
const OPERATOR = /^[\x21-\x7e][\x20-\x7e]{0,199}$/

/** Parses the arguments; an override problem is a usage error naming the key. */
export function parsePlansArgs(argv: readonly string[]): PlansArgs {
  const [command, ...rest] = argv
  if (command === 'list') {
    if (rest.length > 0) throw new PlansUsageError('list takes no arguments')
    return { command }
  }
  const take = (name: string, i: number): string => {
    const v = rest[i + 1]
    if (v === undefined || v.startsWith('--')) throw new PlansUsageError(`${name} needs a value`)
    return v
  }
  if (command === 'upsert') {
    if (rest.length !== 2 || rest[0] !== '--file') throw new PlansUsageError('upsert needs --file <plans file>')
    return { command, file: take('--file', 0) }
  }
  if (command === 'assign') {
    let org: string | undefined
    let plan: string | undefined
    let operator: string | undefined
    const overrides: Partial<Record<LimitKey, LimitValue>> = {}
    for (let i = 0; i < rest.length; i += 2) {
      const flag = rest[i]
      if (flag === '--org') org = take(flag, i)
      else if (flag === '--plan') plan = take(flag, i)
      else if (flag === '--operator') operator = take(flag, i)
      else if (flag === '--override') {
        const o = parseOverride(take(flag, i))
        if ('problem' in o) throw new PlansUsageError(o.problem)
        overrides[o.key] = o.value
      } else throw new PlansUsageError(`unknown option "${String(flag).slice(0, 40)}"`)
    }
    if (!org || !ORG.test(org)) throw new PlansUsageError('assign needs --org <organisation id or slug>')
    if (!plan || !PLAN.test(plan)) throw new PlansUsageError('assign needs --plan <plan id>')
    if (!operator || !OPERATOR.test(operator)) throw new PlansUsageError('assign needs --operator <your name>')
    return { command, org, plan, overrides, operator }
  }
  throw new PlansUsageError(command ? `unknown command "${command.slice(0, 40)}"` : 'name a command')
}

/** The plans of a file, or the first problem (with its path). */
export function readPlansFile(path: string): { plans: PlansFile } | { problem: string } {
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'))
  } catch (e) {
    return { problem: `${path} is not readable JSON (${e instanceof Error ? e.message.slice(0, 120) : 'error'})` }
  }
  const parsed = PlansFile.safeParse(raw)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!
    const where = issue.path.join('.')
    const unknownKey = issue.code === 'unrecognized_keys' ? ` (unknown: ${issue.keys.join(', ')})` : ''
    return { problem: `${where || 'the file'}: ${issue.message}${unknownKey}` }
  }
  return { plans: parsed.data }
}
type PlansFile = import('zod').infer<typeof PlansFile>

export async function runPlans(argv: readonly string[], io: { out(line: string): void; err(line: string): void } = { out: (l) => console.log(l), err: (l) => console.error(l) }): Promise<number> {
  let args: PlansArgs
  try {
    args = parsePlansArgs(argv)
  } catch (e) {
    if (e instanceof PlansUsageError) {
      io.err(`plans.ts: ${e.message}\n${PLANS_USAGE}`)
      return 2
    }
    throw e
  }
  let file: PlansFile | null = null
  if (args.command === 'upsert') {
    const r = readPlansFile(args.file)
    if ('problem' in r) {
      io.err(`plans.ts: ${r.problem}; nothing was written`)
      return 1
    }
    file = r.plans
  }
  let config
  try {
    config = loadConfig(process.env)
  } catch (e) {
    if (e instanceof ConfigError) {
      io.err(`plans.ts: ${e.message}`)
      return 1
    }
    throw e
  }
  const logger = createLogger({ env: config.env, version: config.version, level: 'warn', format: 'json', write: (line) => io.err(line.replace(/\n$/, '')) })
  let db
  try {
    db = await connectDatabase(config)
  } catch {
    io.err('plans.ts: cannot reach the database of DATABASE_URL (see docs/cloud/database.md)')
    return 1
  }
  try {
    if (args.command === 'list') {
      for (const p of await listPlans(db)) io.out(`${p.id}${p.archived ? ' (archived)' : ''}  ${p.name}  ${JSON.stringify(p.limits)}  features ${JSON.stringify(p.features)}`)
      return 0
    }
    if (args.command === 'upsert') {
      const r = await upsertPlans(db, file ?? [])
      io.out(`inserted ${r.inserted.join(', ') || 'none'}; updated ${r.updated.join(', ') || 'none'}`)
      return 0
    }
    const r = await assignPlan({ db, auditSink: createAuditSink({ db, env: config.env, logger }) }, { org: args.org, planId: args.plan, overrides: args.overrides, operator: args.operator })
    if (!r.ok) {
      io.err(`plans.ts: ${r.message}; nothing was changed`)
      return 1
    }
    io.out(r.changed === 'nothing' ? `organisation ${r.orgId} is already on ${args.plan} with these overrides` : `organisation ${r.orgId}: ${r.changed === 'assigned' ? `plan ${args.plan}` : 'overrides changed'} (${Object.keys(args.overrides).join(', ') || 'no overrides'})`)
    return 0
  } finally {
    await db.close()
  }
}

if (import.meta.main) process.exit(await runPlans(process.argv.slice(2)))
