/**
 * OLD-5 on PostgreSQL and SPC-02's co-editing service: a sample of the rules of an old system, graded by experts.
 *
 * - drawing: business rules with code of the system's repositories and no others; by the seed, so that it can be drawn again; its
 *   layers; more places where money moves; nobody puts a rule in or takes one out;
 * - grading: two people at once never get the same rule, who stops leaves the rest to the others, a reload and a second tab, a rule that
 *   nobody took back, one in ten twice without telling anybody;
 * - what each answer does in the project: confirms, corrects as a suggestion, marks, opens a point; an answer that is changed; words
 *   and code that are others by now; a rule that is gone;
 * - the figure from twenty grades on, more rules when it is not enough, the end by itself, all rules of a small system, a rule nobody knows;
 * - who draws, who grades, who reads what; two requests at once; the end by a person and another draw; switches; what is told and kept.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { FeatureRuleList, GradedRule, MyRuleChecks, OldSystemView, OpenPointList, ProjectWaitList, RuleCheckProgress, RuleSample, RuleSampleNext, RuleSamplePlan, RuleSampleRules, RuleSampleView, type GradeRuleBody, type RuleToGrade } from '@nexgile/platform-client'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { switchOff } from '../../../../test/helpers/switched-off.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { wordingKey } from '../../rule-certainty.ts'
import { codeKey } from '../../rule-verdicts/evidence.ts'
import { ruleChecksEnv, startRuleChecks } from '../../rule-checks/service.ts'
import { checksOfRules, propose } from '../../rule-checks/store.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { startSuggestions, suggestionsEnv } from '../../suggestions.ts'
import { drawFrom, rulesToDraw } from '../draw.ts'

setDefaultTimeout(60_000)

type Who = 'owner' | 'editor' | 'anna' | 'ben' | 'cleo' | 'viewer' | 'stranger' | 'outsider'
let w: OrgsWorld
let c: TwoOrgContext
let collab: CollabService
let sctx: SpecsContext
let stops: Array<() => void> = []
let A = ''
const P = {} as Record<Who, Person>
const repositories: string[] = []
const via = {} as Record<'specs.rule_samples' | 'specs.rule_checks' | 'specs.rule_certainty', WorldApp>
let n = 0
/** A word that every rule of the tests has: it is in no log line, audit entry or notification. */
const SECRET = 'quokka'
const NAMES: Partial<Record<Who, string>> = { anna: 'Anna Arndt', ben: 'Ben Beck', cleo: 'Cleo Conti', editor: 'Eve Editor' }
const ROLES: Partial<Record<Who, 'editor' | 'commenter' | 'viewer'>> = { editor: 'editor', anna: 'commenter', ben: 'commenter', cleo: 'commenter', viewer: 'viewer' }
const org = () => `/api/v1/orgs/${A}`

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'rsa')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['editor', 'anna', 'ben', 'cleo', 'viewer', 'stranger'] as const) {
    P[who] = await w.signIn(`rsa-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
    await w.t.admin`update users set display_name = ${NAMES[who] ?? who} where id = ${P[who].userId}`
  }
  for (const flag of ['specs.rule_samples', 'specs.rule_checks', 'specs.rule_certainty'] as const) {
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([[flag, { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    via[flag] = w.app({ deps: { flags } })
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  const installation = Bun.randomUUIDv7()
  await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions) values (${installation}, ${A}, 'github', ${`rsa-${Date.now()}`}, 'octo-org', 'organization', 'all', '{}'::jsonb)`
  for (const name of ['billing', 'shipping']) {
    const id = Bun.randomUUIDv7()
    repositories.push(id)
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${id}, ${A}, ${installation}, 'github', ${`rsa-${name}`}, ${`octo-org/${name}`}, 'main', true, ${`https://git.test/${name}`}, ${`https://git.test/${name}.git`}, now())`
  }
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
  const lines = w?.lines.join('\n') ?? ''
  const audits = JSON.stringify(await w.t.admin`select details from audit_events where action like 'specs.%' union all select data from spec_activity`)
  const told = JSON.stringify(await w.t.admin`select payload from notifications where type like 'specs.%'`)
  await w?.close()
  expect(audits).toContain('drawn')
  for (const place of [lines, audits, told]) expect(place).not.toContain(SECRET)
}, 60_000)

beforeEach(() => {
  // the limits of an hour begin anew
  w.clock.now += 3_601_000
})

// ── helpers ─────────────────────────────────────────────────────────────────

const actor = (p: Person) => ({ userId: p.userId, source: 'person' as const })
const money = (i: number) => `The ${SECRET} number ${i} pays ${i + 1} euros a month.`
const plain = (i: number) => `The ${SECRET} number ${i} is told by letter within ${i + 1} days.`
const refOf = (prefix: string, i: number) => `REQ-${prefix}-${String(i).padStart(4, '0')}`

interface Feature {
  id: string
  prefix: string
  texts: string[]
}
interface World {
  id: string
  key: string
  /** The connections to the two repositories. */
  billing: string
  shipping: string
  features: Feature[]
}
/** An empty text: the line is gone, and the others keep their ids. */
const markdown = (f: Pick<Feature, 'prefix' | 'texts'>) => `# ${f.prefix}\n\n## Overview\n\nWhat the ${SECRET} does.\n\n## Requirements\n\n${f.texts.flatMap((t, i) => (t === '' ? [] : [`- ${refOf(f.prefix, i + 1)}: ${t}`])).join('\n')}\n`

/** Lines of code for every rule of a feature that the texts of now name. */
async function evidence(project: World, f: Feature, repository: string, o: { lines?: string; path?: string; only?: string[] } = {}): Promise<void> {
  const at = new Date(w.clock.now)
  const rows = f.texts.map((text, i) => ({ id: Bun.randomUUIDv7(), ref: refOf(f.prefix, i + 1), text, key: wordingKey(text), line: 10 + i * 3 })).filter((r) => !o.only || o.only.includes(r.ref))
  const json = { v: rows }
  await w.t.admin`
    insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, wording_key, source, created_at, activated_at)
    select x.id, ${A}, ${project.id}, ${f.id}, x.ref, x.text, 'code', x.key, 'agent', ${at}, ${at} from jsonb_to_recordset((${json}::jsonb) -> 'v') as x(id uuid, ref text, text text, key text)`
  await w.t.admin`
    insert into requirement_source_code (source_id, org_id, project_id, repository_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at)
    select x.id, ${A}, ${project.id}, ${repository}, ${repository === project.billing ? 'octo-org/billing' : 'octo-org/shipping'}, ${o.path ?? 'src/rules.cbl'}, x.line, x.line + 1, ${'a'.repeat(40)}, ${o.lines ?? 'COMPUTE X = Y'} || ' ' || x.line, 'checked', ${at}
    from jsonb_to_recordset((${json}::jsonb) -> 'v') as x(id uuid, line int)`
}

const write = (documentId: string, text: string) => applyServerChange(A, documentId, { kind: 'api', actorUserId: P.editor.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, text, kind, 'api'))
async function aFeature(project: World, prefix: string, texts: string[], o: { repository?: string | null } = {}): Promise<Feature> {
  // a person makes at most 30 documents an hour
  const res = await w.call(++n % 2 ? P.editor : P.owner, 'POST', `${org()}/spec-projects/${project.id}/documents`, { kind: 'feature', name: `feature-${n}`, title: `The ${prefix} of the ${SECRET}` })
  expect([res.status, res.body.error]).toEqual([201, undefined])
  const f = { id: res.body.id as string, prefix, texts }
  await write(f.id, markdown(f))
  if (o.repository !== null) await evidence(project, f, o.repository ?? project.billing)
  project.features.push(f)
  return f
}

async function aProject(): Promise<World> {
  const key = `RS${++n}`
  const id = await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor(P.owner), { name: 'An old system', key, description: 'OLD-5', visibility: 'private' })
      for (const [who, role] of Object.entries(ROLES)) await putMember(tx, sctx, actor(P.owner), project.id, P[who as Who].userId, role)
      return project.id
    },
    { userId: P.owner.userId },
  )
  const [billing, shipping] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  for (const [i, link] of [billing, shipping].entries()) await w.t.admin`insert into spec_project_repositories (id, org_id, project_id, git_repository_id) values (${link}, ${A}, ${id}, ${repositories[i]!})`
  return { id, key, billing, shipping, features: [] }
}

interface System extends World {
  system: string
}
async function aSystem(project: World, name = 'Billing', of: string[] = [project.billing, project.shipping]): Promise<System> {
  const res = await w.call(P.editor, 'POST', `${org()}/spec-projects/${project.id}/old-system`, { name, repositoryIds: of })
  expect([res.status, res.body.error]).toEqual([201, undefined])
  return { ...project, system: OldSystemView.parse(res.body).system!.id }
}
/** A system of the invoices, where money moves, and of the letters. */
async function invoices(moneyRules = 12, plainRules = 18): Promise<System> {
  const project = await aProject()
  await aFeature(project, 'INV', Array.from({ length: moneyRules }, (_, i) => money(i)))
  if (plainRules > 0) await aFeature(project, 'LET', Array.from({ length: plainRules }, (_, i) => plain(i)), { repository: project.shipping })
  return aSystem(project)
}

const base = (s: Pick<World, 'id'>) => `${org()}/spec-projects/${s.id}/rule-samples`
const answered = (res: { status: number; body: { error?: { code?: string; details?: { reason?: string; flag?: string } } } }) => [res.status, res.body?.error?.code ?? null, res.body?.error?.details?.reason ?? null]
const ids = (...people: Person[]) => people.map((p) => p.userId)
const GOAL = { share: 0.97, within: 0.03 }

