/**
 * EAS-6 on PostgreSQL and SPC-02's co-editing service: a sample of rules goes out as a table, and the verdicts of experts without an account
 * come back with it.
 *
 * - out and back: every verdict at its rule, once; the figure is the one that the same answers on the page give; the same file twice; two
 *   experts; what a verdict does at its rule, in the name of the expert;
 * - before it is taken over: nothing changes, what is unclear is asked, what changed meanwhile is refused;
 * - taking it back: everything as it was, also after a second file, and not what somebody decided since;
 * - rules that changed, samples that ended, the wrong file; a server that stops in the middle; a thousand rows; who may what.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { FeatureRuleList, OldSystemView, OpenPointList, RuleSample, RuleSampleNext, RuleSampleRules, RuleSampleView, VerdictFile, VerdictFileHeads, VerdictFileView, type GradeRuleBody, type RuleGrade, type VerdictFileRow } from '@nexgile/platform-client'
import { oneAfterTheOther, whileHeld } from '../../../../test/helpers/at-once.ts'
import { authHeaders } from '../../../../test/helpers/sign-in.ts'
import { switchOff } from '../../../../test/helpers/switched-off.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import type { Principal } from '../../../http/context.ts'
import { RetryJobAt } from '../../../jobs/registry.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { wordingKey } from '../../rule-certainty.ts'
import { ruleChecksEnv, startRuleChecks } from '../../rule-checks/service.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { decideSuggestion, startSuggestions, suggestionsEnv } from '../../suggestions.ts'
import { ruleSamplesEnv } from '../routes.ts'
import { FINISH_JOB, finishFile } from '../verdict-files/effects.ts'
import { takeFile, takeFileBack } from '../verdict-files/files.ts'
import { cellOf, fillIn, open, saveCsv, saveExcel, type Opened, type Said } from '../verdict-files/__tests__/fill.ts'

setDefaultTimeout(60_000)

type Who = 'owner' | 'editor' | 'second' | 'anna' | 'viewer' | 'stranger' | 'outsider'
let w: OrgsWorld
let c: TwoOrgContext
let collab: CollabService
let sctx: SpecsContext
let stops: Array<() => void> = []
let A = ''
const P = {} as Record<Who, Person>
const repositories: string[] = []
let n = 0
/** A word that every rule of the tests has: it is in no log line, audit entry or notification. */
const SECRET = 'wombat'
const EXCEL = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const org = () => `/api/v1/orgs/${A}`

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'vfa')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['editor', 'second', 'anna', 'viewer', 'stranger'] as const) {
    P[who] = await w.signIn(`vfa-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
    await w.t.admin`update users set display_name = ${who} where id = ${P[who].userId}`
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  const installation = Bun.randomUUIDv7()
  await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions) values (${installation}, ${A}, 'github', ${`vfa-${Date.now()}`}, 'octo-org', 'organization', 'all', '{}'::jsonb)`
  const id = Bun.randomUUIDv7()
  repositories.push(id)
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${A}, ${installation}, 'github', 'vfa-billing', 'octo-org/billing', 'main', true, 'https://git.test/billing', 'https://git.test/billing.git', now())`
  collab = await startCollab({
    db: w.t.db,
    config: { ...w.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 20, materializeMaxMs: 100, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: w.deps.logger,
    authenticator: w.deps.authenticator,
    audit: w.deps.auditSink,
    now: () => w.clock.now,
    webSockets: new WebSocketRouteRegistry(),
    flags: w.deps.flags,
  })
  stops = [startSuggestions(suggestionsEnv(w.deps)), startRuleChecks({ ...ruleChecksEnv(w.deps), now: () => w.clock.now })]
}, 120_000)

afterAll(async () => {
  for (const stop of stops) stop()
  await collab?.close()
  const lines = w?.lines.filter((l) => !l.includes('"route_bound"')).join('\n') ?? ''
  const audits = JSON.stringify(await w.t.admin`select details from audit_events where action like 'specs.%' union all select data from spec_activity`)
  await w?.close()
  expect(audits).toContain('file_taken')
  // no rule, no expert and no name of a file
  for (const place of [lines, audits]) for (const word of [SECRET, 'Kim', '.xlsx']) expect(place).not.toContain(word)
}, 60_000)

beforeEach(() => {
  w.clock.now += 3_601_000
})

// ── helpers ─────────────────────────────────────────────────────────────────

const actor = (p: Person) => ({ userId: p.userId, source: 'person' as const })
const rule = (i: number) => `The ${SECRET} number ${i} is told by letter within ${i + 1} days.`
const refOf = (prefix: string, i: number) => `REQ-${prefix}-${String(i).padStart(4, '0')}`

interface Feature {
  id: string
  prefix: string
  texts: string[]
}
interface System {
  id: string
  connection: string
  system: string
  features: Feature[]
}
const markdown = (f: Pick<Feature, 'prefix' | 'texts'>) => `# ${f.prefix}\n\n## Overview\n\nWhat the ${SECRET} does.\n\n## Requirements\n\n${f.texts.flatMap((t, i) => (t === '' ? [] : [`- ${refOf(f.prefix, i + 1)}: ${t}`])).join('\n')}\n`
const write = (documentId: string, text: string) => applyServerChange(A, documentId, { kind: 'api', actorUserId: P.editor.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, text, kind, 'api'))

/** A system whose features have so many rules each, all with code. */
async function aSystem(...sizes: number[]): Promise<System> {
  const key = `VF${++n}`
  const id = await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor(P.owner), { name: 'An old system', key, description: 'EAS-6', visibility: 'private' })
      for (const [who, role] of Object.entries({ editor: 'editor', second: 'editor', anna: 'commenter', viewer: 'viewer' } as const)) await putMember(tx, sctx, actor(P.owner), project.id, P[who as Who].userId, role)
      return project.id
    },
    { userId: P.owner.userId },
  )
  const connection = Bun.randomUUIDv7()
  await w.t.admin`insert into spec_project_repositories (id, org_id, project_id, git_repository_id) values (${connection}, ${A}, ${id}, ${repositories[0]!})`
  const features: Feature[] = []
  for (const [k, size] of sizes.entries()) {
    const res = await w.call(++n % 2 ? P.editor : P.owner, 'POST', `${org()}/spec-projects/${id}/documents`, { kind: 'feature', name: `feature-${n}`, title: `Part ${k + 1} of the ${SECRET}` })
    expect([res.status, res.body.error]).toEqual([201, undefined])
    const f: Feature = { id: res.body.id as string, prefix: `P${k}`, texts: Array.from({ length: size }, (_, i) => rule(k * 1000 + i)) }
    features.push(f)
    await write(f.id, markdown(f))
    const at = new Date(w.clock.now)
    const json = { v: f.texts.map((text, i) => ({ id: Bun.randomUUIDv7(), ref: refOf(f.prefix, i + 1), text, key: wordingKey(text), line: 10 + i * 3 })) }
    await w.t.admin`
      insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, wording_key, source, created_at, activated_at)
      select x.id, ${A}, ${id}, ${f.id}, x.ref, x.text, 'code', x.key, 'agent', ${at}, ${at} from jsonb_to_recordset((${json}::jsonb) -> 'v') as x(id uuid, ref text, text text, key text)`
    await w.t.admin`
      insert into requirement_source_code (source_id, org_id, project_id, repository_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at)
      select x.id, ${A}, ${id}, ${connection}, 'octo-org/billing', 'src/rules.cbl', x.line, x.line + 1, ${'a'.repeat(40)}, 'COMPUTE X = Y ' || x.line, 'checked', ${at} from jsonb_to_recordset((${json}::jsonb) -> 'v') as x(id uuid, line int)`
  }
  const res = await w.call(P.editor, 'POST', `${org()}/spec-projects/${id}/old-system`, { name: 'Garden "Lane" <b>', repositoryIds: [connection] })
  expect([res.status, res.body.error]).toEqual([201, undefined])
  return { id, connection, system: OldSystemView.parse(res.body).system!.id, features }
}

