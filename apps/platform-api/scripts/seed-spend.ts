/**
 * Made-up use of models for an organisation of the local stack (CTL-1): what people spent, without a runner and without a model. Run it from
 * apps/platform-api; against the local stack put `--env-file=../../infra/.env.local` before the script path.
 *
 *   bun scripts/seed-spend.ts --org <orgId or slug> --uses '[{ "userId": "<id>", "usd": 19.4 }]'
 *
 * Each use is `{ usd, userId?, work?, model?, priced?, minutesAgo?, chat? }`: `userId` null or left out counts for the organisation alone, `work` is one of the
 * kinds of work of `SPEND_WORKS` (left out: a chat), `priced: false` is a model that nobody knows a price for. `chat` says where it was (CTL-12): `{ workspaceId, sessionId,
 * threadId?, runnerProjectId?, title?, seconds? }`, with the name of the chat and how long its agent worked. It goes through `recordSpend`, as a
 * workspace's report does, so the organisation's switch `cloud.person_budgets` need not be on. It refuses to run unless NEXGILE_ENV is `development` or
 * `test`. Prints one JSON line on stdout. Exit code 0 when done, 1 when refused or failed, 2 for usage.
 */
import { SPEND_WORKS } from '@nexgile/platform-client'
import { z } from 'zod'
import { noteTurn } from '../src/modules/usage/own-use.ts'
import { recordSpend } from '../src/modules/usage/spend.ts'
import { flagsOf, runSeedScript, SeedUsageError, type SeedRunOptions } from './seed-script.ts'

export const SEED_SPEND_USAGE = `Usage (from apps/platform-api):
  bun scripts/seed-spend.ts --org <orgId or slug> --uses '[{ "userId": "<id>", "usd": 19.4, "work": "chat", "model": "a-model", "minutesAgo": 5 }]'`

const Use = z.strictObject({
  usd: z.number().min(0).max(100_000),
  userId: z.uuid().nullable().default(null),
  work: z.enum(SPEND_WORKS).default('chat'),
  model: z.string().min(1).max(200).default('made-up-model'),
  priced: z.boolean().default(true),
  minutesAgo: z.number().int().min(0).max(60 * 24 * 400).default(0),
  chat: z
    .strictObject({
      workspaceId: z.uuid(),
      sessionId: z.string().min(1).max(200),
      threadId: z.string().min(1).max(200).nullable().default(null),
      runnerProjectId: z.string().min(1).max(200).nullable().default(null),
      title: z.string().min(1).max(200).nullable().default(null),
      seconds: z.number().int().min(0).max(86_400).default(0),
    })
    .nullable()
    .default(null),
})
export type SeedUse = z.output<typeof Use>

export interface SeedSpendArgs {
  org: string
  uses: SeedUse[]
}

export function parseSeedSpendArgs(argv: readonly string[]): SeedSpendArgs {
  const opts = flagsOf(argv, ['--org', '--uses'])
  const org = opts.get('--org')
  if (!org || !/^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/.test(org)) throw new SeedUsageError('--org needs the organisation id or slug')
  let given: unknown
  try {
    given = JSON.parse(opts.get('--uses') ?? '')
  } catch {
    throw new SeedUsageError('--uses needs a JSON list')
  }
  const uses = z.array(Use).min(1).max(2_000).safeParse(given)
  if (!uses.success) throw new SeedUsageError(`--uses: ${uses.error.issues[0]!.path.join('.')} ${uses.error.issues[0]!.message}`.slice(0, 300))
  return { org, uses: uses.data }
}

export const runSeedSpendScript = (argv: readonly string[], options: SeedRunOptions = {}): Promise<number> =>
  runSeedScript(
    {
      name: 'seed-spend.ts',
      usage: SEED_SPEND_USAGE,
      parse: parseSeedSpendArgs,
      stays: 'nothing was made',
      async run(db, _tools, orgId, { uses }) {
        const now = Date.now()
        await db.withOrg(orgId, async (tx) => {
          for (const u of uses) {
            const key = `seed:${Bun.randomUUIDv7()}`
            const at = new Date(now - u.minutesAgo * 60_000)
            const { workspaceId = null, sessionId = null, threadId = null } = u.chat ?? {}
            await recordSpend(tx, { key, at, userId: u.userId, workspaceId, sessionId, threadId, work: u.work, model: u.model, connectionKind: 'byok', microusd: Math.round(u.usd * 1e6), priced: u.priced })
            if (u.chat) await noteTurn(tx, { ...u.chat, key: `${key}:turn`, at, userId: u.userId, model: u.model, ms: u.chat.seconds * 1000 })
          }
        })
        return { uses: uses.length, usd: uses.reduce((sum, u) => sum + u.usd, 0) }
      },
    },
    argv,
    options,
  )

if (import.meta.main) process.exit(await runSeedSpendScript(process.argv.slice(2)))
