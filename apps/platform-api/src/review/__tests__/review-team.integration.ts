/**
 * The routes of PRQ-2 on PostgreSQL: the settings of a repository, the page with the numbers and its file, the rules, the lines that are proposed for them and
 * the reviews that are made up: who may, what another organisation sees, what a wrong request is told, two at once, and that the numbers are those of
 * Usage and plan. Run by `bun run test:platform review`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mintToken } from '../../../test/helpers/api-tokens.ts'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import { createUsageRecorder } from '../../modules/usage/record.ts'
import { PUBLIC_REPO, REPO, ReviewWorld } from './review-world.ts'

setDefaultTimeout(60_000)

const world = new ReviewWorld()
const nobody = Bun.randomUUIDv7()
const path = (rest: string, orgId = world.A) => `/api/v1/orgs/${orgId}/review/${rest}`
const call = (who: Person | null, method: string, rest: string, body?: unknown, orgId?: string) => world.w.call(who, method, path(rest, orgId), body)
const audits = async (action: string) => (await world.w.t.admin`select actor_type as type, actor_id as id, details from audit_events where org_id = ${world.A} and action = ${action} order by occurred_at, id`) as Array<{ type: string; id: string; details: Record<string, unknown> }>
const people = () => world.c.members.A
const month = () => new Date(world.w.clock.now).toISOString().slice(0, 7)
const monthBefore = () => {
  const at = new Date(world.w.clock.now)
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() - 1, 1)).toISOString().slice(0, 7)
}
/** The middle of a month: `2026-12` and a number of days from there. */
const inMonth = (m: string, day = 1, hour = 9) => new Date(`${m}-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00Z`)

let alpha = ''
let beta = ''
/** The new routes, each with what it is asked: the first ones read. */
const reads = (): Array<[string, string]> => [['GET', 'overview'], ['GET', `numbers.csv?from=${month()}&to=${month()}`], ['GET', `repositories/${alpha}/rules`]]
const writes = (): Array<[string, string, unknown]> => [
  ['PUT', `repositories/${alpha}`, { isOn: true, drafts: false }], ['POST', 'missed', {}], ['POST', `repositories/${alpha}/rules/lines`, { kind: 'long function', line: 'Long functions are fine.' }], ['PATCH', `repositories/${alpha}/kinds`, { kind: 'long function', state: 'later' }],
]

/** A review that is over, with its findings, as the service writes them. */
async function review(repositoryId: string, prNumber: number, at: Date, more: { costUsd?: number; workspaceId?: string | null; findings?: Array<[severity: string, status: string]>; status?: string; reason?: string | null } = {}): Promise<string> {
  const id = Bun.randomUUIDv7()
  const sha = Bun.SHA1.hash(id, 'hex')
  const { costUsd = 0.1, workspaceId = null, findings = [], status = 'completed', reason = null } = more
  await world.w.t.admin`
    insert into pull_request_reviews (id, org_id, repository_id, pr_number, head_sha, base_ref, is_private, trigger, status, reason, step, max_cost_usd, cost_usd, workspace_id, created_at, updated_at, started_at, finished_at, reported_at)
    values (${id}, ${world.A}, ${repositoryId}, ${prNumber}, ${sha}, 'main', true, 'host', ${status}, ${reason}, 'write', 2, ${costUsd}, ${workspaceId}, ${at}, ${at}, ${at}, ${at}, ${at})`
  for (const [i, [severity, state]] of findings.entries()) {
    await world.w.t.admin`
      insert into pull_request_review_findings (id, org_id, repository_id, pr_number, review_id, path, side, line, said_line, code, anchor, severity, category, certainty, title, reason, failure, status, status_at, solved_sha, written, created_at)
      values (${Bun.randomUUIDv7()}, ${world.A}, ${repositoryId}, ${prNumber}, ${id}, 'src/a.ts', 'new', ${i + 1}, ${i + 1}, 'x', ${Bun.SHA256.hash(`${id}${i}`, 'hex').slice(0, 16)}, ${severity}, 'clarity', 'sure', ${`Finding ${i}`}, 'r', 'f', ${state}, ${at}, ${state === 'solved' ? sha : null}, 'line', ${at})`
  }
  return id
}
async function workspace(name: string, repositoryIds: string[], members: Array<[Person, string]>, kind = 'interactive'): Promise<string> {
  const id = Bun.randomUUIDv7()
  const at = new Date(world.w.clock.now)
  await world.w.t.admin`insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at) values (${id}, ${world.A}, ${name}, ${people().owner.userId}, ${kind}, 'stopped', 'stopped', ${at}, 'fake', ${at})`
  for (const [i, r] of repositoryIds.entries()) await world.w.t.admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${id}, ${world.A}, ${r}, ${i})`
  for (const [who, role] of members) await world.w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${id}, ${world.A}, ${who.userId}, ${role}, ${people().owner.userId}, ${at})`
  return id
}
/** What the runner reports for a workspace, as it is written for Usage and plan. */
const used = (workspaceId: string, microUsd: number, at: Date) =>
  world.w.t.db.withOrg(world.A, (tx) => createUsageRecorder({ log: world.log.logger }).record(tx, { meter: 'ai.cost_estimate_microusd', quantity: microUsd, occurredAt: at, workspaceId, userId: null, dimensions: { model: 'deepseek-chat' }, source: 'runner_event', idempotencyKey: crypto.randomUUID() }))
