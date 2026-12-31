/**
 * RPL-7 on PostgreSQL: where each feature of a project is live, through the real routes.
 *
 * - Places in groups, in their order, with one name each; states set for features times places as one action, and taken back
 *   as one: a cell somebody changed since then stays.
 * - The names of places are in no answer for somebody without a role of their own on the project, in no export that did not
 *   ask for them, and in no log line, audit entry or activity row.
 * - A transition step that is over (RPL-3) proposes the states of its places, and a person says yes or no.
 * - The questions of the story: what somebody in France does today is answered with the rule of the old system, and for
 *   Germany with the new one (`list_live_features`); the search says the state in a place.
 * - Roles, another organisation, another project, the kill switch, the limits, bad input, 1,000 features in 100 places.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { PLACE_LIMITS, ROUTES, SPECS_PLACE_ROUTES, type FeaturePlaces, type Places, type SpecsSearchPage, type Transition } from '@nexgile/platform-client'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { issueTestGrant } from '../../../test/helpers/oauth.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { writeMarkdown } from '../../../test/helpers/feature-rules.ts'
import { createProjectDoc, deleteProjectDoc } from '../project-docs.ts'
import { indexDocument } from '../search/indexer.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'
import { sameTable } from '../../../test/helpers/spreadsheet-tables.ts'

setDefaultTimeout(60_000)

type Who = 'owner' | 'admin' | 'editor' | 'second' | 'viewer' | 'newOnly' | 'passer' | 'outsider'

let w: OrgsWorld
let c: TwoOrgContext
let off: WorldApp
let sctx: SpecsContext
let A = ''
const P = {} as Record<Who, Person>

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'pla')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'second', 'viewer', 'newOnly', 'passer'] as const) {
    P[who] = await w.signIn(`pla-${who.toLowerCase()}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  const killed = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.places', { enabled: false }]])), logger: w.deps.logger })
  await killed.start()
  off = w.app({ deps: { flags: killed } })
}, 120_000)

/** Words that must never be in a log line, an audit entry or an activity row. */
const SECRETS = ['Kärntner Kassa', 'Café Müller', 'Secret wave', 'secret customers', 'Invoice secret', 'France', 'Germany']

afterAll(async () => {
  const kept = ((await w.t.admin`select details::text as t from audit_events where action like 'specs.places.%' union all select data::text from spec_activity where verb like 'specs.places.%'`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const logs = [...(w?.lines ?? []), ...(off?.lines ?? [])].join('\n')
  await w?.close()
  expect(kept.length).toBeGreaterThan(0)
  for (const secret of SECRETS) {
    expect(kept).not.toContain(secret)
    expect(logs).not.toContain(secret)
  }
}, 60_000)

// reads and writes are counted for each minute
beforeEach(() => {
  w.clock.now += 61_000
})

// ---- helpers ----

const person = (who: Person) => ({ userId: who.userId, source: 'person' as const })
const inOrg = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1], orgId = A, who = P.owner) => w.t.db.withOrg(orgId, fn, { userId: who.userId })
const today = (days = 0) => new Date(w.clock.now + days * 86_400_000).toISOString().slice(0, 10)

type RouteName = keyof typeof SPECS_PLACE_ROUTES
type Params = { orgId?: string; projectId?: string; documentId?: string; placeId?: string; changeId?: string; stepId?: string; query?: Record<string, string> }
/** Calls the route and holds a good answer against its schema. */
async function call(who: Person | null, name: RouteName, params: Params, body?: unknown, via: WorldApp = w): Promise<Answer> {
  const r = SPECS_PLACE_ROUTES[name]
  const path = r.path.replace(/:(\w+)/g, (_, k: string) => (k === 'orgId' ? (params.orgId ?? A) : (params as unknown as Record<string, string>)[k]!))
  const a = await via.call(who, r.method, `${path}${params.query ? `?${new URLSearchParams(params.query)}` : ''}`, body)
  if (a.status < 300 && 'parse' in r.response) r.response.parse(a.body)
  return a
}
function good<T = Places>(a: Answer, status = 200): T {
  if (a.status !== status) throw new Error(`answered ${a.status} ${a.text.slice(0, 600)}`)
  return a.body as T
}
const reasonOf = (a: Answer): [number, string] => [a.status, a.body.error?.details?.reason ?? a.body.error?.code]

let keys = 0
async function aProject(name: string, roles: Partial<Record<Who, 'admin' | 'editor' | 'viewer'>>, visibility: 'private' | 'organisation' = 'private'): Promise<string> {
  const n = ++keys
  return inOrg(async (tx) => {
    const project = await createProject(tx, sctx, person(P.owner), { name, key: `L${String.fromCharCode(65 + (n % 26))}${String.fromCharCode(65 + (Math.floor(n / 26) % 26))}`, description: 'RPL-7', visibility })
    for (const [who, role] of Object.entries(roles)) await putMember(tx, sctx, person(P.owner), project.id, P[who as Who].userId, role)
    return project.id
  })
}
let names = 0
const aFeature = (projectId: string, title: string, rules: readonly string[] = []) =>
  inOrg(async (tx) => {
    const doc = await createProjectDoc(tx, sctx, person(P.owner), projectId, { kind: 'feature', name: `feature-${++names}`, title })
    await writeMarkdown(tx, doc.id, `# ${title}\n\n## Requirements\n\n${rules.map((r) => `- ${r}`).join('\n')}\n`)
    return doc.id
  })

interface Shop {
  projectId: string
  /** Its features by title. */
  f: Record<string, string>
}
/** A project open to the organisation: `passer` reads it without a role of their own. */
async function aShop(features: readonly string[] = ['Checkout', 'Account', 'Returns']): Promise<Shop> {
  const projectId = await aProject('New shop', { admin: 'admin', editor: 'editor', second: 'editor', viewer: 'viewer', newOnly: 'editor' }, 'organisation')
  const f: Record<string, string> = {}
  for (const title of features) f[title] = await aFeature(projectId, title)
  return { projectId, f }
}
const read = async (s: Shop, who = P.editor) => good(await call(who, 'specs.places.get', s))
const add = async (s: Shop, list: string[], group?: string | null, who = P.editor) => good(await call(who, 'specs.places.add', s, { names: list, ...(group === undefined ? {} : { group }) }), 201)
const placeId = (t: Places, name: string) => t.places.find((p) => p.name === name)!.id
const set = (s: Shop, body: Record<string, unknown>, who = P.editor) => call(who, 'specs.places.set', s, body)
/** The states with names for ids: "Checkout | France | live 2026-12-01". */
function cells(t: Places): string[] {
  return t.features.flatMap((f) => f.states.flatMap((st) => st.places.map((n) => `${f.title} | ${t.places[n]!.name} | ${st.state}${st.since ? ` ${st.since}` : ''}`))).sort()
}

const TWO = 1_000 // 2 seconds of the story, half of them for the browser

