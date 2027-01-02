/**
 * The routes of the automatic review (PRQ-1): who may do what, what an organisation sees of another, what a wrong request is told, and what a person's word
 * changes at GitHub. Run by `bun run test:platform review`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import { PUBLIC_REPO, REPO, ReviewWorld, type Said } from './review-world.ts'

setDefaultTimeout(60_000)

const world = new ReviewWorld()
const MISSING: Said = { file: 'src/words.ts', line: 1, code: 'export const first = (t?: string) => t.split(" ")[0]', severity: 'must', certainty: 'sure', category: 'correctness', title: 'No text at all crashes', reason: '`t` may be missing.', failure: 'first() throws.', suggestion: null }
const FILES = { 'src/words.ts': 'export const first = (t?: string) => t.split(" ")[0]\n' }
/** A pull request that was reviewed, with one finding. */
let pr = 0
let finding = ''
const nobody = Bun.randomUUIDv7()

const path = (rest: string, orgId = world.A) => `/api/v1/orgs/${orgId}/review/${rest}`
const call = (who: Person | null, method: string, rest: string, body?: unknown, orgId?: string) => world.w.call(who, method, path(rest, orgId), body)
const get = (who: Person | null, q: Record<string, string | number>, orgId?: string) => call(who, 'GET', `pull-request?${new URLSearchParams(Object.entries(q).map(([k, v]): [string, string] => [k, String(v)]))}`, undefined, orgId)
const audits = async (action: string) => (await world.w.t.admin`select actor_type as type, actor_id as id, outcome, details from audit_events where org_id = ${world.A} and action = ${action} order by occurred_at, id`) as Array<{ type: string; id: string; outcome: string; details: Record<string, unknown> }>

beforeAll(async () => {
  await world.start('review-routes')
  await world.turnOn()
  world.look = () => ({ findings: [MISSING] })
  pr = await world.open(FILES)
  await world.settle()
  finding = (await world.found(pr))[0]!.id
}, 120_000)
afterAll(async () => {
  expect(await world.close()).toEqual([])
})
beforeEach(() => world.clean())

const people = () => ({ A: world.c.members.A, B: world.c.members.B })

