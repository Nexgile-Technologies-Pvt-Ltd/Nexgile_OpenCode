/**
 * OPN-1 on PostgreSQL through platform-api: every route of Studio, asked by a program with an API token. The requests are those of the
 * isolation suite (test/isolation-fixtures.ts), so they are real ones: with the right each does something. A new route of Studio is here by
 * itself, because the list is the table of routes. Run by `bun run test:platform studio/programs` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API_TOKEN_SCOPE_NAMES, ROUTES, STUDIO_AUDIT_SCOPE, STUDIO_PEOPLE_ONLY, STUDIO_SCOPES, type AnyRouteDef, type StudioScope } from '@nexgile/platform-client'
import { callWith, mintToken, type MintedToken } from '../../../../test/helpers/api-tokens.ts'
import { requestFor } from '../../../../test/helpers/isolation.ts'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import { ISOLATION_FIXTURES, type FixtureRequest, type FixtureSetup, type IsolationFixture } from '../../../../test/isolation-fixtures.ts'
import { STUDIO_ROUTE_IDS } from '../../../flags/registry.ts'
import { accessWorld, type AccessWorld } from '../../access/__tests__/access-world.ts'

setDefaultTimeout(900_000)

const routeOf = (id: string) => (ROUTES as Record<string, AnyRouteDef>)[id]!
const isForAudit = (id: string) => routeOf(id).scopes?.[0] === STUDIO_AUDIT_SCOPE
const FOR_PROGRAMS = STUDIO_ROUTE_IDS.filter((id) => routeOf(id).auth === 'session_or_token' && !isForAudit(id))
/** What only Owners, Admins and auditors read, with the right of the audit log (GRD-1). */
const FOR_AUDIT = STUDIO_ROUTE_IDS.filter(isForAudit)
const FOR_PEOPLE = STUDIO_ROUTE_IDS.filter((id) => routeOf(id).auth === 'session')
const rightOf = (id: string) => routeOf(id).scopes![0] as StudioScope

/** What only a person does, as docs/agents/studio-for-programs.md says it. A route leaves this list only on purpose. */
const PEOPLE: Record<(typeof STUDIO_PEOPLE_ONLY)[number], string> = {
  approve_release: 'releases.approve releases.refuse releases.allow releases.statement releases.sign releases.takeBack contentRules.approve contentRules.refuse contentRules.statement contentRules.sign promotions.answer',
  approve_rule: 'map.settings map.decide map.approve decisionTables.decide judges.decide',
  signing_key: 'signing.setKey signing.update',
  members: `
    access.get access.open access.find access.add access.change access.remove access.settings access.updateSettings access.shut access.letIn access.people access.person access.personProjects
    groups.list groups.create groups.get groups.find groups.update groups.delete groups.add groups.remove notes.people
    units.create units.sight units.get units.rename units.lookAtMove units.move units.lookAtClose units.close units.people units.find units.addPerson units.changePerson units.removePerson
    units.rules units.setRules units.placeProject units.placeRuntime units.placeText units.placeEntry
    branches.rules findings.people`,
  unlock: 'locks.lock locks.unlock tests.updateSet tests.deleteSet tests.decide tests.lock tests.accept tests.decline',
  marks: 'judges.mark rounds.judge classes.add classes.mark answers.mark answers.unmark answers.done',
  store: 'store.delete store.withdraw store.bringBack store.decide given.report giving.allow giving.send giving.takeBack',
  skills: 'skills.decide skills.decideAll',
  runtimes: `
    runtimes.create runtimes.rename runtimes.lookAtDelete runtimes.delete runtimes.newCode runtimes.takeBack trial.create trial.wake trial.end trial.enter trial.send
    hosted.order hosted.resize hosted.setKey hosted.renewKey hosted.setSignIn hosted.allow hosted.disallow hosted.setDomain hosted.lookAtDomain hosted.useDomain hosted.settings hosted.setSettings hosted.leave hosted.stay hosted.end hosted.export hosted.exportKeys
    hosted.setTold hosted.tryTold hosted.askHelp hosted.endHelp
    hosted.askRestore hosted.answerRestore hosted.useRestore hosted.dropRestore hosted.setWindow hosted.updateNow hosted.makeExport hosted.takeExport`,
  git: 'git.connect git.disconnect git.owners git.make git.decide promotions.bring promotions.renew promotions.withdraw promotions.merge promotions.undo ways.choose ways.addValue ways.putValue ways.removeValue',
  assistant: `
    assistant.get assistant.start assistant.addDocument assistant.removeDocument assistant.chat assistant.send assistant.events assistant.stop assistant.delete assistant.draft assistant.accept assistant.refuse
    improve.take improve.refuse improve.allow
    toolTexts.estimate toolTexts.start toolTexts.work toolTexts.take toolTexts.leave`,
  settings: 'ways.create ways.change ways.delete registry.settings registry.makeField registry.changeField registry.deleteField builders.setPeople skills.allow parts.stops parts.turn parts.ask judges.severity contentRules.file contentRules.save contentRules.goBack contentRules.discard contentRules.ask contentRules.withdraw contentRules.addExample contentRules.changeExample contentRules.deleteExample contentRules.begin rulePapers.setState rulePapers.addFile rulePapers.setPoints rulePapers.delete mailDesigns.create mailDesigns.delete mailDesigns.save mailDesigns.discard mailDesigns.goBack mailDesigns.test mailDesigns.use mailDesigns.statement mailDesigns.sign mailDesigns.withdraw mailDesigns.allowFront mailDesigns.removeFront findings.told findings.setTold findings.fixTold findings.addChat findings.changeChat findings.deleteChat findings.tryChat',
  company_map: 'companyMap.ofProject companyMap.entries companyMap.effect companyMap.take companyMap.given companyMap.give companyMap.projects',
}
/** What a program asks for with `studio:release`, and nothing else of Studio. */
const RELEASE = ['studio.pipeline.release', 'studio.releases.ask', 'studio.releases.signAgain', 'studio.releases.withdraw']

