/**
 * scripts/security/scan-report.ts (OPS-05 step 2): the nightly run keeps one "Security scan findings" issue,
 * opened on the first finding, updated with a comment when something new appears, rewritten quietly when
 * entries go away, and closed after a clean run. A fake GitHub API records every call.
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { Finding } from '../findings'
import { type Api, collectFindings, decide, freshComment, ISSUE_LABEL, ISSUE_TITLE, issueBody, keysInBody, main, withFailedJobs } from '../scan-report'

const dir = mkdtempSync(join(tmpdir(), 'scan-report-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const RUN = { url: 'https://github.com/o/r/actions/runs/1', sha: 'abc123' }
const A: Finding = { job: 'sast', rule: 'gcm-no-tag-length', file: 'packages/shared/src/x.ts' }
const B: Finding = { job: 'dependencies', rule: 'GHSA-2222-3333-4444', file: 'bun.lock (prodlib@1.0.0)' }
const C: Finding = { job: 'secrets', rule: 'github-pat', file: 'apps/x/config.ts' }
const ALL_PASSED = { sast: { result: 'success' }, 'custom-rules': { result: 'success' }, dependencies: { result: 'success' }, secrets: { result: 'success' }, workflows: { result: 'success' }, iac: { result: 'success' } }

describe('decide', () => {
  const open = (findings: Finding[]) => ({ keys: keysInBody(issueBody(findings, RUN)) })

  it('opens the issue on the first findings, and does nothing when clean and no issue is open', () => {
    expect(decide([A], undefined)).toEqual({ action: 'open', fresh: [A] })
    expect(decide([], undefined).action).toBe('none')
  })

  it('updates with a comment when something is new, quietly when entries only went away, not at all when unchanged', () => {
    expect(decide([A, B], open([A]))).toEqual({ action: 'update', fresh: [B] })
    expect(decide([A], open([A, B]))).toEqual({ action: 'edit', fresh: [] })
    expect(decide([A, B], open([B, A]))).toEqual({ action: 'none', fresh: [] })
  })

  it('closes the issue after a clean run', () => {
    expect(decide([], open([A])).action).toBe('close')
  })

  it('an issue whose body lost its key list counts everything as new', () => {
    expect(decide([A], { keys: keysInBody('edited by hand') })).toEqual({ action: 'update', fresh: [A] })
  })
})

describe('inputs', () => {
  it('reads every findings file of the downloaded artifacts', () => {
    mkdirSync(join(dir, 'findings/findings-sast'), { recursive: true })
    mkdirSync(join(dir, 'findings/findings-secrets'), { recursive: true })
    writeFileSync(join(dir, 'findings/findings-sast/sast.json'), JSON.stringify([A]))
    writeFileSync(join(dir, 'findings/findings-secrets/secrets-tree.json'), JSON.stringify([C]))
    writeFileSync(join(dir, 'findings/findings-secrets/secrets-recent.json'), JSON.stringify([C]))
    expect(collectFindings(join(dir, 'findings'))).toEqual([A, C])
    expect(collectFindings(join(dir, 'nothing'))).toEqual([])
  })

  it('a job that failed without findings is listed, so a tool outage is never silent', () => {
    const results = { ...ALL_PASSED, iac: { result: 'failure' }, dependencies: { result: 'failure' }, report: { result: 'failure' } }
    expect(withFailedJobs([B], results)).toEqual([B, { job: 'iac', rule: 'job failure', file: '(see the run)' }])
    expect(withFailedJobs([], { ...ALL_PASSED, sast: { result: 'cancelled' } })).toEqual([{ job: 'sast', rule: 'job cancelled', file: '(see the run)' }])
    expect(withFailedJobs([], ALL_PASSED)).toEqual([])
  })
})

describe('issue text', () => {
  it('lists job, rule and file, the counts per job, and the keys for the next run', () => {
    const body = issueBody([A, B], RUN)
    expect(body).toContain('| sast | `gcm-no-tag-length` | `packages/shared/src/x.ts` |')
    expect(body).toContain('- **dependencies**: 1')
    expect(body).toContain('docs/security/vulnerability-management.md')
    expect(keysInBody(body)).toEqual(['sast|gcm-no-tag-length|packages/shared/src/x.ts', 'dependencies|GHSA-2222-3333-4444|bun.lock (prodlib@1.0.0)'])
    expect(freshComment([B], RUN)).toContain('New since the last report')
  })
})

/** A fake API: one issue store, every call recorded. */
function fakeApi(existing?: { number: number; body: string }) {
  const calls: Array<{ method: string; path: string; body?: Record<string, unknown> }> = []
  let labelExists = false
  const api: Api = {
    async get<T>(path: string): Promise<T> {
      calls.push({ method: 'GET', path })
      if (path.includes('/labels/')) {
        if (!labelExists) throw new Error('HTTP 404')
        return {} as T
      }
      return (existing ? [{ number: existing.number, title: ISSUE_TITLE, body: existing.body }, { number: 99, title: ISSUE_TITLE, pull_request: {} }] : []) as T
    },
    async send<T>(method: 'POST' | 'PATCH', path: string, body: unknown): Promise<T> {
      calls.push({ method, path, body: body as Record<string, unknown> })
      if (path.endsWith('/labels')) labelExists = true
      return { number: 7 } as T
    },
  }
  return { api, calls }
}