const kind = async (repositoryId: string, name: string, state = 'proposed') => {
  const at = new Date(world.w.clock.now)
  await world.w.t.admin`insert into review_kinds (org_id, repository_id, kind, state, created_at) values (${world.A}, ${repositoryId}, ${name}, ${state}, ${at}) on conflict (org_id, repository_id, kind) do update set state = excluded.state, line = null, pr_number = null, pr_url = null, since = null`
}

beforeAll(async () => {
  await world.start('review-team')
  alpha = world.repoId[REPO]!
  beta = world.repoId[PUBLIC_REPO]!
  await world.onMain({ 'src/a.ts': 'export const a = 1\n' })
  await world.turnOn()
}, 120_000)
afterAll(async () => {
  expect(await world.close()).toEqual([])
})
beforeEach(async () => {
  // a pull request with a line for the rules is one like any other: it is reviewed too
  await world.settle()
  await world.clean()
  for (const t of ['pull_request_reviews', 'review_kinds', 'usage_daily', 'usage_events', 'review_workspaces'] as const) await world.w.t.admin`delete from ${world.w.t.admin(t)} where org_id = ${world.A}`
  await kind(alpha, 'long function')
})

describe('who may do what', () => {
  test('everybody reads; editors and up decide about lines for the rules; only owners and admins change settings, limits and make up reviews', async () => {
    const may = async (who: Person) => {
      await kind(alpha, 'long function')
      const out: number[] = []
      for (const [method, rest] of reads()) out.push((await call(who, method, rest)).status)
      for (const [method, rest, body] of writes()) out.push((await call(who, method, rest, body)).status)
      return out
    }
    const A = people()
    expect(await may(A.viewer)).toEqual([200, 200, 200, 403, 403, 403, 403])
    // the editor's line is taken; after it there is nothing to put off
    expect(await may(A.editor)).toEqual([200, 200, 200, 403, 403, 200, 409])
    expect(await may(A.admin)).toEqual([200, 200, 200, 200, 202, 200, 409])
    expect(await may(A.owner)).toEqual([200, 200, 200, 200, 202, 200, 409])
    // no request that was refused left anything in the audit log
    expect(new Set((await audits('review.rule_added')).map((e) => e.id))).toEqual(new Set([A.editor.userId, A.admin.userId, A.owner.userId]))
  })

  test('another organisation, its guests, and somebody who left get 404 for every address, with the same words as for what does not exist', async () => {
    const { B } = world.c.members
    const all = [...reads().map(([m, r]): [string, string, unknown] => [m, r, undefined]), ...writes()]
    const asked = async (who: Person, orgId?: string) => Promise.all(all.map(async ([m, r, b]) => {
      const res = await call(who, m, r, b, orgId)
      return [res.status, res.body?.error?.code]
    }))
    for (const who of [B.owner, B.viewer]) expect(await asked(who)).toEqual(all.map(() => [404, 'not_found']))
    // the numbers of A in their own organisation: nothing, and for the addresses with a repository the same as for one that nobody has
    const own = world.c.orgB.id
    const ownOverview = await call(B.owner, 'GET', 'overview', undefined, own)
    expect(ownOverview.body).toMatchObject({ repositories: [], missed: [], since: null, problem: null })
    for (const [method, rest, body] of all.filter(([, r]) => r.includes(alpha))) {
      const [a, b] = [await call(B.owner, method, rest, body, own), await call(B.owner, method, rest.replace(alpha, nobody), body, own)]
      expect([a.status, a.body.error.code, a.body.error.message]).toEqual([b.status, b.body.error.code, b.body.error.message])
      expect(a.status).toBe(404)
    }
    // a repository that is named in the body is refused in the same way, not answered with "none"
    for (const repositoryId of [alpha, nobody]) {
      const refused = await call(B.owner, 'POST', 'missed', { repositoryId }, own)
      expect([refused.status, refused.body.error.code]).toEqual([404, 'not_found'])
    }
    // a guest of A: what is made for guests, and nothing else
    await world.w.t.admin`insert into org_guests (id, org_id, user_id, email_domain, invited_by, created_at) values (${Bun.randomUUIDv7()}, ${world.A}, ${B.viewer.userId}, 'globex.test', ${people().owner.userId}, now())`
    const guest = await asked(B.viewer)
    expect(guest.every(([status]) => status === 404 || status === 403)).toBe(true)
    const left = people().editor
    await world.w.t.admin`delete from memberships where org_id = ${world.A} and user_id = ${left.userId}`
    expect(await asked(left)).toEqual(all.map(() => [404, 'not_found']))
    await world.w.t.admin`insert into memberships (org_id, user_id, role) values (${world.A}, ${left.userId}, 'editor')`
    for (const [m, r, b] of all) expect((await call(null, m, r, b)).status).toBe(401)
  })

  test('with a personal and a service token the reading ones answer, without the scope its name is said, and no token changes anything', async () => {
    const [personal, service, other] = [await mintToken(world.w, world.A, people().owner, ['repos:read']), await mintToken(world.w, world.A, people().owner, ['repos:read'], { service: 'viewer' }), await mintToken(world.w, world.A, people().owner, ['workspaces:read'])]
    const by = (t: { headers: Record<string, string> }, method: string, rest: string, body?: unknown) => world.w.call(null, method, path(rest), body, t.headers)
    for (const [method, rest] of reads()) {
      expect([(await by(personal, method, rest)).status, (await by(service, method, rest)).status]).toEqual([200, 200])
      const refused = await by(other, method, rest)
      expect(refused.status).toBe(403)
      expect(refused.text).toContain('repos:read')
    }
    for (const [method, rest, body] of writes()) for (const t of [personal, service]) expect([401, 403]).toContain((await by(t, method, rest, body)).status)
    const all = (await by(service, 'GET', 'overview')).body
    expect(all.repositories.map((r: { fullName: string }) => r.fullName).sort()).toEqual([REPO, PUBLIC_REPO].sort())
    // nobody who could make them up
    expect(all.missed).toEqual([])
    // a file that a token took stands in the audit log under the token
    expect((await audits('review.numbers_exported')).filter((e) => e.type === 'api_token').map((e) => e.id)).toEqual([personal.id, service.id])
  })

  test('with the switch off every route says so', async () => {
    await world.switchTo(false)
    try {
      for (const [method, rest, body] of [...reads(), ...writes()] as Array<[string, string, unknown]>) {
        const res = await call(people().owner, method, rest, body)
        expect([res.status, res.body.error.code]).toEqual([403, 'feature_disabled'])
      }
    } finally {
      await world.switchTo(true)
    }
  })

  test('an editor sees the numbers of the repositories in workspaces that they may open, and of no other; owners and admins see all', async () => {
    const A = people()
    const names = async (who: Person) => ((await call(who, 'GET', 'overview')).body.repositories as Array<{ fullName: string }>).map((r) => r.fullName).sort()
    const file = async (who: Person) => (await call(who, 'GET', `numbers.csv?from=${month()}&to=${month()}`)).text.trim().split(/\r?\n/).slice(1).map((l) => l.split(',')[1])
    await review(alpha, 1, inMonth(month()))
    await review(beta, 2, inMonth(month()))
    expect([await names(A.admin), await file(A.admin)]).toEqual([[REPO, PUBLIC_REPO].sort(), [REPO, PUBLIC_REPO].sort()])
    expect([await names(A.editor), await file(A.editor)]).toEqual([[], []])
    const shared = await workspace('shared', [beta], [[A.owner, 'owner'], [A.editor, 'viewer']])
    // somebody else's, and the one in which the reviews run
    await workspace('of the owner', [alpha], [[A.owner, 'owner']])
    await workspace('reviews', [alpha], [[A.editor, 'viewer']], 'review_agent')
    expect([await names(A.editor), await file(A.editor)]).toEqual([[PUBLIC_REPO], [PUBLIC_REPO]])
    expect(await names(A.viewer)).toEqual([])
    await world.w.t.admin`update workspaces set desired_state = 'deleted', state = 'deleted' where id = ${shared}`
    expect(await names(A.editor)).toEqual([])
    // no sign of the others: no missed ones, no kinds
    const own = (await call(A.editor, 'GET', 'overview')).body
    expect(JSON.stringify(own)).not.toContain('octo-org')
  })

  test('where people see only what they can open at GitHub, the rules and the numbers of a private repository are not for the others', async () => {
    const A = people()
    const id = await workspace('both', [alpha, beta], [[A.owner, 'owner'], [A.editor, 'editor']])
    const set = async (on: boolean) => expect((await world.w.call(A.admin, 'PUT', `/api/v1/orgs/${world.A}/git/settings`, { agentReadsPersonAccess: on })).status).toBe(200)
    await set(true)
    try {
      const seen = (await call(A.editor, 'GET', 'overview')).body
      expect([seen.repositories.map((r: { fullName: string }) => r.fullName), seen.problem]).toEqual([[PUBLIC_REPO], 'not_linked'])
      for (const [method, rest, body] of [reads()[2]!, writes()[2]!, writes()[3]!] as Array<[string, string, unknown]>) expect((await call(A.editor, method, rest, body)).status).toBe(404)
      expect((await call(A.editor, 'GET', `repositories/${beta}/rules`)).status).toBe(200)
      const service = await mintToken(world.w, world.A, A.owner, ['repos:read'], { service: 'viewer' })
      const all = await world.w.call(null, 'GET', path('overview'), undefined, service.headers)
      expect(all.body.repositories.map((r: { fullName: string }) => r.fullName)).toEqual([PUBLIC_REPO])
    } finally {
      await set(false)
      await world.w.t.admin`update workspaces set desired_state = 'deleted', state = 'deleted' where id = ${id}`
    }
  })
})

