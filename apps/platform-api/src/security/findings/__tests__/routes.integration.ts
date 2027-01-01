/**
 * The routes of the list of security findings (SCN-1): what each role, a token and another organisation may do, wrong bodies, two at once, states,
 * who looks after one, how bad it is, groups, numbers, settings, and what a person sees who may not open a repository.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { CODE_FINDING_ROUTES, type CodeFinding, type CodeFindingNumbers, type CodeFindingRow } from '@nexgile/platform-client'
import { callWith, mintToken } from '../../../../test/helpers/api-tokens.ts'
import { changeFlag } from '../../../flags/store.ts'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import { DAY, findingsWorld, type FindingsWorld, SONAR } from './world.ts'

setDefaultTimeout(60_000)

let f: FindingsWorld
const P = () => f.ctx.members.A
const at = (path: string, org = f.org) => `/api/v1/orgs/${org}/security${path}`
const ask = (who: Person | null, method: string, path: string, body?: unknown, org = f.org): Promise<Answer> => f.w.call(who, method, at(path, org), body)
const list = async (who: Person, query = ''): Promise<{ items: CodeFindingRow[]; nextCursor: string | null; total: number }> => {
  const answer = await ask(who, 'GET', `/findings${query}`)
  expect([answer.status, answer.text.slice(0, 200)]).toEqual([200, answer.text.slice(0, 200)])
  return answer.body
}
const inRepository = (query = '') => `?repositoryId=${f.repository}${query}`
const get = async (id: string, who = P().editor): Promise<CodeFinding> => (await ask(who, 'GET', `/findings/${id}`)).body
const say = (who: Person, findings: Array<{ id: string; version: number }>, state: string, more: object = {}) => ask(who, 'POST', '/findings/state', { findings: findings.map(({ id, version }) => ({ id, version })), state, ...more })
const audits = async (id: string) => [...(await f.w.t.admin`select action, actor_type as "actorType", actor_id as "actorId", details from audit_events where org_id = ${f.org} and target_id = ${id} order by id`)]
const dayOf = (days: number) => new Date(f.w.clock.now + days * DAY).toISOString().slice(0, 10)

const SQL = { cwe: [89], title: 'The search puts what a person types into the SQL', path: 'src/search.ts', startLine: 31, severity: 'high' as const, description: 'The text of the person ends the query.', steps: ['Somebody types a quote', 'The rest is a query of theirs'], proposal: 'Give the text as a parameter.' }
const XSS = { cwe: [79], title: 'The note is shown as HTML', path: 'src/note.tsx', startLine: 8, severity: 'medium' as const }
const KEY = { cwe: [798], title: 'A key stands in the code', path: 'src/pay.ts', startLine: 2, severity: 'critical' as const }

beforeAll(async () => {
  f = await findingsWorld('findings-routes')
})
afterAll(() => f?.close())
beforeEach(async () => {
  await f.anew()
  // the limits of a minute are of another test
  f.after(61_000)
})

/** One finding, and its row. */
async function one(finding = SQL as Parameters<FindingsWorld['take']>[0][number]): Promise<CodeFindingRow> {
  await f.take([finding])
  return (await list(P().editor, inRepository())).items[0]!
}

