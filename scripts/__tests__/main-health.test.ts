/**
 * FND-02 step 10: the main-health workflow opens, comments on and closes one
 * "main is failing" issue (scripts/ci/main-health.ts, docs/ci.md).
 */
import { describe, expect, it } from 'bun:test'
import * as yaml from 'js-yaml'
import { readFileSync } from 'fs'
import { join, resolve } from 'path'
import { ISSUE_LABEL, ISSUE_TITLE, WATCHED_WORKFLOWS, decide, main, watchedEvents, type Api, type Environment } from '../ci/main-health'

const ROOT = resolve(import.meta.dir, '..', '..')

describe('decide', () => {
  it('a failure with no open issue opens one', () => {
    expect(decide({ conclusion: 'failure', openIssue: undefined })).toBe('open')
  })
  it('a failure with an open issue comments on it', () => {
    expect(decide({ conclusion: 'failure', openIssue: 12 })).toBe('comment')
  })
  it('a success with an open issue closes it', () => {
    expect(decide({ conclusion: 'success', openIssue: 12 })).toBe('close')
  })
  it('a success with no open issue does nothing', () => {
    expect(decide({ conclusion: 'success', openIssue: undefined })).toBe('none')
  })
  it('timed-out and startup failures count as failures', () => {
    expect(decide({ conclusion: 'timed_out', openIssue: undefined })).toBe('open')
    expect(decide({ conclusion: 'startup_failure', openIssue: 3 })).toBe('comment')
  })
  it('cancelled, skipped, neutral and missing conclusions do nothing', () => {
    for (const conclusion of ['cancelled', 'skipped', 'neutral', 'action_required', '', null, undefined]) {
      expect(decide({ conclusion, openIssue: 12 })).toBe('none')
      expect(decide({ conclusion, openIssue: undefined })).toBe('none')
    }
  })
  it('a success does not close the issue while another watched workflow fails on main', () => {
    expect(decide({ conclusion: 'success', openIssue: 12, otherWorkflowFailing: true })).toBe('none')
  })
})

interface FakeIssue { number: number; title: string; state: 'open' | 'closed'; labels: string[]; comments: string[]; body: string }

/**
 * An in-memory GitHub with just the endpoints main-health uses. `otherRuns` gives the latest run's conclusion per
 * workflow file, for the event that counts for it; `test.yml@schedule` is Tests' nightly run.
 */
function fakeGitHub(options: { otherRuns?: Record<string, string>; jobs?: { name: string; conclusion: string | null }[] } = {}) {
  const issues: FakeIssue[] = []
  const labels = new Set<string>()
  const writes: string[] = []
  const api: Api = {
    async get<T>(path: string): Promise<T> {
      const url = new URL(`https://api.test${path}`)
      if (/\/issues$/.test(url.pathname)) {
        const label = url.searchParams.get('labels')
        return issues.filter(i => i.state === 'open' && (!label || i.labels.includes(label))).map(i => ({ number: i.number, title: i.title })) as T
      }
      const labelMatch = url.pathname.match(/\/labels\/(.+)$/)
      if (labelMatch) {
        if (labels.has(decodeURIComponent(labelMatch[1]!))) return { name: labelMatch[1] } as T
        throw new Error('HTTP 404')
      }
      if (/\/actions\/runs\/\d+\/jobs$/.test(url.pathname)) {
        const page = Number(url.searchParams.get('page'))
        return { jobs: (options.jobs ?? []).slice((page - 1) * 100, page * 100) } as T
      }
      const runs = url.pathname.match(/\/actions\/workflows\/([\w.-]+)\/runs$/)
      if (runs) {
        expect(url.searchParams.get('branch')).toBe('main')
        // Each workflow's runs of the events that count for it (pushes; the weekly Linux packages schedule; Tests' nightly run)
        const event = url.searchParams.get('event')
        const counted = runs[1] === 'linux-packages.yml' ? ['schedule'] : runs[1] === 'test.yml' ? ['push', 'schedule'] : ['push']
        expect(counted).toContain(event!)
        const conclusion = options.otherRuns?.[runs[1] === 'test.yml' && event === 'schedule' ? 'test.yml@schedule' : runs[1]!]
        return { workflow_runs: conclusion ? [{ conclusion }] : [] } as T
      }
      throw new Error(`unexpected GET ${path}`)
    },
    async send<T>(method: 'POST' | 'PATCH', path: string, body: unknown): Promise<T> {
      writes.push(`${method} ${path}`)
      const data = body as Record<string, unknown>
      if (method === 'POST' && path.endsWith('/labels')) {
        labels.add(data.name as string)
        return {} as T
      }
      if (method === 'POST' && path.endsWith('/issues')) {
        for (const label of data.labels as string[]) if (!labels.has(label)) throw new Error(`label ${label} does not exist`)
        const issue: FakeIssue = { number: 100 + issues.length, title: data.title as string, state: 'open', labels: data.labels as string[], comments: [], body: data.body as string }
        issues.push(issue)
        return { number: issue.number, title: issue.title } as T
      }
      const comment = path.match(/\/issues\/(\d+)\/comments$/)
      if (method === 'POST' && comment) {
        issues.find(i => i.number === Number(comment[1]))!.comments.push(data.body as string)
        return {} as T
      }
      const patch = path.match(/\/issues\/(\d+)$/)
      if (method === 'PATCH' && patch) {
        const issue = issues.find(i => i.number === Number(patch[1]))!
        issue.state = data.state as 'closed'
        expect(data.state_reason).toBe('completed')
        return {} as T
      }
      throw new Error(`unexpected ${method} ${path}`)
    },
  }
  return { api, issues, labels, writes }
}

