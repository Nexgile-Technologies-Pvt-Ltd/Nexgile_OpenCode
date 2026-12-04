/**
 * OPS-09 step 5: the monthly runbook review (scripts/runbooks/review-due.ts). A runbook whose `last_reviewed` is more
 * than 90 days old is due; one issue lists the runbooks due, a later run rewrites it, and a run with none due closes it.
 * GitHub is a fake that records each call; the runbooks are a fixture folder.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { ISSUE_LABEL, ISSUE_TITLE, issueBody, main, plan, type Api } from '../review-due.ts'
import { daysBetween, dueForReview, isDay, parseRunbook, type Runbook } from '../runbooks.ts'

const runbook = (file: string, lastReviewed: string, owner = 'OPS-04'): Runbook => ({ file, owner, lastReviewed, alerts: [] })

describe('days', () => {
  test('a day is a real calendar day written YYYY-MM-DD', () => {
    expect(['2026-12-03', '2028-02-29'].map(isDay)).toEqual([true, true])
    expect(['2026-02-30', '2027-02-29', '2026-1-3', '3 Dec 2026', ''].map(isDay)).toEqual([false, false, false, false, false])
  })

  test('days between two days, across a month and a year', () => {
    expect(daysBetween('2026-12-03', '2027-03-03')).toBe(90)
    expect(daysBetween('2026-12-03', '2027-03-04')).toBe(91)
    expect(daysBetween('2027-03-04', '2026-12-03')).toBe(-91)
  })
})

describe('due for review', () => {
  test('90 days after the last review is not due; 91 days is', () => {
    const runbooks = [runbook('ninety.md', '2026-12-03'), runbook('ninety-one.md', '2026-12-02')]
    expect(dueForReview(runbooks, '2027-03-03').map((r) => r.file)).toEqual(['ninety-one.md'])
  })

  test('the oldest review first, then by name; a review today is not due', () => {
    const runbooks = [runbook('b.md', '2026-01-01'), runbook('a.md', '2026-01-01'), runbook('old.md', '2025-06-01'), runbook('new.md', '2027-03-03')]
    expect(dueForReview(runbooks, '2027-03-03').map((r) => r.file)).toEqual(['old.md', 'a.md', 'b.md'])
  })
})

describe('front matter', () => {
  const ok = '---\nowner: OPS-04\nlast_reviewed: 2026-12-03\nalerts: [ApiLatencyP95]\n---\n# Title\n'

  test('owner, last review and alerts', () => {
    expect(parseRunbook('x.md', ok)).toEqual({ runbook: { file: 'x.md', owner: 'OPS-04', lastReviewed: '2026-12-03', alerts: ['ApiLatencyP95'] }, problems: [] })
    expect(parseRunbook('x.md', ok.replace('[ApiLatencyP95]', '[]')).runbook?.alerts).toEqual([])
  })

  test('each mistake is named', () => {
    const problems = (text: string) => parseRunbook('x.md', text).problems
    expect(problems('# Title\n')).toEqual(['x.md: no front matter (owner, last_reviewed, alerts)'])
    expect(problems(ok.replace('OPS-04', 'Aryan'))).toEqual(['x.md: owner "Aryan" is not an issue id such as OPS-04'])
    expect(problems(ok.replace('2026-12-03', '2026-13-03'))).toEqual(['x.md: last_reviewed "2026-13-03" is not a day (YYYY-MM-DD)'])
    expect(problems(ok.replace('alerts: [ApiLatencyP95]\n', ''))).toEqual(['x.md: alerts is not a list of alert names ([] for a runbook people start)'])
    expect(problems(ok.replace('[ApiLatencyP95]', '[A, A]'))).toEqual(['x.md: alerts lists a name twice'])
    expect(problems(ok.replace('owner:', 'reviewer: me\nowner:'))).toEqual(['x.md: unknown front matter key "reviewer"'])
    expect(problems(ok.replace('alerts: [ApiLatencyP95]', 'alerts: [ApiLatencyP95'))[0]).toStartWith('x.md: front matter is not YAML')
  })
})

describe('the issue', () => {
  test('open when one is due and none is open, update while open, close when none is due, else nothing', () => {
    const due = [runbook('a.md', '2026-01-01')]
    expect([plan(due, undefined), plan(due, 7), plan([], 7), plan([], undefined)]).toEqual(['open', 'update', 'close', 'none'])
  })

  test('the body lists each runbook with its owner and last review, linked on main', () => {
    const body = issueBody([runbook('keys.md', '2026-09-01', 'PLT-09')], '2026-12-03', 'acme/repo')
    expect(body).toContain('more than 90 days before 2026-12-03')
    expect(body).toContain('| [keys.md](https://github.com/acme/repo/blob/main/docs/runbooks/keys.md) | PLT-09 | 2026-09-01 |')
    expect(body).toContain('docs/runbooks/README.md')
  })
})

describe('a run against GitHub', () => {
  const root = mkdtempSync(join(tmpdir(), 'runbook-review-'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'docs', 'runbooks'), { recursive: true })
  const write = (file: string, text: string) => writeFileSync(join(root, 'docs', 'runbooks', file), text)
  write('README.md', '# Runbooks\n')
  write('fresh.md', '---\nowner: OPS-04\nlast_reviewed: 2026-12-03\nalerts: []\n---\n# Fresh\n')
  write('stale.md', '---\nowner: PLT-09\nlast_reviewed: 2026-09-01\nalerts: []\n---\n# Stale\n')
  write('undated.md', '# Undated\n')

  /** A fake GitHub: `open` is the number of the open review issue (or none); each call is recorded. */
  function fakeApi(open?: number) {
    const calls: string[] = []
    const api: Api = {
      async get<T>(path: string) {
        calls.push(`GET ${path}`)
        if (path.includes('/labels/')) throw new Error('HTTP 404')
        return (open ? [{ number: 3, title: 'Something else' }, { number: open, title: ISSUE_TITLE }] : []) as T
      },
      async send<T>(method: string, path: string, body: unknown) {
        calls.push(`${method} ${path} ${JSON.stringify(body).slice(0, 80)}`)
        return { number: 42, title: ISSUE_TITLE } as T
      },
    }
    return { api, calls }
  }
  const env = (today: string, dryRun = false) => ({ token: 't', repo: 'acme/repo', today, dryRun, root })

  test('91 days after a review: the label is made and one issue opens, listing that runbook only', async () => {
    const { api, calls } = fakeApi()
    const log: string[] = []
    expect(await main(env('2026-12-01'), api, (l) => log.push(l))).toBe('open')
    expect(calls[0]).toBe(`GET /repos/acme/repo/issues?state=open&labels=${encodeURIComponent(ISSUE_LABEL)}&per_page=100`)
    expect(calls.filter((c) => c.startsWith('POST'))).toEqual([
      `POST /repos/acme/repo/labels ${JSON.stringify({ name: ISSUE_LABEL, color: 'FBCA04', description: 'Opened and closed by the Runbook review workflow (OPS-09)' }).slice(0, 80)}`,
      `POST /repos/acme/repo/issues ${JSON.stringify({ title: ISSUE_TITLE, body: issueBody([runbook('stale.md', '2026-09-01', 'PLT-09')], '2026-12-01', 'acme/repo'), labels: [ISSUE_LABEL] }).slice(0, 80)}`,
    ])
    expect(log).toContain('skipped: undated.md: no front matter (owner, last_reviewed, alerts)')
    expect(log).toContain('1 of 2 runbook(s) due for review on 2026-12-01: stale.md; open issue: none; action: open')
  })

  test('90 days after: nothing is due and nothing is sent', async () => {
    const { api, calls } = fakeApi()
    expect(await main(env('2026-11-30'), api, () => {})).toBe('none')
    expect(calls).toHaveLength(1)
  })

  test('while the issue is open a later run rewrites it; with none due it is closed with a comment', async () => {
    const later = fakeApi(9)
    expect(await main(env('2027-03-05'), later.api, () => {})).toBe('update')
    expect(later.calls[1]).toStartWith('PATCH /repos/acme/repo/issues/9 {"body":"These runbooks were last reviewed')
    expect(later.calls[1]).not.toContain('"title"')

    const none = fakeApi(9)
    expect(await main(env('2026-11-30'), none.api, () => {})).toBe('close')
    expect(none.calls.slice(1)).toEqual([
      `POST /repos/acme/repo/issues/9/comments ${JSON.stringify({ body: 'No runbook is due for review on 2026-11-30. Closing.' }).slice(0, 80)}`,
      `PATCH /repos/acme/repo/issues/9 ${JSON.stringify({ state: 'closed', state_reason: 'completed' })}`,
    ])
  })

  test('a dry run only reads', async () => {
    const { api, calls } = fakeApi()
    expect(await main(env('2027-06-01', true), api, () => {})).toBe('open')
    expect(calls.every((c) => c.startsWith('GET'))).toBe(true)
  })
})