const base = (s: Pick<System, 'id'>) => `${org()}/spec-projects/${s.id}/rule-samples`
const answered = (res: { status: number; body: { error?: { code?: string; details?: { reason?: string } } } }) => [res.status, res.body?.error?.code ?? null, res.body?.error?.details?.reason ?? null]
async function drawn(s: System, people: Person[] = [], more: object = {}): Promise<RuleSample> {
  const res = await w.call(P.editor, 'POST', base(s), { systemId: s.system, goal: { share: 0.97, within: 0.03 }, personIds: people.map((p) => p.userId), ...more })
  expect([res.status, res.body.error]).toEqual([201, undefined])
  return RuleSample.parse(res.body)
}
const sampleNow = async (s: System, id: string, who = P.editor) => RuleSampleView.parse((await w.call(who, 'GET', `${base(s)}?system=${s.system}&sample=${id}`)).body).sample!

const raw = (who: Person, method: string, path: string, body?: Uint8Array<ArrayBuffer>, type = EXCEL) => w.fetch(`${BASE}${path}`, { method, headers: { ...authHeaders(who, new URL(BASE).origin), ...(body ? { 'content-type': type } : {}) }, ...(body ? { body } : {}) })
async function sent(s: System, id: string, query = '', who = P.editor): Promise<Opened> {
  const res = await raw(who, 'GET', `${base(s)}/${id}/workbook${query}`)
  expect(res.status).toBe(200)
  expect(res.headers.get('content-type')).toBe(EXCEL)
  return open(new Uint8Array(await res.arrayBuffer()))
}
interface Told {
  status: number
  body: any
}
async function bring(s: System, id: string, bytes: Uint8Array<ArrayBuffer>, o: { name?: string; expert?: string; who?: Person; type?: string } = {}): Promise<Told> {
  const query = new URLSearchParams({ name: o.name ?? 'verdicts.xlsx', ...(o.expert === undefined ? {} : { expert: o.expert }) })
  const res = await raw(o.who ?? P.editor, 'POST', `${base(s)}/${id}/files?${query}`, bytes, o.type)
  return { status: res.status, body: await res.json() }
}
async function brought(s: System, id: string, bytes: Uint8Array<ArrayBuffer>, o: Parameters<typeof bring>[3] = {}): Promise<VerdictFileView> {
  const res = await bring(s, id, bytes, { expert: 'Kim', ...o })
  expect([res.status, res.body.error]).toEqual([200, undefined])
  return VerdictFileView.parse(res.body)
}
const look = async (s: System, id: string, fileId: string, query = '') => {
  const res = await w.call(P.editor, 'GET', `${base(s)}/${id}/files/${fileId}${query}`)
  expect([res.status, res.body.error]).toEqual([200, undefined])
  return VerdictFileView.parse(res.body)
}
async function allRows(s: System, id: string, fileId: string, show = 'all'): Promise<VerdictFileRow[]> {
  const rows: VerdictFileRow[] = []
  for (let cursor = ''; ; ) {
    const page = await look(s, id, fileId, `?show=${show}${cursor}`)
    rows.push(...page.rows)
    if (page.nextCursor === null) return rows
    cursor = `&cursor=${page.nextCursor}`
  }
}
const decide = (s: System, id: string, fileId: string, body: object, who = P.editor) => w.call(who, 'PATCH', `${base(s)}/${id}/files/${fileId}`, body)
const take = (s: System, id: string, file: Pick<VerdictFile, 'id' | 'seen'>, who = P.editor) => w.call(who, 'POST', `${base(s)}/${id}/files/${file.id}/take`, { seen: file.seen })
async function taken(s: System, id: string, fileId: string, who = P.editor): Promise<VerdictFile> {
  const res = await take(s, id, (await look(s, id, fileId)).file, who)
  expect([res.status, res.body.error]).toEqual([200, undefined])
  const file = VerdictFile.parse(res.body)
  expect([file.state, file.waiting, file.isBusy]).toEqual(['taken', 0, false])
  return file
}
async function takenBack(s: System, id: string, fileId: string, who = P.editor): Promise<VerdictFile> {
  const res = await w.call(who, 'POST', `${base(s)}/${id}/files/${fileId}/back`)
  expect([res.status, res.body.error]).toEqual([200, undefined])
  const file = VerdictFile.parse(res.body)
  expect([file.state, file.waiting, file.isBusy, file.verdicts]).toEqual(['taken_back', 0, false, 0])
  return file
}
/** Goes out, is filled in, comes back and is taken over. */
async function there(s: System, id: string, say: Parameters<typeof fillIn>[1], o: Parameters<typeof bring>[3] = {}): Promise<VerdictFile> {
  const { file } = await brought(s, id, saveExcel(fillIn(await sent(s, id), say)), o)
  return taken(s, id, file.id)
}

const rulesOf = async (f: Feature) => FeatureRuleList.parse((await w.call(P.editor, 'GET', `${org()}/documents/${f.id}/rules`)).body).items
const confirmed = async (s: System) => (await Promise.all(s.features.map(rulesOf))).flat().flatMap((r) => (r.certainty?.confirmation && r.certainty.state === 'confirmed' ? [[r.text, r.certainty.confirmation.expert ?? null, r.certainty.confirmation.byName] as const] : []))
const pointsOf = async (s: System) => OpenPointList.parse((await w.call(P.editor, 'GET', `${org()}/spec-projects/${s.id}/open-points?state=all`)).body).items
const suggestionsOf = async (s: System) =>
  (await w.t.admin`select g.id, g.status, g.author_user_id as by, g.note, g.after_text as after from spec_suggestions g join spec_documents d on d.id = g.document_id where d.project_id = ${s.id} order by g.created_at, g.id`) as Array<{ id: string; status: string; by: string; note: string | null; after: string }>
const checksOf = async (s: System) => (await w.t.admin`select state, expert_name as expert, right_text as "right" from rule_checks where project_id = ${s.id} order by expert_name, state, wording`) as Array<{ state: string; expert: string | null; right: string | null }>
const markdownOf = async (documentId: string) => ((await w.t.admin`select markdown from spec_documents where id = ${documentId}`) as Array<{ markdown: string }>)[0]!.markdown
const gradesNow = async (sampleId: string) =>
  (await w.t.admin`select r.place, g.answer, g.right_text as "right", coalesce(g.expert_name, u.display_name) as by, g.nth, g.late from rule_sample_grades g join rule_sample_rules r on r.id = g.sample_rule_id left join users u on u.id = g.user_id where g.sample_id = ${sampleId} and g.replaced_at is null order by r.place, g.nth, 4`) as Array<{ place: number; answer: RuleGrade; right: string | null; by: string; nth: number; late: boolean }>
const RIGHT = () => ({ verdict: 'Right' }) satisfies Said

/** What an expert says of 60 rules: mostly right, and some of everything. */
const mixed = (number: number): { said: Said; body: GradeRuleBody } => {
  const right = `The ${SECRET} is told by phone, on day ${number}.`
  if (number % 20 === 3) return { said: { verdict: 'Partly right', right }, body: { answer: 'nearly', right } }
  if (number % 20 === 7) return { said: { verdict: 'Wrong' }, body: { answer: 'wrong' } }
  if (number % 20 === 11) return { said: { verdict: 'The handbook is right', right }, body: { answer: 'handbook', right } }
  if (number % 20 === 15) return { said: { verdict: 'I do not know' }, body: { answer: 'unknown' } }
  return { said: { verdict: 'Right' }, body: { answer: 'right' } }
}

