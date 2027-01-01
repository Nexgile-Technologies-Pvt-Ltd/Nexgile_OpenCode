/**
 * Made-up checks of new code against public code for an organisation of the local stack (SCN-7), to see the card and the list without a thread and a set. Run it
 * from apps/platform-api; against the local stack put `--env-file=../../infra/.env.local` before the script path.
 *
 *   bun scripts/seed-public-code.ts --org <orgId or slug> --checks '[{ "repository": "acme/shop", "branch": "feature/throttle", "pullRequest": 219, "hits": [
 *     { "path": "src/throttle.ts", "from": 12, "to": 57, "project": "waiting-line", "licence": "GPL-3.0-only", "lines": ["function throttle(fn, wait, opts) {"] }] }]'
 *
 * Each entry is one check, the first one the newest. What happens with a passage follows from the rules of the organisation at that moment. A repository that is
 * not there is made, as by seed-reviews.ts. `times` makes so many of an entry, each a minute older. Nothing is compared and nobody is asked.
 * It refuses to run unless NEXGILE_ENV is `development` or `test`. Prints one JSON line on stdout. Exit code 0 when done, 1 when refused or failed, 2 for usage.
 */
import { LICENCE_KINDS, PUBLIC_CODE_LIMITS, PUBLIC_CODE_STATES, PUBLIC_CODE_WHYS, type PublicCodeHit } from '@nexgile/platform-client'
import { licenceKind } from '@nexgile/shared/public-code/licences'
import { z } from 'zod'
import { outcomeOf } from '../src/security/public-code/check.ts'
import { putCheck, readSettings } from '../src/security/public-code/store.ts'
import { repositoriesOf } from './seed-reviews.ts'
import { flagsOf, runSeedScript, SeedUsageError, type SeedRunOptions } from './seed-script.ts'

export const SEED_PUBLIC_CODE_USAGE = `Usage (from apps/platform-api):
  bun scripts/seed-public-code.ts --org <orgId or slug> --checks '[{ "repository": "acme/shop", "branch": "feature/throttle", "pullRequest": 219, "state": "checked", "whys": [], "service": null, "hoursAgo": 1, "times": 1,
    "hits": [{ "path": "src/throttle.ts", "from": 12, "to": 57, "alike": 97, "project": "waiting-line", "version": "2.1.0", "licence": "GPL-3.0-only", "lines": ["function throttle(fn, wait, opts) {"] }] }]'
Kinds of licences: ${LICENCE_KINDS.join(', ')}; each follows from the licence.`

const text = (most: number) => z.string().min(1).max(most)
const Hit = z.strictObject({
  path: text(4_096), from: z.number().int().min(1).default(1), to: z.number().int().min(1).default(20), alike: z.number().int().min(1).max(100).default(100),
  project: text(300), version: text(200).default('1.0.0'), licence: text(300), url: z.string().max(2_048).nullable().default(null), theirPath: z.string().max(4_096).default('index.js'),
  also: z.array(z.strictObject({ project: text(300), licence: text(300) })).max(PUBLIC_CODE_LIMITS.also).default([]),
  lines: z.array(z.string().max(400)).max(PUBLIC_CODE_LIMITS.linesShown).default([]),
}).refine((h) => h.to >= h.from, 'it ends before it begins')
const Entry = z.strictObject({
  repository: z.string().regex(/^[^/\s]+\/\S+$/).max(300),
  branch: text(255).default('feature/made-up'),
  pullRequest: z.number().int().min(1).nullable().default(null),
  state: z.enum(PUBLIC_CODE_STATES).default('checked'),
  whys: z.array(z.enum(PUBLIC_CODE_WHYS)).max(PUBLIC_CODE_WHYS.length).default([]),
  service: text(300).nullable().default(null),
  hoursAgo: z.number().min(0).max(30_000).default(0),
  times: z.number().int().min(1).max(2_000).default(1),
  newLines: z.number().int().min(1).max(1_000_000).default(120),
  hits: z.array(Hit).max(PUBLIC_CODE_LIMITS.hits).default([]),
}).refine((e) => e.state !== 'not_checked' || e.hits.length === 0, 'nobody compared, so nothing was found')
export type SeedPublicCodeCheck = z.output<typeof Entry>

export function parseSeedPublicCodeArgs(argv: readonly string[]): { org: string; checks: SeedPublicCodeCheck[] } {
  const opts = flagsOf(argv, ['--org', '--checks'])
  const org = opts.get('--org')
  if (!org || !/^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/.test(org)) throw new SeedUsageError('--org needs the organisation id or slug')
  let given: unknown
  try {
    given = JSON.parse(opts.get('--checks') ?? '')
  } catch {
    throw new SeedUsageError('--checks needs a JSON list')
  }
  const checks = z.array(Entry).min(1).max(200).safeParse(given)
  if (!checks.success) throw new SeedUsageError(`--checks: ${checks.error.issues[0]!.path.join('.')} ${checks.error.issues[0]!.message}`.slice(0, 300))
  return { org, checks: checks.data }
}

export const runSeedPublicCodeScript = (argv: readonly string[], options: SeedRunOptions = {}): Promise<number> =>
  runSeedScript(
    {
      name: 'seed-public-code.ts',
      usage: SEED_PUBLIC_CODE_USAGE,
      parse: parseSeedPublicCodeArgs,
      stays: 'nothing was made',
      async run(db, _tools, orgId, { checks }) {
        const made = await db.withOrg(orgId, async (tx) => {
          const { rules, allowed, waitsForCheck } = await readSettings(tx)
          const ids = await repositoriesOf(tx, [...new Set(checks.map((c) => c.repository))])
          const mayUse = new Set(allowed.map((name) => name.toLowerCase()))
          const now = Date.now()
          let count = 0
          for (const c of checks) {
            const hits = c.hits.map((h): PublicCodeHit => {
              const kind = licenceKind(h.licence)
              const isAllowed = [h.project, ...h.also.map((a) => a.project)].some((name) => mayUse.has(name.toLowerCase()))
              return {
                path: h.path, from: h.from, to: h.to, alike: h.alike, project: { name: h.project, version: h.version, licence: h.licence, url: h.url }, theirPath: h.theirPath, theirFrom: h.from, theirTo: h.to,
                also: h.also.map((a) => ({ name: a.project, version: '1.0.0', licence: a.licence, url: null })), kind, action: isAllowed ? 'nothing' : rules[kind], isAllowed, foundBy: c.service && !c.whys.includes('no_set') ? 'set' : c.service ? 'service' : 'set', lines: h.lines,
              }
            })
            for (let i = 0; i < c.times; i++) {
              await putCheck(tx, {
                id: Bun.randomUUIDv7(), repositoryId: ids.get(c.repository)!, workspaceId: null, branch: c.branch, commit: null, contentKey: crypto.randomUUID().replaceAll('-', '').repeat(2),
                pullRequest: c.pullRequest === null ? null : { number: c.pullRequest, url: `https://github.com/${c.repository}/pull/${c.pullRequest}` }, state: c.state, whys: c.whys, outcome: outcomeOf(hits, c.state, waitsForCheck), hits,
                lines: c.newLines, files: Math.max(1, new Set(hits.map((h) => h.path)).size), setMade: c.state === 'not_checked' || c.whys.includes('no_set') ? null : '2026-12-01', service: c.service,
              }, new Date(now - count++ * 60_000 - c.hoursAgo * 3_600_000))
            }
          }
          return count
        })
        return { checks: made }
      },
    },
    argv,
    options,
  )

if (import.meta.main) process.exit(await runSeedPublicCodeScript(process.argv.slice(2)))
