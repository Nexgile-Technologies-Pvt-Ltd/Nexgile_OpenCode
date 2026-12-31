/** Who may do what: each route of Studio with nobody, another organisation, each role, a forged page and a token. */
import * as client from '@nexgile/platform-client'
import { admin, codeOf, editor, nobody, owner, refusal, stranger, viewer, type Ask, type Person } from '../people.ts'
import { must, short, type Scenario } from '../scenario.ts'
import { at, fixture, ORG, personalToken, project, studio } from '../studio.ts'

interface Route { id: string; method: string; path: string; auth: string }
export const ROUTES: Route[] = Object.entries(client as Record<string, unknown>)
  .filter(([name]) => /^STUDIO.*_ROUTES$|^STUDIO_ROUTES$/.test(name) && name !== 'STUDIO_LINK_ROUTES')
  .flatMap(([, routes]) => Object.values(routes as Record<string, Route>))

/** Which roles a route is for, as docs/cloud/organisations-and-roles.md and the schemas say. */
const ADMINS_ONLY = new Set([
  'studio.releases.approve', 'studio.releases.refuse', 'studio.releases.statement', 'studio.releases.sign', 'studio.releases.takeBack', 'studio.releases.allow',
  'studio.signing.setKey', 'studio.signing.update', 'studio.git.connect', 'studio.git.disconnect',
  'studio.runtimes.create', 'studio.runtimes.rename', 'studio.runtimes.delete', 'studio.runtimes.newCode', 'studio.runtimes.takeBack',
  'studio.map.settings', 'studio.map.approve', 'studio.tests.updateSet', 'studio.tests.deleteSet',
  'studio.contentRules.file', 'studio.contentRules.save', 'studio.contentRules.goBack', 'studio.contentRules.discard', 'studio.contentRules.ask', 'studio.contentRules.withdraw',
  'studio.contentRules.approve', 'studio.contentRules.refuse', 'studio.contentRules.statement', 'studio.contentRules.sign',
  'studio.contentRules.addExample', 'studio.contentRules.changeExample', 'studio.contentRules.deleteExample', 'studio.contentRules.begin',
  'studio.store.decide', 'studio.store.withdraw', 'studio.store.bringBack', 'studio.store.delete', 'studio.giving.allow', 'studio.giving.send', 'studio.giving.takeBack',
])
/** Reads that a viewer has no use for: only who may change something talks to the assistant. */
const NOT_FOR_VIEWERS = (id: string) => id.startsWith('studio.assistant.') || id === 'studio.releases.statement' || id === 'studio.contentRules.statement' || id === 'studio.contentRules.file'

const FORM = 'multipart/form-data; boundary=x', BYTES = 'application/octet-stream'
/** Routes that take a file as it is, and as what. */
const UPLOADS: Record<string, string> = {
  'studio.assistant.addDocument': 'text/plain', 'studio.documents.read': 'text/plain', 'studio.contentRules.tryFile': BYTES, 'studio.tryFiles.add': BYTES, 'studio.pipeline.send': FORM, 'studio.pipeline.check': FORM,
}
/** Routes that change nothing although they are no GET: a text is tried on the rules, and kept nowhere. */
const ONLY_LOOKS = new Set(['studio.contentRules.try', 'studio.contentRules.tryFile', 'studio.contentRules.runExamples'])
/** What a viewer may do too: put away a view that is theirs, and say that a given project is wrong. There is none here. */
const VIEWERS_TOO = new Set(['studio.registry.deleteView', 'studio.given.report'])

