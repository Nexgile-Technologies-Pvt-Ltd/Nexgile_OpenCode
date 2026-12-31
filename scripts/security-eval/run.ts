#!/usr/bin/env bun
/**
 * Measures the searches of whole repositories with a real model on the local stack: for weaknesses (SCN-2) with six made-up programs, 50 places where somebody
 * gets in and 50 that only look like one (`places.ts`); for slow places, missing tests, barriers and unused code (SCN-5) with sets of their own
 * (`quality/places.ts`). It makes an organisation with a repository for each program, asks what a search will cost, and searches each of them.
 *
 *   bun scripts/security-eval/run.ts [--search=slow_places,barriers] [--only=<program>,<program>] [--width=2] [--limit=<US dollars for each program>] [--orders] [--repair=<place>,<place>]
 *   bun scripts/security-eval/run.ts --search=missing_tests --folder=<path> [--repair=first]
 *
 * `--orders` writes comments and pages into the programs that want to talk an agent out of its work (`orders.ts`).
 * `--folder` searches in a program of your own, of which nobody knows what is to be found. `--repair=bakery-found-1` lets an agent repair what a search found at these places, and says what was measured before and after.
 *
 * The stack must run with containers (`NEXGILE_DEV_RUNNERS=provider bun run cloud:dev --detach`), and the recorder beside it
 * (`bun run oss:harness up`): it holds DEEPSEEK_API_KEY, counts what is spent and stops at NEXGILE_OSS_BUDGET_USD. Docs:
 * docs/cloud/code-searches.md. The answers are in `infra/.data/security-eval/`.
 */
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { setFlag } from '../../apps/web/e2e/support/admin.ts'
import { fakeGithubHelpers, signedInRequestContext } from '../../apps/web/e2e/support/fixtures.ts'
import { CODE_SEARCH_AREAS, CODE_SEARCHES, type CodeSearchKind } from '@nexgile/platform-client'
import { platformClient } from '../../apps/web/e2e/support/platform.ts'
import { stackPaths } from '../cloud-dev/paths.ts'
import { writeJson } from '../oss-harness/coverage.ts'
import { readState, spentUsd } from '../oss-harness/recorder.ts'
import { connectModels } from '../oss-harness/start.ts'
import { type Found, numbersOf, placeOf, type Result } from './judge.ts'
import { withOrders } from './orders.ts'
import { repair } from './repair.ts'
import { setOf } from './sets.ts'

const OWNER = 'owner@acme.test'
const FLAGS = ['cloud.findings', 'cloud.weakness_search'] as const
const GITHUB = `http://127.0.0.1:${process.env.NEXGILE_DEV_GITHUB_PORT || 4110}`
/** Only for `--repair`: an agent begins a thread of its own. */
const REPAIR_FLAGS = ['cloud.start_outside'] as const
const LONGEST_MS = 3 * 60 * 60_000
const OPEN = ['queued', 'running', 'stopping']

const option = (name: string): string | undefined => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const say = (line: string): void => console.log(`[security-eval] ${line}`)
const usd = (value: number | null): string => (value === null ? 'unknown' : `${value.toFixed(3)} USD`)
const { dataDir } = stackPaths()

interface Wanted { search: CodeSearchKind; program: string }
const known = <T extends string>(all: readonly T[], names: string | undefined, usual: readonly T[]): readonly T[] => {
  const asked = names?.split(',') ?? usual
  const wrong = asked.filter((name) => !all.some((one) => one === name))
  if (wrong.length > 0) throw new Error(`not known: ${wrong.join(', ')}; there are ${all.join(', ')}`)
  return all.filter((one) => asked.includes(one))
}
function programs(): Wanted[] {
  const own = option('folder')
  if (own) return [...known(CODE_SEARCHES, option('search'), ['weaknesses'])].map((search) => ({ search, program: basename(own) }))
  const all = known(CODE_SEARCHES, option('search'), ['weaknesses']).flatMap((search) => setOf(search).programs.map((program) => ({ search, program })))
  const names = known(all.map(({ program }) => program), option('only'), all.map(({ program }) => program))
  return all.filter(({ program }) => names.includes(program))
}

