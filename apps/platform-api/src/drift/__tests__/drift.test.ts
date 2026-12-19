/**
 * SAG-06's pure parts: which deliveries start a drift check, what the job reads of GitHub's pull request (a fork, a
 * deleted fork, a draft), its payload, which project a pull request is checked against, and the words a check run
 * shows when it compared nothing (masked and cut for GitHub).
 */
import { describe, expect, test } from 'bun:test'
import { JobRegistry } from '../../jobs/registry.ts'
import { CHECK_NAME, forGitHub, GITHUB_WRITE_JOB, OUTPUT_MAX_CHARS } from '../github-writes.ts'
import { registerDriftJobs } from '../index.ts'
import { cancelledOutput, reasonCode, reasonOutput } from '../output.ts'
import { chooseProject, parsePullRequestJobPayload, PULL_REQUEST_JOB, pullRequestDataOf } from '../pull-request-job.ts'
import { DRIFT_PULL_REQUEST_ACTIONS, pullRequestHeadsOf, repositoryPrivateOf } from '../webhooks.ts'
import { COMMAND_JOB, driftCommandOf, isDriftCommand, mayWrite, parseCommandJobPayload } from '../command.ts'

const SHA = 'a'.repeat(40)
const SHA2 = 'b'.repeat(40)

describe('the deliveries that start a drift check', () => {
  test('pull_request opened, synchronize, reopened and ready_for_review; never edited, closed, labeled', async () => {
    for (const action of ['opened', 'synchronize', 'reopened', 'ready_for_review']) {
      expect(await pullRequestHeadsOf({ event: 'pull_request', action, payload: { number: 7, pull_request: { number: 7, head: { sha: SHA.toUpperCase() } } } })).toEqual([{ prNumber: 7, headSha: SHA, trigger: 'webhook' }])
    }
    for (const action of ['edited', 'closed', 'labeled', 'converted_to_draft', null]) {
      expect(await pullRequestHeadsOf({ event: 'pull_request', action, payload: { number: 7, pull_request: { number: 7, head: { sha: SHA } } } })).toEqual([])
    }
    expect([...DRIFT_PULL_REQUEST_ACTIONS].sort()).toEqual(['opened', 'ready_for_review', 'reopened', 'synchronize'])
  })

  test('a pull_request with no head commit or number, or another event, starts nothing', async () => {
    expect(await pullRequestHeadsOf({ event: 'pull_request', action: 'opened', payload: { number: 7, pull_request: { head: { sha: 'nope' } } } })).toEqual([])
    expect(await pullRequestHeadsOf({ event: 'pull_request', action: 'opened', payload: { pull_request: { number: 0, head: { sha: SHA } } } })).toEqual([])
    expect(await pullRequestHeadsOf({ event: 'push', action: null, payload: { after: SHA } })).toEqual([])
    expect(await pullRequestHeadsOf({ event: 'check_suite', action: 'rerequested', payload: {} })).toEqual([])
  })

  test("check_run rerequested of our check only, for this repository's pull requests", async () => {
    const run = (over: Record<string, unknown> = {}) => ({ name: CHECK_NAME, head_sha: SHA, pull_requests: [{ number: 3, base: { repo: { id: 1 } } }, { number: 9, base: { repo: { id: 2 } } }], ...over })
    expect(await pullRequestHeadsOf({ event: 'check_run', action: 'rerequested', payload: { check_run: run(), repository: { id: 1 } } })).toEqual([{ prNumber: 3, headSha: SHA, trigger: 'rerequested' }])
    expect(await pullRequestHeadsOf({ event: 'check_run', action: 'rerequested', payload: { check_run: run({ name: 'ci' }), repository: { id: 1 } } })).toEqual([])
    expect(await pullRequestHeadsOf({ event: 'check_run', action: 'completed', payload: { check_run: run(), repository: { id: 1 } } })).toEqual([])
  })

  test('check_run rerequested naming no pull request (a fork): found by its external id, when the head matches', async () => {
    const id = '01a2273d-97a2-7000-9e62-0000000000e1'
    const rowOf = async (x: string) => (x === id ? { prNumber: 12, headSha: SHA } : null)
    const payload = (head: string, externalId: unknown) => ({ check_run: { name: CHECK_NAME, head_sha: head, pull_requests: [], external_id: externalId }, repository: { id: 1 } })
    expect(await pullRequestHeadsOf({ event: 'check_run', action: 'rerequested', payload: payload(SHA, id) }, rowOf)).toEqual([{ prNumber: 12, headSha: SHA, trigger: 'rerequested' }])
    expect(await pullRequestHeadsOf({ event: 'check_run', action: 'rerequested', payload: payload(SHA2, id) }, rowOf)).toEqual([])
    expect(await pullRequestHeadsOf({ event: 'check_run', action: 'rerequested', payload: payload(SHA, 'not-a-uuid') }, rowOf)).toEqual([])
  })

  test('repository.private: only true is private (an answer that says nothing shows GitHub the least)', () => {
    expect(repositoryPrivateOf({ repository: { private: true } })).toBe(true)
    expect(repositoryPrivateOf({ repository: { private: false } })).toBe(false)
    expect(repositoryPrivateOf({ repository: {} })).toBe(false)
    expect(repositoryPrivateOf(null)).toBe(false)
  })
})