const draw = (s: System, people: Person[], more: object = {}, by = P.editor, app: Pick<WorldApp, 'call'> = w) => app.call(by, 'POST', base(s), { systemId: s.system, goal: GOAL, personIds: ids(...people), ...more })
async function drawn(s: System, people: Person[], more: object = {}): Promise<RuleSample> {
  const res = await draw(s, people, more)
  expect([res.status, res.body.error]).toEqual([201, undefined])
  return RuleSample.parse(res.body)
}
async function view(s: System, who = P.editor, query = ''): Promise<RuleSampleView> {
  const res = await w.call(who, 'GET', `${base(s)}?system=${s.system}${query}`)
  expect([res.status, res.body.error]).toEqual([200, undefined])
  return RuleSampleView.parse(res.body)
}
const plan = async (s: System, goal = GOAL) => RuleSamplePlan.parse((await w.call(P.editor, 'GET', `${base(s)}/plan?system=${s.system}&share=${goal.share}&within=${goal.within}`)).body)
const askNext = (s: System, id: string, who: Person) => w.call(who, 'POST', `${base(s)}/${id}/next`)
async function next(s: System, id: string, who: Person): Promise<RuleSampleNext> {
  const res = await askNext(s, id, who)
  expect([res.status, res.body.error]).toEqual([200, undefined])
  return RuleSampleNext.parse(res.body)
}
const say = (s: System, id: string, who: Person, ruleId: string, body: GradeRuleBody) => w.call(who, 'POST', `${base(s)}/${id}/rules/${ruleId}/grade`, body)
async function grade(s: System, id: string, who: Person, ruleId: string, body: GradeRuleBody): Promise<GradedRule> {
  const res = await say(s, id, who, ruleId, body)
  expect([res.status, res.body.error]).toEqual([200, undefined])
  return GradedRule.parse(res.body)
}
const change = (s: System, id: string, body: object, by = P.editor) => w.call(by, 'PATCH', `${base(s)}/${id}`, body)
async function changed(s: System, id: string, body: object): Promise<RuleSample> {
  const res = await change(s, id, body)
  expect([res.status, res.body.error]).toEqual([200, undefined])
  return RuleSample.parse(res.body)
}
async function rules(s: System, id: string, show: string, who = P.editor, query = ''): Promise<RuleSampleRules> {
  const res = await w.call(who, 'GET', `${base(s)}/${id}/rules?show=${show}${query}`)
  expect([res.status, res.body.error]).toEqual([200, undefined])
  return RuleSampleRules.parse(res.body)
}
/** Grades until this person gets no more, or so many. */
async function gradeAll(s: System, id: string, who: Person, answer: (rule: RuleToGrade, i: number) => GradeRuleBody = () => ({ answer: 'right' }), most = Number.POSITIVE_INFINITY): Promise<{ graded: RuleToGrade[]; last: RuleSampleNext }> {
  const graded: RuleToGrade[] = []
  let last = await next(s, id, who)
  while (last.next && graded.length < most) {
    const rule = last.next
    // a person sends at most so many answers a minute
    if (graded.length % 50 === 49) w.clock.now += 61_000
    last = await grade(s, id, who, rule.id, answer(rule, graded.length))
    graded.push(rule)
  }
  return { graded, last }
}
/** A check against the code found these words for a rule: they wait in its document, or nobody has to accept them. */
async function found(s: World, f: Feature, i: number, words: string, o: { waits?: boolean } = {}): Promise<{ suggestion: string | null }> {
  const at = new Date(w.clock.now)
  const [run, suggestion] = [Bun.randomUUIDv7(), o.waits === false ? null : Bun.randomUUIDv7()]
  const ref = refOf(f.prefix, i + 1)
  await w.t.admin`insert into recovery_runs (id, org_id, project_id, state, files_per_area, kind, repository_ids, ended_at) values (${run}, ${A}, ${s.id}, 'done', 10, 'check', array[${s.billing}]::uuid[], ${at})`
  const [lines] = (await w.t.admin`
    select c.repository, c.path, c.line_from as "from", c.line_to as "to", c.lines as text from requirement_source_code c join requirement_sources x on x.id = c.source_id
    where x.document_id = ${f.id} and x.anchor = ${ref}`) as Array<Parameters<typeof codeKey>[0][number]>
  if (suggestion)
    await w.t.admin`
      insert into spec_suggestions (id, org_id, project_id, document_id, author_user_id, source, source_key, kind, anchor, before_text, after_text)
      values (${suggestion}, ${A}, ${s.id}, ${f.id}, ${P.editor.userId}, 'agent', ${`check:${suggestion}`}, 'replace', '{}'::jsonb, ${f.texts[i]!}, ${words})`
  await w.t.admin`
    insert into rule_verdicts (id, org_id, project_id, run_id, document_id, rule_id, position, anchor, under, rule_text, before_key, wording_key, code_key, state, verdict, checked_at, suggestion_id)
    values (${Bun.randomUUIDv7()}, ${A}, ${s.id}, ${run}, ${f.id}, (select id from feature_rules where document_id = ${f.id} and ref = ${ref} and gone_at is null), 0, ${ref}, 'Requirements', ${words}, ${wordingKey(f.texts[i]!)}, ${wordingKey(words)}, ${codeKey([lines!])}, 'agrees', 'agrees', ${at}, ${suggestion})`
  return { suggestion }
}
const markdownOf = async (documentId: string) => ((await w.t.admin`select markdown from spec_documents where id = ${documentId}`) as Array<{ markdown: string }>)[0]!.markdown
const ruleOf = async (rule: RuleToGrade) => FeatureRuleList.parse((await w.call(P.editor, 'GET', `${org()}/documents/${rule.feature!.id}/rules`)).body).items.find((r) => r.id === rule.ruleId)!
const pointsOf = async (s: System) => OpenPointList.parse((await w.call(P.editor, 'GET', `${org()}/spec-projects/${s.id}/open-points`)).body).items
const suggestionsOf = async (s: System) =>
  (await w.t.admin`select g.id, g.status, g.author_user_id as by from spec_suggestions g join spec_documents d on d.id = g.document_id where d.project_id = ${s.id} order by g.created_at`) as Array<{ id: string; status: string; by: string }>
const progress = async (s: System) => RuleCheckProgress.parse((await w.call(P.editor, 'GET', `${org()}/spec-projects/${s.id}/rule-checks`)).body)
const experts = async (s: System, who = P.editor) => {
  const res = await w.call(who, 'GET', `${org()}/spec-projects/${s.id}/old-system?system=${s.system}`)
  expect([res.status, res.body.error]).toEqual([200, undefined])
  return OldSystemView.parse(res.body).system!.steps.find((x) => x.step === 'experts')!
}
const kept = async (s: System) => (await w.t.admin`select place, rule_text as text, rule_id as "ruleId", is_double as twice from rule_sample_rules where project_id = ${s.id} order by created_at, place`) as Array<{ place: number; text: string; ruleId: string; twice: boolean }>
/** What waits for this person: beside their queue of single rules, and on their home. */
const waiting = async (s: System, who: Person, app: Pick<WorldApp, 'call'> = w) => {
  const queue = await app.call(who, 'GET', `${org()}/spec-projects/${s.id}/rule-checks/mine`)
  expect([queue.status, queue.body.error]).toEqual([200, undefined])
  const { samples, counts } = MyRuleChecks.parse(queue.body)
  // a sample is not part of the queue of single rules
  expect(counts.waiting).toBe(0)
  const home = await app.call(who, 'GET', `${org()}/spec-projects/${s.id}/waits?kind=rule_sample`)
  expect([home.status, home.body.error]).toEqual([200, undefined])
  const { items } = ProjectWaitList.parse(home.body)
  expect(items.map((i) => i.kind === 'rule_sample' && [i.id, i.systemId, i.title, i.waiting, i.size])).toEqual(samples.map((x) => [`rule_sample:${x.sampleId}`, x.systemId, x.systemName, x.waiting, x.size]))
  // the page of the sample says the same numbers
  for (const x of samples) {
    const page = RuleSampleView.parse((await app.call(who, 'GET', `${base(s)}?system=${x.systemId}&sample=${x.sampleId}`)).body).sample!
    expect([page.size, page.mine.left]).toEqual([x.size!, x.waiting])
  }
  return { count: samples.reduce((all, x) => all + x.waiting, 0), items }
}
async function until<T>(read: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
  const end = Date.now() + 15_000
  for (;;) {
    const v = await read()
    if (ok(v) || Date.now() > end) return v
    await Bun.sleep(50)
  }
}

// ── drawing ─────────────────────────────────────────────────────────────────