describe('places and groups', () => {
  test('added in groups, in their order, renamed, moved between groups, deleted; what they are called', async () => {
    const s = await aShop([])
    expect(await read(s)).toEqual({ enabled: true, mayEdit: true, named: true, word: null, places: [], features: [], steps: [], changes: [] })
    await add(s, ['Site 10', 'Site 9', 'Österreich', 'Zürich'])
    await add(s, ['France', 'Germany'], 'Wave 2')
    let t = good(await call(P.editor, 'specs.places.add', s, { names: ['Belgium'], group: 'Wave 10', word: 'countries' }), 201)
    expect(t.word).toBe('countries')
    // groups and names in the order a person counts, those without a group last
    expect(t.places.map((p) => [p.group, p.name])).toEqual([['Wave 2', 'France'], ['Wave 2', 'Germany'], ['Wave 10', 'Belgium'], [null, 'Österreich'], [null, 'Site 9'], [null, 'Site 10'], [null, 'Zürich']])
    // a name is there once: also in other letters, and twice in one request
    for (const [list, at] of [[['france'], [0]], [['New', 'FRANCE', 'Zu\u0308rich'], [1, 2]], [['Same', 'same'], [1]]] as const) {
      const a = await call(P.editor, 'specs.places.add', s, { names: list })
      expect([...reasonOf(a), a.body.error.details.at]).toEqual([409, 'place_exists', [...at]])
    }
    expect((await read(s)).places).toHaveLength(7)
    const france = placeId(t, 'France')
    expect(reasonOf(await call(P.editor, 'specs.places.rename', { ...s, placeId: france }, { name: 'GERMANY' }))).toEqual([409, 'place_exists'])
    t = good(await call(P.editor, 'specs.places.rename', { ...s, placeId: france }, { name: '  france ' }))
    expect(placeId(t, 'france')).toBe(france)
    // several places into another group, and out of every group
    t = good(await call(P.editor, 'specs.places.change', s, { group: { places: [france, placeId(t, 'Zürich')], name: 'Wave 1' } }))
    expect(t.places.slice(0, 2).map((p) => [p.group, p.name])).toEqual([['Wave 1', 'france'], ['Wave 1', 'Zürich']])
    t = good(await call(P.editor, 'specs.places.change', s, { group: { places: [france.toUpperCase()], name: null }, word: null }))
    expect([t.word, t.places.find((p) => p.id === france)!.group]).toEqual([null, null])
    t = good(await call(P.editor, 'specs.places.delete', { ...s, placeId: france }))
    expect(t.places.map((p) => p.name)).not.toContain('france')
    expect(reasonOf(await call(P.editor, 'specs.places.delete', { ...s, placeId: france }))[0]).toBe(404)
    // the same name can come again
    await add(s, ['France'])
  })

  test('at most 300, also when two people add the last one at once', async () => {
    const s = await aShop([])
    await add(s, Array.from({ length: PLACE_LIMITS.places - 1 }, (_, n) => `Site ${n}`))
    const both = await Promise.all([call(P.editor, 'specs.places.add', s, { names: ['Last'] }), call(P.second, 'specs.places.add', s, { names: ['Very last'] })])
    expect(both.map((a) => a.status).sort()).toEqual([201, 422])
    expect(both.find((a) => a.status === 422)!.body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'places' } })
    expect((await read(s)).places).toHaveLength(PLACE_LIMITS.places)
  })

  test('bad names are refused, the longest and other scripts are taken', async () => {
    const s = await aShop([])
    for (const body of [{ names: [] }, { names: [''] }, { names: ['  '] }, { names: ['a\nb'] }, { names: ['x'.repeat(201)] }, { names: ['turned \u202e round'] }, {}, { names: ['x'], group: '' }, { names: ['x'], group: 'g'.repeat(101) }, { names: ['x'], word: 'w'.repeat(41) }, { names: ['x'], other: 1 }, { names: Array.from({ length: 301 }, (_, n) => `P${n}`) }])
      expect([JSON.stringify(body).slice(0, 60), (await call(P.editor, 'specs.places.add', s, body)).status]).toEqual([JSON.stringify(body).slice(0, 60), 400])
    const long = ['😀'.repeat(100), '日本', 'المغرب', '<script>alert(1)</script>', "O'Brien; drop table project_places"]
    expect((await add(s, long, 'ü'.repeat(100))).places.map((p) => p.name).sort()).toEqual([...long].sort())
    expect((await call(P.editor, 'specs.places.change', s, {})).status).toBe(400)
  })
})