describe('the settings of a repository', () => {
  const put = (body: Record<string, unknown>, who = people().admin) => call(who, 'PUT', `repositories/${beta}`, body)
  const last = async () => (await audits('review.repository_changed')).at(-1)!

  test('what is not named stays as it is, lists hold each name once, and the audit log says what changed, with the limits before and after', async () => {
    const all = { isOn: true, drafts: true, branches: ['main', ' main ', 'release/*'], authors: [], authorsNot: ['*[bot]'], pathsNot: ['docs/'], strictness: 'should', language: 'pt-BR', holdsMerge: false, limitPrUsd: 1.5, limitDayUsd: null, limitMonthUsd: 40 }
    const first = await put(all)
    expect(first.status).toBe(200)
    expect(first.body).toEqual({ ...all, repositoryId: beta, forks: false, branches: ['main', 'release/*'], version: 1, changedAt: expect.any(String) })
    expect((await last()).details).toEqual({ is_on: true, forks: false, was_on: false, had_forks: false, changed: ['is_on', 'drafts', 'branches', 'authors_not', 'paths_not', 'strictness', 'language', 'holds_merge', 'limit_pr_usd', 'limit_month_usd'], old_limit_pr_usd: null, new_limit_pr_usd: 1.5, old_limit_month_usd: null, new_limit_month_usd: 40 })
    // the page of the release before knows two fields
    expect((await put({ isOn: true, forks: true })).body).toEqual({ ...first.body, forks: true, version: 2, changedAt: expect.any(String) })
    const n = (await audits('review.repository_changed')).length
    expect((await put({ isOn: true, limitMonthUsd: 40, version: 2 })).body.version).toBe(2)
    expect(await audits('review.repository_changed')).toHaveLength(n)
    await put({ isOn: true, limitMonthUsd: null })
    expect((await last()).details).toMatchObject({ changed: ['limit_month_usd'], old_limit_month_usd: 40, new_limit_month_usd: null })
    // and the old list still says what its page expects
    expect((await call(people().viewer, 'GET', 'repositories')).body.repositories.find((r: { repositoryId: string }) => r.repositoryId === beta)).toEqual({ repositoryId: beta, isOn: true, forks: true, changedAt: expect.any(String) })
  })

  test('two people who change the same at the same moment: the second one is told, and nothing is written over; the same wish twice is one', async () => {
    const version = (await put({ isOn: true })).body.version as number
    const A = people()
    const both = await Promise.all([put({ isOn: true, limitDayUsd: 5, version }, A.owner), put({ isOn: true, limitDayUsd: 7, version }, A.admin)])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    const [won, lost] = both[0]!.status === 200 ? both : [both[1]!, both[0]!]
    expect(lost!.body.error.details).toMatchObject({ reason: 'changed_meanwhile', version: version + 1 })
    const now = (await call(A.viewer, 'GET', 'overview')).body as { repositories: Array<{ repositoryId: string; settings: Record<string, unknown> }> }
    // a viewer has no workspace with it
    expect(now.repositories).toEqual([])
    const seen = (await call(A.admin, 'GET', 'overview')).body.repositories.find((r: { repositoryId: string }) => r.repositoryId === beta)
    expect([seen.settings.limitDayUsd, seen.settings.version]).toEqual([won!.body.limitDayUsd, version + 1])
    const same = await Promise.all([put({ isOn: true, limitDayUsd: 9, version: version + 1 }), put({ isOn: true, limitDayUsd: 9, version: version + 1 })])
    expect(same.map((r) => [r.status, r.body.version])).toEqual([[200, version + 2], [200, version + 2]])
  })

  test('a name with 200 signs, umlauts, emoji and letters from right to left is kept as it was typed', async () => {
    const names = ['ä'.repeat(200), 'fünf/🚀-*', 'שלום/*', '<b>bold</b>', "'; drop table review_repositories; --", 'a,b"c\\d{e}']
    expect((await put({ isOn: true, branches: names, authors: names, authorsNot: names, pathsNot: names })).body).toMatchObject({ branches: names, authors: names, authorsNot: names, pathsNot: names })
    expect((await put({ isOn: true, branches: [], authors: [], authorsNot: [], pathsNot: [] })).body).toMatchObject({ branches: [], authors: [], authorsNot: [], pathsNot: [] })
  })
})