describe('the draw', () => {
  test('business rules with code of the system, by a seed that the server chose; the same draw again from the same rules', async () => {
    const project = await aProject()
    await aFeature(project, 'INV', Array.from({ length: 12 }, (_, i) => money(i)))
    await aFeature(project, 'LET', Array.from({ length: 18 }, (_, i) => plain(i)), { repository: project.shipping })
    // rules without a line of code are not rules that were read in the code
    await aFeature(project, 'IDE', [plain(90), plain(91)], { repository: null })
    const s = await aSystem(project)
    expect(await plan(s)).toEqual({ population: 30, money: 12, size: 30, toAccept: 0 })

    const sample = await drawn(s, [P.anna, P.ben])
    expect(sample).toMatchObject({ number: 1, state: 'open', goal: GOAL, population: 30, firstSize: 30, size: 30, graded: 0, figure: null, stand: null, more: 30, unknown: 0, answers: { right: 0, nearly: 0, wrong: 0, handbook: 0 }, createdBy: { id: P.editor.userId, name: 'Eve Editor' }, endedAt: null, endedBy: null, twice: { graded: 0, agree: 0 }, mine: { isAsked: false, graded: 0 } })
    expect(sample.people).toEqual([{ id: P.anna.userId, name: 'Anna Arndt', graded: 0, mayGrade: true }, { id: P.ben.userId, name: 'Ben Beck', graded: 0, mayGrade: true }])
    expect(sample.layers.map((l) => [l.title, l.money, l.rules, l.size, l.graded, l.figure])).toEqual([[`The INV of the ${SECRET}`, true, 12, 12, 0, null], [`The LET of the ${SECRET}`, false, 18, 18, 0, null]].sort((a, b) => sample.layers.findIndex((l) => l.title === a[0]) - sample.layers.findIndex((l) => l.title === b[0])) as never)

    // drawn again with the seed: the same rules in the same order
    const rows = await kept(s)
    const again = await w.t.db.withOrg(A, async (tx) => drawFrom(await rulesToDraw(tx, s.id, [s.billing, s.shipping], new Date(w.clock.now)), GOAL, sample.seed), { userId: P.editor.userId })
    expect(again.rules.map((r) => [r.place, r.text, r.isDouble])).toEqual(rows.map((r) => [r.place, r.text, r.twice]))
    // three of thirty are graded twice, one in each ten
    for (const ten of [0, 1, 2]) expect(rows.slice(ten * 10, ten * 10 + 10).filter((r) => r.twice)).toHaveLength(1)
    // another seed gives another order
    const other = await w.t.db.withOrg(A, async (tx) => drawFrom(await rulesToDraw(tx, s.id, [s.billing, s.shipping], new Date(w.clock.now)), GOAL, 'f'.repeat(32)), { userId: P.editor.userId })
    expect(other.rules.map((r) => r.text)).not.toEqual(again.rules.map((r) => r.text))
    expect(other.rules.map((r) => r.text).toSorted()).toEqual(again.rules.map((r) => r.text).toSorted())
  })

  test('of a large system only as many as the goal asks for, and more of them where money moves', async () => {
    const s = await invoices(120, 280)
    const planned = await plan(s)
    expect(planned).toMatchObject({ population: 400, money: 120 })
    // of 400 rules about 97 % within 3 points asks for fewer than half
    expect(planned.size).toBeWithin(100, 200)
    expect((await plan(s, { share: 0.9, within: 0.1 })).size).toBeLessThan(planned.size)
    const sample = await drawn(s, [P.anna])
    expect(sample.firstSize).toBeWithin(planned.size - 3, planned.size + 4)
    const inMoney = sample.layers.filter((l) => l.money).reduce((sum, l) => sum + l.size, 0)
    // 30 % of the rules move money, and nearly half of the sample
    expect(inMoney / sample.size).toBeGreaterThan(0.4)
    expect(sample.layers.reduce((sum, l) => sum + l.size, 0)).toBe(sample.size)
    expect((await kept(s)).length).toBe(400)
  })

  test('of two systems each has its own rules, and one of the whole project has all', async () => {
    const project = await aProject()
    await aFeature(project, 'INV', [money(1), money(2), money(3)])
    await aFeature(project, 'LET', [plain(1), plain(2)], { repository: project.shipping })
    const billing = await aSystem(project, 'Billing', [project.billing])
    // a repository is in no system yet: its rules are not of this one
    expect((await plan(billing)).population).toBe(3)
    const shipping = await aSystem(project, 'Shipping', [project.shipping])
    const [one, two] = [await drawn(billing, [P.anna]), await drawn(shipping, [P.anna])]
    expect([one.population, two.population, one.number, two.number]).toEqual([3, 2, 1, 2])
    expect((await view(billing)).samples.map((x) => x.id)).toEqual([one.id])
    expect((await view(shipping)).samples.map((x) => x.id)).toEqual([two.id])
    expect(answered(await w.call(P.editor, 'GET', `${base(billing)}?system=${billing.system}&sample=${two.id}`))).toEqual([404, 'not_found', null])
  })

  test('a rule that somebody has just changed is drawn with its new words; one whose repository went is still a rule of the only system', async () => {
    const project = await aProject()
    const f = await aFeature(project, 'INV', [money(1), money(2)])
    const letters = await aFeature(project, 'LET', [plain(1)], { repository: project.shipping })
    const s = await aSystem(project)
    expect((await plan(s)).population).toBe(3)
    const next = 'The clerk calls the customer first.'
    await write(f.id, markdown({ ...f, texts: [next, money(2)] }))
    for (const end = Date.now() + 10_000; ; await Bun.sleep(20)) {
      const [doc] = (await w.t.admin`select markdown from spec_documents where id = ${f.id}`) as Array<{ markdown: string }>
      if (doc!.markdown.includes(next)) break
      expect(Date.now()).toBeLessThan(end)
    }
    // the same line decides the new sentence too
    await evidence(project, { ...f, texts: [next] }, project.billing)
    await w.t.admin`update requirement_source_code set repository_id = null where source_id in (select id from requirement_sources where document_id = ${letters.id})`
    expect((await plan(s)).population).toBe(3)
    await drawn(s, [P.anna])
    expect((await kept(s)).map((r) => r.text).toSorted()).toEqual([next, money(2), plain(1)].toSorted())
    // with a repository that is in no system nobody can say whose rule that is
    await w.t.admin`delete from old_system_repositories where project_id = ${project.id} and repository_id = ${project.shipping}`
    expect((await plan(s)).population).toBe(2)
  })

  test('without a rule there is no sample, and nobody who may not grade is asked', async () => {
    const project = await aProject()
    await aFeature(project, 'IDE', [plain(1)], { repository: null })
    const s = await aSystem(project)
    expect(await plan(s)).toEqual({ population: 0, money: 0, size: 0, toAccept: 0 })
    expect(answered(await draw(s, [P.anna]))).toEqual([409, 'conflict', 'no_rules'])
    for (const who of [P.viewer, P.stranger, P.outsider]) expect(answered(await draw(s, [P.anna, who]))).toEqual([400, 'validation_failed', null])
    for (const wrong of [{ goal: { share: 1, within: 0.03 } }, { goal: { share: 0.97, within: 0.001 } }, { personIds: 'x' }, { systemId: 'x' }, { rules: ['mine'] }, { seed: 'a'.repeat(32) }]) expect((await draw(s, [P.anna], wrong)).status).toBe(400)
    expect(answered(await draw({ ...s, system: Bun.randomUUIDv7() }, [P.anna]))).toEqual([404, 'not_found', null])
    expect((await view(s)).samples).toEqual([])
  })

  test('words that a check found and nobody accepted: the plan says for how many rules, and the sample asks about the old ones', async () => {
    const project = await aProject()
    // the last rule of the invoices rests on code of the other system
    const inv = await aFeature(project, 'INV', Array.from({ length: 7 }, (_, i) => money(i)), { repository: null })
    await evidence(project, inv, project.billing, { only: inv.texts.slice(0, 6).map((_, i) => refOf('INV', i + 1)) })
    await evidence(project, inv, project.shipping, { only: [refOf('INV', 7)] })
    const letters = await aFeature(project, 'LET', Array.from({ length: 3 }, (_, i) => plain(i)), { repository: project.shipping })
    const s = await aSystem(project, 'Billing', [project.billing])
    const shipping = await aSystem(project, 'Shipping', [project.shipping])
    expect(await plan(s)).toMatchObject({ population: 6, toAccept: 0 })
    const NEW = `The ${SECRET} number 0 pays 7 euros a month.`
    await found(s, inv, 0, NEW)
    await found(s, inv, 1, inv.texts[1]!, { waits: false })
    const turnedDown = await found(s, inv, 2, `The ${SECRET} number 2 pays nothing.`)
    await w.t.admin`update spec_suggestions set status = 'rejected', decided_by = ${P.editor.userId}, decided_at = now() where id = ${turnedDown.suggestion}`
    // the text changed under these: nobody can accept them
    const late = await found(s, inv, 3, `The ${SECRET} number 3 pays twice.`)
    await w.t.admin`update spec_suggestions set status = 'outdated' where id = ${late.suggestion}`
    await found(s, inv, 6, `The ${SECRET} number 6 pays by the day.`)
    // of the rules that this system rests on, and of those that say something else than the code
    expect(await plan(s)).toMatchObject({ population: 6, toAccept: 1 })
    expect(await plan(shipping)).toMatchObject({ population: 4, toAccept: 1 })
    // a suggestion of a person about another rule is no check
    expect((await w.call(P.editor, 'POST', `${org()}/documents/${letters.id}/suggestions`, { kind: 'replace', anchor: { quote: { exact: letters.texts[0]! } }, text: 'Something else.' })).status).toBe(201)
    expect(await plan(shipping)).toMatchObject({ toAccept: 1 })

    // drawing all the same is possible: each rule with its words of now, and the card shows those that wait
    const { id } = await drawn(s, [P.anna])
    expect((await kept(s)).map((r) => r.text).toSorted()).toEqual(inv.texts.slice(0, 6).toSorted())
    const { graded } = await gradeAll(s, id, P.anna)
    expect(graded.map((r) => [r.text, r.now, r.newWords]).filter((r) => r[2] !== null)).toEqual([[inv.texts[0]!, 'same', NEW]])
    // a rule that was rewritten since says what it says now, not what waits for words that are gone
    await write(inv.id, markdown({ ...inv, texts: inv.texts.map((t, i) => (i === 0 ? t.replace('pays', 'gets') : t)) }))
    await until(() => markdownOf(inv.id), (m) => m.includes('gets'))
    expect((await rules(s, id, 'all')).items.filter((r) => r.nowText !== null || r.newWords !== null).map((r) => [r.text, r.now, r.newWords])).toEqual([[inv.texts[0]!, 'words', null]])
    expect(await plan(s)).toMatchObject({ toAccept: 0 })
    // also when a check found others for what it says now: the card has one wording beside the drawn one
    const today = inv.texts.map((t, i) => (i === 0 ? t.replace('pays', 'gets') : t))
    await w.t.admin`update requirement_sources set wording_key = ${wordingKey(today[0]!)} where document_id = ${inv.id} and anchor = ${refOf('INV', 1)}`
    await found(s, { ...inv, texts: today }, 0, NEW)
    expect(await plan(s)).toMatchObject({ toAccept: 1 })
    expect((await rules(s, id, 'all')).items.filter((r) => r.nowText !== null || r.newWords !== null).map((r) => [r.nowText, r.newWords])).toEqual([[today[0]!, null]])
  })

  test('one at a time: two requests at once draw one, another draw ends the one before it, and both stay', async () => {
    const s = await invoices(3, 4)
    const both = await Promise.all([draw(s, [P.anna]), draw(s, [P.anna])])
    expect(both.map((r) => r.status).toSorted()).toEqual([201, 409])
    const first = RuleSample.parse(both.find((r) => r.status === 201)!.body)
    const refusal = both.find((r) => r.status === 409)!.body.error.details
    expect(refusal).toEqual({ reason: 'sample_open', sampleId: first.id })
    await gradeAll(s, first.id, P.anna, undefined, 2)
    expect(answered(await draw(s, [P.ben], { instead: Bun.randomUUIDv7() }))).toEqual([409, 'conflict', 'sample_open'])

    const second = await drawn(s, [P.ben], { instead: first.id })
    expect([second.number, second.state, second.seed === first.seed]).toEqual([2, 'open', false])
    const now = await view(s)
    expect(now.samples.map((x) => [x.number, x.state, x.graded])).toEqual([[2, 'open', 0], [1, 'ended', 2]])
    expect(now.sample!.id).toBe(second.id)
    expect((await view(s, P.editor, `&sample=${first.id}`)).sample).toMatchObject({ id: first.id, state: 'ended', graded: 2, endedBy: { id: P.editor.userId }, more: 0 })
    expect(answered(await askNext(s, second.id, P.anna))).toEqual([403, 'forbidden', null])
  })
})

// ── whose turn ──────────────────────────────────────────────────────────────