describe('the workflow', () => {
  type Step = { name?: string; uses?: string; run?: string; env?: Record<string, string> }
  const workflow = Bun.YAML.parse(readFileSync(resolve(import.meta.dir, '..', '..', '..', '.github', 'workflows', 'runbook-review.yml'), 'utf8')) as {
    on: { schedule: { cron: string }[]; workflow_dispatch: { inputs: Record<string, unknown> } }
    permissions: Record<string, string>
    jobs: Record<string, { steps: Step[]; 'timeout-minutes'?: number }>
  }

  test('runs on the first of each month and by hand, with only contents: read and issues: write', () => {
    expect(workflow.on.schedule).toHaveLength(1)
    expect(workflow.on.schedule[0]!.cron.split(' ').slice(2)).toEqual(['1', '*', '*'])
    expect(Object.keys(workflow.on).sort()).toEqual(['schedule', 'workflow_dispatch'])
    expect(Object.keys(workflow.on.workflow_dispatch.inputs).sort()).toEqual(['dry_run', 'today'])
    expect(workflow.permissions).toEqual({ contents: 'read', issues: 'write' })
    for (const job of Object.values(workflow.jobs)) expect(job['timeout-minutes']).toBeGreaterThan(0)
  })

  test('runs this script as the last step, and only that step gets the token', () => {
    const steps = Object.values(workflow.jobs).flatMap((j) => j.steps)
    const withToken = steps.filter((s) => JSON.stringify(s).includes('GITHUB_TOKEN'))
    expect(withToken).toHaveLength(1)
    expect(withToken[0]!.run).toBe('bun scripts/runbooks/review-due.ts')
    expect(Object.keys(withToken[0]!.env ?? {}).sort()).toEqual(['GITHUB_TOKEN', 'RUNBOOK_REVIEW_DRY_RUN', 'RUNBOOK_REVIEW_TODAY'])
    expect(steps.at(-1)).toBe(withToken[0]!)
    // Actions are pinned to a commit
    for (const s of steps.filter((x) => x.uses)) expect(s.uses).toMatch(/@[0-9a-f]{40}$/)
  })
})
