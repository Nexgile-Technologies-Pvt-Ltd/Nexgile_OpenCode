/**
 * OPS-16 step 7: the weekly workflow keeps one issue listing the flags past `expires`, assigned to their owners
 * (scripts/flag-expiry.ts, .github/workflows/flag-expiry.yml).
 */
import { describe, expect, test } from 'bun:test'
import * as yaml from 'js-yaml'
import { readFileSync } from 'fs'
import { resolve } from 'path'
import { ISSUE_LABEL, ISSUE_TITLE, issueBody, main, ownersOf, plan, type Api } from '../../../scripts/flag-expiry.ts'
import { FLAGS, type FlagDefinition } from '../registry.ts'

const REPO_ROOT = resolve(import.meta.dir, '../../../../..')

function flag(key: string, owner: string, expires: string): FlagDefinition {
  return { key: key as FlagDefinition['key'], description: `Gates ${key} | for tests.`, owner, killSwitch: false, defaultOn: false, created: '2026-06-01', expires }
}

const ROLLOUT_A = flag('cloud.rollout_a', 'ana-dev', '2026-12-01')
const ROLLOUT_B = flag('cloud.rollout_b', 'bob-dev', '2026-12-10')
const ROLLOUT_C = flag('specs.rollout_c', 'ana-dev', '2027-01-15')
const KILL = { ...flag('cloud.kill', 'ana-dev', ''), killSwitch: true, defaultOn: true, expires: undefined }
const FIXTURE = [ROLLOUT_A, ROLLOUT_B, ROLLOUT_C, KILL]

interface FakeIssue { number: number; title: string; state: 'open' | 'closed'; labels: string[]; assignees: string[]; comments: string[]; body: string; pull_request?: object }

/** An in-memory GitHub with only the endpoints the script uses. */
function fakeGitHub(seed: FakeIssue[] = []) {
  const issues: FakeIssue[] = [...seed]
  const labels = new Set<string>()
  const writes: string[] = []
  const api: Api = {
    async get<T>(path: string): Promise<T> {
      const url = new URL(`https://api.test${path}`)
      if (/\/issues$/.test(url.pathname)) {
        expect(url.searchParams.get('state')).toBe('open')
        const label = url.searchParams.get('labels')
        return issues.filter((i) => i.state === 'open' && (!label || i.labels.includes(label))) as T
      }
      const labelMatch = url.pathname.match(/\/labels\/(.+)$/)
      if (labelMatch) {
        if (labels.has(decodeURIComponent(labelMatch[1]!))) return { name: labelMatch[1] } as T
        throw new Error('HTTP 404')
      }
      throw new Error(`unexpected GET ${path}`)
    },
    async send<T>(method: 'POST' | 'PATCH', path: string, body: unknown): Promise<T> {
      writes.push(`${method} ${path.replace(/^\/repos\/[^/]+\/[^/]+/, '')}`)
      const b = body as Record<string, unknown>
      if (method === 'POST' && path.endsWith('/labels')) {
        labels.add(b.name as string)
        return {} as T
      }
      if (method === 'POST' && path.endsWith('/issues')) {
        const issue: FakeIssue = { number: 100 + issues.length, title: b.title as string, state: 'open', labels: b.labels as string[], assignees: [], comments: [], body: b.body as string }
        issues.push(issue)
        return issue as T
      }
      const n = Number(path.match(/\/issues\/(\d+)/)?.[1])
      const issue = issues.find((i) => i.number === n)
      if (!issue) throw new Error(`no issue ${n}`)
      if (path.endsWith('/assignees')) issue.assignees = [...new Set([...issue.assignees, ...(b.assignees as string[])])]
      else if (path.endsWith('/comments')) issue.comments.push(b.body as string)
      else if (method === 'PATCH') {
        if (typeof b.body === 'string') issue.body = b.body
        if (b.state === 'closed') issue.state = 'closed'
      }
      return issue as T
    },
  }
  return { api, issues, labels, writes }
}

const quiet = () => {}

describe('plan', () => {
  test('expired flags open the issue, or update the open one; none close it, or do nothing', () => {
    expect(plan([ROLLOUT_A], undefined)).toBe('open')
    expect(plan([ROLLOUT_A], 7)).toBe('update')
    expect(plan([], 7)).toBe('close')
    expect(plan([], undefined)).toBe('none')
  })

  test('owners once each, in registry order', () => {
    expect(ownersOf([ROLLOUT_A, ROLLOUT_B, ROLLOUT_C])).toEqual(['ana-dev', 'bob-dev'])
  })

  test('the body lists each flag with its expiry and owner, and escapes pipes in descriptions', () => {
    const body = issueBody([ROLLOUT_A, ROLLOUT_B], '2026-12-14')
    expect(body).toContain('on 2026-12-14')
    expect(body).toContain('| `cloud.rollout_a` | 2026-12-01 | @ana-dev | Gates cloud.rollout_a \\| for tests. |')
    expect(body).toContain('| `cloud.rollout_b` | 2026-12-10 | @bob-dev |')
    expect(body).not.toContain('specs.rollout_c')
  })
})