describe('who may do what', () => {
  /** Each route with a request that is right. */
  const requests = async () => {
    const { id, version } = await one()
    return {
      'security.findings.list': ['GET', '/findings'],
      'security.findings.get': ['GET', `/findings/${id}`],
      'security.findings.state': ['POST', '/findings/state', { findings: [{ id, version }], state: 'confirmed' }],
      'security.findings.assign': ['PUT', `/findings/${id}/assignee`, { userId: null, version }],
      'security.findings.severity': ['PUT', `/findings/${id}/severity`, { severity: 'high', version }],
      'security.repairs.start': ['POST', '/repairs', { findings: [{ id, version }] }],
      'security.groups.list': ['GET', '/groups?by=alike'],
      'security.numbers.get': ['GET', '/numbers'],
      'security.file.get': ['GET', '/file?format=csv'],
      'security.file.take': ['POST', `/file?repositoryId=${f.repository}`, { version: '2.1.0', runs: [] }],
      'security.settings.get': ['GET', '/settings'],
      'security.settings.set': ['PUT', '/settings', { acceptNeedsAdmin: false, tellFrom: 'high', version: 0 }],
    } satisfies Record<keyof typeof CODE_FINDING_ROUTES, [string, string, unknown?]>
  }
  const CHANGES = ['security.findings.state', 'security.findings.assign', 'security.findings.severity', 'security.file.take', 'security.repairs.start']

  test('every route: all read, a Viewer changes nothing, only Owner and Admin the settings', async () => {
    const all = await requests()
    // the repair is about a version that is over by then: who may start one hears that (repair.integration.ts starts them)
    for (const [id, [method, path, body]] of Object.entries(all)) {
      const got = Object.fromEntries(await Promise.all((['viewer', 'editor', 'admin', 'owner'] as const).map(async (role) => [role, (await ask(P()[role], method, path, body)).status])))
      const may = id === 'security.settings.set' ? ['admin', 'owner'] : CHANGES.includes(id) ? ['editor', 'admin', 'owner'] : ['viewer', 'editor', 'admin', 'owner']
      expect({ id, ...got }).toEqual({ id, ...Object.fromEntries((['viewer', 'editor', 'admin', 'owner'] as const).map((role) => [role, may.includes(role) ? (id === 'security.repairs.start' ? 409 : 200) : 403])) } as typeof got & { id: string })
      expect([id, (await ask(null, method, path, body)).status]).toEqual([id, 401])
      const other = await ask(f.ctx.members.B.owner, method, path, body)
      expect([id, other.status, other.text.includes(f.repository)]).toEqual([id, 404, false])
    }
  })

  test('the numbers of the other organisation do not open anything there either', async () => {
    const { id, version } = await one()
    const theirs = f.ctx.orgB.id
    const owner = f.ctx.members.B.owner
    expect((await ask(owner, 'GET', `/findings/${id}`, undefined, theirs)).status).toBe(404)
    expect((await ask(owner, 'POST', '/findings/state', { findings: [{ id, version }], state: 'repaired' }, theirs)).status).toBe(404)
    expect((await ask(owner, 'PUT', `/findings/${id}/severity`, { severity: 'low', version }, theirs)).status).toBe(404)
    expect((await ask(owner, 'POST', `/file?repositoryId=${f.repository}`, { version: '2.1.0', runs: [] }, theirs)).status).toBe(404)
    expect((await ask(owner, 'GET', `/findings?repositoryId=${f.repository}&state=all`, undefined, theirs)).body).toMatchObject({ items: [], total: 0 })
    expect(await get(id)).toMatchObject({ state: 'new', severity: 'high', version })
  })

  test('tokens: by their right and their role; one without the right is told its name', async () => {
    const { id, version } = await one()
    const [reads, writes, service, others] = await Promise.all([
      mintToken(f.w, f.org, P().editor, ['security:read']), mintToken(f.w, f.org, P().editor, ['security:write']), mintToken(f.w, f.org, P().owner, ['security:read', 'security:write'], { service: 'editor' }),
      mintToken(f.w, f.org, P().editor, ['repos:read']),
    ])
    expect((await callWith(f.w, reads, 'GET', at('/findings'))).status).toBe(200)
    const refused = await callWith(f.w, reads, 'POST', at('/findings/state'), { findings: [{ id, version }], state: 'confirmed' })
    expect([refused.status, refused.text.includes('security:write')]).toEqual([403, true])
    const none = await callWith(f.w, others, 'GET', at('/findings'))
    expect([none.status, none.text.includes('security:read')]).toEqual([403, true])
    expect((await callWith(f.w, writes, 'POST', at('/findings/state'), { findings: [{ id, version }], state: 'confirmed' })).status).toBe(200)
    expect((await callWith(f.w, service, 'POST', at('/findings/state'), { findings: [{ id, version: version + 1 }], state: 'new' })).status).toBe(200)
    // the settings are for a person who is signed in
    expect((await callWith(f.w, service, 'PUT', at('/settings'), { acceptNeedsAdmin: true, tellFrom: 'high', version: 0 })).status).toBeGreaterThanOrEqual(401)
    expect(await audits(id)).toEqual([
      { action: 'security.finding_state_changed', actorType: 'api_token', actorId: writes.id, details: { repositoryId: f.repository, from: 'new', to: 'confirmed' } },
      { action: 'security.finding_state_changed', actorType: 'api_token', actorId: service.id, details: { repositoryId: f.repository, from: 'confirmed', to: 'new' } },
    ])
    const { events } = await get(id)
    // a token of a person says who; one of nobody does not
    expect(events.filter((e) => e.what === 'state').map((e) => e.by?.userId ?? null)).toEqual([null, P().editor.userId])
  })

  test('somebody who left the organisation, or became a Viewer in the middle', async () => {
    const { id, version } = await one()
    const token = await mintToken(f.w, f.org, P().editor, ['security:write'])
    await f.w.t.admin`update memberships set role = 'viewer' where org_id = ${f.org} and user_id = ${P().editor.userId}`
    try {
      expect((await say(P().editor, [{ id, version }], 'confirmed')).status).toBe(403)
      expect((await callWith(f.w, token, 'POST', at('/findings/state'), { findings: [{ id, version }], state: 'confirmed' })).status).toBe(403)
    } finally {
      await f.w.t.admin`update memberships set role = 'editor' where org_id = ${f.org} and user_id = ${P().editor.userId}`
    }
    expect((await get(id)).state).toBe('new')
  })

  test('wrong bodies: 400 with the field, and nothing changed', async () => {
    const { id, version } = await one()
    const wrong: Array<[string, string, unknown, string]> = [
      ['POST', '/findings/state', undefined, 'body'],
      ['POST', '/findings/state', {}, 'findings'],
      ['POST', '/findings/state', { findings: [], state: 'confirmed' }, 'findings'],
      ['POST', '/findings/state', { findings: [{ id, version }, { id, version }], state: 'confirmed' }, 'findings'],
      ['POST', '/findings/state', { findings: [{ id, version }], state: 'in_repair' }, 'state'],
      ['POST', '/findings/state', { findings: [{ id, version }], state: 'not_a_problem' }, 'reason'],
      ['POST', '/findings/state', { findings: [{ id, version }], state: 'not_a_problem', reason: '   ' }, 'reason'],
      ['POST', '/findings/state', { findings: [{ id, version }], state: 'not_a_problem', reason: 'x'.repeat(2_001) }, 'reason'],
      ['POST', '/findings/state', { findings: [{ id, version }], state: 'accepted', reason: 'later' }, 'until'],
      ['POST', '/findings/state', { findings: [{ id, version }], state: 'accepted', reason: 'later', until: dayOf(-2) }, 'until'],
      ['POST', '/findings/state', { findings: [{ id, version }], state: 'accepted', reason: 'later', until: dayOf(400) }, 'until'],
      ['POST', '/findings/state', { findings: [{ id, version }], state: 'accepted', reason: 'later', until: '2027-02-31' }, 'until'],
      ['POST', '/findings/state', { findings: [{ id, version }], state: 'accepted', reason: 'later', until: dayOf(3), timeZone: 'Mars/Base' }, 'timeZone'],
      ['POST', '/findings/state', { findings: [{ id, version }], state: 'confirmed', until: dayOf(3) }, 'until'],
      ['POST', '/findings/state', { findings: [{ id, version }], state: 'confirmed', force: true }, 'force'],
      ['PUT', `/findings/${id}/assignee`, { userId: 'somebody', version }, 'userId'],
      ['PUT', `/findings/${id}/assignee`, { userId: f.ctx.members.B.owner.userId, version }, 'userId'],
      ['PUT', `/findings/${id}/assignee`, { userId: P().viewer.userId, version }, 'userId'],
      ['PUT', `/findings/${id}/assignee`, { userId: null }, 'version'],
      ['PUT', `/findings/${id}/severity`, { severity: 'awful', version }, 'severity'],
      ['PUT', '/settings', { acceptNeedsAdmin: 'yes', tellFrom: 'high', version: 0 }, 'acceptNeedsAdmin'],
      ['GET', '/findings?severity=awful', undefined, 'severity'],
      ['GET', '/findings?limit=0', undefined, 'limit'],
      ['GET', '/findings?cursor=nonsense', undefined, 'cursor'],
      ['GET', '/groups', undefined, 'by'],
      ['GET', '/file?format=pdf', undefined, 'format'],
    ]
    for (const [method, path, body, field] of wrong) {
      const answer = await ask(P().owner, method, path, body)
      expect([method, path, JSON.stringify(body)?.slice(0, 160), answer.status, answer.text.includes(field)]).toEqual([method, path, JSON.stringify(body)?.slice(0, 160), 400, true])
    }
    expect(await get(id)).toMatchObject({ state: 'new', severity: 'high', version, assignee: null })
    expect(await audits(id)).toEqual([])
  })

  test('the switch off: no route is there, and nothing comes in', async () => {
    await one()
    const { id, version } = (await list(P().editor, inRepository())).items[0]!
    const setFlag = async (rule: { enabled: boolean }) => {
      await changeFlag(f.w.t.db, 'cloud.findings', () => rule, { audit: f.w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'A test of the list of findings' })
      await f.w.deps.flags.refresh()
    }
    await setFlag({ enabled: false })
    try {
      for (const [method, path, body] of [['GET', '/findings'], ['GET', `/findings/${id}`], ['GET', '/numbers'], ['GET', '/settings'], ['GET', '/file?format=csv'], ['POST', '/findings/state', { findings: [{ id, version }], state: 'confirmed' }], ['POST', `/file?repositoryId=${f.repository}`, { version: '2.1.0', runs: [] }]] as const) {
        const answer = await ask(P().owner, method, path, body)
        expect([path, answer.status, answer.body.error?.code]).toEqual([path, 403, 'feature_disabled'])
      }
    } finally {
      await setFlag({ enabled: true })
    }
    expect((await get(id)).state).toBe('new')
  })
})