// ── out and back ────────────────────────────────────────────────────────────

describe('out and back', () => {
  test('sixty verdicts go out and come back, each at its rule, and the figure is the one that the page gives for the same answers', async () => {
    const [onPaper, onPage] = [await aSystem(30, 30), await aSystem(30, 30)]
    const paper = await drawn(onPaper)
    const page = await drawn(onPage, [P.anna])
    const out = await sent(onPaper, paper.id)
    expect(out.head).toEqual(['No.', 'Part', 'Rule', 'In our words', 'Verdict', 'What is right instead', 'How sure', 'Remark', 'Filled in by', 'Key (please leave)'])
    expect(out.rows).toHaveLength(60)
    const view = await brought(onPaper, paper.id, saveExcel(fillIn(out, ({ number }) => mixed(number).said)))
    expect(view.file).toMatchObject({ state: 'read', expert: 'Kim', needsExpert: false, name: 'verdicts.xlsx', number: 1, verdicts: 0, doubled: 0, system: { id: onPaper.system, name: expect.any(String) } })
    expect(view.file.counts).toEqual({ all: 60, take: 60, differ: 0, changed: 0, problem: 0, changes: 0, empty: 0, same: 0, left_out: 0 })
    // nothing counts yet
    expect([(await sampleNow(onPaper, paper.id)).graded, await checksOf(onPaper)]).toEqual([0, []])

    const file = await taken(onPaper, paper.id, view.file.id)
    expect([file.verdicts, file.experts, file.takenBy?.name]).toEqual([60, ['Kim'], 'editor'])
    const answers = await gradesNow(paper.id)
    expect(answers.map((a) => [a.place, a.answer, a.right, a.by])).toEqual(Array.from({ length: 60 }, (_, i) => [i + 1, mixed(i + 1).body.answer, 'right' in mixed(i + 1).body ? `The ${SECRET} is told by phone, on day ${i + 1}.` : null, 'Kim']))

    let last = RuleSampleNext.parse((await w.call(P.anna, 'POST', `${base(onPage)}/${page.id}/next`)).body)
    for (let i = 1; last.next; i++) {
      if (i % 50 === 0) w.clock.now += 61_000
      const res = await w.call(P.anna, 'POST', `${base(onPage)}/${page.id}/rules/${last.next.id}/grade`, mixed(last.next.place).body)
      expect([res.status, res.body.error]).toEqual([200, undefined])
      last = RuleSampleNext.parse({ sample: res.body.sample, next: res.body.next, waits: res.body.waits })
    }
    const [a, b] = [await sampleNow(onPaper, paper.id), await sampleNow(onPage, page.id)]
    const says = ({ state, size, graded, figure, answers: all, more, unknown, stand, layers }: RuleSample) => ({ state, size, graded, figure, all, more, unknown, stand, layers: layers.map((l) => [l.rules, l.size, l.graded, l.figure]) })
    expect(says(a)).toEqual(says(b))
    expect([a.graded, a.unknown]).toEqual([57, 3])
    expect(a.experts).toEqual([{ name: 'Kim', graded: 60 }])
    // what they do in the documents is the same, too
    const states = async (s: System) => Map.groupBy(await checksOf(s), (x) => x.state).entries().map(([k, v]) => [k, v.length]).toArray().toSorted()
    expect(await states(onPaper)).toEqual((await states(onPage)).filter(([k]) => k !== 'waiting'))
    expect(await confirmed(onPaper)).toHaveLength((await confirmed(onPage)).length)
    expect((await confirmed(onPaper))[0]!.slice(1)).toEqual(['Kim', 'editor'])
    expect(await pointsOf(onPaper)).toHaveLength((await pointsOf(onPage)).length)
  }, 180_000)
})

describe('the same again, and two experts', () => {
  test('the same file twice changes nothing the second time, and another one is one file only while nobody took it over', async () => {
    const s = await aSystem(6)
    const { id } = await drawn(s)
    const bytes = saveExcel(fillIn(await sent(s, id), RIGHT))
    const [first, again] = [await brought(s, id, bytes), await brought(s, id, bytes)]
    expect(again.file.id).toBe(first.file.id)
    await taken(s, id, first.file.id)
    const before = [await gradesNow(id), await checksOf(s), await confirmed(s)]
    const second = await brought(s, id, bytes)
    expect(second.file.number).toBe(2)
    expect(second.file.counts).toMatchObject({ all: 6, take: 0, same: 6, changes: 0 })
    expect(answered(await take(s, id, second.file))).toEqual([409, 'conflict', 'file_nothing'])
    expect([await gradesNow(id), await checksOf(s), await confirmed(s)]).toEqual(before)
    // twice at the same moment: one of them takes it over
    const third = await brought(s, id, saveExcel(fillIn(await sent(s, id), ({ number }) => ({ verdict: number === 1 ? 'Wrong' : 'Right' }))))
    expect(third.file.counts).toMatchObject({ take: 1, changes: 1, same: 5 })
    const both = await Promise.all([take(s, id, third.file), take(s, id, third.file)])
    expect(both.map((r) => r.status).toSorted()).toEqual([200, 409])
    expect(answered(both.find((r) => r.status === 409)!)).toEqual([409, 'conflict', 'file_state'])
    expect((await gradesNow(id)).map((g) => g.answer)).toEqual(['wrong', 'right', 'right', 'right', 'right', 'right'])
    expect(await checksOf(s)).toHaveLength(6)
  })

  test('two experts get the same sample: what they say otherwise is shown before it is taken over, and is an open point after', async () => {
    const s = await aSystem(5)
    const { id } = await drawn(s)
    const out = await sent(s, id)
    await there(s, id, RIGHT, { expert: 'Kim Berg', name: 'berg.xlsx' })
    // nothing in the next file says what the first one answered
    const next = await sent(s, id)
    expect(next).toEqual(out)
    const other = `The ${SECRET} is told by phone.`
    const { file, rows } = await brought(s, id, saveExcel(fillIn(next, ({ number }) => (number === 2 ? { verdict: 'Partly right', right: other } : number === 4 ? { verdict: 'Wrong' } : number === 5 ? { verdict: 'I do not know' } : RIGHT()))), { expert: 'Lou Tan', name: 'tan.xlsx' })
    expect(file.counts).toMatchObject({ take: 5, differ: 2 })
    expect(rows.map((r) => [r.rule!.place, r.does, r.others.map((o) => [o.name, o.answer])])).toEqual([
      [1, 'confirm', []],
      [2, 'question', [['Kim Berg', 'right']]],
      [3, 'confirm', []],
      [4, 'question', [['Kim Berg', 'right']]],
      [5, 'stays_open', []],
    ])
    expect((await allRows(s, id, file.id, 'differ')).map((r) => r.rule!.place)).toEqual([2, 4])
    await taken(s, id, file.id)
    const points = await pointsOf(s)
    expect(points.map((p) => [p.kind, p.state])).toEqual([['contradiction', 'open'], ['contradiction', 'open']])
    // the first answer counts, as on the page, and the two rules are not confirmed any more
    expect((await gradesNow(id)).filter((g) => g.place === 2).map((g) => [g.by, g.answer, g.nth])).toEqual([['Kim Berg', 'right', 1], ['Lou Tan', 'nearly', 2]])
    expect((await confirmed(s)).map(([, expert]) => expert)).toEqual(['Kim Berg', 'Kim Berg', 'Kim Berg'])
    const sample = await sampleNow(s, id)
    expect([sample.graded, sample.answers.right, sample.experts]).toEqual([5, 5, [{ name: 'Kim Berg', graded: 5 }, { name: 'Lou Tan', graded: 5 }]])
    const [suggestion] = await suggestionsOf(s)
    expect([suggestion!.status, suggestion!.by, suggestion!.note]).toEqual(['pending', P.editor.userId, 'Lou Tan says so in tan.xlsx, row 3.'])
    // in the sheet of who asked: both, and whose table it was
    const graded = RuleSampleRules.parse((await w.call(P.editor, 'GET', `${base(s)}/${id}/rules?show=differ`)).body)
    expect(graded.items.map((r) => r.answers.map((a) => [a.expert?.name, a.expert?.file, a.by]))).toEqual([[['Lou Tan', 'tan.xlsx', null], ['Kim Berg', 'berg.xlsx', null]], [['Lou Tan', 'tan.xlsx', null], ['Kim Berg', 'berg.xlsx', null]]])
  })

  test('one file that two people filled in: each row has its own expert, and the rest are of who filled the file in', async () => {
    const s = await aSystem(4)
    const { id } = await drawn(s)
    const res = await bring(s, id, saveExcel(fillIn(await sent(s, id), ({ number }) => ({ verdict: 'yes', ...(number < 3 ? { name: 'Sasha' } : {}) }))))
    const { file } = VerdictFileView.parse(res.body)
    expect([file.expert, file.needsExpert, file.experts]).toEqual([null, true, ['Sasha']])
    expect(answered(await take(s, id, file))).toEqual([409, 'conflict', 'file_expert'])
    const named = VerdictFile.parse((await decide(s, id, file.id, { expert: '  Robin   Roe ' })).body)
    expect([named.expert, named.needsExpert, named.experts]).toEqual(['Robin Roe', false, ['Sasha', 'Robin Roe']])
    // what was seen was another thing: whose verdicts they are
    expect(answered(await take(s, id, file))).toEqual([409, 'conflict', 'file_changed'])
    await taken(s, id, file.id)
    expect((await gradesNow(id)).map((g) => g.by)).toEqual(['Sasha', 'Sasha', 'Robin Roe', 'Robin Roe'])
    expect((await sampleNow(s, id)).experts).toEqual([{ name: 'Robin Roe', graded: 2 }, { name: 'Sasha', graded: 2 }])
  })

  test('the name on the first sheet is who filled it in; the same person is known again by other capitals', async () => {
    const s = await aSystem(3)
    const { id } = await drawn(s)
    const first = VerdictFileView.parse((await bring(s, id, saveExcel(fillIn(await sent(s, id), RIGHT, 'Kim Berg')))).body)
    expect(first.file.expert).toBe('Kim Berg')
    await taken(s, id, first.file.id)
    const again = await brought(s, id, saveExcel(fillIn(await sent(s, id), ({ number }) => ({ verdict: number === 1 ? 'wrong' : 'right' }))), { expert: 'KIM  berg' })
    expect(again.file.counts).toMatchObject({ take: 1, changes: 1, same: 2 })
    expect(again.rows[0]!.before).toEqual({ answer: 'right', right: null })
    await taken(s, id, again.file.id)
    expect((await gradesNow(id)).map((g) => [g.answer, g.nth])).toEqual([['wrong', 1], ['right', 1], ['right', 1]])
    expect((await checksOf(s)).map((x) => x.state).toSorted()).toEqual(['confirmed', 'confirmed', 'rejected'])
  })
})

