/**
 * IMP-8 on PostgreSQL: what was measured of today's system and the targets set from it, through the real routes, with
 * suggestions on SPC-04's co-editing service.
 *
 * - A made-up month of a nightly run: the page's answer and the requirement name the average and the worst day with its date;
 *   the suggestion changes nothing until a person accepts it, and brings the measurement as the source of each criterion.
 * - 300 ms and 0.3 s are one value and one file; two kinds of unit under one name are refused; a month without its end says so.
 * - A second file after the change: slower by 18 %, and the requirement is one of the sources to check, once told; "Still
 *   right" takes the new values, a deleted import takes its mark along, an older file brought later is not today's.
 * - Targets that cannot be made refuse the whole call; one suggestion with targets at a time; a German document.
 * - Roles, a script's API token, another organisation, the kill switch, the limit, a check that keeps nothing. No name or
 *   value is in a log line, an audit entry, an activity row or a notification.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { excelFile } from '@nexgile/file-readers/testing/excel-file'
import { NO_TABLES, savedTables } from '@nexgile/file-readers/testing/saved-tables'
import { MEASUREMENT_LIMITS, SPECS_MEASUREMENT_ROUTES, SourcesToCheck, type ImportedMeasurements, type Measurements, type SuggestedMeasuredTargets } from '@nexgile/platform-client'
import { qualityTargetsOf } from '@nexgile/spec-model/quality-targets'
import { authHeaders } from '../../../test/helpers/sign-in.ts'
import { oneAfterTheOther } from '../../../test/helpers/at-once.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { insertToken } from '../../modules/api-tokens/store.ts'
import { WebSocketRouteRegistry } from '../../server.ts'
import { applyServerChange, readLiveDocument, startCollab, type CollabService } from '../collab/index.ts'
import { createProjectDoc } from '../project-docs.ts'
import { useShownSourcesSwitch, useSourceChangesSwitch } from '../source-changes/switch.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'
import { startSuggestions, suggestionsEnv } from '../suggestions.ts'

setDefaultTimeout(60_000)

type Who = 'owner' | 'editor' | 'commenter' | 'viewer' | 'outsider'
let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let off: WorldApp
let collab: CollabService
let stop = () => {}
let sctx: SpecsContext
let A = ''
const P = {} as Record<Who, Person>

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'mea')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['editor', 'commenter', 'viewer'] as const) {
    P[who] = await w.signIn(`mea-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  app = w.app({ config: { port: 0, internalPort: 0 } })
  collab = await startCollab({ db: w.t.db, config: app.config.specsCollab, logger: app.deps.logger, authenticator: app.deps.authenticator, audit: app.deps.auditSink, now: () => w.clock.now, webSockets: new WebSocketRouteRegistry(), flags: w.deps.flags })
  stop = startSuggestions(suggestionsEnv(w.deps))
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.measurements', { enabled: false }]])), logger: w.deps.logger })
  await flags.start()
  off = w.app({ deps: { flags } })
}, 120_000)

/** Words that must never be in a log line, an audit entry, an activity row or a notification. */
const SECRETS = ['Nightly run', 'Payroll', 'answer time', 'Control-M', '05:25', 'anna@web-post.test', 'the night shift says']
afterAll(async () => {
  stop()
  const kept = ((await w.t.admin`
    select details::text as t from audit_events where org_id = ${A} union all select data::text from spec_activity where org_id = ${A}
    union all select payload::text from notifications where type = 'specs.source.changed'`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const logs = [...w.lines, ...app.lines, ...off.lines].join('\n')
  await collab?.close()
  await w?.close()
  expect(kept).toContain('project_id')
  for (const secret of SECRETS) expect([secret, kept.includes(secret), logs.includes(secret)]).toEqual([secret, false, false])
}, 60_000)

beforeEach(() => {
  w.clock.now += 3_601_000
  switches(true)
})

// ---- helpers ----

function switches(measurements: boolean) {
  useSourceChangesSwitch(() => true)
  useShownSourcesSwitch(() => ({ sources: true, code: true, frames: true, configRows: true, measurements, shared: true }))
}
const person = (who: Person) => ({ userId: who.userId, source: 'person' as const })
const inOrg = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, fn, { userId: P.owner.userId })
type RouteName = keyof typeof SPECS_MEASUREMENT_ROUTES
const pathOf = (name: RouteName, params: Record<string, string>, query?: Record<string, string>) => SPECS_MEASUREMENT_ROUTES[name].path.replace(/:(\w+)/g, (_, k: string) => params[k] ?? A) + (query ? `?${new URLSearchParams(query)}` : '')
async function call(who: Person | null, name: RouteName, params: Record<string, string>, body?: unknown, via: WorldApp = w): Promise<Answer> {
  const r = SPECS_MEASUREMENT_ROUTES[name]
  const a = await via.call(who, r.method, pathOf(name, params), body)
  if (a.status < 300) r.response.parse(a.body)
  return a
}
interface Send {
  query?: Record<string, string>
  token?: string
  type?: string
  via?: WorldApp
}
const EXCEL = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
async function send(who: Person | null, projectId: string, file: string | Uint8Array, o: Send = {}): Promise<Answer> {
  const headers = { ...(who ? authHeaders(who, new URL(BASE).origin) : {}), ...(o.token ? { authorization: `Bearer ${o.token}` } : {}), 'content-type': o.type ?? 'text/csv' }
  const res = await (o.via ?? w).fetch(`${BASE}${pathOf('specs.measurements.import', { projectId }, o.query)}`, { method: 'POST', headers, body: file })
  const text = await res.text()
  const body = text ? JSON.parse(text) : null
  if (res.status < 300) SPECS_MEASUREMENT_ROUTES['specs.measurements.import'].response.parse(body)
  return { status: res.status, headers: res.headers, text, body } as Answer
}
function good<T>(a: Answer, status = 200): T {
  if (a.status !== status) throw new Error(`answered ${a.status} ${a.text.slice(0, 600)}`)
  return a.body as T
}
const bring = async (projectId: string, file: string, o: Send = {}) => good<ImportedMeasurements>(await send(P.editor, projectId, file, o), 201)
const list = async (projectId: string, who = P.editor) => good<Measurements>(await call(who, 'specs.measurements.list', { projectId }))

let keys = 0
async function aProject(): Promise<string> {
  const n = ++keys
  return inOrg(async (tx) => {
    const project = await createProject(tx, sctx, person(P.owner), { name: 'New payroll', key: `M${String.fromCharCode(65 + (n % 26))}${String.fromCharCode(65 + Math.floor(n / 26))}`, description: 'IMP-8', visibility: 'private' })
    for (const role of ['editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, person(P.owner), project.id, P[role].userId, role)
    return project.id
  })
}
const ENGLISH = '# Requirements Document: Runs\n\n## Requirements\n\n### Requirement 1: Pay\n\n**User Story:** As a clerk, I want the run, so that people are paid\n\n#### Acceptance Criteria\n\n1. WHEN a month ends THE system SHALL pay every person\n'
async function aSpec(projectId: string, markdown = ENGLISH): Promise<string> {
  const { documents } = await inOrg((tx) => createSpec(tx, sctx, person(P.editor), projectId, { name: `Runs ${++keys}`, type: 'feature', markdown: { requirements: markdown } }))
  return documents.find((d) => d.kind === 'requirements')!.id
}
const textNow = async (documentId: string) => (await readLiveDocument(A, documentId, ({ doc, adapter, kind }) => adapter.toMarkdown(doc, kind)))!
const suggest = (projectId: string, documentId: string, targets: Array<Record<string, unknown>>, o: { who?: Person; via?: WorldApp; over?: Record<string, unknown> } = {}) => call(o.who ?? P.editor, 'specs.measurements.suggest', { projectId }, { documentId, targets, ...o.over }, o.via)
const accept = async (id: string) => expect((await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/suggestions/${id}/accept`)).status).toBe(200)
const suggestions = async (documentId: string) => Number(((await w.t.admin`select count(*)::int as n from spec_suggestions where document_id = ${documentId}`) as Array<{ n: number }>)[0]!.n)
const toCheck = async (projectId: string, who = P.editor) => SourcesToCheck.parse(good(await w.call(who, 'GET', `/api/v1/orgs/${A}/spec-projects/${projectId}/sources-to-check`)))
const confirm = (documentId: string, sourceId: string, changedAt: string, who = P.editor) => w.call(who, 'POST', `/api/v1/orgs/${A}/documents/${documentId}/sources/${sourceId}/confirm`, { changedAt })

const HEAD = 'name,value,unit,period,source\n'
const day = (d: number, month: number) => `2026-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`
const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
/** A month of the nightly run: it ends at 04:50 on average, and on the last day at 05:25. `later`: by so many minutes. */
function nights(month: number, days = 30, later = 0): string {
  const lines: string[] = []
  for (let d = 1; d <= days; d++) {
    lines.push(`Nightly run: start,22:00,time,${day(d, month)},Control-M`)
    lines.push(`Nightly run: end,${clock((d === 30 ? 325 : d % 2 ? 285 : 293) + later)},time,${day(d, month)},Control-M`)
    lines.push(`Nightly run: records,${d === 30 ? 1_200_000 : 900_000},records,${day(d, month)},Control-M`)
  }
  return `${HEAD}${lines.join('\n')}\n`
}
const answers = (month: number, value: string, unit: string) => `${HEAD}${Array.from({ length: 30 }, (_, i) => `Search: answer time,${value},${unit},${day(i + 1, month)},Control-M`).join('\n')}\n`

// ---- the tests ----

describe('a month of the nightly run', () => {
  test('the requirement names the average and the worst day with its date, and rests on the measurement', async () => {
    const projectId = await aProject()
    const documentId = await aSpec(projectId)
    const file = await bring(projectId, nights(11))
    expect(file).toMatchObject({ already: false, rows: 90, from: '2026-11-01', to: '2026-11-30', marked: 0 })
    const { items, imports, mayEdit } = await list(projectId, P.viewer)
    expect([items.map((i) => i.series.name), mayEdit]).toEqual([['Nightly run: start', 'Nightly run: end', 'Nightly run: records'], false])
    expect(items[1]!.series).toMatchObject({ dimension: 'clock', worst: 325, worstAt: { from: '2026-11-30', to: '2026-11-30' }, hasMonthEnd: true, values: 30 })
    expect(Math.round(items[1]!.series.average)).toBe(290)
    expect(imports).toMatchObject([{ rows: 90, names: 3, from: '2026-11-01', to: '2026-11-30', sources: ['Control-M'], by: { id: P.editor.userId } }])

    const made = good<SuggestedMeasuredTargets>(await suggest(projectId, documentId, [{ measurement: 'nightly run: END', margin: 5 }, { measurement: 'Nightly run: records', margin: 25, measuredBy: 'the report of the scheduler' }], { over: { note: 'the night shift says so' } }), 201)
    const sentence = 'WHEN the nightly run starts at 22:00 with 1,200,000 records THEN THE system SHALL finish by 05:30 (today, November 2026: 04:50 on average, 05:25 on the worst day, 30 November 2026)'
    expect(made.criteria.map((x) => [x.id, x.measurement])).toEqual([['2.1', 'Nightly run: end'], ['2.2', 'Nightly run: records']])
    expect(made.criteria[0]!.text).toBe(sentence)
    // nothing is in the document before a person accepts it, and nothing counts as its source
    expect(await textNow(documentId)).not.toContain('nightly run')
    expect((await list(projectId)).items[1]!.places).toMatchObject([{ anchor: '2.1', proposed: true, limit: 330, changed: false, beyond: false }])
    await accept(made.suggestionId)
    const markdown = await textNow(documentId)
    expect(markdown).toContain(sentence)
    expect(qualityTargetsOf(markdown).targets.map((t) => [t.criterionId, t.measuredBy])).toEqual([['2.1', null], ['2.2', 'the report of the scheduler']])
    const sources = good<{ items: Array<Record<string, any>> }>(await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/documents/${documentId}/sources`)).items
    expect(sources.map((s) => [s.anchor, s.kind, s.state, s.name])).toEqual([['2.1', 'measurement', 'active', 'Nightly run: end'], ['2.2', 'measurement', 'active', 'Nightly run: records']])
    expect(sources[0]).toMatchObject({ quote: 'today, November 2026: 04:50 on average, 05:25 on the worst day, 30 November 2026', measurement: { limit: 330, share: null, state: 'same', now: null, seen: { worst: 325, sources: ['Control-M'] } } })
  })

  test('28 days of a month say that its end is missing', async () => {
    const projectId = await aProject()
    const file = await bring(projectId, nights(11, 28))
    expect(file.items.map((i) => i.series.hasMonthEnd)).toEqual([false, false, false])
    expect((await list(projectId)).items.every((i) => !i.series.hasMonthEnd)).toBe(true)
  })

  test('in a German document the sentence is German', async () => {
    const projectId = await aProject()
    const documentId = await aSpec(projectId, '# Anforderungsdokument: Läufe\n\n## Anforderungen\n\n### Anforderung 1: Zahlen\n\n**User Story:** Als Sachbearbeiter möchte ich den Lauf, damit alle bezahlt werden\n\n#### Akzeptanzkriterien\n\n1. WENN ein Monat endet, MUSS das System jede Person bezahlen\n')
    await bring(projectId, nights(11))
    const made = good<SuggestedMeasuredTargets>(await suggest(projectId, documentId, [{ measurement: 'Nightly run: end', margin: 0, what: 'der Nachtlauf' }]), 201)
    expect(made.criteria[0]!.text).toContain('30. November 2026')
    expect(made.criteria[0]!.text).toStartWith('WENN der Nachtlauf')
  })
})