describe('grading together', () => {
  test('two people never get the same rule; who stops leaves the rest to the others; a reload shows the same one', async () => {
    const s = await invoices(4, 8)
    const { id } = await drawn(s, [P.anna, P.ben])
    const [a, b] = await Promise.all([next(s, id, P.anna), next(s, id, P.ben)])
    expect([a.next!.place, b.next!.place].toSorted()).toEqual([1, 2])
    // the words of the draw, the feature, and nothing that somebody else said
    expect(a.next).toMatchObject({ now: 'same', nowText: null, answers: [], feature: { id: expect.any(String) }, ref: expect.stringMatching(/^REQ-(INV|LET)-\d{4}$/) })
    expect((await next(s, id, P.anna)).next!.id).toBe(a.next!.id)

    // Anna stops. After a quarter of an hour her rule goes to Ben as well
    const { graded, last } = await gradeAll(s, id, P.ben)
    expect(graded.map((r) => r.id)).not.toContain(a.next!.id)
    expect([last.next, last.waits]).toEqual([null, 'others'])
    w.clock.now += 15 * 60_000
    const left = await gradeAll(s, id, P.ben)
    expect(left.graded.map((r) => r.id)).toEqual([a.next!.id])
    // two rules of twelve are for a second person: Anna gets them, and is not told
    const twice = (await kept(s)).filter((r) => r.twice).length
    const again = await gradeAll(s, id, P.anna)
    expect(left.last.sample.state).toBe('all')
    expect(again.graded).toEqual([])
    expect(twice).toBeGreaterThan(0)
  })

  test('one in ten goes to two people, neither is told, and how often they agree is counted', async () => {
    const s = await invoices(20, 20)
    const { id } = await drawn(s, [P.anna, P.ben])
    const seen = new Map<string, number>()
    let turn = 0
    const [first, second] = [P.anna, P.ben]
    // they take turns; Ben says of the first rule that both get that it is wrong
    let disagreed = false
    for (let running = true; running; ) {
      running = false
      for (const who of [first, second]) {
        const { next: rule } = await next(s, id, who)
        if (!rule) continue
        running = true
        expect(rule.answers).toEqual([])
        const isSecond = seen.has(rule.id)
        const wrong = isSecond && !disagreed
        if (wrong) disagreed = true
        await grade(s, id, who, rule.id, { answer: wrong ? 'wrong' : 'right' })
        if (wrong) {
          // the one who was first says something else, and is still the first
          const other = who === first ? second : first
          const { sample: now } = await grade(s, id, other, rule.id, { answer: 'handbook', right: `${rule.text} At once.` })
          expect(now.answers).toMatchObject({ handbook: 1, wrong: 0 })
          await grade(s, id, other, rule.id, { answer: 'right' })
        }
        seen.set(rule.id, (seen.get(rule.id) ?? 0) + 1)
        if (++turn % 50 === 49) w.clock.now += 61_000
      }
    }
    const { sample } = await view(s)
    const twice = [...seen.values()].filter((v) => v === 2).length
    expect(twice).toBeGreaterThanOrEqual(3)
    expect([...seen.values()].every((v) => v <= 2)).toBe(true)
    expect(sample!.twice).toEqual({ graded: twice, agree: twice - 1 })
    // the first answer counts: the figure says that all are right
    expect(sample).toMatchObject({ state: 'all', graded: 40, answers: { right: 40, wrong: 0 }, figure: { share: 1, from: 1, to: 1 }, stand: 'met' })
    expect((await rules(s, id, 'differ')).items).toHaveLength(1)
    const said = (await rules(s, id, 'differ')).items[0]!.answers.filter((a) => a.replacedAt === null)
    expect(said.map((a) => [a.answer, a.counts])).toEqual([['right', true], ['wrong', false]])
  })

  test('a rule that somebody was not given is not graded: nobody chooses', async () => {
    const s = await invoices(3, 3)
    const { id } = await drawn(s, [P.anna, P.ben])
    const { next: given } = await next(s, id, P.anna)
    const [other] = (await w.t.admin`select id from rule_sample_rules where sample_id = ${id} and id <> ${given!.id} order by place limit 1`) as Array<{ id: string }>
    expect(answered(await say(s, id, P.anna, other!.id, { answer: 'right' }))).toEqual([409, 'conflict', 'rule_not_given'])
    expect(answered(await say(s, id, P.ben, given!.id, { answer: 'right' }))).toEqual([409, 'conflict', 'rule_not_given'])
    expect(answered(await say(s, id, P.anna, Bun.randomUUIDv7(), { answer: 'right' }))).toEqual([404, 'not_found', null])
    // the lease is over and Ben graded it meanwhile: Anna's answer is a second one
    w.clock.now += 15 * 60_000
    const { next: same } = await next(s, id, P.ben)
    expect(same!.id).toBe(given!.id)
    await grade(s, id, P.ben, same!.id, { answer: 'right' })
    const late = await grade(s, id, P.anna, given!.id, { answer: 'wrong' })
    expect(late.sample).toMatchObject({ graded: 1, answers: { right: 1, wrong: 0 }, twice: { graded: 1, agree: 0 } })
    // who answered first is still the one who counts after another answer of theirs
    const changedMind = await grade(s, id, P.ben, same!.id, { answer: 'wrong' })
    expect(changedMind.sample).toMatchObject({ graded: 1, answers: { right: 0, wrong: 1 }, twice: { graded: 1, agree: 1 } })
    expect((await grade(s, id, P.anna, given!.id, { answer: 'right' })).sample).toMatchObject({ graded: 1, answers: { right: 0, wrong: 1 }, twice: { graded: 1, agree: 0 } })
    // two that both say it is not right agree, whatever they say is wrong with it
    expect((await grade(s, id, P.anna, given!.id, { answer: 'nearly', right: `${given!.text} Not on a holiday.` })).sample).toMatchObject({ graded: 1, twice: { graded: 1, agree: 1 } })
  })

  test('who draws sees all answers, but not while they grade: the second one is not led by the first', async () => {
    const s = await invoices(20, 0)
    const { id } = await drawn(s, [P.anna, P.editor])
    const first = (await gradeAll(s, id, P.anna, undefined, 19)).graded.map((r) => r.id)
    const { graded } = await gradeAll(s, id, P.editor)
    const second = graded.filter((r) => first.includes(r.id)).map((r) => r.id)
    expect([second.length > 0, graded.flatMap((r) => r.answers)]).toEqual([true, []])
    expect((await rules(s, id, 'all')).items.find((r) => r.id === second[0])!.answers).toHaveLength(2)
  })

  test('the same answer twice is one answer, also when it was the last one', async () => {
    const s = await invoices(2, 0)
    const { id } = await drawn(s, [P.anna])
    const { next: rule } = await next(s, id, P.anna)
    const [a, b] = await Promise.all([say(s, id, P.anna, rule!.id, { answer: 'right' }), say(s, id, P.anna, rule!.id, { answer: 'right' })])
    expect([a.status, b.status]).toEqual([200, 200])
    expect([GradedRule.parse(a.body).next!.id, GradedRule.parse(a.body).effect]).toEqual([GradedRule.parse(b.body).next!.id, GradedRule.parse(b.body).effect])
    const last = GradedRule.parse(b.body).next!
    expect((await grade(s, id, P.anna, last.id, { answer: 'right' })).sample.state).toBe('all')
    expect(await grade(s, id, P.anna, last.id, { answer: 'right' })).toMatchObject({ sample: { state: 'all', graded: 2 }, next: null, waits: 'none', effect: 'confirmed' })
    expect(answered(await say(s, id, P.anna, last.id, { answer: 'wrong' }))).toEqual([409, 'conflict', 'sample_ended'])
    const [{ count }] = (await w.t.admin`select count(*)::int as count from rule_sample_grades where sample_id = ${id}`) as [{ count: number }]
    expect(count).toBe(2)
  })
})

// ── what an answer does ─────────────────────────────────────────────────────