describe('who may do what', () => {
  test('everybody in the organisation reads; only editors and up ask again and close a finding; only owners and admins switch it on', async () => {
    const { A } = people()
    const may = async (who: Person) => [
      (await call(who, 'GET', 'repositories')).status,
      (await get(who, { repositoryId: world.repoId[REPO]!, number: pr })).status,
      (await call(who, 'POST', 'pull-request/again', { repositoryId: world.repoId[REPO], number: 9_999 })).status,
      (await call(who, 'PATCH', `findings/${finding}`, { status: 'open' })).status,
      (await call(who, 'PUT', `repositories/${world.repoId[REPO]}`, { isOn: true })).status,
    ]
    expect(await may(A.owner)).toEqual([200, 200, 202, 200, 200])
    expect(await may(A.admin)).toEqual([200, 200, 202, 200, 200])
    expect(await may(A.editor)).toEqual([200, 200, 202, 200, 403])
    expect(await may(A.viewer)).toEqual([200, 200, 403, 403, 403])
  })

  test('another organisation gets 404 for every address, and the same words as for what does not exist', async () => {
    const { B } = people()
    const id = world.repoId[REPO]!
    for (const who of [B.owner, B.viewer]) {
      const inA = [
        await call(who, 'GET', 'repositories'), await get(who, { repositoryId: id, number: pr }), await call(who, 'POST', 'pull-request/again', { repositoryId: id, number: pr }), await call(who, 'PATCH', `findings/${finding}`, { status: 'closed' }), await call(who, 'PUT', `repositories/${id}`, { isOn: false }),
      ]
      expect(inA.map((r) => [r.status, r.body.error?.code])).toEqual(inA.map(() => [404, 'not_found']))
    }
    // with the numbers of A in their own organisation
    const own = world.c.orgB.id
    const asked = async (repositoryId: string, findingId: string) =>
      [
        await get(B.owner, { repositoryId, number: pr }, own), await call(B.owner, 'POST', 'pull-request/again', { repositoryId, number: pr }, own), await call(B.owner, 'PATCH', `findings/${findingId}`, { status: 'closed' }, own),
        await call(B.owner, 'PUT', `repositories/${repositoryId}`, { isOn: true }, own), await get(B.owner, { repository: REPO, number: pr }, own),
      ].map((r) => [r.status, r.body.error?.code, r.body.error?.message, JSON.stringify(r.body.error?.details ?? null)])
    expect(await asked(id, finding)).toEqual(await asked(nobody, nobody))
    expect((await call(B.owner, 'GET', 'repositories', undefined, own)).body).toEqual({ repositories: [] })
    expect((await world.found(pr)).map((f) => f.status)).toEqual(['open'])
  })

  test('without a sign-in nothing is answered', async () => {
    for (const [method, rest, body] of [['GET', 'repositories', undefined], ['GET', `pull-request?repositoryId=${world.repoId[REPO]}&number=${pr}`, undefined], ['POST', 'pull-request/again', { repositoryId: world.repoId[REPO], number: pr }], ['PATCH', `findings/${finding}`, { status: 'closed' }], ['PUT', `repositories/${world.repoId[REPO]}`, { isOn: false }]] as const) {
      expect((await call(null, method, rest, body)).status).toBe(401)
    }
  })

  test('a personal token with the scope reads, one without it is told its name, and no token changes anything', async () => {
    const { A } = people()
    const token = async (scopes: string[]) => {
      const res = await world.w.call(A.editor, 'POST', `/api/v1/orgs/${world.A}/me/api-tokens`, { name: crypto.randomUUID(), scopes, expiresInDays: 7 })
      expect(res.status).toBeLessThan(300)
      return res.body.token as string
    }
    const by = (secret: string, method: string, rest: string, body?: unknown) => world.w.call(null, method, path(rest), body, { authorization: `Bearer ${secret}` })
    const [reads, other] = [await token(['repos:read']), await token(['workspaces:read'])]
    const q = `pull-request?repositoryId=${world.repoId[REPO]}&number=${pr}`
    expect((await by(reads, 'GET', q)).body.findings).toHaveLength(1)
    expect((await by(reads, 'GET', 'repositories')).status).toBe(200)
    const refused = await by(other, 'GET', q)
    expect(refused.status).toBe(403)
    expect(refused.text).toContain('repos:read')
    for (const [method, rest, body] of [['POST', 'pull-request/again', { repositoryId: world.repoId[REPO], number: pr }], ['PATCH', `findings/${finding}`, { status: 'closed' }], ['PUT', `repositories/${world.repoId[REPO]}`, { isOn: false }]] as const) {
      expect((await by(reads, method, rest, body)).status).toBeGreaterThanOrEqual(401)
    }
    expect((await world.found(pr)).map((f) => f.status)).toEqual(['open'])
  })

  test('where people see only the repositories that they can open at GitHub, the findings of a private one are not for the others', async () => {
    const { A } = people()
    const set = async (on: boolean) => expect((await world.w.call(A.admin, 'PUT', `/api/v1/orgs/${world.A}/git/settings`, { agentReadsPersonAccess: on })).status).toBe(200)
    await set(true)
    try {
      const hidden = [await get(A.editor, { repositoryId: world.repoId[REPO]!, number: pr }), await get(A.editor, { repository: REPO, number: pr }), await call(A.editor, 'PATCH', `findings/${finding}`, { status: 'closed' }), await call(A.editor, 'POST', 'pull-request/again', { repositoryId: world.repoId[REPO], number: pr })]
      expect(hidden.map((r) => r.status)).toEqual([404, 404, 404, 404])
      expect((await get(A.editor, { repositoryId: world.repoId[PUBLIC_REPO]!, number: 1 })).status).toBe(200)
    } finally {
      await set(false)
    }
    expect((await get(A.editor, { repositoryId: world.repoId[REPO]!, number: pr })).status).toBe(200)
  })

  test('with the switch off every route says so, and what was found is still there when it is on again', async () => {
    const { A } = people()
    await world.switchTo(false)
    try {
      for (const [method, rest, body] of [['GET', 'repositories', undefined], ['GET', `pull-request?repositoryId=${world.repoId[REPO]}&number=${pr}`, undefined], ['POST', 'pull-request/again', { repositoryId: world.repoId[REPO], number: pr }], ['PATCH', `findings/${finding}`, { status: 'closed' }], ['PUT', `repositories/${world.repoId[REPO]}`, { isOn: false }]] as const) {
        const res = await call(A.owner, method, rest, body)
        expect([res.status, res.body.error.code]).toEqual([403, 'feature_disabled'])
      }
    } finally {
      await world.switchTo(true)
    }
    expect((await get(A.owner, { repositoryId: world.repoId[REPO]!, number: pr })).body.findings).toHaveLength(1)
  })
})