describe("the job's view of the pull request", () => {
  const pr = (over: Record<string, unknown> = {}) => ({
    number: 5,
    state: 'open',
    draft: false,
    title: 'NEX-1 Lock',
    body: null,
    head: { ref: 'nex-1', sha: SHA.toUpperCase(), repo: { id: 1, fork: false } },
    base: { ref: 'main', repo: { id: 1, private: true } },
    ...over,
  })

  test('the fields it reads; a missing body is empty', () => {
    expect(pullRequestDataOf(pr())).toEqual({ number: 5, state: 'open', draft: false, title: 'NEX-1 Lock', body: '', headRef: 'nex-1', headSha: SHA, baseRef: 'main', fork: false, private: true })
  })

  test('a fork: another head repository, a fork flag, or a deleted fork (no head repository)', () => {
    expect(pullRequestDataOf(pr({ head: { ref: 'x', sha: SHA, repo: { id: 2, fork: false } } }))!.fork).toBe(true)
    expect(pullRequestDataOf(pr({ head: { ref: 'x', sha: SHA, repo: { id: 1, fork: true } } }))!.fork).toBe(true)
    expect(pullRequestDataOf(pr({ head: { ref: 'x', sha: SHA, repo: null } }))!.fork).toBe(true)
  })

  test('a draft, and answers that are no pull request', () => {
    expect(pullRequestDataOf(pr({ draft: true }))!.draft).toBe(true)
    expect(pullRequestDataOf(null)).toBeNull()
    expect(pullRequestDataOf({ message: 'Not Found' })).toBeNull()
    expect(pullRequestDataOf(pr({ head: {} }))).toBeNull()
    expect(pullRequestDataOf(pr({ base: { repo: { id: 1 } } }))).toBeNull()
  })

  test('the payload: ids and the head only; anything else is refused', () => {
    const ok = { repositoryId: 'r', prNumber: 3, headSha: SHA, deliveryId: 'd', trigger: 'rerequested', repositoryPrivate: true }
    expect(parsePullRequestJobPayload(ok)).toEqual(ok as never)
    expect(parsePullRequestJobPayload({ ...ok, trigger: 'other', repositoryPrivate: 'yes' })).toMatchObject({ trigger: 'webhook', repositoryPrivate: false })
    for (const bad of [{ prNumber: 0 }, { prNumber: 1.5 }, { headSha: 'abc' }, { deliveryId: '' }, { repositoryId: 4 }]) expect(parsePullRequestJobPayload({ ...ok, ...bad })).toBeNull()
  })

  test('the project of a pull request naming items of several: the most items, the first in key order on a tie', () => {
    const items = [{ projectId: 'ops' }, { projectId: 'nex' }, { projectId: 'ops' }]
    expect(chooseProject(['nex', 'ops'], items)).toBe('ops')
    expect(chooseProject(['nex', 'ops'], [{ projectId: 'ops' }, { projectId: 'nex' }])).toBe('nex')
    expect(chooseProject(['nex'], [{ projectId: 'other' }])).toBeNull()
    expect(chooseProject([], [])).toBeNull()
  })
})

describe('the words of a check that compared nothing', () => {
  const url = 'https://app.nexgile.test/o/acme/specs/NEX/settings/drift?check=1'

  test('each reason names itself and links to Nexgile; "could not run" names its code and says it is no verdict', () => {
    expect(reasonOutput('hourly_limit', url, 20)).toMatchObject({ title: 'Hourly limit for drift checks reached' })
    expect(reasonOutput('hourly_limit', url, 20).summary).toContain('started 20 drift checks in the last hour')
    expect(reasonOutput('turned_off', url).title).toBe('Drift checks are turned off for now')
    expect(reasonOutput('responsible_missing', url).title).toBe('Set who drift checks are attributed to in the project settings')
    const failed = reasonOutput('could_not_run:runner_lost', url)
    expect(failed.title).toBe('The drift check could not run')
    expect(failed.summary).toContain('`runner_lost`')
    expect(failed.summary).toContain('not a verdict')
    expect(reasonCode('could_not_run:runner_lost')).toBe('runner_lost')
    for (const out of [reasonOutput('hourly_limit', url), failed, cancelledOutput(url)]) expect(out.summary.endsWith(`[Details in Nexgile](${url})`)).toBe(true)
  })

  test('what reaches GitHub is masked and cut to its limit', () => {
    const key = 'AKIA' + 'IOSFODNN7EXAMPLE'
    const out = forGitHub({ title: `t ${key}`, summary: `evidence ${key} ${'x'.repeat(OUTPUT_MAX_CHARS)}` })
    expect(out.title).not.toContain(key)
    expect(out.summary).not.toContain(key)
    expect(out.summary.length).toBeLessThanOrEqual(OUTPUT_MAX_CHARS)
    expect(forGitHub({ title: 'x'.repeat(400), summary: '' }).title.length).toBe(255)
  })
})