const UUIDS = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g

let s: AccessWorld
let eddie: Person
const tokens = new Map<string, MintedToken>()
/** A token of this person with these rights: each is made once. */
async function tokenOf(who: Person, scopes: readonly string[], orgId = s.A): Promise<MintedToken> {
  const key = `${orgId} ${who.userId} ${scopes.join(' ')}`
  const known = tokens.get(key)
  if (known) return known
  const made = await mintToken(s.w, orgId, who, scopes, { expiresInMs: 300 * 86_400_000 })
  tokens.set(key, made)
  return made
}
beforeAll(async () => {
  s = await accessWorld('programs-every-route')
  eddie = s.c.members.A.editor
})
afterAll(() => s?.close())

const setUp = async (id: string): Promise<FixtureSetup> => {
  // the routes `studio.parts.*` find an organisation that has turned a part off: for all others every part is on
  if (!id.startsWith('studio.parts.') && ((await s.w.t.admin`delete from org_studio_parts where org_id = ${s.A} returning part`) as unknown[]).length > 0) await s.w.deps.flags.refresh()
  return (ISOLATION_FIXTURES as Record<string, IsolationFixture>)[id]!.setup!(s.c)
}
const ask = (id: string, token: MintedToken, input: FixtureRequest): Promise<Answer> => {
  const { method, path, body } = requestFor(routeOf(id), input)
  s.w.clock.now += 1_000
  return callWith(s.w, token, method, path, body)
}
const askAs = (id: string, who: Person, input: FixtureRequest): Promise<Answer> => {
  const { method, path, body } = requestFor(routeOf(id), input)
  s.w.clock.now += 1_000
  return s.w.call(who, method, path, body)
}
const errorOf = ({ status, body }: Answer) => ({ status, code: body?.error?.code, details: body?.error?.details })

let tables: string[] = []
/** A sum of everything that Studio keeps of organisation A. */
async function studioOfA(): Promise<string> {
  if (tables.length === 0) {
    tables = ((await s.w.t.admin`
      select c.table_name as name from information_schema.columns c join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
      where c.table_schema = 'public' and c.column_name = 'org_id' and (c.table_name like 'studio\\_%' or c.table_name like 'org\\_group%' or c.table_name in ('jobs', 'notifications'))`) as Array<{ name: string }>).map(({ name }) => name)
    expect(tables.length).toBeGreaterThan(35)
  }
  const each = tables.map((name) => `select '${name}' || count(*) || ':' || coalesce(bit_xor(hashtextextended(row_to_json(t)::text, 0)), 0) as sum from ${name} t where org_id = '${s.A}'`)
  return ((await s.w.t.admin.unsafe(`select string_agg(sum, ' ' order by sum) as sums from (${each.join(' union all ')}) x`)) as Array<{ sums: string }>)[0]!.sums
}
/** Asks one route after the other with `token`, and returns those that do not answer with exactly this refusal, or after which something had changed. */
async function notRefused(ids: readonly string[], tokenFor: (id: string) => Promise<MintedToken>, refusal: (id: string) => { status: number; code: string; details?: unknown }, stand = setUp): Promise<unknown[]> {
  const wrong: unknown[] = []
  for (const id of ids) {
    const { input } = await stand(id)
    const token = await tokenFor(id)
    const before = await studioOfA()
    const answer = errorOf(await ask(id, token, input))
    if (!Bun.deepEquals(answer, { details: undefined, ...refusal(id) })) wrong.push({ id, answer })
    if ((await studioOfA()) !== before) wrong.push({ id, changed: true })
  }
  return wrong
}
const scopeMissing = (id: string) => ({ status: 403, code: 'forbidden', details: { requiredScopes: [rightOf(id)] } })