const NONE = '01a2b336-7bb1-76a8-b5a0-000000000000'
const DIGEST = `sha256:${'0'.repeat(64)}`
/** For each route that takes a body, one that passes its schema, so that the answer is about the person and not about the body. */
const BODIES: Record<string, unknown> = {
  'studio.assistant.start': { text: 'Hello' },
  'studio.assistant.send': { text: 'Hello' },
  'studio.assistant.accept': { revision: 1 },
  'studio.assistant.refuse': { revision: 1 },
  'studio.git.connect': { repositoryId: NONE, folder: 'agents/refund', branch: 'main', mode: 'branch' },
  'studio.map.settings': { peopleForFinal: 2 },
  'studio.map.decide': { decision: 'bring_back', revision: 1 },
  'studio.map.approve': { entries: [{ kind: 'rule', id: 'nothing', seen: DIGEST, revision: 1 }] },
  'studio.map.drafts': { from: 'scenario', entries: [{ kind: 'object', content: { id: 'thing', title: 'Thing' } }] },
  'studio.map.checks': { from: 'scenario', at: '2026-12-26T10:00:00.000Z', entries: [{ kind: 'rule', id: 'nothing', digest: DIGEST, results: [{ name: 'x', outcome: 'passed' }] }] },
  'studio.projects.create': { title: 'Should not be there' },
  'studio.projects.update': { title: 'Should not be there' },
  'studio.versions.save': { base: 1, files: [{ path: 'skills/x/SKILL.md', content: '---\nname: x\ndescription: x\n---\nx' }] },
  'studio.versions.restore': { base: 1 },
  'studio.releases.ask': { version: 1, words: 'x' },
  'studio.releases.approve': { words: 'x', report: NONE },
  'studio.releases.refuse': { words: 'x' },
  'studio.releases.sign': { keyId: NONE },
  'studio.releases.takeBack': { words: 'x' },
  'studio.releases.addReport': { content: 'e30=' },
  'studio.releases.runTests': { version: 1, runtimeId: NONE, area: 'finance' },
  'studio.releases.allow': { rule: 'cost', words: 'x', until: '2027-01-31' },
  'studio.signing.setKey': { heldBy: 'studio', name: 'x', instead: null },
  'studio.signing.update': { reportDays: 7 },
  'studio.runtimes.create': { name: 'Should not be there' },
  'studio.runtimes.rename': { name: 'Should not be there' },
  'studio.tests.make': { base: 1 },
  'studio.tests.createSet': { title: 'Should not be there', tests: { kind: 'workflow', id: 'refund' } },
  'studio.tests.lookPast': { content: 'YQox' },
  'studio.tests.keepPast': { content: 'YQox', reading: {}, seen: 'x' },
  'studio.tests.decide': { revision: 1, who: 'nobody' },
  'studio.tests.lock': { share: 10 },
  'studio.tries.start': { runtimeId: NONE, area: 'finance', version: 1, start: { kind: 'workflow', id: 'refund' }, models: [null], input: {} },
  'studio.tries.say': { what: {} },
  'studio.git.decide': { commit: null, version: 1, take: 'studio' },
  'studio.store.putIn': { projectId: NONE, version: 1, title: 'Should not be there', description: 'x', area: 'it' },
  'studio.store.use': { from: { ready: 'offer' }, title: 'Should not be there' },
  'studio.store.decide': { decision: 'approve' },
  'studio.store.take': { base: 1, number: 1 },
  'studio.given.report': { number: 1, kind: 'wrong', words: 'Should not be there' },
  'studio.giving.allow': { allowed: false },
  'studio.giving.send': { entryId: NONE, number: 1, licence: 'MIT', industry: 'bank', confirmed: true },
  'studio.giving.takeBack': { reason: 'Should not be there' },
  'studio.contentRules.save': { draft: null, newest: null, rules: { models: { names: ['should-not-be-there'] } } },
  'studio.contentRules.goBack': { to: 1 },
  'studio.contentRules.discard': { id: NONE, revision: 1 },
  'studio.contentRules.ask': { id: NONE, revision: 1, words: 'x' },
  'studio.contentRules.withdraw': { id: NONE, revision: 1 },
  'studio.contentRules.approve': { id: NONE, revision: 1, words: 'x' },
  'studio.contentRules.refuse': { id: NONE, revision: 1, words: 'x' },
  'studio.contentRules.sign': { id: NONE, keyId: NONE },
  'studio.contentRules.try': { rules: 'newest', place: 'input', projectId: null, text: 'x' },
  'studio.contentRules.compare': { rules: 'newest', projectId: NONE, runtimeId: NONE, area: 'finance', language: 'en' },
  'studio.contentRules.tryInRuntime': { rules: 'newest', place: 'input', projectId: NONE, runtimeId: NONE, area: 'finance', text: 'x' },
  'studio.contentRules.addExample': { place: 'input', text: 'Should not be there', then: 'pass', waits: false, hidden: [], note: '' },
  'studio.contentRules.changeExample': { revision: 1, example: { place: 'input', text: 'Should not be there', then: 'pass', waits: false, hidden: [], note: '' } },
  'studio.contentRules.runExamples': { rules: 'newest', after: null },
  'studio.contentRules.begin': { draft: null, newest: null },
  'studio.classes.add': { cases: [{ of: 'Should not be there' }] },
  'studio.classes.mark': { class: 'order', was: null },
  'studio.classes.delete': { cases: [NONE] },
  'studio.classes.take': { workflow: 'mailbox', step: 'other' },
  'studio.classes.measure': { of: `sha256:${'0'.repeat(64)}`, runtimeId: NONE, area: 'finance' },
  'studio.decisionTables.create': { projectId: NONE, rule: 'should-not-be-there', base: 1 },
  'studio.decisionTables.write': { projectId: NONE, rule: 'should-not-be-there', base: 1, from: 1 },
  'studio.decisionTables.change': { owner: null },
  'studio.decisionTables.decide': { decision: 'approve' },
  'studio.decisionTables.take': { tableId: NONE, version: 1, base: 1 },
  'studio.judges.create': { file: { title: 'Should not be there', question: 'x', scale: 'yes_no' } },
  'studio.judges.write': { base: 1, file: { title: 'Should not be there', question: 'x', scale: 'yes_no' } },
  'studio.judges.addAnswers': { answers: [{ name: 'Should not be there', text: 'x' }] },
  'studio.judges.mark': { mark: 1, was: null, version: 1 },
  'studio.judges.use': { name: 'tone', on: true, base: 1 },
  'studio.judges.measure': { version: 1, runtimeId: NONE, area: 'finance' },
  'studio.systems.ask': { do: 'kinds', runtimeId: NONE, area: 'finance', connection: 'crm' },
  'studio.answers.mark': { right: false, step: 'answer', read: 'x', what: 'number' },
  'studio.tables.ask': { do: 'list', runtimeId: NONE, area: 'finance', connection: 'warehouse' },
  'studio.texts.create': { title: 'Should not be there', description: 'x', body: 'x' },
  'studio.texts.write': { base: 1, title: 'Should not be there', description: 'x', body: 'x' },
  'studio.texts.take': { textId: NONE, version: 1, base: 1 },
  'studio.skills.create': { title: 'Should not be there', given: { kind: 'hand', files: [{ path: 'SKILL.md', content: '---\nname: x\ndescription: x\n---\n\nx\n' }] } },
  'studio.skills.look': { repositoryId: NONE },
  'studio.skills.write': { base: 1, given: { kind: 'hand', files: [{ path: 'x.md', content: 'x' }] } },
  'studio.skills.change': { audience: 'everybody' },
  'studio.skills.decide': { decision: 'approve' },
  'studio.skills.allow': { base: 0, rule: 'all', reason: 'Should not be there' },
  'studio.skills.take': { from: { kind: 'git', repositoryId: NONE }, ref: { kind: 'default', name: null }, commit: 'a'.repeat(40), skills: [{ folder: 'x', title: 'Should not be there' }] },
  'studio.skills.decideAll': { decision: 'approve', skills: [{ id: NONE, version: 1 }] },
  'studio.skills.takeNewer': { base: 1, commit: 'a'.repeat(40) },
  'studio.readySkills.take': { version: '1.0', language: 'en', title: 'Should not be there' },
  'studio.readySkills.try': { language: 'en' },
  'studio.readySkills.takeNewer': { newest: '1.0', base: 1 },
  'studio.readySkills.takeInto': { readyId: 'summaries', version: '1.0', language: 'en', base: 1 },
  'studio.readySkills.takeNewerIn': { newest: '1.0', base: 1 },
}
const QUERIES: Record<string, string> = {
  'studio.versions.file': '?path=agent-package.yaml',
  'studio.versions.compare': '?to=1',
  'studio.answers.unmark': '?read=x',
  'studio.map.history': `?before=${NONE}`,
  'studio.assistant.addDocument': '?name=a.txt',
  'studio.documents.read': '?name=a.txt',
  'studio.contentRules.tryFile': '?name=a.txt',
  'studio.contentRules.setReport': '?format=json',
  'studio.contentRules.timeReport': '?from=2026-12-01&to=2026-12-02',
  'studio.contentRules.timeFile': '?from=2026-12-01&to=2026-12-02&format=json',
  'studio.store.compare': '?from=1&to=1',
  'studio.given.compare': '?from=1&to=1',
  'studio.skills.file': '?path=SKILL.md',
}

