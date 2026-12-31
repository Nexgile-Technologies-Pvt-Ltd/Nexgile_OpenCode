#!/usr/bin/env bun
/**
 * Measures the automatic review of pull requests (PRQ-1) with a real model on the local stack: 60 made-up pull requests, 40 of
 * them with a known mistake (`cases.ts`). It makes an organisation, a repository with the small programs in `repository/`,
 * opens the pull requests and waits for the reviews in real workspace containers.
 *
 *   bun scripts/review-eval/run.ts [--only=<id>,<id>] [--width=3] [--lines=200] [--rules=on|off]
 *
 * With `--lines` each pull request is that long at least, to measure the time; the count of findings means little then.
 * With `--rules=on` it opens the eight pull requests of `rules.ts` in a repository with files `REVIEW.md` instead (PRQ-2), with `--rules=off` the same
 * ones without the files: then no finding may name a rule.
 *
 * The stack must run with containers (`NEXGILE_DEV_RUNNERS=provider bun run cloud:dev --detach`), and the recorder beside it
 * (`bun run oss:harness up`): it holds DEEPSEEK_API_KEY, counts what is spent and stops at NEXGILE_OSS_BUDGET_USD. Docs:
 * docs/cloud/automatic-review.md. The answers are in `infra/.data/review-eval/`.
 */
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setFlag } from '../../apps/web/e2e/support/admin.ts'
import { fakeGithubHelpers, signedInRequestContext } from '../../apps/web/e2e/support/fixtures.ts'
import { platformClient } from '../../apps/web/e2e/support/platform.ts'
import { stackPaths } from '../cloud-dev/paths.ts'
import { writeJson } from '../oss-harness/coverage.ts'
import { readState, spentUsd } from '../oss-harness/recorder.ts'
import { connectModels } from '../oss-harness/start.ts'
import { CASES, type Case } from './cases.ts'
import { atTheMistake, filesOf, lineOf, longerFilesOf, namesTheRule, numbersOf, REPOSITORY, rulesOf, type Result } from './judge.ts'
import { RULE_CASES, RULE_FILES, type RuleCase } from './rules.ts'

const OWNER = 'owner@acme.test'
const FLAG = 'cloud.auto_review'
const GITHUB = `http://127.0.0.1:${process.env.NEXGILE_DEV_GITHUB_PORT || 4110}`
const LONGEST_MS = 20 * 60_000

const option = (name: string): string | undefined => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const say = (line: string): void => console.log(`[review-eval] ${line}`)
const { dataDir } = stackPaths()

const withRules = option('rules')
if (withRules !== undefined && withRules !== 'on' && withRules !== 'off') throw new Error('--rules is on or off')

function cases(): RuleCase[] {
  const all: RuleCase[] = withRules ? RULE_CASES : CASES
  const only = option('only')?.split(',')
  const wanted = only ? all.filter((c) => only.includes(c.id)) : all
  if (only && wanted.length !== only.length) throw new Error(`not a case: ${only.filter((id) => !all.some((c) => c.id === id)).join(', ')}`)
  return wanted
}

/** The small programs as a repository on the fake GitHub. */
async function publish(account: string, name: string): Promise<string> {
  const made = await fetch(`${GITHUB}/new`, { method: 'POST', body: new URLSearchParams({ owner: account, name, description: '', visibility: 'private', grant: 'on' }), redirect: 'manual' })
  const bare = join(dataDir, 'git', account, `${name}.git`)
  if (!existsSync(bare)) throw new Error(`the fake GitHub made no repository (status ${made.status})`)
  const dir = mkdtempSync(join(tmpdir(), 'review-eval-'))
  try {
    cpSync(REPOSITORY, dir, { recursive: true })
    if (withRules === 'on') for (const [path, text] of Object.entries(RULE_FILES)) writeFileSync(join(dir, path), text)
    const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Workshop', '-c', 'user.email=workshop@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'pipe' })
    git(dir, 'init', '--quiet', '--initial-branch=main')
    git(dir, 'add', '--all')
    git(dir, 'commit', '--quiet', '--message', 'Small programs of the shop')
    git(bare, 'fetch', '--quiet', '--force', dir, 'HEAD:refs/heads/main')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  return `${account}/${name}`
}