describe('states', () => {
  test('a change of 50 cells is one action, and one undo takes it back as it was', async () => {
    const s = await aShop(['F1', 'F2', 'F3', 'F4', 'F5'])
    const t0 = await add(s, Array.from({ length: 10 }, (_, n) => `Site ${n}`))
    const ids = t0.places.map((p) => p.id)
    // some of them had a state before
    good(await set(s, { features: [s.f.F1, s.f.F2], places: ids.slice(0, 2), state: 'pilot', since: '2026-11-01' }))
    good(await set(s, { features: [s.f.F1], places: [ids[5]], state: 'not_planned' }))
    // and one is already as it will be
    good(await set(s, { features: [s.f.F5], places: [ids[9]], state: 'live', since: '2026-12-01' }))
    const before = await read(s)
    const audits = async () => ((await w.t.admin`select details from audit_events where action = 'specs.places.changed' and details ->> 'project_id' = ${s.projectId} order by occurred_at, id`) as Array<{ details: any }>).map((r) => r.details)
    const had = (await audits()).length
    const after = good(await set(s, { features: Object.values(s.f), places: ids, state: 'live', since: '2026-12-01' }))
    expect(cells(after)).toHaveLength(50)
    expect(new Set(cells(after).map((x) => x.split(' | ')[2]))).toEqual(new Set(['live 2026-12-01']))
    expect(after.changes).toHaveLength(4)
    expect(after.changes[0]).toMatchObject({ state: 'live', since: '2026-12-01', features: 5, places: 10, cells: 49, by: { id: P.editor.userId }, step: null, undone: null })
    expect((await audits()).slice(had)).toEqual([{ project_id: s.projectId, change: 'set', features: 5, places: 10, cells: 49 }])
    const undone = good<{ places: Places; undone: number; kept: number }>(await call(P.second, 'specs.places.undo', { ...s, changeId: after.changes[0]!.id }, {}))
    expect([undone.undone, undone.kept]).toEqual([49, 0])
    expect(undone.places.features).toEqual(before.features)
    expect(undone.places.changes[0]).toMatchObject({ id: after.changes[0]!.id, undone: { by: { id: P.second.userId } } })
    expect(reasonOf(await call(P.editor, 'specs.places.undo', { ...s, changeId: after.changes[0]!.id }, {}))).toEqual([409, 'places_undone'])
    // the one before it can still be taken back
    const older = good<{ places: Places; undone: number }>(await call(P.editor, 'specs.places.undo', { ...s, changeId: after.changes[3]!.id }, {}))
    expect(older.undone).toBe(4)
    expect(cells(older.places)).toEqual(['F1 | Site 5 | not_planned', 'F5 | Site 9 | live 2026-12-01'])
  })

  test('an undo leaves what somebody changed since then, and what is gone', async () => {
    const s = await aShop()
    const t0 = await add(s, ['France', 'Germany', 'Spain'])
    const [france, germany, spain] = ['France', 'Germany', 'Spain'].map((n) => placeId(t0, n))
    const first = good(await set(s, { features: Object.values(s.f), places: [france, germany, spain], state: 'pilot' })).changes[0]!.id
    good(await set(s, { features: [s.f.Checkout], places: [germany], state: 'live', since: '2026-12-02' }, P.second))
    good(await call(P.editor, 'specs.places.delete', { ...s, placeId: spain }))
    await inOrg((tx) => deleteProjectDoc(tx, sctx, person(P.owner), s.f.Returns!))
    const back = good<{ places: Places; undone: number; kept: number }>(await call(P.editor, 'specs.places.undo', { ...s, changeId: first }, {}))
    expect([back.undone, back.kept]).toEqual([3, 6])
    expect(cells(back.places)).toEqual(['Checkout | Germany | live 2026-12-02'])
    // nothing of the place is left
    const [left] = (await w.t.admin`select count(*)::int as n from feature_place_states where place_id = ${spain!}`) as Array<{ n: number }>
    expect(left!.n).toBe(0)
  })

  test('two people set the same cells at once: one after the other, and each can be taken back', async () => {
    const s = await aShop()
    const t0 = await add(s, ['France'])
    const at = { features: [s.f.Checkout], places: [t0.places[0]!.id] }
    const both = await Promise.all([set(s, { ...at, state: 'live', since: '2026-12-01' }), set(s, { ...at, state: 'pilot' }, P.second)])
    expect(both.map((a) => a.status)).toEqual([200, 200])
    const t = await read(s)
    expect(t.changes).toHaveLength(2)
    expect(cells(t)).toHaveLength(1)
    // undoing the older one changes nothing, the later one brings back what the older one set
    const [later, older] = t.changes
    expect(good<any>(await call(P.editor, 'specs.places.undo', { ...s, changeId: older!.id }, {}))).toMatchObject({ undone: 0, kept: 1 })
    expect(good<any>(await call(P.editor, 'specs.places.undo', { ...s, changeId: later!.id }, {}))).toMatchObject({ undone: 1, kept: 0 })
  })

  test('which states have a day, and what is refused', async () => {
    const s = await aShop()
    const other = await aShop(['Elsewhere'])
    const t0 = await add(s, ['France'])
    const theirs = (await add(other, ['Elsewhere'])).places[0]!.id
    const at = { features: [s.f.Checkout], places: [t0.places[0]!.id] }
    for (const [state, since, status] of [
      ['live', undefined, 400], ['off', undefined, 400], ['pilot', undefined, 200], ['not_planned', undefined, 200], ['not_yet', undefined, 200],
      ['live', today(), 200], ['off', today(), 200], ['pilot', '2026-01-31', 200], ['not_planned', today(), 400], ['not_yet', today(), 400],
      ['live', today(3), 400], ['live', '1999-12-31', 400], ['live', '2027-02-30', 400], ['live', 'today', 400], ['gone', today(), 400],
    ] as const)
      expect([state, since, (await set(s, { ...at, state, ...(since ? { since } : {}) })).status]).toEqual([state, since, status])
    for (const body of [{ ...at, features: [] }, { ...at, places: [] }, { ...at, features: [s.f.Checkout, s.f.Checkout!.toUpperCase()] }, { ...at, features: [other.f.Elsewhere] }, { ...at, places: [theirs] }, { ...at, places: ['nope'] }, { ...at, features: [crypto.randomUUID()] }])
      expect([JSON.stringify(body).slice(0, 80), (await set(s, { ...body, state: 'pilot' })).status]).toEqual([JSON.stringify(body).slice(0, 80), 400])
    // the same state again is no change
    const had = (await read(s)).changes.length
    good(await set(s, { ...at, state: 'pilot', since: '2026-01-31' }))
    expect((await read(s)).changes).toHaveLength(had)
    good(await set(s, { ...at, state: 'pilot', since: '2026-02-01' }))
    expect((await read(s)).changes).toHaveLength(had + 1)
  })

  test('the latest 100 changes are kept, and 20 are listed', async () => {
    const s = await aShop()
    const t0 = await add(s, ['France'])
    const at = { features: [s.f.Checkout], places: [t0.places[0]!.id] }
    good(await set(s, { ...at, state: 'pilot' }))
    await w.t.admin`insert into feature_place_changes (id, org_id, project_id, at, by_user, state, cells, cell_count) select gen_random_uuid(), org_id, project_id, at - n * interval '1 minute', by_user, state, cells, cell_count from feature_place_changes, generate_series(1, 99) n where project_id = ${s.projectId}`
    const t = good(await set(s, { ...at, state: 'not_planned' }))
    expect(t.changes).toHaveLength(PLACE_LIMITS.changesListed)
    expect(t.changes.slice(0, 2).map((x) => x.state)).toEqual(['not_planned', 'pilot'])
    const [n] = (await w.t.admin`select count(*)::int as n from feature_place_changes where project_id = ${s.projectId}`) as Array<{ n: number }>
    expect(n!.n).toBe(PLACE_LIMITS.changes)
  })
})