describe('before it is taken over', () => {
  test('what is unclear is asked with sheet and row, and is taken over once somebody says what it means', async () => {
    const s = await aSystem(8)
    const { id } = await drawn(s)
    const out = await sent(s, id)
    const filled = fillIn(out, ({ number }) => ({ verdict: ['ok', 'hmm', '', 'RICHTIG', 'Right', 'Right', '', 'Right'][number - 1]!, ...(number === 3 ? { remark: 'Ask Pat' } : {}), ...(number === 6 ? { right: 'Something else' } : {}) }))
    // the words of rule 5 are others in the file, rule 8 is there twice with two verdicts, and somebody wrote a rule of their own
    const words = filled.head.indexOf('In our words')
    filled.rows[4]![words] = `${filled.rows[4]![words]} But not on Sundays.`
    const twice = [...filled.rows[7]!]
    twice[filled.head.indexOf('Verdict')] = 'Wrong'
    const own = filled.head.map((h) => (h === 'In our words' ? 'We also water the plants.' : h === 'Verdict' ? 'Right' : ''))
    const { file, rows } = await brought(s, id, saveExcel({ ...filled, rows: [...filled.rows, twice, own] }))
    expect(file.counts).toEqual({ all: 10, take: 2, differ: 0, changed: 0, problem: 7, changes: 0, empty: 1, same: 0, left_out: 0 })
    expect(rows.map((r) => [r.row, r.state, r.problem, r.said])).toEqual([
      [2, 'new', null, 'ok'],
      [3, 'problem', 'unknown_word', 'hmm'],
      [4, 'problem', 'no_verdict', ''],
      [5, 'new', null, 'RICHTIG'],
      [6, 'problem', 'words_changed', 'Right'],
      [7, 'problem', 'contradicts', 'Right'],
      [8, 'empty', null, ''],
      [9, 'problem', 'two_verdicts', 'Right'],
      [10, 'problem', 'two_verdicts', 'Wrong'],
      [11, 'problem', 'no_rule', 'Right'],
    ])
    expect(rows.every((r) => r.sheet === 'Verdicts')).toBe(true)
    const rowAt = (row: number) => rows.find((r) => r.row === row)!.id
    // a row that is clear, one of no rule, and one of another file are not decided
    for (const [row, status] of [[rowAt(2), 400], [rowAt(11), 400], [Bun.randomUUIDv7(), 400]] as const) expect((await decide(s, id, file.id, { rows: [{ id: row, answer: 'right' }] })).status).toBe(status)
    const said = await decide(s, id, file.id, { rows: [{ id: rowAt(3), answer: 'nearly' }, { id: rowAt(4), leftOut: true }, { id: rowAt(6), answer: 'right' }, { id: rowAt(7), answer: 'nearly' }, { id: rowAt(10), answer: 'wrong' }] })
    expect([said.status, said.body.error]).toEqual([200, undefined])
    expect(VerdictFile.parse(said.body).counts).toMatchObject({ take: 6, problem: 1, left_out: 2, empty: 1 })
    // and one is asked again
    expect(VerdictFile.parse((await decide(s, id, file.id, { rows: [{ id: rowAt(3), answer: null }] })).body).counts).toMatchObject({ take: 5, problem: 2 })
    await taken(s, id, file.id)
    expect((await gradesNow(id)).map((g) => [g.place, g.answer, g.right])).toEqual([[1, 'right', null], [4, 'right', null], [5, 'right', null], [6, 'nearly', 'Something else'], [8, 'wrong', null]])
  })

  test('what changed since somebody looked is refused, and shown when they look again', async () => {
    const s = await aSystem(3)
    const { id } = await drawn(s)
    const out = await sent(s, id)
    const { file } = await brought(s, id, saveExcel(fillIn(out, RIGHT)))
    const { file: other } = await brought(s, id, saveExcel(fillIn(out, () => ({ verdict: 'Wrong' }))), { expert: 'Lou', who: P.second })
    await taken(s, id, other.id, P.second)
    expect(answered(await take(s, id, file))).toEqual([409, 'conflict', 'file_changed'])
    expect(await gradesNow(id)).toHaveLength(3)
    const now = await look(s, id, file.id)
    expect(now.file.counts).toMatchObject({ take: 3, differ: 3 })
    // a file that is taken over is neither decided nor deleted
    expect(answered(await decide(s, id, other.id, { expert: 'Pat' }))).toEqual([409, 'conflict', 'file_state'])
    expect(answered(await w.call(P.editor, 'DELETE', `${base(s)}/${id}/files/${other.id}`))).toEqual([409, 'conflict', 'file_state'])
    expect((await w.call(P.editor, 'DELETE', `${base(s)}/${id}/files/${file.id}`)).status).toBe(204)
    expect((await w.call(P.editor, 'GET', `${base(s)}/${id}/files/${file.id}`)).status).toBe(404)
    expect(VerdictFileHeads.parse((await w.call(P.editor, 'GET', `${base(s)}/${id}/files`)).body).items.map((f) => [f.number, f.state, f.experts, f.verdicts])).toEqual([[2, 'taken', ['Lou'], 3]])
  })

  test('files that are no table of verdicts say what they are, and keep nothing', async () => {
    const s = await aSystem(2)
    const { id } = await drawn(s)
    const csv = (text: string) => new TextEncoder().encode(text)
    const bad = async (bytes: Uint8Array<ArrayBuffer>, name = 'x.xlsx') => answered(await bring(s, id, bytes, { name }))
    expect(await bad(csv(''))).toEqual([400, 'validation_failed', 'empty'])
    expect(await bad(csv('Name;Town\nKim;Bern\n'), 'x.csv')).toEqual([400, 'validation_failed', 'not_verdicts'])
    expect(await bad(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9]), 'photo.jpg')).toEqual([400, 'validation_failed', 'picture'])
    const whole = saveExcel(fillIn(await sent(s, id), RIGHT))
    expect(await bad(whole.slice(0, Math.floor(whole.length / 2)))).toEqual([400, 'validation_failed', 'unreadable'])
    expect(answered(await bring(s, id, new Uint8Array(11 * 1024 * 1024)))).toEqual([413, 'payload_too_large', null])
    expect((await w.call(P.editor, 'GET', `${base(s)}/${id}/files`)).body.items).toEqual([])
    // the body has another type, no name, a name that is none
    expect((await bring(s, id, whole, { type: 'image/png' })).status).toBe(415)
    expect((await bring(s, id, whole, { name: ' ' })).status).toBe(400)
    expect((await bring(s, id, whole, { expert: 'x'.repeat(101) })).status).toBe(400)
    expect((await w.call(P.editor, 'GET', `${base(s)}/${id}/files`)).body.items).toEqual([])
  })

  test('a CSV comes back as well, and cells that look like a formula are words', async () => {
    const s = await aSystem(4)
    const { id } = await drawn(s)
    const evil = '=HYPERLINK("http://evil.test","x")'
    const { file } = await brought(s, id, saveCsv(fillIn(await sent(s, id), ({ number }) => (number === 1 ? { verdict: 'partly right', right: evil, remark: '@SUM(1)' } : { verdict: '+right' }))), { name: 'verdicts.csv', type: 'text/csv', expert: '-Kim & <b>' })
    await taken(s, id, file.id)
    const [first] = await gradesNow(id)
    expect([first!.right, first!.by]).toEqual([evil, '-Kim & <b>'])
    // nor is it one in the next file that goes out, where the words of the document may have it by then
    const next = await raw(P.editor, 'GET', `${base(s)}/${id}/workbook`)
    expect(Buffer.from(await next.arrayBuffer()).includes('<f>')).toBe(false)
  })
})