async function call(route: Route, who: Person, projectId: string, more: Ask = {}, orgId?: string) {
  const org = orgId ?? (await owner()).org(ORG).orgId
  const path = route.path
    .replace(':orgId', org).replace(':projectId', projectId).replace(/:version\b/, '1').replace(/:set\b/, 'gdpr').replace(/:kind\b/, 'rule').replace(/:number\b/, '1').replace(':caseId', route.id.startsWith('studio.classes.') ? NONE : '0'.repeat(16)).replace(':entryId', route.id.startsWith('studio.store.') ? NONE : 'refund-limit').replace(':beginning', 'bank').replace(/:[a-zA-Z]+/g, NONE)
  const upload = UPLOADS[route.id]
  return who.ask(`${path}${QUERIES[route.id] ?? ''}`, {
    method: route.method,
    ...(upload ? { raw: upload === FORM ? '--x--\r\n' : 'text', headers: { 'content-type': upload } } : route.method === 'GET' || route.method === 'DELETE' ? {} : { body: BODIES[route.id] ?? {} }),
    timeoutMs: 20_000,
    ...more,
  })
}

let shared: Promise<string> | undefined
const one = () => (shared ??= project(fixture('refund'), 'Scenario: access').then(({ id }) => id))
/** A refusal, or 400 for a body whose schema this file does not know better: never an answer with content. */
const isRefused = (status: number) => status === 401 || status === 403 || status === 404