test('the list: each route of Studio has one right or a reason, and what only people do is what the document says', () => {
  expect(Object.keys(PEOPLE).sort()).toEqual([...STUDIO_PEOPLE_ONLY].sort())
  const named = Object.entries(PEOPLE).flatMap(([why, ids]) => ids.trim().split(/\s+/).map((id) => [`studio.${id}`, why]))
  expect(FOR_PEOPLE.map((id) => [id, routeOf(id).peopleOnly!]).sort()).toEqual(named.sort())
  expect([...FOR_AUDIT].sort()).toEqual(['studio.contentRules.timeFile', 'studio.contentRules.timeReport', 'studio.findings.audit', 'studio.findings.auditFile', 'studio.rulePapers.archive', 'studio.rulePapers.file', 'studio.rulePapers.page'])
  expect(FOR_PROGRAMS.length + FOR_PEOPLE.length + FOR_AUDIT.length).toBe(STUDIO_ROUTE_IDS.length)
  expect(FOR_PROGRAMS.filter((id) => !(STUDIO_SCOPES as readonly string[]).includes(rightOf(id)) || routeOf(id).scopes!.length !== 1)).toEqual([])
  expect(FOR_PROGRAMS.filter((id) => rightOf(id) === 'studio:release')).toEqual(RELEASE)
  // whatever changes something needs more than the right to read. These only look at the text in their body, and keep nothing
  const LOOKS = ['studio.promotions.look', 'studio.promotions.compare', 'studio.promotions.files', 'studio.contentRules.try', 'studio.contentRules.tryFile', 'studio.contentRules.runExamples']
  expect(FOR_PROGRAMS.filter((id) => rightOf(id) === 'studio:read' && routeOf(id).method !== 'GET')).toEqual(LOOKS)
})

test('what only people do: no token opens it, not even one of an Owner with every right that there is, and nothing changes', async () => {
  const all = await tokenOf(s.c.members.A.owner, API_TOKEN_SCOPE_NAMES)
  expect(FOR_PEOPLE.length).toBeGreaterThan(50)
  expect(await notRefused(FOR_PEOPLE, async () => all, () => ({ status: 401, code: 'unauthenticated', details: { reason: 'session_only' } }))).toEqual([])
})

test('the right of the route: with the other two, and with every right outside Studio, it is refused by name', async () => {
  const other = await tokenOf(eddie, API_TOKEN_SCOPE_NAMES.filter((name) => !(STUDIO_SCOPES as readonly string[]).includes(name)))
  expect(await notRefused(FOR_PROGRAMS, async () => other, scopeMissing)).toEqual([])
  expect(await notRefused(FOR_PROGRAMS, (id) => tokenOf(eddie, STUDIO_SCOPES.filter((name) => name !== rightOf(id))), scopeMissing)).toEqual([])
})

test('what auditors read: the right of the audit log opens it for whoever may read that, and no right of Studio does', async () => {
  const { owner, viewer } = s.c.members.A
  const missing = () => ({ status: 403, code: 'forbidden', details: { requiredScopes: [STUDIO_AUDIT_SCOPE] } })
  const without = await tokenOf(owner, API_TOKEN_SCOPE_NAMES.filter((name) => name !== STUDIO_AUDIT_SCOPE))
  expect(await notRefused(FOR_AUDIT, async () => without, missing)).toEqual([])
  for (const id of FOR_AUDIT) {
    const { input } = await setUp(id)
    expect([id, (await askAs(id, owner, input)).status, (await ask(id, await tokenOf(owner, [STUDIO_AUDIT_SCOPE]), input)).status]).toEqual([id, 200, 200])
    // a right never gives more than the person has
    for (const who of [eddie, viewer]) expect([id, (await askAs(id, who, input)).status, (await ask(id, await tokenOf(who, [STUDIO_AUDIT_SCOPE]), input)).status]).toEqual([id, 403, 403])
  }
})

/** Requests of the isolation suite that Eddie, a signed-in Editor, is refused too: the program gets his answer. */
const REFUSED_TO_HIM: Record<string, number> = {
  // the view belongs to somebody else
  'studio.registry.deleteView': 404,
  // the request asks for the locked cases, which are for whoever may approve
  'studio.tests.files': 403,
  // somebody else has proposed the change
  'studio.tests.takeBack': 403,
  // the request names a try that nobody has started
  'studio.tryPins.add': 404,
  // no Runtime for tests stands ready
  'studio.tries.start': 404,
  'studio.judges.measure': 404,
  // the request names a project and a Runtime that are not there
  'studio.contentRules.tryInRuntime': 404,
  'studio.contentRules.compare': 404,
  'studio.contentRules.measure': 409,
  'studio.classes.measure': 404,
  // no repository is connected
  'studio.skills.look': 404,
  'studio.skills.take': 404,
  // the skill was written here, and comes from no repository
  'studio.skills.lookAgain': 409,
  'studio.skills.newer': 409,
  'studio.skills.takeNewer': 409,
  // nobody at Nexgile has said yes to it yet: only who sent it, and who may send, see that it waits
  'studio.given.get': 404,
  'studio.given.compare': 404,
  'studio.given.package': 404,
}

