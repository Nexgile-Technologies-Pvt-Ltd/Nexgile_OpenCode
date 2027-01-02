/**
 * OLD-7 on PostgreSQL, with the insurance of the old specs' tests: an old system whose rules rest on lines of code, whose handbook was
 * compared, and of whose rules people graded a sample.
 *
 * - The same numbers and the same words in all four forms, and those that the pages of the project say.
 * - The same content twice: the same number, the same bytes; another content: what is different.
 * - Who may: a viewer, somebody who may not open the handbook, another organisation; who may name people in files.
 * - The job: cut off in the middle, tried again, three times in vain; two at once; a person, a rule or a system that is gone meanwhile; a
 *   rule with a password in it; the switch.
 * - What goes: files after 30 days, with a handbook file that is removed, with the oldest of a hundred.
 * - 10,000 rules in time and size.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { asReader, type OrgTx } from '@nexgile/db'
import {
  FeatureRuleList,
  MyRuleChecks,
  OLD_SYSTEM_FILE_LIMITS,
  OLD_SYSTEM_FORMS,
  OldSystemChangedRules,
  OldSystemFilesView,
  OldSystemHolds,
  OldSystemPublication,
  OldSystemView,
  OldSpecDifferences,
  OpenPointDetail,
  OpenPointList,
  RuleSample,
  RuleSampleNext,
  type OldSystemForm,
  type PublishOldSystemBody,
} from '@nexgile/platform-client'
import { strFromU8, unzipSync } from 'fflate'
import { readByOnly } from '../../../../test/helpers/knowledge-file.ts'
import { addMember, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { pdfFile, plainText } from '../../../doc-files/__tests__/pdf-files.ts'
import type { JobContext } from '../../../jobs/registry.ts'
import { lockKnowledge } from '../../../knowledge/files.ts'
import { createRemovalHandler } from '../../../knowledge/removal/job.ts'
import { removeFile } from '../../../knowledge/removal/remove.ts'
import { featureOf, handbook, insurance, names, pages, reader, refOf, RULES, SAYS, type RuleName } from '../../old-specs/__tests__/policies.ts'
import { A, aDocument, add, answered, app, B, change, deps, LOCKER_LINES, log, on, org, P, queue, registry, scene, scripted, SECRET, SHOP, useOldSpecsWorld, w, whole, write, type Scene } from '../../old-specs/__tests__/world.ts'
import { readSystem } from '../../old-system/store.ts'
import { wordingKey } from '../../rule-certainty.ts'
import { ruleChecksEnv, startRuleChecks } from '../../rule-checks/service.ts'
import { ruleVerdictsEnv } from '../../rule-verdicts/env.ts'
import { codeKey } from '../../rule-verdicts/evidence.ts'
import { placeVerdicts } from '../../rule-verdicts/place.ts'
import { seedRuleReasons } from '../../rule-reasons/seed.ts'
import { putMember, DEFAULT_SPECS_LIMITS, removeMember } from '../../store.ts'
import { startSuggestions, suggestionsEnv } from '../../suggestions.ts'
import { seesAll } from '../collect.ts'
import { checkOf } from '../compare.ts'
import { oldSystemFilesEnv, registerOldSystemFilesJobs, SWEEP_JOB } from '../env.ts'
import { OLD_SYSTEM_FILES_FLAG } from '../events.ts'
import { OldSystemData } from '../form.ts'
import { sweepPublicationFiles } from '../work.ts'
import { MAKE_JOB, publicationsJson } from '../service.ts'
import { LOST_AFTER_MS, readPublication } from '../store.ts'
import type { OldSystemFilesEnv } from '../work.ts'
import { readExcel, type ReadRow } from './read-excel.ts'

setDefaultTimeout(240_000)
useOldSpecsWorld()

let stops: Array<() => void> = []
/** What a test changes of the job's world. */
let env: Partial<OldSystemFilesEnv> = {}
/** Reads the project, but not the handbook that a test closes. */
let clerk: Person
beforeAll(async () => {
  registerOldSystemFilesJobs(registry, () => ({ ...oldSystemFilesEnv(deps), ...env }))
  stops = [startSuggestions(suggestionsEnv(deps)), startRuleChecks({ ...ruleChecksEnv(deps), now: () => w.clock.now })]
  clerk = await w.signIn(`old-files-clerk-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, clerk, 'editor')
  await w.t.admin`update users set display_name = 'Carl Clerk' where id = ${clerk.userId}`
}, 60_000)
beforeEach(() => {
  env = {}
})
afterAll(() => {
  for (const stop of stops) stop()
})

interface System extends Scene {
  system: string
  plan: string
  /** The handbook. */
  file: string
  connectionId: string
}
const sctx = () => ({ audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now })
const owner = () => ({ userId: P.owner.userId, source: 'person' as const })

async function called<T>(who: Person, method: string, path: string, body: unknown, form: { parse: (body: unknown) => T }, status = 200): Promise<T> {
  const res = await app.call(who, method as 'GET', path, body as object)
  expect([res.status, res.status === status ? null : res.body]).toEqual([status, null])
  return form.parse(res.body)
}
/** The insurance with its handbook compared, as an old system. */
async function system(name = 'Policy administration'): Promise<System> {
  scripted.answer = reader()
  const s = await insurance()
  await w.t.db.withOrg(A, (tx) => putMember(tx, sctx(), owner(), s.projectId, clerk.userId, 'viewer'), { userId: P.owner.userId })
  const file = await add(s, 'handbook-2009.pdf', handbook())
  await pages(file)
  const plan = await whole(s)
  expect([plan.state, plan.error]).toEqual(['done', null])
  const made = await called(P.editor, 'POST', `${org()}/spec-projects/${s.projectId}/old-system`, { name, repositoryIds: [s.connectionId] }, OldSystemView, 201)
  const id = made.system!.id
  await called(P.editor, 'PATCH', `${org()}/spec-projects/${s.projectId}/old-system/${id}`, { handbookId: plan.id }, OldSystemView)
  return { ...s, system: id, plan: plan.id, file }
}
const rulesOf = async (s: Scene, documentId = s.feature) => (await called(P.editor, 'GET', `${org()}/documents/${documentId}/rules`, undefined, FeatureRuleList)).items
async function confirm(s: Scene, ...which: RuleName[]): Promise<void> {
  const rules = await rulesOf(s)
  for (const name of which) {
    const rule = rules.find((r) => r.ref === refOf(name))!
    const res = await app.call(P.expert, 'PUT', `${org()}/documents/${s.feature}/rules/${rule.id}/confirmation`, { text: rule.text })
    expect([res.status, res.status === 200 ? null : res.body]).toEqual([200, null])
  }
}

const base = (s: Pick<System, 'projectId' | 'system'>) => `${org()}/spec-projects/${s.projectId}/old-systems/${s.system}/publications`
const ask = (s: System, body: Partial<PublishOldSystemBody> = {}, who = P.editor, via: Pick<WorldApp, 'call'> = app) => via.call(who, 'POST', base(s), { rules: 'all', areas: null, forms: [...OLD_SYSTEM_FORMS], ...body })
async function asked(s: System, body: Partial<PublishOldSystemBody> = {}, who = P.editor): Promise<OldSystemPublication> {
  const res = await ask(s, body, who)
  expect([res.status, res.status === 202 ? null : res.body]).toEqual([202, null])
  return OldSystemPublication.parse(res.body)
}
const get = (s: System, id: string, who = P.editor) => called(who, 'GET', `${base(s)}/${id}`, undefined, OldSystemPublication)
const view = (s: System, who = P.editor) => called(who, 'GET', base(s), undefined, OldSystemFilesView)
const now = (s: System, body = {}, who = P.editor) => called(who, 'POST', `${base(s)}/now`, body, OldSystemHolds)
const changed = (s: System, id: string, who = P.editor) => called(who, 'GET', `${base(s)}/${id}/changes`, undefined, OldSystemChangedRules)
const download = (s: System, id: string, form: OldSystemForm, who = P.editor) => app.call(who, 'GET', `${base(s)}/${id}/files/${form}`)

/** Runs the jobs that wait, each once; what each of them threw. */
async function make(kind = MAKE_JOB, signal = new AbortController().signal): Promise<Array<Error | null>> {
  await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status in ('queued', 'failed')`
  const jobs = await queue.claim('old-files-test', [kind], 100, 60)
  return Promise.all(
    jobs.map(async (job) => {
      const ctx: JobContext = { jobId: job.id, kind: job.kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
      try {
        await registry.get(job.kind)!.handler(job.payload, ctx)
        await queue.complete(job.id, 'old-files-test')
        return null
      } catch (err) {
        await queue.fail(job.id, 'old-files-test', err)
        return err as Error
      }
    }),
  )
}
async function published(s: System, body: Partial<PublishOldSystemBody> = {}, who = P.editor): Promise<OldSystemPublication> {
  const { id } = await asked(s, body, who)
  expect(await make()).toEqual([null])
  const p = await get(s, id, who)
  expect([p.state, p.failure]).toEqual(['ready', null])
  // what the form says before, from the rules without their code, is what the files then hold
  const { rules, areas } = body
  expect(await now(s, { ...(rules && { rules }), ...(areas && { areas }) }, who)).toEqual(p.holds!)
  return p
}
const objectOf = async (id: string, form: OldSystemForm) => ((await w.t.admin`select object_id as id from old_system_publication_files where publication_id = ${id} and form = ${form}`) as Array<{ id: string }>)[0]!.id
async function bytes(id: string, form: OldSystemForm): Promise<Uint8Array> {
  return new Uint8Array(await new Response(await w.deps.objects.read(A, await objectOf(id, form))).arrayBuffer())
}
const dataOf = async (id: string) => OldSystemData.parse(JSON.parse(strFromU8(await bytes(id, 'json'))))
const objects = async () => ((await w.t.admin`select id, state from objects where org_id = ${A} and class = 'old_system_file' order by id`) as Array<{ id: string; state: string }>).filter((o) => o.state === 'ready').length
const html = (page: string) => page.replace(/<style>.*?<\/style>/s, '').replace(/<[^>]*>/g, ' ').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&').replace(/\s+/g, ' ')
const cells = (rows: ReadRow[]) => rows.map((r) => Object.values(r).join(' | ')).join('\n')
const recorded = async (s: System) =>
  (await w.t.admin`select action, details from audit_events where org_id = ${A} and action like 'specs.old_system.%' and details ->> 'project_id' = ${s.projectId}`) as Array<{ action: string; details: Record<string, unknown> }>
const told = async (s: System) =>
  ((await w.t.admin`select type, user_id as "userId", payload from notifications where type like 'specs.old_system_files.%' and payload ->> 'systemId' = ${s.system} order by id`) as Array<{ type: string; userId: string; payload: { publicationId: string } }>).map((n) => [n.type, n.userId, n.payload.publicationId])
/** So many days pass for what was published, and for nobody's session. */
async function days(s: System, n: number): Promise<void> {
  await w.t.admin`update old_system_publications set expires_at = expires_at - make_interval(days => ${n}) where system_id = ${s.system}`
  await w.t.admin`update old_system_publication_files f set expires_at = p.expires_at from old_system_publications p where p.id = f.publication_id and p.system_id = ${s.system}`
}

/** A sample of all rules, graded by the expert: this many right, the others wrong. */
async function graded(s: System, right: number, isEnded = true): Promise<RuleSample> {
  const url = `${org()}/spec-projects/${s.projectId}/rule-samples`
  const sample = await called(P.editor, 'POST', url, { systemId: s.system, goal: { share: 0.9, within: 0.05 }, personIds: [P.expert.userId, P.editor.userId] }, RuleSample, 201)
  let n = 0
  for (let next = await called(P.expert, 'POST', `${url}/${sample.id}/next`, undefined, RuleSampleNext); next.next; ) {
    const res = await app.call(P.expert, 'POST', `${url}/${sample.id}/rules/${next.next.id}/grade`, n++ < right ? { answer: 'right' } : { answer: 'wrong' })
    expect([res.status, res.status === 200 ? null : res.body]).toEqual([200, null])
    if (!isEnded && n >= right + 1) return sample
    next = await called(P.expert, 'POST', `${url}/${sample.id}/next`, undefined, RuleSampleNext)
  }
  return called(P.editor, 'PATCH', `${url}/${sample.id}`, { end: true }, RuleSample)
}

describe('what is in the files', () => {
  test('the same rules, numbers and words in all four forms, and those that the pages of the project say', async () => {
    const s = await system()
    await confirm(s, 'log', 'waiting')
    w.clock.now += 1_000
    const all = (await called(P.editor, 'GET', `${s.url}/${s.plan}/differences?`, undefined, OldSpecDifferences)).differences
    const loan = all.find((d) => d.handbook?.quote === SAYS.loan.text)!
    const age = all.find((d) => d.handbook?.quote === SAYS.age.text)!
    expect((await app.call(P.editor, 'POST', `${s.url}/${s.plan}/decisions`, { differences: [loan.id], outcome: 'code', reason: 'The board decided it in 2012.' })).status).toBe(200)
    const before = await now(s)

    const p = await published(s)
    const d = await dataOf(p.id)
    // what the page of the choice said before is what came
    expect(p.holds).toEqual(before)
    expect(before).toEqual({ rules: names.length, all: names.length, confirmed: 2, areas: 1, differences: d.differences.length, hidden: 0, toAccept: 0, figure: null })
    expect(d).toMatchObject({ system: { id: s.system, name: 'Policy administration' }, choice: { rules: 'all', areas: null }, people: 'numbered', sample: null })

    // the differences stand in the order of the rules that they are about, and those about none come last
    const nth = d.differences.map((x) => (x.rule === null ? d.rules.length : d.rules.findIndex((r) => r.id === x.rule)))
    expect(nth).toEqual(nth.toSorted((a, b) => a - b))
    expect(new Set(nth).size).toBeGreaterThan(5)

    // each rule as the feature shows it
    const rules = await rulesOf(s)
    expect(d.rules.map((r) => [r.id, r.ref, r.text, r.state])).toEqual(rules.map((r) => [r.id, r.ref, r.text, r.certainty!.state]))
    const of = (name: RuleName) => d.rules.find((r) => r.ref === refOf(name))!
    expect(of('log')).toMatchObject({ state: 'confirmed', confirmed: { by: 'Expert 1' }, handbook: null })
    expect(of('unproven')).toMatchObject({ code: [], checked: null, kind: null, sources: [] })
    // the decision about the handbook stands at an open point, which is a source of the rule
    expect(of('loan').sources).toEqual([{ kind: 'statement', count: 1 }])
    expect(of('age').code).toMatchObject([{ repository: SHOP, path: 'src/lockers.ts', from: 2, to: 3, test: false }])
    // the line opens at the commit it was read at
    expect(of('age').code[0]!.url).toBe(`${of('age').code[0]!.url!.split('/blob/')[0]}/blob/${of('age').code[0]!.commit}/src/lockers.ts#L2-L3`)
    // the handbook says one of them in the same way, with its chapter and page
    expect(of('cancel')).toMatchObject({ handbook: { file: 'handbook-2009.pdf', quote: SAYS.cancel.text, page: SAYS.cancel.page }, handbookLeftOut: false, differences: [] })
    expect(of('cancel').handbook!.heading.at(-1)).toBe(SAYS.cancel.section)

    // each difference as the step shows it, and the decision
    const listed = [...all, ...(await called(P.editor, 'GET', `${s.url}/${s.plan}/differences?state=decided`, undefined, OldSpecDifferences)).differences.filter((x) => !all.some((y) => y.id === x.id))]
    expect(d.differences).toHaveLength(listed.length)
    expect(d.differences.map((x) => [x.kind, x.handbook[0]?.quote ?? null, x.today.text].join(' ')).toSorted()).toEqual(listed.map((x) => [x.kind, x.handbook?.quote ?? null, x.today.text].join(' ')).toSorted())
    expect(d.differences.find((x) => x.handbook[0]?.quote === SAYS.loan.text)).toMatchObject({ rule: of('loan').id, state: 'decided', decision: { outcome: 'code', reason: 'The board decided it in 2012.', by: 'Expert 2' } })
    expect(of('age').differences).toEqual([d.differences.find((x) => x.handbook[0]?.quote === age.handbook!.quote)!.number])

    // Excel
    const book = readExcel(await bytes(p.id, 'excel'))
    expect(book.get('Rules')).toHaveLength(names.length + 1)
    expect(book.get('Differences from the handbook')).toHaveLength(d.differences.length + 1)
    for (const r of d.rules) expect(cells(book.get('Rules')!)).toContain(r.text)
    expect(cells(book.get('Overview')!)).toContain(d.check)
    // pages
    const zip = unzipSync(await bytes(p.id, 'pages'))
    const site = Object.fromEntries(Object.entries(zip).map(([name, b]) => [name, html(strFromU8(b))]))
    expect(Object.keys(site)).toContain('index.html')
    expect(site['index.html']).toContain(d.check)
    const inPages = Object.values(site).join(' ')
    // PDF
    const pdf = await pdfFile(await bytes(p.id, 'pdf'))
    const inPdf = pdf.text.replace(/\s+/g, ' ')
    expect(inPdf.replaceAll(' ', '')).toContain(d.check)
    for (const text of [...d.rules.map((r) => r.text), SAYS.cancel.text, SAYS.loan.text, 'The board decided it in 2012.', 'Policy administration']) {
      expect(inPages).toContain(text)
      expect(inPdf).toContain(plainText(text))
    }
    // how many there are, in the same words everywhere
    for (const line of [`All ${names.length} rules of the system`, `2 of ${names.length} are confirmed`]) for (const where of [cells(book.get('Overview')!), site['index.html']!, inPdf]) expect(where).toContain(line)
    // the numbers of the files themselves
    for (const f of p.files) expect([f.form, f.bytes, f.sha256]).toEqual([f.form, (await bytes(p.id, f.form)).length, new Bun.CryptoHasher('sha256').update(await bytes(p.id, f.form)).digest('hex')])
    expect(p.files.map((f) => f.name)).toEqual(['pages.zip', 'xlsx', 'pdf', 'json'].map((end) => expect.stringMatching(new RegExp(`^policy-administration-\\d{4}-\\d\\d-\\d\\d\\.${end.replace('.', '\\.')}$`))))
    // the number in the files is that of the data, for whoever computes it again
    const { check, madeAt: _, ...rest } = d
    expect(checkOf(rest)).toBe(check)
  })

  test('a rule that was reworded after the comparison: its difference has the words that were compared, and says that they are not those of now', async () => {
    const s = await system()
    const before = await dataOf((await published(s, { forms: ['json'] })).id)
    expect(before.differences.map((x) => x.today.changed)).toEqual(before.differences.map(() => false))
    const age = before.rules.find((r) => r.ref === refOf('age'))!
    const [{ markdown }] = (await w.t.admin<{ markdown: string }[]>`select markdown from spec_documents where id = ${s.feature}`) as unknown as [{ markdown: string }]
    expect(markdown).toContain(age.text)
    await write(s.feature, markdown.replace(age.text, 'A locker is for people of 21 and older.'))
    const second = await published(s, { forms: ['json', 'excel'] })
    const d = await dataOf(second.id)
    const now = d.rules.find((r) => r.id === age.id)!
    expect(now).toMatchObject({ ref: age.ref, text: 'A locker is for people of 21 and older.', differences: age.differences })
    // its code was read for other words: that is said, and is not "without evidence"
    expect(age.code.length).toBeGreaterThan(0)
    expect(now).toMatchObject({ state: 'without_evidence', kind: age.kind, code: [], codeRead: { text: age.text, code: age.code } })
    expect([before, d].map((x) => x.rules.filter((r) => r.codeRead !== null).map((r) => r.id))).toEqual([[], [age.id]])
    expect(d.repositories).toEqual(before.repositories)
    const all = readExcel(await bytes(second.id, 'excel'))
    expect(cells(all.get('Rules')!)).toContain('Reworded since its code was read')
    expect(cells(all.get('Differences from the handbook')!)).toContain('The rule says now: “A locker is for people of 21 and older.” Nobody compared these words.')
    // the old words again: the code is that of the rule
    await write(s.feature, markdown)
    const third = await dataOf((await published(s, { forms: ['json'] })).id)
    expect(third.rules.find((r) => r.id === age.id)).toMatchObject({ code: age.code, codeRead: null })
    for (const x of d.differences) expect([x.number, x.today.changed, x.today.text]).toEqual([x.number, x.rule === age.id, before.differences[x.number - 1]!.today.text])
  })

  test('the figure of the experts with its range, and each grade once nobody grades any more', async () => {
    const s = await system()
    const sample = await graded(s, 8)
    const p = await published(s, { forms: ['json', 'excel', 'pages'] })
    const d = await dataOf(p.id)
    expect(sample.figure).not.toBeNull()
    expect(d.sample).toMatchObject({ number: 1, graded: sample.graded, population: sample.population, figure: sample.figure! })
    expect(p.holds!.figure).toEqual({ ...sample.figure!, graded: sample.graded })
    expect(d.sample!.grades).toHaveLength(sample.graded)
    expect(d.sample!.grades.filter((g) => g.answers.some((a) => a.answer === 'right'))).toHaveLength(8)
    expect(new Set(d.sample!.grades.flatMap((g) => g.answers.map((a) => a.by)))).toEqual(new Set(['Expert 1']))
    // what an expert found right is confirmed
    expect(d.counts.states.confirmed).toBe(8)
    expect(readExcel(await bytes(p.id, 'excel')).get('Sample')).toHaveLength(sample.graded + 1)
    // all ten business rules with code were graded: no range
    expect(html(strFromU8(unzipSync(await bytes(p.id, 'pages'))['index.html']!))).toContain('80% of the business rules are right. Every one of them was graded.')
  })

  test('while rules are graded no grade is told: whoever grades next would know it', async () => {
    const s = await system()
    await graded(s, 1, false)
    const d = await dataOf((await published(s, { forms: ['json'] })).id)
    expect(d.sample).toMatchObject({ graded: 2, endedAt: null, grades: [], figure: null })
  })

  test('a sample that was ended early has the rules that were graded, and of a grade that somebody changed the last one', async () => {
    const s = await system()
    const url = `${org()}/spec-projects/${s.projectId}/rule-samples`
    const sample = await graded(s, 1, false)
    const next = (await called(P.expert, 'POST', `${url}/${sample.id}/next`, undefined, RuleSampleNext)).next!
    for (const answer of ['unknown', 'right']) {
      w.clock.now += 1_000
      expect((await app.call(P.expert, 'POST', `${url}/${sample.id}/rules/${next.id}/grade`, { answer })).status).toBe(200)
    }
    const ended = await called(P.editor, 'PATCH', `${url}/${sample.id}`, { end: true }, RuleSample)
    const d = (await dataOf((await published(s, { forms: ['json'] })).id)).sample!
    expect([d.graded, d.size > 3, d.endedAt !== null]).toEqual([ended.graded, true, true])
    expect(d.grades.map((g) => g.answers.map((a) => a.answer))).toEqual([['right'], ['wrong'], ['right']])
    expect(d.grades.at(-1)!.text).toBe(next.text)
  })

  test('that somebody calls a rule wrong stands with it: once nobody grades any more, until it is decided or the rule has their words', async () => {
    const s = await system()
    const url = `${org()}/spec-projects/${s.projectId}`
    const first = await dataOf((await published(s, { forms: ['json'] })).id)
    // about these is an open point already, for the handbook: an answer becomes a comment there
    const pointed = first.rules.filter((r) => r.differences.some((n) => first.differences[n - 1]!.openPoint !== null)).map((r) => r.text)
    w.clock.now += 60_000
    // one that is asked for in the queue of rules, and four of a sample
    const queued = (await rulesOf(s)).find((r) => r.text === RULES.unproven)!
    expect((await app.call(P.editor, 'POST', `${url}/rule-checks`, { areas: [{ documentId: s.feature, personIds: [P.expert.userId], ruleIds: [queued.id] }] })).status).toBe(200)
    const { items } = await called(P.expert, 'GET', `${url}/rule-checks/mine`, undefined, MyRuleChecks)
    expect((await app.call(P.expert, 'PUT', `${url}/rule-checks/${items[0]!.id}/answer`, { answer: 'wrong', text: queued.text })).status).toBe(200)
    const sample = await called(P.editor, 'POST', `${url}/rule-samples`, { systemId: s.system, goal: { share: 0.9, within: 0.05 }, personIds: [P.expert.userId] }, RuleSample, 201)
    const grades = [{ answer: 'right' }, { answer: 'nearly', right: 'It is a little different.' }, { answer: 'handbook', right: 'What the handbook says is right.' }, { answer: 'wrong' }] as const
    const texts: string[] = []
    while (texts.length < grades.length) {
      w.clock.now += 1_000
      const next = (await called(P.expert, 'POST', `${url}/rule-samples/${sample.id}/next`, undefined, RuleSampleNext)).next!
      const grade = pointed.includes(next.text) ? { answer: 'unknown' } : grades[texts.length]!
      expect((await app.call(P.expert, 'POST', `${url}/rule-samples/${sample.id}/rules/${next.id}/grade`, grade)).status).toBe(200)
      if (!pointed.includes(next.text)) texts.push(next.text)
    }
    const publish = async () => {
      w.clock.now += 1_000
      const p = await published(s, { forms: ['json'] })
      const { rules } = await dataOf(p.id)
      return { p, rules, said: new Map(rules.flatMap((r) => (r.otherwise.length === 0 ? [] : [[r.text, r.otherwise.map((o) => [o.by, o.right, o.codeWrong])]]))) }
    }
    const inQueue = [RULES.unproven, [['Expert 1', null, false]]] as const
    const [, nearly, handbook, wrong] = texts
    // whoever grades next would know it
    expect((await publish()).said).toEqual(new Map([inQueue]) as never)

    await called(P.editor, 'PATCH', `${url}/rule-samples/${sample.id}`, { end: true }, RuleSample)
    const { p, rules, said } = await publish()
    const all = new Map<string, unknown>([inQueue, [nearly!, [['Expert 1', 'It is a little different.', false]]], [handbook!, [['Expert 1', 'What the handbook says is right.', true]]], [wrong!, [['Expert 1', null, false]]]])
    expect(said).toEqual(all as never)
    // the code still says the same as the rule: both stand there
    expect(rules.filter((r) => r.otherwise.length > 0).map((r) => r.state)).not.toContain('confirmed')
    const others = (await changed(s, p.id)).rules.map((r) => [r.change, r.ref])
    expect(others.toSorted()).toEqual(rules.filter((r) => said.has(r.text) && r.text !== RULES.unproven).map((r) => ['state', r.ref]).toSorted() as never)

    // the point about the code is decided: it stays as it is, or the code is to be repaired
    const { items: points } = await called(P.editor, 'GET', `${url}/open-points?kind=behaviour`, undefined, OpenPointList)
    expect(points).toHaveLength(1)
    const decided = async (body: object) => {
      const { updatedAt } = (await called(P.editor, 'GET', `${url}/open-points/${points[0]!.number}`, undefined, OpenPointDetail)).point
      const res = await app.call(P.editor, 'POST', `${url}/open-points/${points[0]!.number}/decisions`, { ...body, updatedAt })
      expect([body, res.status, res.status === 200 ? null : res.body]).toEqual([body, 200, null])
      return (await publish()).said.has(handbook!)
    }
    const reason = 'The board said so.'
    expect(await decided({ outcome: 'keep', rule: handbook!, reason })).toBe(false)
    expect(await decided({ outcome: 'reopened', reason })).toBe(true)
    expect(await decided({ outcome: 'dismissed', reason })).toBe(false)
    expect(await decided({ outcome: 'reopened', reason })).toBe(true)
    const todayOf = async () => (await publish()).rules.find((r) => r.text === handbook!)!.codeToday
    expect(await todayOf()).toEqual([])
    expect(await decided({ outcome: 'fix', rule: handbook!, right: 'What the handbook says is right.', reason })).toBe(true)
    // whoever gets the file hears what is right, where it was decided and what will change the code
    const [fix, ...more] = await todayOf()
    expect([fix, more]).toMatchObject([{ why: 'code_is_wrong', does: null, right: 'What the handbook says is right.', projectDifferences: [], openPoint: points[0]!.number }, []])
    expect(fix!.work).toEqual([{ key: 'BUG-1', title: expect.any(String) }])
    // a part that is switched off is in no file
    on['specs.rule_decisions'] = false
    expect(await todayOf()).toEqual([])
    on['specs.rule_decisions'] = true

    // the rule gets the words of the expert: they are not against it any more
    await write(s.feature, featureOf().replace(nearly!, 'It is a little different.'))
    // that the expert has confirmed them is written behind the change (`followCorrections`)
    const isConfirmed = async () => (await rulesOf(s)).some((r) => r.text === 'It is a little different.' && r.certainty?.state === 'confirmed')
    for (let tries = 0; tries < 400 && !(await isConfirmed()); tries++) await Bun.sleep(25)
    expect(await isConfirmed()).toBe(true)
    const last = await publish()
    expect([...last.said.keys()].toSorted()).toEqual([RULES.unproven, handbook!, wrong!].toSorted())
    expect(last.rules.map((r) => r.text)).toContain('It is a little different.')
  })

  test('where the code does something else today the rule says so in all four forms, and none of them says that the code agrees with it', async () => {
    const s = await system()
    const first = await published(s)
    const rules = new Map((await rulesOf(s)).map((r) => [r.text, r]))
    const id = (name: RuleName) => rules.get(RULES[name])!.id
    expect((await dataOf(first.id)).rules.flatMap((r) => r.codeToday)).toEqual([])
    w.clock.now += 60_000
    const at = new Date(w.clock.now)
    const iso = at.toISOString()
    const sha = 'c'.repeat(40)
    // read beside its code by a run that wrote no documents: these two agree with it, and for one the agent has other words
    const run = Bun.randomUUIDv7()
    await w.t.admin`insert into recovery_runs (id, org_id, project_id, state, files_per_area, kind, repository_ids, ended_at) values (${run}, ${A}, ${s.projectId}, 'done', 10, 'check', array[${s.connectionId}]::uuid[], ${at})`
    const read = async (name: RuleName, position: number, words: string = RULES[name]) => {
      const [lines] = (await w.t.admin`
        select repository, path, line_from as "from", line_to as "to", lines as text from requirement_source_code
        where source_id = (select id from requirement_sources where project_id = ${s.projectId} and anchor = ${refOf(name)} and kind = 'code')`) as Array<Parameters<typeof codeKey>[0][number]>
      const suggestion = words === RULES[name] ? null : Bun.randomUUIDv7()
      if (suggestion)
        await w.t.admin`
          insert into spec_suggestions (id, org_id, project_id, document_id, author_user_id, source, source_key, kind, anchor, before_text, after_text)
          values (${suggestion}, ${A}, ${s.projectId}, ${s.feature}, ${P.editor.userId}, 'agent', ${`check:${suggestion}`}, 'replace', '{}'::jsonb, ${RULES[name]}, ${words})`
      await w.t.admin`
        insert into rule_verdicts (id, org_id, project_id, run_id, document_id, rule_id, position, anchor, under, rule_text, before_key, wording_key, code_key, state, verdict, checked_at, suggestion_id)
        values (${Bun.randomUUIDv7()}, ${A}, ${s.projectId}, ${run}, ${s.feature}, ${id(name)}, ${position}, ${refOf(name)}, 'Rules', ${words}, ${wordingKey(RULES[name])}, ${wordingKey(words)}, ${codeKey([lines!])}, 'agrees', 'agrees', ${at}, ${suggestion})`
    }
    await read('fee', 0)
    await read('age', 1)
    await read('log', 2, 'The log file of the night run is kept for ten days.')
    await read('cancel', 3)
    await read('approval', 4)

    // what is known of the code since: differences between the documents and the code
    const letters = await aDocument(s.projectId, 'product', 'letters', 'Letters', '# Letters\n\n- REQ-LET-001: A policy can be cancelled in its first 3 years.\n')
    let numbers = 0
    const bug = Bun.randomUUIDv7()
    await w.t.admin`insert into work_items (id, org_id, project_id, number, title, status) values (${bug}, ${A}, ${s.projectId}, 700, 'Too old customers are taken', 'in_progress')`
    const difference = async (state: string, places: Array<{ of: RuleName | string; value: string; gone?: boolean }>, o: { beforeMerge?: boolean; item?: string; right?: number } = {}) => {
      const difference = Bun.randomUUIDv7()
      const isDecided = ['code_wrong', 'text_wrong', 'not_a_difference'].includes(state)
      await w.t.admin`
        insert into drift_differences (id, org_id, project_id, number, question, state, before_merge, sides, since, asked_at, decided_by, decided_at, decide_reason, right_position, ended_at, ended_why, work_item_id, created_at, updated_at)
        values (${difference}, ${A}, ${s.projectId}, ${++numbers}, 'Which one is right?', ${state}, ${o.beforeMerge ?? false}, ${`{${places.map((p) => (p.of === 'code' ? 'code' : 'requirement')).join(',')}}`}::text[], ${at}, ${state === 'asked' ? at : null},
          ${isDecided ? P.editor.userId : null}, ${isDecided ? at : null}, ${isDecided ? 'The board said so.' : null}, ${o.right ?? null}, ${state === 'gone' ? at : null}, ${state === 'gone' ? 'agree' : null}, ${o.item ?? null}, ${at}, ${at})`
      for (const [i, p] of places.entries())
        await w.t.admin`
          insert into drift_difference_places (org_id, project_id, difference_id, position, kind, document_id, anchor, repository_id, commit_sha, path, line_from, line_to, says, value, gone_at)
          select ${A}, ${s.projectId}, ${difference}, ${i + 1}, ${p.of === 'code' ? 'code' : 'requirement'}, ${p.of === 'code' ? null : p.of === 'letters' ? letters : s.feature}, ${p.of === 'code' ? null : p.of === 'letters' ? 'REQ-LET-001' : refOf(p.of as RuleName)},
            case when ${p.of === 'code'} then (select git_repository_id from spec_project_repositories where id = ${s.connectionId}) end, ${p.of === 'code' ? sha : null}, ${p.of === 'code' ? 'src/lockers.ts' : null}, ${p.of === 'code' ? 2 : null}, ${p.of === 'code' ? 3 : null}, ${`It says ${p.value}`}, ${p.value}, ${p.gone ? at : null}`
    }
    await difference('open', [{ of: 'fee', value: '5.00 euros' }, { of: 'code', value: '8.00 euros' }])
    await difference('code_wrong', [{ of: 'age', value: 'at most 65 years' }, { of: 'code', value: 'at most 70 years' }], { item: bug, right: 1 })
    // the rule says what the code does, and another page is right
    await difference('code_wrong', [{ of: 'cancel', value: '2 years' }, { of: 'code', value: '2 years' }, { of: 'letters', value: '3 years' }], { right: 3 })
    // none of these is something that the code does today
    await difference('open', [{ of: 'waiting', value: '36 months' }, { of: 'code', value: '48 months' }], { beforeMerge: true })
    await difference('not_a_difference', [{ of: 'waiting', value: '36 months' }, { of: 'code', value: '3 years' }])
    await difference('gone', [{ of: 'waiting', value: '36 months' }, { of: 'code', value: '36 months' }])
    await difference('text_wrong', [{ of: 'waiting', value: '36 months' }, { of: 'code', value: '40 months' }])
    await difference('open', [{ of: 'waiting', value: '36 months', gone: true }, { of: 'code', value: '50 months' }])
    await difference('open', [{ of: 'waiting', value: '36 months' }, { of: 'code', value: '60 months', gone: true }])
    await difference('asked', [{ of: 'approval', value: 'more than 10,000 euros' }, { of: 'code', value: 'more than 20,000 euros' }])
    // lines that were changed; of the rule about the fee a difference says more
    for (const name of ['commission', 'fee'] as const)
      await w.t.admin`
        update requirement_source_code set state = 'changed', checked_at = ${at}, changed_at = ${at}, now_path = path, now_commit_sha = ${sha}, now_line_from = line_from, now_line_to = line_to, now_lines = 'months <= 12'
        where source_id = (select id from requirement_sources where project_id = ${s.projectId} and anchor = ${refOf(name)} and kind = 'code')`

    const p = await published(s)
    const d = await dataOf(p.id)
    const of = (name: RuleName) => d.rules.find((r) => r.id === id(name))!
    const none = { right: null, projectDifferences: [], openPoint: null, at: null, work: [] }
    expect(Object.fromEntries(names.flatMap((name) => (of(name).codeToday.length > 0 ? [[name, of(name).codeToday]] : [])))).toEqual({
      fee: [{ ...none, why: 'undecided', does: '8.00 euros', projectDifferences: [1] }],
      age: [{ ...none, why: 'code_is_wrong', does: 'at most 70 years', projectDifferences: [2], at: iso, work: [{ key: expect.stringMatching(/-700$/) as unknown as string, title: 'Too old customers are taken' }] }],
      cancel: [{ ...none, why: 'code_is_wrong', does: null, right: '3 years', projectDifferences: [3], at: iso }],
      approval: [{ ...none, why: 'undecided', does: 'more than 20,000 euros', projectDifferences: [10] }],
      // words that nobody accepted stay in the project
      log: [{ ...none, why: 'new_words', does: null }],
      commission: [{ ...none, why: 'changed', does: null, at: iso }],
    })
    // the rule whose own words are what the code does agrees with it, although somebody decided that both are wrong
    expect((['approval', 'age', 'log', 'cancel', 'fee'] as const).map((name) => of(name).checked)).toEqual(['waits', 'decided', 'waits', 'agrees', 'not_checked'])

    // and what was compared with the handbook is not told as what the code does today either
    expect(d.differences.map((x) => [x.rule, x.today.other])).toEqual(d.differences.map((x) => [x.rule, ['fee', 'age', 'approval', 'log', 'commission'].some((name) => x.rule === id(name as RuleName))]))

    // the same sentences in the other forms, and at the beginning how many rules have one
    const key = of('age').codeToday[0]!.work[0]!.key
    const said = [
      'The code does something else today: “8.00 euros”. Nobody has decided yet which of the two is right (difference 1 on the page “Code and documents”).',
      `The code does something else today: “at most 70 years”. A person decided that the code is wrong (difference 2 on the page “Code and documents”). It is to be changed with ${key}.`,
      'This is what the code does today, and a person decided that it is wrong (difference 3 on the page “Code and documents”). Right is: “3 years”',
      'This was read beside the code again, and the code does not do exactly this today. New words wait in the project, and nobody has accepted them yet.',
    ]
    const book = readExcel(await bytes(p.id, 'excel'))
    const inPages = Object.values(unzipSync(await bytes(p.id, 'pages'))).map((b) => html(strFromU8(b))).join(' ')
    const inPdf = (await pdfFile(await bytes(p.id, 'pdf'))).text.replace(/\s+/g, ' ')
    for (const words of said) for (const file of [cells(book.get('Rules')!), inPages, inPdf]) expect(file).toContain(file === inPdf ? plainText(words) : words)
    for (const file of [cells(book.get('Rules')!), inPages, inPdf]) expect(file).not.toContain('The log file of the night run is kept for ten days.')
    for (const file of [cells(book.get('Overview')!), inPages, inPdf]) expect(file).toContain('6 rules. The file says so beside each')
    // what is known of the code is a new state of a rule, once
    expect((await changed(s, p.id)).rules.map((r) => [r.change, r.ref])).toEqual(names.filter((n) => ['age', 'commission', 'cancel', 'log', 'fee', 'approval'].includes(n)).map((name) => ['state', refOf(name)]) as never)
    w.clock.now += 60_000
    expect((await published(s, { forms: ['json'] })).changes).toMatchObject({ new: 0, words: 0, state: 0, gone: 0 })

    // where people read code only in repositories that they can open, everybody who downloads the file hears that it does something else, and not what
    await w.t.admin`insert into org_git_settings (org_id, agent_reads_person_access) values (${A}, true) on conflict (org_id) do update set agent_reads_person_access = true`
    try {
      w.clock.now += 60_000
      const closed = new Map((await dataOf((await published(s, { forms: ['json'] })).id)).rules.map((r) => [r.id, r.codeToday]))
      expect((['fee', 'age', 'cancel', 'log'] as const).map((name) => closed.get(id(name))!.map((c) => [c.why, c.does, c.right]))).toEqual([[['undecided', null, null]], [['code_is_wrong', null, null]], [['code_is_wrong', null, '3 years']], [['new_words', null, null]]])
    } finally {
      await w.t.admin`delete from org_git_settings where org_id = ${A}`
    }

    // the code does what the rules say: the sentences go
    await w.t.admin`update drift_differences set state = 'gone', ended_at = ${at}, ended_why = 'agree' where project_id = ${s.projectId} and state in ('open', 'asked', 'code_wrong')`
    w.clock.now += 60_000
    const after = await dataOf((await published(s, { forms: ['json'] })).id)
    // the check that found the fee to be the same read its changed lines; those of the commission nobody read
    expect(after.rules.filter((r) => r.codeToday.length > 0).map((r) => [r.ref, r.codeToday[0]!.why]).toSorted()).toEqual([[refOf('commission'), 'changed'], [refOf('log'), 'new_words']].toSorted())
  })

  test('a part that is switched off is in no file', async () => {
    const s = await system()
    await graded(s, 9)
    on['specs.old_specs'] = false
    on['specs.rule_samples'] = false
    const p = await published(s, { forms: ['json'] })
    expect(await dataOf(p.id)).toMatchObject({ differences: [], sample: null, counts: { differences: 0 } })
    expect(p.holds).toMatchObject({ differences: 0, figure: null })
  })

  test('SOU-5: why a rule is as it is stands with it, in columns of its own; not from a file that only some may open, and not while the switch is off', async () => {
    const s = await system()
    on['specs.full_depth'] = true
    await add(s, 'requests.md', '# Change requests\n\n## CR-19\n\nThe fee is five euros.\n\n## CR-20\n\nThe waiting time.\n')
    const closed = await add(s, 'board.md', `# Board\n\n## CR-1\n\nThe board of ${SECRET} wants it.\n`)
    const compared = (at = new Date(w.clock.now)) =>
      w.t.db.withOrg(A, (tx) => seedRuleReasons(tx, {
        projectId: s.projectId, startedBy: P.editor.userId, at,
        wishes: [
          { file: 'requests.md', name: 'CR-19', title: 'The fee is five euros', on: '2024-03-04', done: '2024-03-09', url: 'https://requests.test/19' },
          { file: 'requests.md', name: 'CR-20', title: 'CR-20' },
          { file: 'board.md', name: 'CR-1', title: `The board of ${SECRET} wants it` },
        ],
        reasons: [
          { rule: refOf('fee'), wish: 0, fit: 91, words: ['five euros'], quote: 'The fee is five euros.', decision: 'kept' },
          { rule: refOf('waiting'), wish: 1, fit: 84, quote: 'The waiting time.' },
          { rule: refOf('commission'), wish: 1, fit: 63 },
          { rule: refOf('reminder'), wish: 2, fit: 95, quote: 'The board wants it.' },
        ],
      }), { userId: P.owner.userId })
    // nothing was compared: the file has the columns that it always had
    const before = await published(s, { forms: ['json', 'excel'] })
    expect((await dataOf(before.id)).rules.some((r) => 'askedBy' in r)).toBe(false)
    const head = async (id: string) => Object.values([...readExcel(await bytes(id, 'excel')).values()][1]![0]!).map(String)
    const columns = await head(before.id)

    await compared()
    await w.t.admin`update knowledge_files set access_state = 'unknown' where id = ${closed}`
    w.clock.now += 60_000
    const p = await published(s, { forms: ['json', 'excel'] })
    expect(p.number).not.toBe(before.number)
    const { rules } = await dataOf(p.id)
    const asked = Object.fromEntries(rules.flatMap((r) => (r.askedBy ? [[r.ref, r.askedBy]] : [])))
    expect(asked).toEqual({
      [refOf('fee')]: { kind: 'request', name: 'CR-19', title: 'The fee is five euros', askedOn: '2024-03-04', doneOn: '2024-03-09', url: 'https://requests.test/19', fit: 91, kept: true },
      [refOf('waiting')]: { kind: 'request', name: 'CR-20', title: 'CR-20', askedOn: null, doneOn: null, url: null, fit: 84, kept: false },
    })
    expect(JSON.stringify(rules)).not.toContain(SECRET)
    const more = await head(p.id)
    expect(more.filter((c) => !columns.includes(c))).toEqual(['Best reason', 'Fits (0 to 100)', 'Reason', 'Asked for on', 'Done on', 'Address'])
    const table = cells([...readExcel(await bytes(p.id, 'excel')).values()][1]!)
    expect(table).toContain('CR-19 The fee is five euros')
    expect(table).toContain('https://requests.test/19')
    expect(table).not.toContain('CR-20 CR-20')
    expect(table).not.toMatch(/CR-1\b/)

    on['specs.full_depth'] = false
    w.clock.now += 60_000
    const off = await published(s, { forms: ['json', 'excel'] })
    expect((await dataOf(off.id)).rules.some((r) => 'askedBy' in r)).toBe(false)
    expect(await head(off.id)).toEqual(columns)
  })

  test('only what is confirmed, only what differs, only some areas', async () => {
    const s = await system()
    const claims = await aDocument(s.projectId, 'feature', 'claims', 'Claims', `# Claims\n\n## Requirements\n\n- REQ-CLA-001: A claim is paid within 10 days, says the ${SECRET}.\n`)
    const source = Bun.randomUUIDv7()
    const text = `A claim is paid within 10 days, says the ${SECRET}.`
    const at = new Date(w.clock.now)
    await w.t.admin`insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, wording_key, source, created_at, activated_at) values (${source}, ${A}, ${s.projectId}, ${claims}, 'REQ-CLA-001', ${text}, 'code', ${wordingKey(text)}, 'agent', ${at}, ${at})`
    await w.t.admin`insert into requirement_source_code (source_id, org_id, project_id, repository_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at) values (${source}, ${A}, ${s.projectId}, ${s.connectionId}, ${SHOP}, 'src/lockers.ts', 1, 1, ${'a'.repeat(40)}, 'x', 'checked', ${at})`
    await confirm(s, 'fee')

    // nothing of the handbook but what is about them
    const confirmed = await dataOf((await published(s, { rules: 'confirmed', forms: ['json'] })).id)
    expect(confirmed.rules.map((r) => r.ref)).toEqual([refOf('fee')])
    expect(confirmed.differences.map((x) => x.handbook[0]?.quote)).toEqual([SAYS.fee.text])
    expect(confirmed.areas.map((a) => [a.title, a.rules, a.confirmed])).toEqual([['Booking', 1, 1]])
    expect(confirmed.counts).toMatchObject({ rules: 1, all: names.length + 1 })

    const differs = await dataOf((await published(s, { rules: 'differs', forms: ['json'] })).id)
    expect(differs.rules.every((r) => r.differences.length > 0)).toBe(true)
    expect(differs.rules.map((r) => r.ref)).not.toContain(refOf('cancel'))

    const one = await published(s, { areas: [claims], forms: ['json'] })
    // no difference is about it; what only the handbook says is of no area
    expect((await dataOf(one.id)).rules.map((r) => r.ref)).toEqual(['REQ-CLA-001'])
    expect((await dataOf(one.id)).differences).toEqual([])
    const all = await dataOf((await published(s, { forms: ['json'] })).id)
    const booking = await dataOf((await published(s, { areas: [s.feature], forms: ['json'] })).id)
    expect(all.differences.some((x) => x.area === null)).toBe(true)
    expect(booking.differences.map((x) => x.title)).toEqual(all.differences.flatMap((x) => (x.area === null ? [] : x.title)))
    // the same areas in another order are the same choice
    const [first, second] = [await asked(s, { areas: [claims, s.feature], forms: ['json'] }), await asked(s, { areas: [s.feature, claims], forms: ['json'] })]
    expect(second.id).toBe(first.id)
    await make()
    // the area of which the handbook says nothing has none of its words: also who may not open the handbook gets it
    await readByOnly(w.t.admin, { orgId: A, projectId: s.projectId, fileId: s.file, people: [P.editor.userId] })
    const open = (await view(s, clerk)).publications.filter((p) => p.mayDownload)
    expect(open.map((p) => p.id)).toEqual([one.id])
    expect(one.areas).toEqual({ count: 1, names: ['Claims'] })
    expect(await now(s, { areas: [claims], rules: 'confirmed' })).toMatchObject({ rules: 0, all: names.length + 1 })
    expect((await view(s)).areas).toEqual([
      { id: s.feature, title: 'Booking', rules: names.length },
      { id: claims, title: 'Claims', rules: 1 },
    ])
  })
})

test('a difference about a rule that is gone, and about an area that is retired, stays in the files and names neither', async () => {
  const s = await system()
  const of = async () => {
    const p = await published(s)
    expect(p.files.map((f) => f.form).toSorted()).toEqual([...OLD_SYSTEM_FORMS].toSorted())
    const data = await dataOf(p.id)
    return { rules: data.rules.length, area: data.areas.length, about: data.differences.filter((x) => x.handbook[0]?.quote === SAYS.fee.text).map((x) => [x.rule, x.area]) }
  }
  const { id } = (await rulesOf(s)).find((r) => r.text === RULES.fee)!
  expect(await of()).toEqual({ rules: names.length, area: 1, about: [[id, s.feature]] })
  await write(s.feature, featureOf({ ...RULES, fee: undefined as unknown as string }))
  expect(await of()).toEqual({ rules: names.length - 1, area: 1, about: [[null, s.feature]] })
  // an area without any rule left is there as long as a difference is about it
  await write(s.feature, '# Booking\n\nNothing is left of it.\n')
  expect(await of()).toEqual({ rules: 0, area: 1, about: [[null, s.feature]] })
  await w.t.admin`update spec_documents set retired_at = now() where id = ${s.feature}`
  expect(await of()).toEqual({ rules: 0, area: 0, about: [[null, null]] })
})

test('whether a rule is about the business: as the code under it was sorted, and not said while a piece of it waits', async () => {
  const s = await system()
  const file = Bun.randomUUIDv7()
  const [{ id: repository, sort }] = (await w.t.admin`select id, sort_id as sort from code_sort_repositories where repository_id = ${s.connectionId}`) as [{ id: string; sort: string }]
  await w.t.admin`insert into code_sort_files (id, org_id, project_id, sort_repository_id, path, blob_sha, commit_sha) values (${file}, ${A}, ${s.projectId}, ${repository}, 'src/lockers.ts', ${'b'.repeat(40)}, ${'a'.repeat(40)})`
  const before = (await dataOf((await published(s, { forms: ['json'] })).id)).rules
  expect(new Set(before.map((r) => r.kind))).toEqual(new Set([null]))
  // rule after rule has two lines of its own, and what those two were sorted as
  const sorted = [
    ['business', 'business', 'business'],
    ['technical', 'technical', 'technical'],
    ['business', 'technical', 'mixed'],
    ['mixed', 'business', 'mixed'],
    // nobody sorted the second yet: it can be of either kind
    ['business', null, null],
  ] as const
  const proven = before.filter((r) => r.code[0]?.path === 'src/lockers.ts').slice(0, sorted.length + 1)
  expect(proven).toHaveLength(sorted.length + 1)
  let ordinal = 0
  for (const [i, rule] of proven.entries()) {
    const line = 10 * i + 1
    await w.t.admin`update requirement_source_code c set line_from = ${line}, line_to = ${line + 1} from requirement_sources r where r.id = c.source_id and r.project_id = ${s.projectId} and r.anchor = ${rule.ref}`
    for (const [n, kind] of (sorted[i] ?? []).slice(0, 2).entries()) {
      await w.t.admin`
        insert into code_sort_pieces (id, org_id, project_id, sort_id, sort_repository_id, file_id, ordinal, unit, name, line_from, line_to, code_lines, chars, words_hash, state, kind, settled_by)
        values (${Bun.randomUUIDv7()}, ${A}, ${s.projectId}, ${sort}, ${repository}, ${file}, ${++ordinal}, 'paragraph', ${`P${ordinal}`}, ${line + n}, ${line + n}, 1, 10, ${'c'.repeat(64)}, ${kind ? 'settled' : 'waiting'}, ${kind}, ${kind ? 'two' : null})`
    }
  }
  // the technical rule rests on a test too, whose lines are about the business: what a test is says nothing of the rule, and it stands last
  const [source, at] = [Bun.randomUUIDv7(), new Date(w.clock.now)]
  await w.t.admin`insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, wording_key, source, created_at, activated_at) values (${source}, ${A}, ${s.projectId}, ${s.feature}, ${proven[1]!.ref}, ${proven[1]!.text}, 'code', ${wordingKey(proven[1]!.text)}, 'person', ${at}, ${at})`
  await w.t.admin`insert into requirement_source_code (source_id, org_id, project_id, repository_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at, test_state) values (${source}, ${A}, ${s.projectId}, ${s.connectionId}, ${SHOP}, 'src/lockers.ts', 1, 2, ${'a'.repeat(40)}, 'x', 'checked', ${at}, 'on')`
  const kinds = async () => {
    const after = new Map((await dataOf((await published(s, { forms: ['json'] })).id)).rules.map((r) => [r.id, r.kind]))
    return proven.map((r) => after.get(r.id))
  }
  expect((await dataOf((await published(s, { forms: ['json'] })).id)).rules.find((r) => r.id === proven[1]!.id)!.code.map((c) => [c.from, c.test])).toEqual([
    [11, false],
    [1, true],
  ])
  // the last one has lines that are in no piece
  expect(await kinds()).toEqual([...sorted.map(([, , kind]) => kind), null])
  // a file that could not be read any more says nothing of its lines
  await w.t.admin`update code_sort_files set reason = 'too_large' where id = ${file}`
  expect(await kinds()).toEqual(proven.map(() => null))
})

test('the step of the old system says how far it is', async () => {
  const s = await system()
  const step = async () => (await called(P.viewer, 'GET', `${org()}/spec-projects/${s.projectId}/old-system?system=${s.system}`, undefined, OldSystemView)).system!.steps.find((x) => x.step === 'publish')!
  expect(await step()).toEqual({ step: 'publish', state: 'not_begun', reason: null, numbers: { newest: null } })
  await confirm(s, 'log')
  const p = await published(s, { forms: ['json'] })
  const newest = { number: 1, at: p.createdAt, rules: names.length, confirmed: 1 }
  expect(await step()).toEqual({ step: 'publish', state: 'done', reason: null, numbers: { newest } })
  await asked(s, { forms: ['json'], rules: 'confirmed' })
  expect(await step()).toEqual({ step: 'publish', state: 'going', reason: null, numbers: { newest } })
  // one that never ended is not being made for ever
  await w.t.admin`delete from jobs where kind = ${MAKE_JOB}`
  w.clock.now += LOST_AFTER_MS + 1_000
  expect((await step()).state).toBe('done')
})

describe('the same content twice', () => {
  test('has the same number and the same bytes, whoever publishes it and whenever', async () => {
    const s = await system()
    const first = await published(s)
    expect(first.changes).toBeNull()
    w.clock.now += 3 * 86_400_000
    const second = await published(s, {}, P.viewer)
    expect([second.number, second.check]).toEqual([2, first.check])
    expect(second.files).toEqual(first.files)
    expect(second.changes).toEqual({ since: first.createdAt, new: 0, words: 0, state: 0, gone: 0 })
    expect((await changed(s, second.id)).rules).toEqual([])
    // other content is from when it was published itself, not from when the system was first
    await confirm(s, 'log')
    const third = await published(s, { forms: ['json'] })
    expect(third.check).not.toBe(first.check)
    const madeAt = async (id: string) => (JSON.parse(strFromU8(await bytes(id, 'json'))) as { madeAt: string }).madeAt
    expect([await madeAt(first.id), await madeAt(second.id), await madeAt(third.id)]).toEqual([first.createdAt, first.createdAt, third.createdAt])
  })

  test('a rule that a file says and no code: of what kind its sources are, the same for who may not open the file, without a word of it; and it has another state then', async () => {
    const s = await system()
    await published(s, { forms: ['json'] })
    const words = 'A letter to a customer names who wrote it.'
    const file = await add(s, 'meeting-of-the-board.txt', `# Meeting\n\n${words}\n`)
    await readByOnly(w.t.admin, { orgId: A, projectId: s.projectId, fileId: file, people: [P.editor.userId] })
    const source = async (target: object) => {
      const res = await app.call(P.editor, 'POST', `${org()}/documents/${s.feature}/sources`, { anchor: refOf('unproven'), target })
      expect([res.status, res.status === 201 ? null : res.body]).toEqual([201, null])
      return res.body.id as string
    }
    await source({ kind: 'knowledge', fileId: file, quote: words })
    await source({ kind: 'web', url: 'https://law.test/letters' })
    const gone = await source({ kind: 'web', url: 'https://law.test/other' })
    expect((await app.call(P.editor, 'DELETE', `${org()}/documents/${s.feature}/sources/${gone}`)).status).toBe(204)

    for (const who of [P.editor, clerk]) {
      // nothing of the file leaves, but the document rests on it: the person is asked first, as at every other way out
      const { body } = await ask(s, {}, who)
      expect(body.error).toMatchObject({ details: { way: 'download', sources: { limited: true, files: 1 } } })
      const p = await published(s, { acceptRestricted: body.error.details.sources.mark }, who)
      const d = await dataOf(p.id)
      expect(d.rules.find((r) => r.ref === refOf('unproven'))).toMatchObject({ state: 'without_evidence', sources: [{ kind: 'knowledge', count: 1 }, { kind: 'web', count: 1 }] })
      expect(d.rules.filter((r) => r.sources.length > 0)).toHaveLength(1)
      const pdf = await pdfFile(await bytes(p.id, 'pdf'))
      const said = [cells(readExcel(await bytes(p.id, 'excel')).get('Rules')!), html(strFromU8(Object.entries(unzipSync(await bytes(p.id, 'pages'))).find(([name]) => name.startsWith('areas/'))![1])), pdf.text.replace(/\s+/g, ' ')]
      for (const text of said) {
        for (const there of ['Not from the code', 'Knowledge: 1, Web page: 1']) expect(text).toContain(there)
        for (const not of [words, 'meeting-of-the-board', 'law.test']) expect(text).not.toContain(not)
      }
      if (who === P.editor) expect((await changed(s, p.id)).rules.map((r) => [r.change, r.ref])).toEqual([['state', refOf('unproven')]])
    }
  })

  test('a rule has another state too when it was read beside its code, its code, its difference or its tests changed; not when its lines only moved', async () => {
    const s = await system()
    const first = await published(s, { forms: ['json'] })
    const rules = new Map((await rulesOf(s)).map((r) => [r.text, r]))
    const id = (name: RuleName) => rules.get(RULES[name])!.id
    const codeOf = (name: RuleName) => w.t.admin`source_id = (select id from requirement_sources where project_id = ${s.projectId} and anchor = ${refOf(name)} and kind = 'code')`
    w.clock.now += 60_000
    const at = new Date(w.clock.now)

    // read beside its code, by a run that wrote no documents
    const [lines] = (await w.t.admin`select repository, path, line_from as "from", line_to as "to", lines as text from requirement_source_code where ${codeOf('log')}`) as Array<Parameters<typeof codeKey>[0][number]>
    const run = Bun.randomUUIDv7()
    await w.t.admin`insert into recovery_runs (id, org_id, project_id, state, files_per_area, kind, repository_ids, ended_at) values (${run}, ${A}, ${s.projectId}, 'done', 10, 'check', array[${s.connectionId}]::uuid[], ${at})`
    await w.t.admin`
      insert into rule_verdicts (id, org_id, project_id, run_id, document_id, rule_id, position, anchor, under, rule_text, before_key, wording_key, code_key, state, verdict, checked_at)
      values (${Bun.randomUUIDv7()}, ${A}, ${s.projectId}, ${run}, ${s.feature}, ${id('log')}, 0, ${refOf('log')}, 'Booking', ${RULES.log}, ${wordingKey(RULES.log)}, ${wordingKey(RULES.log)}, ${codeKey([lines!])}, 'agrees', 'agrees', ${at})`
    // other code
    await w.t.admin`update requirement_source_code set lines = 'if (days > 99) refuse()' where ${codeOf('age')}`
    // a decision about what the handbook says
    const { differences } = await called(P.editor, 'GET', `${s.url}/${s.plan}/differences?`, undefined, OldSpecDifferences)
    expect((await app.call(P.editor, 'POST', `${s.url}/${s.plan}/decisions`, { differences: [differences.find((d) => d.handbook?.quote === SAYS.loan.text)!.id], outcome: 'code', reason: 'So it is.' })).status).toBe(200)
    // a test; one that is only proposed proves nothing
    const link = async (name: RuleName, number: number, status: 'accepted' | 'proposed') => {
      const test = Bun.randomUUIDv7()
      await w.t.admin`insert into test_cases (id, org_id, project_id, number, title, steps) values (${test}, ${A}, ${s.projectId}, ${number}, ${`Case ${number}`}, '[{"action":"Cancel it","expected":"It is over"}]')`
      await w.t.admin`insert into test_case_rules (id, org_id, project_id, case_id, rule_id, status, source, created_at, decided_at) values (${Bun.randomUUIDv7()}, ${A}, ${s.projectId}, ${test}, ${id(name)}, ${status}, 'person', ${at}, ${status === 'accepted' ? at : null})`
    }
    await link('cancel', 12, 'accepted')
    await link('cancel', 9, 'accepted')
    await link('fee', 10, 'proposed')
    // the same lines at another place
    await w.t.admin`update requirement_source_code set line_from = line_from + 40, line_to = line_to + 40 where ${codeOf('commission')}`

    const second = await published(s, { forms: ['json'] })
    const { rules: after } = await changed(s, second.id)
    expect(after.map((r) => [r.change, r.ref])).toEqual((['age', 'loan', 'cancel', 'log'] as const).map((name) => ['state', refOf(name)]))
    // what is known of each is as before: only what it rests on is another
    const states = async (p: OldSystemPublication) => (await dataOf(p.id)).rules.map((r) => [r.ref, r.state])
    expect(await states(second)).toEqual(await states(first))
    const of = async (name: RuleName) => (await dataOf(second.id)).rules.find((r) => r.id === id(name))!
    expect((await of('cancel')).tests.map((c) => [c.key.split('-').at(-1), c.title])).toEqual([
      ['9', 'Case 9'],
      ['12', 'Case 12'],
    ])
    expect((await of('fee')).tests).toEqual([])
    expect((await of('log')).checked).toBe('agrees')
  })

  test('a rule for which its check found other words: the files say so until somebody accepts them, and that a person decided once somebody does not', async () => {
    const s = await system()
    const first = await published(s)
    expect([first.holds!.toAccept, (await dataOf(first.id)).rules.some((r) => 'newWords' in r)]).toEqual([0, false])
    w.clock.now += 60_000
    // three rules that say what the code does not do: an agent wrote two again, and a person chose the words of the third
    const WORDS = { log: 'Each booking is written into the log of the day.', age: 'A renter is 21 years old or more.', cancel: 'A booking can be cancelled for two days.' } as const
    const run = Bun.randomUUIDv7()
    const at = new Date(w.clock.now)
    await w.t.admin`insert into recovery_runs (id, org_id, project_id, state, files_per_area, kind, repository_ids, started_by, ended_at) values (${run}, ${A}, ${s.projectId}, 'done', 10, 'check', array[${s.connectionId}]::uuid[], ${P.editor.userId}, ${at})`
    const rules = await rulesOf(s)
    // what stands in the file, as the lines of an accepted text have it
    await w.t.admin`update requirement_source_code c set lines = ${LOCKER_LINES[0]!.quote} from requirement_sources x where x.id = c.source_id and x.project_id = ${s.projectId} and x.anchor = ${refOf('age')} and c.path = ${LOCKER_LINES[0]!.path}`
    for (const name of ['log', 'age', 'cancel'] as const) {
      const [lines] = (await w.t.admin`
        select c.repository_id as "repositoryId", c.repository, c.path, c.line_from as "from", c.line_to as "to", c.commit_sha as commit, c.lines as text from requirement_source_code c join requirement_sources x on x.id = c.source_id
        where x.project_id = ${s.projectId} and x.anchor = ${refOf(name)} and x.kind = 'code'`) as Array<Parameters<typeof codeKey>[0][number]>
      const { text: _text, ...place } = lines!
      const versions = [{ text: RULES[name], verdict: 'wrong', says: 'It is not so.', why: 'The code does something else.', needs: null, at: at.toISOString() }, { text: WORDS[name], verdict: 'agrees', says: 'It is so.', why: '', needs: null, at: at.toISOString() }]
      const chosen = name === 'cancel'
      await w.t.admin`
        insert into rule_verdicts (id, org_id, project_id, run_id, document_id, rule_id, position, anchor, under, rule_text, before_key, wording_key, code, code_key, state, reason, rounds, verdict, versions, checked_at, to_place, decided_by, decided_at)
        values (${Bun.randomUUIDv7()}, ${A}, ${s.projectId}, ${run}, ${s.feature}, ${rules.find((r) => r.ref === refOf(name))!.id}, 0, ${refOf(name)}, 'Booking', ${WORDS[name]}, ${wordingKey(RULES[name])}, ${wordingKey(WORDS[name])},
          ${[place]}::jsonb, ${codeKey([lines!])}, ${chosen ? 'decided' : 'agrees'}, ${chosen ? 'rounds' : null}, 1, 'agrees', ${versions}::jsonb, ${at}, 'suggestion', ${chosen ? P.editor.userId : null}, ${chosen ? at : null})`
    }
    expect(await placeVerdicts(ruleVerdictsEnv(deps), { orgId: A, projectId: s.projectId, runId: run, userId: P.editor.userId })).toBe(3)
    const waiting = (await w.t.admin`select x.id, v.anchor from rule_verdicts v join spec_suggestions x on x.id = v.suggestion_id where v.run_id = ${run} and x.document_id = ${s.feature} and x.status = 'pending'`) as Array<{ id: string; anchor: string }>
    expect(waiting.map((x) => x.anchor).toSorted()).toEqual((['age', 'cancel', 'log'] as const).map(refOf).toSorted())

    // nobody accepted them: the old words, and what the check came to
    expect(await now(s)).toMatchObject({ rules: names.length, toAccept: 3 })
    expect(await now(s, {}, P.viewer)).toMatchObject({ toAccept: 3 })
    const second = await published(s)
    expect(second.holds!.toAccept).toBe(3)
    const stands = async (p: OldSystemPublication) => (await dataOf(p.id)).rules.flatMap((r) => (['log', 'age', 'cancel'] as const).flatMap((name) => (r.ref === refOf(name) ? [[name, r.text === RULES[name] ? 'old' : r.text === WORDS[name] ? 'new' : r.text, r.checked, r.newWords ?? false]] : [])))
    expect((await stands(second)).toSorted()).toEqual([['age', 'old', 'waits', true], ['cancel', 'old', 'waits', true], ['log', 'old', 'waits', true]])
    expect((await changed(s, second.id)).rules.map((r) => [r.change, r.ref]).toSorted()).toEqual((['age', 'cancel', 'log'] as const).map((name) => ['state', refOf(name)]).toSorted())
    const SAID = 'The check found other words, which nobody accepted yet'
    const HEAD = 'For 3 rules a check against the code found other words, which nobody had accepted when this was made.'
    const pdf = await pdfFile(await bytes(second.id, 'pdf'))
    const sheets = [...readExcel(await bytes(second.id, 'excel')).values()].map(cells).join('\n')
    const site = Object.values(unzipSync(await bytes(second.id, 'pages'))).map((page) => html(strFromU8(page))).join('\n')
    for (const text of [pdf.text.replace(/\s+/g, ' '), sheets, site]) {
      expect([text.split(SAID).length - 1, text.includes(HEAD)]).toEqual([3, true])
      for (const words of Object.values(WORDS)) expect(text).not.toContain(words)
    }
    // of a choice only its own rules count
    await confirm(s, 'log')
    expect(await now(s, { rules: 'confirmed' })).toMatchObject({ rules: 1, toAccept: 1 })

    // one is accepted, and two are turned down, of which a person had chosen one
    for (const [name, press] of [['age', 'accept'], ['log', 'reject'], ['cancel', 'reject']] as const) expect((await app.call(P.editor, 'POST', `${org()}/suggestions/${waiting.find((x) => x.anchor === refOf(name))!.id}/${press}`, {})).status).toBe(200)
    for (let i = 0; i < 100 && (await rulesOf(s)).find((r) => r.ref === refOf('age'))!.text !== WORDS.age; i++) await Bun.sleep(50)
    const third = await published(s, { forms: ['json'] })
    expect(third.holds!.toAccept).toBe(0)
    expect((await stands(third)).toSorted()).toEqual([['age', 'new', 'agrees', false], ['cancel', 'old', 'decided', false], ['log', 'old', 'decided', false]])
  })

  test('what is new, has other words, was confirmed since or is gone; and the number is another one', async () => {
    const s = await system()
    const first = await published(s, { forms: ['json'] })
    await confirm(s, 'log')
    await write(s.feature, `${featureOf({ ...RULES, fee: 'The fee for a reminder is 6.00 euros.', unproven: undefined as unknown as string })}- REQ-POL-012: A dog may be insured too.\n`)
    w.clock.now += 60_000
    // a choice of its own has a before of its own
    expect((await published(s, { forms: ['json'], rules: 'confirmed' })).changes).toBeNull()
    const second = await published(s, { forms: ['json'] })
    expect(second.check).not.toBe(first.check)
    expect(second.changes).toEqual({ since: first.createdAt, new: 1, words: 1, state: 1, gone: 1 })
    const { rules } = await changed(s, second.id, P.viewer)
    expect(rules.map((r) => [r.change, r.ref, r.text])).toEqual([
      ['new', 'REQ-POL-012', 'A dog may be insured too.'],
      ['words', refOf('fee'), 'The fee for a reminder is 6.00 euros.'],
      ['state', refOf('log'), RULES.log],
      ['gone', refOf('unproven'), null],
    ])
    // the ones before keep what they said; and what a rule was is kept for the newest only
    expect((await get(s, first.id)).check).toBe(first.check)
    expect(((await w.t.admin`select number from old_system_publications where system_id = ${s.system} and snapshot is not null order by number`) as Array<{ number: number }>).map((r) => r.number)).toEqual([2, 3])
    // code that only went into another folder is no news of any rule, and every file names where it stands now
    w.clock.now += 60_000
    await w.t.admin`update requirement_source_code set path = 'batch/' || path where project_id = ${s.projectId}`
    const third = await published(s, { forms: ['json'] })
    expect(third.changes).toEqual({ since: second.createdAt, new: 0, words: 0, state: 0, gone: 0 })
    expect(third.check).not.toBe(second.check)
    await w.t.admin`update requirement_source_code set lines = lines || E'\\n           GOBACK.' where project_id = ${s.projectId} and path = (select min(path) from requirement_source_code where project_id = ${s.projectId})`
    expect((await published(s, { forms: ['json'] })).changes!.state).toBeGreaterThan(0)
  })
})

describe('who may', () => {
  test('a viewer publishes and downloads; another organisation finds nothing, and nobody hears that it is there', async () => {
    const s = await system()
    const p = await published(s, { forms: ['excel'] }, P.viewer)
    expect(p.by).toEqual({ id: P.viewer.userId, name: 'Vic Viewer' })
    const got = await download(s, p.id, 'excel', P.viewer)
    expect([got.status, got.headers.get('cache-control')]).toEqual([302, 'private, no-store'])
    for (const [method, path, body] of [
      ['GET', base(s), undefined],
      ['POST', `${base(s)}/now`, {}],
      ['POST', base(s), { forms: ['json'] }],
      ['PUT', `${base(s)}/names`, { names: true }],
      ['GET', `${base(s)}/${p.id}`, undefined],
      ['GET', `${base(s)}/${p.id}/changes`, undefined],
      ['GET', `${base(s)}/${p.id}/files/excel`, undefined],
    ] as const) {
      expect((await app.call(P.outsider, method, path, body)).status).toBe(404)
      expect((await app.call(P.outsider, method, path.replace(A, B), body)).status).toBe(404)
      expect([401, 403]).toContain((await app.call(null as unknown as Person, method, path, body)).status)
    }
    // of another system or with a form that was not asked for
    const other = await system('Another one')
    expect((await app.call(P.viewer, 'GET', `${base(other)}/${p.id}`)).status).toBe(404)
    expect((await download(s, p.id, 'pdf', P.viewer)).status).toBe(404)
  })

  test('who may not open the handbook gets its words nowhere, and is told how many passages are left out', async () => {
    const s = await system()
    const whole = await published(s, { forms: ['json'] })
    await readByOnly(w.t.admin, { orgId: A, projectId: s.projectId, fileId: s.file, people: [P.editor.userId, P.owner.userId, P.viewer.userId, P.expert.userId] })
    w.clock.now += 60_000
    const p = await published(s, {}, clerk)
    expect(p.changes).toBeNull()
    const d = await dataOf(p.id)
    const quoted = Object.values(SAYS).filter((x) => x.about !== null)
    const said = d.differences.filter((x) => x.leftOut).length + d.rules.filter((r) => r.handbookLeftOut).length
    expect(said).toBeGreaterThan(quoted.length / 2)
    expect([d.counts.leftOut, p.holds!.hidden, (await now(s, {}, clerk)).hidden]).toEqual([said, said, said])
    expect(d.rules).toHaveLength(names.length)
    const everything = [
      strFromU8(await bytes(p.id, 'json')),
      [...readExcel(await bytes(p.id, 'excel')).values()].map(cells).join('\n'),
      Object.values(unzipSync(await bytes(p.id, 'pages'))).map((b) => html(strFromU8(b))).join(' '),
      (await pdfFile(await bytes(p.id, 'pdf'))).text.replace(/\s+/g, ' '),
    ]
    for (const words of [...Object.values(SAYS).map((x) => x.text), ...Object.values(SAYS).flatMap((x) => ('title' in x ? [x.title] : [])), 'handbook-2009.pdf']) for (const file of everything) expect(file).not.toContain(words)

    // the files of who may read it are not for them; theirs are for everybody
    const list = (await view(s, clerk)).publications
    expect(list.map((x) => [x.number, x.mayDownload])).toEqual([[2, true], [1, false]])
    expect(answered(await download(s, whole.id, 'json', clerk))).toEqual([403, 'forbidden', null])
    expect((await download(s, whole.id, 'json', P.viewer)).status).toBe(302)
    expect((await download(s, p.id, 'json', P.editor)).status).toBe(302)
    // who may read it is asked first, as before every download of what rests on something that not everybody may open
    const question = await ask(s, { forms: ['json'] })
    expect(answered(question)).toEqual([409, 'confirmation_required', 'restricted_sources'])
    // and what the clerk published is no "before" of what the others publish
    const next = await published(s, { forms: ['json'], acceptRestricted: question.body.error.details.sources.mark })
    expect(next.changes).toEqual({ since: whole.createdAt, new: 0, words: 0, state: 0, gone: 0 })
    // nor of what somebody else publishes who may not open it either: each of them may see less in another place
    await readByOnly(w.t.admin, { orgId: A, projectId: s.projectId, fileId: s.file, people: [P.editor.userId] })
    w.clock.now += 60_000
    expect((await published(s, { forms: ['json'] }, P.viewer)).changes).toBeNull()
    expect((await published(s, { forms: ['json'] }, clerk)).changes).toMatchObject({ since: p.createdAt })
  })

  test('who works on a part of the project finds no old system; and were a file asked for by its row, it would be closed to them', async () => {
    const s = await system()
    const claims = await aDocument(s.projectId, 'feature', 'claims', 'Claims', '# Claims\n\n## Requirements\n\n- REQ-CLA-001: A claim is paid within 10 days.\n')
    const p = await published(s, { forms: ['json'] })
    const partner = await w.signIn(`old-files-partner-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, partner, 'editor')
    const now = new Date(w.clock.now)
    await w.t.admin`insert into spec_project_area_members (org_id, project_id, user_id, role, created_at, updated_at) values (${A}, ${s.projectId}, ${partner.userId}, 'editor', ${now}, ${now})`
    await w.t.admin`insert into spec_project_area_features (org_id, project_id, user_id, document_id) values (${A}, ${s.projectId}, ${partner.userId}, ${claims})`
    expect((await app.call(partner, 'GET', `${org()}/documents/${claims}`)).status).toBe(200)
    for (const [method, path] of [['GET', base(s)], ['POST', `${base(s)}/now`], ['GET', `${base(s)}/${p.id}`], ['GET', `${base(s)}/${p.id}/changes`], ['GET', `${base(s)}/${p.id}/files/json`]] as const) expect((await app.call(partner, method, path, method === 'POST' ? {} : undefined)).status).toBe(404)
    expect((await ask(s, { forms: ['json'] }, partner)).status).toBe(404)

    // the second lock: with the rows in hand
    const inOrg = <T>(fn: (tx: OrgTx) => Promise<T>, who: Person) => asReader({ userId: who.userId, areas: true }, () => w.t.db.withOrg(A, fn, { userId: who.userId }))
    const row = (await inOrg((tx) => readPublication(tx, p.id), P.editor))!
    const old = (await inOrg((tx) => readSystem(tx, s.system, { projectId: s.projectId }), P.editor))!
    expect(row.documentIds).toEqual([s.feature, claims].toSorted())
    const seen = (who: Person) => inOrg(async (tx) => ({ mayDownload: (await publicationsJson(tx, { userId: who.userId, enabled: true, mayName: false, parts: { handbook: true, sample: true, decisions: true, reasonsFor: null } }, [row], now))[0]!.mayDownload, isWhole: (await seesAll(tx, old, false)).isWhole }), who)
    expect(await seen(P.viewer)).toEqual({ mayDownload: true, isWhole: true })
    expect(await seen(partner)).toEqual({ mayDownload: false, isWhole: false })
  })

  test('are named after the system, or after the project when its name has no letter of a file name', async () => {
    const day = new Date(w.clock.now).toISOString().slice(0, 10)
    const nameOf = async (s: System) => (await published(s, { forms: ['json'] })).files[0]!.name
    expect(await nameOf(await system('Straßen & Öl: Verträge'))).toBe(`strassen-ol-vertrage-${day}.json`)
    const s = await system('保険')
    const [{ key }] = (await w.t.admin`select key from spec_projects where id = ${s.projectId}`) as [{ key: string }]
    expect(await nameOf(s)).toBe(`${key.toLowerCase()}-${day}.json`)
  })

  test('names of people only when who manages the project says so', async () => {
    const s = await system()
    await confirm(s, 'log')
    expect(answered(await app.call(P.editor, 'PUT', `${base(s)}/names`, { names: true }))).toEqual([403, 'forbidden', null])
    expect([(await view(s)).names, (await view(s)).mayName, (await view(s, P.owner)).mayName]).toEqual([false, false, true])
    const by = async (p: OldSystemPublication) => (await dataOf(p.id)).rules.find((r) => r.ref === refOf('log'))!.confirmed!.by
    const before = await published(s, { forms: ['json'] })
    expect(await by(before)).toBe('Expert 1')
    for (const _ of [1, 2]) expect((await app.call(P.owner, 'PUT', `${base(s)}/names`, { names: true })).body).toEqual({ names: true })
    const named = await published(s, { forms: ['json'] })
    expect(await by(named)).toBe('Ida Insurance')
    expect((await dataOf(named.id)).people).toBe('named')
    // the same rules with other names of people: another content, and no rule is different
    expect(named.check).not.toBe(before.check)
    expect(named.changes).toMatchObject({ new: 0, words: 0, state: 0, gone: 0 })
    expect(await by(before)).toBe('Expert 1')
    expect((await app.call(P.owner, 'PUT', `${base(s)}/names`, { names: false })).body).toEqual({ names: false })
    // said twice is recorded once
    const said = (await recorded(s)).flatMap((e) => (String(e.details.change).startsWith('names') ? [e.details.change] : []))
    expect(said.toSorted()).toEqual(['names_hidden', 'names_shown'])
  })

  test('without names "Expert 1" is who came first, also when the same person confirms more later', async () => {
    const s = await system()
    const rules = (await rulesOf(s)).slice(0, 3)
    for (const rule of rules) expect((await app.call(P.expert, 'PUT', `${org()}/documents/${s.feature}/rules/${rule.id}/confirmation`, { text: rule.text })).status).toBe(200)
    const by = async () => {
      const said = (await dataOf((await published(s, { forms: ['json'] })).id)).rules
      return rules.map((r) => said.find((one) => one.id === r.id)!.confirmed!.by)
    }
    const at = (i: number, who: { userId: string }, time: string) => w.t.admin`update feature_rules set confirmed_by = ${who.userId}, confirmed_at = ${time} where id = ${rules[i]!.id}`
    await at(0, P.expert, '2026-11-01T08:00:00Z')
    await at(1, P.editor, '2026-11-02T08:00:00Z')
    expect((await by()).slice(0, 2)).toEqual(['Expert 1', 'Expert 2'])
    await at(2, P.expert, '2026-11-03T08:00:00Z')
    expect(await by()).toEqual(['Expert 1', 'Expert 2', 'Expert 1'])
    await at(1, P.editor, '2026-10-31T08:00:00Z')
    expect(await by()).toEqual(['Expert 2', 'Expert 1', 'Expert 2'])
  })
})

describe('what is asked for', () => {
  test('wrong or empty input: one clear sentence, and nothing is stored', async () => {
    const s = await system()
    const rows = async () => Number(((await w.t.admin`select count(*)::int as n from old_system_publications where system_id = ${s.system}`) as Array<{ n: number }>)[0]!.n)
    for (const body of [{ forms: [] }, { forms: ['json', 'json'] }, { forms: ['word'] }, { areas: [] }, { areas: [s.feature, s.feature] }, { areas: ['x'] }, { rules: 'some' }, { more: 1 }]) expect((await ask(s, body as object)).status).toBe(400)
    const unknown = await ask(s, { areas: [s.product] })
    expect([unknown.status, unknown.body.error.code, unknown.body.error.details[0].path]).toEqual([400, 'validation_failed', 'body.areas.0'])
    expect((await app.call(P.editor, 'POST', `${base(s)}/now`, { areas: [Bun.randomUUIDv7()] })).status).toBe(400)
    expect(answered(await ask(s, { rules: 'confirmed' }))).toEqual([409, 'conflict', 'no_rules'])
    expect(await rows()).toBe(0)
  })

  test('the same request twice and by two people at the same moment is one; another choice is another one', async () => {
    const s = await system()
    const all = await Promise.all([ask(s), ask(s), ask(s, {}, P.viewer), ask(s, {}, P.owner)])
    expect(all.map((r) => r.status)).toEqual([202, 202, 202, 202])
    expect(new Set(all.map((r) => r.body.id)).size).toBe(1)
    // the forms in another order are the same ones
    expect((await asked(s, { forms: ['json', 'pdf', 'excel', 'pages'] })).id).toBe(all[0]!.body.id)
    expect((await asked(s, { forms: ['json'] })).number).toBe(2)
    expect((await asked(s, { rules: 'differs' })).number).toBe(3)
    // who may read less gets their own
    await readByOnly(w.t.admin, { orgId: A, projectId: s.projectId, fileId: s.file, people: [P.editor.userId] })
    expect((await asked(s, {}, clerk)).number).toBe(4)
    expect((await asked(s, {}, clerk)).number).toBe(4)
    expect((await asked(s, { forms: ['excel'] }, clerk)).number).toBe(5)
    await w.t.admin`update knowledge_files set readers_id = null, access_state = 'open' where id = ${s.file}`
    // and who may read all of it does not get the one that has less
    expect((await asked(s, { forms: ['excel'] })).number).toBe(6)
    // the areas that there are now are not "all areas"
    expect((await asked(s, { areas: [s.feature] })).number).toBe(7)
    // one after the other in one process: those that find no place queue themselves again
    for (let i = 0; i < 20 && (await make()).length > 0; i++);
    expect((await view(s)).publications.map((p) => [p.number, p.state])).toEqual([7, 6, 5, 4, 3, 2, 1].map((n) => [n, 'ready']))
    // a new one once it is made
    expect((await asked(s)).number).toBe(8)
  })

  test('thirty times in an hour, then a person has to wait; somebody else does not', async () => {
    const s = await system()
    w.clock.now += 2 * 3_600_000
    for (let i = 0; i < OLD_SYSTEM_FILE_LIMITS.perHour; i++) expect((await ask(s, { forms: ['json'] }, P.viewer)).status).toBe(202)
    const over = await ask(s, { forms: ['json'] }, P.viewer)
    expect([over.status, over.body.error.code]).toEqual([429, 'rate_limited'])
    expect((await ask(s, { forms: ['json'] })).status).toBe(202)
    // the window slides: in the first two minutes of an hour all thirty of the hour before still count
    w.clock.now += 3_600_000 + 120_000
    expect((await ask(s, { forms: ['json'] }, P.viewer)).status).toBe(202)
  })

  test('one that never ended is told as failed after an hour, and asked for again', async () => {
    const s = await system()
    const lost = await asked(s, { forms: ['json'] })
    await w.t.admin`delete from jobs where kind = ${MAKE_JOB}`
    w.clock.now += LOST_AFTER_MS + 1_000
    expect(await get(s, lost.id)).toMatchObject({ state: 'failed', failure: 'failed' })
    expect((await published(s, { forms: ['json'] })).number).toBe(2)
  })
})

describe('the job', () => {
  test('cut off in the middle it begins again: no half publication, and no file left behind', async () => {
    const s = await system()
    const before = await objects()
    const { id } = await asked(s)
    // after two of four files the storage fails
    let stored = 0
    env = {
      objects: {
        read: w.deps.objects.read.bind(w.deps.objects),
        delete: w.deps.objects.delete.bind(w.deps.objects),
        putFromServer: async (input) => {
          if (++stored === 3) throw new Error('the storage is away')
          return w.deps.objects.putFromServer(input)
        },
      },
    }
    expect((await make())[0]!.message).toBe('the storage is away')
    expect(await get(s, id)).toMatchObject({ state: 'working', files: [], holds: null })
    expect(answered(await download(s, id, 'json'))).toEqual([409, 'conflict', 'object_not_ready'])
    expect(await objects()).toBe(before)
    // while it is made its lock passes to another process, which goes on: this one says nothing of it
    const over = new AbortController()
    over.abort(new Error('the lock passed on'))
    env = {}
    expect((await make(MAKE_JOB, over.signal))[0]).not.toBeNull()
    expect(await get(s, id)).toMatchObject({ state: 'working', files: [] })
    expect(await make()).toEqual([null])
    expect((await get(s, id)).files).toHaveLength(4)
    expect(await objects()).toBe(before + 4)
    // run again after all, it changes nothing
    await queue.enqueue({ kind: MAKE_JOB, orgId: A, payload: { orgId: A, publicationId: id } })
    expect(await make()).toEqual([null])
    expect(await objects()).toBe(before + 4)
  })

  test('its lock passes on when all files are stored already: they go, and who has the lock now makes them', async () => {
    const s = await system()
    const before = await objects()
    const { id } = await asked(s, { forms: ['json'] })
    const over = new AbortController()
    env = {
      objects: {
        read: w.deps.objects.read.bind(w.deps.objects),
        delete: w.deps.objects.delete.bind(w.deps.objects),
        putFromServer: async (input) => {
          const stored = await w.deps.objects.putFromServer(input)
          over.abort(new Error('the lock passed on'))
          return stored
        },
      },
    }
    expect((await make(MAKE_JOB, over.signal))[0]!.message).toBe('the lock passed on')
    expect(await get(s, id)).toMatchObject({ state: 'working', files: [] })
    expect(await objects()).toBe(before)
    env = {}
    expect(await make()).toEqual([null])
    expect((await get(s, id)).files).toHaveLength(1)
  })

  test('its system goes while the files are stored: they go too, and nobody is told', async () => {
    const s = await system()
    const before = await objects()
    const { id } = await asked(s, { forms: ['json'] })
    env = {
      objects: {
        read: w.deps.objects.read.bind(w.deps.objects),
        delete: w.deps.objects.delete.bind(w.deps.objects),
        putFromServer: async (input) => {
          const stored = await w.deps.objects.putFromServer(input)
          await w.t.admin`delete from old_system_publications where id = ${id}`
          return stored
        },
      },
    }
    expect(await make()).toEqual([null])
    expect(await objects()).toBe(before)
    expect(await told(s)).toEqual([])
  })

  test('one is made at a time: the other waits, and is made after it', async () => {
    const s = await system()
    await asked(s, { forms: ['json'] })
    await asked(s, { rules: 'differs', forms: ['json'] })
    const states = async () => (await view(s)).publications.map((p) => p.state).toSorted()
    expect(await make()).toEqual([null, null])
    expect(await states()).toEqual(['ready', 'waiting'])
    expect(await make()).toEqual([null])
    expect(await states()).toEqual(['ready', 'ready'])
  })

  test('three times in vain: it is told as failed, to who asked', async () => {
    const s = await system()
    const { id } = await asked(s, { forms: ['excel'] })
    env = { maker: { command: ['false'] } }
    expect((await make())[0]).not.toBeNull()
    expect((await make())[0]).not.toBeNull()
    expect(await make()).toEqual([null])
    expect(await get(s, id)).toMatchObject({ state: 'failed', failure: 'failed', files: [], failedRule: null })
    expect(await told(s)).toEqual([['specs.old_system_files.failed', P.editor.userId, id]])
    env = {}
    expect((await published(s, { forms: ['excel'] })).number).toBe(2)
  })

  test('a rule with a password in it: nothing leaves, and the page leads to the rule', async () => {
    const s = await system()
    const secret = `ghp_${'a1B2c3D4e5'.repeat(4).slice(0, 36)}`
    await write(s.feature, `${featureOf()}- REQ-POL-012: The night run signs in with ${secret}.\n`)
    const { id } = await asked(s, { forms: ['json'] })
    expect(await make()).toEqual([null])
    const rule = (await rulesOf(s)).find((r) => r.ref === 'REQ-POL-012')!
    const [{ name }] = (await w.t.admin`select name from spec_documents where id = ${s.feature}`) as [{ name: string }]
    expect(await get(s, id)).toMatchObject({ state: 'failed', failure: 'secret', failedRule: { id: rule.id, ref: 'REQ-POL-012', feature: name }, files: [] })
    expect([...log.lines, ...w.lines].join('\n')).not.toContain(secret)
  })

  test('nor with a password in the reason of a decision or in the words of the handbook', async () => {
    const s = await system()
    const secret = `ghp_${'z9Y8x7W6v5'.repeat(4).slice(0, 36)}`
    const all = (await called(P.editor, 'GET', `${s.url}/${s.plan}/differences?`, undefined, OldSpecDifferences)).differences
    const loan = all.find((d) => d.handbook?.quote === SAYS.loan.text)!
    expect((await app.call(P.editor, 'POST', `${s.url}/${s.plan}/decisions`, { differences: [loan.id], outcome: 'code', reason: 'The board decided it.' })).status).toBe(200)
    // as rows that were written before a secret of this kind was known
    const places = {
      reason: [(text: string) => w.t.admin`update old_spec_decisions set reason = ${text} where project_id = ${s.projectId}`, 'The board decided it.'],
      differs: [(text: string) => w.t.admin`update old_spec_findings set quote = ${text} where project_id = ${s.projectId} and quote in (${SAYS.loan.text}, ${`Sign in with ${secret}.`})`, SAYS.loan.text],
      same: [(text: string) => w.t.admin`update old_spec_rules set quote = ${text} where plan_id = ${s.plan} and quote in (${SAYS.cancel.text}, ${`Sign in with ${secret}.`})`, SAYS.cancel.text],
    } as const
    for (const [place, [put, before]] of Object.entries(places)) {
      await put(`Sign in with ${secret}.`)
      const { id } = await asked(s, { forms: ['json'] })
      expect(await make()).toEqual([null])
      expect([place, await get(s, id)]).toMatchObject([place, { state: 'failed', failure: 'secret', files: [] }])
      await put(before)
    }
    await published(s, { forms: ['json'] })
    expect([...log.lines, ...w.lines].join('\n')).not.toContain(secret)
  })

  test('nor with a password in what an expert says is right, of the rule as it is or of one that has other words since', async () => {
    const s = await system()
    const secret = `ghp_${'k3J4h5G6f7'.repeat(4).slice(0, 36)}`
    const url = `${org()}/spec-projects/${s.projectId}/rule-samples`
    const sample = await called(P.editor, 'POST', url, { systemId: s.system, goal: { share: 0.9, within: 0.05 }, personIds: [P.expert.userId] }, RuleSample, 201)
    const next = (await called(P.expert, 'POST', `${url}/${sample.id}/next`, undefined, RuleSampleNext)).next!
    expect((await app.call(P.expert, 'POST', `${url}/${sample.id}/rules/${next.id}/grade`, { answer: 'nearly', right: 'It is something else.' })).status).toBe(200)
    await called(P.editor, 'PATCH', `${url}/${sample.id}`, { end: true }, RuleSample)
    const places = {
      check: (text: string) => w.t.admin`update rule_checks set right_text = ${text} where project_id = ${s.projectId} and right_text is not null`,
      grade: (text: string) => w.t.admin`update rule_sample_grades set right_text = ${text} where project_id = ${s.projectId} and right_text is not null`,
    }
    for (const [place, put] of Object.entries(places)) {
      await put(`Sign in with ${secret}.`)
      const { id } = await asked(s, { forms: ['json'] })
      expect(await make()).toEqual([null])
      expect([place, await get(s, id)]).toMatchObject([place, { state: 'failed', failure: 'secret', failedRule: { id: (await rulesOf(s)).find((r) => r.text === next.text)!.id }, files: [] }])
      await put('It is something else.')
    }
    await published(s, { forms: ['json'] })
    expect([...log.lines, ...w.lines].join('\n')).not.toContain(secret)
  })

  test('the choice, the person or the system is gone before it begins', async () => {
    const s = await system()
    await confirm(s, 'log')
    const empty = await asked(s, { rules: 'confirmed', forms: ['json'] })
    await write(s.feature, featureOf({ ...RULES, log: 'The log file of the night run is kept for a month.' }))
    expect(await make()).toEqual([null])
    expect(await get(s, empty.id)).toMatchObject({ state: 'failed', failure: 'empty' })

    const left = await asked(s, { forms: ['json'] }, clerk)
    await w.t.db.withOrg(A, (tx) => removeMember(tx, sctx(), owner(), s.projectId, clerk.userId), { userId: P.owner.userId })
    expect(await make()).toEqual([null])
    expect(await get(s, left.id)).toMatchObject({ state: 'failed', failure: 'gone' })

    // an account that was deleted: nobody is there to be told
    const before = (await told(s)).length
    const nobody = await asked(s, { forms: ['json'] })
    await w.t.admin`update old_system_publications set requested_by = null where id = ${nobody.id}`
    expect(await make()).toEqual([null])
    expect(await get(s, nobody.id)).toMatchObject({ state: 'failed', failure: 'gone' })
    expect(await told(s)).toHaveLength(before)

    // the only area that was chosen
    const without = await asked(s, { areas: [s.feature], forms: ['json'] })
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${s.feature}`
    expect(await make()).toEqual([null])
    expect(await get(s, without.id)).toMatchObject({ state: 'failed', failure: 'gone' })
    await w.t.admin`update spec_documents set deleted_at = null where id = ${s.feature}`

    const stored = await objects()
    await asked(s, { forms: ['json'] })
    expect((await app.call(P.editor, 'DELETE', `${org()}/spec-projects/${s.projectId}/old-system/${s.system}`)).status).toBe(204)
    expect(await make()).toEqual([null])
    expect(await objects()).toBe(stored)
    expect((await app.call(P.editor, 'GET', base(s))).status).toBe(404)
  })

  test('switched off nothing new is made, and what is made stays', async () => {
    const s = await system()
    const ready = await published(s, { forms: ['json'] })
    const waits = await asked(s, { forms: ['excel'] })
    on[OLD_SYSTEM_FILES_FLAG] = false
    expect(answered(await ask(s))).toEqual([403, 'feature_disabled', null])
    expect(await make()).toEqual([null])
    expect(await get(s, waits.id)).toMatchObject({ state: 'failed' })
    expect((await view(s)).enabled).toBe(false)
    expect((await download(s, ready.id, 'json')).status).toBe(302)
  })

  test('is told to who asked, and recorded without a word of it', async () => {
    const s = await system()
    const p = await published(s, { forms: ['json'] }, P.viewer)
    expect(await told(s)).toEqual([['specs.old_system_files.ready', P.viewer.userId, p.id]])
    const [entry] = (await recorded(s)).filter((e) => e.action === 'specs.old_system.published')
    expect(entry!.details).toMatchObject({ rules: names.length, names: false, left_out: 0 })
    expect(JSON.stringify(entry)).not.toContain('Policy')
    const [activity] = (await w.t.admin`select data, actor_user_id as by from spec_activity where project_id = ${s.projectId} and verb = 'specs.old_system.published'`) as Array<{ data: unknown; by: string }>
    expect(activity!.by).toBe(P.viewer.userId)
  })
})

describe('what goes', () => {
  test('files after 30 days; their numbers and what was different stay', async () => {
    const s = await system()
    const stored = await objects()
    const p = await published(s, { forms: ['json', 'excel'] })
    expect(p.expiresAt).toBe(new Date(Date.parse(p.createdAt) + 30 * 86_400_000).toISOString())
    await days(s, 29)
    await queue.enqueue({ kind: SWEEP_JOB, payload: {} })
    expect(await make(SWEEP_JOB)).toEqual([null])
    expect((await get(s, p.id)).files).toHaveLength(2)
    await days(s, 1)
    // gone for the reader at once, also before anybody swept
    expect((await get(s, p.id)).files).toEqual([])
    expect(answered(await download(s, p.id, 'json'))).toEqual([410, 'gone', null])
    await queue.enqueue({ kind: SWEEP_JOB, payload: {} })
    expect(await make(SWEEP_JOB)).toEqual([null])
    expect(await objects()).toBe(stored)
    expect(await get(s, p.id)).toMatchObject({ state: 'ready', check: p.check, holds: p.holds!, files: [] })
    expect((await published(s, { forms: ['json'] })).changes).toMatchObject({ since: p.createdAt, new: 0 })
  })

  test('of every organisation, also when there are more than one look finds', async () => {
    const s = await system()
    const { id } = await published(s, { forms: ['json'] })
    await days(s, 30)
    const ids = { [A]: Bun.randomUUIDv7(), [B]: Bun.randomUUIDv7() }
    await w.t.admin.begin(async (tx) => {
      await tx`set local session_replication_role = replica`
      await tx`update old_system_publication_files set object_id = ${ids[A]!} where publication_id = ${id}`
      await tx`
        insert into old_system_publication_files (id, org_id, project_id, publication_id, form, object_id, name, size_bytes, sha256, expires_at)
        select gen_random_uuid(), ${B}, project_id, publication_id, form, ${ids[B]!}, name, size_bytes, sha256, expires_at from old_system_publication_files where publication_id = ${id}`
    })
    const gone: string[] = []
    const deletes = { delete: async (_: unknown, __: string, objectId: string) => void gone.push(objectId) } as unknown as Parameters<typeof sweepPublicationFiles>[1]
    expect(await sweepPublicationFiles(w.t.db, deletes, w.clock.now, 1)).toBe(gone.length)
    expect(gone).toEqual(expect.arrayContaining(Object.values(ids)))
  })

  test('files with the words of a handbook file that is removed, and no others', async () => {
    const s = await system()
    await confirm(s, 'log')
    const without = await published(s, { rules: 'confirmed', forms: ['json'] })
    const stored = await objects()
    const p = await published(s, { forms: ['json', 'excel'] })
    const at = () => new Date(w.clock.now)
    await w.t.db.withOrg(A, async (tx) => {
      await lockKnowledge(tx)
      await removeFile(tx, { audit: w.deps.auditSink }, { userId: P.owner.userId }, s.file, { reason: 'legal' }, at())
    })
    expect(answered(await download(s, p.id, 'json'))).toEqual([403, 'forbidden', null])
    expect(await createRemovalHandler({ objects: w.deps.objects })({}, { orgId: A, db: w.t.db, log: log.logger, now: at, signal: new AbortController().signal })).toMatchObject({ files: 1 })
    expect(await objects()).toBe(stored)
    expect((await get(s, p.id)).files).toEqual([])
    expect((await get(s, without.id)).files).toHaveLength(1)
    // a file that went is gone, and one that nobody asked for was never there
    const open = await published(s, { rules: 'all', forms: ['json'] })
    await w.t.admin`delete from old_system_publication_files where publication_id = ${open.id}`
    expect(answered(await download(s, open.id, 'json'))).toEqual([410, 'gone', null])
    expect(answered(await download(s, open.id, 'pdf'))).toEqual([404, 'not_found', null])
  })

  test('the oldest of a system beyond a hundred', async () => {
    const s = await system()
    const first = await published(s, { forms: ['json'] })
    await w.t.admin`
      insert into old_system_publications (id, org_id, project_id, system_id, number, rules, forms, state, failure, created_at, finished_at, expires_at)
      select gen_random_uuid(), ${A}, ${s.projectId}, ${s.system}, 2 + n, 'all', array['json'], 'failed', 'failed', now(), now(), now() from generate_series(1, 99) n`
    // one that is still being made is none of the hundred
    const waits = Bun.randomUUIDv7()
    await w.t.admin`
      insert into old_system_publications (id, org_id, project_id, system_id, number, rules, forms, state, created_at, expires_at)
      values (${waits}, ${A}, ${s.projectId}, ${s.system}, 2, 'confirmed', array['json'], 'waiting', now(), now())`
    const stored = await objects()
    const last = await published(s, { forms: ['json'] })
    expect(last).toMatchObject({ number: 102, changes: { since: first.createdAt } })
    expect((await app.call(P.editor, 'GET', `${base(s)}/${first.id}`)).status).toBe(404)
    expect((await app.call(P.editor, 'GET', `${base(s)}/${waits}`)).status).toBe(200)
    // one file came and one went
    expect(await objects()).toBe(stored)
    expect((await view(s)).publications).toHaveLength(100)
  })
})

test('10,000 rules in 100 areas: all four forms in less than a minute, none above 20 MB, and the page meanwhile at once', async () => {
  const s = await scene({ feature: '# Nothing\n', product: '# Nothing\n' })
  const [connection] = (await w.t.admin`select id from spec_project_repositories where project_id = ${s.projectId}`) as Array<{ id: string }>
  const at = new Date(w.clock.now)
  const all = Array.from({ length: 100 }, (_, d) => ({
    id: Bun.randomUUIDv7(),
    rules: Array.from({ length: 100 }, (__, i) => ({
      id: Bun.randomUUIDv7(),
      source: Bun.randomUUIDv7(),
      ref: `REQ-MANY${d}-${i}`,
      text: `Contract ${d * 100 + i}, says the ${SECRET}: when its premium of ${(d + i) * 7} euros was not paid ${i % 90} days after it was due, a letter goes out and the cover ends.`,
      at: i + 1,
    })).map((r) => ({ ...r, key: wordingKey(r.text) })),
  }))
  await w.t.admin.begin(async (tx) => {
    await tx`set local session_replication_role = replica`
    for (const [d, f] of all.entries()) {
      const json = { v: f.rules }
      await tx`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes, revision, rules_revision) values (${f.id}, ${A}, ${s.projectId}, 'feature', ${`many-${d}`}, ${`Many ${d}`}, '', ${'0'.repeat(64)}, 0, 1, 1)`
      await tx`
        insert into feature_rules (id, org_id, project_id, document_id, ref, section, text, position, text_key)
        select x.id, ${A}, ${s.projectId}, ${f.id}, x.ref, 'requirements', x.text, x.at, x.key from jsonb_to_recordset((${json}::jsonb) -> 'v') as x(id uuid, ref text, text text, at int, key text)`
      await tx`
        insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, wording_key, source, created_at, activated_at)
        select x.source, ${A}, ${s.projectId}, ${f.id}, x.ref, x.text, 'code', x.key, 'agent', ${at}, ${at} from jsonb_to_recordset((${json}::jsonb) -> 'v') as x(source uuid, ref text, text text, key text)`
      await tx`
        insert into requirement_source_code (source_id, org_id, project_id, repository_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at)
        select x.source, ${A}, ${s.projectId}, ${connection!.id}, ${SHOP}, ${`src/many-${d}.cbl`}, x.at, x.at + 1, ${'a'.repeat(40)}, 'MOVE A TO B ' || x.at, 'checked', ${at} from jsonb_to_recordset((${json}::jsonb) -> 'v') as x(source uuid, at int)`
    }
  })
  // as the database does by itself a minute after so many rows were written
  await w.t.admin`analyze feature_rules, requirement_sources, requirement_source_code, spec_documents`
  const made = await called(P.editor, 'POST', `${org()}/spec-projects/${s.projectId}/old-system`, { name: 'A large one', repositoryIds: [connection!.id] }, OldSystemView, 201)
  const big: System = { ...s, system: made.system!.id, plan: '', file: '', connectionId: connection!.id }
  const took: Record<string, number> = {}
  const timed = async <T>(name: string, what: () => Promise<T>): Promise<T> => {
    const t0 = performance.now()
    const out = await what()
    took[name] = Math.round(performance.now() - t0)
    return out
  }
  expect(await timed('now', () => now(big))).toMatchObject({ rules: 10_000, areas: 100 })
  const { id } = await timed('asked', () => asked(big))
  expect(await timed('made', () => make())).toEqual([null])
  const p = await timed('list', async () => (await view(big)).publications[0]!)
  expect([p.id, p.state, p.failure]).toEqual([id, 'ready', null])
  const data = await dataOf(id)
  expect(data.rules).toHaveLength(10_000)
  expect(readExcel(await bytes(id, 'excel')).get('Rules')).toHaveLength(10_001)
  const pages = Object.entries(unzipSync(await bytes(id, 'pages')))
  expect(pages.reduce((n, [, b]) => n + (strFromU8(b).match(/says the quokka/g)?.length ?? 0), 0)).toBeGreaterThanOrEqual(10_000)
  // more than one PDF holds: volumes
  const volumes = unzipSync(await bytes(id, 'pdf'))
  expect(Object.keys(volumes)).toHaveLength(3)
  let inPdf = 0
  for (const volume of Object.values(volumes)) inPdf += (await pdfFile(volume)).text.replace(/\s+/g, ' ').match(/says the quokka/g)?.length ?? 0
  expect(inPdf).toBe(10_000)
  console.log(`[OLD-7] 10,000 rules: ${Object.entries(took).map(([k, v]) => `${k} ${v} ms`).join(', ')}; ${p.files.map((f) => `${f.form} ${Math.round(f.bytes / 1024)} KB`).join(', ')}`)
  expect(took.made).toBeLessThan(60_000)
  for (const f of p.files) expect(f.bytes).toBeLessThan(20 * 1024 * 1024)
  for (const name of ['now', 'asked']) expect(took[name]).toBeLessThan(5_000)
  expect(took.list).toBeLessThan(1_000)
})

test('more than 30,000 rules: a sentence says so at once, and some of the areas can be published', async () => {
  const s = await scene({ feature: '# Nothing\n', product: '# Nothing\n' })
  const [connection] = (await w.t.admin`select id from spec_project_repositories where project_id = ${s.projectId}`) as Array<{ id: string }>
  const at = new Date(w.clock.now)
  const areas = OLD_SYSTEM_FILE_LIMITS.rules / 100 + 1
  await w.t.admin.begin(async (tx) => {
    await tx`set local session_replication_role = replica`
    await tx`
      insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes, revision, rules_revision)
      select gen_random_uuid(), ${A}, ${s.projectId}, 'feature', 'huge-' || d, 'Huge ' || d, '', ${'0'.repeat(64)}, 0, 1, 1 from generate_series(1, ${areas}::int) as d`
    await tx`
      insert into feature_rules (id, org_id, project_id, document_id, ref, section, text, position, text_key)
      select gen_random_uuid(), org_id, project_id, id, 'REQ-' || upper(name) || '-' || n, 'requirements', title || ', rule ' || n, n, encode(sha256(convert_to(title || ', rule ' || n, 'UTF8')), 'hex')
        from spec_documents, generate_series(1, 100) as n where project_id = ${s.projectId} and name like 'huge-%'`
    await tx`
      insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, wording_key, source, created_at, activated_at)
      select gen_random_uuid(), org_id, project_id, document_id, ref, text, 'code', text_key, 'agent', ${at}, ${at} from feature_rules where project_id = ${s.projectId} and ref like 'REQ-HUGE-%'`
    await tx`
      insert into requirement_source_code (source_id, org_id, project_id, repository_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at)
      select id, org_id, project_id, ${connection!.id}, ${SHOP}, 'src/' || document_id || '.cbl', 1, 2, ${'a'.repeat(40)}, 'MOVE A TO B', 'checked', ${at} from requirement_sources where project_id = ${s.projectId} and anchor like 'REQ-HUGE-%'`
  })
  await w.t.admin`analyze feature_rules, requirement_sources, requirement_source_code, spec_documents`
  const made = await called(P.editor, 'POST', `${org()}/spec-projects/${s.projectId}/old-system`, { name: 'A huge one', repositoryIds: [connection!.id] }, OldSystemView, 201)
  const huge: System = { ...s, system: made.system!.id, plan: '', file: '', connectionId: connection!.id }
  const tooMany = [422, 'limit_reached', { limit: 'old_system_file_rules', max: OLD_SYSTEM_FILE_LIMITS.rules }]
  for (const rules of ['all', 'confirmed'] as const) {
    const t0 = performance.now()
    const refused = [await app.call(P.editor, 'POST', `${base(huge)}/now`, { rules }), await ask(huge, { rules, forms: ['json'] })]
    expect(refused.map((r) => [r.status, r.body.error?.code, r.body.error?.details])).toEqual([tooMany, tooMany])
    expect(performance.now() - t0).toBeLessThan(5_000)
  }
  const there = await view(huge)
  const full = there.areas.filter((a) => a.rules === 100)
  expect([there.publications, full.length]).toEqual([[], areas])
  const some = full.slice(0, 2).map((a) => a.id)
  expect(await now(huge, { areas: some })).toMatchObject({ rules: 200, all: areas * 100, areas: 2 })
  const p = await published(huge, { areas: some, forms: ['json'] })
  expect(p.holds).toMatchObject({ rules: 200, all: areas * 100 })
  expect((await dataOf(p.id)).counts).toMatchObject({ rules: 200, all: areas * 100 })
})
