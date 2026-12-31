/**
 * A notification for development and tests (WEB-15 step 12). Run it from apps/platform-api; against the local stack put
 * `--env-file=../../infra/.env.local` before the script path.
 *
 *   bun scripts/dev-notify.ts --org <orgId or slug> --user <email> --type <type> [--data <json>]
 *
 * It calls PLT-12's `notify()` in the organisation's transaction, so the notification reaches the inbox, the live stream
 * the email outbox (when the person's email switch is on) and their phone (when `cloud.push` is on) like a product's would. `--data` is a JSON object laid
 * over the type's defaults (`thread.*` and `workspace.failed` take the person's first workspace in the organisation).
 * It refuses to run unless NEXGILE_ENV is `development` or `test`, and both that and an unknown `--type` are checked
 * before the database is opened. Prints one JSON line on stdout. Exit code 0 when sent, 1 when refused, 2 for usage.
 */
import { ConfigError, loadConfig } from '../src/config.ts'
import { connectDatabase } from '../src/database.ts'
import { createJobQueue } from '@nexgile/db'
import { registerAutomationResolvers } from '../src/automations/authz.ts'
import { dbAuthorizer, ResourceGrantRegistry } from '../src/authz/authorize.ts'
import { FlagService } from '../src/flags/flags.ts'
import { dbFlagSource } from '../src/flags/store.ts'
import { registerKnowledgeResolvers } from '../src/knowledge/authz.ts'
import { workspaceGrantResolver } from '../src/modules/runners/access.ts'
import { isNotificationType, type NotificationType } from '../src/notifications/catalogue.ts'
import { DEV_NOTIFY_REFUSED, devNotify, devNotifyTypes } from '../src/notifications/dev-notify.ts'
import { createNotifier } from '../src/notifications/notify.ts'
import { PUSH_FLAG, PushQueue } from '../src/notifications/push/queue.ts'
import { createLogger } from '../src/observability/logger.ts'
import { registerSpecsResolvers } from '../src/specs/authz.ts'
import { registerFindingResolver } from '../src/specs/finding-access.ts'
import { registerTestsResolvers } from '../src/testing/authz.ts'

/**
 * Who may see what a notification is about, as the service asks it: a thread's goes only to people who may open the
 * workspace, a document's to those who may read it. A type whose resource has no resolver here would reach nobody.
 */
export function devNotifyGrants(): ResourceGrantRegistry {
  const grants = new ResourceGrantRegistry()
  grants.register(workspaceGrantResolver)
  registerSpecsResolvers(grants)
  registerFindingResolver(grants)
  registerKnowledgeResolvers(grants)
  registerTestsResolvers(grants)
  registerAutomationResolvers(grants)
  return grants
}

export const DEV_NOTIFY_USAGE = `Usage (from apps/platform-api):
  bun scripts/dev-notify.ts --org <orgId or slug> --user <email> --type <type> [--data <json>]
Types: ${devNotifyTypes().join(', ')}`

export interface DevNotifyCliArgs {
  org: string
  email: string
  type: NotificationType
  data: Record<string, unknown>
}

export class DevNotifyUsageError extends Error {
  override readonly name = 'DevNotifyUsageError'
}

const FLAGS = ['--org', '--user', '--type', '--data']