describe('what a grade does in the project', () => {
  test('right confirms the rule, in the name of who graded it', async () => {
    const s = await invoices(2, 0)
    const { id } = await drawn(s, [P.anna])
    const { next: rule } = await next(s, id, P.anna)
    expect((await ruleOf(rule!)).certainty!.state).toBe('read')
    const done = await grade(s, id, P.anna, rule!.id, { answer: 'right' })
    expect([done.effect, done.point]).toEqual(['confirmed', null])
    expect((await ruleOf(rule!)).certainty).toMatchObject({ state: 'confirmed', confirmation: { byName: 'Anna Arndt', current: true } })
    expect(await progress(s)).toMatchObject({ rules: 1, confirmed: 1 })
  })

  test('nearly makes a suggestion with the right words, and the figure counts it as not right', async () => {
    const s = await invoices(2, 0)
    const { id } = await drawn(s, [P.anna])
    const { next: rule } = await next(s, id, P.anna)
    // the words that it has already are no correction
    for (const same of [rule!.text, ` ${rule!.text.toUpperCase()} `]) expect((await say(s, id, P.anna, rule!.id, { answer: 'nearly', right: same })).status).toBe(400)
    const right = rule!.text.replace('a month', 'a year')
    const done = await grade(s, id, P.anna, rule!.id, { answer: 'nearly', right })
    expect(done.effect).toBe('suggested')
    expect(done.sample.answers).toEqual({ right: 0, nearly: 1, wrong: 0, handbook: 0 })
    expect(await suggestionsOf(s)).toEqual([{ id: expect.any(String), status: 'pending', by: P.anna.userId }])
    expect(await markdownOf(rule!.feature!.id)).toContain(rule!.text)
    // somebody accepts it: the rule has the right words, and is confirmed in them
    const [made] = await suggestionsOf(s)
    expect((await w.call(P.editor, 'POST', `${org()}/suggestions/${made!.id}/accept`, {})).status).toBe(200)
    await until(() => markdownOf(rule!.feature!.id), (m) => m.includes(right))
    expect(await until(async () => (await ruleOf(rule!)).certainty!.state, (x) => x === 'confirmed')).toBe('confirmed')
    // the sample says what was read in the code, not what became of it
    const [shown] = (await rules(s, id, 'not_right')).items
    expect(shown).toMatchObject({ id: rule!.id, text: rule!.text, now: 'words', nowText: right, answers: [{ by: { name: 'Anna Arndt' }, answer: 'nearly', right, counts: true, replacedAt: null }] })
    expect((await view(s)).sample!.answers.nearly).toBe(1)
    // the same words are no correction
    const { next: other } = await next(s, id, P.anna)
    expect(answered(await say(s, id, P.anna, other!.id, { answer: 'nearly', right: other!.text }))).toEqual([400, 'validation_failed', null])
    for (const wrong of [{ answer: 'nearly' }, { answer: 'nearly', right: '  ' }, { answer: 'right', right: 'x' }, { answer: 'handbook' }, { answer: 'maybe' }]) expect((await say(s, id, P.anna, other!.id, wrong as never)).status).toBe(400)
  })

  test('wrong marks the rule; the handbook is right opens a point about the code, and the document stays', async () => {
    const s = await invoices(3, 0)
    const { id } = await drawn(s, [P.anna])
    const { next: one } = await next(s, id, P.anna)
    const wrong = await grade(s, id, P.anna, one!.id, { answer: 'wrong' })
    expect([wrong.effect, wrong.point]).toEqual(['marked', null])
    expect((await ruleOf(one!)).certainty!.state).toBe('read')
    expect((await progress(s)).attention.wrong).toBe(1)

    const two = wrong.next!
    const right = 'The handbook says that it pays nothing.'
    const handbook = await grade(s, id, P.anna, two.id, { answer: 'handbook', right })
    expect([handbook.effect, handbook.point]).toEqual(['point', expect.any(Number)])
    const [point] = await pointsOf(s)
    expect(point).toMatchObject({ key: `OP-${handbook.point}` })
    expect(await suggestionsOf(s)).toEqual([])
    expect(await markdownOf(two.feature!.id)).toContain(two.text)
    expect(handbook.sample).toMatchObject({ graded: 2, answers: { right: 0, nearly: 0, wrong: 1, handbook: 1 } })
  })

  test('an answer that is changed: the first one stays to be read, and what it did is taken back', async () => {
    const s = await invoices(4, 0)
    const { id } = await drawn(s, [P.anna])
    const { next: rule } = await next(s, id, P.anna)
    const right = rule!.text.replace('a month', 'a week')
    await grade(s, id, P.anna, rule!.id, { answer: 'nearly', right })
    const { next: before } = await next(s, id, P.anna)
    const now = await grade(s, id, P.anna, rule!.id, { answer: 'right' })
    expect([now.effect, now.sample.graded, now.sample.answers.right]).toEqual(['confirmed', 1, 1])
    // the rule that waits for them is still theirs
    expect(now.next!.id).toBe(before!.id)
    expect((await suggestionsOf(s)).map((x) => x.status)).toEqual(['withdrawn'])
    expect((await rules(s, id, 'mine', P.anna)).items[0]!.answers.map((a) => [a.answer, a.counts, a.replacedAt !== null])).toEqual([['right', true, false], ['nearly', false, true]])
    // and back to not knowing: the rule is confirmed by nobody, and waits for somebody who does
    const unknown = await grade(s, id, P.anna, rule!.id, { answer: 'unknown' })
    expect([unknown.effect, unknown.nobodyKnows, unknown.sample.graded, unknown.sample.unknown]).toEqual(['none', true, 0, 1])
    expect((await ruleOf(rule!)).certainty!.state).toBe('read')
  })

  test('not knowing changes nothing in the project, and somebody else gets the rule', async () => {
    const s = await invoices(1, 0)
    const { id } = await drawn(s, [P.anna, P.ben])
    const { next: rule } = await next(s, id, P.anna)
    const done = await grade(s, id, P.anna, rule!.id, { answer: 'unknown' })
    expect([done.effect, done.nobodyKnows, done.next, done.waits, done.sample.state, done.sample.graded]).toEqual(['none', undefined, null, 'unknown', 'open', 0])
    expect((await progress(s)).rules).toBe(0)
    expect((await next(s, id, P.ben)).next!.id).toBe(rule!.id)
    const last = await grade(s, id, P.ben, rule!.id, { answer: 'unknown' })
    expect([last.nobodyKnows, last.waits, last.sample.unknown, last.sample.more, last.sample.state]).toEqual([true, 'unknown', 1, 0, 'open'])
    expect((await rules(s, id, 'unknown')).items.map((r) => r.id)).toEqual([rule!.id])
    // a third person is asked, and knows
    await changed(s, id, { personIds: ids(P.anna, P.ben, P.cleo) })
    expect((await grade(s, id, P.cleo, (await next(s, id, P.cleo)).next!.id, { answer: 'right' })).sample).toMatchObject({ state: 'all', graded: 1, unknown: 0 })
  })

  test('other words that an agent proposes for the rule wait for an answer of their own: a grade does not take them away', async () => {
    const s = await invoices(1, 0)
    const { id } = await drawn(s, [P.anna])
    const { next: rule } = await next(s, id, P.anna)
    const made = await w.call(P.editor, 'POST', `${org()}/documents/${rule!.feature!.id}/suggestions`, { kind: 'replace', anchor: { quote: { exact: 'a month' } }, text: 'a week' })
    expect([made.status, made.body.error]).toEqual([201, undefined])
    await w.t.db.withOrg(A, (tx) => propose(tx, [{ ruleId: rule!.ruleId!, personId: P.anna.userId, suggestionId: made.body.id, text: rule!.text.replace('a month', 'a week'), why: 'The code says a week.' }], P.editor.userId, new Date(w.clock.now)), { userId: P.editor.userId })
    const waits = async () => w.t.db.withOrg(A, (tx) => checksOfRules(tx, [rule!.ruleId!]), { userId: P.anna.userId })
    const before = await waits()
    expect(before.map((c) => [c.expertId, c.state, c.proposal?.suggestionId])).toEqual([[P.anna.userId, 'waiting', made.body.id]])
    const done = await grade(s, id, P.anna, rule!.id, { answer: 'right' })
    expect([done.effect, done.sample.graded, done.sample.answers.right]).toEqual(['none', 1, 1])
    expect(await waits()).toEqual(before)
  })

  test('a rule with other words by now is graded as it was drawn, and nothing happens in the document', async () => {
    const s = await invoices(3, 0)
    const { id } = await drawn(s, [P.anna])
    const { next: rule } = await next(s, id, P.anna)
    const f = s.features[0]!
    const others = f.texts.map((t) => (t === rule!.text ? t.replace('pays', 'gets') : t))
    await write(f.id, markdown({ ...f, texts: others }))
    await until(() => markdownOf(f.id), (m) => m.includes('gets'))
    const shown = (await next(s, id, P.anna)).next!
    expect([shown.text, shown.now, shown.nowText]).toEqual([rule!.text, 'words', rule!.text.replace('pays', 'gets')])
    const done = await grade(s, id, P.anna, rule!.id, { answer: 'right' })
    expect([done.effect, done.sample.graded, done.sample.answers.right]).toEqual(['none', 1, 1])
    expect((await ruleOf(rule!)).certainty!.state).not.toBe('confirmed')

    // the line is gone, and then the whole document
    const two = done.next!
    await write(f.id, markdown({ ...f, texts: others.map((t) => (t === two.text ? '' : t)) }))
    await until(() => markdownOf(f.id), (m) => !m.includes(two.text))
    expect((await next(s, id, P.anna)).next).toMatchObject({ id: two.id, now: 'gone', text: two.text, ruleId: null })
    const three = (await grade(s, id, P.anna, two.id, { answer: 'wrong' })).next!
    expect((await w.call(P.owner, 'DELETE', `${org()}/documents/${f.id}`)).status).toBeLessThan(300)
    expect((await next(s, id, P.anna)).next).toMatchObject({ id: three.id, now: 'gone', feature: null, title: three.title })
    expect(await grade(s, id, P.anna, three.id, { answer: 'right' })).toMatchObject({ effect: 'none', sample: { state: 'all', graded: 3 } })
    // another draw has none of them
    expect(answered(await draw(s, [P.anna]))).toEqual([409, 'conflict', 'no_rules'])
  })

  test('who draws is told how many of the rules that are left have other words by now; who grades is not', async () => {
    const s = await invoices(4, 0)
    const { id, reworded } = await drawn(s, [P.anna])
    expect(reworded).toBe(0)
    const f = s.features[0]!
    const { next: first } = await next(s, id, P.anna)
    const [a, b] = f.texts.filter((t) => t !== first!.text) as [string, string]
    // three are rewritten, one of them the rule that is graded next; one line goes
    const other = (t: string) => (t === first!.text || t === a ? t.replace('pays', 'gets') : t === b ? '' : t)
    await write(f.id, markdown({ ...f, texts: f.texts.map(other) }))
    await until(() => markdownOf(f.id), (m) => m.includes('gets') && !m.includes(b))
    // the page is the first one to read the text of now
    expect((await view(s)).sample!.reworded).toBe(3)
    expect([(await view(s, P.anna)).sample!.reworded, (await view(s, P.viewer)).sample!.reworded]).toEqual([0, 0])
    // a rule that was graded is not left
    await grade(s, id, P.anna, first!.id, { answer: 'wrong' })
    expect((await view(s)).sample!.reworded).toBe(2)
    // the old words come back: nothing to say of that rule
    await write(f.id, markdown({ ...f, texts: f.texts.map((t) => (t === b ? '' : t)) }))
    await until(() => markdownOf(f.id), (m) => !m.includes('gets'))
    expect((await view(s)).sample!.reworded).toBe(1)
    await w.call(P.owner, 'DELETE', `${org()}/documents/${f.id}`)
    expect((await view(s)).sample!.reworded).toBe(3)
    await changed(s, id, { end: true })
    expect((await view(s)).sample!).toMatchObject({ state: 'ended', reworded: 0 })
    expect((await view(s, P.anna)).sample!.mine).toEqual({ isAsked: true, graded: 1, left: 0 })
  })

  test('when the words change in the moment between the grade and what it does, the grade stands and nothing else happens', async () => {
    const s = await invoices(2, 0)
    const { id } = await drawn(s, [P.anna])
    const { next: rule } = await next(s, id, P.anna)
    const f = s.features[0]!
    const db: typeof w.t.db = Object.create(w.t.db, {
      withOrg: {
        value: async (...args: Parameters<typeof w.t.db.withOrg>) => {
          const result = await w.t.db.withOrg(...args)
          if (args[2]?.name !== 'specs.rule_samples.check') return result
          await write(f.id, markdown({ ...f, texts: f.texts.map((t) => (t === rule!.text ? t.replace('pays', 'gets') : t)) }))
          await until(() => markdownOf(f.id), (m) => m.includes('gets'))
          return result
        },
      },
    })
    const res = await w.app({ deps: { db } }).call(P.anna, 'POST', `${base(s)}/${id}/rules/${rule!.id}/grade`, { answer: 'right' })
    expect([res.status, res.body.error]).toEqual([200, undefined])
    expect(GradedRule.parse(res.body)).toMatchObject({ effect: 'none', point: null, sample: { graded: 1, answers: { right: 1 } } })
    expect((await ruleOf(rule!)).certainty!.state).not.toBe('confirmed')
  })

  test('other code under the same words is said, and the answer still counts', async () => {
    const s = await invoices(2, 0)
    const { id } = await drawn(s, [P.anna])
    const { next: rule } = await next(s, id, P.anna)
    await w.t.admin`update requirement_source_code set lines = 'COMPUTE X = Z' where project_id = ${s.id}`
    expect((await next(s, id, P.anna)).next).toMatchObject({ id: rule!.id, now: 'code', nowText: null })
    expect((await grade(s, id, P.anna, rule!.id, { answer: 'right' })).effect).toBe('confirmed')
  })

  test('two people have to confirm a rule: the first one alone does not', async () => {
    const s = await invoices(1, 0)
    const f = s.features[0]!
    expect((await w.call(P.editor, 'POST', `${org()}/spec-projects/${s.id}/rule-checks`, { areas: [{ documentId: f.id, personIds: ids(P.ben, P.cleo) }], needed: 2 })).status).toBe(200)
    const { id } = await drawn(s, [P.anna])
    const { next: rule } = await next(s, id, P.anna)
    const done = await grade(s, id, P.anna, rule!.id, { answer: 'right' })
    expect([done.effect, done.sample.graded]).toEqual(['marked', 1])
    const checks = await w.t.db.withOrg(A, (tx) => checksOfRules(tx, [rule!.ruleId!]), { userId: P.anna.userId })
    expect(checks.map((c) => [c.expertId, c.needed])).toEqual(expect.arrayContaining(ids(P.anna, P.ben, P.cleo).map((id) => [id, 2])))
  })
})