describe('units', () => {
  test('a file that Excel saved, as CSV and as a workbook, is the same file; what is no table says what it is', async () => {
    const projectId = await aProject()
    const table = [['name', 'value', 'unit', 'period', 'source'], ['Übergabe', '1.5', 's', '2026-11-29', 'Büro'], ['Übergabe', '2.5', 's', '2026-11-30', 'Büro']]
    const ids = new Set<string>()
    for (const [form, file] of Object.entries(savedTables(table))) {
      const its = good<ImportedMeasurements>(await send(P.editor, projectId, file, { type: form.includes('workbook') ? EXCEL : 'text/csv' }), 201)
      expect([form, its.already]).toEqual([form, ids.size > 0])
      ids.add(its.importId!)
    }
    expect(ids.size).toBe(1)
    expect((await list(projectId)).importsInAll).toBe(1)
    // a workbook does not ask how the numbers are written
    const book = excelFile({ sheets: [{ name: 'S', rows: [table[0]!, ['Übergabe', 1.5, 's', '2026-11-29', 'Büro'], ['Übergabe', 2.5, 's', '2026-11-30', 'Büro']] }] })
    expect(good<ImportedMeasurements>(await send(P.editor, projectId, book, { type: EXCEL, query: { decimal: 'comma' } }), 201).already).toBe(true)
    for (const [reason, files] of Object.entries(NO_TABLES))
      for (const file of files) {
        const refused = await send(P.editor, projectId, file)
        expect([refused.status, refused.body.error.details]).toEqual([400, { reason }])
      }
    expect((await list(projectId)).importsInAll).toBe(1)
  })
  test('300 ms and 0.3 s are the same value and the same file; a time and a size under one name are refused', async () => {
    const projectId = await aProject()
    const first = await bring(projectId, answers(11, '300', 'ms'))
    const again = await bring(projectId, answers(11, '0.3', 's'))
    expect(again).toMatchObject({ already: true, importId: first.importId, marked: 0 })
    expect((await list(projectId)).importsInAll).toBe(1)
    const comma = await bring(projectId, answers(11, '0,3', 's').replaceAll(',', ';').replaceAll('0;3', '0,3'), { query: { decimal: 'comma' } })
    expect(comma.already).toBe(true)
    const mixed = await send(P.editor, projectId, `${HEAD}Search: answer time,300,ms,2026-11-01,\nSearch: answer time,3,GB,2026-11-02,\n`)
    expect([mixed.status, mixed.body.error.details]).toEqual([400, { reason: 'units_mixed', column: 'unit', row: 3 }])
    const bad = await send(P.editor, projectId, `${HEAD}Search: answer time,300,ms,2026-11-01,\nSearch: answer time,Payroll,ms,2026-11-02,\n`)
    expect([bad.status, bad.body.error.details]).toEqual([400, { reason: 'value_not_read', column: 'value', row: 3 }])
    expect(bad.text).not.toContain('Payroll')
    expect((await list(projectId)).importsInAll).toBe(1)
  })
})

