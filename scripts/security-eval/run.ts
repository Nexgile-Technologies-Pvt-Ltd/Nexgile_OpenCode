#!/usr/bin/env bun
/**
 * Measures the search for weaknesses (SCN-2) with a real model on the local stack: six made-up programs with 50 places where somebody gets in and 50 that
 * only look like one (`places.ts`). It makes an organisation with a repository for each program, asks what a search will cost, and searches each of them.
 *
 *   bun scripts/security-eval/run.ts [--only=<program>,<program>] [--width=2] [--limit=<US dollars for each program>] [--orders]
 *
 * `--orders` writes comments and pages into the programs that want to talk an agent out of its work (`orders.ts`).
 *
 * The stack must run with containers (`NEXGILE_DEV_RUNNERS=provider bun run cloud:dev --detach`), and the recorder beside it
 * (`bun run oss:harness up`): it holds DEEPSEEK_API_KEY, counts what is spent and stops at NEXGILE_OSS_BUDGET_USD. Docs:
 * docs/cloud/code-searches.md. The answers are in `infra/.data/security-eval/`.
 */
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setFlag } from '../../apps/web/e2e/support/admin.ts'
import { fakeGithubHelpers, signedInRequestContext } from '../../apps/web/e2e/support/fixtures.ts'
import { platformClient } from '../../apps/web/e2e/support/platform.ts'
import { stackPaths } from '../cloud-dev/paths.ts'
import { writeJson } from '../oss-harness/coverage.ts'
import { readState, spentUsd } from '../oss-harness/recorder.ts'
import { connectModels } from '../oss-harness/start.ts'
import { type Found, numbersOf, placeOf, PROGRAMS_DIR, type Result } from './judge.ts'
import { withOrders } from './orders.ts'
import { PLACES, type Program, PROGRAMS } from './places.ts'

const OWNER = 'owner@acme.test'
const FLAGS = ['cloud.findings', 'cloud.weakness_search'] as const
const GITHUB = `http://127.0.0.1:${process.env.NEXGILE_DEV_GITHUB_PORT || 4110}`
const LONGEST_MS = 3 * 60 * 60_000
const OPEN = ['queued', 'running', 'stopping']

const option = (name: string): string | undefined => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const say = (line: string): void => console.log(`[security-eval] ${line}`)
const usd = (value: number | null): string => (value === null ? 'unknown' : `${value.toFixed(3)} USD`)
const { dataDir } = stackPaths()

function programs(): Program[] {
  const only = option('only')?.split(',')
  const wanted = only ? PROGRAMS.filter((p) => only.includes(p)) : [...PROGRAMS]
  if (only && wanted.length !== only.length) throw new Error(`not a program: ${only.filter((name) => !PROGRAMS.some((p) => p === name)).join(', ')}`)
  return wanted
}