describe('what a wrong request is told', () => {
  test('the field is named, and nothing changes', async () => {
    const before = (await call(people().owner, 'GET', 'overview')).body
    const many = (n: number) => Array.from({ length: n }, (_, i) => `b${i}`)
    const set = `repositories/${alpha}`
    const wrong: Array<[string, string, unknown, string]> = [
      ['PUT', set, { drafts: true }, 'isOn'], ['PUT', set, { isOn: true, drafts: 'yes' }, 'drafts'], ['PUT', set, { isOn: true, branches: 'main' }, 'branches'], ['PUT', set, { isOn: true, branches: [''] }, 'branches'], ['PUT', set, { isOn: true, branches: ['a\nb'] }, 'branches'],
      ['PUT', set, { isOn: true, branches: ['x'.repeat(201)] }, 'branches'], ['PUT', set, { isOn: true, branches: many(51) }, 'branches'], ['PUT', set, { isOn: true, authors: many(101) }, 'authors'], ['PUT', set, { isOn: true, pathsNot: ['\ud800'] }, 'pathsNot'],
      ['PUT', set, { isOn: true, strictness: 'all' }, 'strictness'], ['PUT', set, { isOn: true, language: 'German' }, 'language'], ['PUT', set, { isOn: true, holdsMerge: 1 }, 'holdsMerge'],
      ['PUT', set, { isOn: true, limitPrUsd: 0 }, 'limitPrUsd'], ['PUT', set, { isOn: true, limitDayUsd: -1 }, 'limitDayUsd'], ['PUT', set, { isOn: true, limitMonthUsd: 1.005 }, 'limitMonthUsd'], ['PUT', set, { isOn: true, limitMonthUsd: 100_001 }, 'limitMonthUsd'], ['PUT', set, { isOn: true, limitMonthUsd: '5' }, 'limitMonthUsd'],
      ['PUT', set, { isOn: true, version: -1 }, 'version'], ['PUT', set, { isOn: true, limitYearUsd: 5 }, 'limitYearUsd'],
      ['GET', 'overview?month=2026-13', undefined, 'month'], ['GET', 'overview?month=12', undefined, 'month'], ['GET', 'overview?more=1', undefined, 'more'],
      ['GET', 'numbers.csv', undefined, 'from'], ['GET', 'numbers.csv?from=2026-01', undefined, 'to'], ['GET', 'numbers.csv?from=2026-02&to=2026-01', undefined, 'to'], ['GET', 'numbers.csv?from=2025-01&to=2026-02', undefined, 'to'], ['GET', 'numbers.csv?from=2026-01&to=2026-01&separator=tab', undefined, 'separator'],
      ['POST', 'missed', { repositoryId: 'x' }, 'repositoryId'], ['POST', 'missed', { all: true }, 'all'],
      ['GET', 'repositories/x/rules', undefined, 'repositoryId'],
      ['POST', `${set}/rules/lines`, {}, 'kind'], ['POST', `${set}/rules/lines`, { kind: 'long function' }, 'line'], ['POST', `${set}/rules/lines`, { kind: 'long function', line: ' ' }, 'line'], ['POST', `${set}/rules/lines`, { kind: 'long function', line: 'a\nb' }, 'line'],
      ['POST', `${set}/rules/lines`, { kind: 'long function', line: 'x'.repeat(501) }, 'line'], ['POST', `${set}/rules/lines`, { kind: 'long function', line: 'a', path: 'src/x.ts' }, 'path'],
      ['PATCH', `${set}/kinds`, { kind: 'long function' }, 'state'], ['PATCH', `${set}/kinds`, { kind: 'long function', state: 'asked' }, 'state'], ['PATCH', `${set}/kinds`, { state: 'later' }, 'kind'],
    ]
    for (const [method, rest, body, field] of wrong) {
      const res = await call(people().owner, method, rest, body)
      expect([method, rest, body, res.status, res.text.includes(field)]).toEqual([method, rest, body, 400, true])
    }
    const { owner } = people()
    const raw = (method: string, rest: string, body: string, type = 'application/json') => world.w.fetch(`http://localhost:8080${path(rest)}`, { method, headers: { cookie: owner.cookie, origin: 'http://localhost:8080', 'x-csrf-token': owner.csrfToken, 'content-type': type }, body })
    for (const [method, rest] of writes()) {
      expect([400, 422]).toContain((await raw(method, rest, '{"isOn": tr')).status)
      expect([400, 413]).toContain((await raw(method, rest, JSON.stringify({ more: 'x'.repeat(2_000_000) }))).status)
      expect([400, 415]).toContain((await raw(method, rest, 'isOn=true', 'application/x-www-form-urlencoded')).status)
    }
    expect((await call(people().owner, 'GET', 'overview')).body).toEqual(before)
  })
})