describe('what a request may say', () => {
  test('a wrong field is named, and nothing changes', async () => {
    const { owner } = people().A
    const id = world.repoId[REPO]!
    const wrong: Array<[string, string, unknown, string]> = [
      ['PUT', `repositories/${id}`, {}, 'isOn'],
      ['PUT', `repositories/${id}`, { isOn: 'yes' }, 'isOn'],
      ['PUT', `repositories/${id}`, { isOn: true, forks: 1 }, 'forks'],
      ['PUT', `repositories/${id}`, { isOn: true, more: 1 }, 'more'],
      ['PUT', 'repositories/none', { isOn: true }, 'repositoryId'],
      ['POST', 'pull-request/again', { number: pr }, 'repositoryId'],
      ['POST', 'pull-request/again', { repositoryId: id }, 'number'],
      ['POST', 'pull-request/again', { repositoryId: id, number: 0 }, 'number'],
      ['POST', 'pull-request/again', { repositoryId: id, number: 1.5 }, 'number'],
      ['POST', 'pull-request/again', { repositoryId: id, number: 99_999_999_999 }, 'number'],
      ['PATCH', `findings/${finding}`, { status: 'solved' }, 'status'],
      ['PATCH', `findings/${finding}`, { status: 'closed', by: 'me' }, 'by'],
      ['PATCH', 'findings/1', { status: 'closed' }, 'findingId'],
      ['GET', 'pull-request', undefined, 'number'],
      ['GET', `pull-request?number=${pr}`, undefined, 'repositoryId'],
      ['GET', `pull-request?number=${pr}&repositoryId=${id}&repository=${REPO}`, undefined, 'repositoryId'],
      ['GET', `pull-request?number=-1&repositoryId=${id}`, undefined, 'number'],
    ]
    for (const [method, rest, body, field] of wrong) {
      const res = await call(owner, method, rest, body)
      expect([method, rest, res.status, res.text.includes(field)]).toEqual([method, rest, 400, true])
    }
    const raw = (body: string, type = 'application/json') => world.w.fetch(`http://localhost:8080${path(`repositories/${id}`)}`, { method: 'PUT', headers: { cookie: owner.cookie, origin: 'http://localhost:8080', 'x-csrf-token': owner.csrfToken, 'content-type': type }, body })
    expect((await raw('')).status).toBe(400)
    expect((await raw('{"isOn": true')).status).toBe(400)
    expect([400, 413]).toContain((await raw(JSON.stringify({ isOn: true, more: 'x'.repeat(2_000_000) }))).status)
    expect([400, 415]).toContain((await raw('isOn=true', 'application/x-www-form-urlencoded')).status)
    expect((await call(owner, 'GET', 'repositories')).body.repositories.find((r: { repositoryId: string }) => r.repositoryId === id)).toMatchObject({ isOn: true, forks: false })
  })

  test('as many names as a form takes, each as long as it may be, are kept in Chinese too (#2215)', async () => {
    const { owner } = people().A
    const names = (count: number) => Array.from({ length: count }, (_, at) => `${'审'.repeat(197)}${String(at).padStart(3, '0')}`)
    const most = { branches: names(50), authors: names(100), authorsNot: names(100), pathsNot: names(100) }
    const id = world.repoId[REPO]!
    const { version } = (await call(owner, 'GET', 'repositories')).body.repositories.find((r: { repositoryId: string }) => r.repositoryId === id)
    const saved = await call(owner, 'PUT', `repositories/${id}`, { isOn: true, ...most, version })
    expect([saved.status, saved.body]).toEqual([200, expect.objectContaining(most)])
    expect((await call(owner, 'PUT', `repositories/${id}`, { isOn: true, branches: [], authors: [], authorsNot: [], pathsNot: [], version: saved.body.version })).status).toBe(200)
  })

  test('the repository is found by its name in whatever letters, and one that is unknown, or a pull request without a review, is answered as such', async () => {
    const { viewer } = people().A
    const named = await get(viewer, { repository: REPO.toUpperCase(), number: pr })
    expect(named.status).toBe(200)
    expect(named.headers.get('cache-control')).toBe('no-store')
    expect(named.body).toMatchObject({
      repositoryId: world.repoId[REPO], isOn: true,
      review: { prNumber: pr, status: 'completed', headSha: world.head(pr), counts: { must: 1, should: 0, note: 0, files: 1, filesRead: 1 }, costUsd: 0.02, reason: null },
      findings: [{ id: finding, path: 'src/words.ts', side: 'new', line: 1, severity: 'must', certainty: 'sure', status: 'open', title: 'No text at all crashes', url: `${world.gh.webUrl}/${REPO}/pull/${pr}#discussion_r${world.comments(pr)[0]!.id}` }],
    })
    expect((await get(viewer, { repository: 'octo-org/none', number: pr })).status).toBe(404)
    expect((await get(viewer, { repository: REPO, number: 4_711 })).body).toEqual({ repositoryId: world.repoId[REPO], isOn: true, review: null, findings: [], spentUsd: 0, limitUsd: 2 })
  })
})