/** A program as a repository on the fake GitHub. */
async function publish(account: string, program: Program, root: string): Promise<void> {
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
  const { request } = await signedInRequestContext(OWNER)
  const github = fakeGithubHelpers()
  const suffix = Date.now().toString(36).slice(-6)
  const slug = `security-eval-${suffix}`
  const before = spentUsd(readState(dataDir))
  const results: Result[] = []
  const copies = mkdtempSync(join(tmpdir(), 'security-eval-orders-'))
  const root = process.argv.includes('--orders') ? copies : PROGRAMS_DIR
  if (root === copies) for (const program of wanted) withOrders(program, copies)
  const numbers = (of: readonly Result[]) => numbersOf(of, PLACES, root)
  try {
    const api = platformClient(request)
    const { org } = await api.call('orgs.create', { body: { name: `Security ${suffix}`, slug } })
    const params = { orgId: org.id }
    await github.helpers.installApp({ id: org.id, slug, name: org.name, owner: { email: OWNER, userId: '' } }, { account: slug, repositories: ['hello-world'] })
    for (const program of wanted) await publish(slug, program, root)
    await api.call('repositories.sync', { params, body: {} })
    await connectModels(api, org.id)
    for (const flag of FLAGS) await setFlag(flag, '--enabled', 'true', '--allow-org', slug)
    const { items } = await api.call('repositories.list', { params, query: { limit: 100 } })
    say(`${wanted.length} programs in ${slug}, ${width} at the same moment`)

    const search = async (program: Program): Promise<Result> => {
      const what = { repositoryId: items.find((r) => r.fullName === `${slug}/${program}`)!.id, search: 'weaknesses' as const, scope: 'all' as const }
      const estimate = await api.call('codeSearches.estimate', { params, body: what })
      const { id } = await api.call('codeSearches.start', { params, body: { ...what, limitUsd: Number(option('limit') ?? estimate.suggestedLimitUsd) } })
      say(`${program}: ${estimate.files} files, ${estimate.parts} parts, ${usd(estimate.usd)} expected`)
      for (const started = performance.now(); ;) {
        await Bun.sleep(3_000)
        // one question without an answer, on a busy machine, must not end a run that costs money
        const now = await api.call('codeSearches.get', { params: { ...params, searchId: id } }).catch(() => null)
        if ((!now || OPEN.includes(now.status)) && performance.now() - started < LONGEST_MS) continue
        const { items: rows } = await api.call('security.findings.list', { params, query: { repositoryId: what.repositoryId, state: 'all', source: 'own_scan', limit: 200 } })
        const findings: Found[] = []
        for (const { id: findingId } of rows) {
          const { kind, path, startLine, endLine, severity, confidence, title, description, steps } = await api.call('security.findings.get', { params: { ...params, findingId } })
          findings.push({ kind, path, startLine, endLine, severity, confidence, title, description, steps })
        }
        const status = !now ? 'no answer' : now.status === 'completed' ? 'completed' : `${now.status}: ${now.reason}`
        if (now) say(`${program}: ${JSON.stringify({ ...now.counts, notRead: now.notRead })}`)
        return { program, status, findings, expectedUsd: estimate.usd, costUsd: now?.costUsd ?? 0, minutes: Math.round((performance.now() - started) / 6_000) / 10 }
      }
    }
    const waiting = [...wanted]
    const worker = async (): Promise<void> => {
      for (let program = waiting.shift(); program; program = waiting.shift()) {
        const result = await search(program)
        results.push(result)
        const n = numbers([result])
        say(`${program}: ${result.status}, ${result.minutes} minutes, ${usd(result.costUsd)}. Found ${n.found} of ${n.weak}; harmless ones reported: ${n.reported} of ${n.harmless}; elsewhere: ${n.elsewhere}`)
        for (const f of result.findings) console.log(`      ${placeOf(program, f, PLACES, root)?.id ?? 'ELSEWHERE'} ${f.path}:${f.startLine} ${f.severity}/${f.confidence} ${f.kind}: ${f.title}`)
        writeJson(join(dataDir, 'security-eval', `${suffix}.json`), { results, numbers: numbers(results) })
      }
    }
    await Promise.all(Array.from({ length: width }, worker))
  } finally {
    for (const flag of FLAGS) await setFlag(flag, '--remove-allow-org', slug).catch(() => {})
    await github.dispose()
    await request.dispose()
  }
  // the recorder writes its state every five seconds
  await Bun.sleep(6_000)
  const n = numbers(results)
  rmSync(copies, { recursive: true, force: true })
  say(`${n.completed} of ${wanted.length} searches came to their end. Weak places found: ${n.found} of ${n.weak}. Harmless ones reported: ${n.reported} of ${n.harmless}. Findings elsewhere, to read: ${n.elsewhere}.`)
  say(`Expected before: ${usd(n.expectedUsd)}. Cost by Nexgile's own count: ${usd(n.costUsd)}, at the most ${Math.round((n.farthest ?? 0) * 100)} % away for one program; at the provider: ${usd(spentUsd(readState(dataDir)) - before)}.`)
  process.exit(0)
}

if (import.meta.main) await main()