describe('taking it back', () => {
  /** Everything of a system that a file changes. */
  const all = async (s: System, id: string) => {
    const { experts: _, ...sample } = await sampleNow(s, id)
    return { sample, grades: await gradesNow(id), checks: await checksOf(s), confirmed: await confirmed(s), markdown: await Promise.all(s.features.map((f) => markdownOf(f.id))) }
  }

  test('one press takes all of it back: the figure, the confirmations, the suggestions, the open points, and an end that the file brought', async () => {
    const s = await aSystem(25, 25)
    const { id } = await drawn(s, [P.anna])
    const before = await all(s, id)
    const file = await there(s, id, ({ number }) => mixed(number).said)
    expect((await sampleNow(s, id)).graded).toBe(38)
    expect((await confirmed(s)).length).toBeGreaterThan(30)
    expect((await suggestionsOf(s)).filter((x) => x.status === 'pending')).toHaveLength(2)
    expect((await pointsOf(s)).filter((p) => p.state === 'open')).toHaveLength(2)

    expect((await takenBack(s, id, file.id)).kept).toBe(0)
    expect(await all(s, id)).toEqual(before)
    expect((await suggestionsOf(s)).map((x) => x.status)).toEqual(['withdrawn', 'withdrawn'])
    expect((await pointsOf(s)).map((p) => p.state)).toEqual(['dismissed', 'dismissed'])
    expect((await allRows(s, id, file.id)).every((r) => r.effect === 'taken_back')).toBe(true)
    expect(answered(await w.call(P.editor, 'POST', `${base(s)}/${id}/files/${file.id}/back`))).toEqual([409, 'conflict', 'file_state'])
    // nothing of it is needed any more: it can go, with the name in it
    expect((await w.call(P.editor, 'DELETE', `${base(s)}/${id}/files/${file.id}`)).status).toBe(204)
    expect((await w.t.admin`select 1 from rule_sample_grades where sample_id = ${id} union all select 1 from rule_sample_file_rows r join rule_sample_files f on f.id = r.file_id where f.sample_id = ${id}`).length).toBe(0)
    expect(await all(s, id)).toEqual(before)
    // and the same file can come again
    const again = await there(s, id, ({ number }) => mixed(number).said)
    expect([again.verdicts, (await sampleNow(s, id)).graded]).toEqual([40, 38])
  })

  test('a sample that the file had finished is graded again', async () => {
    const s = await aSystem(24)
    const { id } = await drawn(s, [P.anna])
    const file = await there(s, id, RIGHT)
    expect((await sampleNow(s, id)).state).toBe('all')
    await takenBack(s, id, file.id)
    expect(await sampleNow(s, id)).toMatchObject({ state: 'open', graded: 0, endedAt: null, size: 24 })
    expect((await w.call(P.anna, 'POST', `${base(s)}/${id}/next`)).body.next).not.toBeNull()
  })

  test('the second file of an expert is taken back: what the first one said holds again; the first one goes: the second stays', async () => {
    const s = await aSystem(6)
    const { id } = await drawn(s)
    const other = `The ${SECRET} is told by phone.`
    const first = await there(s, id, ({ number }) => (number === 1 ? { verdict: 'Partly right', right: other } : RIGHT()), { name: 'one.xlsx' })
    const [grades, checks, sure] = [await gradesNow(id), await checksOf(s), await confirmed(s)]
    // another person here takes the next one over
    const second = await brought(s, id, saveExcel(fillIn(await sent(s, id), ({ number }) => (number === 2 ? { verdict: 'Wrong' } : number === 3 ? { verdict: 'I do not know' } : RIGHT()))), { name: 'two.xlsx', who: P.second })
    expect(second.file.counts).toMatchObject({ take: 3, changes: 3, same: 3 })
    await taken(s, id, second.file.id, P.second)
    expect((await suggestionsOf(s)).map((x) => x.status)).toEqual(['rejected'])
    expect((await checksOf(s)).map((x) => x.state)).toEqual(['confirmed', 'confirmed', 'confirmed', 'confirmed', 'rejected', 'unknown'])

    await takenBack(s, id, second.file.id)
    const plain = (g: Awaited<ReturnType<typeof gradesNow>>) => g.map((x) => [x.place, x.answer, x.right, x.by])
    expect(plain(await gradesNow(id))).toEqual(plain(grades))
    expect(await checksOf(s)).toEqual(checks)
    expect((await confirmed(s)).map(([text, expert]) => [text, expert])).toEqual(sure.map(([text, expert]) => [text, expert]))
    expect((await suggestionsOf(s)).map((x) => x.status).toSorted()).toEqual(['pending', 'rejected'])

    const third = await there(s, id, ({ number }) => (number === 2 ? { verdict: 'Wrong' } : null), { name: 'three.xlsx' })
    expect(third.verdicts).toBe(1)
    await takenBack(s, id, first.id)
    expect(plain(await gradesNow(id))).toEqual([[2, 'wrong', null, 'Kim']])
    expect(await checksOf(s)).toEqual([{ state: 'rejected', expert: 'Kim', right: null }])
    expect(await confirmed(s)).toEqual([])
  })

  test('two files of one expert at once: who takes the second one over, or back, has no answer of the first one while it waits for another', async () => {
    const s = await aSystem(6)
    const { id } = await drawn(s)
    await there(s, id, RIGHT, { name: 'one.xlsx' })
    const second = await brought(s, id, saveExcel(fillIn(await sent(s, id), () => ({ verdict: 'I do not know' }))), { name: 'two.xlsx' })
    const meets = (start: () => Promise<Told>) =>
      oneAfterTheOther(
        w,
        // as the verdicts of a file are written at the rules of one feature: one answer after the other, in this order
        (tx) => tx`select 1 from rule_sample_grades where sample_id = ${id} order by id limit 1 for no key update`,
        start,
        (tx) => tx`select 1 from rule_sample_grades where sample_id = ${id} order by id for no key update`,
      )
    expect((await meets(() => take(s, id, second.file))).status).toBe(200)
    expect((await gradesNow(id)).map((g) => g.answer)).toEqual(Array(6).fill('unknown'))
    expect((await meets(() => w.call(P.editor, 'POST', `${base(s)}/${id}/files/${second.file.id}/back`))).status).toBe(200)
    expect((await gradesNow(id)).map((g) => g.answer)).toEqual(Array(6).fill('right'))
  })

  test('what somebody decided since stays, and is counted', async () => {
    const s = await aSystem(5)
    const { id } = await drawn(s)
    const other = `The ${SECRET} is told by phone.`
    const file = await there(s, id, ({ number }) => (number === 1 ? { verdict: 'Partly right', right: other } : number === 2 ? { verdict: 'The handbook is right', right: other } : RIGHT()))
    const [suggestion] = await suggestionsOf(s)
    await decideSuggestion(suggestionsEnv(w.deps), actor(P.second), A, suggestion!.id, 'accept')
    const [point] = await pointsOf(s)
    const kept = await w.call(P.second, 'POST', `${org()}/spec-projects/${s.id}/open-points/${point!.number}/decisions`, { outcome: 'keep', rule: point!.rule!.text, reason: 'Nobody writes letters.', updatedAt: point!.updatedAt })
    expect([kept.status, kept.body.error]).toEqual([200, undefined])
    expect(await markdownOf(s.features[0]!.id)).toContain('by phone')
    const back = await takenBack(s, id, file.id)
    expect(back.kept).toBe(2)
    expect(await markdownOf(s.features[0]!.id)).toContain('by phone')
    expect((await gradesNow(id))).toEqual([])
    // both rules are still the expert's, and the others are nobody's
    expect(await checksOf(s)).toHaveLength(2)
  })

  test('two experts say otherwise, and one of them is taken back: the other one confirms the rule again, and the open point is dismissed', async () => {
    const s = await aSystem(3)
    const { id } = await drawn(s)
    await there(s, id, RIGHT, { expert: 'Kim' })
    const lou = await there(s, id, ({ number }) => (number === 1 ? { verdict: 'Wrong' } : RIGHT()), { expert: 'Lou' })
    expect((await confirmed(s)).map(([, e]) => e)).toEqual(['Kim', 'Kim'])
    expect((await pointsOf(s)).map((p) => p.state)).toEqual(['open'])
    await takenBack(s, id, lou.id)
    expect((await confirmed(s)).map(([, e]) => e)).toEqual(['Kim', 'Kim', 'Kim'])
    expect((await pointsOf(s)).map((p) => p.state)).toEqual(['dismissed'])
  })

  test('taken back while somebody writes the page and then its rule and the point of it: both are done', async () => {
    const s = await aSystem(1)
    const { id } = await drawn(s)
    const file = await there(s, id, () => ({ verdict: 'The handbook is right', right: `The ${SECRET} goes by letter.` }))
    expect((await pointsOf(s)).map((p) => p.state)).toEqual(['open'])
    await whileHeld(w, s.features[0]!.id, () => takenBack(s, id, file.id), async (theirs) => {
      await theirs`update feature_rules set text = text where document_id = ${s.features[0]!.id}`
      await theirs`update open_points set rule_text = rule_text where project_id = ${s.id}`
    })
    expect((await pointsOf(s)).map((p) => p.state)).toEqual(['dismissed'])
  })
})