describe('the numbers', () => {
  test('for each repository and month: pull requests, findings, what was repaired and closed, and what it cost', async () => {
    const [now, old] = [month(), monthBefore()]
    // one pull request with two commits, one with one, one that was left out
    await review(alpha, 1, inMonth(now), { findings: [['must', 'solved'], ['must', 'open'], ['note', 'closed']] })
    await review(alpha, 1, inMonth(now, 2), { findings: [['should', 'open']] })
    await review(alpha, 2, inMonth(now), { findings: [['should', 'closed']] })
    await review(alpha, 3, inMonth(now), { status: 'skipped', reason: 'repository_month_limit', costUsd: 0 })
    await review(beta, 1, inMonth(old, 20), { findings: [['must', 'solved']] })
    // the last moment of the month before is not in this one
    await review(alpha, 9, new Date(inMonth(now, 1, 0).getTime() - 1))
    const get = async (m?: string) => (await call(people().admin, 'GET', `overview${m ? `?month=${m}` : ''}`)).body as { month: string; since: string; repositories: Array<{ repositoryId: string; numbers: Record<string, number> }> }
    const numbers = (o: Awaited<ReturnType<typeof get>>, id: string) => o.repositories.find((r) => r.repositoryId === id)!.numbers
    const one = await get()
    expect([one.month, one.since]).toEqual([now, old])
    expect(numbers(one, alpha)).toEqual({ pullRequests: 2, must: 2, should: 2, note: 1, solved: 1, closed: 2, mustSolved: 1, costUsd: 0 })
    expect(numbers(one, beta)).toEqual({ pullRequests: 0, must: 0, should: 0, note: 0, solved: 0, closed: 0, mustSolved: 0, costUsd: 0 })
    const two = await get(old)
    expect([numbers(two, alpha).pullRequests, numbers(two, beta)]).toEqual([1, { pullRequests: 1, must: 1, should: 0, note: 0, solved: 1, closed: 0, mustSolved: 1, costUsd: 0 }])
  })

  test('the cost on the page, in the file and in Usage and plan are the same to the millionth', async () => {
    const now = month()
    const at = (day: number, hour = 9) => inMonth(now, Math.min(day, new Date(world.w.clock.now).getUTCDate()), hour)
    // a repository whose workspace was made again, another repository, and a workspace of a person that is none of the reviews
    const mine = [await workspace('r1', [alpha], [], 'review_agent'), await workspace('r2', [alpha], [], 'review_agent'), await workspace('r3', [beta], [], 'review_agent')]
    const chat = await workspace('chat', [alpha], [[people().owner, 'owner']])
    for (const [i, repositoryId] of [alpha, alpha, beta].entries()) await world.w.t.admin`insert into review_workspaces (org_id, workspace_id, repository_id, created_at) values (${world.A}, ${mine[i]!}, ${repositoryId}, now())`
    for (const [ws, usd, day] of [[mine[0]!, 123_456, 1], [mine[0]!, 7, 1], [mine[1]!, 340_001, 3], [mine[2]!, 1_999_999, 2], [chat, 5_000_000, 1]] as const) await used(ws, usd, at(day))
    const page = (await call(people().admin, 'GET', 'overview')).body.repositories as Array<{ repositoryId: string; numbers: { costUsd: number }; spentMonthUsd: number }>
    const cost = Object.fromEntries(page.map((r) => [r.repositoryId, Math.round(r.numbers.costUsd * 1e6)]))
    const [from, to] = [`${now}-01`, new Date(world.w.clock.now).toISOString().slice(0, 10)]
    const plan = await world.w.call(people().admin, 'GET', `/api/v1/orgs/${world.A}/usage/daily?meter=ai.cost_estimate_microusd&groupBy=workspace&from=${from}&to=${to}`)
    expect(plan.status).toBe(200)
    const series = Object.fromEntries((plan.body.series as Array<{ key: string; points: Array<{ quantity: number }> }>).map((s) => [s.key, s.points.reduce((a, p) => a + p.quantity, 0)]))
    expect(cost[alpha]! - (series[mine[0]!]! + series[mine[1]!]!)).toBe(0)
    expect(cost[beta]! - series[mine[2]!]!).toBe(0)
    expect(page.map((r) => Math.round(r.spentMonthUsd * 1e6)).sort()).toEqual(Object.values(cost).sort())
    const file = (await call(people().admin, 'GET', `numbers.csv?from=${now}&to=${now}`)).text
    expect(file.trim().split(/\r?\n/).slice(1).map((l) => [l.split(',')[1]!, l.split(',')[8]!])).toEqual([[REPO, '0.463464'], [PUBLIC_REPO, '1.999999']])
    // the workspace is deleted, and with it nothing of the numbers
    await world.w.t.admin`update workspaces set state = 'deleted', desired_state = 'deleted' where id = any(${`{${mine.join(',')}}`}::uuid[])`
    expect(((await call(people().admin, 'GET', 'overview')).body.repositories as typeof page).map((r) => Math.round(r.numbers.costUsd * 1e6)).sort()).toEqual(Object.values(cost).sort())
  })

  test('a review of the service counts for its repository', async () => {
    const pr = await world.open({ 'src/counted.ts': 'export const counted = 1\n' })
    await world.settle()
    const { workspaceId } = (await world.rows(pr))[0]!
    await used(workspaceId!, 20_000, new Date(world.w.clock.now))
    const page = (await call(people().admin, 'GET', 'overview')).body.repositories as Array<{ repositoryId: string; numbers: { costUsd: number; pullRequests: number }; spentMonthUsd: number; spentDayUsd: number }>
    expect(page.find((r) => r.repositoryId === alpha)).toMatchObject({ numbers: { costUsd: 0.02, pullRequests: 1 }, spentMonthUsd: 0.02, spentDayUsd: 0.02 })
  })

  test('the file: for a program and for a spreadsheet, with a name that no spreadsheet runs, and the export stands in the audit log', async () => {
    const [now, old] = [month(), monthBefore()]
    await world.w.t.admin`update repositories set full_name = '=1+2/<b>ä,"x"' where id = ${beta}`
    try {
      await review(beta, 1, inMonth(now), { findings: [['must', 'open']] })
      await review(alpha, 1, inMonth(old))
      const plain = await call(people().admin, 'GET', `numbers.csv?from=${old}&to=${now}`)
      expect(plain.headers.get('content-type')).toContain('text/csv')
      expect(plain.headers.get('content-disposition')).toMatch(new RegExp(`^attachment; filename="[a-z0-9-]+-reviews-${old}-${now}\\.csv"$`))
      const lines = plain.text.trim().split(/\r?\n/)
      expect(lines[0]).toBe('month,repository,pull_requests,must_be_fixed,should_be_fixed,notes,repaired,closed_as_no_problem,cost_usd,cost_usd_for_each_pull_request')
      expect(lines[1]).toBe(`${old},${REPO},1,0,0,0,0,0,0.000000,0.000000`)
      expect(lines).toHaveLength(3)
      expect(lines[2]).not.toContain(',"=1')
      expect(lines[2]).toContain('1+2/<b>ä,""x""')
      const sheet = await call(people().admin, 'GET', `numbers.csv?from=${old}&to=${now}&separator=semicolon`)
      expect(sheet.text).toContain('"0,000000";"0,000000"')
      expect((await audits('review.numbers_exported')).at(-1)).toMatchObject({ type: 'user', id: people().admin.userId, details: { from: old, to: now, rows: 2 } })
    } finally {
      await world.w.t.admin`update repositories set full_name = ${PUBLIC_REPO} where id = ${beta}`
    }
  })
})