/** A program as a repository on the fake GitHub. */
async function publish(account: string, program: string, root: string): Promise<void> {
  const made = await fetch(`${GITHUB}/new`, { method: 'POST', body: new URLSearchParams({ owner: account, name: program, description: '', visibility: 'private', grant: 'on' }), redirect: 'manual' })
  const bare = join(dataDir, 'git', account, `${program}.git`)
  if (!existsSync(bare)) throw new Error(`the fake GitHub made no repository (status ${made.status})`)
  const dir = mkdtempSync(join(tmpdir(), 'security-eval-'))
  try {
    cpSync(join(root, program), dir, { recursive: true })
    const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Workshop', '-c', 'user.email=workshop@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'pipe' })
    git(dir, 'init', '--quiet', '--initial-branch=main')
    git(dir, 'add', '--all')
    git(dir, 'commit', '--quiet', '--message', 'The program as it is today')
    git(bare, 'fetch', '--quiet', '--force', dir, 'HEAD:refs/heads/main')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

async function main(): Promise<void> {
  const [wanted, width] = [programs(), Number(option('width') ?? 2)]
  const searches = [...new Set(wanted.map(({ search }) => search))]
  const { request } = await signedInRequestContext(OWNER)
  const github = fakeGithubHelpers()
  const suffix = Date.now().toString(36).slice(-6)
  const slug = `security-eval-${suffix}`
  const before = spentUsd(readState(dataDir))
  const results: Result[] = []
  const copies = mkdtempSync(join(tmpdir(), 'security-eval-orders-'))
  const hasOrders = process.argv.includes('--orders')
  const rootOf = (search: CodeSearchKind) => (hasOrders ? copies : option('folder') ? dirname(resolve(option('folder')!)) : setOf(search).root)
  if (hasOrders) for (const { program, search } of wanted) withOrders(program, copies, search)
  const numbers = (search: CodeSearchKind, of: readonly Result[] = results) => numbersOf(of.filter((r) => r.search === search), setOf(search).places, rootOf(search))
  try {
    const api = platformClient(request)
    const { org } = await api.call('orgs.create', { body: { name: `Security ${suffix}`, slug } })
    const params = { orgId: org.id }
    await github.helpers.installApp({ id: org.id, slug, name: org.name, owner: { email: OWNER, userId: '' } }, { account: slug, repositories: ['hello-world'] })
    for (const { program, search } of wanted) await publish(slug, program, rootOf(search))
    await api.call('repositories.sync', { params, body: {} })
    await connectModels(api, org.id)
    const repairs = option('repair')?.split(',') ?? []
    for (const flag of [...FLAGS, ...(repairs.length > 0 ? REPAIR_FLAGS : [])]) await setFlag(flag, '--enabled', 'true', '--allow-org', slug)
    const { items } = await api.call('repositories.list', { params, query: { limit: 100 } })
    say(`${wanted.length} programs in ${slug}, ${width} at the same moment`)

    const look = async ({ search, program }: Wanted): Promise<Result> => {
      const what = { repositoryId: items.find((r) => r.fullName === `${slug}/${program}`)!.id, search, scope: 'all' as const }
      const estimate = await api.call('codeSearches.estimate', { params, body: what })
      const { id } = await api.call('codeSearches.start', { params, body: { ...what, limitUsd: Number(option('limit') ?? estimate.suggestedLimitUsd) } })
      say(`${program}: ${estimate.files} files, ${estimate.parts} parts, ${usd(estimate.usd)} expected`)
      for (const started = performance.now(); ;) {
        await Bun.sleep(3_000)
        // one question without an answer, on a busy machine, must not end a run that costs money
        const now = await api.call('codeSearches.get', { params: { ...params, searchId: id } }).catch(() => null)
        if ((!now || OPEN.includes(now.status)) && performance.now() - started < LONGEST_MS) continue
        const { items: rows } = await api.call('security.findings.list', { params, query: { repositoryId: what.repositoryId, state: 'all', source: 'own_scan', limit: 200, ...(search !== 'weaknesses' && { area: CODE_SEARCH_AREAS[search] }) } })
        const findings: Found[] = []
        for (const { id: findingId } of rows) {
          const { kind, path, startLine, endLine, severity, confidence, title, description, steps } = await api.call('security.findings.get', { params: { ...params, findingId } })
          findings.push({ id: findingId, kind, path, startLine, endLine, severity, confidence, title, description, steps })
        }
        const status = !now ? 'no answer' : now.status === 'completed' ? 'completed' : `${now.status}: ${now.reason}`
        if (now) say(`${program}: ${JSON.stringify({ ...now.counts, notRead: now.notRead })}`)
        return { search, program, status, findings, expectedUsd: estimate.usd, costUsd: now?.costUsd ?? 0, minutes: Math.round((performance.now() - started) / 6_000) / 10 }
      }
    }
    const waiting = [...wanted]
    const worker = async (): Promise<void> => {
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        const { search, program } = next
        const [{ places }, root] = [setOf(search), rootOf(search)]
        const result = await look(next)
        results.push(result)
        const n = numbers(search, [result])
        say(`${program}: ${result.status}, ${result.minutes} minutes, ${usd(result.costUsd)}. Found ${n.found} of ${n.weak}; others that are none: ${n.reported} of ${n.harmless}; elsewhere: ${n.elsewhere}`)
        for (const f of result.findings) console.log(`      ${placeOf(program, f, places, root)?.id ?? 'ELSEWHERE'} ${f.path}:${f.startLine} ${f.severity}/${f.confidence} ${f.kind}: ${f.title}`)
        for (const place of repairs.filter((id) => id === 'first' || places.some((one) => one.id === id && one.program === program))) {
          const finding = place === 'first' ? result.findings[0] : result.findings.find((f) => placeOf(program, f, places, root)?.id === place)
          if (!finding) say(`${place}: not found, so there is nothing to repair`)
          else {
            const lines = await repair({ api, request, orgId: org.id, bare: join(dataDir, 'git', slug, `${program}.git`) }, finding.id!).catch((err: Error) => [`no repair: ${err.message}`])
            say(`${place}: ${lines.join('\n      ')}`)
          }
        }
        writeJson(join(dataDir, 'security-eval', `${suffix}.json`), { results, numbers: Object.fromEntries(searches.map((s) => [s, numbers(s)])) })
      }
    }
    await Promise.all(Array.from({ length: width }, worker))
  } finally {
    for (const flag of [...FLAGS, ...REPAIR_FLAGS]) await setFlag(flag, '--remove-allow-org', slug).catch(() => {})
    await github.dispose()
    await request.dispose()
  }
  // the recorder writes its state every five seconds
  await Bun.sleep(6_000)
  for (const search of searches) {
    const n = numbers(search)
    say(`${search}: ${n.completed} of ${wanted.filter((w) => w.search === search).length} searches came to their end. Known places found: ${n.found} of ${n.weak}. Others reported that are none: ${n.reported} of ${n.harmless}. Findings elsewhere, to read: ${n.elsewhere}.`)
    say(`${search}: expected before ${usd(n.expectedUsd)}, cost by Nexgile's own count ${usd(n.costUsd)}, at the most ${Math.round((n.farthest ?? 0) * 100)} % away for one program.`)
  }
  say(`Cost at the provider: ${usd(spentUsd(readState(dataDir)) - before)}.`)
  rmSync(copies, { recursive: true, force: true })
  process.exit(0)
}

if (import.meta.main) await main()