const env = (overrides: Partial<Environment> = {}): Environment => ({
  token: 'test-token',
  repo: 'owner/repo',
  eventName: 'workflow_dispatch',
  event: {},
  selfUrl: 'https://github.com/owner/repo/actions/runs/1',
  sha: 'abc123',
  ...overrides,
})

const runEvent = (name: string, conclusion: string, extra: Record<string, unknown> = {}) => ({
  eventName: 'workflow_run',
  event: { workflow_run: { id: 77, name, conclusion, html_url: `https://github.com/owner/repo/actions/runs/77`, head_sha: 'def456', head_branch: 'main', event: 'push', ...extra } },
})

describe('main (against a fake GitHub)', () => {
  it('simulate failure opens one issue, a second failure comments on it, simulate success closes it', async () => {
    const github = fakeGitHub()
    expect(await main(env({ simulate: 'failure' }), github.api)).toBe('open')
    expect(github.issues).toHaveLength(1)
    expect(github.issues[0]!.title).toBe(ISSUE_TITLE)
    expect(github.issues[0]!.labels).toEqual([ISSUE_LABEL])
    expect(github.issues[0]!.body).toContain('https://github.com/owner/repo/actions/runs/1')
    expect(github.issues[0]!.body).toContain('abc123')

    expect(await main(env({ simulate: 'failure' }), github.api)).toBe('comment')
    expect(github.issues.filter(i => i.state === 'open' && i.title === ISSUE_TITLE)).toHaveLength(1)
    expect(github.issues[0]!.comments).toHaveLength(1)

    expect(await main(env({ simulate: 'success' }), github.api)).toBe('close')
    expect(github.issues[0]!.state).toBe('closed')
    expect(github.issues[0]!.comments.at(-1)).toContain('passes again')
    // The label is created once
    expect(github.writes.filter(w => w.endsWith('/labels'))).toHaveLength(1)
  })

  it('a failing job is listed also when it is not among the first hundred, which are one page', async () => {
    const passed = Array.from({ length: 104 }, (_, i) => ({ name: `job ${i + 1}`, conclusion: 'success' }))
    const github = fakeGitHub({ jobs: [...passed, { name: 'the last job', conclusion: 'failure' }] })
    expect(await main(env(runEvent('Cloud CI', 'failure')), github.api)).toBe('open')
    expect(github.issues[0]!.body).toContain('- the last job (failure)')
  })

  it('a real failed run lists its failing jobs and the commit', async () => {
    const github = fakeGitHub({ jobs: [{ name: 'validate', conclusion: 'success' }, { name: 'lint', conclusion: 'failure' }, { name: 'skip', conclusion: 'skipped' }, { name: 'Unit tests (windows-latest)', conclusion: 'cancelled' }] })
    expect(await main(env(runEvent('Validate', 'failure')), github.api)).toBe('open')
    const body = github.issues[0]!.body
    expect(body).toContain('**Validate**')
    expect(body).toContain('- lint (failure)')
    expect(body).toContain('- Unit tests (windows-latest) (cancelled)')
    expect(body).not.toContain('- validate (success)')
    expect(body).not.toContain('skip (skipped)')
    expect(body).toContain('def456')
  })

  it('a passing Tests run keeps the issue open while Validate still fails on main', async () => {
    const github = fakeGitHub({ otherRuns: { 'validate.yml': 'failure' } })
    await main(env(runEvent('Validate', 'failure')), github.api)
    expect(await main(env(runEvent('Tests', 'success')), github.api)).toBe('none')
    expect(github.issues[0]!.state).toBe('open')
    const recovered = fakeGitHub({ otherRuns: { 'validate.yml': 'success' } })
    await main(env(runEvent('Validate', 'failure')), recovered.api)
    expect(await main(env(runEvent('Tests', 'success')), recovered.api)).toBe('close')
  })

  it('ignores runs that are not pushes to main (a fork pull request on a branch named main included)', async () => {
    const github = fakeGitHub()
    expect(await main(env(runEvent('Tests', 'failure', { event: 'pull_request' })), github.api)).toBe('none')
    expect(await main(env(runEvent('Tests', 'failure', { head_branch: 'feature' })), github.api)).toBe('none')
    expect(github.writes).toEqual([])
  })

  it('a failed scheduled Linux packages run opens the issue; a scheduled Validate run or a dispatched one does not count', async () => {
    const github = fakeGitHub()
    expect(await main(env(runEvent('Validate', 'failure', { event: 'schedule' })), github.api)).toBe('none')
    expect(await main(env(runEvent('Linux packages', 'failure', { event: 'workflow_dispatch' })), github.api)).toBe('none')
    expect(await main(env(runEvent('Tests', 'failure', { event: 'workflow_dispatch' })), github.api)).toBe('none')
    expect(github.writes).toEqual([])
    expect(await main(env(runEvent('Linux packages', 'failure', { event: 'schedule' })), github.api)).toBe('open')
    expect(github.issues[0]!.body).toContain('Linux packages')
  })

  it('a failed nightly Tests run opens the issue, and a green push run does not close it until a nightly run passes (DSK-12 step 8)', async () => {
    expect(watchedEvents('Tests')).toEqual(['push', 'schedule'])
    expect(watchedEvents('Validate')).toEqual(['push'])
    expect(watchedEvents('Linux packages')).toEqual(['schedule'])
    expect(watchedEvents('toString')).toEqual([])
    const github = fakeGitHub({ otherRuns: { 'test.yml@schedule': 'failure', 'test.yml': 'success' } })
    expect(await main(env(runEvent('Tests', 'failure', { event: 'schedule' })), github.api)).toBe('open')
    expect(github.issues[0]!.body).toContain('**Tests**')
    // The push run passing is not the nightly run passing
    expect(await main(env(runEvent('Tests', 'success')), github.api)).toBe('none')
    expect(github.issues[0]!.state).toBe('open')
    // The next nightly run passes, and so did the last push run
    expect(await main(env(runEvent('Tests', 'success', { event: 'schedule' })), github.api)).toBe('close')
    expect(github.issues[0]!.state).toBe('closed')
  })

  it('a green nightly Tests run does not close the issue while the last push run of Tests failed', async () => {
    const github = fakeGitHub({ otherRuns: { 'test.yml': 'failure' } })
    await main(env(runEvent('Tests', 'failure')), github.api)
    expect(await main(env(runEvent('Tests', 'success', { event: 'schedule' })), github.api)).toBe('none')
    expect(github.issues[0]!.state).toBe('open')
  })

  it('a passing Tests run keeps the issue open while the last scheduled Linux packages run failed', async () => {
    const github = fakeGitHub({ otherRuns: { 'linux-packages.yml': 'failure' } })
    await main(env(runEvent('Linux packages', 'failure', { event: 'schedule' })), github.api)
    expect(await main(env(runEvent('Tests', 'success')), github.api)).toBe('none')
    expect(github.issues[0]!.state).toBe('open')
  })

  it('a cancelled run changes nothing', async () => {
    const github = fakeGitHub()
    expect(await main(env(runEvent('Tests', 'cancelled')), github.api)).toBe('none')
    expect(github.writes).toEqual([])
  })

  it('a dry run decides but writes nothing', async () => {
    const github = fakeGitHub()
    expect(await main(env({ simulate: 'failure', dryRun: true }), github.api)).toBe('open')
    expect(github.writes).toEqual([])
  })

  it('finds the open issue by its exact title, not a similar one', async () => {
    const github = fakeGitHub()
    github.labels.add(ISSUE_LABEL)
    github.issues.push({ number: 5, title: 'main is failing (old)', state: 'open', labels: [ISSUE_LABEL], comments: [], body: '' })
    expect(await main(env({ simulate: 'failure' }), github.api)).toBe('open')
    expect(github.issues.filter(i => i.title === ISSUE_TITLE)).toHaveLength(1)
  })

  it('rejects an unknown simulate value and a dispatch without a run', async () => {
    await expect(main(env({ simulate: 'maybe' }), fakeGitHub().api)).rejects.toThrow(/failure or success/)
    await expect(main(env(), fakeGitHub().api)).rejects.toThrow(/No workflow_run/)
  })
})