describe('rules and samples that changed since', () => {
  test('a rule that has other words by now keeps the verdict as one about the old words; one that is gone, too', async () => {
    const s = await aSystem(4)
    const { id } = await drawn(s)
    const bytes = saveExcel(fillIn(await sent(s, id), ({ ref }) => (ref.endsWith('0002') ? { verdict: 'Partly right', right: 'By phone.' } : RIGHT())))
    const f = s.features[0]!
    await write(f.id, markdown({ ...f, texts: [`${f.texts[0]!} It is sent twice.`, `${f.texts[1]!} It is sent twice.`, '', f.texts[3]!] }))
    const { file, rows } = await brought(s, id, bytes)
    expect(file.counts).toMatchObject({ take: 4, changed: 3, problem: 0 })
    const byRef = new Map(rows.map((r) => [r.rule!.ref!.slice(-1), r]))
    expect(['1', '2', '3', '4'].map((k) => [byRef.get(k)!.now, byRef.get(k)!.does])).toEqual([['words', 'counts'], ['words', 'counts'], ['gone', 'counts'], ['same', 'confirm']])
    expect(byRef.get('1')!.nowText).toContain('It is sent twice.')
    const text = await markdownOf(f.id)
    await taken(s, id, file.id)
    expect((await sampleNow(s, id)).graded).toBe(4)
    expect(await markdownOf(f.id)).toBe(text)
    expect((await confirmed(s)).map(([t]) => t)).toEqual([f.texts[3]!])
    expect((await allRows(s, id, file.id)).map((r) => r.effect).toSorted()).toEqual(['confirmed', 'none', 'none', 'none'])
    expect(await suggestionsOf(s)).toEqual([])
  })

  test('for a sample that has ended the verdicts go to the rules and leave its figure as it is; when it is open again they count', async () => {
    const s = await aSystem(30)
    const { id } = await drawn(s, [P.anna])
    const bytes = saveExcel(fillIn(await sent(s, id), RIGHT))
    expect((await w.call(P.editor, 'PATCH', `${base(s)}/${id}`, { end: true })).status).toBe(200)
    const { file } = await brought(s, id, bytes)
    expect([file.isLate, file.sampleState]).toEqual([true, 'ended'])
    await taken(s, id, file.id)
    expect(await sampleNow(s, id)).toMatchObject({ graded: 0, state: 'ended', experts: [{ name: 'Kim', graded: 30 }] })
    expect(await confirmed(s)).toHaveLength(30)
  })

  test('the file of another sample says which one it is of', async () => {
    const s = await aSystem(5)
    const first = await drawn(s)
    const bytes = saveExcel(fillIn(await sent(s, first.id), RIGHT))
    const second = await drawn(s, [], { instead: first.id })
    const res = await bring(s, second.id, bytes, { expert: 'Kim' })
    expect([...answered(res), res.body.error.details.sampleId, res.body.error.details.sample, res.body.error.details.systemId]).toEqual([400, 'validation_failed', 'other_sample', first.id, 1, s.system])
    // and it is taken there
    const { file } = await brought(s, first.id, bytes)
    await taken(s, first.id, file.id)
    expect((await sampleNow(s, second.id)).graded).toBe(0)
  })

  test('a file taken back whose sample was followed by another one: that one stays the only open one', async () => {
    const s = await aSystem(22)
    const { id } = await drawn(s)
    const file = await there(s, id, RIGHT)
    const second = await drawn(s)
    await takenBack(s, id, file.id)
    expect(await sampleNow(s, id)).toMatchObject({ state: 'ended', graded: 0 })
    expect(await sampleNow(s, second.id)).toMatchObject({ state: 'open' })
  })
})