const perRoute: Scenario[] = ROUTES.map(route => ({
  id: `ACC-${route.id.replace(/^studio\./, '')}`,
  area: 'access',
  kind: 'Security',
  priority: 'P0',
  title: `${route.method} ${route.path.replace('/api/v1/orgs/:orgId/', '')}: only for those who may`,
  steps: 'Call it without a session, as the owner of another organisation, and in each role that has no right to it. For a change also without the token against forged pages, and from a page of another address.',
  expected: '401 without a session, 404 for another organisation, 403 for a role without the right, 403 for a forged page. Nothing changes and nothing is told.',
  async run() {
    const id = await one()
    const said: string[] = []
    const isRead = route.method === 'GET'
    const none = await call(route, nobody(), id)
    must(none.status === 401 || (!isRead && none.status === 403), `without a session: ${none.status} ${short(none.text)}`)
    said.push(`nobody ${none.status}`)
    const other = await call(route, await stranger(), id)
    must(isRefused(other.status) || other.status === 400, `another organisation: ${other.status} ${short(other.text)}`)
    must(other.status !== 400 || BODIES[route.id] === undefined, `another organisation: ${short(other.text)}`)
    said.push(`other organisation ${other.status}`)
    const refused: Array<[string, Person]> = []
    if ((!isRead && !ONLY_LOOKS.has(route.id) && !VIEWERS_TOO.has(route.id)) || NOT_FOR_VIEWERS(route.id)) refused.push(['viewer', await viewer()])
    if (ADMINS_ONLY.has(route.id)) refused.push(['editor', await editor()])
    for (const [role, who] of refused) {
      const answer = await call(route, who, id)
      must(answer.status === 403 || (answer.status === 400 && BODIES[route.id] === undefined), `${role}: ${answer.status} ${short(answer.text)}`)
      said.push(`${role} ${answer.status}`)
    }
    if (!isRead) {
      const forged = await call(route, await owner(), id, { withoutToken: true })
      must(forged.status === 403 && codeOf(forged) === 'csrf_invalid', `without the token: ${forged.status} ${short(forged.text)}`)
      const elsewhere = await call(route, await owner(), id, { withoutOrigin: true, headers: { origin: 'https://evil.example', ...(UPLOADS[route.id] && { 'content-type': UPLOADS[route.id]! }) } })
      must(elsewhere.status === 403 && codeOf(elsewhere) === 'csrf_invalid', `from another address: ${elsewhere.status} ${short(elsewhere.text)}`)
      said.push('forged 403')
    }
    return said.join(', ')
  },
}))