describe('the rules and the lines for them', () => {
  const rules = async (who = people().viewer, id = alpha) => (await call(who, 'GET', `repositories/${id}/rules`)).body as { branch: string; commit: string | null; problem: string | null; files: Array<{ path: string; state: string; text: string | null }>; kinds: Array<Record<string, unknown> & { kind: string; state: string; line: string; closed: number; pullRequest: { number: number } | null }> }
  const add = (kindName: string, line: string, who = people().editor) => call(who, 'POST', `repositories/${alpha}/rules/lines`, { kind: kindName, line })
  const ofBranch = (branch: string, file = 'REVIEW.md') => new TextDecoder().decode(Bun.spawnSync(['git', '--git-dir', world.gh.state.gitDir(REPO), 'show', `${branch}:${file}`]).stdout)

  test('nothing there yet: the page says so, and the first line makes the file, in a pull request that a person merges', async () => {
    expect(await rules()).toMatchObject({ branch: 'main', commit: expect.stringMatching(/^[0-9a-f]{40}$/), problem: null, files: [], kinds: [{ kind: 'long function', state: 'proposed', line: 'No finding for “long function”.', pullRequest: null }] })
    // the ones of the tests before
    for (const p of world.gh.state.pulls.filter((x) => x.repo === REPO && x.head.startsWith('nexgile/review-rules') && x.state === 'open')) await world.dev(`${REPO}/${p.number}/close`)
    const pulls = () => world.gh.state.pulls.filter((p) => p.repo === REPO && p.head.startsWith('nexgile/review-rules') && p.state === 'open' && !p.merged)
    // twice at the same moment: one pull request
    const both = await Promise.all([add('long function', 'Long functions are fine in `tools/`.'), add('long function', 'Long functions are fine in `tools/`.', people().admin)])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    expect(both.find((r) => r.status === 409)!.body.error.details).toMatchObject({ reason: 'asked', number: pulls()[0]!.number })
    expect(pulls()).toHaveLength(1)
    const [pr] = pulls()
    expect(both.find((r) => r.status === 200)!.body).toMatchObject({ kind: 'long function', state: 'asked', line: 'Long functions are fine in `tools/`.', pullRequest: { number: pr!.number, url: `${world.gh.webUrl}/${REPO}/pull/${pr!.number}` } })
    // the next one joins it
    await kind(alpha, 'missing comment')
    expect((await add('missing comment', '- Comments are not needed.')).body.pullRequest.number).toBe(pr!.number)
    expect(pulls()).toHaveLength(1)
    // the branch of the one that was closed is left alone
    expect(pr!.head).toBe('nexgile/review-rules-2')
    expect(ofBranch(pr!.head)).toBe('# Rules for reviews\n\n## Not a problem here\n\n- Long functions are fine in `tools/`.\n- Comments are not needed.\n')
    // main has nothing of it until somebody merges
    expect((await rules()).files).toEqual([])
    expect((await audits('review.rule_added')).slice(-2).map((e) => [e.id, e.details])).toEqual([[expect.any(String), { pr_number: pr!.number }], [people().editor.userId, { pr_number: pr!.number }]])
    await world.dev(`${REPO}/${pr!.number}/merge`)
    await world.settle()
    expect((await rules()).files).toEqual([{ path: 'REVIEW.md', state: 'read', text: expect.stringContaining('- Comments are not needed.') }])
    // a line that stands there already needs no pull request
    await kind(alpha, 'no comment')
    expect((await add('no comment', 'comments are  NOT needed.')).body).toMatchObject({ state: 'asked', pullRequest: null })
  })

  test('GitHub refuses, is away, or the branch moves: one sentence, and the line is still proposed', async () => {
    for (const [status, reason] of [[403, 'access_lost'], [500, 'unavailable']] as const) {
      await kind(alpha, 'long function')
      world.gh.fault({ method: 'POST', path: /\/git\/commits/, status, times: 10, body: { message: 'no' } })
      const res = await add('long function', 'Long functions are good.')
      expect([res.status, res.body.error.details.reason]).toEqual([409, reason])
      expect(res.body.error.message).toMatch(/^The code host /)
      world.gh.clearFaults()
      expect((await rules()).kinds.map((k) => k.state)).toEqual(['proposed'])
    }
    // what was read is shown while the code host is away
    world.gh.fault({ method: 'GET', path: /\/branches\/main/, status: 503, times: 10, body: {} })
    const away = await rules()
    expect([away.problem, away.files.length]).toEqual(['unavailable', 1])
  })

  test('a line can be put off, and a kind is written again when somebody says so; what nobody proposed is not there', async () => {
    const set = (state: string, k = 'long function', who = people().editor) => call(who, 'PATCH', `repositories/${alpha}/kinds`, { kind: k, state })
    expect((await set('later')).body).toMatchObject({ kind: 'long function', state: 'later', pullRequest: null })
    expect((await Promise.all([set('again'), set('again')])).map((r) => [r.status, r.body.state])).toEqual([[200, 'again'], [200, 'again']])
    const late = await set('later')
    expect([late.status, late.body.error.details]).toMatchObject([409, { reason: 'decided', state: 'again' }])
    expect((await set('again', 'nothing of this kind')).status).toBe(404)
    expect((await add('long function', 'Too late.')).status).toBe(404)
    expect((await audits('review.kind_changed')).map((e) => [e.id, e.details.state]).slice(-2)).toEqual([[people().editor.userId, 'later'], [people().editor.userId, 'again']])
  })
})