describe('the list', () => {
  test('the worst first, and the newest of these; the open ones, unless others are asked for', async () => {
    await f.take([SQL, XSS, KEY])
    f.after(1_000)
    await f.take([{ ...XSS, path: 'src/other.tsx' }], { whole: null })
    const { items, total } = await list(P().viewer, inRepository())
    expect([items.map((i) => [i.severity, i.path]), total]).toEqual([[['critical', 'src/pay.ts'], ['high', 'src/search.ts'], ['medium', 'src/other.tsx'], ['medium', 'src/note.tsx']], 4])
    await say(P().editor, [items[1]!], 'not_a_problem', { reason: 'The text is checked before.' })
    expect((await list(P().viewer, inRepository())).total).toBe(3)
    expect((await list(P().viewer, inRepository('&state=not_a_problem'))).items.map((i) => i.path)).toEqual(['src/search.ts'])
    expect((await list(P().viewer, inRepository('&state=all'))).total).toBe(4)
  })

  test('page by page without a gap, also when a finding comes in between', async () => {
    await f.take(Array.from({ length: 25 }, (_, i) => ({ ...SQL, path: `src/f${i}.ts`, severity: (['critical', 'high', 'medium'] as const)[i % 3]! })))
    const seen: string[] = []
    let cursor: string | null = null
    do {
      const page = await list(P().viewer, inRepository(`&limit=7${cursor ? `&cursor=${cursor}` : ''}`))
      seen.push(...page.items.map((i) => i.id))
      cursor = page.nextCursor
      if (seen.length === 7) await f.take([{ ...KEY, path: 'src/later.ts' }], { whole: null })
    } while (cursor)
    expect([seen.length, new Set(seen).size]).toEqual([25, 25])
  })

  test('filters: words, CWE, file, package, repository, kind, source, area, whose it is', async () => {
    await f.take([SQL, KEY, { title: 'A% known_weakness', path: 'package-lock.json', severity: 'low', dependency: { ecosystem: 'npm', name: 'left-pad', version: '1.0.0', fixedIn: '1.0.1' }, advisories: ['CVE-2026-1234'] }])
    await f.take([XSS], { source: SONAR })
    const of = async (query: string) => (await list(P().editor, inRepository(`&${query}`))).items.map((i) => i.path).sort()
    expect(await of('query=SEARCH')).toEqual(['src/search.ts'])
    expect(await of('query=cwe-89')).toEqual(['src/search.ts'])
    expect(await of('query=CWE%208')).toEqual([])
    expect(await of('query=cve-2026-1234')).toEqual(['package-lock.json'])
    expect(await of('query=LEFT-PAD')).toEqual(['package-lock.json'])
    // these signs mean something to a database
    expect(await of('query=%25')).toEqual(['package-lock.json'])
    expect(await of('query=known_weak')).toEqual(['package-lock.json'])
    expect(await of('query=%27%3B%20drop%20table')).toEqual([])
    expect(await of('kind=secret_in_code')).toEqual(['src/pay.ts'])
    expect(await of('severity=low')).toEqual(['package-lock.json'])
    expect(await of('source=scanner')).toEqual(['src/note.tsx'])
    expect(await of('area=speed')).toEqual([])
    expect(await of('group=package:npm:left-pad')).toEqual(['package-lock.json'])
    const { id, version } = (await list(P().editor, inRepository('&kind=secret_in_code'))).items[0]!
    await ask(P().editor, 'PUT', `/findings/${id}/assignee`, { userId: P().editor.userId, version })
    expect(await of('assignee=me')).toEqual(['src/pay.ts'])
    expect(await of('assignee=nobody')).toEqual(['package-lock.json', 'src/note.tsx', 'src/search.ts'])
    expect((await list(P().viewer, inRepository('&assignee=me'))).total).toBe(0)
  })

  test('names with signs of every kind come back as they were typed', async () => {
    const title = `<b>Größe</b> 🧨 مرحبا ${'x'.repeat(170)}`
    await f.take([{ ...SQL, title, path: 'src/größe/<b>&"\'.ts' }])
    expect((await list(P().viewer, inRepository())).items[0]).toMatchObject({ title, path: 'src/größe/<b>&"\'.ts' })
  })
})