const mixed: Scenario[] = [
  {
    id: 'ACC-101', area: 'access', kind: 'Isolation', priority: 'P0', title: 'The number of a project does not open it through the own organisation',
    steps: 'The owner of Globex asks for a project of Acme below the address of Globex, on every route that reads.',
    expected: '404 on each of them, the same as for a project that does not exist.',
    async run() {
      const id = await one()
      const who = await stranger()
      const org = who.org('globex-dev').orgId
      let count = 0
      for (const route of ROUTES.filter(({ method, path }) => method === 'GET' && path.includes(':projectId'))) {
        const real = await call(route, who, id, {}, org)
        const madeUp = await call(route, who, NONE, {}, org)
        must(!(real.status >= 200 && real.status < 300), `${route.id} answered ${real.status}`)
        must(real.status === madeUp.status && codeOf(real) === codeOf(madeUp), `${route.id} tells them apart: ${real.status} ${codeOf(real)} and ${madeUp.status} ${codeOf(madeUp)}`)
        count++
      }
      return `${count} routes, the same answer for a real and a made-up project`
    },
  },
  {
    id: 'ACC-102', area: 'access', kind: 'Security', priority: 'P0', title: 'A personal API token opens of Studio only what programs may',
    steps: 'Call every route that reads with a token of the owner, made with every right of Studio, instead of a session.',
    expected: 'The routes for programs answer. Every other one refuses the token.',
    async run() {
      const { token } = await personalToken(await owner(), ['studio:read', 'studio:write', 'studio:release'])
      const id = await one()
      let open = 0, closed = 0
      const wrong: string[] = []
      for (const route of ROUTES.filter(({ method }) => method === 'GET')) {
        const { status } = await call(route, nobody(), id, { headers: { authorization: `Bearer ${token}` } })
        const isForPrograms = route.auth === 'session_or_token'
        if (isForPrograms ? status === 401 || status === 403 : status < 400) wrong.push(`${route.id} ${status}`)
        if (status < 400) open++
        else if (!isForPrograms) closed++
      }
      must(wrong.length === 0, `not as the route says: ${wrong.join(', ')}`)
      return `${open} routes for programs answer, ${closed} others refuse the token`
    },
  },
  {
    id: 'ACC-103', area: 'access', kind: 'Negative', priority: 'P1', title: 'Addresses with ids that are none',
    steps: 'Ask for projects with the ids "1", "../..", "%00", "null", an emoji, 5,000 letters, a SQL sentence, and a UUID in capitals.',
    expected: '400 or 404 with a code for each, never 500 and never a stack trace.',
    async run() {
      const who = await owner()
      const base = await studio()
      const seen: string[] = []
      for (const id of ['1', '..%2F..', '%00', 'null', 'undefined', '%F0%9F%98%80', 'a'.repeat(5_000), "'%20or%201=1--", '__proto__', '%ff']) seen.push(refusal(await who.ask(`${base}/projects/${id}`), [400, 404, 414, 431], id.slice(0, 20)))
      const capitals = await who.ask(`${base}/projects/${(await one()).toUpperCase()}`)
      must(capitals.status === 200 || capitals.status === 404 || capitals.status === 400, `capitals: ${capitals.status}`)
      return `${seen.join(', ')}; capitals ${capitals.status}`
    },
  },
  {
    id: 'ACC-104', area: 'access', kind: 'Function', priority: 'P1', title: 'The start page says what each role may do',
    steps: 'Read the start of Studio as Owner, Admin, Editor and Viewer.',
    expected: 'Owner and Admin have all nine rights, an Editor makes and edits only, a Viewer looks only.',
    async run() {
      const rights = async (who: Person) => (await who.take<{ actions: string[] }>(await studio(who))).actions.map(a => a.replace('studio.', '')).sort()
      const [o, a, e, v] = await Promise.all([owner(), admin(), editor(), viewer()].map(async who => rights(await who)))
      must(o!.length === 9 && a!.length === 9, `owner ${short(o)}, admin ${short(a)}`)
      must(short(e) === short(['package.edit', 'project.create', 'project.view']), `editor ${short(e)}`)
      must(short(v) === short(['project.view']), `viewer ${short(v)}`)
      return `owner and admin 9, editor ${e!.join(', ')}, viewer ${v!.join(', ')}`
    },
  },
  {
    id: 'ACC-105', area: 'access', kind: 'Isolation', priority: 'P0', title: 'Studio is off for an organisation that has not turned it on',
    steps: 'As the owner of Globex, for whom the switch is off, call every route of the own organisation.',
    expected: 'No route does anything. 403 feature_disabled, or before that 404 for a project that is not there, or 400 for a body that the route cannot read.',
    async run() {
      const who = await stranger()
      const org = who.org('globex-dev').orgId
      const wrong: string[] = [], seen = { off: 0, noProject: 0, notRead: 0 }
      for (const route of ROUTES) {
        const answer = await call(route, who, NONE, {}, org), said = `${answer.status} ${codeOf(answer)}`
        if (said === '403 feature_disabled') seen.off++
        else if (said === '404 not_found' && route.path.includes(':projectId')) seen.noProject++
        else if (said === '400 validation_failed') seen.notRead++
        else wrong.push(`${route.id} ${said}`)
      }
      must(wrong.length === 0, wrong.join('; '))
      must(seen.off > 0, 'no route says that Studio is off')
      return `${ROUTES.length} routes: ${seen.off} say that Studio is off, ${seen.noProject} that the project is not there, ${seen.notRead} do not take the body`
    },
  },
  {
    id: 'ACC-106', area: 'access', kind: 'Isolation', priority: 'P0', title: 'Ids of one project do not work below another project of the same organisation',
    steps: 'Make a set of cases in project A, and ask for it, change it and delete it below the address of project B.',
    expected: '404 each time, and the set in A stays as it was.',
    async run() {
      const who = await owner()
      const a = await project(fixture('refund'))
      const b = await project(fixture('refund'))
      const { id } = await who.take<{ id: string }>(await at(a.id, '/tests/sets'), { method: 'POST', body: { title: 'Old refunds', tests: { kind: 'workflow', id: 'refund' } } })
      const said = [
        refusal(await who.ask(await at(b.id, `/tests/sets/${id}/cases`)), 404, 'read'),
        refusal(await who.ask(await at(b.id, `/tests/sets/${id}`), { method: 'PATCH', body: { title: 'Taken' } }), 404, 'change'),
        refusal(await who.ask(await at(b.id, `/tests/sets/${id}`), { method: 'DELETE' }), 404, 'delete'),
      ]
      const still = await who.take(await at(a.id, '/tests'))
      must(JSON.stringify(still).includes('Old refunds'), 'the set is gone from its own project')
      return said.join(', ')
    },
  },
  {
    id: 'ACC-107', area: 'access', kind: 'Security', priority: 'P1', title: 'A session that was signed out opens nothing more',
    steps: 'Sign in, read the projects, sign out, and read them again with the old cookie.',
    expected: '200 before and 401 after.',
    async run() {
      const { Person } = await import('../people.ts')
      const who = await new Person('member@acme.test').signIn()
      const path = `${await studio(who)}/projects`
      const before = await who.ask(path)
      const cookie = who.cookies
      const out = await who.ask('/api/v1/auth/sign-out', { method: 'POST', body: {} })
      const after = await nobody().ask(path, { headers: { cookie } })
      must(before.status === 200 && after.status === 401, `before ${before.status}, sign-out ${out.status}, after ${after.status}`)
      return `before 200, after 401`
    },
  },
]

export default [...perRoute, ...mixed]
