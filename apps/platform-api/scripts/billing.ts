/**
 * Billing for operators and on-call (PLT-16, docs/cloud/billing.md). Run it from apps/platform-api; against the local
 * stack put `--env-file=../../infra/.env.local` before the script path.
 *
 *   bun scripts/billing.ts run-grace
 *       Runs the billing.grace job once now: the reminder 2 days before a past-due grace ends, and the move to the
 *       default plan after it (PLATFORM_BILLING_GRACE_DAYS) or at the end of a cancelled period.
 *
 *   bun scripts/billing.ts show --org <id or slug>
 *       The organisation's customer reference, its subscriptions and its last 20 webhook events (ids, types, status,
 *       error; never bodies or addresses).
 *
 *   bun scripts/billing.ts replay --event <provider>:<event id>
 *       Puts a failed or ignored event back and applies it now (after adding its price to a plan, for example).
 *
 * With PLATFORM_BILLING_APPLY_PAUSED=1, run-grace is refused and replay only queues the event (the worker applies
 * it once the switch is unset). Exit code 0 when done, 1 when something refused it, 2 for usage.
 */
import { ConfigError, loadConfig } from '../src/config.ts'
import { connectDatabase } from '../src/database.ts'
import { createDeps } from '../src/http/deps.ts'
import { listSubscriptions } from '../src/modules/billing/apply.ts'
import { findOrg, loadEvent, recentEvents, requeueEvent } from '../src/modules/billing/store.ts'
import { createLogger } from '../src/observability/logger.ts'

export const BILLING_USAGE = `Usage (from apps/platform-api):
  bun scripts/billing.ts run-grace
  bun scripts/billing.ts show --org <id or slug>
  bun scripts/billing.ts replay --event <provider>:<event id>`

export class BillingUsageError extends Error {
  override readonly name = 'BillingUsageError'
}

export type BillingArgs = { command: 'run-grace' } | { command: 'show'; org: string } | { command: 'replay'; provider: string; eventId: string }

const ORG = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$|^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/
const EVENT = /^([a-z][a-z0-9_]{1,39}):([\x21-\x7e]{1,200})$/

export function parseBillingArgs(argv: readonly string[]): BillingArgs {
  const [command, ...rest] = argv
  if (command === 'run-grace') {
    if (rest.length > 0) throw new BillingUsageError('run-grace takes no arguments')
    return { command }
  }
  if (command === 'show') {
    if (rest.length !== 2 || rest[0] !== '--org' || !ORG.test(rest[1] ?? '')) throw new BillingUsageError('show needs --org <organisation id or slug>')
    return { command, org: rest[1]! }
  }
  if (command === 'replay') {
    const m = rest.length === 2 && rest[0] === '--event' ? EVENT.exec(rest[1] ?? '') : null
    if (!m) throw new BillingUsageError('replay needs --event <provider>:<event id>')
    return { command, provider: m[1]!, eventId: m[2]! }
  }
  throw new BillingUsageError(command ? `unknown command "${command.slice(0, 40)}"` : 'name a command')
}

const iso = (d: Date | null) => (d ? d.toISOString() : '-')