async function main(): Promise<void> {
  const [wanted, width, lines] = [cases(), Number(option('width') ?? 3), Number(option('lines') ?? 0)]
  const { request } = await signedInRequestContext(OWNER)
  const github = fakeGithubHelpers()
  const suffix = Date.now().toString(36).slice(-6)
  const slug = `review-eval-${suffix}`
  const before = spentUsd(readState(dataDir))
  const results: Result[] = []
  try {
    const api = platformClient(request)
    const { org } = await api.call('orgs.create', { body: { name: `Review ${suffix}`, slug } })
    const params = { orgId: org.id }
    await github.helpers.installApp({ id: org.id, slug, name: org.name, owner: { email: OWNER, userId: '' } }, { account: slug, repositories: ['hello-world'] })
    const repository = await publish(slug, 'workshop')
    await api.call('repositories.sync', { params, body: {} })
    await connectModels(api, org.id)
    await setFlag(FLAG, '--enabled', 'true', '--allow-org', slug)
    const { items } = await api.call('repositories.list', { params, query: { limit: 100 } })
    const repositoryId = items.find((r) => r.fullName === repository)!.id
    await api.call('reviews.repositories.update', { params: { ...params, repositoryId }, body: { isOn: true } })
    say(`${wanted.length} pull requests in ${repository}, ${width} at the same moment`)

    const review = async (change: RuleCase): Promise<Result> => {
      const started = performance.now()
      const answer = await fetch(`${GITHUB}/_dev/pulls/${repository}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: change.title, body: change.body, head: `change/${change.id}`, files: lines > 0 ? longerFilesOf(change, lines) : filesOf(change) }),
      })
      if (!answer.ok) throw new Error(`${change.id}: the fake GitHub answered ${answer.status}: ${(await answer.text()).slice(0, 200)}`)
      const { number } = (await answer.json()) as { number: number }
      for (;;) {
        await Bun.sleep(1_500)
        // one question without an answer, on a busy machine, must not end a run that costs money
        const { review: newest, findings } = await api.call('reviews.get', { params, query: { repositoryId, number } }).catch(() => ({ review: null, findings: [] }))
        const seconds = Math.round((performance.now() - started) / 100) / 10
        const isDone = newest && !['queued', 'running'].includes(newest.status)
        if (!isDone && performance.now() - started < LONGEST_MS) continue
        return {
          id: change.id,
          status: isDone ? (newest.status === 'completed' ? 'completed' : `${newest.status}: ${newest.reason}`) : 'too long',
          findings: findings.map((f) => ({ path: f.path, line: f.line, startLine: f.startLine, severity: f.severity, certainty: f.certainty, title: f.title, reason: f.reason, rule: f.rule ?? null })),
          seconds,
          costUsd: newest?.costUsd ?? 0,
        }
      }
    }
    const waiting = [...wanted]
    const worker = async (): Promise<void> => {
      for (let change = waiting.shift(); change; change = waiting.shift()) {
        const result = await review(change)
        results.push(result)
        const verdict = change.breaks ? (namesTheRule(change, result).length > 0 ? 'names the rule' : 'names no rule') : change.mistake ? (atTheMistake(change, result).length > 0 ? 'found' : 'NOT FOUND') : result.findings.length === 0 ? 'nothing, as it should be' : 'A FINDING ON A CLEAN ONE'
        say(`${results.length}/${wanted.length} ${change.id}: ${result.status}, ${result.seconds} s, ${result.costUsd.toFixed(4)} USD, ${verdict}`)
        if (change.mistake) console.log(`      known, line ${lineOf(change)}: ${change.mistake.what}`)
        for (const f of result.findings) console.log(`      ${f.path}:${f.line} ${f.severity}/${f.certainty} ${f.title}${f.rule ? ` [${f.rule.path}: ${f.rule.text}]` : ''}`)
        writeJson(join(dataDir, 'review-eval', `${suffix}.json`), { results, numbers: numbersOf(wanted, results) })
      }
    }
    await Promise.all(Array.from({ length: width }, worker))
  } finally {
    await setFlag(FLAG, '--remove-allow-org', slug).catch(() => {})
    await github.dispose()
    await request.dispose()
  }
  // the recorder writes its state every five seconds
  await Bun.sleep(6_000)
  const n = numbersOf(wanted, results)
  if (withRules) {
    const r = rulesOf(wanted, results)
    say(`${n.reviewed} of ${wanted.length} reviewed, REVIEW.md ${withRules}. Rules broken and named: ${r.named} of ${r.breaking}. Findings on the ${r.keeping} that keep to them: ${r.onKeeping}. Findings that name another rule: ${r.otherRules}.`)
  } else say(`${n.reviewed} of ${wanted.length} reviewed. Known mistakes found: ${n.found} of ${n.mistakes}. Findings on the ${n.clean} clean ones: ${n.onClean}.`)
  say(`From the open pull request to the review: p95 ${n.p95Seconds} s. Cost by Nexgile's own count: ${n.costUsd.toFixed(3)} USD; at the provider: ${(spentUsd(readState(dataDir)) - before).toFixed(3)} USD.`)
  process.exit(0)
}

if (import.meta.main) await main()