// ── how sure ────────────────────────────────────────────────────────────────

describe('how sure', () => {
  test('a figure from twenty grades on, more rules when too many are wrong, and the end by itself', async () => {
    const s = await invoices(60, 240)
    const { id, firstSize } = await drawn(s, [P.anna])
    expect(firstSize).toBeWithin(90, 180)
    const early = await gradeAll(s, id, P.anna, undefined, 19)
    expect([early.last.sample.graded, early.last.sample.figure]).toEqual([19, null])
    // nor does any area say one of its own, though some of its rules are graded
    expect(early.last.sample.layers.filter((l) => l.graded > 0).map((l) => l.figure)).toEqual(early.last.sample.layers.flatMap((l) => (l.graded > 0 ? [null] : [])))
    // a third of the next ones is wrong: many more are needed
    const bad = await gradeAll(s, id, P.anna, (_, i) => (i % 3 === 0 ? { answer: 'wrong' } : { answer: 'right' }), 21)
    expect(bad.last.sample.graded).toBe(40)
    expect(bad.last.sample.figure!.share).toBeWithin(0.7, 0.95)
    expect(bad.last.sample.figure!.from).toBeLessThan(bad.last.sample.figure!.share)
    expect(bad.last.sample.layers.map((l) => l.figure !== null)).toEqual(bad.last.sample.layers.map((l) => l.graded >= 20))
    expect(bad.last.sample.layers.some((l) => l.figure !== null)).toBe(true)
    expect(bad.last.sample.size).toBeGreaterThan(firstSize)
    // it still says how many it was to be, and home and page name the same numbers
    expect(bad.last.sample).toMatchObject({ firstSize, mine: { left: bad.last.sample.size - 40 } })
    expect((await waiting(s, P.anna)).items).toMatchObject([{ waiting: bad.last.sample.size - 40, size: bad.last.sample.size }])
    expect(bad.last.sample.stand).toBeNull()
    expect(await experts(s)).toMatchObject({ state: 'going', numbers: { sample: { id, graded: 40, size: bad.last.sample.size, figure: bad.last.sample.figure } } })

    const all = await gradeAll(s, id, P.anna)
    const { sample } = all.last
    expect(['enough', 'all']).toContain(sample.state)
    expect(sample.graded).toBeGreaterThanOrEqual(firstSize)
    expect([sample.more, sample.stand]).toEqual([0, sample.figure!.to < GOAL.share ? 'missed' : sample.figure!.share >= GOAL.share ? 'met' : 'possible'])
    // the lists say the same as the figure
    expect((await rules(s, id, 'not_right')).total).toBe(7)
    expect((await rules(s, id, 'all', P.editor, '&limit=50')).total).toBe(sample.graded)
    // page after page each rule comes once
    const places: number[] = []
    for (let cursor: number | null = 0; cursor !== null; ) {
      const page = await rules(s, id, 'all', P.editor, `&limit=40${cursor === 0 ? '' : `&cursor=${cursor}`}`)
      places.push(...page.items.map((r) => r.place))
      cursor = page.nextCursor
    }
    expect(places).toEqual([...new Set(places)].sort((x, y) => x - y))
    expect(places).toHaveLength(sample.graded)
    expect(await experts(s)).toMatchObject({ state: sample.stand === 'missed' ? 'needs_you' : expect.any(String), numbers: { sample: { state: sample.state } } })
    expect(answered(await say(s, id, P.anna, all.graded[0]!.id, { answer: 'wrong' }))).toEqual([409, 'conflict', 'sample_ended'])
  })

  test('it says that most of the next rules are where money moves, when they are', async () => {
    for (const [moneyRules, plainRules, isMoney] of [[200, 40, true], [20, 220, false]] as const) {
      const s = await invoices(moneyRules, plainRules)
      const { id } = await drawn(s, [P.anna])
      const { last } = await gradeAll(s, id, P.anna, (_, i) => (i % 3 === 0 ? { answer: 'wrong' } : { answer: 'right' }), 30)
      expect([moneyRules, last.sample.more > 0, last.sample.moreOfMoney]).toEqual([moneyRules, true, isMoney])
    }
  })

  test('when enough are right it ends at the number it began with, and what nobody looked at was never part of it', async () => {
    const s = await invoices(60, 240)
    const { id, firstSize } = await drawn(s, [P.anna])
    const { graded, last } = await gradeAll(s, id, P.anna)
    expect(last.sample).toMatchObject({ state: 'enough', stand: 'met', figure: { share: 1, to: 1 } })
    expect(graded.length).toBe(last.sample.graded)
    // looked at after each twenty, so up to nineteen more
    expect(graded.length).toBeWithin(firstSize, firstSize + 20)
    expect(last.sample.figure!.from).toBeGreaterThan(0.94)
    expect(last.sample.size).toBe(graded.length)
    expect(await experts(s)).toMatchObject({ state: 'done' })
    const changes = (await w.t.admin`select data ->> 'change' as change, count(*)::int as n from spec_activity where project_id = ${s.id} and verb = 'specs.rule_sample.changed' group by 1 order by 1`) as Array<{ change: string; n: number }>
    expect(changes).toEqual([{ change: 'drawn', n: 1 }, { change: 'enough', n: 1 }, { change: 'graded', n: graded.length }])
  })

  test('rules that nobody knows are replaced by the next ones', async () => {
    const s = await invoices(60, 240)
    const { id, firstSize } = await drawn(s, [P.anna])
    const { last } = await gradeAll(s, id, P.anna, (_, i) => ({ answer: i < 5 ? 'unknown' : 'right' }))
    expect(last.sample).toMatchObject({ state: 'enough', unknown: 5 })
    expect(last.sample.graded).toBeGreaterThanOrEqual(firstSize)
    expect(last.sample.size).toBe(last.sample.graded + 5)
  })
})

// ── who may what ────────────────────────────────────────────────────────────