describe('one finding', () => {
  test('everything about it: the reason, the steps, where it was seen, its history, the others like it', async () => {
    await f.take([SQL, { ...SQL, path: 'src/other.ts' }, XSS])
    await f.take([{ ...SQL, rule: 'S3649', url: 'https://sonar.example.test/issue/1' }], { source: SONAR, branch: 'feature/a', commit: 'b'.repeat(40) })
    const row = (await list(P().viewer, inRepository('&query=search.ts'))).items[0]!
    expect(row).toMatchObject({ kind: 'sql_injection', cwe: [89], foundBy: [{ kind: 'own_scan', name: '' }, { kind: 'scanner', name: 'SonarQube' }] })
    const finding = await get(row.id)
    expect(finding).toMatchObject({
      description: SQL.description, steps: SQL.steps, proposal: SQL.proposal, groupKey: 'security:sql_injection', mayAccept: true, version: 1,
      places: [{ branch: 'main', isDefaultBranch: true, goneAt: null }, { branch: 'feature/a', isDefaultBranch: false, rule: 'S3649', url: 'https://sonar.example.test/issue/1', commit: 'b'.repeat(40) }],
    })
    expect([finding.similar.total > 0, finding.similar.items.every((other) => other.kind === 'sql_injection' && other.id !== row.id)]).toEqual([true, true])
    expect(finding.fileUrl).toMatch(new RegExp(`^https://github\\.com/acme/shop-\\d+/blob/${'a'.repeat(40)}/src/search\\.ts#L31$`))
    expect(finding.events.map((e) => [e.what, e.source?.kind, e.branch])).toEqual([['seen_by', 'scanner', 'feature/a'], ['opened', 'own_scan', 'main']])
    expect((await ask(P().viewer, 'GET', `/findings/${Bun.randomUUIDv7()}`)).status).toBe(404)
    expect((await ask(P().viewer, 'GET', '/findings/nonsense')).status).toBe(400)
  })
})