describe('a server that stops, and many rows', () => {
  /** The same clock, which ends the work after so many looks at it. */
  const stopsAfter = (looks: number) => {
    let left = looks
    return {
      ...ruleSamplesEnv(w.deps),
      now: () => {
        if (left-- <= 0) throw new Error('the server stopped')
        return w.clock.now
      },
    }
  }
  const asPerson = (p: Person) => ({ kind: 'user', userId: p.userId, sessionId: '' }) as Principal
  const jobsOf = async (fileId: string) => ((await w.t.admin`select status from jobs where kind = ${FINISH_JOB} and payload ->> 'fileId' = ${fileId} order by created_at`) as Array<{ status: string }>).map((j) => j.status)
  const all = async (s: System, id: string) => ({ sample: await sampleNow(s, id), grades: await gradesNow(id), checks: await checksOf(s), confirmed: await confirmed(s), points: (await pointsOf(s)).map((p) => [p.kind, p.state]), suggestions: (await suggestionsOf(s)).map((x) => [x.status, x.note, x.after]) })

  test('stopped anywhere, on the way and on the way back, the job ends it, and nothing is there twice', async () => {
    // the letters of a rule are the same in both systems, and so is what each number says
    const say = ({ words }: { words: string }) => mixed(Number(/number (\d+)/.exec(words)![1])).said
    const whole = await aSystem(12, 12)
    const a = await drawn(whole)
    await there(whole, a.id, say)
    const wanted = await all(whole, a.id)
    const strip = (x: typeof wanted) => ({ ...x, sample: { ...x.sample, id: '', seed: '', number: 0, createdAt: '', endedAt: '' }, grades: x.grades.map((g) => [g.answer, g.right, g.by, g.nth]).toSorted(), confirmed: x.confirmed.toSorted(), checks: x.checks, points: x.points.toSorted(), suggestions: x.suggestions.map(([status, note, after]) => [status, note!.replace(/row \d+/, 'a row'), after]).toSorted() })
    const env = ruleSamplesEnv(w.deps)
    for (const looks of [3, 5, 6, 8, 11, 15]) {
      const s = await aSystem(12, 12)
      const { id } = await drawn(s)
      const before = strip(await all(s, id))
      const { file } = await brought(s, id, saveExcel(fillIn(await sent(s, id), say)))
      const place = { orgId: A, projectId: s.id, sampleId: id }
      await expect(takeFile(stopsAfter(looks), asPerson(P.editor), actor(P.editor), place, file.id, file.seen)).rejects.toThrow('the server stopped')
      const cut = await look(s, id, file.id)
      // every verdict counts, or none: only what happens at the rules may still wait
      expect([['taken', 24], ['read', 0]]).toContainEqual([cut.file.state, (await gradesNow(id)).length])
      if (cut.file.state === 'read') continue
      expect([cut.file.isBusy, await jobsOf(file.id)]).toEqual([true, ['queued']])
      expect(answered(await w.call(P.editor, 'POST', `${base(s)}/${id}/files/${file.id}/back`))).toEqual([409, 'conflict', 'file_busy'])
      await expect(finishFile(env, A, id, file.id)).rejects.toThrow(RetryJobAt)
      w.clock.now += 61_000
      await finishFile(env, A, id, file.id)
      await finishFile(env, A, id, file.id)
      expect((await look(s, id, file.id)).file).toMatchObject({ waiting: 0, isBusy: false })
      expect(strip(await all(s, id))).toEqual(strip(wanted))

      await expect(takeFileBack(stopsAfter(looks), asPerson(P.editor), actor(P.editor), place, file.id)).rejects.toThrow('the server stopped')
      w.clock.now += 61_000
      if ((await look(s, id, file.id)).file.state === 'taken') await takenBack(s, id, file.id)
      else await finishFile(env, A, id, file.id)
      const after = strip(await all(s, id))
      expect({ ...after, points: [], suggestions: [] }).toEqual({ ...before, points: [], suggestions: [] })
      expect([after.points.map(([, state]) => state), after.suggestions.map(([state]) => state)]).toEqual([['dismissed', 'dismissed'], ['withdrawn', 'withdrawn']])
    }
  })

  test('#2506: a server that stood still for a minute, anywhere, writes nothing more once somebody else has the file, and has taken it back', async () => {
    const say = ({ words }: { words: string }) => mixed(Number(/number (\d+)/.exec(words)![1])).said
    let stood = 0
    for (const nth of [1, 2, 3, 5, 8, 13]) {
      const s = await aSystem(12, 12)
      const { id } = await drawn(s)
      const { file } = await brought(s, id, saveExcel(fillIn(await sent(s, id), say)))
      // the verdicts count, and the server stops before the first rule
      await expect(takeFile(stopsAfter(5), asPerson(P.editor), actor(P.editor), { orgId: A, projectId: s.id, sampleId: id }, file.id, file.seen)).rejects.toThrow('the server stopped')
      w.clock.now += 61_000
      const env = ruleSamplesEnv(w.deps)
      let left = nth
      let after: unknown = null
      const withOrg = (async (...args: Parameters<typeof env.db.withOrg>) => {
        if (args[2]?.name?.startsWith('specs.verdict_files.') && args[2].name !== 'specs.verdict_files.job' && --left === 0) {
          w.clock.now += 61_000
          await takenBack(s, id, file.id)
          after = await all(s, id)
          stood++
        }
        return env.db.withOrg(...args)
      }) as typeof env.db.withOrg
      await finishFile({ ...env, db: { ...env.db, withOrg } }, A, id, file.id)
      if (after === null) continue
      expect([nth, await all(s, id)]).toEqual([nth, after as Awaited<ReturnType<typeof all>>])
      expect((await look(s, id, file.id)).file).toMatchObject({ state: 'taken_back', isBusy: false, waiting: 0 })
    }
    expect(stood).toBeGreaterThan(3)
  })

  test('a request answers after a few seconds; what is left is a job, which goes on in the name of whoever pressed the button', async () => {
    const s = await aSystem(6, 6)
    const { id } = await drawn(s)
    const { file } = await brought(s, id, saveExcel(fillIn(await sent(s, id), () => ({ verdict: 'Wrong' }))))
    let looks = 0
    // each look takes a second
    const slow = { ...ruleSamplesEnv(w.deps), now: () => w.clock.now + looks++ * 1000 }
    const half = await takeFile(slow, asPerson(P.second), actor(P.second), { orgId: A, projectId: s.id, sampleId: id }, file.id, file.seen)
    expect([half.state, half.isBusy]).toEqual(['taken', false])
    expect(half.waiting).toBeGreaterThan(0)
    expect(half.waiting).toBeLessThan(12)
    expect((await sampleNow(s, id)).graded).toBe(12)
    expect(await jobsOf(file.id)).toEqual(['queued', 'queued'])
    await finishFile(ruleSamplesEnv(w.deps), A, id, file.id)
    expect((await look(s, id, file.id)).file.waiting).toBe(0)
    expect((await checksOf(s)).map((x) => x.state)).toEqual(Array(12).fill('rejected'))
  })

  test('a thousand rows are read, taken over and taken back in seconds', async () => {
    const s = await aSystem(...Array<number>(20).fill(100))
    // PostgreSQL looks at what was written within a minute, long before somebody draws a sample of it
    await w.t.admin`analyze feature_rules, requirement_sources, requirement_source_code, spec_documents`
    const { id, size } = await drawn(s, [], { goal: { share: 0.5, within: 0.02 } })
    expect(size).toBeGreaterThan(1_000)
    const took: Record<string, number> = {}
    const timed = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
      const at = performance.now()
      const answer = await fn()
      took[name] = Math.round(performance.now() - at)
      return answer
    }
    const out = await timed('sent', () => sent(s, id))
    expect(out.rows).toHaveLength(size)
    const bytes = saveExcel(fillIn(out, ({ number }) => (number % 50 === 0 ? { verdict: 'Wrong' } : RIGHT())))
    const { file } = await timed('brought', () => brought(s, id, bytes))
    expect(file.counts.take).toBe(size)
    await timed('taken', () => taken(s, id, file.id))
    expect((await sampleNow(s, id)).graded).toBe(size)
    await timed('looked', () => look(s, id, file.id))
    await timed('back', () => takenBack(s, id, file.id))
    expect([(await gradesNow(id)).length, (await checksOf(s)).length]).toEqual([0, 0])
    console.log(`verdict files: ${size} rows`, JSON.stringify(took))
    expect(took.brought!).toBeLessThan(10_000)
    expect(took.taken!).toBeLessThan(10_000)
  }, 180_000)
})