export async function runBilling(argv: readonly string[], io: { out(line: string): void; err(line: string): void } = { out: (l) => console.log(l), err: (l) => console.error(l) }): Promise<number> {
  let args: BillingArgs
  try {
    args = parseBillingArgs(argv)
  } catch (e) {
    if (e instanceof BillingUsageError) {
      io.err(`billing.ts: ${e.message}\n${BILLING_USAGE}`)
      return 2
    }
    throw e
  }
  let config
  try {
    config = loadConfig(process.env)
  } catch (e) {
    if (e instanceof ConfigError) {
      io.err(`billing.ts: ${e.message}`)
      return 1
    }
    throw e
  }
  if (args.command === 'run-grace' && config.billing.applyPaused) {
    io.err('billing.ts: refused: PLATFORM_BILLING_APPLY_PAUSED=1 (no plan changes while billing is paused)')
    return 1
  }
  const logger = createLogger({ env: config.env, version: config.version, level: 'warn', format: 'json', write: (line) => io.err(line.replace(/\n$/, '')) })
  let db
  try {
    db = await connectDatabase(config)
  } catch {
    io.err('billing.ts: cannot reach the database of DATABASE_URL (see docs/cloud/database.md)')
    return 1
  }
  try {
    const deps = createDeps(config, logger, { db })
    if (args.command === 'run-grace') {
      const r = await deps.billing.runGrace()
      io.out(`grace checked: ${r.reminded} reminders sent, ${r.downgraded} organisations moved to the default plan, ${r.pastDueOrgs} organisations past due (grace ${config.billing.graceDays} days)`)
      return 0
    }
    if (args.command === 'show') {
      const org = await findOrg(db, args.org)
      if (!org) {
        io.err(`billing.ts: no organisation "${args.org}"`)
        return 1
      }
      const { customer, subs } = await db.withOrg(
        org.id,
        async (tx) => {
          const [c] = await tx.named('billing.script_customer')<{ provider: string; customer_ref: string; created_at: Date }>`
            select provider, customer_ref, created_at from billing_customers where org_id = ${tx.orgId}`
          return { customer: c ?? null, subs: await listSubscriptions(tx) }
        },
        { name: 'billing.script_show' },
      )
      io.out(`organisation ${org.slug} (${org.id}); billing provider of this deployment: ${config.billing.provider}`)
      io.out(customer ? `customer: ${customer.provider} ${customer.customer_ref} since ${iso(new Date(customer.created_at))}` : 'customer: none')
      if (subs.length === 0) io.out('subscriptions: none')
      for (const s of subs) {
        io.out(
          `subscription ${s.id} ${s.provider}:${s.subscriptionRef} status=${s.status} plan=${s.planId} price=${s.priceRef} period=${iso(s.currentPeriodStart)}..${iso(s.currentPeriodEnd)} cancelAtPeriodEnd=${s.cancelAtPeriodEnd} pastDueSince=${iso(s.pastDueSince)} remindedAt=${iso(s.graceRemindedAt)} downgradedAt=${iso(s.downgradedAt)} lastEventAt=${iso(s.lastEventAt)}`,
        )
      }
      const events = await recentEvents(db, org.id, 20)
      io.out(events.length === 0 ? 'events: none' : `events (last ${events.length}, newest first):`)
      for (const e of events) io.out(`  ${iso(e.receivedAt)} ${e.provider}:${e.eventId} ${e.type} occurred=${iso(e.occurredAt)} ${e.status}${e.error ? ` error=${e.error}` : ''}`)
      return 0
    }
    const before = await requeueEvent(db, args.provider, args.eventId, new Date(deps.now()))
    if (before === null) {
      io.err(`billing.ts: no event ${args.provider}:${args.eventId}`)
      return 1
    }
    if (before !== 'failed' && before !== 'ignored') {
      io.err(`billing.ts: refused: event ${args.provider}:${args.eventId} is ${before}; only failed or ignored events are replayed`)
      return 1
    }
    if (config.billing.applyPaused) {
      io.out(`event ${args.provider}:${args.eventId} queued again; it is applied once PLATFORM_BILLING_APPLY_PAUSED is unset and the worker restarts`)
      return 0
    }
    const outcome = await deps.billing.applyEvent(args.provider, args.eventId)
    const row = await loadEvent(db, args.provider, args.eventId)
    io.out(`event ${args.provider}:${args.eventId}: was ${before}, now ${row?.status ?? outcome}${row?.error ? ` (${row.error})` : ''}`)
    return row?.status === 'processed' || outcome === 'done' ? 0 : 1
  } finally {
    await db.close()
  }
}

if (import.meta.main) process.exit(await runBilling(process.argv.slice(2)))