describe('who sees the names', () => {
  test('somebody who only reads the project because it is open gets no name anywhere; an export has them only when asked', async () => {
    const s = await aShop()
    let t = await add(s, ['Café Müller', '=cmd()'], 'Secret wave')
    good(await call(P.editor, 'specs.places.change', s, { word: 'secret customers' }))
    good(await set(s, { features: [s.f.Checkout], places: [placeId(t, 'Café Müller')], state: 'live', since: '2026-12-01' }))
    for (const who of [P.owner, P.admin, P.editor, P.viewer]) {
      t = await read(s, who)
      expect([t.named, t.places.map((p) => p.name)]).toEqual([true, ['=cmd()', 'Café Müller']])
    }
    const his = await read(s, P.passer)
    expect([his.named, his.mayEdit]).toEqual([false, false])
    expect(his.places).toEqual(t.places.map((p) => ({ id: p.id, name: null, group: null })))
    expect(his.features).toEqual(t.features)
    const one = await call(P.passer, 'specs.places.ofFeature', { documentId: s.f.Checkout })
    expect(one.text).not.toContain('Müller')
    expect(one.text).not.toContain('Secret wave')
    expect(good<FeaturePlaces>(one).places.map((p) => [p.name, p.state])).toEqual([[null, 'not_yet'], [null, 'live']])

    const file = (who: Person, query?: Record<string, string>) => call(who, 'specs.places.export', { ...s, ...(query ? { query } : {}) })
    const plain = await file(P.editor)
    expect(plain.text.replace('\uFEFF', '').split('\r\n')).toEqual(['Feature,Place 1,Place 2', 'Checkout,Not yet,Live 2026-12-01', 'Account,Not yet,Not yet', 'Returns,Not yet,Not yet', ''])
    expect(plain.headers.get('content-disposition')).toContain('places')
    // a name that would run in a spreadsheet does not
    const named = await file(P.viewer, { names: 'true' })
    expect(named.text.split('\r\n')[0]!.replace('\uFEFF', '')).toBe("Feature,'=cmd() (Secret wave),Café Müller (Secret wave)")
    expect((await file(P.passer)).text).toBe(plain.text)
    expect(reasonOf(await file(P.passer, { names: 'true' }))).toEqual([403, 'forbidden'])
    expect((await file(P.editor, { names: 'yes' })).status).toBe(400)
    const logged = ((await w.t.admin`select details from audit_events where action = 'specs.places.exported' and details ->> 'project_id' = ${s.projectId} order by occurred_at, id`) as Array<{ details: any }>).map((r) => r.details.names)
    expect(logged).toEqual([false, true, false])
    expect(sameTable((await file(P.viewer, { names: 'true', separator: 'semicolon' })).text, named.text)[0]).toEqual(['Feature', "'=cmd() (Secret wave)", 'Café Müller (Secret wave)'])
  })

  test('a person who loses their role loses the names', async () => {
    const s = await aShop()
    await add(s, ['Café Müller'])
    expect((await read(s, P.viewer)).named).toBe(true)
    await w.t.admin`delete from spec_project_members where project_id = ${s.projectId} and user_id = ${P.viewer.userId}`
    expect(await read(s, P.viewer)).toMatchObject({ named: false, places: [{ name: null }] })
  })
})