describe('a second file after the change', () => {
  test('slower by 18 percent marks the requirement, tells who looks after it once, and "Still right" takes the new values', async () => {
    const projectId = await aProject()
    const documentId = await aSpec(projectId)
    await bring(projectId, answers(10, '500', 'ms'))
    const made = good<SuggestedMeasuredTargets>(await suggest(projectId, documentId, [{ measurement: 'Search: answer time', margin: 50 }]), 201)
    expect(made.criteria[0]!.text).toContain('SHALL answer 95 of 100 calls within 750 ms')
    await accept(made.suggestionId)
    expect((await toCheck(projectId)).items).toEqual([])

    // looked at first: nothing is kept
    const looked = await bring(projectId, answers(11, '0.59', 's'), { query: { check: 'true' } })
    expect(looked).toMatchObject({ importId: null, already: false, marked: 0, items: [{ change: { percent: 18 }, before: { average: 500 } }] })
    expect((await list(projectId)).importsInAll).toBe(1)
    w.clock.now += 60_000
    const second = await bring(projectId, answers(11, '0.59', 's'))
    expect(second).toMatchObject({ marked: 1, items: [{ change: { percent: 18 } }] })
    expect((await list(projectId)).items).toMatchObject([{ change: { percent: 18 }, before: { average: 500 }, places: [{ anchor: '2.1', changed: true, beyond: false }] }])

    const open = await toCheck(projectId)
    expect(open.counts).toMatchObject({ all: 1 })
    expect(open.items).toMatchObject([{ source: { kind: 'measurement', name: 'Search: answer time', measurement: { state: 'changed', change: { percent: 18 }, beyond: false, seen: { average: 500 }, now: { average: 590 } } }, document: { id: documentId } }])
    expect(open.items[0]!.allowed).toContain('confirm')
    const told = async () => ((await w.t.admin`select payload from notifications where type = 'specs.source.changed' and payload->>'projectId' = ${projectId}`) as Array<{ payload: any }>).map((r) => r.payload.count)
    // each approver and who made the spec, once
    const first = await told()
    expect([first.length > 0, new Set(first)]).toEqual([true, new Set([1])])
    expect(((await w.t.admin`select data from spec_activity where project_id = ${projectId} and verb = 'specs.source.changed'`) as unknown[]).length).toBe(1)

    const source = open.items[0]!.source
    expect((await confirm(documentId, source.id, source.measurement!.changedAt!, P.viewer)).status).toBe(403)
    // a third file came meanwhile: what the person looked at is over
    w.clock.now += 60_000
    await bring(projectId, answers(12, '610', 'ms').replace(/^Search.*2026-12-(2[5-9]|30).*\n/gm, ''))
    const stale = await confirm(documentId, source.id, source.measurement!.changedAt!)
    expect([stale.status, stale.body.error.details]).toEqual([409, { reason: 'changed_again' }])
    const now = (await toCheck(projectId)).items[0]!.source
    expect(now.measurement!.change).toEqual({ percent: 22 })
    // said while a file is imported: it waits for the project's measurements, and has nothing that the import asks for next
    const said = await oneAfterTheOther(
      w,
      (tx) => tx`select pg_advisory_xact_lock(hashtextextended(${`measurements:${A}:${projectId}`}, 0))`,
      () => confirm(documentId, now.id, now.measurement!.changedAt!),
      async (tx) => {
        await tx`select 1 from requirement_sources where id = ${now.id} for no key update`
        await tx`select 1 from requirement_source_measurements where source_id = ${now.id} for update`
      },
    )
    expect(said.body).toMatchObject({ measurement: { state: 'same', now: null, seen: { average: 610 }, limit: 750 }, confirmed: { by: P.editor.userId } })
    expect((await toCheck(projectId)).items).toEqual([])
    // the same day tells nobody a second time of the same project
    expect(await told()).toEqual(first)
  })

  test('a target from the new values takes the place of the one that is there, with its words, its note and its number', async () => {
    const projectId = await aProject()
    const documentId = await aSpec(projectId)
    await bring(projectId, answers(10, '500', 'ms'))
    const first = good<SuggestedMeasuredTargets>(await suggest(projectId, documentId, [{ measurement: 'Search: answer time', margin: 50, what: 'the search', measuredBy: 'load test LT-1' }], { over: { called: 'web shop' } }), 201)
    expect(first.criteria).toMatchObject([{ id: '2.1' }])
    expect(first.criteria[0]!.instead).toBeUndefined()
    await accept(first.suggestionId)
    const before = await textNow(documentId)
    expect(before).toContain('1. WHEN the search is called THEN THE web shop SHALL answer 95 of 100 calls within 750 ms (today, 1 to 30 October 2026')

    w.clock.now += 60_000
    await bring(projectId, answers(11, '900', 'ms') + nights(11).slice(HEAD.length))
    expect((await toCheck(projectId)).items.map((i) => i.source.anchor)).toEqual(['2.1'])
    const next = [{ measurement: 'Search: answer time', margin: 10 }, { measurement: 'Nightly run: records', margin: 50 }]
    const second = good<SuggestedMeasuredTargets>(await suggest(projectId, documentId, next), 201)
    expect(second.criteria).toMatchObject([{ id: '2.1', instead: true, text: 'WHEN the search is called THEN THE web shop SHALL answer 95 of 100 calls within 990 ms (today, November 2026: 900 ms on average, 900 ms for 95 of 100, 900 ms on the worst day, 30 November 2026)' }, { id: '2.2' }])
    expect(second.criteria[1]!.text).toContain('THEN THE web shop SHALL process them')
    // only what changes is marked, and nothing of the text changes before somebody accepts
    const [row] = (await w.t.admin`select before_text as before, after_text as after from spec_suggestions where id = ${second.suggestionId}`) as Array<{ before: string; after: string }>
    expect(row!.before).not.toContain('WHEN the search')
    expect(await textNow(documentId)).toBe(before)
    // asked once more while it waits: not a second one
    expect((await suggest(projectId, documentId, next.slice(0, 1))).body.error.details).toEqual({ reason: 'targets_waiting' })

    await accept(second.suggestionId)
    const after = await textNow(documentId)
    expect(after).toContain(`1. ${second.criteria[0]!.text}\n\n   _Quality target: Answer time. Measured by: load test LT-1_\n`)
    expect(after).toContain(`2. ${second.criteria[1]!.text}`)
    expect(after).not.toContain('750 ms')
    // the new values are its only source, and nothing is left to check
    const sources = good<{ items: Array<Record<string, any>> }>(await w.call(P.editor, 'GET', `/api/v1/orgs/${A}/documents/${documentId}/sources`)).items.filter((s) => s.anchor === '2.1')
    expect(sources).toMatchObject([{ kind: 'measurement', measurement: { state: 'same', seen: { average: 900 }, limit: 990 } }])
    expect((await toCheck(projectId)).items).toEqual([])
    expect((await list(projectId)).items.find((i) => i.series.name === 'Search: answer time')!.places).toMatchObject([{ anchor: '2.1', limit: 990, beyond: false }])
    // the very same target is there already
    expect((await suggest(projectId, documentId, next.slice(0, 1))).body.error.details).toEqual({ reason: 'targets_there' })
  })

  test('a criterion that a person wrote in other words gets the whole new sentence; one that is gone gets a number of its own', async () => {
    const projectId = await aProject()
    const documentId = await aSpec(projectId)
    await bring(projectId, answers(10, '500', 'ms'))
    const [target] = [[{ measurement: 'Search: answer time', margin: 0 }]]
    const made = good<SuggestedMeasuredTargets>(await suggest(projectId, documentId, target!), 201)
    await accept(made.suggestionId)
    const write = (from: string, to: string) => applyServerChange(A, documentId, { kind: 'api', actorUserId: P.editor.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, adapter.toMarkdown(doc, kind).replace(from, to), kind, 'api'))
    await write(made.criteria[0]!.text, 'IF somebody searches THEN THE system SHALL answer within 500 ms')
    await bring(projectId, answers(11, '900', 'ms'))
    const again = good<SuggestedMeasuredTargets>(await suggest(projectId, documentId, target!), 201)
    expect(again.criteria).toMatchObject([{ id: '2.1', instead: true }])
    expect(again.criteria[0]!.text).toStartWith('WHEN Search is called THEN THE system SHALL answer 95 of 100 calls within 900 ms')
    expect((await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/suggestions/${again.suggestionId}/reject`)).status).toBe(200)
    expect(await textNow(documentId)).toContain('1. IF somebody searches THEN')

    await write('1. IF somebody searches THEN THE system SHALL answer within 500 ms\n\n   _Quality target: Answer time_\n', '')
    const third = good<SuggestedMeasuredTargets>(await suggest(projectId, documentId, target!), 201)
    expect(third.criteria).toMatchObject([{ id: '2.1' }])
    expect(third.criteria[0]!.instead).toBeUndefined()
  })

  test('beyond the limit; an import that is deleted takes its mark along; more to do within the limit is no reason', async () => {
    const projectId = await aProject()
    const documentId = await aSpec(projectId)
    const file = await bring(projectId, nights(10))
    const made = good<SuggestedMeasuredTargets>(await suggest(projectId, documentId, [{ measurement: 'Nightly run: end', margin: 5 }, { measurement: 'Nightly run: records', margin: 50 }]), 201)
    // it is held against the newest values while it still waits, and counts once it is accepted
    const later = await bring(projectId, nights(11, 30, 10).replaceAll('1200000', '1500000'))
    expect(later.items[1]!.change).toEqual({ minutes: 10 })
    expect((await toCheck(projectId)).items).toEqual([])
    await accept(made.suggestionId)
    const open = await toCheck(projectId)
    expect(open.items.map((i) => [i.source.anchor, i.source.measurement!.change, i.source.measurement!.beyond])).toEqual([['2.1', { minutes: 10 }, true]])
    expect((await list(projectId)).items.map((i) => i.places.map((p) => [p.anchor, p.changed, p.beyond]))).toEqual([[], [['2.1', true, true]], [['2.2', false, false]]])

    const left = good<Measurements>(await call(P.editor, 'specs.measurements.delete', { projectId, importId: later.importId! }))
    expect(left.imports.map((i) => i.id)).toEqual([file.importId!])
    expect((await toCheck(projectId)).items).toEqual([])
    // and without the file it was set from, a target keeps what it was set with
    good(await call(P.editor, 'specs.measurements.delete', { projectId, importId: file.importId! }))
    const sources = good<{ items: Array<Record<string, any>> }>(await w.call(P.editor, 'GET', `/api/v1/orgs/${A}/documents/${documentId}/sources`)).items
    expect(sources[0]).toMatchObject({ kind: 'measurement', measurement: { state: 'same', seen: { worst: 325 } } })
    expect((await call(P.editor, 'specs.measurements.delete', { projectId, importId: file.importId! })).status).toBe(404)
  })

  test('worse values come after the suggestion was rejected, and the rejection is undone: they are held against its targets all the same', async () => {
    const projectId = await aProject()
    const documentId = await aSpec(projectId)
    await bring(projectId, nights(10))
    const made = good<SuggestedMeasuredTargets>(await suggest(projectId, documentId, [{ measurement: 'Nightly run: end', margin: 5 }]), 201)
    const id = made.suggestionId
    good(await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/suggestions/${id}/reject`))
    await bring(projectId, nights(11, 30, 10))
    expect(good<{ undone: Array<{ id: string }> }>(await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/documents/${documentId}/suggestions/undo`, { ids: [id] })).undone).toMatchObject([{ id }])
    await accept(id)
    expect((await toCheck(projectId)).items.map((i) => [i.source.anchor, i.source.measurement!.change, i.source.measurement!.beyond])).toEqual([['2.1', { minutes: 10 }, true]])
  })

  test('whoever changes the limit in the sentence changes the target; in words of its own the limit is the one it was set with', async () => {
    const projectId = await aProject()
    const documentId = await aSpec(projectId)
    await bring(projectId, nights(10))
    const made = good<SuggestedMeasuredTargets>(await suggest(projectId, documentId, [{ measurement: 'Nightly run: end', margin: 60 }]), 201)
    await accept(made.suggestionId)
    const write = (from: string, to: string) => applyServerChange(A, documentId, { kind: 'api', actorUserId: P.editor.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, adapter.toMarkdown(doc, kind).replace(from, to), kind, 'api'))
    const placeNow = async () => (await list(projectId)).items.flatMap((i) => i.places)[0]!
    const sourceNow = async () => good<{ items: Array<Record<string, any>> }>(await w.call(P.editor, 'GET', `/api/v1/orgs/${A}/documents/${documentId}/sources`)).items[0]!.measurement
    expect(await placeNow()).toMatchObject({ anchor: '2.1', limit: 385, beyond: false })

    await write('SHALL finish by 06:25', 'SHALL finish by 05:30')
    expect(await placeNow()).toMatchObject({ limit: 330, beyond: false })
    expect(await sourceNow()).toMatchObject({ limit: 330, state: 'same' })
    // ten minutes later is no reason by itself: that it is beyond the limit of now is one
    expect((await bring(projectId, nights(11, 30, 10))).marked).toBe(1)
    expect(await placeNow()).toMatchObject({ limit: 330, beyond: true, changed: true })
    expect((await toCheck(projectId)).items.map((i) => [i.source.anchor, i.source.measurement!.limit, i.source.measurement!.beyond])).toEqual([['2.1', 330, true]])
    expect((await placeNow()).reworded).toBeUndefined()

    await write('SHALL finish by 05:30', 'SHALL be done before breakfast')
    expect(await placeNow()).toMatchObject({ limit: 385, reworded: true, beyond: false })
    expect(await sourceNow()).toMatchObject({ limit: 385, reworded: true })
  })

  test('a file about earlier days that comes later is not compared and marks nothing', async () => {
    const projectId = await aProject()
    const documentId = await aSpec(projectId)
    await bring(projectId, answers(11, '500', 'ms'))
    await accept(good<SuggestedMeasuredTargets>(await suggest(projectId, documentId, [{ measurement: 'Search: answer time', margin: 10 }]), 201).suggestionId)
    w.clock.now += 60_000
    const old = await bring(projectId, answers(9, '900', 'ms'))
    expect(old).toMatchObject({ marked: 0, items: [{ before: null, change: null }] })
    expect((await list(projectId)).items).toMatchObject([{ series: { average: 500 }, before: { average: 900 }, change: { percent: -44 } }])
    expect((await toCheck(projectId)).items).toEqual([])
  })
})

describe('targets that cannot be made', () => {
  test('one of them refuses the call, by its place and why; nothing is written', async () => {
    const projectId = await aProject()
    const documentId = await aSpec(projectId)
    await bring(projectId, nights(11))
    const refused = await suggest(projectId, documentId, [
      { measurement: 'Nightly run: end', margin: 5 },
      { measurement: 'Payroll: end', margin: 5 },
      { measurement: 'Nightly run: start', margin: 5 },
      { measurement: 'nightly RUN: end', margin: 10 },
      { measurement: 'Nightly run: records', margin: -200 },
    ])
    expect(refused.status).toBe(400)
    expect(refused.body.error.details).toEqual({ targets: [{ index: 1, problem: 'not_found' }, { index: 2, problem: 'no_target' }, { index: 3, problem: 'twice' }, { index: 4, problem: 'margin' }] })
    const vague = await suggest(projectId, documentId, [{ measurement: 'Nightly run: end', margin: 5, what: 'the fast run' }])
    expect(vague.body.error.details.targets).toMatchObject([{ index: 0, problem: 'words' }])
    expect(await suggestions(documentId)).toBe(0)
  })

  test('one suggestion with targets at a time; only requirements; not one of another project', async () => {
    const projectId = await aProject()
    const documentId = await aSpec(projectId)
    await bring(projectId, nights(11))
    const end = [{ measurement: 'Nightly run: end', margin: 5 }]
    good(await suggest(projectId, documentId, end), 201)
    const second = await suggest(projectId, documentId, [{ measurement: 'Nightly run: records', margin: 5 }])
    expect([second.status, second.body.error.details]).toEqual([409, { reason: 'targets_waiting' }])
    const product = await inOrg((tx) => createProjectDoc(tx, sctx, person(P.editor), projectId, { kind: 'feature', name: 'runs', title: 'Runs' }))
    expect((await suggest(projectId, product.id, end)).status).toBe(400)
    const elsewhere = await aSpec(await aProject())
    expect((await suggest(projectId, elsewhere, end)).status).toBe(404)
    expect(await suggestions(elsewhere)).toBe(0)
  })
})

describe('who may', () => {
  test('everyone of the project reads; editors import and delete; whoever suggests may set targets; nobody else sees anything', async () => {
    const projectId = await aProject()
    const documentId = await aSpec(projectId)
    const file = nights(11)
    for (const who of ['commenter', 'viewer'] as const) expect((await send(P[who], projectId, file)).status).toBe(403)
    expect((await send(P.outsider, projectId, file)).status).toBe(404)
    expect((await send(null, projectId, file)).status).toBe(401)
    const { importId } = await bring(projectId, file)
    for (const who of ['owner', 'editor', 'commenter', 'viewer'] as const) expect((await list(projectId, P[who])).mayEdit).toBe(who === 'owner' || who === 'editor')
    expect((await call(P.outsider, 'specs.measurements.list', { projectId })).status).toBe(404)
    for (const who of ['commenter', 'viewer'] as const) expect((await call(P[who], 'specs.measurements.delete', { projectId, importId: importId! })).status).toBe(403)
    const end = [{ measurement: 'Nightly run: end', margin: 5 }]
    expect((await suggest(projectId, documentId, end, { who: P.viewer })).status).toBe(403)
    expect((await suggest(projectId, documentId, end, { who: P.outsider })).status).toBe(404)
    expect((await suggest(projectId, documentId, end, { who: P.commenter })).status).toBe(201)
  })

  test("a script's token brings a file with specs:write, and reads with specs:read", async () => {
    const projectId = await aProject()
    const mint = (scopes: string[]) => inOrg(async (tx) => (await insertToken(tx, { kind: 'personal', userId: P.editor.userId, name: `measure ${Math.random()}`, scopes, serviceRole: null, createdBy: P.editor.userId, createdAt: new Date(w.clock.now), expiresAt: new Date(w.clock.now + 86_400_000) } as never)).token)
    const [reads, writes] = [await mint(['specs:read']), await mint(['specs:read', 'specs:write'])]
    expect((await send(null, projectId, nights(11), { token: reads })).status).toBe(403)
    expect((await send(null, projectId, nights(11), { token: writes })).status).toBe(201)
    const res = await w.fetch(`${BASE}${pathOf('specs.measurements.list', { projectId })}`, { headers: { authorization: `Bearer ${reads}` } })
    expect([res.status, await res.json()]).toMatchObject([200, { itemsInAll: 3, mayEdit: false }])
  })

  test('while the switch is off everything can be read, nothing changes and nothing is marked', async () => {
    const projectId = await aProject()
    const documentId = await aSpec(projectId)
    const { importId } = await bring(projectId, answers(10, '500', 'ms'))
    await accept(good<SuggestedMeasuredTargets>(await suggest(projectId, documentId, [{ measurement: 'Search: answer time', margin: 10 }]), 201).suggestionId)
    await bring(projectId, answers(11, '900', 'ms'))
    expect((await toCheck(projectId)).items).toHaveLength(1)
    switches(false)
    expect((await toCheck(projectId)).counts.all).toBe(0)
    const read = good<Measurements>(await call(P.editor, 'specs.measurements.list', { projectId }, undefined, off))
    expect([read.enabled, read.mayEdit, read.items.length]).toEqual([false, false, 1])
    expect((await send(P.editor, projectId, nights(11), { via: off })).body.error.code).toBe('feature_disabled')
    expect((await call(P.editor, 'specs.measurements.delete', { projectId, importId: importId! }, undefined, off)).body.error.code).toBe('feature_disabled')
    expect((await suggest(projectId, documentId, [{ measurement: 'Search: answer time', margin: 10 }], { via: off })).body.error.code).toBe('feature_disabled')
  })

  test('what is no CSV, too large or one too many is refused', async () => {
    const projectId = await aProject()
    expect((await send(P.editor, projectId, '{}', { type: 'application/json' })).status).toBe(415)
    expect((await send(P.editor, projectId, new Uint8Array(MEASUREMENT_LIMITS.bytes + 1))).status).toBe(413)
    const person = await send(P.editor, projectId, 'name,value,unit,period,operator\nSearch: answer time,1,ms,2026-11-30,anna@web-post.test\n')
    expect([person.status, person.body.error.details]).toEqual([400, { reason: 'personal_data', column: 'operator', row: 2 }])
    await w.t.admin`
      insert into measurement_imports (id, org_id, project_id, digest, row_count, first_day, last_day, imported_at)
      select gen_random_uuid(), ${A}, ${projectId}, encode(sha256(n::text::bytea), 'hex'), 1, '2026-01-01', '2026-01-01', now() from generate_series(1, ${MEASUREMENT_LIMITS.imports}) n`
    const over = await send(P.editor, projectId, nights(11))
    expect([over.status, over.body.error.details]).toEqual([422, { limit: 'measurement_imports', max: MEASUREMENT_LIMITS.imports }])
  })

  test('two people who bring the same file at once make one import; 50,000 rows take less than 10 seconds', async () => {
    const projectId = await aProject()
    const both = await Promise.all([send(P.editor, projectId, nights(11)), send(P.owner, projectId, nights(11))])
    expect(both.map((a) => [a.status, a.body.already]).sort()).toEqual([[201, false], [201, true]])
    const lines = Array.from({ length: MEASUREMENT_LIMITS.rows }, (_, i) => `Search ${i % 200}: answer time,${(i % 900) + 1},ms,${day((i % 30) + 1, 11)},Control-M`)
    const started = performance.now()
    expect(await bring(projectId, `${HEAD}${lines.join('\n')}\n`)).toMatchObject({ rows: 50_000 })
    const took = performance.now() - started
    console.log(`[IMP-8] 50,000 rows of 200 names: ${Math.round(took)} ms`)
    expect(took).toBeLessThan(10_000)
  })
})