describe('what people say', () => {
  test('confirmed, no problem with a reason, open again, repaired: each with who said it', async () => {
    const { id, version } = await one()
    const confirmed = await say(P().editor, [{ id, version }], 'confirmed')
    expect(confirmed.body.items).toMatchObject([{ id, state: 'confirmed', version: 2 }])
    expect((await say(P().admin, [{ id, version: 2 }], 'not_a_problem', { reason: '  The text is checked before.  ' })).body.items).toMatchObject([{ state: 'not_a_problem', version: 3 }])
    expect(await get(id)).toMatchObject({ stateReason: 'The text is checked before.', stateBy: { userId: P().admin.userId } })
    // a source that finds it again changes nothing
    f.after(DAY)
    expect(await f.take([SQL])).toMatchObject({ added: 0, back: 0, quiet: 1 })
    expect((await say(P().editor, [{ id, version: 3 }], 'new')).body.items).toMatchObject([{ state: 'new', version: 4 }])
    expect((await say(P().editor, [{ id, version: 4 }], 'repaired')).body.items).toMatchObject([{ state: 'repaired', version: 5 }])
    expect((await get(id)).places).toMatchObject([{ goneWhy: 'taken_out' }])
    const { events, stateReason } = await get(id)
    expect([stateReason, events.filter((e) => e.what === 'state').map((e) => [e.from, e.to, e.by?.userId, e.reason])]).toEqual([
      null,
      [
        ['new', 'repaired', P().editor.userId, null], ['not_a_problem', 'new', P().editor.userId, null], ['confirmed', 'not_a_problem', P().admin.userId, 'The text is checked before.'], ['new', 'confirmed', P().editor.userId, null],
      ],
    ])
    // the audit log says that, and not why
    expect((await audits(id)).map((a) => [a.action, a.details.from, a.details.to])).toEqual([
      ['security.finding_state_changed', 'new', 'confirmed'], ['security.finding_state_changed', 'confirmed', 'not_a_problem'], ['security.finding_state_changed', 'not_a_problem', 'new'], ['security.finding_state_changed', 'new', 'repaired'],
    ])
    expect(JSON.stringify(await audits(id))).not.toContain('checked before')
    // whoever quotes a key of the code in the reason leaves only its first signs
    const key = ['AKIA', 'QWERTYUIOPASDFGH'].join('')
    const quoted = await say(P().editor, [{ id, version: 5 }], 'not_a_problem', { reason: `The key ${key} is made up.` })
    expect([quoted.status, (await get(id)).stateReason]).toEqual([200, 'The key AKIA… is made up.'])
    expect((await say(P().editor, [{ id, version: 5 }], 'not_a_problem', { reason: `The key ${key} is made up.` })).body.items).toMatchObject([{ version: 6 }])
  })

  test('somebody says that it is repaired, and the next search still sees it: open again, and with the state it had', async () => {
    const { id, version } = await one()
    await say(P().editor, [{ id, version }], 'confirmed')
    await say(P().editor, [{ id, version: 2 }], 'repaired')
    f.after(DAY)
    expect(await f.take([SQL])).toMatchObject({ added: 0, back: 1 })
    expect(await get(id)).toMatchObject({ state: 'confirmed', places: [{ goneAt: null }] })
  })

  test('accepted until tomorrow: open again the day after, in the list and in the numbers, and not a moment before', async () => {
    const { id, version } = await one()
    const until = dayOf(1)
    expect((await say(P().editor, [{ id, version }], 'accepted', { reason: 'The release is on Friday.', until, timeZone: 'UTC' })).body.items).toMatchObject([{ state: 'accepted', acceptedUntil: until }])
    expect((await audits(id)).at(-1)!.details).toEqual({ repositoryId: f.repository, from: 'new', to: 'accepted', until })
    const clock = f.w.clock.now
    const end = Date.parse(`${until}T00:00:00Z`) + DAY
    f.w.clock.now = end - 1_000
    expect((await list(P().viewer, inRepository())).total).toBe(0)
    f.w.clock.now = end
    expect((await list(P().viewer, inRepository())).items).toMatchObject([{ id, state: 'new', acceptedUntil: null, version: 3 }])
    expect((await get(id)).events[0]).toMatchObject({ what: 'state', from: 'accepted', to: 'new', because: 'accepted_over', by: null })
    f.w.clock.now = clock
  })

  test('accepted, and gone when its day is over: repaired, not open', async () => {
    const { id, version } = await one()
    await say(P().editor, [{ id, version }], 'accepted', { reason: 'later', until: dayOf(1), timeZone: 'UTC' })
    f.after(3_600_000)
    await f.take([])
    expect((await get(id)).state).toBe('accepted')
    f.after(3 * DAY)
    expect((await get(id)).state).toBe('repaired')
  })

  test('many at once: all or none', async () => {
    await f.take([SQL, XSS, KEY])
    const { items } = await list(P().editor, inRepository())
    const stale = items.map(({ id, version }, i) => ({ id, version: i === 1 ? version + 5 : version }))
    const refused = await say(P().editor, stale, 'confirmed')
    expect([refused.status, refused.body.error.code, refused.body.error.details]).toEqual([409, 'conflict', { reason: 'changed', findingId: items[1]!.id, version: 1 }])
    expect((await list(P().editor, inRepository('&state=confirmed'))).total).toBe(0)
    expect((await say(P().editor, items, 'confirmed')).body.items.map((i: CodeFindingRow) => i.id)).toEqual(items.map((i) => i.id))
    expect((await list(P().editor, inRepository('&state=confirmed'))).total).toBe(3)
    expect((await say(P().editor, [...items, { id: Bun.randomUUIDv7(), version: 1 }], 'new')).status).toBe(404)
  })

  test('two people at the same moment: the second is told; the same said twice happens once', async () => {
    const { id, version } = await one()
    const answers = await Promise.all([say(P().editor, [{ id, version }], 'not_a_problem', { reason: 'a' }), say(P().admin, [{ id, version }], 'confirmed')])
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409])
    const twice = await one({ ...XSS })
    const same = await Promise.all([1, 2, 3].map(() => say(P().editor, [twice], 'confirmed')))
    expect(same.map((a) => a.status)).toEqual([200, 200, 200])
    expect((await get(twice.id)).events.filter((e) => e.what === 'state')).toHaveLength(1)
    expect(await audits(twice.id)).toHaveLength(1)
  })

  test('only owners and admins accept, when the organisation says so', async () => {
    const { id, version } = await one()
    expect((await ask(P().viewer, 'GET', '/settings')).body).toEqual({ acceptNeedsAdmin: false, tellFrom: 'high', repairsAtOnce: 5, version: 0, changedAt: null })
    const set = await ask(P().owner, 'PUT', '/settings', { acceptNeedsAdmin: true, tellFrom: 'critical', version: 0 })
    expect(set.body).toMatchObject({ acceptNeedsAdmin: true, tellFrom: 'critical', version: 1 })
    try {
      const refused = await say(P().editor, [{ id, version }], 'accepted', { reason: 'later', until: dayOf(3) })
      expect([refused.status, refused.body.error.details]).toEqual([403, { reason: 'accept_needs_admin' }])
      expect([(await get(id)).mayAccept, (await get(id, P().admin)).mayAccept, (await get(id, P().viewer)).mayAccept]).toEqual([false, true, false])
      expect((await say(P().editor, [{ id, version }], 'not_a_problem', { reason: 'it is checked' })).status).toBe(200)
      expect((await say(P().admin, [{ id, version: 2 }], 'accepted', { reason: 'later', until: dayOf(3) })).status).toBe(200)
      // two admins: the second is told
      const late = await ask(P().admin, 'PUT', '/settings', { acceptNeedsAdmin: false, tellFrom: 'low', version: 0 })
      expect([late.status, late.body.error.details]).toEqual([409, { reason: 'changed', version: 1 }])
      // the same again is no change
      expect((await ask(P().admin, 'PUT', '/settings', { acceptNeedsAdmin: true, tellFrom: 'critical', version: 0 })).body.version).toBe(1)
      expect((await audits(f.org)).filter((a) => a.action === 'security.settings_changed').map((a) => a.details)).toEqual([{ acceptNeedsAdmin: true, tellFrom: 'critical', repairsAtOnce: 5, before: { acceptNeedsAdmin: false, tellFrom: 'high', repairsAtOnce: 5 } }])
    } finally {
      await f.w.t.admin`delete from security_settings where org_id = ${f.org}`
    }
  })

  test('who looks after it: told once, and not when they took it themselves', async () => {
    const { id, version } = await one()
    const messages = async () => [...(await f.w.t.admin`select user_id as "userId", type, payload from notifications where org_id = ${f.org} and type = 'security.finding.assigned' and payload ->> 'findingId' = ${id}`)]
    const given = await ask(P().admin, 'PUT', `/findings/${id}/assignee`, { userId: P().editor.userId, version })
    expect(given.body).toMatchObject({ assignee: { userId: P().editor.userId }, version: 2 })
    expect(given.body.events[0]).toMatchObject({ what: 'assignee', by: { userId: P().admin.userId }, assignee: { userId: P().editor.userId } })
    // sent again, as after a line that broke
    expect((await ask(P().admin, 'PUT', `/findings/${id}/assignee`, { userId: P().editor.userId, version })).status).toBe(200)
    expect(await messages()).toMatchObject([{ userId: P().editor.userId, payload: { findingId: id, repository: expect.stringContaining('acme/shop') } }])
    expect((await ask(P().owner, 'PUT', `/findings/${id}/assignee`, { userId: P().owner.userId, version })).status).toBe(409)
    expect((await ask(P().owner, 'PUT', `/findings/${id}/assignee`, { userId: P().owner.userId, version: 2 })).status).toBe(200)
    expect(await messages()).toHaveLength(1)
    expect((await ask(P().owner, 'PUT', `/findings/${id}/assignee`, { userId: null, version: 3 })).body.assignee).toBeNull()
    expect((await audits(id)).map((a) => a.details)).toEqual([P().editor.userId, P().owner.userId, null].map((assigneeId) => ({ repositoryId: f.repository, assigneeId })))
  })

  test('how bad it is: from then on no source changes it', async () => {
    const { id, version } = await one()
    expect((await ask(P().editor, 'PUT', `/findings/${id}/severity`, { severity: 'low', reason: 'Only admins reach it.', version })).body).toMatchObject({ severity: 'low', version: 2 })
    expect(await audits(id)).toMatchObject([{ action: 'security.finding_severity_changed', actorId: P().editor.userId, details: { repositoryId: f.repository, from: 'high', to: 'low' } }])
    f.after(DAY)
    await f.take([{ ...SQL, severity: 'critical' }])
    expect(await get(id)).toMatchObject({ severity: 'low', events: [{ what: 'severity', from: 'high', to: 'low', reason: 'Only admins reach it.' }, { what: 'opened' }] })
  })
})