interface Plan extends Shop {
  planId: string
  old: string
  item: Record<string, string>
}
const OLD_INVOICE = 'REQ-OINV-001 Invoice secret: a customer pays by invoice within 30 days, by letter.'
const NEW_INVOICE = 'REQ-NINV-001 Invoice secret: a customer pays by invoice within 14 days, by email.'
const parity = (name: 'pair' | 'decide') => ROUTES[`specs.parity.${name}`]
/** The new shop with a parity plan to a private old one: Checkout stands for Till and Invoice, Account for Login, nothing for Fax. */
async function aPlan(): Promise<Plan> {
  const old = await aProject('Kärntner Kassa', { admin: 'admin', editor: 'editor', second: 'editor', viewer: 'viewer' })
  for (const [title, rules] of [['Till', ['REQ-TILL-001 The till rounds to 5 cents.']], ['Invoice', [OLD_INVOICE]], ['Login', ['REQ-LOG-001 A password has 6 letters.']], ['Fax', ['REQ-FAX-001 An order comes by fax.']]] as const) await aFeature(old, title, rules)
  const s = await aShop([])
  s.f.Checkout = await aFeature(s.projectId, 'Checkout', [NEW_INVOICE])
  s.f.Account = await aFeature(s.projectId, 'Account', ['REQ-ACC-001 A password has 12 letters.'])
  s.f.Returns = await aFeature(s.projectId, 'Returns', ['REQ-RET-001 A return is paid back.'])
  const made = await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/spec-projects/${s.projectId}/parity`, { name: 'Old shop to new shop', old: { projectId: old } })
  if (made.status !== 201) throw new Error(made.text.slice(0, 400))
  const p = { ...s, planId: made.body.id as string, old, item: {} as Record<string, string> }
  for (const f of (await steps(p)).features) p.item[f.name] = f.itemId
  for (const [from, to] of [['Till', 'Checkout'], ['Invoice', 'Checkout'], ['Login', 'Account']] as const) await pair(p, from, [p.f[to]!])
  return p
}
const TABLE = (p: Plan) => `/api/v1/orgs/${A}/spec-projects/${p.projectId}/parity/${p.planId}/transition`
async function steps(p: Plan, who = P.editor): Promise<Transition> {
  const a = await w.call(who, 'GET', TABLE(p))
  ROUTES['specs.transition.get'].response.parse(a.body)
  return a.body as Transition
}
async function pair(p: Plan, item: string, to: string[]): Promise<void> {
  const [row] = (await w.t.admin`select version from parity_items where id = ${p.item[item]!}`) as Array<{ version: number }>
  const path = parity('pair').path.replace(':orgId', A).replace(':projectId', p.projectId).replace(':planId', p.planId).replace(':itemId', p.item[item]!)
  const a = await w.call(P.editor, 'PUT', path, { version: row!.version, with: to })
  if (a.status !== 200) throw new Error(a.text.slice(0, 400))
}
/** A step for these places, in which these old features are used so. */
async function aStep(p: Plan, name: string, places: string[], uses: Record<string, 'new' | 'both' | 'off' | 'old'>): Promise<string> {
  const made = await w.call(P.editor, 'POST', `${TABLE(p)}/steps`, { name, places })
  if (made.status !== 201) throw new Error(made.text.slice(0, 400))
  const id = (made.body as Transition).steps.at(-1)!.id
  for (const [item, use] of Object.entries(uses)) {
    const a = await w.call(P.editor, 'PUT', `${TABLE(p)}/steps/${id}/cells`, { features: { items: [p.item[item]], use, ...(use === 'both' ? { groups: 'some' } : {}) } })
    if (a.status !== 200) throw new Error(a.text.slice(0, 400))
  }
  return id
}
async function changeStep(p: Plan, id: string, body: Record<string, unknown>, who = P.editor, via: WorldApp = w): Promise<Answer> {
  const step = (await steps(p)).steps.find((x) => x.id === id)!
  return via.call(who, 'PATCH', `${TABLE(p)}/steps/${id}`, { version: step.version, ...body })
}

describe('what a transition step means for its places', () => {
  test('a step that is over proposes the states of its places; yes sets them, and an undo asks again', async () => {
    const p = await aPlan()
    const t0 = await add(p, ['France', 'Germany', 'Spain'])
    const [france, germany, spain] = ['France', 'Germany', 'Spain'].map((n) => placeId(t0, n)) as [string, string, string]
    const one = await aStep(p, 'Germany first', [germany], { Till: 'new', Invoice: 'new', Login: 'new' })
    const two = await aStep(p, 'France', [france, spain], {})
    expect((await steps(p)).steps.map((s) => [s.places, s.placesAnswer])).toEqual([[[germany], null], [expect.arrayContaining([france, spain]), null]])
    // planned: nothing to say yet
    expect((await read(p)).steps).toEqual([])
    expect((await changeStep(p, one, { doneOn: '2026-12-10' })).status).toBe(200)
    let t = await read(p)
    expect(t.steps).toEqual([{ planId: p.planId, stepId: one, name: 'Germany first', doneOn: '2026-12-10', places: [germany], features: 2, live: 2, pilot: 0, off: 0 }])
    expect(cells(t)).toEqual([])
    t = good(await call(P.editor, 'specs.places.answerStep', { ...p, stepId: one }, { answer: 'set' }))
    expect(cells(t)).toEqual(['Account | Germany | live 2026-12-10', 'Checkout | Germany | live 2026-12-10'])
    expect([t.steps, t.changes[0]]).toMatchObject([[], { state: null, since: null, step: 'Germany first', cells: 2, features: 2, places: 1 }])
    expect((await steps(p)).steps[0]!.placesAnswer).toBe('set')
    expect(reasonOf(await call(P.second, 'specs.places.answerStep', { ...p, stepId: one }, { answer: 'set' }))).toEqual([409, 'places_step_answered'])
    // taken back: the step asks again
    t = good<{ places: Places }>(await call(P.editor, 'specs.places.undo', { ...p, changeId: t.changes[0]!.id }, {})).places
    expect([cells(t), t.steps.length]).toEqual([[], 1])
    good(await call(P.editor, 'specs.places.answerStep', { ...p, stepId: one }, { answer: 'set' }))
    // the second step says nothing new about a feature: it holds what the first one said, for its own places
    expect((await changeStep(p, two, { doneOn: '2026-12-20' })).status).toBe(200)
    t = await read(p)
    expect(t.steps).toMatchObject([{ stepId: two, features: 2, live: 4 }])
    t = good(await call(P.editor, 'specs.places.answerStep', { ...p, stepId: two }, { answer: 'leave' }))
    expect([t.steps, cells(t).length, t.changes.length]).toEqual([[], 2, 2])
    expect((await steps(p)).steps[1]!.placesAnswer).toBe('left')
    // another day, or other places: the answer no longer holds; another name changes nothing
    expect((await changeStep(p, two, { name: 'France and Spain' })).status).toBe(200)
    expect((await read(p)).steps).toEqual([])
    expect((await changeStep(p, two, { doneOn: '2026-12-21' })).status).toBe(200)
    expect((await read(p)).steps).toMatchObject([{ doneOn: '2026-12-21', live: 4 }])
    good(await call(P.editor, 'specs.places.answerStep', { ...p, stepId: two }, { answer: 'leave' }))
    expect((await changeStep(p, two, { places: [spain] })).status).toBe(200)
    expect((await read(p)).steps).toMatchObject([{ places: [spain], live: 2 }])
    // not over after all
    expect((await changeStep(p, two, { doneOn: null })).status).toBe(200)
    expect((await read(p)).steps).toEqual([])
  })

  test('part of what a feature stands for moved: a pilot; turned off: off; dropped or not named: nothing', async () => {
    const p = await aPlan()
    const t0 = await add(p, ['Germany'])
    const germany = t0.places[0]!.id
    const one = await aStep(p, 'Half', [germany], { Till: 'new', Login: 'both', Fax: 'new' })
    await changeStep(p, one, { doneOn: '2026-12-01' })
    expect((await read(p)).steps).toMatchObject([{ features: 2, live: 0, pilot: 2 }])
    good(await call(P.editor, 'specs.places.answerStep', { ...p, stepId: one }, { answer: 'set' }))
    const two = await aStep(p, 'All, and no accounts', [germany], { Invoice: 'new', Login: 'off' })
    await changeStep(p, two, { doneOn: '2026-12-05' })
    expect((await read(p)).steps).toMatchObject([{ stepId: two, live: 1, pilot: 0, off: 1 }])
    const t = good(await call(P.editor, 'specs.places.answerStep', { ...p, stepId: two }, { answer: 'set' }))
    expect(cells(t)).toEqual(['Account | Germany | off 2026-12-05', 'Checkout | Germany | live 2026-12-05'])
    // two states in one change, taken back as one
    const back = good<{ places: Places }>(await call(P.editor, 'specs.places.undo', { ...p, changeId: t.changes[0]!.id }, {})).places
    expect(cells(back)).toEqual(['Account | Germany | pilot 2026-12-01', 'Checkout | Germany | pilot 2026-12-01'])
  })

  test('a deleted place leaves the steps; a step takes places of its project only, and none while the switch is off', async () => {
    const p = await aPlan()
    const other = await aShop([])
    const theirs = (await add(other, ['Elsewhere'])).places[0]!.id
    const t0 = await add(p, ['France', 'Germany'])
    const [france, germany] = t0.places.map((x) => x.id) as [string, string]
    const one = await aStep(p, 'Both', [france, germany], { Login: 'new' })
    for (const places of [[theirs], [crypto.randomUUID()], [france, france]]) expect((await changeStep(p, one, { places })).status).toBe(400)
    expect((await w.call(P.editor, 'POST', `${TABLE(p)}/steps`, { name: 'x', places: [theirs] })).status).toBe(400)
    good(await call(P.editor, 'specs.places.delete', { ...p, placeId: france }))
    expect((await steps(p)).steps[0]!.places).toEqual([germany])
    // who has no role of their own reads the steps without the names
    const his = await steps(p, P.passer)
    expect(his.places).toEqual({ enabled: true, named: false, word: null, list: [{ id: germany, name: null, group: null }] })
    expect((await steps(p)).places.list).toEqual([{ id: germany, name: 'Germany', group: null }])
    expect(reasonOf(await changeStep(p, one, { places: [germany] }, P.editor, off))).toEqual([403, 'feature_disabled'])
    expect((await changeStep(p, one, { places: [], name: 'No places' }, P.editor, off)).status).toBe(200)
  })
})

describe('one feature', () => {
  test('its state in every place, with the old features it stands for and a link for who may read them', async () => {
    const p = await aPlan()
    const t0 = await add(p, ['France', 'Germany'])
    good(await set(p, { features: [p.f.Checkout], places: [placeId(t0, 'Germany')], state: 'live', since: '2026-12-01' }))
    const of = async (doc: string, who = P.editor) => good<FeaturePlaces>(await call(who, 'specs.places.ofFeature', { documentId: doc }))
    const mine = await of(p.f.Checkout!)
    expect(mine.places.map((x) => [x.name, x.state, x.since])).toEqual([['France', 'not_yet', null], ['Germany', 'live', '2026-12-01']])
    const [key] = (await w.t.admin`select key from spec_projects where id = ${p.old}`) as Array<{ key: string }>
    expect(mine.old.map((o) => [o.name, o.system, o.state, o.link?.projectKey])).toEqual([['Till', 'Kärntner Kassa', 'open', key!.key], ['Invoice', 'Kärntner Kassa', 'open', key!.key]])
    expect(mine.old[0]!.link!.name).toMatch(/^feature-\d+$/)
    // no role on the old project: the name, no link
    expect((await of(p.f.Checkout!, P.newOnly)).old.map((o) => [o.name, o.link])).toEqual([['Till', null], ['Invoice', null]])
    expect((await of(p.f.Returns!)).old).toEqual([])
    // only features, and only those that are there
    const spec = await inOrg(async (tx) => (await createProjectDoc(tx, sctx, person(P.owner), p.projectId, { kind: 'system_design', scope: 'overview', name: 'design', title: 'Design' })).id)
    expect(reasonOf(await call(P.editor, 'specs.places.ofFeature', { documentId: spec }))).toEqual([409, 'not_feature'])
    expect((await call(P.editor, 'specs.places.ofFeature', { documentId: crypto.randomUUID() })).status).toBe(404)
  })

  test('the old side in a folder of the same project is not among the features', async () => {
    const s = await aShop(['Old shop', 'New shop'])
    await add(s, ['France'])
    const made = await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/spec-projects/${s.projectId}/parity`, { name: 'In one project', old: { projectId: s.projectId, folderId: s.f['Old shop'] }, new: { folderId: s.f['New shop'] } })
    if (made.status !== 201) throw new Error(made.text.slice(0, 500))
    expect((await read(s)).features.map((f) => f.title)).toEqual(['New shop'])
    expect(good<FeaturePlaces>(await call(P.editor, 'specs.places.ofFeature', { documentId: s.f['Old shop'] })).places).toEqual([])
  })
})