function findingsDir(name: string, findings: Finding[]): string {
  const path = join(dir, name)
  mkdirSync(path, { recursive: true })
  writeFileSync(join(path, 'all.json'), JSON.stringify(findings))
  return path
}

describe('main', () => {
  const base = { repo: 'o/r', jobResults: ALL_PASSED, run: RUN, print: () => {} }

  it('opens the issue with the label (creating the label first)', async () => {
    const { api, calls } = fakeApi()
    expect(await main({ ...base, findingsDir: findingsDir('open', [A]) }, api)).toBe('open')
    const created = calls.find(c => c.method === 'POST' && c.path === '/repos/o/r/issues')!
    expect(created.body).toMatchObject({ title: ISSUE_TITLE, labels: [ISSUE_LABEL] })
    expect(calls.some(c => c.method === 'POST' && c.path === '/repos/o/r/labels')).toBe(true)
    expect(calls[0]!.path).toContain(`labels=${encodeURIComponent(ISSUE_LABEL)}`)
  })

  it('updates the open issue and comments with only the new entries', async () => {
    const { api, calls } = fakeApi({ number: 5, body: issueBody([A], RUN) })
    expect(await main({ ...base, findingsDir: findingsDir('update', [A, C]) }, api)).toBe('update')
    expect(calls.find(c => c.method === 'PATCH')!.path).toBe('/repos/o/r/issues/5')
    const comment = calls.find(c => c.method === 'POST' && c.path.endsWith('/comments'))!
    expect(String(comment.body!.body)).toContain('github-pat')
    expect(String(comment.body!.body)).not.toContain('gcm-no-tag-length')
  })

  it('closes the open issue after a clean run, and does nothing in a dry run', async () => {
    const { api, calls } = fakeApi({ number: 5, body: issueBody([A], RUN) })
    expect(await main({ ...base, findingsDir: findingsDir('clean', []), dryRun: true }, api)).toBe('close')
    expect(calls.filter(c => c.method !== 'GET')).toEqual([])
    expect(await main({ ...base, findingsDir: findingsDir('clean', []) }, api)).toBe('close')
    expect(calls.find(c => c.method === 'PATCH')!.body).toEqual({ state: 'closed', state_reason: 'completed' })
  })

  it('a failed job keeps the issue open even with no findings files', async () => {
    const { api } = fakeApi({ number: 5, body: issueBody([A], RUN) })
    expect(await main({ ...base, jobResults: { ...ALL_PASSED, secrets: { result: 'failure' } }, findingsDir: findingsDir('none', []) }, api)).toBe('update')
  })
})