export function parseDevNotifyArgs(argv: readonly string[]): DevNotifyCliArgs {
  const opts = new Map<string, string>()
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string
    const eq = arg.indexOf('=')
    const flag = eq > 0 ? arg.slice(0, eq) : arg
    if (!FLAGS.includes(flag)) throw new DevNotifyUsageError(`unknown option "${flag.slice(0, 40)}"`)
    const value = eq > 0 ? arg.slice(eq + 1) : argv[++i]
    if (value === undefined || (eq < 0 && value.startsWith('--'))) throw new DevNotifyUsageError(`${flag} needs a value`)
    if (opts.has(flag)) throw new DevNotifyUsageError(`${flag} is given twice`)
    opts.set(flag, value)
  }
  const type = opts.get('--type')
  if (!type) throw new DevNotifyUsageError('name a notification type with --type')
  if (!isNotificationType(type)) throw new DevNotifyUsageError(`unknown type "${type.slice(0, 60)}"; known types: ${devNotifyTypes().join(', ')}`)
  const refused = DEV_NOTIFY_REFUSED[type]
  if (refused) throw new DevNotifyUsageError(`${type} is not sent by this script: ${refused}`)
  const org = opts.get('--org')
  if (!org || !/^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/.test(org)) throw new DevNotifyUsageError('--org needs the organisation id or slug')
  const email = opts.get('--user')
  if (!email || !/^[^\s@]{1,64}@[^\s@]{1,190}$/.test(email)) throw new DevNotifyUsageError('--user needs an email address')
  let data: Record<string, unknown> = {}
  const raw = opts.get('--data')
  if (raw !== undefined) {
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      throw new DevNotifyUsageError('--data is not JSON')
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new DevNotifyUsageError('--data must be a JSON object')
    data = parsed as Record<string, unknown>
  }
  return { org, email: email.toLowerCase(), type, data }
}

/** The environments the script runs in; anything else (staging, production, a typo) is refused. */
const ALLOWED_ENVS = ['development', 'test']

export async function runDevNotifyScript(
  argv: readonly string[],
  options: { env?: Record<string, string | undefined>; io?: { out(line: string): void; err(line: string): void }; now?: () => Date } = {},
): Promise<number> {
  const env = options.env ?? process.env
  const io = options.io ?? { out: (l) => console.log(l), err: (l) => console.error(l) }
  const nexgileEnv = env.NEXGILE_ENV ?? 'development'
  if (!ALLOWED_ENVS.includes(nexgileEnv)) {
    io.err(`dev-notify.ts: refused: NEXGILE_ENV is ${nexgileEnv.slice(0, 40)}; this script sends notifications in development and test only`)
    return 1
  }
  let args: DevNotifyCliArgs
  try {
    args = parseDevNotifyArgs(argv)
  } catch (e) {
    if (e instanceof DevNotifyUsageError) {
      io.err(`dev-notify.ts: ${e.message}\n${DEV_NOTIFY_USAGE}`)
      return 2
    }
    throw e
  }
  let config
  try {
    config = loadConfig(env)
  } catch (e) {
    if (e instanceof ConfigError) {
      io.err(`dev-notify.ts: ${e.message}`)
      return 1
    }
    throw e
  }
  let db
  try {
    db = await connectDatabase(config)
  } catch {
    io.err('dev-notify.ts: cannot reach the database of DATABASE_URL (see docs/cloud/database.md)')
    return 1
  }
  try {
    const now = options.now ?? (() => new Date())
    // EVR-1: as the service does, for the organisations that have messages on phones
    const flags = new FlagService({ env: config.env, source: dbFlagSource(db), logger: createLogger({ env: config.env, version: 'dev-notify', level: 'error', format: 'json', write: () => undefined }) })
    await flags.refresh()
    // Only the invitation is sensitive, and the script refuses it: nothing here is encrypted.
    const notifier = createNotifier({
      authorizer: dbAuthorizer(db, { grants: devNotifyGrants() }),
      encryptForOrg: () => Promise.reject(new Error('dev-notify: no notification this script sends is encrypted')),
      now: () => now().getTime(),
      push: new PushQueue({ jobs: createJobQueue(db), isOn: (orgId, userId) => flags.isEnabled(PUSH_FLAG, { orgId, ...(userId ? { userId } : {}) }), now: () => now().getTime() }),
    })
    const sent = await devNotify({ db, notifier }, { ...args, now: now() })
    if ('problem' in sent) {
      io.err(`dev-notify.ts: ${sent.problem}; nothing was sent`)
      return 1
    }
    io.out(JSON.stringify({ type: args.type, orgId: sent.orgId, userId: sent.userId, created: sent.created, queuedEmails: sent.queuedEmails, payload: sent.payload }))
    return 0
  } finally {
    await db.close()
  }
}

if (import.meta.main) process.exit(await runDevNotifyScript(process.argv.slice(2)))