describe('the questions', () => {
  type ToolName = 'list_live_features' | 'search_specs' | 'list_parity'
  async function tool(who: Person, name: ToolName, args: Record<string, unknown>): Promise<{ out: any; text: string; error: boolean }> {
    const grant = await issueTestGrant({ db: w.t.db, userId: who.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
    const client = new Client({ name: 'Places test', version: '1.0.0' })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => w.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${grant.accessToken}` } } }))
    try {
      const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; structuredContent?: any; content: Array<{ text?: string }> }
      if (!r.isError) SPECS_MCP_TOOLS[name].output.parse(r.structuredContent)
      return { out: r.structuredContent, text: r.content.map((x) => x.text ?? '').join('\n'), error: r.isError === true }
    } finally {
      await client.close()
    }
  }

  test('"What can a customer in France do today?" has the rule of the old system, for Germany the new one', async () => {
    const p = await aPlan()
    expect((await tool(P.editor, 'list_live_features', { project: p.projectId })).text).toContain('no places yet')
    const t0 = await add(p, ['France', 'Germany', 'Spain'], 'Europe')
    good(await call(P.editor, 'specs.places.change', p, { word: 'countries' }))
    good(await set(p, { features: [p.f.Checkout], places: [placeId(t0, 'Germany')], state: 'live', since: '2026-12-01' }))
    good(await set(p, { features: [p.f.Checkout], places: [placeId(t0, 'Spain')], state: 'pilot' }))
    const ask = (place: string, who = P.editor, more: Record<string, unknown> = {}) => tool(who, 'list_live_features', { project: p.projectId, place, query: 'invoice', ...more })
    const inFrance = await ask('france')
    expect(inFrance.out.features).toEqual([
      { name: expect.any(String), title: 'Checkout', state: 'not_yet', since: null, counts: 'old', now: null, old: [{ name: 'Till', system: 'Kärntner Kassa', variant: null, rules: [{ ref: 'REQ-TILL-001', text: expect.stringContaining('5 cents') }], more: 0 }, { name: 'Invoice', system: 'Kärntner Kassa', variant: null, rules: [{ ref: 'REQ-OINV-001', text: expect.stringContaining('within 30 days, by letter') }], more: 0 }] },
    ])
    expect(inFrance.text).toContain('within 30 days')
    expect(inFrance.text).not.toContain('within 14 days')
    const inGermany = await ask('Germany')
    expect(inGermany.out.features).toMatchObject([{ title: 'Checkout', state: 'live', since: '2026-12-01', counts: 'new', now: { rules: [{ ref: 'REQ-NINV-001' }], more: 0 }, old: [] }])
    expect(inGermany.text).toContain('within 14 days')
    expect(inGermany.text).not.toContain('within 30 days')
    const inSpain = await ask('Spain')
    expect(inSpain.out.features[0].counts).toBe('both')
    expect(inSpain.text).toContain('within 30 days')
    expect(inSpain.text).toContain('within 14 days')

    // everything in France: what only the old system has comes last, and what nobody has there says so
    const all = await tool(P.editor, 'list_live_features', { project: p.projectId, place: 'France' })
    expect(all.out.features.map((f: any) => [f.title, f.name === null, f.counts])).toEqual([['Checkout', false, 'old'], ['Account', false, 'old'], ['Returns', false, 'none'], ['Fax', true, 'old']])
    expect(all.out).toMatchObject({ place: { name: 'France', live: 0 }, places: [], total: 4, nextCursor: null, word: 'countries' })
    // somebody who may not read the old project gets no word of its rules
    const cents = async (who: Person) => (await ask('France', who, { query: 'cents' })).out.features.map((f: any) => f.title)
    expect([await cents(P.editor), await cents(P.newOnly)]).toEqual([['Checkout'], []])
    const hisAll = await tool(P.newOnly, 'list_live_features', { project: p.projectId, place: 'France', feature: 'Checkout' })
    expect(hisAll.out.features).toMatchObject([{ title: 'Checkout', counts: 'old', old: [{ name: 'Till', rules: null }, { name: 'Invoice', rules: null }] }])
    expect(hisAll.text).toContain('may not read the rules')
    expect(hisAll.text).not.toContain('30 days')

    // the places, and one feature in each of them
    const list = await tool(P.editor, 'list_live_features', { project: p.projectId })
    expect(list.out.places.map((x: any) => [x.name, x.live, x.pilot])).toEqual([['France', 0, 0], ['Germany', 1, 0], ['Spain', 0, 1]])
    const where = await tool(P.editor, 'list_live_features', { project: p.projectId, feature: 'checkout' })
    expect(where.text).toContain('live in 1 of 3 countries')
    expect(where.out.places.map((x: any) => x.state)).toEqual(['not_yet', 'live', 'pilot'])
    // what is asked for wrongly gets a way on
    expect((await ask('Europe')).text).toContain('France, Germany, Spain')
    expect((await ask('Atlantis')).text).toContain('It has: France, Germany, Spain')
    expect(await tool(P.editor, 'list_live_features', { project: p.projectId, query: 'x' })).toMatchObject({ error: true })
    expect(await tool(P.editor, 'list_live_features', { project: p.projectId, feature: 'Nothing' })).toMatchObject({ error: true })
    expect(await ask('France', P.editor, { cursor: 'x' })).toMatchObject({ error: true })
    // no role of one's own: numbers, and an id works where a name does not
    const passing = await tool(P.passer, 'list_live_features', { project: p.projectId })
    expect(passing.text).not.toContain('Germany')
    expect(passing.out.named).toBe(false)
    const byName = await ask('Germany', P.passer)
    expect([byName.error, byName.text.includes('may not see the names')]).toEqual([true, true])
    expect((await ask(passing.out.places[1].id, P.passer)).out.features).toMatchObject([{ counts: 'new' }])
    expect((await tool(P.outsider, 'list_live_features', { project: p.projectId })).error).toBe(true)
    // a page at a time
    const paged = await tool(P.editor, 'list_live_features', { project: p.projectId, place: 'France', cursor: '3' })
    expect(paged.out.features.map((f: any) => f.title)).toEqual(['Fax'])
  })

  test('a place that is called as a variant gets the rules that hold for it, another one the marks', async () => {
    const p = await aPlan()
    await inOrg((tx) => writeMarkdown(tx, p.f.Returns!, '# Returns\n\n## Requirements\n\n- REQ-RET-001: Goods come back within {Days to return} days.\n  _Value: Days to return: 14; DE: 30_\n- REQ-RET-002: The label is free.\n  _Variants: not DE_\n'))
    const dimensions = [{ name: 'Country', variants: [{ code: 'DE', name: 'Germany' }, { code: 'CH', name: 'Switzerland' }] }]
    expect((await w.call(P.editor, 'PUT', `/api/v1/orgs/${A}/spec-projects/${p.projectId}/variants`, { dimensions, version: 0 })).status).toBe(200)
    const t0 = await add(p, ['germany', 'Spain'])
    good(await set(p, { features: [p.f.Returns], places: [placeId(t0, 'germany'), placeId(t0, 'Spain')], state: 'live', since: '2026-12-01' }))
    const ask = async (place: string, who = P.editor) => tool(who, 'list_live_features', { project: p.projectId, place, feature: 'Returns' })
    const rules = (a: { out: any }) => a.out.features[0].now.rules.map((r: any) => r.text)
    const germany = await ask('germany')
    expect([germany.out.variant, rules(germany)]).toEqual([{ code: 'DE', name: 'Germany' }, ['Goods come back within 30 days.']])
    expect(germany.text).toContain('are those for Germany (DE)')
    const spain = await ask('Spain')
    expect([spain.out.variant, rules(spain)]).toEqual([null, ['Goods come back within {Days to return} days. (Value: Days to return: 14; DE: 30)', 'The label is free. (Variants: not DE)']])
    // the rules of one variant would tell which place it is to somebody who does not see the names
    const passing = await ask(placeId(t0, 'germany'), P.passer)
    expect([passing.out.named, passing.out.variant, rules(passing)]).toEqual([false, null, rules(spain)])
  })

  test('the rules of the old system go by the variants of its own project', async () => {
    const p = await aPlan()
    const till = (await w.t.admin`select old_feature_id as id from parity_items where id = ${p.item.Till!}`)[0] as { id: string }
    await inOrg((tx) => writeMarkdown(tx, till.id, '# Till\n\n## Requirements\n\n- REQ-TILL-001: The till rounds to {Step} cents.\n  _Value: Step: 5; DE: 1_\n- REQ-TILL-002: The till prints the tax.\n  _Variants: not DE_\n'))
    const dimensions = [{ name: 'Country', variants: [{ code: 'DE', name: 'Germany' }, { code: 'CH', name: 'Switzerland' }] }]
    expect((await w.call(P.owner, 'PUT', `/api/v1/orgs/${A}/spec-projects/${p.old}/variants`, { dimensions, version: 0 })).status).toBe(200)
    const t0 = await add(p, ['Germany', 'Spain'])
    const ask = (place: string, who = P.editor) => tool(who, 'list_live_features', { project: p.projectId, place, feature: 'Checkout' })
    const old = (a: { out: any }) => { const o = a.out.features[0].old.find((x: any) => x.name === 'Till'); return [o.variant, o.rules?.map((r: any) => r.text)] }
    const germany = await ask('Germany')
    expect(old(germany)).toEqual([{ code: 'DE', name: 'Germany' }, ['The till rounds to 1 cents.']])
    expect(germany.text).toContain('Till, as it holds for Germany (DE):')
    // the new project has no variants of its own
    expect(germany.out.variant).toBeNull()
    const marks = [null, ['The till rounds to {Step} cents. (Value: Step: 5; DE: 1)', 'The till prints the tax. (Variants: not DE)']]
    expect(old(await ask('Spain'))).toEqual(marks)
    // who may not read the old project learns nothing of it, and who does not see the names not which place it is
    expect(old(await ask('Germany', P.newOnly))).toEqual([null, undefined])
  })

  test('a transition step names its places for who may see them; the search says the state in a place', async () => {
    const p = await aPlan()
    const t0 = await add(p, ['France', 'Germany'])
    const germany = placeId(t0, 'Germany')
    good(await set(p, { features: [p.f.Checkout], places: [germany], state: 'live', since: '2026-12-01' }))
    await aStep(p, 'Germany first', [germany], { Login: 'new' })
    expect((await tool(P.editor, 'list_parity', { project: p.projectId, steps: true })).out.transition.steps[0].places).toEqual({ count: 1, names: ['Germany'] })
    const his = await tool(P.passer, 'list_parity', { project: p.projectId, steps: true })
    expect([his.out.transition.steps[0].places, his.text.includes('For 1 places only')]).toEqual([{ count: 1, names: [] }, true])

    for (const id of Object.values(p.f)) await inOrg((tx) => indexDocument(tx, id))
    const search = async (query: Record<string, string>, who = P.editor) => w.call(who, 'GET', `/api/v1/orgs/${A}/specs-search?${new URLSearchParams(query)}`)
    const found = async (query: Record<string, string>, who = P.editor) => ((await search(query, who)).body as SpecsSearchPage).items.map((i) => [i.title, i.place])
    expect(await found({ q: 'password OR invoice', place: germany })).toEqual(expect.arrayContaining([['Checkout', { state: 'live', since: '2026-12-01' }], ['Account', { state: 'not_yet', since: null }]]))
    expect((await found({ q: 'invoice', projectId: p.projectId })).every(([, place]) => place === undefined)).toBe(true)
    // only the project of the place is searched, also for a person who sees more; another's place is not there
    expect((await search({ q: 'fax', place: germany })).body.items).toEqual([])
    expect((await search({ q: 'x', place: crypto.randomUUID() })).status).toBe(404)
    expect((await search({ q: 'x', place: germany, projectId: p.old })).status).toBe(404)
    expect((await search({ q: 'x', place: germany }, P.outsider)).status).toBe(404)
    const mcp = await tool(P.editor, 'search_specs', { project: p.projectId, query: 'invoice', place: 'germany' })
    expect(mcp.text).toContain('live in that place')
    expect((await tool(P.editor, 'search_specs', { query: 'invoice', place: 'Germany' })).error).toBe(true)
    expect((await tool(P.editor, 'search_specs', { project: p.projectId, query: 'invoice', place: 'Atlantis' })).error).toBe(true)
  })
})

describe('rights, the switch and the size', () => {
  const every = (s: Plan, t: Places, stepId: string): Array<[RouteName, Params, unknown?]> => {
    const at = { projectId: s.projectId }
    return [
      ['specs.places.get', at],
      ['specs.places.export', at],
      ['specs.places.ofFeature', { documentId: s.f.Checkout }],
      ['specs.places.add', at, { names: ['Mine'] }],
      ['specs.places.change', at, { word: 'mine' }],
      ['specs.places.rename', { ...at, placeId: t.places[0]!.id }, { name: 'Mine too' }],
      ['specs.places.set', at, { features: [s.f.Checkout], places: [t.places[0]!.id], state: 'not_planned' }],
      ['specs.places.undo', { ...at, changeId: t.changes[0]!.id }, {}],
      ['specs.places.answerStep', { ...at, stepId }, { answer: 'leave' }],
      ['specs.places.delete', { ...at, placeId: t.places[0]!.id }],
    ]
  }
  const READS = ['specs.places.get', 'specs.places.export', 'specs.places.ofFeature']
  async function ready(): Promise<{ p: Plan; t: Places; stepId: string }> {
    const p = await aPlan()
    const t0 = await add(p, ['France', 'Germany'])
    good(await set(p, { features: [p.f.Checkout], places: [t0.places[0]!.id], state: 'pilot' }))
    const stepId = await aStep(p, 'Over', [t0.places[1]!.id], { Login: 'new' })
    await changeStep(p, stepId, { doneOn: '2026-12-01' })
    return { p, t: await read(p), stepId }
  }

  test('roles, the other organisation, signed out, and another project', async () => {
    const { p, t, stepId } = await ready()
    const routes = every(p, t, stepId)
    expect(routes.map(([name]) => name).sort()).toEqual((Object.keys(SPECS_PLACE_ROUTES) as RouteName[]).sort())
    const other = await aShop([])
    for (const [name, params, body] of routes) {
      expect([name, (await call(null, name, params, body)).status]).toEqual([name, 401])
      expect([name, (await call(P.outsider, name, params, body)).status]).toEqual([name, 404])
      expect([name, (await call(P.outsider, name, { ...params, orgId: c.orgB.id }, body)).status]).toEqual([name, 404])
      for (const who of [P.viewer, P.passer]) expect([name, (await call(who, name, params, body)).status]).toEqual([name, READS.includes(name) ? 200 : 403])
      // a place, a change and a step of one project are not there in another
      if ('placeId' in params || 'changeId' in params) expect([name, (await call(P.editor, name, { ...params, projectId: other.projectId }, body)).status]).toEqual([name, 404])
      if ('stepId' in params) expect([name, (await call(P.editor, name, { ...params, projectId: other.projectId }, body)).status]).toEqual([name, 409])
    }
    expect(await read(p)).toEqual(t)
    for (const [name, params, body] of routes) expect([name, (await call(P.newOnly, name, params, body)).status < 300]).toEqual([name, true])
  })

  test('while the switch is off everything is read, and nothing changes', async () => {
    const { p, t, stepId } = await ready()
    for (const [name, params, body] of every(p, t, stepId)) {
      const a = await call(P.owner, name, params, body, off)
      if (!READS.includes(name)) expect([name, ...reasonOf(a)]).toEqual([name, 403, 'feature_disabled'])
      else {
        expect([name, a.status]).toEqual([name, 200])
        if (name !== 'specs.places.export') expect(a.body).toMatchObject({ enabled: false, mayEdit: false, named: true, places: [{ name: 'France' }, { name: 'Germany' }] })
      }
    }
    expect(await read(p)).toEqual(t)
    await w.t.admin`update spec_projects set archived_at = now() where id = ${p.projectId}`
    expect((await call(P.owner, 'specs.places.add', p, { names: ['Late'] })).status).toBeGreaterThanOrEqual(400)
  })

  test('the project goes with everything, and a person who leaves takes nothing with them', async () => {
    const { p, t } = await ready()
    await w.t.admin`update feature_place_changes set by_user = null where project_id = ${p.projectId}`
    expect((await read(p)).changes[0]!.by).toBeNull()
    expect(t.changes[0]!.by).not.toBeNull()
    await w.t.admin`delete from spec_projects where id = ${p.projectId}`
    const [left] = (await w.t.admin`select (select count(*) from project_places where project_id = ${p.projectId})::int + (select count(*) from feature_place_states where project_id = ${p.projectId})::int + (select count(*) from feature_place_changes where project_id = ${p.projectId})::int as n`) as Array<{ n: number }>
    expect(left!.n).toBe(0)
  })

  test('1,000 features in 100 places are answered in a part of two seconds, set as one action, and taken back', async () => {
    const s = await aShop([])
    await w.t.admin`insert into spec_documents (id, org_id, project_id, kind, name, title, position, markdown, markdown_sha256, size_bytes) select gen_random_uuid(), ${A}, ${s.projectId}, 'feature', 'big-' || n, 'Feature ' || n, 'a' || lpad(n::text, 4, '0') || 'v', '', repeat('0', 64), 0 from generate_series(1, 1000) n`
    // PostgreSQL counts a table by itself within a minute. In one that nobody ever counted, the check that a cell names a feature that is there
    // reads all features of the organisation for each of the 50,000 cells, by another index that looks as good
    await w.t.admin.unsafe('analyze spec_documents')
    const t0 = await add(s, Array.from({ length: 100 }, (_, n) => `Site ${n}`))
    expect(t0.features).toHaveLength(1_000)
    const timed = async <T>(what: string, run: () => Promise<T>, within = TWO): Promise<T> => {
      const from = performance.now()
      const out = await run()
      const ms = Math.round(performance.now() - from)
      console.log(`${what}: ${ms} ms`)
      expect(ms).toBeLessThan(within)
      return out
    }
    // 50,000 states in one press may take two seconds: every other feature live everywhere, then three more states, so that a feature has several
    const live = await timed('set 50,000 cells', async () => good(await set(s, { features: t0.features.filter((_, n) => n % 2 === 0).map((f) => f.id), places: t0.places.map((p) => p.id), state: 'live', since: '2026-12-01' })), 2 * TWO)
    for (const [n, state] of (['pilot', 'not_planned', 'off'] as const).entries()) good(await set(s, { features: t0.features.map((f) => f.id), places: t0.places.slice(n * 20, n * 20 + 10).map((p) => p.id), state, ...(state === 'off' ? { since: '2026-12-02' } : {}) }))
    const t = await timed('read 1,000 x 100', () => read(s))
    expect(cells(t)).toHaveLength(500 * 100 + 500 * 30)
    const back = await timed('undo', async () => good<{ undone: number; kept: number }>(await call(P.editor, 'specs.places.undo', { ...s, changeId: live.changes[0]!.id }, {})), 2 * TWO)
    expect([back.undone, back.kept]).toEqual([35_000, 15_000])
    await timed('export', async () => good(await call(P.editor, 'specs.places.export', s)))
  })
})