describe('who may what', () => {
  test('whoever may grade may send the table; bringing verdicts back is for those who draw samples', async () => {
    const s = await aSystem(3)
    const { id } = await drawn(s, [P.anna])
    const out = await sent(s, id, '', P.anna)
    const bytes = saveExcel(fillIn(out, RIGHT))
    const { file } = await brought(s, id, bytes)
    const at = `${base(s)}/${id}/files`
    const asks: Array<[string, (who: Person) => Promise<number>]> = [
      ['list', async (who) => (await w.call(who, 'GET', at)).status],
      ['bring', async (who) => (await bring(s, id, bytes, { who })).status],
      ['look', async (who) => (await w.call(who, 'GET', `${at}/${file.id}`)).status],
      ['decide', async (who) => (await decide(s, id, file.id, { expert: 'Lou' }, who)).status],
      ['take', async (who) => (await take(s, id, file, who)).status],
      ['back', async (who) => (await w.call(who, 'POST', `${at}/${file.id}/back`)).status],
      ['drop', async (who) => (await w.call(who, 'DELETE', `${at}/${file.id}`)).status],
    ]
    for (const [who, status, sends] of [[P.anna, 403, 200], [P.viewer, 403, 403], [P.stranger, 404, 404], [P.outsider, 404, 404]] as const) {
      expect((await raw(who, 'GET', `${base(s)}/${id}/workbook`)).status).toBe(sends)
      for (const [name, ask] of asks) expect([name, await ask(who)]).toEqual([name, status])
    }
    expect((await look(s, id, file.id)).file).toMatchObject({ expert: 'Kim', state: 'read' })
    // #2544: once the system is switched off, who brought files back reads them still
    const open = await switchOff(w.t.admin, A, s.id)
    for (const [name, ask] of asks) expect([name, await ask(P.editor)]).toEqual([name, name === 'list' || name === 'look' ? 200 : 403])
    for (const [name, ask] of asks) expect([name, await ask(P.anna)]).toEqual([name, 403])
    await open()
    // a file of another sample, and of another project, is not found by its id alone
    const other = await aSystem(3)
    const there = await drawn(other)
    expect((await w.call(P.editor, 'GET', `${base(other)}/${there.id}/files/${file.id}`)).status).toBe(404)
    expect((await w.call(P.editor, 'GET', `${base(other)}/${id}/files/${file.id}`)).status).toBe(404)
    expect((await w.call(P.editor, 'DELETE', `${at}/${file.id}`)).status).toBe(204)
    expect((await w.call(P.editor, 'DELETE', `${at}/${file.id}`)).status).toBe(404)
    await there_(s, id, bytes)
    const list = VerdictFileHeads.parse((await w.call(P.second, 'GET', at)).body).items
    expect(list.map((f) => [f.experts, f.state, f.verdicts])).toEqual([[['Kim'], 'taken', 3]])
    expect((await w.call(P.editor, 'DELETE', `${at}/${list[0]!.id}`)).status).toBe(409)
  })
  const there_ = async (s: System, id: string, bytes: Uint8Array<ArrayBuffer>) => taken(s, id, (await brought(s, id, bytes)).file.id)

  test('a sample may be for experts outside only; people of the project come and go meanwhile', async () => {
    const s = await aSystem(5)
    const { id } = await drawn(s)
    expect(answered(await w.call(P.anna, 'POST', `${base(s)}/${id}/next`))).toEqual([403, 'forbidden', null])
    const people = async (...ids: string[]) => {
      const res = await w.call(P.editor, 'PATCH', `${base(s)}/${id}`, { personIds: ids })
      expect([res.status, res.body.error]).toEqual([200, undefined])
    }
    await people(P.anna.userId)
    const { next } = RuleSampleNext.parse((await w.call(P.anna, 'POST', `${base(s)}/${id}/next`)).body)
    await w.call(P.anna, 'POST', `${base(s)}/${id}/rules/${next!.id}/grade`, { answer: 'right' })
    // nobody is left who grades here: the sample waits for a table, and does not end
    await people()
    expect(await sampleNow(s, id)).toMatchObject({ state: 'open', graded: 1 })
    await there(s, id, RIGHT)
    expect(await sampleNow(s, id)).toMatchObject({ state: 'all', graded: 5, experts: [{ name: 'Kim', graded: 5 }] })
  })

  test('while the samples are switched off there is no table, in either direction', async () => {
    const s = await aSystem(3)
    const { id } = await drawn(s)
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.rule_samples', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    const off = w.app({ deps: { flags } })
    for (const [method, path] of [['GET', 'workbook'], ['GET', 'files'], ['GET', `files/${id}`], ['POST', `files/${id}/back`], ['DELETE', `files/${id}`]] as const) expect([path, ...answered(await off.call(P.editor, method, `${base(s)}/${id}/${path}`))]).toEqual([path, 403, 'feature_disabled', null])
  })

  test('a table with only the rules that nobody graded, in German, and with the lines of the program', async () => {
    const s = await aSystem(5)
    const { id } = await drawn(s, [P.anna])
    const { next } = RuleSampleNext.parse((await w.call(P.anna, 'POST', `${base(s)}/${id}/next`)).body)
    await w.call(P.anna, 'POST', `${base(s)}/${id}/rules/${next!.id}/grade`, { answer: 'right' })
    const open_ = await sent(s, id, '?rules=open&code=true&language=de')
    expect(open_.rows).toHaveLength(4)
    expect(open_.rows.map((r) => Number(cellOf(open_, r, 'number')))).not.toContain(next!.place)
    expect(open_.head).toContain('Urteil')
    expect(open_.rows.every((r) => /src\/rules\.cbl[\s\S]*COMPUTE X = Y/.test(r.join(' ')))).toBe(true)
    // the file comes back in its own language
    const { file } = await brought(s, id, saveExcel(fillIn(open_, () => ({ verdict: 'richtig', sure: 'ziemlich sicher' }))))
    expect(file.counts).toMatchObject({ take: 4, problem: 0 })
    const plain = await sent(s, id)
    expect([plain.rows.length, plain.rows.some((r) => r.join(' ').includes('COMPUTE'))]).toEqual([5, false])
    const name = (await raw(P.editor, 'GET', `${base(s)}/${id}/workbook`)).headers.get('content-disposition')!
    expect(decodeURIComponent(name)).toBe("attachment; filename*=UTF-8''Rules to check, Garden Lane b, sample 1.xlsx")
  })
})