describe('what a person decides', () => {
  test('switching it on and off stands in the audit log, once for each change, and off ends what runs and deletes the workspace', async () => {
    const { owner } = people().A
    const before = (await audits('review.repository_changed')).length
    const id = world.repoId[PUBLIC_REPO]!
    const put = (body: unknown) => call(owner, 'PUT', `repositories/${id}`, body)
    expect((await put({ isOn: true })).body).toMatchObject({ repositoryId: id, isOn: true, forks: false, changedAt: expect.any(String) })
    // twice at once, and once more: one change
    await Promise.all([put({ isOn: true, forks: true }), put({ isOn: true, forks: true })])
    await put({ isOn: true })
    const written = (await audits('review.repository_changed')).slice(before)
    expect(written.map((e) => [e.type, e.id, e.outcome, e.details.is_on, e.details.forks])).toEqual([['user', owner.userId, 'success', true, false], ['user', owner.userId, 'success', true, true]])
    world.look = () => null
    const n = await world.open({ 'src/words.ts': 'export const last = 1\n' }, {}, PUBLIC_REPO)
    await world.settle({ idle: false })
    await world.until(() => world.requests.length === 1, 'the agent began')
    await world.settle({ idle: false })
    expect(world.checks(n, undefined, PUBLIC_REPO).map((c) => c.status)).toEqual(['in_progress'])
    const [{ workspaceId }] = (await world.rows(n, PUBLIC_REPO)) as unknown as [{ workspaceId: string }]
    expect((await put({ isOn: false })).body.isOn).toBe(false)
    await world.settle()
    expect((await world.rows(n, PUBLIC_REPO)).map((r) => [r.status, r.reason])).toEqual([['canceled', 'switched_off']])
    expect(world.checks(n, undefined, PUBLIC_REPO).map((c) => c.conclusion)).toEqual(['cancelled'])
    const [ws] = (await world.w.t.admin`select desired_state as wanted from workspaces where id = ${workspaceId}`) as Array<{ wanted: string }>
    expect(ws!.wanted).toBe('deleted')
    // the word about pull requests from forks stays for the next time
    expect((await put({ isOn: true })).body.forks).toBe(true)
    await put({ isOn: false })
  })

  test('"not a problem" closes the conversation at GitHub, turns the check green and changes the summary; and back', async () => {
    const { editor } = people().A
    const res = await call(editor, 'PATCH', `findings/${finding}`, { status: 'closed' })
    expect([res.status, res.body.status]).toEqual([200, 'closed'])
    // twice is once
    await call(editor, 'PATCH', `findings/${finding}`, { status: 'closed' })
    expect(await world.settle()).toEqual([])
    expect(world.comments(pr).map((c) => [c.resolved, c.resolvedBy])).toEqual([[true, 'nexgile-test[bot]']])
    expect(world.checks(pr).map((c) => [c.conclusion, c.output!.title])).toEqual([['success', 'No mistakes found']])
    expect(world.summaries(pr)).toHaveLength(1)
    expect(world.summaries(pr)[0]).toContain('**No mistakes found.**')
    expect((await audits('review.finding_changed')).filter((e) => e.details.status === 'closed').map((e) => [e.id, e.details.pr_number])).toEqual([[editor.userId, pr]])
    // the next commit: nobody brings it again, though the agent does
    world.look = () => ({ findings: [MISSING] })
    await world.push(pr, { 'src/more.ts': 'export const more = 1\n' })
    await world.settle()
    expect(world.comments(pr)).toHaveLength(1)
    // our own closing of the conversation is no word of a person at GitHub
    expect((await world.found(pr)).map((f) => [f.status, f.closedBy])).toEqual([['closed', editor.userId]])
    await call(editor, 'PATCH', `findings/${finding}`, { status: 'open' })
    await world.settle()
    expect(world.comments(pr)[0]!.resolved).toBe(false)
    expect(world.checks(pr)[0]!.conclusion).toBe('failure')
  })

  test('"review again" reads the whole pull request once more, also a draft, once however often it is pressed; off is refused with a reason', async () => {
    const { editor } = people().A
    world.look = () => ({ findings: [MISSING] })
    const n = await world.open({ 'src/draft.ts': 'export const draft = 1\n' }, { draft: true })
    await world.settle()
    expect(await world.rows(n)).toEqual([])
    const again = () => call(editor, 'POST', 'pull-request/again', { repositoryId: world.repoId[REPO], number: n })
    expect((await Promise.all([again(), again(), again()])).map((r) => r.status)).toEqual([202, 202, 202])
    expect(await world.settle()).toEqual([])
    const rows = await world.rows(n)
    expect(rows.map((r) => [r.status, r.trigger])).toEqual([['completed', 'person']])
    expect(world.requests.length).toBeLessThanOrEqual(2)
    expect((await audits('review.requested')).filter((e) => e.details.pr_number === n)).toHaveLength(3)
    const off = await call(editor, 'POST', 'pull-request/again', { repositoryId: world.repoId[PUBLIC_REPO], number: 1 })
    expect([off.status, off.body.error.details.reason]).toEqual([409, 'review_off'])
  })

  test('what a commit solved stays solved', async () => {
    const { editor } = people().A
    await world.w.t.admin`update pull_request_review_findings set status = 'solved', closed_by = null, solved_sha = ${world.head(pr)} where id = ${finding}`
    const res = await call(editor, 'PATCH', `findings/${finding}`, { status: 'open' })
    expect([res.status, res.body.error.details.reason]).toEqual([409, 'solved'])
  })

  test('a person who lost the right in the middle closes nothing any more', async () => {
    const { editor } = people().A
    await world.w.t.admin`update memberships set role = 'viewer' where org_id = ${world.A} and user_id = ${editor.userId}`
    expect((await call(editor, 'PATCH', `findings/${finding}`, { status: 'closed' })).status).toBe(403)
    await world.w.t.admin`delete from memberships where org_id = ${world.A} and user_id = ${editor.userId}`
    expect((await get(editor, { repositoryId: world.repoId[REPO]!, number: pr })).status).toBe(404)
    await world.w.t.admin`insert into memberships (org_id, user_id, role) values (${world.A}, ${editor.userId}, 'editor')`
  })
})