describe('the job kinds', () => {
  test('drift.pull_request and drift.github_write, once, with payloads of ids only', () => {
    const registry = new JobRegistry()
    registerDriftJobs(registry, () => null)
    registerDriftJobs(registry, () => null)
    expect(registry.has(PULL_REQUEST_JOB)).toBe(true)
    expect(registry.get(GITHUB_WRITE_JOB)?.maxAttempts).toBe(4)
    expect(Object.keys(registry.get(PULL_REQUEST_JOB)!.samplePayload).sort()).toEqual(['deliveryId', 'headSha', 'prNumber', 'repositoryId', 'repositoryPrivate', 'trigger'])
    // SYNC-6: drift.command, with ids and the commenter's login only (never the comment's text)
    expect(registry.get(COMMAND_JOB)?.maxAttempts).toBe(6)
    expect(Object.keys(registry.get(COMMAND_JOB)!.samplePayload).sort()).toEqual(['deliveryId', 'login', 'prNumber', 'repositoryId', 'repositoryPrivate'])
  })
})

describe('SYNC-6: /nexgile drift in a pull request comment', () => {
  const comment = (body: unknown, over: { action?: string; user?: unknown; issue?: unknown } = {}) => ({
    event: 'issue_comment',
    action: over.action ?? 'created',
    payload: { issue: over.issue ?? { number: 7, pull_request: { url: 'https://api.github.test/repos/o/r/pulls/7' } }, comment: { body, user: over.user ?? { login: 'octo-cat', type: 'User' } } },
  })

  test('the first non-empty line is the command, in any case, with spaces around it; text after it is fine', () => {
    for (const body of ['/nexgile drift', '  /NEXGILE   Drift  ', '\n\n/nexgile drift\nplease, after the fix', '/nexgile drift\r\nthanks']) {
      expect(isDriftCommand(body)).toBe(true)
      expect(driftCommandOf(comment(body))).toEqual({ prNumber: 7, login: 'octo-cat' })
    }
  })

  test('anything else is no command: another line first, a quote, a code span, another word, an empty or huge body', () => {
    for (const body of ['please run /nexgile drift', '> /nexgile drift', '`/nexgile drift`', '/nexgile drifts', '/nexgile', '/nexgile drift now', '', '   ', null, 42, `${'x'.repeat(3000)}\n/nexgile drift`]) {
      expect(isDriftCommand(body)).toBe(false)
    }
  })

  test('only a new comment, on a pull request, by a person', () => {
    expect(driftCommandOf(comment('/nexgile drift', { action: 'edited' }))).toBeNull()
    expect(driftCommandOf(comment('/nexgile drift', { action: 'deleted' }))).toBeNull()
    expect(driftCommandOf(comment('/nexgile drift', { issue: { number: 7 } }))).toBeNull()
    expect(driftCommandOf(comment('/nexgile drift', { issue: { number: 0, pull_request: {} } }))).toBeNull()
    expect(driftCommandOf(comment('/nexgile drift', { user: { login: 'nexgile[bot]', type: 'Bot' } }))).toBeNull()
    expect(driftCommandOf(comment('/nexgile drift', { user: { login: 'bad login', type: 'User' } }))).toBeNull()
    expect(driftCommandOf(comment('/nexgile drift', { user: { login: 'a'.repeat(40), type: 'User' } }))).toBeNull()
    expect(driftCommandOf({ event: 'pull_request', action: 'opened', payload: {} })).toBeNull()
  })

  test('who may re-run: admin, maintain and write; triage, read and none may not', () => {
    expect(mayWrite({ permission: 'admin', role_name: 'admin' })).toBe(true)
    expect(mayWrite({ permission: 'write', role_name: 'maintain' })).toBe(true)
    expect(mayWrite({ permission: 'write', role_name: 'write' })).toBe(true)
    expect(mayWrite({ permission: 'read', role_name: 'triage' })).toBe(false)
    expect(mayWrite({ permission: 'read', role_name: 'read' })).toBe(false)
    expect(mayWrite({ permission: 'none' })).toBe(false)
    expect(mayWrite(null)).toBe(false)
  })

  test('the payload: ids, the login and the delivery; anything else is refused', () => {
    const ok = { repositoryId: '01a2273d-97a2-7000-9e62-0000000000d1', prNumber: 3, login: 'octo-cat', deliveryId: 'd-1', repositoryPrivate: true }
    expect(parseCommandJobPayload(ok)).toEqual(ok)
    expect(parseCommandJobPayload({ ...ok, repositoryPrivate: 'yes' })).toEqual({ ...ok, repositoryPrivate: false })
    for (const bad of [{ repositoryId: 'x' }, { prNumber: 0 }, { prNumber: 1.5 }, { login: '-x' }, { login: '' }, { deliveryId: '' }]) expect(parseCommandJobPayload({ ...ok, ...bad })).toBeNull()
  })

  test('a command trigger is kept in the pull request job payload', () => {
    expect(parsePullRequestJobPayload({ repositoryId: 'r', prNumber: 1, headSha: SHA, deliveryId: 'd', trigger: 'command' })?.trigger).toBe('command')
  })
})