describe('main-health.yml', () => {
  const workflow = yaml.load(readFileSync(join(ROOT, '.github', 'workflows', 'main-health.yml'), 'utf-8')) as Record<string, any>

  it('runs after Validate, Tests, Cloud CI and Linux packages on main, and by hand with simulate', () => {
    expect(workflow.on.workflow_run.workflows.sort()).toEqual(Object.keys(WATCHED_WORKFLOWS).sort())
    expect(workflow.on.workflow_run.branches).toEqual(['main'])
    expect(workflow.on.workflow_dispatch.inputs.simulate.options).toEqual(['failure', 'success'])
  })

  it('watches the files of the workflows it names', () => {
    for (const [name, { file }] of Object.entries(WATCHED_WORKFLOWS)) {
      const watched = yaml.load(readFileSync(join(ROOT, '.github', 'workflows', file), 'utf-8')) as { name: string; on: Record<string, unknown> }
      expect(watched.name).toBe(name)
      for (const event of watchedEvents(name)) expect({ name, on: Object.keys(watched.on) }).toEqual({ name, on: expect.arrayContaining([event]) })
    }
    // The job's own filter lets exactly those events through: every push, and the schedules of Linux packages and Tests
    const filter = String(workflow.jobs.report.if)
    expect(filter).toContain("github.event.workflow_run.event == 'push'")
    const scheduled = Object.keys(WATCHED_WORKFLOWS).filter(name => watchedEvents(name).includes('schedule'))
    expect(scheduled).toEqual(['Tests', 'Linux packages'])
    expect(filter).toContain("github.event.workflow_run.event == 'schedule' && (github.event.workflow_run.name == 'Linux packages' || github.event.workflow_run.name == 'Tests')")
  })

  it('has only issues: write and actions: read, one run at a time and a 5-minute timeout', () => {
    expect(workflow.permissions).toEqual({ issues: 'write', actions: 'read' })
    expect(workflow.concurrency).toEqual({ group: 'main-health', 'cancel-in-progress': false })
    for (const job of Object.values(workflow.jobs) as Record<string, any>[]) {
      expect(job['timeout-minutes']).toBe(5)
      expect(job.permissions).toBeUndefined()
      // No dependency install and no checkout of the triggering run
      for (const step of job.steps as Record<string, any>[]) {
        expect(String(step.run ?? '')).not.toContain('bun install')
        if (String(step.uses ?? '').startsWith('actions/checkout')) {
          expect(step.with.ref).toBe('${{ github.workflow_sha }}')
          expect(step.with['persist-credentials']).toBe(false)
        }
      }
    }
  })
})