describe('who may what', () => {
  test('who edits draws, who was asked grades, who reads reads, and nobody else', async () => {
    const s = await invoices(4, 0)
    for (const who of [P.anna, P.viewer]) expect(answered(await draw(s, [P.anna], {}, who))).toEqual([403, 'forbidden', null])
    for (const who of [P.stranger, P.outsider]) expect((await draw(s, [P.anna], {}, who)).status).toBe(404)
    const { id } = await drawn(s, [P.anna])
    const { next: rule } = await next(s, id, P.anna)
    await grade(s, id, P.anna, rule!.id, { answer: 'wrong' })

    // everybody who reads the documents sees how far it is; who graded what is for who draws
    const seen = await view(s, P.viewer)
    expect(seen.allowed).toEqual([])
    expect(seen.sample).toMatchObject({ graded: 1, answers: { wrong: 1 }, people: [], mine: { isAsked: false, graded: 0 } })
    expect([(await view(s, P.anna)).allowed, (await view(s, P.anna)).sample!.mine]).toEqual([['grade'], { isAsked: true, graded: 1, left: 3 }])
    expect((await view(s)).allowed).toEqual(['draw', 'grade'])
    expect((await rules(s, id, 'mine', P.anna)).items).toHaveLength(1)
    expect((await rules(s, id, 'mine', P.ben)).items).toEqual([])
    for (const who of [P.anna, P.viewer]) expect(answered(await w.call(who, 'GET', `${base(s)}/${id}/rules?show=all`))).toEqual([403, 'forbidden', null])

    for (const who of [P.ben, P.editor, P.viewer]) {
      expect(answered(await askNext(s, id, who))).toEqual([403, 'forbidden', null])
      expect(answered(await say(s, id, who, rule!.id, { answer: 'right' }))).toEqual([403, 'forbidden', null])
    }
    for (const who of [P.anna, P.viewer]) expect(answered(await change(s, id, { end: true }, who))).toEqual([403, 'forbidden', null])
    for (const who of [P.stranger, P.outsider]) {
      const all = [w.call(who, 'GET', `${base(s)}?system=${s.system}`), w.call(who, 'GET', `${base(s)}/plan?system=${s.system}&share=0.97&within=0.03`), askNext(s, id, who), say(s, id, who, rule!.id, { answer: 'right' }), change(s, id, { end: true }, who), w.call(who, 'GET', `${base(s)}/${id}/rules`)]
      for (const res of await Promise.all(all)) expect([404, 403]).toContain(res.status)
      for (const res of await Promise.all(all)) expect(JSON.stringify(res.body)).not.toContain(SECRET)
    }
  })

  test('#2544: once the system is switched off, who saw everybody\u2019s answers sees them still; nobody draws or grades', async () => {
    const s = await invoices(4, 0)
    const { id } = await drawn(s, [P.anna, P.ben])
    for (const [who, answer] of [[P.anna, 'wrong'], [P.ben, 'right']] as const) await grade(s, id, who, (await next(s, id, who)).next!.id, { answer })
    const seenBy = async (who: Person) => {
      const { sample } = await view(s, who)
      return { ...sample!, mine: null, people: sample!.people.map((x) => ({ ...x, mayGrade: null })) }
    }
    const all = (who: Person) => w.call(who, 'GET', `${base(s)}/${id}/rules?show=all`)
    const before = { sample: await seenBy(P.editor), all: (await rules(s, id, 'all')).items.map((r) => [r.text, r.answers.map((g) => [g.by?.name, g.answer])]) }
    // the same rule comes to both of them now and then
    expect((await rules(s, id, 'all')).items.flatMap((r) => r.answers)).toHaveLength(2)
    const open = await switchOff(w.t.admin, A, s.id)
    for (const who of [P.editor, P.owner]) {
      expect((await view(s, who)).allowed).toEqual([])
      expect(await seenBy(who)).toEqual(before.sample)
      expect((await rules(s, id, 'all', who)).items.map((r) => [r.text, r.answers.map((g) => [g.by?.name, g.answer])])).toEqual(before.all)
    }
    for (const who of [P.anna, P.viewer]) {
      expect((await view(s, who)).sample!.people).toEqual([])
      expect(answered(await all(who))).toEqual([403, 'forbidden', null])
    }
    expect((await rules(s, id, 'mine', P.anna)).items).toHaveLength(1)
    for (const res of [await draw(s, [P.anna]), await change(s, id, { end: true }), await askNext(s, id, P.anna)]) expect(answered(res).slice(0, 2)).toEqual([403, 'forbidden'])
    await open()
    expect((await view(s)).allowed).toEqual(['draw', 'grade'])
  })

  test('another project has none of it', async () => {
    const [s, other] = [await invoices(2, 0), await invoices(2, 0)]
    const { id } = await drawn(s, [P.anna])
    const { next: rule } = await next(s, id, P.anna)
    const mixed = { ...other, system: other.system }
    expect(answered(await askNext(mixed, id, P.anna))).toEqual([404, 'not_found', null])
    expect(answered(await say(mixed, id, P.anna, rule!.id, { answer: 'right' }))).toEqual([404, 'not_found', null])
    expect(answered(await change(mixed, id, { end: true }))).toEqual([404, 'not_found', null])
    expect(answered(await w.call(P.editor, 'GET', `${base(other)}?system=${s.system}`))).toEqual([404, 'not_found', null])
    expect(answered(await draw({ ...other, system: s.system }, [P.anna]))).toEqual([404, 'not_found', null])
  })

  test('who is taken out grades no more and keeps their answers; who comes in is told once', async () => {
    const s = await invoices(40, 0)
    const { id } = await drawn(s, [P.anna, P.editor])
    const told = async (p: Person) => (await w.t.admin`select payload from notifications where type = 'specs.rule_samples.asked' and user_id = ${p.userId} and payload ->> 'projectId' = ${s.id}`) as Array<{ payload: Record<string, unknown> }>
    expect((await told(P.anna)).map((x) => x.payload)).toEqual([{ projectId: s.id, projectKey: s.key, systemId: s.system, count: 40, actorName: 'Eve Editor' }])
    // nobody is told of what they asked of themselves
    expect(await told(P.editor)).toEqual([])
    const { graded, last } = await gradeAll(s, id, P.anna, undefined, 2)
    const held = last.next!

    const now = await changed(s, id, { personIds: ids(P.ben) })
    expect(now.people.map((p) => [p.name, p.graded, p.mayGrade])).toEqual([['Ben Beck', 0, true], ['Anna Arndt', 2, false]])
    expect(now.graded).toBe(2)
    expect(answered(await askNext(s, id, P.anna))).toEqual([403, 'forbidden', null])
    // the rule that Anna had is free at once: no quarter of an hour goes by
    expect((await gradeAll(s, id, P.ben, undefined, 3)).graded.map((r) => r.id)).toContain(held.id)
    await changed(s, id, { personIds: ids(P.ben, P.anna) })
    expect((await told(P.ben)).length).toBe(1)
    expect((await told(P.anna)).length).toBe(1)
    expect((await rules(s, id, 'mine', P.anna)).items.map((r) => r.id)).toEqual(graded.map((r) => r.id).toSorted((a, b) => graded.findIndex((r) => r.id === a) - graded.findIndex((r) => r.id === b)))
    // the same list again is no change
    const count = async () => Number(((await w.t.admin`select count(*)::int as n from spec_activity where project_id = ${s.id} and data ->> 'change' = 'people'`) as Array<{ n: number }>)[0]!.n)
    const before = await count()
    await changed(s, id, { personIds: ids(P.anna, P.ben) })
    expect(await count()).toBe(before)
    for (const wrong of [{}, { personIds: null }, { personIds: ids(P.viewer) }, { end: false }, { end: true, personIds: ids(P.anna) }]) expect((await change(s, id, wrong)).status).toBe(400)
  })

  test('#2523: two people change who grades from the same moment: both changes hold', async () => {
    const s = await invoices(40, 0)
    const { id } = await drawn(s, [P.anna])
    const graders = async () => (await view(s)).sample!.people.filter((p) => p.mayGrade).map((p) => p.id).toSorted()
    const was = { personIds: ids(P.anna) }
    await changed(s, id, { personIds: ids(P.anna, P.ben), was })
    await changed(s, id, { personIds: ids(P.anna, P.cleo), was })
    expect(await graders()).toEqual(ids(P.anna, P.ben, P.cleo).toSorted())
    // one takes Ben out while the other one puts the editor in
    const all = { personIds: ids(P.anna, P.ben, P.cleo) }
    await changed(s, id, { personIds: ids(P.anna, P.cleo), was: all })
    await changed(s, id, { personIds: ids(P.anna, P.ben, P.cleo, P.editor), was: all })
    expect(await graders()).toEqual(ids(P.anna, P.cleo, P.editor).toSorted())
    // who does not say whom they saw goes on as before
    await changed(s, id, { personIds: ids(P.ben) })
    expect(await graders()).toEqual(ids(P.ben))
    expect((await change(s, id, { was })).status).toBe(400)
  })

  test('the only one who could know the last rule is taken out: the sample goes on or ends at once, it does not stand still', async () => {
    const s = await invoices(60, 60)
    const { id } = await drawn(s, [P.anna, P.ben], { goal: { share: 0.9, within: 0.1 } })
    const { last } = await gradeAll(s, id, P.anna, (_, i) => ({ answer: i === 0 ? 'unknown' : 'right' }))
    // Ben may know it
    expect([last.sample.state, last.sample.graded, last.sample.unknown, last.waits]).toEqual(['open', last.sample.size - 1, 0, 'unknown'])
    const now = await changed(s, id, { personIds: ids(P.anna) })
    expect([now.graded, now.unknown]).toEqual([last.sample.graded, 1])
    if (now.state === 'open') expect((await next(s, id, P.anna)).next).not.toBeNull()
    else expect(now.state).toBe('enough')
  })

  test('who may not suggest any more grades no more, and the sample says so', async () => {
    const s = await invoices(4, 0)
    const { id } = await drawn(s, [P.anna])
    const { next: rule } = await next(s, id, P.anna)
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, actor(P.owner), s.id, P.anna.userId, 'viewer'), { userId: P.owner.userId })
    expect(answered(await say(s, id, P.anna, rule!.id, { answer: 'right' }))).toEqual([403, 'forbidden', null])
    expect((await view(s)).sample!.people).toEqual([{ id: P.anna.userId, name: 'Anna Arndt', graded: 0, mayGrade: false }])
    expect((await view(s, P.anna)).sample!.mine.isAsked).toBe(false)
  })

  test('a person ends it, once; nobody grades it then', async () => {
    const s = await invoices(4, 0)
    const { id } = await drawn(s, [P.anna])
    const { next: rule } = await next(s, id, P.anna)
    const ended = await changed(s, id, { end: true })
    expect([ended.state, ended.endedBy!.name, ended.more, ended.stand]).toEqual(['ended', 'Eve Editor', 0, null])
    expect((await changed(s, id, { end: true })).endedAt).toBe(ended.endedAt)
    expect(answered(await say(s, id, P.anna, rule!.id, { answer: 'right' }))).toEqual([409, 'conflict', 'sample_ended'])
    expect(answered(await change(s, id, { personIds: ids(P.ben) }))).toEqual([409, 'conflict', 'sample_ended'])
    expect(await next(s, id, P.anna)).toMatchObject({ next: null, waits: 'none', sample: { state: 'ended' } })
    const [{ n: ends }] = (await w.t.admin`select count(*)::int as n from spec_activity where project_id = ${s.id} and data ->> 'change' = 'ended'`) as [{ n: number }]
    expect(ends).toBe(1)
    // the step says what it said before there was a sample
    expect(await experts(s)).toMatchObject({ state: 'not_begun', numbers: { sample: { state: 'ended' } } })
  })

  test('what waits for whom is said beside their own rules and on their home, exactly as long as they get a rule', async () => {
    const s = await invoices(4, 8)
    expect((await waiting(s, P.anna)).count).toBe(0)
    const { id } = await drawn(s, [P.anna, P.ben, P.editor])
    const { items, count } = await waiting(s, P.anna)
    expect(count).toBe(12)
    expect(items).toMatchObject([{ kind: 'rule_sample', id: `rule_sample:${id}`, systemId: s.system, action: 'answer', weight: 'stops_others', byAgent: false, person: { name: 'Eve Editor' } }])
    // who asked themselves was asked by nobody, and who was not asked has nothing
    expect((await waiting(s, P.editor)).items).toMatchObject([{ person: null, waiting: 12 }])
    for (const who of [P.cleo, P.viewer, P.owner]) expect((await waiting(s, who)).items).toEqual([])
    await changed(s, id, { personIds: ids(P.anna, P.ben) })
    expect((await waiting(s, P.editor)).items).toEqual([])

    // Anna has the first rule before her: it waits for her, and not for Ben
    await next(s, id, P.anna)
    expect([(await waiting(s, P.anna)).count, (await waiting(s, P.ben)).count]).toEqual([12, 11])
    // through the whole sample, with rules that go to two people and rules that nobody knows: the number and the page agree
    const seen: number[] = []
    for (let i = 0, idle = 0; idle < 2; i++) {
      const who = i % 2 === 0 ? P.ben : P.anna
      const { count: before } = await waiting(s, who)
      const { next: rule, sample } = await next(s, id, who)
      expect([i, before > 0]).toEqual([i, rule !== null])
      seen.push(before)
      idle = rule === null ? idle + 1 : 0
      if (!rule) continue
      await grade(s, id, who, rule.id, { answer: i % 5 === 0 ? 'unknown' : 'right' })
      if (sample.state !== 'open') break
    }
    expect(seen.length).toBeGreaterThan(12)
    expect((await view(s)).sample!.state).toBe('all')
    expect([(await waiting(s, P.anna)).items, (await waiting(s, P.ben)).items]).toEqual([[], []])
  })

  test('a rule for two people waits for the second one, one that somebody no longer knows for the next, and one that was not drawn for nobody', async () => {
    const s = await invoices(4, 0)
    const { id } = await drawn(s, [P.anna, P.ben])
    const sql = w.t.admin
    // Anna answers the first three; the first is for two people, and the fourth is not drawn (yet)
    await sql`update rule_sample_rules set is_double = (place = 1) where sample_id = ${id}`
    await sql`update rule_sample_layers set size = 3 where sample_id = ${id}`
    await sql`update rule_samples set size = 3, first_size = 3 where id = ${id}`
    expect([(await waiting(s, P.anna)).count, (await waiting(s, P.ben)).count]).toEqual([3, 3])
    const places = [1, 2].map(() => next(s, id, P.anna))
    const first = (await places[0]!).next!
    await places[1]
    await grade(s, id, P.anna, first.id, { answer: 'right' })
    const second = (await next(s, id, P.anna)).next!
    await grade(s, id, P.anna, second.id, { answer: 'right' })
    // the third is before Anna now, the second is answered: only the first, which goes to two, is there for Ben
    expect([(await waiting(s, P.anna)).count, (await waiting(s, P.ben)).count]).toEqual([1, 1])
    // she takes back what she knew: what replaced her answer counts, not the answer
    await grade(s, id, P.anna, second.id, { answer: 'unknown' })
    expect([(await waiting(s, P.anna)).count, (await waiting(s, P.ben)).count]).toEqual([1, 2])
  })

  test('nothing of a sample is said to somebody who sees a part of the project only', async () => {
    const s = await invoices(4, 0)
    await drawn(s, [P.anna])
    expect((await waiting(s, P.anna)).count).toBe(4)
    const [feature] = (await w.t.admin`select document_id as id from rule_sample_rules where project_id = ${s.id} and document_id is not null limit 1`) as Array<{ id: string }>
    await w.t.admin`delete from spec_project_members where project_id = ${s.id} and user_id = ${P.anna.userId}`
    await w.t.admin`insert into spec_project_area_members (org_id, project_id, user_id, role, created_at, updated_at) values (${A}, ${s.id}, ${P.anna.userId}, 'commenter', now(), now())`
    await w.t.admin`insert into spec_project_area_features (org_id, project_id, user_id, document_id) values (${A}, ${s.id}, ${P.anna.userId}, ${feature!.id})`
    // the page of the rules to check is not theirs at all, their home is, and has nothing of the sample
    expect((await w.call(P.anna, 'GET', `${org()}/spec-projects/${s.id}/rule-checks/mine`)).status).toBe(404)
    const home = await w.call(P.anna, 'GET', `${org()}/spec-projects/${s.id}/waits`)
    expect([home.status, home.body.items, home.body.counts.rule_sample ?? 0]).toEqual([200, [], 0])
  })

  test('what waits is gone when the sample ends, the person may only read, the system goes, or samples are switched off', async () => {
    const s = await invoices(4, 0)
    const { id } = await drawn(s, [P.anna, P.ben])
    // the last rule is with somebody else: after a quarter of an hour it waits for the next one
    const a = (await next(s, id, P.anna)).next!
    await gradeAll(s, id, P.ben)
    expect((await waiting(s, P.ben)).count).toBe(0)
    w.clock.now += 15 * 60_000
    expect((await waiting(s, P.ben)).count).toBe(1)
    expect((await next(s, id, P.ben)).next!.id).toBe(a.id)

    const off = await via['specs.rule_samples'].call(P.ben, 'GET', `${org()}/spec-projects/${s.id}/rule-checks/mine`)
    expect(MyRuleChecks.parse(off.body).samples).toEqual([])
    expect((await via['specs.rule_samples'].call(P.ben, 'GET', `${org()}/spec-projects/${s.id}/waits?kind=rule_sample`)).body.items).toEqual([])

    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, actor(P.owner), s.id, P.ben.userId, 'viewer'), { userId: P.owner.userId })
    expect((await waiting(s, P.ben)).count).toBe(0)
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, actor(P.owner), s.id, P.ben.userId, 'commenter'), { userId: P.owner.userId })
    expect((await waiting(s, P.ben)).count).toBe(1)
    await changed(s, id, { end: true })
    expect((await waiting(s, P.ben)).count).toBe(0)

    // without its old system there is no page to grade it on
    const other = await drawn(s, [P.ben])
    expect((await waiting(s, P.ben)).items.map((i) => i.id)).toEqual([`rule_sample:${other.id}`])
    expect((await w.call(P.editor, 'DELETE', `${org()}/spec-projects/${s.id}/old-system/${s.system}`)).status).toBe(204)
    expect((await waiting(s, P.ben)).items).toEqual([])
  })

  test('each of the three switches stops it, and nothing is lost', async () => {
    const s = await invoices(2, 0)
    const { id } = await drawn(s, [P.anna])
    const { next: rule } = await next(s, id, P.anna)
    for (const app of Object.values(via)) {
      const all = [
        app.call(P.editor, 'GET', `${base(s)}?system=${s.system}`),
        app.call(P.editor, 'GET', `${base(s)}/plan?system=${s.system}&share=0.97&within=0.03`),
        draw(s, [P.anna], {}, P.editor, app),
        app.call(P.editor, 'PATCH', `${base(s)}/${id}`, { end: true }),
        app.call(P.anna, 'POST', `${base(s)}/${id}/next`),
        app.call(P.anna, 'POST', `${base(s)}/${id}/rules/${rule!.id}/grade`, { answer: 'right' }),
        app.call(P.anna, 'GET', `${base(s)}/${id}/rules`),
      ]
      for (const res of await Promise.all(all)) expect(answered(res).slice(0, 2)).toEqual([403, 'feature_disabled'])
    }
    const res = await via['specs.rule_samples'].call(P.editor, 'GET', `${org()}/spec-projects/${s.id}/old-system?system=${s.system}`)
    expect(OldSystemView.parse(res.body).system!.steps.find((x) => x.step === 'experts')!.numbers).toMatchObject({ sample: null })
    expect((await next(s, id, P.anna)).next!.id).toBe(rule!.id)
  })
})