describe('main against a fake GitHub', () => {
  test('a Monday with expired flags opens one issue, labelled and assigned to the owners; kill switches never expire', async () => {
    const gh = fakeGitHub()
    expect(await main({ token: 't', repo: 'o/r', today: '2026-12-14', flags: FIXTURE }, gh.api, quiet)).toBe('open')
    expect(gh.issues).toHaveLength(1)
    const [issue] = gh.issues
    expect(issue!.title).toBe(ISSUE_TITLE)
    expect(issue!.labels).toEqual([ISSUE_LABEL])
    expect(issue!.assignees).toEqual(['ana-dev', 'bob-dev'])
    expect(issue!.body).toContain('cloud.rollout_a')
    expect(issue!.body).not.toContain('cloud.kill')
    expect(gh.labels.has(ISSUE_LABEL)).toBe(true)
    // Created first, assigned second: an owner GitHub cannot assign does not stop the issue.
    expect(gh.writes).toEqual(['POST /labels', 'POST /issues', 'POST /issues/100/assignees'])
  })

  test('later Mondays update the open issue instead of opening a second, then close it when nothing is expired', async () => {
    const gh = fakeGitHub()
    await main({ token: 't', repo: 'o/r', today: '2026-12-14', flags: FIXTURE }, gh.api, quiet)
    expect(await main({ token: 't', repo: 'o/r', today: '2027-01-18', flags: FIXTURE }, gh.api, quiet)).toBe('update')
    expect(gh.issues).toHaveLength(1)
    expect(gh.issues[0]!.body).toContain('specs.rollout_c')
    expect(gh.issues[0]!.body).toContain('on 2027-01-18')

    // The owners removed their flags: the next run closes the issue with a comment.
    expect(await main({ token: 't', repo: 'o/r', today: '2027-01-25', flags: [KILL] }, gh.api, quiet)).toBe('close')
    expect(gh.issues[0]!.state).toBe('closed')
    expect(gh.issues[0]!.comments).toEqual(['No feature flag is past its expiry on 2027-01-25. Closing.'])
    expect(await main({ token: 't', repo: 'o/r', today: '2027-02-01', flags: [KILL] }, gh.api, quiet)).toBe('none')
    expect(gh.issues).toHaveLength(1)
  })

  test('a pull request or another issue with the same label is not taken for the expiry issue', async () => {
    const other = { number: 5, title: ISSUE_TITLE, state: 'open' as const, labels: [ISSUE_LABEL], assignees: [], comments: [], body: '', pull_request: {} }
    const gh = fakeGitHub([other, { ...other, number: 6, title: 'Something else', pull_request: undefined }])
    expect(await main({ token: 't', repo: 'o/r', today: '2026-12-14', flags: FIXTURE }, gh.api, quiet)).toBe('open')
    expect(gh.issues.map((i) => i.number)).toEqual([5, 6, 102])
  })

  test('a dry run prints the plan and writes nothing', async () => {
    const gh = fakeGitHub()
    const lines: string[] = []
    expect(await main({ token: 't', repo: 'o/r', today: '2026-12-14', flags: FIXTURE, dryRun: true }, gh.api, (l) => lines.push(l))).toBe('open')
    expect(gh.writes).toEqual([])
    expect(lines).toEqual(['2 flag(s) past their expiry on 2026-12-14: cloud.rollout_a, cloud.rollout_b; open issue: none; action: open (dry run)'])
  })

  test('a bad date is refused before GitHub is asked', async () => {
    const gh = fakeGitHub()
    await expect(main({ token: 't', repo: 'o/r', today: '2026-13-01', flags: FIXTURE }, gh.api, quiet)).rejects.toThrow('not a date')
    expect(gh.writes).toEqual([])
  })

  test('the real registry: nothing expired today; the beta gate is listed the day after 2027-05-29', async () => {
    const gh = fakeGitHub()
    expect(await main({ token: 't', repo: 'o/r', today: '2026-11-30', dryRun: true }, gh.api, quiet)).toBe('none')
    const lines: string[] = []
    expect(await main({ token: 't', repo: 'o/r', today: '2027-05-30', dryRun: true }, gh.api, (l) => lines.push(l))).toBe('open')
    expect(lines[0]).toContain(': cloud.beta_allowlist;')
    expect(FLAGS.find((f) => f.key === 'cloud.beta_allowlist')?.owner).toBe('nexgileweb')
  })
})

describe('the workflow', () => {
  type Step = { name?: string; uses?: string; run?: string; env?: Record<string, string> }
  const workflow = yaml.load(readFileSync(resolve(REPO_ROOT, '.github/workflows/flag-expiry.yml'), 'utf-8')) as {
    on: { schedule: { cron: string }[]; workflow_dispatch: { inputs: Record<string, unknown> } }
    permissions: Record<string, string>
    jobs: Record<string, { steps: Step[] }>
  }

  test('runs on Mondays and by hand, with only contents: read and issues: write', () => {
    expect(workflow.on.schedule).toHaveLength(1)
    expect(workflow.on.schedule[0]!.cron.split(' ')[4]).toBe('1')
    expect(Object.keys(workflow.on.workflow_dispatch.inputs).sort()).toEqual(['dry_run', 'today'])
    expect(Object.keys(workflow.on).sort()).toEqual(['schedule', 'workflow_dispatch'])
    expect(workflow.permissions).toEqual({ contents: 'read', issues: 'write' })
  })

  test('runs this script, and only its step gets the token', () => {
    const steps = Object.values(workflow.jobs).flatMap((j) => j.steps)
    const withToken = steps.filter((s) => JSON.stringify(s).includes('GITHUB_TOKEN'))
    expect(withToken).toHaveLength(1)
    expect(withToken[0]!.run).toBe('bun apps/platform-api/scripts/flag-expiry.ts')
    expect(steps.at(-1)).toBe(withToken[0]!)
    const install = steps.find((s) => s.run?.startsWith('bun install'))
    expect(install?.run).toContain('--ignore-scripts')
  })
})