describe('groups and numbers', () => {
  test('by repository and by what is alike, the worst first', async () => {
    const first = f.repository
    await f.take([SQL, XSS, { ...XSS, path: 'src/b.tsx' }])
    await f.anew()
    await f.take([{ ...SQL, severity: 'critical' }])
    const both = async (by: string) => (await ask(P().viewer, 'GET', `/groups?by=${by}`)).body.items as Array<Record<string, any>>
    const mine = [first, f.repository]
    expect((await both('repository')).filter((g) => mine.includes(g.repository.id)).map((g) => [g.repository.id, g.worst, g.total])).toEqual([[f.repository, 'critical', 1], [first, 'high', 3]])
    const alike = (await ask(P().viewer, 'GET', `/groups?by=alike&repositoryId=${first}`)).body.items
    expect(alike).toEqual([
      { key: 'security:sql_injection', repository: null, area: 'security', kind: 'sql_injection', dependency: null, rule: null, worst: 'high', total: 1, repositories: 1 },
      { key: 'security:cross_site_scripting', repository: null, area: 'security', kind: 'cross_site_scripting', dependency: null, rule: null, worst: 'medium', total: 2, repositories: 1 },
    ])
  })

  test('open by severity with last week, repaired in 30 days with the time that took, and what somebody said', async () => {
    const other = await findingsWorld('findings-numbers')
    const { viewer, editor, owner } = other.ctx.members.A
    // a session ends in these weeks, a token does not
    const token = new Map(await Promise.all([viewer, editor, owner].map(async (who) => [who, await mintToken(other.w, other.org, who, ['security:read', 'security:write'], { expiresInMs: 90 * DAY })] as const)))
    const read = async (who = viewer): Promise<CodeFindingNumbers> => (await callWith(other.w, token.get(who)!, 'GET', `/api/v1/orgs/${other.org}/security/numbers`)).body
    try {
      expect(await read()).toEqual({
        open: { critical: 0, high: 0, medium: 0, low: 0 }, weekAgo: { critical: 0, high: 0, medium: 0, low: 0 }, repositories: 0, repaired30: 0, hoursUntilRepaired: null, notAProblem: 0, accepted: 0, areas: [], found: [], isAsked: false,
        notShown: null, mayWrite: false, mayManage: false, mayAccept: false, mayRepair: false,
      })
      await other.anew()
      await other.take([])
      expect((await read()).isAsked).toBe(true)
      await other.take([SQL, XSS, KEY, { ...KEY, path: 'src/a.ts' }])
      other.after(10 * DAY)
      // one is repaired after ten days, and a new one is there
      await other.take([SQL, XSS, KEY, { ...SQL, path: 'src/new.ts' }])
      const id = (await other.rows()).find((r) => r.path === 'src/note.tsx')!.id
      await callWith(other.w, token.get(editor)!, 'POST', `/api/v1/orgs/${other.org}/security/findings/state`, { findings: [{ id, version: 1 }], state: 'not_a_problem', reason: 'it is text' })
      expect(await read(editor)).toMatchObject({
        open: { critical: 1, high: 2, medium: 0, low: 0 }, weekAgo: { critical: 2, high: 1, medium: 1, low: 0 }, repositories: 1, repaired30: 1, hoursUntilRepaired: 240, notAProblem: 1, accepted: 0,
        areas: [{ area: 'security', open: 3 }], found: [{ id: other.repository, open: 3 }], mayWrite: true, mayManage: false, mayAccept: true,
      })
      other.after(31 * DAY)
      expect(await read(owner)).toMatchObject({ weekAgo: { critical: 1, high: 2, medium: 0, low: 0 }, repaired30: 0, hoursUntilRepaired: null, mayManage: true })
    } finally {
      await other.close()
    }
  })
})