test('10,000 rules in 100 features: planned, drawn, graded and shown in good time', async () => {
  const project = await aProject()
  const at = new Date(w.clock.now)
  const all = Array.from({ length: 100 }, (_, d) => ({
    id: Bun.randomUUIDv7(),
    rules: Array.from({ length: 100 }, (__, i) => ({ id: Bun.randomUUIDv7(), source: Bun.randomUUIDv7(), ref: `REQ-MANY${d}-${i}`, text: i % 5 === 0 ? money(d * 100 + i) : plain(d * 100 + i), at: i + 1 })).map((r) => ({ ...r, key: wordingKey(r.text) })),
  }))
  await w.t.admin.begin(async (tx) => {
    await tx`set local session_replication_role = replica`
    for (const [d, f] of all.entries()) {
      const json = { v: f.rules }
      await tx`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes, revision, rules_revision) values (${f.id}, ${A}, ${project.id}, 'feature', ${`many-${d}`}, ${`Many ${d}`}, '', ${'0'.repeat(64)}, 0, 1, 1)`
      await tx`
        insert into feature_rules (id, org_id, project_id, document_id, ref, section, text, position, text_key)
        select x.id, ${A}, ${project.id}, ${f.id}, x.ref, 'requirements', x.text, x.at, x.key from jsonb_to_recordset((${json}::jsonb) -> 'v') as x(id uuid, ref text, text text, at int, key text)`
      await tx`
        insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, wording_key, source, created_at, activated_at)
        select x.source, ${A}, ${project.id}, ${f.id}, x.ref, x.text, 'code', x.key, 'agent', ${at}, ${at} from jsonb_to_recordset((${json}::jsonb) -> 'v') as x(source uuid, ref text, text text, key text)`
      await tx`
        insert into requirement_source_code (source_id, org_id, project_id, repository_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at)
        select x.source, ${A}, ${project.id}, ${project.billing}, 'octo-org/billing', ${`src/many-${d}.cbl`}, x.at, x.at + 1, ${'a'.repeat(40)}, 'MOVE A TO B ' || x.at, 'checked', ${at} from jsonb_to_recordset((${json}::jsonb) -> 'v') as x(source uuid, at int)`
    }
  })
  const s = await aSystem(project)
  // as the database does by itself a minute after so many rows were written
  await w.t.admin`analyze feature_rules, requirement_sources, requirement_source_code, spec_documents`
  const took: Record<string, number> = {}
  const timed = async <T>(name: string, run: () => Promise<T>): Promise<T> => {
    const t0 = performance.now()
    const out = await run()
    took[name] = Math.round(performance.now() - t0)
    return out
  }
  expect(await timed('plan', () => plan(s))).toMatchObject({ population: 10_000, money: 2_000 })
  const sample = await timed('draw', () => drawn(s, [P.anna, P.ben]))
  expect(sample).toMatchObject({ population: 10_000, state: 'open' })
  const first = await timed('next', () => next(s, sample.id, P.anna))
  await timed('grade', () => grade(s, sample.id, P.anna, first.next!.id, { answer: 'right' }))
  const t0 = performance.now()
  await gradeAll(s, sample.id, P.ben, () => ({ answer: 'right' }), 40)
  took['each of 40'] = Math.round((performance.now() - t0) / 40)
  await timed('view', () => view(s))
  await timed('list', () => rules(s, sample.id, 'all'))
  await timed('system', () => experts(s))
  console.log(`[OLD-5] 10,000 rules: ${Object.entries(took).map(([k, v]) => `${k} ${v} ms`).join(', ')}`)
  // the two that read every rule, and those that somebody waits for at each rule
  for (const name of ['plan', 'draw']) expect(took[name]).toBeLessThan(5_000)
  for (const name of ['next', 'grade', 'each of 40', 'view', 'list', 'system']) expect(took[name]).toBeLessThan(1_000)
})