test('with its right alone each route answers as it answers the person', async () => {
  const wrong: unknown[] = []
  for (const id of FOR_PROGRAMS) {
    const asPerson = await askAs(id, eddie, (await setUp(id)).input)
    const asProgram = await ask(id, await tokenOf(eddie, [rightOf(id)]), (await setUp(id)).input)
    if (asPerson.status !== asProgram.status || asPerson.body?.error?.code !== asProgram.body?.error?.code || ([401, 403, 404, 429, 500].includes(asProgram.status) && asProgram.status !== REFUSED_TO_HIM[id])) wrong.push({ id, asPerson: errorOf(asPerson), asProgram: errorOf(asProgram) })
  }
  expect(wrong).toEqual([])
})

describe('never more than the person', () => {
  test('a Viewer with every right: what a Viewer may not do is refused as in the browser', async () => {
    const victor = s.c.members.A.viewer
    const wrong: unknown[] = []
    let refused = 0
    for (const id of FOR_PROGRAMS) {
      const asPerson = await askAs(id, victor, (await setUp(id)).input)
      const asProgram = await ask(id, await tokenOf(victor, STUDIO_SCOPES), (await setUp(id)).input)
      if (asPerson.status === 403) refused++
      // each of the two asked about rows that were made for it alone, and a refusal may name them
      const said = ({ status, body }: typeof asPerson) => JSON.stringify([status, body?.error?.code, body?.error?.details]).replaceAll(UUIDS, 'a number')
      if (said(asPerson) !== said(asProgram)) wrong.push({ id, asPerson: errorOf(asPerson), asProgram: errorOf(asProgram) })
    }
    expect(wrong).toEqual([])
    expect(refused).toBeGreaterThan(30)
  })

  test('a project that is shut to the person: 404, as for a project that is not there', async () => {
    const adam = s.c.members.A.admin
    const below = FOR_PROGRAMS.filter((id) => routeOf(id).path.includes('/studio/projects/:projectId'))
    const wrong: unknown[] = []
    for (const id of below) {
      const { input } = await setUp(id)
      await s.w.t.admin`update studio_projects set access = 'people' where org_id = ${s.A}`
      await s.w.t.admin`delete from studio_project_people where org_id = ${s.A} and user_id is distinct from ${eddie.userId}`
      const shut = await ask(id, await tokenOf(adam, STUDIO_SCOPES), input)
      const never = await ask(id, await tokenOf(adam, STUDIO_SCOPES), { ...input, params: { ...input.params, projectId: Bun.randomUUIDv7() } })
      if (shut.status !== 404 || shut.body.error.message !== never.body.error.message) wrong.push({ id, shut: errorOf(shut), never: errorOf(never) })
    }
    await s.w.t.admin`update studio_projects set access = 'everyone' where org_id = ${s.A}`
    expect(wrong).toEqual([])
  })

  test('another organisation: 404 and nothing changes, also for whoever belongs to both', async () => {
    const grace = s.c.members.B.owner
    expect(await notRefused(FOR_PROGRAMS, () => tokenOf(grace, STUDIO_SCOPES, s.B), () => ({ status: 404, code: 'not_found' }))).toEqual([])
    // Eddie has a token of organisation B too: it opens nothing of A
    await s.w.t.admin`insert into memberships (org_id, user_id, role) values (${s.B}, ${eddie.userId}, 'owner')`
    const ofB = await tokenOf(eddie, STUDIO_SCOPES, s.B)
    expect((await callWith(s.w, ofB, 'GET', `/api/v1/orgs/${s.B}/studio/projects`)).status).toBe(200)
    expect(await notRefused(FOR_PROGRAMS, async () => ofB, () => ({ status: 404, code: 'not_found' }))).toEqual([])
    await s.w.t.admin`delete from memberships where org_id = ${s.B} and user_id = ${eddie.userId}`
  })

  test('a service token belongs to nobody: refused on every route, though it says that it has the rights', async () => {
    const nobody = await mintToken(s.w, s.A, s.c.members.A.owner, STUDIO_SCOPES, { service: 'admin', expiresInMs: 300 * 86_400_000 })
    const wrong = await notRefused(FOR_PROGRAMS, async () => nobody, scopeMissing)
    expect(wrong).toEqual([])
  })
})