describe('only what somebody may open at the Git host', () => {
  const only = async (value: boolean) => f.w.t.admin`
    insert into org_git_settings (org_id, agent_reads_person_access, updated_by, updated_at) values (${f.org}, ${value}, ${P().owner.userId}, now()) on conflict (org_id) do update set agent_reads_person_access = ${value}`

  test('a repository that is not open to them is in no list, number, group, file or address', async () => {
    const closed = await one()
    const hidden = { repository: f.repository, id: closed.id }
    await f.anew()
    await f.w.t.admin`update repositories set private = false where id = ${f.repository}`
    const shown = await one(KEY)
    await only(true)
    try {
      for (const who of [P().editor, P().owner]) {
        const answers = await Promise.all([
          ask(who, 'GET', '/findings?state=all&limit=100'), ask(who, 'GET', '/numbers'), ask(who, 'GET', '/groups?by=repository&state=all'), ask(who, 'GET', '/groups?by=alike&state=all'), ask(who, 'GET', '/file?format=sarif&state=all'),
          ask(who, 'GET', '/file?format=csv&state=all'),
        ])
        for (const answer of answers) expect([answer.status, answer.text.includes(hidden.id), answer.text.includes(hidden.repository)]).toEqual([200, false, false])
        expect(answers[0]!.text).toContain(shown.id)
        expect(answers[1]!.body.notShown).toBe('not_linked')
        expect((await ask(who, 'GET', `/findings/${hidden.id}`)).status).toBe(404)
        expect((await say(who, [closed], 'confirmed')).status).toBe(404)
        expect((await ask(who, 'PUT', `/findings/${hidden.id}/severity`, { severity: 'low', version: 1 })).status).toBe(404)
        expect((await ask(who, 'PUT', `/findings/${hidden.id}/assignee`, { userId: null, version: 1 })).status).toBe(404)
        expect((await ask(who, 'POST', `/file?repositoryId=${hidden.repository}`, { version: '2.1.0', runs: [] })).status).toBe(404)
      }
      // a token of the organisation itself is no person
      const service = await mintToken(f.w, f.org, P().owner, ['security:read'], { service: 'viewer' })
      expect((await callWith(f.w, service, 'GET', at(`/findings/${hidden.id}`))).status).toBe(200)
      // nobody is given one of a repository that is closed to them
      await f.w.t.admin`update repositories set private = false where id = ${hidden.repository}`
      expect((await ask(P().owner, 'GET', `/findings/${hidden.id}`)).status).toBe(200)
    } finally {
      await only(false)
    }
  })

  test('a repository that is not connected any more is gone from the list, and back with it', async () => {
    const { id } = await one()
    await f.w.t.admin`update repositories set removed_at = now() where id = ${f.repository}`
    expect([(await list(P().viewer, inRepository())).total, (await ask(P().viewer, 'GET', `/findings/${id}`)).status]).toEqual([0, 404])
    await f.w.t.admin`update repositories set removed_at = null, full_name = 'acme/shop-with-a-new-name' where id = ${f.repository}`
    expect(await get(id)).toMatchObject({ repository: { fullName: 'acme/shop-with-a-new-name' } })
  })
})

