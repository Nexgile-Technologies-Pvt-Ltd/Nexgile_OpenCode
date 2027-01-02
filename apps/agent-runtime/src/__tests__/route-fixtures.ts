/**
 * One entry for each route: who may call it, said a second time by hand, and a request that works. `every-route.integration.ts` calls each
 * route as everybody with it. A route without an entry fails there, and so does one whose table says something else than its entry.
 *
 * A new route: `request` makes what the route acts on in the area `finance` and returns the call. It runs before every call, so each has
 * fresh things, or things that the call before has not changed. `status` is what somebody gets who may.
 */
import { fillMemory } from '@nexgile/agent-runtime/agent-memory'
import { settingDigest } from '@nexgile/agent-runtime/area-settings'
import { TalkTexts } from '@nexgile/agent-runtime/conversations'
import { addAreaEvent, readCaseKey } from '@nexgile/agent-runtime/record'
import { dayAfter } from '@nexgile/agent-runtime/ledger'
import { activateRelease, addMemoryProposal, addObservation, addRound, addRunView, addSettingProposal, addSheetVersion, addSummary, addTrouble, beginRecoveries, closeRound, endRoundWork, getActiveRelease, getConversation, getPerson, getRelease, getSettingProposal, knownOtherwise, listAreaPeople, listCaseSetRuns, listPeopleFor, listTurns, markRecoveryTold, noteLooked, noteOtherwise, type ProgramMay, putAlertTime, putAreaAccess, putConnection, putMemorySingles, putPersonAccess, type Role, sayAway, takeAlert, takeEveryRole, takeRoundWork, type WebhookRow } from '@nexgile/agent-runtime/store'
import { AREA_FEATURES, hasFeature } from '../features.ts'
import type { Program } from '../program.ts'
import { addKey, addPerson, type TestCaller } from './callers.ts'
import { DANGER_REPORTS, newAsk, newDanger, PERSON_ASKS, PERSON_REQUESTS, askedForm, lookedRequest, newRequest } from './person-request-things.ts'
import { CAME_BACK, newLetterBack } from './letter-things.ts'
import { newPromise, PROMISES } from './promise-things.ts'
import { newSaidNo, SAID_NO, saidNoForm } from './said-no-things.ts'
import { approvalOf, approvedPage, document, nameIn, sourceAnswer } from './approved-page.ts'
import { inviteOutside, openedBy } from './asked-outside.ts'
import { caseOut, refundThatWas, setOut } from './cases-out.ts'
import { changedSource, CONFIRMED } from './changed-source.ts'
import { changedTool, NEW_TOOL } from './changed-tool.ts'
import { fileOfRun, handedIn, handIn, noteOfRun, photoOfRun, runWith, writeIn } from './handed-in.ts'
import { askApproval, askQuestion, letterGiven, unknownResult } from './inbox-things.ts'
import { emptyBase, FACT_KINDS, knownBase, newBase, newFactBase, newSource, NO_SITE, OWNER, PATH as BASES, printedBase, sameBase, sameFactBase, sameSource } from './knowledge-base.ts'
import { helpdeskWithoutSystems, quietConversation } from './helpdesk.ts'
import { recordedRun, scopeOf } from './recorded-run.ts'
import { installedRelease, newRelease } from './installed-release.ts'
import { activeLetters, keep } from './letters.ts'
import { FIRST_STEP, orderThatIsDone, ordersIn } from './orders.ts'
import { seenThere, TEAMS, teamsThere } from './made-up-channels.ts'
import { failedTestRun } from './test-runs.ts'
import { ADDRESSES, arrivalIn, BY_SHOP, shopIn } from './event-address-things.ts'
import { NIGHTLY, nightsIn, SCHEDULES } from './schedule-things.ts'
import { FROM_SHOP, heldIn } from './sender-things.ts'
import { HOOK, hookIn, sentCall } from './webhook-things.ts'
import { OFFERED, WORKER_CONNECTION } from './worker-calls.ts'
import { wrongAnswer } from './wrong-answer.ts'

export interface RouteFixture {
  /** Roles in the area; or any role there, also one that a package names; or everybody who is signed in; or anyone; or only the key of an action worker; or only the key of an agent of another kit; or only the key of a program that uses what agents remember. `own`: everybody who is signed in, for what is theirs. */
  who: readonly Role[] | 'any_role' | 'own' | 'signed_in' | 'anyone' | 'worker' | 'outside_agent' | 'memory'
  /** For `memory`: what the key has to be allowed to do. */
  does?: 'read' | 'write'
  /** Where an answer may stay in a cache on its way. Every other one says `no-store`. */
  cache?: string
  /** False: an access key may not, whatever its role. */
  keys?: false
  /** So may the key of a program that reads what agents cost, and can do nothing else. */
  costsKey?: true
  /** So may the key of a program that asks for checks, and can do nothing else. */
  guardKey?: true
  /** So may the key that was made for one example, when it has one of these rights. Its own is for the workflow `returns` of the package `orders`, and it has begun no run. */
  programKey?: readonly ProgramMay[]
  /** What it gets, when that is not `status`. */
  programStatus?: number
  status: number
  /** What the route acts on is the matter of these roles alone. Others who may call the route are told that it does not exist. */
  onlyFor?: readonly Role[]
  /** Whoever sees the whole area hears in place of that that they may not. `to_all`: everybody with a role does, because they see what it is about. `to_auditor`: an auditor does, who sees it too. `to_readers`: so does a builder. */
  saysNo?: true | 'to_all' | 'to_auditor' | 'to_readers'
  /** The call ends the session that it comes with. */
  endsSession?: true
  /** `roles`: those of the caller in the area `finance`. `caller`: for what is only theirs, such as a file that they have handed in. Without one, it is somebody's. That of a part is also asked where the part is off and no engine is open (features.integration.ts), so its run comes from `recordedRun` and not from `startTestRun`. */
  request(program: Program, roles: readonly string[], caller?: TestCaller): Promise<{ path: string; body?: unknown; headers?: Record<string, string> }>
}

const TOOLS_LIST = { body: { jsonrpc: '2.0', id: 1, method: 'tools/list' }, headers: { accept: 'application/json, text/event-stream' } }
const GUARD = '/api/v1/areas/finance/guard'
/** A policy for programs with a model of their own. */
async function shopPolicy({ runtime: { settingsDesk, areaSettings } }: Program): Promise<void> {
  if (settingsDesk.one('finance', 'guards.shop').change) return
  await settingsDesk.change('finance', { name: 'guards.shop', value: { rules: { data: [{ kinds: ['card'], places: ['input'], then: 'refuse' }] } }, replaces: null, reason: 'For a test', by: 'test' })
  await areaSettings.look()
}

/** A list of runs that the caller has saved. */
const savedRuns = (path = '', lot?: { count: number; word: string }) => async ({ runtime: { runFiles, clock } }: Program, _: unknown, caller?: TestCaller) => {
  const owner = { kind: caller?.headers.cookie ? 'person' : 'access_key', id: caller?.id || 'somebody' } as const
  const person = owner.kind === 'person' ? owner.id : null
  const asked = { rows: { by: 'run', sort: 'at', finder: {}, until: clock.now().toISOString() }, reader: { person, seesAll: false, seesValues: false }, form: { columns: ['name'], format: 'csv', language: null, separator: null, timeZone: 'UTC' }, name: 'runs.csv' }
  const file = await runFiles.ask('finance', { owner, asked, told: {}, lot })
  if (file === 'too_many') throw new Error('too many files on their way')
  while ((await runFiles.get('finance', owner, file.id))?.state !== 'done') if ((await runFiles.work('finance', new AbortController().signal)) === 'none') await Bun.sleep(5)
  return { path: `/api/v1/areas/finance/run-files/${file.id}${path}` }
}

const START_LISTS = '/api/v1/areas/finance/start-lists'
/** Three new cases for the workflow that whoever works there starts by hand. */
const linesOfOrders = () => ({ start: 'orders.returns.by-hand', columns: ['order'], lines: [2, 3, 4].map((line) => ({ line, cells: [crypto.randomUUID()] as string[] })) })
/** A list that the caller has begun and that waits for them. Its first line can have a run. */
const startList = (path = '', body?: object) => async (program: Program, _?: unknown, caller?: TestCaller) => {
  await ordersIn(program)
  const [id, { start, columns, lines }] = [crypto.randomUUID(), linesOfOrders()]
  const by = caller?.headers.cookie ? caller.id : (await addPerson(program, 'Olga', { finance: ['operator'] })).id
  const begun = await program.runtime.startLists.begin('finance', { start, columns, lines, taken: null, writing: null }, { id, name: 'Returns of December', by, first: 1, leavesOut: false, inTheirName: false, class: undefined, connections: undefined, package: 'orders', workflow: 'returns' })
  if ('reason' in begun || begun.kind !== 'begun') throw new Error(`No list was begun: ${JSON.stringify(begun)}`)
  await program.runtime.startLists.hold('finance', id, by)
  return { path: `${START_LISTS}/${id}${path}`, ...(body && { body }) }
}

/** With a boundary that stands in its type, as `fetch` would write it. */
const formOf = (fields: Record<string, string>): Blob =>
  new Blob([...Object.entries(fields).map(([name, value]) => `--made-up\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`), '--made-up--\r\n'], { type: 'multipart/form-data; boundary=made-up' })
const BYTES = new Blob(['Dear all'], { type: 'application/octet-stream' })

/** A request of a page that somebody outside has open: before the code with the link, and afterwards with the cookie. */
async function ofLink(program: Program, deed: string, more = {}) {
  const { path, link } = await inviteOutside(program)
  return { path: `${path}/${deed}`, body: { ...link, ...more }, headers: { origin: program.runtime.settings.address.origin } }
}
/** Where people outside are not asked, there is nobody, and the route has to say so before it looks for one. */
const invitedIn = async (program: Program, which: 'id' | 'aboutId' = 'id'): Promise<string> => (hasFeature(program.runtime.settings, 'finance', 'flows') ? (await inviteOutside(program))[which] : crypto.randomUUID())
async function ofPage(program: Program, deed: string, body?: unknown) {
  const invited = await inviteOutside(program)
  return { path: `${invited.path}${deed}`, body, headers: (await openedBy(program, invited)).headers }
}
/** Where the part is off, nobody outside is asked, and any id will do. */
const invitationIn = async (program: Program): Promise<string> => (hasFeature(program.runtime.settings, 'finance', 'flows') ? (await inviteOutside(program)).id : 'nobody')
async function fileOfPage(program: Program) {
  const { path, headers } = await ofPage(program, '/files')
  const id = path.split('/').at(-2)!
  const added = await program.runtime.outside.desk.addFile({ areaId: 'finance', id, session: headers.cookie!.split('=')[1]! }, { field: 'letter', name: 'letter.txt', type: 'text/plain', bytes: new TextEncoder().encode('Dear all') })
  if (added.kind !== 'taken') throw new Error(`The file was not taken: ${added.kind}`)
  return { path: `${path}/${added.file.id}/content`, headers }
}

/** Nobody looks for its address, because a region says it. */
const NOBODYS_MODELS = { kind: 'openai-compatible', address: 'https://models.nobody.example/v1', key: 'stored' }
const BEDROCK = { kind: 'amazon-bedrock', region: 'eu-central-1', access: { key: 'stored' } }
async function savedModels(program: Program): Promise<{ name: string; seen: number | null }> {
  const name = `made-${crypto.randomUUID().slice(0, 8)}`
  if (!hasFeature(program.runtime.settings, 'finance', 'models')) return { name, seen: null }
  const answer = await program.runtime.modelConnections.save('finance', { name, value: BEDROCK, keys: null, replaces: null, reason: 'Our own', by: (await addPerson(program, 'Adam', { finance: ['administrator'] })).id })
  if (answer.kind !== 'saved') throw new Error(JSON.stringify(answer))
  return { name, seen: answer.saved.number }
}

/** One that is only looked at is made once: an area can save 100. */
const shownModels = new WeakMap<Program, ReturnType<typeof savedModels>>()
function shownModel(program: Program): ReturnType<typeof savedModels> {
  const made = shownModels.get(program) ?? savedModels(program)
  shownModels.set(program, made)
  return made
}

/** A letter that a step has written, and its next version. The routes only read them, and each file is made by a process of its own: they are made once, not for each of the 45 kinds of callers. */
const versions = new WeakMap<Program, Promise<{ first: string; second: string }>>()
function twoVersions(program: Program): Promise<{ first: string; second: string }> {
  const made = versions.get(program) ?? (async () => {
    const { run } = await runWith(program, await handedIn(program))
    return { first: (await writeIn(program, run, 'Dear Ms Example', { as: 'md' })).id, second: (await writeIn(program, run, 'Dear Mr Example', { as: 'md' })).id }
  })()
  versions.set(program, made)
  return made
}
const pageOfRun = async (program: Program): Promise<string> => (await writeIn(program, (await runWith(program, await handedIn(program))).run, '# Shoe', { as: 'html', name: 'Shoe' })).id
const at = (path: string) => async () => ({ path })
const inDays = (now: Date, days: number): string => dayAfter(now.toISOString().slice(0, 10), days)
const WHY = 'The ERP books it.'
const ofHook = (deed: string, body: (hook: WebhookRow) => object) => async (program: Program) => {
  const hook = await hookIn(program)
  return { path: `/api/v1/areas/finance/webhooks/${hook.id}${deed}`, body: body(hook) }
}
const ofCase = (state: 'draft' | 'asked', deed: string, more: object = {}) => async (program: Program) => {
  const { path, revision } = await caseOut(program, state)
  return { path: `${path}${deed}`, body: { revision, ...more } }
}
const SETS = '/api/v1/areas/finance/case-sets'
const ofSet = (state: 'draft' | 'asked', deed = '', more?: object) => async (program: Program) => {
  const { path, revision } = await setOut(program, state)
  return { path: `${path}${deed}`, ...(more && { body: { revision, ...more } }) }
}
/** The caller has looked at its tests before. */
const lookedAt = (state: 'draft' | 'asked', deed: string) => async (program: Program, _: unknown, caller?: TestCaller) => {
  const { id, path, revision } = await setOut(program, state)
  const { store, clock } = program.runtime
  if (caller?.headers.cookie && id !== 'none') {
    await store.inArea('finance', async (tx) => {
      for (const { test } of await listCaseSetRuns(tx, id, { states: ['made'] })) await noteLooked(tx, id, { test: test!, by: caller.id, at: clock.now() })
    })
  }
  return { path: `${path}${deed}`, body: { revision } }
}
const ROUNDS = '/api/v1/areas/finance/quality/rounds'
/** A round of judging that is over, of this caller. */
const ofRound = (path = '', body?: unknown) => async (program: Program, _: unknown, caller?: TestCaller) => {
  const { store, clock } = program.runtime
  const [id, runId, at] = [crypto.randomUUID(), await recordedRun(program), clock.now()]
  await store.inArea('finance', async (tx) => {
    const work = { round: id, runId, agent: 'reader' }
    await addRound(tx, {
      id, name: 'After the new model', maker: { kind: caller?.headers.cookie ? 'person' : 'access_key', id: caller?.id || 'somebody' }, askedAt: at, chosen: { filter: null, searched: false, named: 1, most: 1, agents: null }, found: 1, leftOut: {}, expectedUsd: null, expectedMs: null,
      works: [{ package: 'refunds', agent: 'reader', runId, caseId: runId, workflow: 'refund', kind: 'run', version: '1.0.0', releaseDigest: 'd' }], judges: [{ judge: 'ready:tool-failed@1', asked: { ready: 'tool-failed', version: 1 }, title: 'No tool failed', least: 0, most: 1, goodFrom: 1 }],
    })
    await takeRoundWork(tx, id, { program: 'made-up', at, until: new Date(at.getTime() + 60_000), today: '2026-12-30', but: [] })
    await endRoundWork(tx, work, { program: 'made-up', score: '1', severity: null, problem: null, said: [], at })
    await closeRound(tx, id, at)
  })
  return { path: `${ROUNDS}/${id}${path}`, ...(body !== undefined && { body }) }
}
/** A round is about work of an agent in a release that the Runtime can read. One is enough for all kinds of callers. */
const readable = new WeakMap<Program, Promise<string>>()
const toJudge = (path: string, more: object = {}) => async (program: Program) => {
  const release = readable.get(program) ?? installedRelease(program)
  readable.set(program, release)
  const run = await recordedRun(program, { release: { id: await release, package: 'refund' }, events: [[{ kind: 'agent', id: 'letter-reader' }, { type: 'model.called', v: 1, step: 'read', role: 'main', model: { connection: 'house', model: 'small', version: null }, usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, estimated: false }, costUsd: '0', failure: null }], { type: 'run.finished', v: 1, result: 'done', output: {}, problem: null, costUsd: '0' }] })
  return { path: `${ROUNDS}${path}`, body: { runs: [run], ...more } }
}
const QUESTIONS = '/api/v1/areas/finance/run-questions'
/** The question of a person about the runs, which are none of an access key. */
async function askedBy({ runtime }: Program, caller: TestCaller | undefined): Promise<string> {
  const id = crypto.randomUUID()
  if (caller && (await runtime.store.asAdministrator((tx) => getPerson(tx, caller.id)))) {
    await runtime.runQuestions.forget('finance', caller.id)
    await runtime.runQuestions.ask({ areaId: 'finance', personId: caller.id, id, text: 'How many runs failed?', filter: {}, seesAll: false })
  }
  return id
}
const lastDay = ({ runtime }: Program) => new Date(runtime.clock.now().getTime() + 30 * 86_400_000).toISOString().slice(0, 10)
const EVERY_ROLE: readonly Role[] = ['builder', 'approver', 'operator', 'auditor', 'administrator']
/** An approval that waits for `approver`: these can do so, and those two read everything. */
const ASKED: readonly Role[] = ['approver', 'operator', 'auditor']

/** Who reads in the base of these tests. */
const BASE_READERS: readonly Role[] = ['administrator', 'approver']
async function approvedBase(program: Program): Promise<string> {
  const { id, path } = await newBase(program, { needsApproval: true })
  await program.runtime.bases.approve('finance', OWNER, id, 1, { until: '2099-12-31', note: null })
  return path
}
async function changedBase(program: Program): Promise<string> {
  const { path, put } = await newBase(program)
  await put({ key: 'limits', text: 'We refund 95 euros for a night.' })
  return path
}

const ofSource = ({ path, source }: { path: string; source: string }, deed: string, body?: unknown) => ({ path: `${path}/sources/${source}${deed}`, ...(body !== undefined && { body }) })

/** With a question of its own, so that a call may change it. */
const GROUPS_OF_BASES = '/api/v1/areas/finance/knowledge-groups'
async function measuredGroup(program: Program): Promise<string> {
  const { id } = await program.runtime.basesAsOne.measurements.start('finance', OWNER, { bases: [(await knownBase(program)).id] })
  return `${GROUPS_OF_BASES}/measurements/${id}`
}
async function ofQuestion(program: Program, ask: (question: string) => { deed: string; body: unknown }) {
  const { id, path } = await newBase(program)
  const known = await program.runtime.questionsOfBases.add('finance', OWNER, id, { question: 'How much for a night?', right: [{ document: 'limits', text: null }] })
  const { deed, body } = ask(known.id)
  return { path: `${path}/questions${deed}`, body }
}

/** A connection in the area on which each person uses an account of their own. */
async function ownAccounts({ runtime: { store, clock } }: Program, more: { connectedBy?: readonly string[] } = {}): Promise<string> {
  const name = `desk-${crypto.randomUUID()}`
  const at = clock.now()
  const person = { authorize_url: 'https://desk.example.com/authorize', token_url: 'https://desk.example.com/token', client_id: 'agents' }
  await store.inArea('finance', async (tx) => {
    await putConnection(tx, { name, kind: 'http', settings: { url: 'https://desk.example.com', sign_in: { person } }, by: 'test', at })
    if (more.connectedBy) for (const { id } of await listPeopleFor(tx, { roles: more.connectedBy, people: [] })) await putPersonAccess(tx, { connection: name, personId: id, sealed: { ciphertext: new Uint8Array(40), keyId: 'key-1' }, at })
  })
  return name
}

/** A ready connection on which an administrator agrees for the whole area. */
async function areaAccount({ runtime: { store, clock } }: Program, { isConnected = false } = {}): Promise<string> {
  const name = `to-dos-${crypto.randomUUID()}`
  const at = clock.now()
  await store.inArea('finance', async (tx) => {
    await putConnection(tx, { name, kind: 'app', settings: { app: 'todoist', sign_in: { area: { client_id: 'agents' } } }, by: 'test', at })
    if (isConnected) await putAreaAccess(tx, { connection: name, agreedBy: 'mia', sealed: { ciphertext: new Uint8Array(40), keyId: 'key-1' }, at })
  })
  return name
}

/** A person of the area who asks for nothing in the tests. */
const anybodies = new WeakMap<Program, ReturnType<typeof addPerson>>()
const anybody = (program: Program): ReturnType<typeof addPerson> => {
  const there = anybodies.get(program) ?? addPerson(program, 'Ada', { finance: ['approver'] })
  anybodies.set(program, there)
  return there
}

/** A connection in the area whose secret an administrator has given. */
async function storedSecret({ runtime: { store, clock, keptSecrets } }: Program, { withOld = false, url = 'https://ledger.example.com' } = {}): Promise<string> {
  const name = `ledger-${crypto.randomUUID()}`
  await store.inArea('finance', (tx) => putConnection(tx, { name, kind: 'http', settings: { url, sign_in: 'bearer' }, secret: name, by: 'test', at: clock.now() }))
  await keptSecrets.put('finance', name, 'made-up', { kind: 'person', id: 'mia' })
  if (withOld) await keptSecrets.put('finance', name, 'made-up too', { kind: 'person', id: 'mia' }, { oldUntil: new Date(clock.now().getTime() + 3_600_000) })
  return name
}

/** At a door that nobody answers, too. `connectionHosts` names it: no test asks the internet whether a name is there. */
const LEDGER = { kind: 'http', settings: { url: 'https://127.0.0.1:1', sign_in: 'none' }, secret: null, test: false, replaces: null, reason: 'A new system' } as const
/** An index of a company at a door that nobody answers. */
const NOBODYS_GRAPH = { store: 'neo4j', host: '127.0.0.1', port: 1, database: 'neo4j', user: 'runtime', tls: 'off', keeps: { prefix: 'Nx_' } } as const
const NOBODYS_INDEX = { use: 'read', store: 'qdrant', url: 'http://127.0.0.1:1', tls: 'off', sign_in: 'key', index: 'help', fields: { text: 'content', rights: 'groups' }, rights: 'groups' } as const
/** A connection that somebody has saved on a page. In an area without these pages there is none, and no route that asks for it. */
async function savedConnection({ runtime }: Program): Promise<string> {
  const name = `made-${crypto.randomUUID().slice(0, 8)}`
  const answer = await runtime.savedConnections.save('finance', { ...LEDGER, name, by: 'mia' })
  if (answer.kind !== 'saved' && !(answer.kind === 'refused' && answer.code === 'unknown')) throw new Error(JSON.stringify(answer))
  return name
}
/** The same one for each route that changes nothing of it: an area has room for 300. */
const sameOnes = new WeakMap<Program, Promise<string>>()
const sameConnection = (program: Program): Promise<string> => {
  if (!sameOnes.has(program)) sameOnes.set(program, savedConnection(program))
  return sameOnes.get(program)!
}

const SECRETS = '/api/v1/areas/finance/secrets'
const MIA = { kind: 'person', id: 'mia' } as const
/** A secret of the area with a value, that nobody uses. `next`: a new value waits beside it. In an area without these pages there is none. */
async function namedSecret({ runtime: { secretDesk, settings } }: Program, { value = 'made-up' as string | null, next = false } = {}): Promise<{ name: string; next: string }> {
  const name = `made-${crypto.randomUUID().slice(0, 8)}`
  const made = await secretDesk.make('finance', { name, setting: { title: 'Made for a test', place: 'stored' }, value, reason: 'For a test' }, MIA)
  if (made.kind !== 'made' && settings.areas.find(({ id }) => id === 'finance')!.features.includes('connections')) throw new Error(JSON.stringify(made))
  const put = next ? await secretDesk.putNew('finance', name, 'made-up too', { replaces: null }, MIA) : null
  return { name, next: put?.kind === 'waits' ? put.id : '1.1' }
}
/** A connection with a secret of its own, at a door that nobody answers. */
async function connectionWithKey({ runtime }: Program): Promise<string> {
  const name = `keyed-${crypto.randomUUID().slice(0, 8)}`
  const answer = await runtime.savedConnections.save('finance', { ...LEDGER, settings: { url: 'https://127.0.0.1:1', sign_in: 'bearer' }, secret: { token: 'made-up' }, name, by: 'mia' })
  if (answer.kind !== 'saved' && !(answer.kind === 'refused' && answer.code === 'unknown')) throw new Error(JSON.stringify(answer))
  return `connections.${name}`
}
const ofSecret = (path = '', body?: object, more: Parameters<typeof namedSecret>[1] = {}) => async (program: Program) => {
  const { name, next } = await namedSecret(program, more)
  return { path: `${SECRETS}/${name}${path}`, ...(body && { body: 'id' in body ? { ...body, id: next } : body }) }
}

/** A key for steps that encrypt, with one of before beside it (`old`). */
async function namedKey({ runtime: { secretDesk, settings } }: Program): Promise<{ name: string; old: string }> {
  const name = `key-${crypto.randomUUID().slice(0, 8)}`
  const made = await secretDesk.make('finance', { name, setting: { title: 'A key for a test', place: 'stored', purposes: ['lock'] }, value: null, newKey: { kind: 'secret' }, reason: 'For a test' }, MIA)
  if (made.kind !== 'made' && settings.areas.find(({ id }) => id === 'finance')!.features.includes('connections')) throw new Error(JSON.stringify(made))
  const kept = made.kind === 'made' ? await secretDesk.addOldKey('finance', name, crypto.getRandomValues(Buffer.alloc(32)).toString('base64'), MIA) : null
  return { name, old: kept?.kind === 'kept' ? kept.id : '0'.repeat(16) }
}

/** A filter of runs that somebody else keeps and shares with the area. */
async function sharedView(program: Program): Promise<string> {
  const { id: personId } = await addPerson(program, 'owner of a view')
  const id = crypto.randomUUID()
  await program.runtime.store.inArea('finance', (tx) => addRunView(tx, { id, personId, name: 'Slow refunds', isShared: true, query: { last: '7d' }, at: program.runtime.clock.now() }))
  return id
}

/** The example "refund" is the active one, although the area has nothing that it needs. */
async function activeRefund(program: Program): Promise<void> {
  const { store, clock } = program.runtime
  if (await store.inArea('finance', (tx) => getActiveRelease(tx, 'refund'))) return
  const releaseId = await installedRelease(program)
  await store.inArea('finance', (tx) => activateRelease(tx, { releaseId, instead: null, by: 'test', reason: 'For a test', at: clock.now() }))
}

/** A change of a setting that a first administrator has made, and one of the same area that waits for a second one. */
async function changedSetting({ runtime: { settingsDesk, areaSettings } }: Program): Promise<{ name: string; replaces: number }> {
  const name = 'confirmWithinDays'
  const replaces = areaSettings.stored('finance').get(name)?.row.number ?? null
  const made = await settingsDesk.change('finance', { name, value: 1 + ((replaces ?? 0) % 300), replaces, reason: 'For a test', by: 'mia' })
  if (made.kind !== 'changed') throw new Error(JSON.stringify(made))
  return { name, replaces: made.number }
}
/** A schedule that calls an address at which nobody answers, once a year. */
const callOf = async (program: Program) => ({ title: 'Ask the stock', at: ['0 3 1 1 *'], timeZone: 'Europe/Berlin', call: { connection: await sameConnection(program), method: 'GET', path: '/stock' } })
const newCall = (): string => `call__${crypto.randomUUID().slice(0, 8)}`
/** One that somebody has kept. */
async function keptCall(program: Program): Promise<{ name: string; replaces: number | null }> {
  const name = newCall()
  const made = await program.runtime.settingsDesk.change('finance', { name: `schedules.${name}`, value: await callOf(program), replaces: null, reason: 'For a test', by: 'mia' })
  if (made.kind !== 'changed' && !(made.kind === 'refused' && made.code === 'unknown')) throw new Error(JSON.stringify(made))
  return { name, replaces: made.kind === 'changed' ? made.number : null }
}
/** A budget of the area that nobody has used, as its page shows it. Without the part nobody sees one. */
async function newBudget({ runtime: { settingsDesk, budgets } }: Program): Promise<{ id: string; limit: string; until: string }> {
  const [id, runs] = [`test-${crypto.randomUUID().slice(0, 8)}`, 1_000_000]
  const made = await settingsDesk.change('finance', { name: `budgets.${id}`, value: { for: 'area', per: 'month', runs, atEnd: 'warn' }, replaces: null, reason: 'For a test', by: 'mia' })
  if (made.kind !== 'changed') throw new Error(JSON.stringify(made))
  const shown = (await budgets.list('finance'))?.budgets.find((one) => one.id === id)
  return { id, limit: String(runs), until: (shown?.window.end ?? new Date()).toISOString() }
}
const ALERTS = '/api/v1/areas/finance/alerts'
const QUEUE_LONG = { when: { kind: 'queue_long', runs: 1000 }, tell: [{ by: 'email', roles: ['administrator'] }] }
/** An alert that was told a moment ago. The cause is gone, and it is over ten minutes later. */
async function toldAlert({ runtime: { settingsDesk, areaSettings, store } }: Program, isTaken = false): Promise<string> {
  const id = crypto.randomUUID()
  if (!areaSettings.of('finance', 'alerts').told) await settingsDesk.change('finance', { name: 'alerts.told', value: QUEUE_LONG, replaces: null, reason: 'For a test', by: 'mia' })
  const at = new Date()
  await store.inArea('finance', async (tx) => {
    await putAlertTime(tx, { id, alert: 'told', about: { connection: id }, asked: { when: QUEUE_LONG.when, forMinutes: 0 }, found: { runs: 1200 }, since: at, seenAt: at, openedAt: at, fineSince: null, calmMinutes: 10, telling: 1, againAt: null, overAt: null, overWhy: null, endTold: false })
    if (isTaken) await takeAlert(tx, id, { by: (await listAreaPeople(tx))[0]!.id, at })
  })
  return `/api/v1/areas/finance/told-alerts/${id}`
}
const waiting = new WeakMap<Program, Promise<unknown>>()
/** A change that waits for a second administrator. A setting has only one: whoever asks at the same time gets the same. */
function waitingSetting(program: Program): Promise<{ id: string; digest: string }> {
  const next = (waiting.get(program) ?? Promise.resolve()).then(() => settingThatWaits(program))
  waiting.set(program, next.catch(() => undefined))
  return next
}
async function settingThatWaits({ runtime: { settingsDesk, areaSettings, store } }: Program): Promise<{ id: string; digest: string }> {
  const waits = await store.inArea('finance', (tx) => getSettingProposal(tx, { waitsFor: 'pageOwners' }))
  if (waits) return { id: waits.id, digest: settingDigest(waits.value) }
  const value = [`owner-${crypto.randomUUID().slice(0, 8)}`]
  const made = await settingsDesk.change('finance', { name: 'pageOwners', value, replaces: areaSettings.stored('finance').get('pageOwners')?.row.number ?? null, reason: 'For a test', by: 'mia' })
  if (made.kind !== 'waits') throw new Error(JSON.stringify(made))
  return { id: made.proposal, digest: settingDigest(value) }
}

/** The parts that the settings file of these tests leaves to the page: one that is turned, and one that waits for a second administrator. No route belongs to them. */
export const PARTS_TO_TURN = ['hosted', 'answer_sources'] as const
const [TURNED, WAITS] = PARTS_TO_TURN
export const PARTS_IN_FILE = AREA_FEATURES.filter((name) => name !== TURNED && name !== WAITS)
async function partToTurn({ runtime: { areaSettings } }: Program) {
  const row = areaSettings.stored('finance').get(`parts.${TURNED}`)?.row
  return { parts: [{ part: TURNED, on: row?.value !== true, replaces: row?.number ?? null }], reason: WHY }
}
async function partThatWaits({ runtime: { areaSettings, clock, store } }: Program): Promise<{ id: string; digest: string }> {
  const name = `parts.${WAITS}`
  return await store.inArea('finance', async (tx) => {
    const waits = await getSettingProposal(tx, { waitsFor: name })
    if (waits) return { id: waits.id, digest: settingDigest(waits.value) }
    const row = areaSettings.stored('finance').get(name)?.row
    const [id, value] = [Bun.randomUUIDv7(), row?.value !== true]
    // the settings file of these tests asks for one administrator, so nobody could make it wait
    await addSettingProposal(tx, { id, name, value, replaces: row?.number ?? null, backTo: null, by: 'mia', at: clock.now(), reason: 'For a test' })
    return { id, digest: settingDigest(value) }
  })
}

const untouched = new WeakMap<Program, string>()
/**
 * A release that nobody has retired or deleted yet: the one of the call before when that changed nothing. The check of a new one takes a
 * process of its own, which is too long for each of the 45 kinds of callers.
 */
async function untouchedRelease(program: Program): Promise<string> {
  const before = untouched.get(program)
  if (before && (await program.runtime.store.inArea('finance', (tx) => getRelease(tx, before)))?.state === 'installed') return before
  const releaseId = await installedRelease(program)
  untouched.set(program, releaseId)
  return releaseId
}

const comparedWith = new WeakMap<Program, Promise<string>>()
/** One to compare the untouched one with. The same for everybody who asks: a new one for each of them took two seconds each, and about 50 ask. */
const otherRelease = (program: Program): Promise<string> => comparedWith.get(program) ?? comparedWith.set(program, installedRelease(program)).get(program)!

const decidesFor = new WeakMap<Program, Map<string, Promise<string>>>()
/** A run whose decision the people with this role look at again. */
async function decidedRun(program: Program, reviewer = 'finance-head'): Promise<string> {
  const made = decidesFor.get(program) ?? new Map<string, Promise<string>>()
  decidesFor.set(program, made)
  if (!made.has(reviewer)) made.set(reviewer, installedRelease(program, { change: { 'workflows/refund.yaml': ['    by: role:finance-head', `    by: role:${reviewer}`] } }))
  return recordedRun(program, { release: { id: await made.get(reviewer)!, package: 'refund' } })
}

const talksIn = new WeakMap<Program, Promise<void>>()
/** The help desk is active, and operators can talk with it. */
function talksFor(program: Program): Promise<void> {
  const there = talksIn.get(program) ?? helpdeskWithoutSystems(program, { change: { 'agents/refunds.yaml': ['open_to: [role:employee]', 'open_to: [role:operator]'] } })
  talksIn.set(program, there)
  return there
}
/** A conversation of this person, whether they have a role in the area now or not. For a program and for nobody: one of somebody else. */
async function conversationOf(program: Program, person?: string): Promise<string> {
  await talksFor(program)
  const isPerson = person && (await program.runtime.store.asAdministrator((tx) => getPerson(tx, person)))
  return quietConversation(program, isPerson ? person : (await anybody(program)).id, 'operator')
}
const ownTalk = (path = '', body?: unknown) => async (program: Program, _: unknown, caller?: TestCaller) => ({ path: `/api/v1/areas/finance/conversations/${await conversationOf(program, caller?.id)}${path}`, ...(body === undefined ? {} : { body }) })
/** The older messages of this conversation stand in a summary, which nobody can read any more. */
async function withSummary(program: Program, conversationId: string): Promise<string> {
  const at = program.runtime.clock.now()
  await program.runtime.store.inArea('finance', async (tx) => {
    const [first] = await listTurns(tx, conversationId, {})
    await addSummary(tx, { conversationId, isForAll: false, basedOn: null, upTo: 1, waiting: [], messages: 1, by: 'agent', isCorrected: false, runId: first!.runId, body: new Uint8Array([1]), rests: [], at, oldestAt: at })
  })
  return conversationId
}
/** Its agent has read something for the first answer. The answer of the system is not kept any more. */
async function withRead(program: Program, conversationId: string): Promise<string> {
  const [at, id] = [program.runtime.clock.now(), `obs-${crypto.randomUUID()}`]
  await program.runtime.store.inArea('finance', async (tx) => {
    const [first] = await listTurns(tx, conversationId, {})
    await addObservation(tx, { id, runId: first!.runId, tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId: 'INV-1' }, forPerson: null, at, version: null, digest: 'd', kept: { digest: 'k', size: 1, keyId: null, until: at } })
  })
  return `${conversationId}/tools/${id}`
}
const ownSummary = (body?: unknown) => async (program: Program, _: unknown, caller?: TestCaller) => ({ path: `/api/v1/areas/finance/conversations/${await withSummary(program, await conversationOf(program, caller?.id))}/summary`, ...(body === undefined ? {} : { body }) })

/** What stands beside this conversation: a page, and a text of an agent. */
async function withSheet(program: Program, conversationId: string): Promise<string> {
  const { store, clock, settings: { encryptionKeys } } = program.runtime
  const [at, texts] = [clock.now(), new TalkTexts(store.objects)]
  await store.inArea('finance', async (tx) => {
    const [first, talk] = [(await listTurns(tx, conversationId, {}))[0]!, (await getConversation(tx, conversationId))!]
    const [place, key] = [{ areaId: 'finance', runId: first.runId }, (await readCaseKey(encryptionKeys, tx, { areaId: 'finance', caseId: talk.caseId }))!]
    for (const content of [{ kind: 'page' as const, html: '<p>Hello</p>', refused: [] }, { kind: 'document' as const, text: 'Hello' }]) {
      const closed = await texts.closeSheet(place, key, { title: 'Hello' }, content)
      await addSheetVersion(tx, { conversationId, number: null, kind: content.kind, by: 'agent', basedOn: null, isForAll: false, runId: first.runId, turn: 1, requestKey: content.kind, ...closed, digest: 'd', size: 5, rests: [], at, mostSheets: 50, mostVersions: 200 })
    }
  })
  return conversationId
}
const ownSheet = (path: string, body?: unknown) => async (program: Program, _: unknown, caller?: TestCaller) => ({ path: `/api/v1/areas/finance/conversations/${await withSheet(program, await conversationOf(program, caller?.id))}/sheets${path}`, ...(body === undefined ? {} : { body }) })
const sheetOfOthers = (path: string) => async (program: Program) => ({ path: `/api/v1/areas/finance/all-conversations/${await withSheet(program, await conversationOf(program))}/sheets${path}` })

/** What an agent remembers about somebody, by its id. */
async function rememberedIn({ runtime }: Program, field = 'customerId', value: string = crypto.randomUUID()): Promise<string> {
  const { store, clock, content, settings } = runtime
  await fillMemory({ store, clock, content, keys: settings.encryptionKeys }, 'finance', [{ package: 'refund', agent: 'letter-reader', about: { field, value }, text: 'Wants letters on paper.', keepMs: 86_400_000 }])
  return (await runtime.memory.list('finance', { text: value, package: null, agent: null, after: null, limit: 1 })).memories[0]!.id
}
/** What a program has sent about a customer, by the id of the entry. */
async function sentIn({ runtime }: Program): Promise<string> {
  const [sent] = await runtime.programMemories.put('finance', { kind: 'access_key', id: 'key-of-the-crm' }, { read: ['customer'], write: ['customer'] }, [{ owner: { kind: 'customer', value: crypto.randomUUID() }, kind: 'agreement', text: '30 days to pay', key: crypto.randomUUID(), source: 'CRM', at: null, until: null }])
  if (sent!.is !== 'kept') throw new Error(`It was not kept: ${JSON.stringify(sent)}`)
  return `/api/v1/areas/finance/memory-entries/${sent!.entry.memory}~${sent!.entry.number}`
}
/** In the settings of the area: the input `employee` names a person by their address. Without it, nothing is about whoever asks. */
export const withPeopleInMemory = (text: string): string => text.replace(/^( {4})timeZone: /gm, '$1memory: { people: { employee: email } }\n$1timeZone: ')
/** What an agent remembers about the caller themselves. Without a caller, about somebody. */
const ownMemory = (deed: '' | '/export' | '/delete' | '/objection' | 'entry' | 'entry/delete', body?: unknown) => async (program: Program, _: unknown, caller?: TestCaller) => {
  const id = await rememberedIn(program, 'employee', `${caller?.id || crypto.randomUUID()}@acme.test`)
  // each request writes one more entry about the same person
  const { number } = (await program.runtime.memory.get('finance', id))!.entries[0]!
  return { path: `/api/v1/areas/finance/my-memory${deed.startsWith('entry') ? `/${id}/entries/${number}${deed.slice(5)}` : deed}`, ...(body === undefined ? {} : { body }) }
}

/** Whoever has objected, and then takes it back. */
const ownObjection = async (program: Program, _: unknown, caller?: TestCaller) => {
  const id = caller?.id || crypto.randomUUID()
  await program.runtime.ownMemory.object('finance', { id, email: `${id}@acme.test`, groups: [] }, { kind: 'person', id })
  return { path: '/api/v1/areas/finance/my-memory/objection' }
}

/** What a model has found in a case about somebody, and nobody has answered yet. */
async function proposedIn(program: Program, field = 'customerId', value?: string): Promise<string> {
  const { store, clock } = program.runtime
  const [memory, id, at] = [await rememberedIn(program, field, value), `proposal-${crypto.randomUUID()}`, clock.now()]
  await store.inArea('finance', (tx) => addMemoryProposal(tx, memory, {
    id, runId: 'run-gone', requestKey: id, caseId: 'case-gone', kind: 'How they want to be reached', text: 'Can be reached from 16 on.', sentence: 'I am there from 16 on.', place: 'letter', said: id, keepMs: 86_400_000, overAt: null, against: null,
    at, expiresAt: new Date(at.getTime() + 86_400_000),
  }))
  return id
}
const ownProposal = async (program: Program, _: unknown, caller?: TestCaller) => ({ path: `/api/v1/areas/finance/my-memory/proposals/${await proposedIn(program, 'employee', `${caller?.id || crypto.randomUUID()}@acme.test`)}/refuse` })

/** One that has to stay for a legal case. */
const caseOf = async (program: Program): Promise<string> => (await scopeOf(program, await recordedRun(program))).caseId

/** The number of a hold on a case. */
/** What somebody does with a request of a person in which the program has looked everywhere. */
const ofLooked = (what: string, body: object) => async (program: Program) => {
  const { path, version } = await lookedRequest(program)
  return { path: path + what, body: { version, ...body } }
}
async function heldCase(program: Program): Promise<string> {
  const id = await caseOf(program)
  await program.runtime.files.ofArea.hold('finance', id, 'A case at court.', { kind: 'person', id: 'test' })
  return (await program.runtime.files.ofArea.holds('finance')).find(({ target }) => target === id)!.id
}

async function heldMemory(program: Program): Promise<string> {
  const id = await rememberedIn(program)
  await program.runtime.memory.hold('finance', id, 'A case at court.', { kind: 'person', id: 'test' })
  return id
}

/** An entry about somebody who has left, as the nightly look has found it. */
async function foundIn(program: Program): Promise<string> {
  const id = await rememberedIn(program)
  await program.runtime.store.inArea('finance', (tx) => putMemorySingles(tx, 1, { what: 'left', memories: [id] }, program.runtime.clock.now()))
  return (await program.runtime.memoryRepairs.list('finance', { what: 'left', after: null, limit: 50 })).find(({ entries }) => entries[0]!.id === id)!.id
}

/** What a workflow keeps for one customer, or a long list, as `/api/v1/areas/finance/kept/<id>`. An area without this part takes no such package: there the address stands for none. */
const keepsLetters = new WeakMap<Program, Promise<unknown>>()
async function keptIn(program: Program, name: 'letters-of-customer' | 'seen' = 'letters-of-customer'): Promise<string> {
  if (!program.runtime.settings.areas.some(({ id, features }) => id === 'finance' && features?.includes('memory'))) return '/api/v1/areas/finance/kept/none'
  if (!keepsLetters.has(program)) keepsLetters.set(program, activeLetters(program))
  await keepsLetters.get(program)
  const key = name === 'seen' ? null : crypto.randomUUID()
  await keep(program, name, key === null ? ['a1'] : 3, { key })
  return `/api/v1/areas/finance/kept/${(await program.runtime.kept.list('finance', { text: key ?? name, package: null, workflow: null, after: null, limit: 1 })).values[0]!.id}`
}

/** Each from a network of its own, where the settings say that a proxy tells it: in a minute, one has 300 requests. */
const byVisitor = (path: string, body?: unknown) => async () => ({ path, body, headers: { 'x-forwarded-for': `198.51.100.${Math.floor(Math.random() * 256)}` } })
const PUBLIC_TERMS = { name: 'help', byLink: true, byWindow: false, byA2a: false, sites: [], perVisitor: 30, perNetwork: 200, forAll: null, dayUsd: '10.00', keepDays: 30, reason: WHY }

const RECHECKS = '/api/v1/areas/finance/rechecks'
const KEEP_RECHECKS = ['operator', 'administrator'] as const
const WRONG_WEEK = { name: 'After the new form', why: 'The agent read the wrong day.' }
/** A stop that holds nothing else of these tests. */
async function stopIn(runtime: Program['runtime'], id: string = crypto.randomUUID()): Promise<string> {
  const set = await runtime.switches.set('finance', { covers: 'agent', id, form: 'pause', reason: 'Odd amounts' }, { kind: 'person', id: 'mia' })
  if (set.kind === 'refused') throw new Error(set.message)
  return set.stop.stopId
}

/** One that somebody else has begun, over one run or over all that are there. */
async function recheckIn(program: Program, which: 'one' | 'all' = 'one'): Promise<{ id: string; run: string; path: string; by: string }> {
  const [{ id: by }, run, id] = [await addPerson(program, 'Olga', { finance: ['operator'] }), await recordedRun(program), crypto.randomUUID()]
  if (hasFeature(program.runtime.settings, 'finance', 'runs')) {
    const begun = await program.runtime.rechecks.begin('finance', { ...WRONG_WEEK, id, by, chosen: { filter: which === 'all' ? {} : null, searched: false, named: which === 'all' ? null : 1 }, which: { finder: {}, ...(which === 'one' && { runs: [run] }) } })
    if (!('recheck' in begun)) throw new Error(`No recheck was begun: ${begun.refused}`)
  }
  return { id, run, by, path: `${RECHECKS}/${id}` }
}
const ofRecheck = (way = '', body?: (run: string) => object) => async (program: Program) => {
  const { path, run } = await recheckIn(program)
  return { path: `${path}${way}`, ...(body && { body: body(run) }) }
}

export const ROUTE_FIXTURES: Record<string, RouteFixture> = {
  'health.live': { who: 'anyone', status: 200, request: at('/health/live') },
  'health.ready': { who: 'anyone', status: 200, request: at('/health/ready') },
  'api.describe': { who: 'anyone', status: 200, cache: 'public, max-age=300', request: at('/api/v1/openapi.json?groups=runs') },
  'grpc.file': { who: 'anyone', status: 200, request: at('/api/v1/runtime.proto') },
  'me.get': { who: 'signed_in', status: 200, request: at('/api/v1/me') },
  'me.waiting': { who: 'signed_in', keys: false, status: 200, request: at('/api/v1/me/waiting') },
  'me.set_absence': { who: 'signed_in', keys: false, status: 200, request: async (program) => ({ path: '/api/v1/me/absence', body: { lastDay: inDays(program.runtime.clock.now(), 5) } }) },
  'me.end_absence': { who: 'signed_in', keys: false, status: 204, request: at('/api/v1/me/absence') },
  'sign_in.begin': { who: 'anyone', status: 302, request: at('/sign-in') },
  // a page that says so: this browser has not begun a sign-in
  'sign_in.complete': { who: 'anyone', status: 400, request: at('/sign-in/callback?state=x&code=x') },
  'broken_pages.tell': { who: 'signed_in', keys: false, status: 200, request: async () => ({ path: '/api/v1/broken-pages', body: { page: 'runs', error: 'TypeError', at: 'RunPage-BxK2.js:1:20345', build: '1.4.0', isGone: true } }) },
  'sign_in.end': { who: 'signed_in', keys: false, status: 204, endsSession: true, request: at('/sign-out') },
  'area.get': { who: EVERY_ROLE, status: 200, request: at('/api/v1/areas/finance') },
  'people.list': { who: ['administrator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/people') },
  'people.find': { who: ['administrator'], keys: false, status: 200, request: at('/api/v1/areas/finance/find-person?email=a@acme.test') },
  'people.give_role': {
    who: ['administrator'],
    keys: false,
    status: 204,
    request: async (program) => ({ path: `/api/v1/areas/finance/people/${(await addPerson(program, 'new')).id}/roles/operator` }),
  },
  'people.take_role': {
    who: ['administrator'],
    keys: false,
    status: 200,
    request: async (program) => ({ path: `/api/v1/areas/finance/people/${(await addPerson(program, 'old', { finance: ['operator'] })).id}/roles/operator` }),
  },
  'people.change_role': {
    who: ['administrator'],
    keys: false,
    status: 200,
    request: async (program) => ({ path: `/api/v1/areas/finance/people/${(await addPerson(program, 'change')).id}/roles`, body: { role: 'operator', do: 'give', reason: 'Looks after the agents.' } }),
  },
  'people.set_absence': {
    who: ['administrator'],
    keys: false,
    status: 204,
    request: async (program) => ({ path: `/api/v1/areas/finance/people/${(await addPerson(program, 'ill', { finance: ['approver'] })).id}/absence`, body: { lastDay: inDays(program.runtime.clock.now(), 5) } }),
  },
  'people.end_absence': {
    who: ['administrator'],
    keys: false,
    status: 204,
    request: async (program) => {
      const { id } = await addPerson(program, 'well-again', { finance: ['approver'] })
      const at = program.runtime.clock.now()
      await program.runtime.store.inArea('finance', (tx) => sayAway(tx, { personId: id, firstDay: null, lastDay: inDays(at, 5), by: id, at }))
      return { path: `/api/v1/areas/finance/people/${id}/absence` }
    },
  },
  'people.roles': { who: ['administrator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/roles') },
  'people.role_times': { who: ['administrator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/role-times') },
  'people.has_left': {
    who: ['administrator'],
    keys: false,
    status: 204,
    request: async (program) => ({ path: `/api/v1/areas/finance/people/${(await addPerson(program, 'gone', { finance: ['operator'] })).id}` }),
  },
  'people.who_else': { who: 'any_role', keys: false, status: 200, request: at('/api/v1/areas/finance/who-else') },
  'people.leavers': { who: ['administrator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/people-who-left') },
  'people.is_back': {
    who: ['administrator'],
    keys: false,
    status: 204,
    request: async (program) => {
      const { id } = await addPerson(program, 'back', { finance: ['operator'] })
      await program.runtime.store.inArea('finance', async (tx) => {
        await takeEveryRole(tx, id)
        await addAreaEvent(tx, program.runtime.clock, { type: 'role.taken', v: 1, actor: { kind: 'system' }, details: { person: id, role: 'operator', hasLeft: true } })
      })
      return { path: `/api/v1/areas/finance/people/${id}/back` }
    },
  },
  'access_keys.list': { who: ['administrator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/access-keys') },
  'access_keys.choices': { who: ['administrator'], keys: false, status: 200, request: at('/api/v1/areas/finance/access-keys/choices') },
  'access_keys.create': {
    who: ['administrator'],
    keys: false,
    status: 201,
    request: async ({ runtime }) => ({ path: '/api/v1/areas/finance/access-keys', body: { name: 'nightly import', role: 'operator', endsAt: new Date(runtime.clock.now().getTime() + 86_400_000).toISOString() } }),
  },
  'access_keys.revoke': {
    who: ['administrator'],
    keys: false,
    status: 204,
    request: async (program) => ({ path: `/api/v1/areas/finance/access-keys/${(await addKey(program, 'finance', 'operator')).id}` }),
  },
  'identities.list': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: at('/api/v1/areas/finance/identities') },
  'identities.put': {
    who: ['administrator'],
    keys: false,
    status: 200,
    request: async (program) => ({ path: `/api/v1/areas/finance/identities/agent/refund/${crypto.randomUUID()}`, body: { sponsor: (await addPerson(program, 'sponsor', { finance: ['operator'] })).id, until: lastDay(program), connections: {} } }),
  },
  'identities.remove': {
    who: ['administrator'],
    keys: false,
    status: 204,
    request: async (program) => {
      const key = { kind: 'agent', package: 'refund', id: crypto.randomUUID() } as const
      const { id: sponsor } = await addPerson(program, 'sponsor', { finance: ['operator'] })
      await program.runtime.identities.put('finance', { ...key, sponsor, until: lastDay(program), connections: {} }, { kind: 'person', id: 'mia' })
      return { path: `/api/v1/areas/finance/identities/agent/refund/${key.id}` }
    },
  },
  'agents.list': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: at('/api/v1/areas/finance/agents?search=refund&only=problems&from=0&limit=5') },
  'agents.get': {
    who: ['builder', 'operator', 'auditor', 'administrator'],
    status: 200,
    request: async (program) => (await activeRefund(program), { path: '/api/v1/areas/finance/agents/refund/letter-reader' }),
  },
  'costs.list': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: at('/api/v1/areas/finance/costs?from=2026-12-01&to=2026-12-31') },
  'costs.by_account': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: at('/api/v1/areas/finance/costs/by-account') },
  'costs.beside_runs': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: at('/api/v1/areas/finance/costs/beside-runs?from=2026-12-01&to=2026-12-31') },
  'quality.list': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: at('/api/v1/areas/finance/quality') },
  'quality.days': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: at('/api/v1/areas/finance/quality/days?package=refunds&agent=reader') },
  'quality.runs': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: at('/api/v1/areas/finance/quality/runs?low=true') },
  'quality.choices': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: at('/api/v1/areas/finance/quality/choices') },
  'quality_rounds.look': { who: ['builder', 'operator', 'administrator'], status: 200, request: toJudge('/look') },
  'quality_rounds.start': { who: ['builder', 'operator', 'administrator'], status: 201, request: toJudge('', { judges: [{ ready: 'tool-failed', version: 1 }] }) },
  'quality_rounds.list': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: at(ROUNDS) },
  'quality_rounds.get': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: ofRound() },
  'quality_rounds.runs': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: ofRound('/runs?low=true') },
  'quality_rounds.reasons': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: ofRound('/reasons') },
  'quality_rounds.stop': { who: ['builder', 'operator', 'administrator'], status: 200, request: ofRound('/stop') },
  'quality_rounds.change': { who: ['builder', 'operator', 'administrator'], status: 200, request: ofRound('', { name: 'Another', was: 'After the new model' }) },
  'quality_rounds.delete': { who: ['builder', 'operator', 'administrator'], status: 204, request: ofRound() },
  'quality_rounds.file': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: ofRound('/file') },
  'quality.run': { who: 'any_role', onlyFor: EVERY_ROLE, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/quality` }) },
  'case_tests.make': { who: ['operator'], keys: false, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await refundThatWas(program)}/case-test`, body: {} }) },
  'case_tests.list': { who: ['operator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/case-tests') },
  'case_tests.get': { who: ['operator', 'auditor'], status: 200, request: async (program) => ({ path: (await caseOut(program, 'asked')).path }) },
  'case_tests.replace': {
    who: ['operator'], keys: false, status: 200,
    async request(program) {
      const { path, revision } = await caseOut(program, 'draft', await refundThatWas(program, { input: { invoiceId: 'INV-1', reason: 'The gate to the yard is broken' } }))
      return { path: `${path}/replace`, body: { revision, text: 'gate to the yard' } }
    },
  },
  'case_tests.ask': { who: ['operator'], keys: false, status: 200, request: ofCase('draft', '/ask', { right: { asItWas: true } }) },
  'case_tests.return': { who: ['operator'], keys: false, status: 200, request: ofCase('asked', '/return', { why: 'The amount is missing.' }) },
  'case_tests.agree': { who: ['operator'], keys: false, status: 200, request: ofCase('asked', '/agree') },
  'case_tests.withdraw': {
    who: ['operator'], keys: false, status: 204,
    async request(program) {
      const { path, revision } = await caseOut(program)
      return { path: `${path}?revision=${revision}` }
    },
  },
  'case_sets.look': { who: ['operator'], keys: false, status: 200, request: async (program) => ({ path: `${SETS}/look`, body: { runs: [await refundThatWas(program)] } }) },
  'case_sets.make': { who: ['operator'], keys: false, status: 201, request: async (program) => ({ path: SETS, body: { id: crypto.randomUUID(), name: 'After the new form', runs: [await refundThatWas(program)] } }) },
  'case_sets.list': { who: ['operator', 'auditor'], status: 200, request: at(SETS) },
  'case_sets.get': { who: ['operator', 'auditor'], status: 200, request: ofSet('draft') },
  'case_sets.runs': { who: ['operator', 'auditor'], status: 200, request: ofSet('draft', '/runs?state=made') },
  'case_sets.open': { who: ['operator', 'auditor'], status: 200, request: async (program) => (({ path, test }) => ({ path: `${path}/tests/${test}/open`, body: {} }))(await setOut(program)) },
  'case_sets.replace': { who: ['operator'], keys: false, status: 200, request: ofSet('draft', '/replace', { text: 'gate to the yard' }) },
  'case_sets.leave_out': { who: ['operator'], keys: false, status: 200, request: async (program) => (({ path, revision, test }) => ({ path: `${path}/leave-out`, body: { revision, tests: [test] } }))(await setOut(program)) },
  'case_sets.ask': { who: ['operator'], keys: false, status: 200, request: lookedAt('draft', '/ask') },
  'case_sets.return': { who: ['operator'], keys: false, status: 200, request: ofSet('asked', '/return', { why: 'The amount is missing.' }) },
  'case_sets.agree': { who: ['operator'], keys: false, status: 200, request: lookedAt('asked', '/agree') },
  'case_sets.change': { who: ['operator'], keys: false, status: 200, request: async (program) => ({ path: (await setOut(program)).path, body: { name: 'Letters of December', was: 'After the new form' } }) },
  'case_sets.delete': {
    who: ['operator'], keys: false, status: 204,
    async request(program) {
      const { path, revision } = await setOut(program)
      return { path: `${path}?revision=${revision}` }
    },
  },
  'quality.talk': { who: 'any_role', onlyFor: EVERY_ROLE, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/conversations/${await conversationOf(program)}/quality` }) },
  'quality.mark': { who: 'any_role', keys: false, onlyFor: EVERY_ROLE, status: 204, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/mark`, body: { good: false, why: 'Not polite' } }) },
  'quality.unmark': { who: 'any_role', keys: false, onlyFor: EVERY_ROLE, status: 204, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/mark` }) },
  'budgets.list': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: at('/api/v1/areas/finance/budgets') },
  // whoever begins to look at an area is there in the first moments of the program, or a little later
  'usage.get': { who: ['builder', 'operator', 'auditor', 'administrator'], costsKey: true, status: 200, request: async ({ runtime }) => (await runtime.usage.ready('finance'), { path: '/api/v1/areas/finance/usage?by=model' }) },
  'usage.report': { who: ['builder', 'operator', 'auditor', 'administrator'], costsKey: true, status: 200, request: async ({ runtime }) => (await runtime.usage.ready('finance'), { path: '/api/v1/areas/finance/usage/report?by=model&then=day' }) },
  'usage.planned': { who: ['builder', 'operator', 'auditor', 'administrator'], costsKey: true, status: 200, request: async () => ({ path: '/api/v1/areas/finance/usage/planned' }) },
  // to a person, because nothing listens at the address of a program here
  'usage.send_planned': { who: ['administrator'], keys: false, status: 200, request: async ({ runtime }) => (await runtime.usage.ready('finance'), { path: '/api/v1/areas/finance/usage/planned/week/send', body: { rule: { what: { time: 'last_week', by: 'agent' }, each: 'monday', to: { by: 'email', roles: ['auditor'] } } } }) },
  'guard.ask': { who: ['builder', 'operator', 'administrator'], guardKey: true, status: 200, request: async (program) => (await shopPolicy(program), { path: `${GUARD}`, body: { kind: 'prompt', policies: ['shop'], text: 'Hello' } }) },
  'guard.restore': { who: ['builder', 'operator', 'administrator'], guardKey: true, status: 200, request: async (program) => (await shopPolicy(program), { path: `${GUARD}/restore`, body: { policies: ['shop'], text: 'Hello', talk: 'T-1' } }) },
  'guard.policies': { who: ['builder', 'operator', 'auditor', 'administrator'], guardKey: true, status: 200, request: at(`${GUARD}/policies`) },
  'guard.policy': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: async (program) => (await shopPolicy(program), { path: `${GUARD}/policies/shop` }) },
  'guard.use': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: at(`${GUARD}/use?days=7`) },
  'guard.calls': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: at(`${GUARD}/calls?only=found`) },
  // an access key has no conversation
  'run_questions.list': { who: 'any_role', keys: false, status: 200, request: at(QUESTIONS) },
  'run_questions.ask': {
    who: 'any_role', keys: false, status: 200,
    async request({ runtime }, _roles, caller) {
      if (caller) await runtime.runQuestions.forget('finance', caller.id)
      return { path: QUESTIONS, body: { id: crypto.randomUUID(), text: 'How many runs failed?' } }
    },
  },
  'run_questions.stop': { who: 'any_role', keys: false, status: 200, request: async (program, _roles, caller) => ({ path: `${QUESTIONS}/${await askedBy(program, caller)}/stop` }) },
  'run_questions.forget': { who: 'any_role', keys: false, status: 204, request: at(QUESTIONS) },
  'alerts.list': { who: 'any_role', status: 200, request: at(ALERTS) },
  // the same once more changes nothing
  'alerts.save': { who: ['administrator'], keys: false, status: 200, request: async () => ({ path: `${ALERTS}/test-${crypto.randomUUID().slice(0, 8)}`, body: { rule: QUEUE_LONG, replaces: null, reason: 'For a test' } }) },
  'alerts.test': { who: ['administrator'], keys: false, status: 200, request: async () => ({ path: `${ALERTS}/not-saved/test`, body: { tell: QUEUE_LONG.tell } }) },
  'alerts.turn_on': { who: ['administrator'], keys: false, status: 200, request: async () => ({ path: '/api/v1/areas/finance/alert-proposals', body: { reason: 'We want to know' } }) },
  'alerts.told': { who: 'any_role', status: 200, request: at('/api/v1/areas/finance/told-alerts') },
  'alerts.told_one': { who: 'any_role', status: 200, onlyFor: ['administrator', 'operator', 'builder', 'auditor'], request: async (program) => ({ path: await toldAlert(program) }) },
  'alerts.take': { who: 'any_role', keys: false, status: 200, onlyFor: ['administrator', 'operator'], saysNo: 'to_readers', request: async (program) => ({ path: `${await toldAlert(program)}/taker` }) },
  'alerts.give_back': { who: 'any_role', keys: false, status: 204, onlyFor: ['administrator', 'operator'], saysNo: 'to_readers', request: async (program) => ({ path: `${await toldAlert(program, true)}/taker` }) },
  'budgets.give': { who: ['administrator'], keys: false, status: 200, request: async (program) => { const { id, limit, until } = await newBudget(program); return { path: `/api/v1/areas/finance/budgets/${id}/more`, body: { amount: '5', reason: 'The end of the month', limit, until } } } },
  'said_no.list': { who: ['operator', 'auditor'], status: 200, request: at(SAID_NO) },
  'said_no.add': { who: ['operator'], status: 201, request: async () => ({ path: SAID_NO, body: saidNoForm() }) },
  'said_no.end': { who: ['operator'], keys: false, status: 204, request: async (program) => ({ path: `${await newSaidNo(program)}/end`, body: {} }) },
  'danger_reports.list': { who: ['operator', 'auditor', 'administrator'], status: 200, request: at(DANGER_REPORTS) },
  'danger_reports.get': { who: ['operator', 'auditor', 'administrator'], status: 200, request: async (program) => ({ path: await newDanger(program) }) },
  'danger_reports.decide': { who: ['operator'], keys: false, status: 204, request: async (program) => ({ path: `${await newDanger(program)}/state`, body: { was: 'open', state: 'looked_after', note: 'I have called them.' } }) },
  'danger_reports.read_package': {
    who: ['administrator'], keys: false, status: 204,
    request: async (program) => {
      await activeRefund(program)
      await program.runtime.dangers.read('finance', 'refund', null, { kind: 'person', id: 'test' })
      return { path: '/api/v1/areas/finance/danger-not-read/refund', body: { isRead: false, reason: 'It takes in claims after accidents.' } }
    },
  },
  'person_asks.list': { who: ['operator', 'auditor'], status: 200, request: at(PERSON_ASKS) },
  'person_asks.get': { who: ['operator', 'auditor'], status: 200, request: async (program) => ({ path: await newAsk(program) }) },
  'person_asks.decide': { who: ['operator'], keys: false, status: 204, request: async (program) => ({ path: `${await newAsk(program)}/state`, body: { state: 'none' } }) },
  'came_back.list': { who: ['operator', 'auditor'], status: 200, request: at(CAME_BACK) },
  'came_back.get': { who: ['operator', 'auditor'], status: 200, request: async (program) => ({ path: await newLetterBack(program) }) },
  'came_back.decide': { who: ['operator'], keys: false, status: 204, request: async (program) => ({ path: `${await newLetterBack(program)}/state`, body: { state: 'done' } }) },
  'promises.list': { who: ['operator', 'auditor'], status: 200, request: at(PROMISES) },
  'promises.get': { who: ['operator', 'auditor'], status: 200, request: async (program) => ({ path: await newPromise(program) }) },
  'promises.decide': { who: ['operator'], keys: false, status: 204, request: async (program) => ({ path: `${await newPromise(program)}/state`, body: { state: 'none' } }) },
  'person_requests.list': { who: ['operator', 'auditor'], status: 200, request: at(PERSON_REQUESTS) },
  'person_requests.days': { who: ['operator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/person-request-days?what=delete&laws=ccpa,gdpr&came=2026-12-01') },
  'person_requests.get': { who: ['operator', 'auditor'], status: 200, request: async (program) => ({ path: await newRequest(program) }) },
  'person_requests.finds': { who: ['operator', 'auditor'], status: 200, request: async (program) => ({ path: `${await newRequest(program)}/finds?place=cases` }) },
  'person_requests.add': { who: ['operator'], keys: false, status: 201, request: async () => ({ path: PERSON_REQUESTS, body: askedForm() }) },
  'person_requests.prove': { who: ['operator'], keys: false, status: 204, request: async (program) => ({ path: `${await newRequest(program)}/proof`, body: { version: 1, how: 'paper' } }) },
  'person_requests.longer': { who: ['operator'], keys: false, status: 204, request: async (program) => ({ path: `${await newRequest(program)}/longer`, body: { version: 1 } }) },
  'person_requests.answer': { who: ['operator'], keys: false, status: 200, request: async (program) => ({ path: `${await newRequest(program)}/answer`, body: { version: 1, answer: 'refused', why: 'other', words: null } }) },
  'person_requests.look': { who: ['operator'], keys: false, status: 204, request: ofLooked('/look', { texts: null }) },
  'person_requests.decide': { who: ['operator'], keys: false, status: 200, request: ofLooked('/decisions', { place: 'cases', ids: null, as: 'stays' }) },
  'person_requests.place': { who: ['operator'], keys: false, status: 204, request: ofLooked('/places', { place: 'studio', state: 'nothing' }) },
  'person_requests.copy': { who: ['operator'], keys: false, status: 200, request: async (program) => ({ path: `${(await lookedRequest(program)).path}/copy` }) },
  'evidence.get': { who: ['administrator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/evidence') },
  'evidence.exceptions': { who: ['administrator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/evidence/exceptions') },
  'evidence.changes': { who: ['administrator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/evidence/changes?group=roles') },
  'evidence.files': { who: ['administrator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/evidence/files') },
  'changes.overview': { who: ['administrator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/changes/overview?days=30') },
  'changes.not_done': { who: ['administrator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/changes/not-done') },
  'changes.looks': { who: ['administrator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/changes/looks?days=30') },
  // there is nothing with this name: changes-overview.integration.ts has those that are there
  'changes.see': { who: ['administrator', 'auditor'], keys: false, status: 404, request: async () => ({ path: '/api/v1/areas/finance/changes/looks/seen', body: { id: 'night:person:nobody:1', note: 'It was the update' } }) },
  'changes.unsee': { who: ['administrator', 'auditor'], keys: false, status: 404, request: async () => ({ path: '/api/v1/areas/finance/changes/looks/unseen', body: { id: 'night:person:nobody:1' } }) },
  'changes.seal': { who: ['administrator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/changes/seal') },
  'changes.check_seal': { who: ['administrator', 'auditor'], keys: false, status: 200, request: async () => ({ path: '/api/v1/areas/finance/changes/seal', body: {} }) },
  'organization_rules.get': { who: EVERY_ROLE, status: 200, request: at('/api/v1/areas/finance/organization-rules') },
  // the rules hold in every area, and nobody here administers both: organization-rules.integration.ts
  'organization_rules.take': { who: ['administrator'], keys: false, status: 403, request: async () => ({ path: '/api/v1/areas/finance/organization-rules/versions', body: new Blob(['{}'], { type: 'application/json' }) }) },
  'organization_rules.choose': { who: ['administrator'], keys: false, status: 403, request: async () => ({ path: '/api/v1/areas/finance/organization-rules/from-studio', body: { takes: true, reason: 'We follow the organization' } }) },
  // the settings of this program do not have the page: with it, studio-page.integration.ts
  'studio.page': { who: EVERY_ROLE, status: 404, request: at('/api/v1/areas/finance/studio') },
  'studio.connect': { who: ['administrator'], keys: false, status: 404, request: async () => ({ path: '/api/v1/areas/finance/studio/connection', body: { code: 'ABCD-EFGH-JKMN-PQRS' } }) },
  'studio.leave': { who: ['administrator'], keys: false, status: 404, request: async () => ({ path: '/api/v1/areas/finance/studio/connection/end', body: { reason: 'We move' } }) },
  'studio.ask_key': { who: ['administrator'], keys: false, status: 404, request: async () => ({ path: '/api/v1/areas/finance/studio/keys', body: { name: '2027', publicKey: 'x', reason: 'It is ours' } }) },
  'studio.agree_key': { who: ['administrator'], keys: false, status: 404, request: async () => ({ path: '/api/v1/areas/finance/studio/keys/requests/1/agree', body: { reason: 'It is ours' } }) },
  'studio.refuse_key': { who: ['administrator'], keys: false, status: 404, request: async () => ({ path: '/api/v1/areas/finance/studio/keys/requests/1/refuse', body: { reason: 'I do not know it' } }) },
  'studio.end_key': { who: ['administrator'], keys: false, status: 404, request: async () => ({ path: `/api/v1/areas/finance/studio/keys/${'a'.repeat(64)}/end`, body: { reason: 'It leaked' } }) },
  'studio.releases': { who: EVERY_ROLE, status: 200, request: at('/api/v1/areas/finance/studio/releases') },
  // this Runtime is not connected, so Studio has none for it
  'studio.install': { who: ['operator'], status: 404, request: at(`/api/v1/areas/finance/studio/releases/${'a'.repeat(64)}/install`) },
  'checks.test': { who: ['administrator'], status: 404, request: at('/api/v1/areas/finance/checks/nobody-has-it/test') },
  'checks.compare': { who: ['administrator'], status: 404, request: async () => ({ path: '/api/v1/areas/finance/checks/nobody-has-it/compare', body: { language: 'en' } }) },
  'connections.list': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: at('/api/v1/areas/finance/connections') },
  'connection_choices.list': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: at('/api/v1/areas/finance/connection-choices') },
  'connections.forms': { who: ['administrator'], status: 200, request: at('/api/v1/areas/finance/connection-forms') },
  'connections.get': { who: ['operator', 'auditor', 'administrator'], status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/connections/${await savedConnection(program)}` }) },
  'connections.save': { who: ['administrator'], keys: false, status: 200, request: async () => ({ path: `/api/v1/areas/finance/connections/made-${crypto.randomUUID().slice(0, 8)}`, body: LEDGER }) },
  // nobody listens there, which is an answer too
  'connections.take_over': { who: ['administrator'], keys: false, status: 404, request: async () => ({ path: '/api/v1/areas/finance/connections/nobody-has-it/take-over', body: { replaces: null, reason: 'We look after it here' } }) },
  'connections.test': { who: ['operator', 'administrator'], status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/connections/${await storedSecret(program, { url: 'http://127.0.0.1:1' })}/test` }) },
  // a door that nobody answers: the test says so, and that is an answer
  'connections.try': { who: ['administrator'], keys: false, status: 200, request: async () => ({ path: `/api/v1/areas/finance/connections/tried-${crypto.randomUUID().slice(0, 8)}/try`, body: { kind: 'sql', settings: { system: 'postgresql', host: '127.0.0.1', port: 1, database: 'orders', user: 'reads', tls: 'off' }, secret: { password: 'made-up' }, test: false, replaces: null } }) },
  // no connection here is a ready one. What comes of a try is in connection-tries.integration.ts
  'connections.tries.start': { who: ['administrator', 'builder', 'operator'], keys: false, status: 404, request: async () => ({ path: '/api/v1/areas/finance/connections/none/tries', body: { id: crypto.randomUUID(), action: 'read-issue', input: {} } }) },
  'connections.tries.look': { who: ['administrator', 'builder', 'operator'], keys: false, status: 404, request: async () => ({ path: `/api/v1/areas/finance/connections/none/tries/${crypto.randomUUID()}` }) },
  'connections.tries.answer': { who: ['administrator', 'builder', 'operator'], keys: false, status: 404, request: async () => ({ path: `/api/v1/areas/finance/connections/none/tries/${crypto.randomUUID()}/answer`, body: { ask: 'a', answer: 'yes' } }) },
  // the area of these tests has no ready connection: what they do is in connection-checks.integration.ts
  'connections.check.look': { who: ['administrator'], keys: false, status: 404, request: at('/api/v1/areas/finance/connections/none/check') },
  'connections.check.account': { who: ['administrator'], keys: false, status: 404, request: at('/api/v1/areas/finance/connections/none/check/account') },
  'connections.check.begin': { who: ['administrator'], keys: false, status: 404, request: async () => ({ path: '/api/v1/areas/finance/connections/none/check', body: { id: crypto.randomUUID(), what: 'reads' } }) },
  'connections.check.stop': { who: ['administrator'], keys: false, status: 404, request: async () => ({ path: '/api/v1/areas/finance/connections/none/check/stop', body: { id: crypto.randomUUID() } }) },
  'connections.check.answer': { who: ['administrator'], keys: false, status: 404, request: async () => ({ path: '/api/v1/areas/finance/connections/none/check/answer', body: { id: crypto.randomUUID(), question: 1, does: true } }) },
  'connections.check.clean_up': { who: ['administrator'], keys: false, status: 404, request: async () => ({ path: '/api/v1/areas/finance/connections/none/check/clean-up', body: { id: crypto.randomUUID() } }) },
  'connections.check.files': { who: ['administrator'], keys: false, status: 404, request: async () => ({ path: `/api/v1/areas/finance/connections/none/check/${crypto.randomUUID()}/files` }) },
  'proofs.list': { who: ['administrator'], keys: false, status: 200, request: at('/api/v1/areas/finance/checks-of-everything') },
  'proofs.look': { who: ['administrator'], keys: false, status: 404, request: at('/api/v1/areas/finance/checks-of-everything/database/none') },
  'proofs.begin': { who: ['administrator'], keys: false, status: 404, request: async () => ({ path: '/api/v1/areas/finance/checks-of-everything/database/none', body: { id: crypto.randomUUID() } }) },
  'proofs.stop': { who: ['administrator'], keys: false, status: 404, request: async () => ({ path: '/api/v1/areas/finance/checks-of-everything/database/none/stop', body: { id: crypto.randomUUID() } }) },
  'proofs.clean_up': { who: ['administrator'], keys: false, status: 404, request: async () => ({ path: '/api/v1/areas/finance/checks-of-everything/database/none/clean-up', body: { id: crypto.randomUUID() } }) },
  'proofs.file': { who: ['administrator'], keys: false, status: 404, request: async () => ({ path: `/api/v1/areas/finance/checks-of-everything/database/none/${crypto.randomUUID()}/file` }) },
  'connections.uses': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/connections/${await storedSecret(program)}/uses` }) },
  'connections.calls': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/connections/${await storedSecret(program)}/calls` }) },
  // of a connection that leads to no database: `connection-tables.integration.ts` has one that does
  'connections.questions': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/connections/${await sameConnection(program)}/questions` }) },
  'connections.questions.table': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 404, request: async (program) => ({ path: `/api/v1/areas/finance/connections/${await sameConnection(program)}/questions/table?place=trade.orders` }) },
  'connections.questions.look': { who: ['administrator'], keys: false, status: 409, request: async (program) => ({ path: `/api/v1/areas/finance/connections/${await sameConnection(program)}/questions/look`, body: {} }) },
  'connections.questions.draft': { who: ['administrator'], keys: false, status: 409, request: async (program) => ({ path: `/api/v1/areas/finance/connections/${await sameConnection(program)}/questions/drafts`, body: { tables: [{ schema: 'trade', name: 'orders' }] } }) },
  'connections.changes': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/connections/${await storedSecret(program)}/changes` }) },
  'connections.put_secret': { who: ['administrator'], keys: false, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/connections/${await storedSecret(program)}/secret`, body: { value: 'made-up' } }) },
  'connections.set_secret_end': { who: ['administrator'], keys: false, status: 204, request: async (program) => ({ path: `/api/v1/areas/finance/connections/${await storedSecret(program)}/secret/end`, body: { endsAt: null } }) },
  'connections.end_old_secret': { who: ['administrator'], keys: false, status: 204, request: async (program) => ({ path: `/api/v1/areas/finance/connections/${await storedSecret(program, { withOld: true })}/secret/old` }) },
  'connections.remove_secret': { who: ['administrator'], keys: false, status: 204, request: async (program) => ({ path: `/api/v1/areas/finance/connections/${await storedSecret(program)}/secret` }) },
  'connections.connect': { who: ['administrator'], keys: false, status: 303, request: async (program) => ({ path: `/api/v1/areas/finance/connections/${await areaAccount(program)}/connect` }) },
  'connections.take_back_account': { who: ['administrator'], keys: false, status: 204, request: async (program) => ({ path: `/api/v1/areas/finance/connections/${await areaAccount(program, { isConnected: true })}/account` }) },
  // an address inside, so nothing leaves: mcp-servers.integration.ts looks at made-up servers and saves them
  'other_agents.list': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: at('/api/v1/areas/finance/other-agents') },
  'other_agents.look': { who: ['administrator'], keys: false, status: 400, request: async () => ({ path: '/api/v1/areas/finance/other-agents/look', body: { address: 'https://10.0.0.5', signIn: null } }) },
  'other_agents.get': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 404, request: at('/api/v1/areas/finance/other-agents/nobody-has-it') },
  'other_agents.look_again': { who: ['builder', 'administrator'], keys: false, status: 404, request: async () => ({ path: '/api/v1/areas/finance/other-agents/nobody-has-it/look' }) },
  'other_agents.for_package': { who: ['builder', 'administrator'], keys: false, status: 404, request: async () => ({ path: '/api/v1/areas/finance/other-agents/nobody-has-it/for-package', body: { skill: 'find-shipment' } }) },
  'other_agents.save': { who: ['administrator'], keys: false, status: 400, request: async () => ({ path: '/api/v1/areas/finance/other-agents/inside', body: { settings: { url: 'https://10.0.0.5/.well-known/agent-card.json', sign_in: 'none' }, secret: null, test: false, replaces: null, reason: 'Try it' } }) },
  'mcp_servers.list': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: at('/api/v1/areas/finance/mcp-servers') },
  'mcp_servers.look': { who: ['administrator'], keys: false, status: 400, request: async () => ({ path: '/api/v1/areas/finance/mcp-servers/look', body: { address: 'https://10.0.0.5/mcp', signIn: null } }) },
  'mcp_servers.look_again': { who: ['builder', 'administrator'], keys: false, status: 404, request: async () => ({ path: '/api/v1/areas/finance/mcp-servers/nobody-has-it/look' }) },
  'mcp_servers.for_package': { who: ['builder', 'administrator'], keys: false, status: 404, request: async () => ({ path: '/api/v1/areas/finance/mcp-servers/nobody-has-it/for-package', body: { tool: 'find_part' } }) },
  'mcp_servers.save': { who: ['administrator'], keys: false, status: 400, request: async () => ({ path: '/api/v1/areas/finance/mcp-servers/inside', body: { address: 'https://10.0.0.5/mcp', signIn: { way: 'none' }, passOn: [], allow: { tools: [], texts: [], prompts: [] }, test: false, replaces: null, reason: 'We need parts' } }) },
  'my_connections.list': { who: 'any_role', keys: false, status: 200, request: async (program) => (await ownAccounts(program), { path: '/api/v1/areas/finance/my-connections' }) },
  'my_connections.connect': { who: 'any_role', keys: false, status: 303, request: async (program) => ({ path: `/api/v1/areas/finance/my-connections/${await ownAccounts(program)}/connect` }) },
  'my_connections.take_back': { who: 'any_role', keys: false, status: 204, request: async (program, roles) => ({ path: `/api/v1/areas/finance/my-connections/${await ownAccounts(program, { connectedBy: roles })}` }) },
  // it says so to everybody: the address names no connection. `person-access.integration.ts` goes the whole way
  'my_connections.page': { who: 'anyone', status: 400, request: at('/connect') },
  'oauth_client.document': { who: 'anyone', status: 200, request: at('/connect/client.json') },
  // a page that says so: this browser has not begun it
  'my_connections.complete': { who: 'anyone', status: 400, request: at('/connect/callback?state=x&code=x') },
  // nobody has signed this event
  'channels.take': { who: 'anyone', status: 401, request: async () => ({ path: '/api/v1/channels/chat/finance', body: new Blob(['{}'], { type: 'application/json' }) }) },
  'channels.list': { who: ['administrator', 'operator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/channels') },
  'channels.get': { who: ['administrator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/channels/teams') },
  // `channel-settings.integration.ts` saves some. Here, somebody else was faster
  'channels.save': { who: ['administrator'], keys: false, status: 409, request: async (program) => ({ path: await teamsThere(program), body: { settings: TEAMS, replaces: 999_999, reason: 'We work in Teams' } }) },
  // Microsoft Teams needs no yes. `telegram-settings.integration.ts` gives one
  'channels.agree': { who: ['administrator'], keys: false, status: 404, request: async (program) => ({ path: `${await teamsThere(program)}/agreement`, body: { agrees: true, reason: 'Our customers write there' } }) },
  'channels.put_secret': { who: ['administrator'], keys: false, status: 204, request: async (program) => ({ path: `${await teamsThere(program)}/secrets/secret`, body: { value: 'a-made-up-secret' } }) },
  'channels.remove_secret': { who: ['administrator'], keys: false, status: 204, request: async (program) => ({ path: `${await teamsThere(program)}/secrets/secret` }) },
  'channels.app_file': { who: ['administrator'], status: 200, request: async (program) => ({ path: `${await teamsThere(program)}/app-file` }) },
  'channels.test': { who: ['administrator', 'operator'], keys: false, status: 200, request: async () => ({ path: '/api/v1/areas/finance/channels/chat/test', body: { language: 'en' } }) },
  'channel_links.list': { who: ['administrator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/channel-links?state=linked&search=mia&limit=2') },
  'channel_links.undo': { who: ['administrator'], keys: false, status: 204, request: async (program) => ({ path: `/api/v1/areas/finance/channel-links/${await seenThere(program, { person: (await anybody(program)).id })}` }) },
  'my_channel_links.list': { who: 'any_role', keys: false, status: 200, request: at('/api/v1/areas/finance/my-channel-links') },
  // `channels.integration.ts` goes the whole way. Here, the link is over and says so on a page
  'my_channel_links.claim': { who: 'any_role', keys: false, status: 400, request: at('/api/v1/areas/finance/my-channel-links?link=x') },
  // the link of somebody else
  'my_channel_links.undo': { who: 'any_role', keys: false, status: 404, request: async (program) => ({ path: `/api/v1/areas/finance/my-channel-links/${await seenThere(program, { person: (await anybody(program)).id })}` }) },
  'my_channel_links.page': { who: 'anyone', status: 400, request: at('/channel-link?area=finance&link=x') },
  'releases.list': { who: EVERY_ROLE, status: 200, request: at('/api/v1/areas/finance/releases?package=refund&limit=2') },
  'releases.get': { who: EVERY_ROLE, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/releases/${await untouchedRelease(program)}` }) },
  // with `from`: when no release is active, there is nothing to compare, and no file is read
  'releases.changes': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/releases/${await untouchedRelease(program)}/changes?from=${await otherRelease(program)}` }) },
  'releases.stands_still': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/releases/${await untouchedRelease(program)}/stands-still?by=activate` }) },
  'releases.report': { who: EVERY_ROLE, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/releases/${await untouchedRelease(program)}/report` }) },
  'releases.install': { who: ['operator'], status: 201, request: async () => ({ path: '/api/v1/areas/finance/releases', body: await newRelease() }) },
  // the area has no connection and no model for it
  'releases.activate': { who: ['operator'], status: 409, request: async (program) => ({ path: `/api/v1/areas/finance/releases/${await untouchedRelease(program)}/activate`, body: { reason: 'The limit is new' } }) },
  'releases.retire': { who: ['operator'], status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/releases/${await untouchedRelease(program)}/retire`, body: { reason: 'It books twice' } }) },
  'releases.delete': { who: ['operator'], status: 204, request: async (program) => ({ path: `/api/v1/areas/finance/releases/${await untouchedRelease(program)}/delete`, body: { reason: 'Nobody needs it' } }) },
  // both are open to other roles when the start names them: open-starts.integration.ts
  'runs.start': {
    who: 'any_role',
    onlyFor: ['operator', 'builder'],
    saysNo: true,
    programKey: ['start'],
    status: 201,
    request: async (program) => {
      await ordersIn(program)
      return { path: '/api/v1/areas/finance/workflows/returns/runs', body: { package: 'orders', input: { order: crypto.randomUUID() } } }
    },
  },
  'runs.start_with_files': {
    who: 'any_role',
    onlyFor: ['operator', 'builder'],
    saysNo: true,
    programKey: ['files'],
    status: 201,
    request: async (program) => {
      await ordersIn(program)
      return { path: '/api/v1/areas/finance/workflows/returns/runs/with-files', body: formOf({ package: 'orders', input: JSON.stringify({ order: crypto.randomUUID() }) }) }
    },
  },
  'ready_code.get': { who: 'any_role', onlyFor: EVERY_ROLE, status: 200, request: async (program) => { await ordersIn(program); return { path: '/api/v1/areas/finance/ready-code?kind=workflow&package=orders&name=returns' } } },
  'ready_tool.workflow': { who: 'any_role', onlyFor: EVERY_ROLE, programKey: ['tool'], status: 200, request: async (program) => { await ordersIn(program); return { path: '/api/v1/areas/finance/workflows/orders/returns/mcp', ...TOOLS_LIST } } },
  // the key of this test is for a workflow
  'ready_tool.agent': { who: 'any_role', keys: false, onlyFor: ['operator'], saysNo: true, programKey: ['tool'], programStatus: 403, status: 200, request: async (program) => { await talksFor(program); return { path: '/api/v1/areas/finance/agents/helpdesk/refunds/mcp', ...TOOLS_LIST } } },
  // An address of an area that nobody here has a key for. Who may send to one that is there: events.integration.ts
  'events.take': { who: 'anyone', status: 401, request: async () => ({ path: '/api/v1/events/nowhere.orders.returns.shop', body: { order: 'A-1' } }) },
  // the same for the address of a connection: app-starts.integration.ts
  'events.take_of_connection': { who: 'anyone', status: 401, request: async () => ({ path: '/api/v1/connection-events/nowhere.to-dos', body: { event_name: 'item:completed' } }) },
  // an agent of another platform calls with the word of its task: other-agents.integration.ts
  // nobody has asked for notices there: source-news.integration.ts has real ones
  'notices.sharepoint': { who: 'anyone', status: 401, request: async () => ({ path: '/api/v1/notices/sharepoint?area=finance', body: { value: [] } }) },
  'notices.drive': { who: 'anyone', status: 401, request: async () => ({ path: '/api/v1/notices/drive?area=finance', body: {} }) },
  'other_agents.called': { who: 'anyone', status: 401, request: async () => ({ path: '/api/v1/agent-calls/finance.00000000-0000-4000-8000-000000000000', body: {} }) },
  // no release here has an agent for people without an account. What an administrator does with one: public-agents.integration.ts, and what a visitor can do: visitors.integration.ts
  'public_agents.list': { who: ['administrator', 'operator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/public-agents') },
  'public_agents.open': { who: ['administrator'], keys: false, status: 409, request: async () => ({ path: '/api/v1/areas/finance/public-agents', body: { package: 'nobody', agent: 'has-it', ...PUBLIC_TERMS } }) },
  'public_agents.change': { who: ['administrator'], keys: false, status: 404, request: async () => ({ path: '/api/v1/areas/finance/public-agents/nobody', body: { ...PUBLIC_TERMS, version: 1 } }) },
  'public_agents.close': { who: ['administrator'], keys: false, status: 404, request: async () => ({ path: '/api/v1/areas/finance/public-agents/nobody/close', body: { reason: WHY } }) },
  'public_agents.unanswered': { who: ['administrator', 'operator', 'auditor'], status: 404, request: at('/api/v1/areas/finance/public-agents/nobody/unanswered') },
  'visitors.page': { who: 'anyone', status: 404, request: byVisitor('/talk/finance/nobody') },
  'visitors.window': { who: 'anyone', status: 404, request: byVisitor('/talk/finance/nobody/window.js') },
  'visitors.look': { who: 'anyone', status: 404, request: byVisitor('/api/v1/public/finance/nobody') },
  'visitors.say': { who: 'anyone', status: 404, request: byVisitor('/api/v1/public/finance/nobody/messages', { text: 'Hello', key: 'made-up-key' }) },
  'visitors.messages': { who: 'anyone', status: 404, request: byVisitor('/api/v1/public/finance/nobody/talks/nobody') },
  'visitors.follow': { who: 'anyone', status: 404, request: byVisitor('/api/v1/public/finance/nobody/talks/nobody/events') },
  'visitors.stop': { who: 'anyone', status: 404, request: byVisitor('/api/v1/public/finance/nobody/talks/nobody/stop') },
  'visitors.again': { who: 'anyone', status: 404, request: byVisitor('/api/v1/public/finance/nobody/talks/nobody/again') },
  'visitors.prove': { who: 'anyone', status: 404, request: byVisitor('/api/v1/public/finance/nobody/talks/nobody/proofs/nobody', { typed: '123456' }) },
  'visitors.code_again': { who: 'anyone', status: 404, request: byVisitor('/api/v1/public/finance/nobody/talks/nobody/proofs/nobody/again') },
  'visitors.hand_over': { who: 'anyone', status: 404, request: byVisitor('/api/v1/public/finance/nobody/person', { contact: 'nora@visitor.test', message: 'Hello', key: 'made-up-key' }) },
  'visitors.forget': { who: 'anyone', status: 404, request: byVisitor('/api/v1/public/finance/nobody/visitor') },
  // what a program of somebody else can do with one over A2A: asked-without-key.integration.ts
  'a2a_visitors.card': { who: 'anyone', status: 404, request: byVisitor('/talk/finance/nobody/a2a/.well-known/agent-card.json') },
  'a2a_visitors.keys': { who: 'anyone', status: 404, request: byVisitor('/talk/finance/nobody/a2a/keys') },
  'a2a_visitors.call': { who: 'anyone', status: 404, request: byVisitor('/talk/finance/nobody/a2a') },
  'a2a_visitors.send': { who: 'anyone', status: 404, request: byVisitor('/talk/finance/nobody/a2a/message:send') },
  'a2a_visitors.stream': { who: 'anyone', status: 404, request: byVisitor('/talk/finance/nobody/a2a/message:stream') },
  'a2a_visitors.tasks': { who: 'anyone', status: 404, request: byVisitor('/talk/finance/nobody/a2a/tasks') },
  'a2a_visitors.task': { who: 'anyone', status: 404, request: byVisitor('/talk/finance/nobody/a2a/tasks/none') },
  'a2a_visitors.change_task': { who: 'anyone', status: 404, request: byVisitor('/talk/finance/nobody/a2a/tasks/none:cancel') },
  'asked.list': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: at('/api/v1/areas/finance/asked') },
  'asked.callers': { who: ['administrator'], keys: false, status: 200, request: at('/api/v1/areas/finance/asked/callers') },
  'asked.switch': { who: ['administrator'], keys: false, status: 409, request: async () => ({ path: '/api/v1/areas/finance/asked/switch', body: { on: true, seen: 99, reason: WHY } }) },
  'asked.change': { who: ['administrator'], keys: false, status: 404, request: async () => ({ path: '/api/v1/areas/finance/asked/offers', body: { kind: 'workflow', package: 'nobody', name: 'has-it', on: true, callers: [], seen: 0, reason: WHY } }) },
  'asked.card': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 404, request: at('/api/v1/areas/finance/asked/card?kind=workflow&package=nobody&name=has-it') },
  // agents of other platforms ask: an agent that nobody has switched on is not there. What they get from one that is: asked.integration.ts
  'a2a.keys': { who: 'anyone', status: 200, cache: 'public, max-age=300', request: at('/a2a/keys') },
  'a2a.agents': { who: 'anyone', status: 404, request: at('/a2a/nowhere/agents') },
  'a2a.card': { who: 'anyone', status: 404, request: at('/a2a/finance/nobody/.well-known/agent-card.json') },
  'a2a.call': { who: 'anyone', status: 404, request: at('/a2a/finance/nobody') },
  'a2a.send': { who: 'anyone', status: 404, request: at('/a2a/finance/nobody/message:send') },
  'a2a.stream': { who: 'anyone', status: 404, request: at('/a2a/finance/nobody/message:stream') },
  'a2a.tasks': { who: 'anyone', status: 404, request: at('/a2a/finance/nobody/tasks') },
  'a2a.task': { who: 'anyone', status: 404, request: at('/a2a/finance/nobody/tasks/none') },
  'a2a.change_task': { who: 'anyone', status: 404, request: at('/a2a/finance/nobody/tasks/none:cancel') },
  'a2a.call_backs': { who: 'anyone', status: 404, request: at('/a2a/finance/nobody/tasks/none/pushNotificationConfigs') },
  'a2a.add_call_back': { who: 'anyone', status: 404, request: at('/a2a/finance/nobody/tasks/none/pushNotificationConfigs') },
  'a2a.call_back': { who: 'anyone', status: 404, request: at('/a2a/finance/nobody/tasks/none/pushNotificationConfigs/one') },
  'a2a.delete_call_back': { who: 'anyone', status: 404, request: at('/a2a/finance/nobody/tasks/none/pushNotificationConfigs/one') },
  'a2a.long_card': { who: 'anyone', status: 404, request: at('/a2a/finance/nobody/extendedAgentCard') },
  'a2a.file': { who: 'anyone', status: 404, request: at('/a2a/finance/nobody/files/none') },
  'telephones.get': { who: 'any_role', keys: false, status: 200, request: at('/api/v1/areas/finance/telephones') },
  'night_rest.get': { who: 'any_role', keys: false, status: 200, request: at('/api/v1/areas/finance/night-rest') },
  'working_time.get': { who: 'any_role', keys: false, status: 200, request: at('/api/v1/areas/finance/working-time') },
  'work.get': { who: 'any_role', keys: false, status: 200, request: at('/api/v1/areas/finance/work') },
  'conversations.agents': { who: 'any_role', keys: false, status: 200, request: at('/api/v1/areas/finance/chat-agents') },
  // which roles talk with an agent stands in its file
  'conversations.begin': { who: 'any_role', keys: false, onlyFor: ['operator'], status: 201, request: async (program) => (await talksFor(program), { path: '/api/v1/areas/finance/conversations', body: { package: 'helpdesk', agent: 'refunds', text: 'Is INV-1 paid?' } }) },
  'conversations.list': { who: 'own', status: 200, request: async (program, _, caller) => (await conversationOf(program, caller?.id), { path: '/api/v1/areas/finance/conversations?limit=1' }) },
  'conversations.get': { who: 'own', status: 200, request: ownTalk() },
  'conversations.rename': { who: 'own', status: 204, request: ownTalk('', { title: 'An invoice' }) },
  'conversations.delete': { who: 'own', status: 204, request: ownTalk() },
  'conversations.end': { who: 'own', status: 204, request: ownTalk('/end') },
  'conversations.tool': { who: 'own', status: 200, request: async (program, _, caller) => ({ path: `/api/v1/areas/finance/conversations/${await withRead(program, await conversationOf(program, caller?.id))}` }) },
  'conversations.messages': { who: 'own', status: 200, request: ownTalk('/messages?limit=5') },
  'conversations.send': { who: 'own', onlyFor: ['operator'], status: 201, request: ownTalk('/messages', { text: 'And INV-2?' }) },
  // as a list it ends by itself; how it stays open is tested in conversations-live.integration.ts
  'conversations.events': { who: 'own', status: 200, request: ownTalk('/events?as=list') },
  'conversations.stop': { who: 'own', status: 200, request: ownTalk('/stop', {}) },
  'conversations.again': { who: 'own', onlyFor: ['operator'], status: 200, request: ownTalk('/again') },
  'conversations.summary': { who: 'own', status: 200, request: ownSummary() },
  'conversations.correct_summary': { who: 'own', status: 200, request: ownSummary({ text: '- The invoice is INV-2', instead: 1 }) },
  'conversations.sheets': { who: 'own', status: 200, request: ownSheet('') },
  'conversations.sheet': { who: 'own', status: 200, request: ownSheet('/1?version=1') },
  'conversations.sheet_shown': { who: 'own', status: 200, request: ownSheet('/1/versions/1/shown') },
  'conversations.sheet_file': { who: 'own', status: 200, request: ownSheet('/2/versions/1/file?as=docx') },
  'conversations.change_sheet': { who: 'own', status: 201, request: ownSheet('/2/versions', { from: 1, newest: 1, text: 'Hello again' }) },
  'conversations.export': { who: 'own', status: 200, request: ownTalk('/export?format=markdown&language=de') },
  'conversations.all': { who: ['operator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/all-conversations?limit=2') },
  // the settings of the area name nobody who may read what others say
  'conversations.read': { who: 'any_role', keys: false, status: 403, request: async (program) => ({ path: `/api/v1/areas/finance/all-conversations/${await conversationOf(program)}/messages` }) },
  'conversations.read_sheets': { who: 'any_role', keys: false, status: 403, request: sheetOfOthers('') },
  'conversations.read_sheet': { who: 'any_role', keys: false, status: 403, request: sheetOfOthers('/1') },
  'conversations.read_sheet_shown': { who: 'any_role', keys: false, status: 403, request: sheetOfOthers('/1/versions/1/shown') },
  'conversations.read_sheet_file': { who: 'any_role', keys: false, status: 403, request: sheetOfOthers('/2/versions/1/file?as=docx') },
  'conversations.read_summary': { who: 'any_role', keys: false, status: 403, request: async (program) => ({ path: `/api/v1/areas/finance/all-conversations/${await conversationOf(program)}/summary` }) },
  'event_addresses.list': { who: EVERY_ROLE, status: 200, request: at(ADDRESSES) },
  'event_addresses.choices': { who: ['administrator'], status: 200, request: at(`${ADDRESSES}/choices`) },
  'event_addresses.look': { who: ['administrator'], status: 200, request: async () => ({ path: `${ADDRESSES}/look`, body: { name: 'shop_returns_shop', value: { sign: { form: 'github' } } } }) },
  'event_addresses.get': { who: EVERY_ROLE, status: 200, request: async (program) => (await shopIn(program), { path: `${ADDRESSES}/${BY_SHOP}` }) },
  'event_addresses.make_secret': { keys: false, who: ['administrator'], status: 201, request: async (program) => (await shopIn(program), { path: `${ADDRESSES}/${BY_SHOP}/secret`, body: { endsOld: true } }) },
  'event_addresses.end_old_secrets': { keys: false, who: ['administrator'], status: 200, request: async (program) => (await shopIn(program), { path: `${ADDRESSES}/${BY_SHOP}/secret/end-old` }) },
  'event_addresses.send_example': { who: ['operator', 'administrator'], status: 200, request: async (program) => (await arrivalIn(program), { path: `${ADDRESSES}/${BY_SHOP}/example`, body: { event: 'order.returned', body: '{"order":"A-1"}' } }) },
  'event_addresses.arrivals': { who: EVERY_ROLE, status: 200, request: async (program) => (await shopIn(program), { path: `${ADDRESSES}/${BY_SHOP}/arrivals` }) },
  'event_addresses.arrival': { who: EVERY_ROLE, status: 200, request: async (program) => ({ path: `${ADDRESSES}/${BY_SHOP}/arrivals/${await arrivalIn(program)}` }) },
  'event_addresses.take_again': { who: ['operator', 'administrator'], status: 200, request: async (program) => ({ path: `${ADDRESSES}/${BY_SHOP}/arrivals/${await arrivalIn(program)}/again` }) },
  'schedules.list': { who: EVERY_ROLE, status: 200, request: at(SCHEDULES) },
  'schedules.choices': { who: ['administrator'], status: 200, request: at(`${SCHEDULES}/choices`) },
  'schedules.look': { who: ['administrator'], status: 200, request: async () => ({ path: `${SCHEDULES}/look`, body: { name: 'nights_returns_nightly', value: { at: ['0 7 * * *'] } } }) },
  'schedules.get': { who: EVERY_ROLE, status: 200, request: async (program) => (await nightsIn(program), { path: `${SCHEDULES}/${NIGHTLY}` }) },
  'schedules.history': { who: EVERY_ROLE, status: 200, request: async (program) => (await nightsIn(program), { path: `${SCHEDULES}/${NIGHTLY}/starts` }) },
  'schedules.keep_call': { who: ['administrator'], status: 200, request: async (program) => ({ path: `${SCHEDULES}/calls/${newCall()}`, body: { value: await callOf(program), replaces: null, reason: 'The stock is asked once a year' } }) },
  'schedules.remove_call': { who: ['administrator'], status: 200, request: async (program) => { const { name, replaces } = await keptCall(program); return { path: `${SCHEDULES}/calls/${name}/remove`, body: { replaces, reason: 'Nobody needs it' } } } },
  'schedules.try_call': { who: ['administrator'], status: 201, request: async (program) => ({ path: `${SCHEDULES}/calls/${newCall()}/try`, body: { value: await callOf(program) } }) },
  'schedules.pause': { who: ['operator', 'administrator'], status: 200, request: async (program) => (await nightsIn(program), { path: `${SCHEDULES}/${NIGHTLY}/pause` }) },
  'schedules.go_on': { who: ['operator', 'administrator'], status: 200, request: async (program) => (await nightsIn(program), { path: `${SCHEDULES}/${NIGHTLY}/go-on`, body: {} }) },
  'schedules.start': { who: ['operator', 'administrator'], status: 201, request: async (program) => (await nightsIn(program), { path: `${SCHEDULES}/${NIGHTLY}/start` }) },
  'starts.list': { who: 'any_role', status: 200, request: at('/api/v1/areas/finance/starts') },
  'starts.form': {
    who: 'any_role',
    onlyFor: ['operator', 'builder'],
    saysNo: true,
    status: 200,
    request: async (program) => {
      await ordersIn(program)
      return { path: '/api/v1/areas/finance/starts/orders.returns.by-hand/form' }
    },
  },
  'starts.sender_goes_on': { who: ['operator'], keys: false, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/starts/${FROM_SHOP}/held/${await heldIn(program)}/go-on`, body: { reason: 'The camera is repaired' } }) },
  'starts.sender_cancel': { who: ['operator'], keys: false, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/starts/${FROM_SHOP}/held/${await heldIn(program)}/cancel`, body: { reason: 'The camera is broken' } }) },
  'events.tell': { who: ['operator', 'builder'], status: 200, request: async () => ({ path: '/api/v1/areas/finance/events', body: { event: 'payment-received', key: 'inv-1' } }) },
  'runs.in_trouble': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: at('/api/v1/areas/finance/runs/in-trouble') },
  'runs.settle': { who: ['operator'], keys: false, status: 200, request: async (program) => ({ path: '/api/v1/areas/finance/runs/settled', body: { runs: [await failedTestRun(program)], reason: 'Mia has booked it by hand' } }) },
  // nothing of this run waits for the morning. What they do with one that does is in night-rest.integration.ts
  'runs.let_out': { who: ['operator', 'administrator'], keys: false, status: 409, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/let-out`, body: { step: 'book', reason: 'Somebody waits for it' } }) },
  'runs.retry_step': {
    who: ['operator'],
    keys: false,
    status: 204,
    request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await failedTestRun(program)}/retry-step`, body: { step: 'book', reason: 'The bank answers again' } }),
  },
  // this run plans nothing. What they do with one that does is in run-plans.integration.ts
  'runs.tell_plan': { who: ['operator'], keys: false, status: 404, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await failedTestRun(program)}/plan/words`, body: { step: 'book', words: 'The bank answers again' } }) },
  'runs.stop_worker': { who: ['operator'], keys: false, status: 404, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await failedTestRun(program)}/plan/stop-worker`, body: { step: 'book/workers/1' } }) },
  // no agent of this run has a computer. What they do with one that has is in computers.integration.ts and computers-rules.integration.ts
  'runs.computers': { who: 'any_role', onlyFor: EVERY_ROLE, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/computers` }) },
  'runs.computer_picture': { who: 'any_role', onlyFor: EVERY_ROLE, status: 404, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/computers/pictures/${'0'.repeat(64)}` }) },
  'runs.take_computer': { who: 'any_role', keys: false, onlyFor: EVERY_ROLE, status: 404, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/computers/take`, body: { step: 'book' } }) },
  'runs.give_computer_back': { who: 'any_role', keys: false, onlyFor: EVERY_ROLE, status: 404, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/computers/give-back`, body: { step: 'book' } }) },
  'runs.use_computer': { who: 'any_role', keys: false, onlyFor: EVERY_ROLE, status: 404, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/computers/hand`, body: { step: 'book', act: { do: 'key', name: 'Tab' } } }) },
  // and no agent of it has a workbench: workbench.integration.ts and workbench-rules.integration.ts
  'runs.workbenches': { who: 'any_role', onlyFor: EVERY_ROLE, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/workbenches` }) },
  'runs.workbench_acts': { who: 'any_role', onlyFor: EVERY_ROLE, status: 404, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/workbenches/acts?step=book` }) },
  'runs.workbench_folder': { who: 'any_role', onlyFor: EVERY_ROLE, status: 404, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/workbenches/folder?step=book` }) },
  'runs.workbench_file': { who: 'any_role', onlyFor: EVERY_ROLE, status: 404, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/workbenches/folder/file?step=book&path=a.txt` }) },
  'runs.take_workbench': { who: 'any_role', keys: false, onlyFor: EVERY_ROLE, status: 404, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/workbenches/take`, body: { step: 'book' } }) },
  'runs.give_workbench_back': { who: 'any_role', keys: false, onlyFor: EVERY_ROLE, status: 404, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/workbenches/give-back`, body: { step: 'book' } }) },
  'runs.use_workbench': { who: 'any_role', keys: false, onlyFor: EVERY_ROLE, status: 404, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/workbenches/hand`, body: { step: 'book', act: { do: 'run', command: 'ls' } } }) },
  // nothing else came for the case of this run. What they do with one is in came-again.integration.ts
  'runs.brought': { who: 'any_role', onlyFor: EVERY_ROLE, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/brought` }) },
  'runs.came_again': { who: 'any_role', onlyFor: EVERY_ROLE, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/came-again` }) },
  'runs.read_came_again': { who: ['operator'], keys: false, status: 404, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/came-again/read`, body: { upTo: 1 } }) },
  'runs.repeat_look': { who: ['operator'], keys: false, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await orderThatIsDone(program)}/repeat?step=${FIRST_STEP}` }) },
  'runs.repeat': { who: ['operator'], keys: false, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await orderThatIsDone(program)}/repeat`, body: { step: FIRST_STEP, reason: 'The shop answers again' } }) },
  'runs.tries': { who: 'any_role', onlyFor: EVERY_ROLE, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await orderThatIsDone(program)}/tries` }) },
  // nothing waits: whoever may press it hears that
  'runs.try_now': { who: ['operator', 'administrator'], status: 404, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await orderThatIsDone(program)}/tries/now`, body: {} }) },
  'runs.stop_tries': { who: ['operator', 'administrator'], status: 404, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await orderThatIsDone(program)}/tries/stop`, body: { reason: 'We do it by hand' } }) },
  'runs.failed': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: at('/api/v1/areas/finance/runs/failed') },
  'runs.retry_steps': {
    who: ['operator'],
    keys: false,
    status: 200,
    request: async (program) => ({ path: '/api/v1/areas/finance/runs/retry-steps', body: { runs: [await failedTestRun(program)], reason: 'The bank answers again' } }),
  },
  'rule_finds.list': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: at('/api/v1/areas/finance/rule-finds?days=7&severity=high,critical&order=most') },
  'rule_measures.list': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: at('/api/v1/areas/finance/rule-measures') },
  // this area has no rules in words: whoever may measure hears that
  'rule_measures.go': { who: ['builder', 'administrator'], status: 404, request: async () => ({ path: '/api/v1/areas/finance/rule-measures', body: { rule: 'promises-return' } }) },
  'kept_otherwise.list': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: at('/api/v1/areas/finance/kept-otherwise') },
  'kept_otherwise.end': {
    who: ['operator', 'administrator'],
    keys: false,
    status: 204,
    request: async ({ runtime }) => {
      const of = { package: 'helpdesk', action: `a-${crypto.randomUUID()}`, connection: 'crm' }
      const at = runtime.clock.now()
      const [row] = await runtime.store.inArea('finance', async (tx) => {
        await noteOtherwise(tx, of, [{ field: 'subject', how: 'cut', by: 40, isForPerson: false }], { runId: crypto.randomUUID(), attemptId: crypto.randomUUID(), at })
        return knownOtherwise(tx, of, new Date(0))
      })
      return { path: `/api/v1/areas/finance/kept-otherwise/${row!.id}/end` }
    },
  },
  'troubles.list': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: at('/api/v1/areas/finance/troubles?withNoted=true') },
  'troubles.note': {
    who: ['operator'],
    keys: false,
    status: 204,
    request: async ({ runtime }) => {
      const about = { connection: 'claude', model: crypto.randomUUID() }
      const { id, times } = await runtime.store.inArea('finance', (tx) => addTrouble(tx, { code: 'model.model_gone', about, message: 'It is gone.', at: runtime.clock.now() }))
      return { path: `/api/v1/areas/finance/troubles/${id}/note`, body: { times } }
    },
  },
  'recovery.get': { who: 'any_role', status: 200, request: at('/api/v1/areas/finance/recovery') },
  'recovery.open': {
    who: ['operator'],
    keys: false,
    status: 200,
    request: async ({ runtime: { store, clock } }) => {
      const at = clock.now()
      const areas = await store.asAdministrator((tx) => beginRecoveries(tx, { id: crypto.randomUUID(), why: 'by_hand', at, backTo: null }))
      // otherwise the program tells the operators by itself, in the middle of whatever a test looks at
      for (const area of areas) await store.inArea(area, (tx) => markRecoveryTold(tx, { at, lists: null }))
      return { path: '/api/v1/areas/finance/recovery/open', body: { reason: 'Compared the list of refunds' } }
    },
  },
  // of a Runtime that Nexgile runs for its customer alone: hosted/__tests__/help.integration.ts
  'help_doors.looks': { who: ['administrator', 'auditor'], keys: false, status: 404, request: async () => ({ path: `/api/v1/areas/finance/help-doors/${Bun.randomUUIDv7()}/looks` }) },
  'help_doors.list': { who: ['administrator', 'auditor'], keys: false, status: 404, request: at('/api/v1/areas/finance/help-doors') },
  'help_doors.open': { who: ['administrator'], keys: false, status: 404, request: async () => ({ path: `/api/v1/areas/finance/help-doors/${Bun.randomUUIDv7()}/open` }) },
  'help_doors.close': { who: ['administrator'], keys: false, status: 404, request: async () => ({ path: `/api/v1/areas/finance/help-doors/${Bun.randomUUIDv7()}/close` }) },
  'stops.list': { who: 'any_role', status: 200, request: at('/api/v1/areas/finance/stops') },
  'stops.would_end': { who: ['operator'], status: 200, request: at('/api/v1/areas/finance/stops/would-end?covers=area') },
  'stops.ended': {
    who: ['operator', 'auditor'],
    status: 200,
    request: async ({ runtime }) => {
      const set = await runtime.switches.set('finance', { covers: 'agent', id: crypto.randomUUID(), form: 'pause', reason: 'Odd amounts' }, { kind: 'person', id: 'mia' })
      if (set.kind === 'refused') throw new Error(set.message)
      return { path: `/api/v1/areas/finance/stops/${set.stop.stopId}/ended` }
    },
  },
  'stops.set': { who: ['operator'], status: 201, request: async () => ({ path: '/api/v1/areas/finance/stops', body: { covers: 'tool', id: 'no-such-tool', form: 'pause', reason: 'Odd amounts' } }) },
  'stops.lift': {
    who: ['operator'],
    status: 204,
    request: async ({ runtime }) => ({ path: `/api/v1/areas/finance/stops/${await stopIn(runtime)}`, body: { reason: 'It is repaired' } }),
  },
  'stops.cases': {
    who: EVERY_ROLE,
    status: 200,
    request: async ({ runtime }) => ({ path: `/api/v1/areas/finance/stops/${await stopIn(runtime, 'held-for-days')}/cases` }),
  },
  'stops.cases_go': {
    who: ['operator'],
    keys: false,
    status: 200,
    request: async ({ runtime }) => ({ path: `/api/v1/areas/finance/stops/${await stopIn(runtime)}/cases/go`, body: { list: 'waiting', all: true, release: 'today', passes: true, reason: 'They cannot wait' } }),
  },
  'stops.cases_by_hand': {
    who: ['operator'],
    keys: false,
    status: 200,
    request: async ({ runtime }) => ({ path: `/api/v1/areas/finance/stops/${await stopIn(runtime)}/cases/by-hand`, body: { runs: [Bun.randomUUIDv7()], reason: 'Mia has called them' } }),
  },
  'stops.until': {
    who: ['operator'],
    status: 200,
    request: async ({ runtime }) => ({ path: `/api/v1/areas/finance/stops/${await stopIn(runtime)}/until`, body: { until: new Date(Date.now() + 3_600_000).toISOString(), reason: 'They need an hour' } }),
  },
  'planned_pauses.list': { who: 'any_role', status: 200, request: at('/api/v1/areas/finance/planned-pauses') },
  'planned_pauses.add': {
    who: ['operator'],
    status: 201,
    request: async () => ({ path: '/api/v1/areas/finance/planned-pauses', body: { covers: 'connection', id: crypto.randomUUID(), reason: 'The update of each Sunday', eachWeek: { days: [7], from: '02:00', to: '06:00' } } }),
  },
  'planned_pauses.delete': {
    who: ['operator'],
    status: 204,
    request: async ({ runtime }) => {
      const made = await runtime.pausePlans.add('finance', { covers: 'tool', id: crypto.randomUUID(), reason: 'The update', times: { eachWeek: { days: [7], from: '02:00', to: '06:00', weeks: null } } }, { kind: 'person', id: 'mia' })
      if (made.kind === 'refused') throw new Error(made.message)
      return { path: `/api/v1/areas/finance/planned-pauses/${made.plan.planId}`, body: { reason: 'It is over' } }
    },
  },
  // a role that only a package names shows the runs in the name of its person: open-starts.integration.ts
  'runs.list': { who: 'any_role', status: 200, request: at('/api/v1/areas/finance/runs?search=INV&state=running,done') },
  'runs.numbers': { who: 'any_role', status: 200, request: at('/api/v1/areas/finance/runs/numbers?last=7d&tool=book-refund') },
  'run_files.list': { who: 'any_role', status: 200, request: at('/api/v1/areas/finance/run-files') },
  'run_files.make': { who: 'any_role', status: 201, request: async () => ({ path: '/api/v1/areas/finance/run-files', body: { filter: { last: '7d' }, columns: ['name', 'tokens'] } }) },
  'run_files.get': { who: 'any_role', status: 200, request: savedRuns() },
  'run_files.content': { who: 'any_role', status: 200, request: savedRuns('/content') },
  'run_files.drawn': { who: 'any_role', status: 200, request: savedRuns('/drawn', { count: 1, word: 'AUDIT-2026' }) },
  'run_files.records': { who: 'any_role', status: 200, request: savedRuns('/records', { count: 1, word: 'AUDIT-2026' }) },
  'run_files.delete': { who: 'any_role', status: 204, request: savedRuns() },
  'runs.rows': { who: 'any_role', status: 200, request: at('/api/v1/areas/finance/runs/rows?rows=conversation&sort=tokens&last=30d') },
  'runs.uses': { who: 'any_role', status: 200, request: at('/api/v1/areas/finance/runs/uses?last=30d') },
  'runs.choices': { who: 'any_role', status: 200, request: at('/api/v1/areas/finance/runs/choices?last=90d') },
  'start_lists.read': { who: 'any_role', keys: false, status: 200, request: async () => ({ path: `${START_LISTS}/read?name=returns.csv`, body: new Blob(['Order;Amount\r\n4711;12,50\r\n'], { type: 'text/csv' }) }) },
  'start_lists.check': { who: 'any_role', onlyFor: ['operator', 'builder'], saysNo: true, keys: false, status: 200, request: async (program) => (await ordersIn(program), { path: `${START_LISTS}/check`, body: linesOfOrders() }) },
  'start_lists.begin': { who: 'any_role', onlyFor: ['operator', 'builder'], saysNo: true, keys: false, status: 201, request: async (program) => (await ordersIn(program), { path: START_LISTS, body: { id: crypto.randomUUID(), name: 'Returns of December', first: 1, ...linesOfOrders() } }) },
  'start_lists.list': { who: 'any_role', keys: false, status: 200, request: at(START_LISTS) },
  'start_lists.of_run': { who: 'any_role', keys: false, onlyFor: EVERY_ROLE, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/start-lists` }) },
  'start_lists.get': { who: 'any_role', keys: false, status: 200, request: startList() },
  'start_lists.lines': { who: 'any_role', keys: false, status: 200, request: startList('/lines') },
  'start_lists.hold': { who: 'any_role', keys: false, status: 200, request: startList('/hold') },
  'start_lists.go_on': { who: 'any_role', keys: false, status: 200, request: startList('/go-on') },
  'start_lists.stop': { who: 'any_role', keys: false, status: 200, request: startList('/stop') },
  'start_lists.file': { who: 'any_role', keys: false, status: 200, request: startList('/file') },
  'rechecks.look': { who: KEEP_RECHECKS, keys: false, status: 200, request: async (program) => ({ path: `${RECHECKS}/look`, body: { runs: [await recordedRun(program)] } }) },
  'rechecks.begin': { who: KEEP_RECHECKS, keys: false, status: 201, request: async (program) => ({ path: RECHECKS, body: { ...WRONG_WEEK, runs: [await recordedRun(program)] } }) },
  'rechecks.list': { who: EVERY_ROLE, status: 200, request: at(RECHECKS) },
  'rechecks.of_run': { who: EVERY_ROLE, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${(await recheckIn(program)).run}/rechecks` }) },
  'rechecks.get': { who: EVERY_ROLE, status: 200, request: ofRecheck() },
  'rechecks.runs': { who: EVERY_ROLE, status: 200, request: ofRecheck('/runs') },
  'rechecks.next': { who: ['operator', 'approver', 'administrator'], keys: false, status: 200, request: ofRecheck('/next', () => ({})) },
  'rechecks.decide': { who: ['operator', 'approver', 'administrator'], keys: false, status: 200, request: ofRecheck('/decide', (run) => ({ runs: [run], outcome: 'repaired', note: 'Called them' })) },
  'rechecks.look_more': { who: EVERY_ROLE, status: 200, request: ofRecheck('/more') },
  'rechecks.take_more': { who: KEEP_RECHECKS, keys: false, status: 200, request: async (program) => {
    const { path } = await recheckIn(program, 'all')
    await recordedRun(program)
    return { path: `${path}/more` }
  } },
  'rechecks.change': { who: KEEP_RECHECKS, keys: false, status: 200, request: ofRecheck('', () => ({ revision: 1, name: 'Letters of January', why: 'They named a wrong day' })) },
  'rechecks.end': { who: KEEP_RECHECKS, keys: false, status: 200, request: ofRecheck('/end', () => ({ why: 'Begun by mistake' })) },
  'rechecks.again': { who: KEEP_RECHECKS, keys: false, status: 200, request: async (program) => {
    const { id, path, by } = await recheckIn(program)
    await program.runtime.rechecks.end('finance', id, { by, why: 'Begun by mistake' })
    return { path: `${path}/again` }
  } },
  'rechecks.file': { who: EVERY_ROLE, status: 200, request: ofRecheck('/file') },
  'runs.tag': { who: EVERY_ROLE, keys: false, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/tags`, body: { add: ['look again'] } }) },
  'run_views.list': { who: 'any_role', keys: false, status: 200, request: at('/api/v1/areas/finance/run-views') },
  'run_views.add': { who: 'any_role', keys: false, status: 201, request: async () => ({ path: '/api/v1/areas/finance/run-views', body: { name: crypto.randomUUID(), filter: { last: '7d' } } }) },
  // somebody else shares it: only an administrator may change it then
  'run_views.change': { who: 'any_role', keys: false, onlyFor: ['administrator'], saysNo: 'to_all', status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/run-views/${await sharedView(program)}`, body: { version: 1, name: crypto.randomUUID(), isShared: true, filter: {} } }) },
  'run_views.delete': { who: 'any_role', keys: false, onlyFor: ['administrator'], saysNo: 'to_all', status: 204, request: async (program) => ({ path: `/api/v1/areas/finance/run-views/${await sharedView(program)}?version=1` }) },
  'runs.get': { who: 'any_role', onlyFor: EVERY_ROLE, programKey: ['start'], programStatus: 404, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}` }) },
  'runs.agents': { who: 'any_role', onlyFor: EVERY_ROLE, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/agents` }) },
  'runs.class': { who: 'any_role', onlyFor: EVERY_ROLE, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/class` }) },
  // this area has no rules for classes: whoever may give one hears that. With rules: run-class.integration.ts
  'runs.raise_class': { who: ['operator'], keys: false, status: 409, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/class`, body: { class: 'protected' } }) },
  'runs.ask_lower_class': { who: ['operator'], keys: false, status: 409, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/class-changes`, body: { from: 'protected', to: null, reason: 'It is published' } }) },
  'class_changes.list': { who: ['operator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/class-changes') },
  'class_changes.decide': { who: ['operator'], keys: false, status: 404, request: async () => ({ path: `/api/v1/areas/finance/class-changes/${crypto.randomUUID()}/decision`, body: { decision: 'approved' } }) },
  'runs.times': { who: 'any_role', onlyFor: EVERY_ROLE, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/times` }) },
  'runs.events': { who: 'any_role', onlyFor: EVERY_ROLE, programKey: ['start'], programStatus: 404, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/events?after=1` }) },
  'runs.picture': { who: 'any_role', onlyFor: EVERY_ROLE, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/picture` }) },
  'runs.left': { who: 'any_role', onlyFor: EVERY_ROLE, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/left` }) },
  'runs.step_input': { who: 'any_role', onlyFor: EVERY_ROLE, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/step-input?step=invoice` }) },
  'runs.check': { who: 'any_role', onlyFor: EVERY_ROLE, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/check` }) },
  'telemetry.content': { who: ['operator', 'auditor', 'administrator'], status: 200, request: at('/api/v1/areas/finance/telemetry/content') },
  // no collector is set up there
  'telemetry.show_content': { who: ['administrator'], keys: false, status: 409, request: async () => ({ path: '/api/v1/areas/finance/telemetry/content', body: { until: '2026-12-31T10:00:00Z', reason: 'A step is slow' } }) },
  'telemetry.hide_content': { who: ['administrator'], keys: false, status: 204, request: at('/api/v1/areas/finance/telemetry/content') },
  'runs.export': { who: 'any_role', onlyFor: EVERY_ROLE, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/export` }) },
  // the route itself lets in who sees the values of the cases, and who has the role for the review: here every role that calls has it
  'runs.decision': { who: 'any_role', status: 200, request: async (program, roles) => ({ path: `/api/v1/areas/finance/runs/${await decidedRun(program, roles[0])}/decision` }) },
  'runs.decision_page': { who: 'any_role', status: 200, request: async (program, roles) => ({ path: `/api/v1/areas/finance/runs/${await decidedRun(program, roles[0])}/decision/page?language=de` }) },
  'box.get': { who: ['administrator', 'operator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/box') },
  'box.set': { who: ['administrator'], keys: false, status: 200, request: async () => ({ path: '/api/v1/areas/finance/box', body: { isOn: true, reason: 'For the sums of the month.' } }) },
  'secrets.list': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: async (program) => (await namedSecret(program), { path: `${SECRETS}?limit=5` }) },
  'secrets.choices': { who: ['administrator'], status: 200, request: at('/api/v1/areas/finance/secret-choices') },
  'secrets.make': { who: ['administrator'], status: 201, request: async () => ({ path: SECRETS, body: { title: `Made ${crypto.randomUUID().slice(0, 8)}`, value: 'made-up', reason: WHY } }) },
  'secrets.move': { who: ['administrator'], keys: false, status: 201, request: async (program) => ({ path: `${SECRETS}/move`, body: { from: await connectionWithKey(program), title: `Moved ${crypto.randomUUID().slice(0, 8)}`, reason: WHY } }) },
  'secrets.get': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: ofSecret() },
  'secrets.history': { who: ['auditor', 'administrator'], status: 200, request: ofSecret('/history') },
  'secrets.change': { who: ['administrator'], status: 200, request: async (program) => { const { name } = await namedSecret(program); return { path: `${SECRETS}/${name}`, body: { title: 'Another title', replaces: program.runtime.settingsDesk.one('finance', `secrets.${name}`).change?.row.number ?? null, reason: WHY } } } },
  'secrets.delete': { who: ['administrator'], status: 200, request: ofSecret('', { reason: WHY }) },
  'secrets.put_value': { who: ['administrator'], status: 200, request: ofSecret('/value', { value: 'made-up too' }) },
  'secrets.test': { who: ['administrator'], status: 200, request: ofSecret('/test') },
  'secrets.take': { who: ['administrator'], status: 200, request: ofSecret('/take', { id: '' }, { next: true }) },
  'secrets.drop': { who: ['administrator'], status: 200, request: ofSecret('/drop', undefined, { next: true }) },
  'secrets.end_old': { who: ['administrator'], status: 200, request: async (program) => {
    const { name, next } = await namedSecret(program, { next: true })
    await program.runtime.secretDesk.take('finance', name, { id: next, anyway: null }, MIA)
    return { path: `${SECRETS}/${name}/end-old` }
  } },
  'secrets.use': { who: ['administrator'], keys: false, status: 200, request: async (program) => ({ path: `${SECRETS}/${(await namedSecret(program)).name}/use`, body: { place: await connectionWithKey(program), reason: WHY } }) },
  'secrets.key': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: async (program) => ({ path: `${SECRETS}/${(await namedKey(program)).name}/key` }) },
  'secrets.make_key': { who: ['administrator'], status: 200, request: async (program) => ({ path: `${SECRETS}/${(await namedKey(program)).name}/key`, body: { kind: 'secret' } }) },
  'secrets.add_old_key': { who: ['administrator'], status: 201, request: async (program) => ({ path: `${SECRETS}/${(await namedKey(program)).name}/old-keys`, body: { value: crypto.getRandomValues(Buffer.alloc(32)).toString('base64') } }) },
  'secrets.delete_old_key': { who: ['administrator'], status: 200, request: async (program) => { const { name, old } = await namedKey(program); return { path: `${SECRETS}/${name}/old-keys/${old}` } } },
  'settings.list': { who: ['administrator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/settings') },
  'settings.changes': { who: ['administrator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/settings/changes') },
  'settings.get_change': { who: ['administrator', 'auditor'], status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/settings/changes/${(await changedSetting(program)).replaces}` }) },
  'settings.set': { who: ['administrator'], keys: false, status: 200, request: async (program) => { const { name, replaces } = await changedSetting(program); return { path: `/api/v1/areas/finance/settings/${name}`, body: { value: 365, replaces, reason: 'Long holidays' } } } },
  'settings.back': { who: ['administrator'], keys: false, status: 200, request: async (program) => { const { name, replaces } = await changedSetting(program); return { path: `/api/v1/areas/finance/settings/${name}/back`, body: { to: 0, replaces, reason: 'The file was right' } } } },
  'settings.proposals': { who: ['administrator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/settings/proposals') },
  'settings.approve': { who: ['administrator'], keys: false, status: 200, request: async (program) => { const { id, digest } = await waitingSetting(program); return { path: `/api/v1/areas/finance/settings/proposals/${id}/approve`, body: { digest } } } },
  'settings.refuse': { who: ['administrator'], keys: false, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/settings/proposals/${(await waitingSetting(program)).id}/refuse`, body: { reason: 'Not now' } }) },
  'new_parts.list': { who: ['administrator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/new-parts') },
  'new_parts.changes': { who: ['administrator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/new-parts/changes') },
  'new_parts.stops': { who: ['administrator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/new-parts/chat/stops') },
  'new_parts.turn': { who: ['administrator'], keys: false, status: 200, request: async (program) => ({ path: '/api/v1/areas/finance/new-parts', body: await partToTurn(program) }) },
  'new_parts.approve': { who: ['administrator'], keys: false, status: 200, request: async (program) => { const { id, digest } = await partThatWaits(program); return { path: `/api/v1/areas/finance/new-parts/waiting/${id}/approve`, body: { digest } } } },
  'new_parts.refuse': { who: ['administrator'], keys: false, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/new-parts/waiting/${(await partThatWaits(program)).id}/refuse`, body: { reason: 'Not now' } }) },
  'models.list': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: at('/api/v1/areas/finance/models') },
  'models.places_to_try': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: at('/api/v1/areas/finance/models/try') },
  'models.catalogue': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: at('/api/v1/areas/finance/models/catalogue') },
  'models.times': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: at('/api/v1/areas/finance/models/times?days=30') },
  // the area has no connection to a model
  'models.test_search': { who: ['operator', 'administrator'], status: 404, request: async () => ({ path: '/api/v1/areas/finance/models/roles/embedding/test' }) },
  'models.test': { who: ['operator', 'administrator'], status: 400, request: async () => ({ path: '/api/v1/areas/finance/models/test', body: { connection: 'nobody', model: 'large' } }) },
  // no release of this package is active
  'models.run_tests': { who: ['operator', 'administrator'], status: 404, request: async () => ({ path: '/api/v1/areas/finance/models/release-tests', body: { package: 'nobody', place: 'nowhere' } }) },
  'models.connection': { who: ['administrator'], status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/models/connections/${(await shownModel(program)).name}` }) },
  'models.save_connection': { who: ['administrator'], keys: false, status: 200, request: async () => ({ path: `/api/v1/areas/finance/models/connections/made-${crypto.randomUUID().slice(0, 8)}`, body: { value: BEDROCK, keys: { key: 'made-up' }, replaces: null, reason: WHY } }) },
  'models.give_key': { who: ['administrator'], keys: false, status: 204, request: async (program) => { const { name, seen } = await savedModels(program); return { path: `/api/v1/areas/finance/models/connections/${name}/key`, body: { keys: { key: 'made-up' }, seen } } } },
  // nobody answers at this address, and the answer says so
  'models.look_at_maker': { who: ['administrator'], keys: false, status: 200, request: async () => ({ path: '/api/v1/areas/finance/models/look', body: { name: 'made-up', value: NOBODYS_MODELS, keys: { key: 'made-up' } } }) },
  'models.look_again': { who: ['administrator'], keys: false, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/models/connections/${(await shownModel(program)).name}/look` }) },
  // an address that answers at once and has no model: one that does not answer is asked three times, with seconds between
  'models.try_model': { who: ['administrator'], keys: false, status: 200, request: async (program) => ({ path: '/api/v1/areas/finance/models/try-unsaved', body: { name: 'made-up', value: { ...NOBODYS_MODELS, address: `${program.url}/v1` }, keys: { key: 'made-up' }, chosen: { model: 'large' } } }) },
  'memory.list': { who: ['operator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/memory') },
  'memory.get': { who: ['operator', 'auditor'], status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/memory/${await rememberedIn(program)}` }) },
  'memory.correct': { who: ['operator'], keys: false, status: 204, request: async (program) => ({ path: `/api/v1/areas/finance/memory/${await rememberedIn(program)}/entries/1`, body: { version: 1, text: 'By mail.', reason: 'She called.' } }) },
  'memory.delete_entry': { who: ['operator'], keys: false, status: 204, request: async (program) => ({ path: `/api/v1/areas/finance/memory/${await rememberedIn(program)}/entries/1/delete`, body: { version: 1, reason: 'It is wrong.' } }) },
  'memory.delete': { who: ['operator'], keys: false, status: 204, request: async (program) => ({ path: `/api/v1/areas/finance/memory/${await rememberedIn(program)}/delete`, body: { reason: 'She asked for it.' } }) },
  'memory.delete_subject': { who: ['operator'], keys: false, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/memory/${await rememberedIn(program)}/delete-subject`, body: { reason: 'She asked for it.' } }) },
  'memory.move': { who: ['operator'], keys: false, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/memory/${await rememberedIn(program)}/move`, body: { to: `C-${crypto.randomUUID()}`, reason: 'Two records of one customer.' } }) },
  'memory.hold': { who: ['operator'], keys: false, status: 204, request: async (program) => ({ path: `/api/v1/areas/finance/memory/${await rememberedIn(program)}/hold`, body: { reason: 'A case at court.' } }) },
  'memory.end_hold': { who: ['operator'], keys: false, status: 204, request: async (program) => ({ path: `/api/v1/areas/finance/memory/${await heldMemory(program)}/hold/end`, body: { reason: 'The case is over.' } }) },
  'memory.kinds': { who: ['operator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/memory-kinds') },
  'memory.set_entry': { who: ['operator'], keys: false, status: 204, request: async (program) => ({ path: `/api/v1/areas/finance/memory/${await rememberedIn(program)}/entries/1/kind`, body: { version: 1, seen: { kind: null, importance: null, fades: null }, kind: 'preference', importance: 'high' } }) },
  'memory.activity': { who: ['operator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/memory-activity?period=day') },
  'memory.calls': { who: ['operator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/memory-calls') },
  'memory.agents': { who: ['operator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/memory-try') },
  // no agent of this package has a memory
  'memory.try': { who: ['operator', 'auditor'], status: 404, request: async () => ({ path: '/api/v1/areas/finance/memory-try', body: { package: 'refund', agent: 'letter-reader', about: 'C-1', words: 'letters' } }) },
  'memory.health': { who: ['operator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/memory-health') },
  'memory.findings': { who: ['operator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/memory-findings?what=same') },
  'memory.repair': { who: ['operator'], keys: false, status: 204, request: async (program) => ({ path: `/api/v1/areas/finance/memory-findings/${await foundIn(program)}`, body: { does: 'delete' } }) },
  'memory.delete_found': { who: ['operator'], keys: false, status: 200, request: async () => ({ path: '/api/v1/areas/finance/memory-findings/delete', body: { what: 'old', reason: 'Nobody needs it.' } }) },
  'memory.look': { who: ['operator'], keys: false, status: 204, request: at('/api/v1/areas/finance/memory-health/look') },
  'memory.old_kinds': { who: ['operator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/memory-old-kinds') },
  'memory.give_old_kinds': { who: ['operator'], keys: false, status: 200, request: async (program) => {
    await rememberedIn(program)
    // whoever asked before has begun it
    await program.runtime.memoryKinds.stop('finance', { kind: 'person', id: 'nobody' })
    return { path: '/api/v1/areas/finance/memory-old-kinds', body: { does: 'begin', mostUsd: 0 } }
  } },
  'memory.find': { who: ['operator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/memory-found?search=mail') },
  'memory_entries.put': { who: 'memory', does: 'write', status: 200, request: async () => ({ path: '/api/v1/areas/finance/memory-entries', body: { entries: [{ owner: { customer: 'cus-1001' }, kind: 'agreement', text: '30 days to pay', key: crypto.randomUUID(), source: 'CRM' }] } }) },
  'memory_entries.list': { who: 'memory', does: 'read', status: 200, request: at('/api/v1/areas/finance/memory-entries?ownerKind=customer&owner=cus-1001') },
  'memory_entries.find': { who: 'memory', does: 'read', status: 200, request: at('/api/v1/areas/finance/memory-entries-found?search=pay') },
  'memory_entries.get': { who: 'memory', does: 'read', status: 200, request: async (program) => ({ path: await sentIn(program) }) },
  'memory_entries.change': { who: 'memory', does: 'write', status: 200, request: async (program) => ({ path: await sentIn(program), body: { version: 1, text: '14 days to pay' } }) },
  'memory_entries.delete': { who: 'memory', does: 'write', status: 204, request: async (program) => ({ path: await sentIn(program) }) },
  'memory.proposals': { who: ['operator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/memory-proposals') },
  'memory.answer_proposal': { who: ['operator'], keys: false, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/memory-proposals/${await proposedIn(program)}`, body: { does: 'keep' } }) },
  'memory.growth': { who: ['operator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/memory-growth') },
  'memory.unused': { who: ['operator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/memory-unused') },
  'memory.delete_unused': { who: ['operator'], keys: false, status: 200, request: async () => ({ path: '/api/v1/areas/finance/memory-unused/delete', body: { before: '2020-01-01T00:00:00Z', reason: 'Nobody needs it.' } }) },
  'libraries.get': { who: 'any_role', status: 200, request: at('/api/v1/areas/finance/libraries') },
  'grpc.look': { who: ['administrator', 'operator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/grpc') },
  'run_look.get': { who: 'any_role', keys: false, status: 200, request: at('/api/v1/areas/finance/run-look') },
  'run_look.choose': { who: 'any_role', keys: false, status: 200, request: async () => ({ path: '/api/v1/areas/finance/run-look', body: { cards: ['runs', 'saved'] } }) },
  'my_tours.list': { who: 'any_role', keys: false, status: 200, request: at('/api/v1/areas/finance/my-tours') },
  'my_tours.keep': { who: 'any_role', keys: false, status: 204, request: async () => ({ path: '/api/v1/areas/finance/my-tours/chat', body: { step: 'files', address: 'work/finance/chat' } }) },
  'memory.service': { who: ['operator', 'auditor', 'administrator'], status: 200, request: at('/api/v1/areas/finance/memory-service') },
  'memory.connect_service': { who: ['administrator'], keys: false, status: 409, request: async () => ({ path: '/api/v1/areas/finance/memory-service/mem0', body: { address: 'https://127.0.0.1:1', key: { value: 'made-up' }, textsLeaveTheNetwork: true, replaces: 999_999, reason: WHY } }) },
  'memory.service_tools': { who: ['administrator'], keys: false, status: 400, request: async () => ({ path: '/api/v1/areas/finance/memory-service/mcp/tools', body: { address: 'https://127.0.0.1:1/mcp', key: { value: 'made-up' } } }) },
  'memory.try_service': { who: ['administrator'], keys: false, status: 404, request: async () => ({ path: '/api/v1/areas/finance/memory-service/vertex/try', body: {} }) },
  'memory.service_talks': { who: ['administrator'], keys: false, status: 404, request: async () => ({ path: '/api/v1/areas/finance/memory-service/vertex/talks', body: { isOn: true, replaces: null, reason: WHY } }) },
  'memory.give_service_key': { who: ['administrator'], keys: false, status: 400, request: async () => ({ path: '/api/v1/areas/finance/memory-service-key', body: { value: ' ' } }) },
  'memory.service_differences': { who: ['operator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/memory-service-differences') },
  'memory.settle_differences': { who: ['administrator'], keys: false, status: 200, request: async () => ({ path: '/api/v1/areas/finance/memory-service-differences/settle', body: { entries: [{ memory: 'memory-1', number: 1 }], how: 'write', reason: WHY } }) },
  'memory.give_up_service': { who: ['administrator'], keys: false, status: 409, request: async () => ({ path: '/api/v1/areas/finance/memory-service-give-up', body: { reason: WHY } }) },
  'memory.entries': { who: ['operator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/memory-list?from=programs') },
  'my_memory.areas': { who: 'signed_in', keys: false, status: 200, request: at('/api/v1/my-memory') },
  'my_memory.list': { who: 'own', status: 200, request: ownMemory('') },
  'my_memory.export': { who: 'own', status: 200, request: ownMemory('/export') },
  'my_memory.correct': { who: 'own', status: 204, request: ownMemory('entry', { version: 1, text: 'By mail.' }) },
  'my_memory.delete_entry': { who: 'own', status: 204, request: ownMemory('entry/delete', { version: 1 }) },
  'my_memory.refuse_proposal': { who: 'own', status: 204, request: ownProposal },
  'my_memory.delete': { who: 'own', status: 200, request: ownMemory('/delete') },
  'my_memory.object': { who: 'own', status: 204, request: ownMemory('/objection') },
  'my_memory.end_objection': { who: 'own', status: 204, request: ownObjection },
  'knowledge_bases.list': { who: 'any_role', status: 200, request: async (program) => (await sameBase(program), { path: BASES }) },
  'knowledge_bases.make': { who: ['administrator', 'builder'], status: 201, request: async () => ({ path: BASES, body: { id: `made-n${crypto.randomUUID().slice(0, 8)}`, title: 'Travel rules', owner: 'administrator' } }) },
  'knowledge_bases.get': { who: 'any_role', status: 200, onlyFor: EVERY_ROLE, request: async (program) => ({ path: (await sameBase(program)).path }) },
  'knowledge_bases.choices': { who: 'any_role', status: 200, onlyFor: ['administrator', 'builder'], saysNo: 'to_all', request: at(`/api/v1/areas/finance/knowledge-base-choices`) },
  'knowledge_bases.set': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: (await sameBase(program)).path, body: { title: 'Rules for refunds', searchers: ['approver'] } }) },
  'knowledge_bases.delete': { who: 'any_role', status: 204, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: (await newBase(program, { isEmpty: true })).path }) },
  'knowledge_bases.documents': { who: 'any_role', status: 200, onlyFor: BASE_READERS, saysNo: true, request: async (program) => ({ path: `${(await sameBase(program)).path}/documents?search=limits&version=1` }) },
  'knowledge_bases.put_document': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await sameBase(program)).path}/documents?name=letter&file=letter.txt&wait=0`, body: BYTES }) },
  'knowledge_bases.document': { who: 'any_role', status: 200, onlyFor: BASE_READERS, saysNo: true, request: async (program) => ({ path: `${(await sameBase(program)).path}/document?name=limits&version=1` }) },
  'knowledge_bases.document_file': { who: 'any_role', status: 200, onlyFor: BASE_READERS, saysNo: true, request: async (program) => ({ path: `${(await sameBase(program)).path}/document/file?name=limits&version=1` }) },
  'knowledge_bases.document_reads': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await sameBase(program)).path}/document/reads?name=limits` }) },
  'knowledge_bases.scans': { who: 'any_role', status: 200, onlyFor: BASE_READERS, saysNo: true, request: async (program) => ({ path: `${(await sameBase(program)).path}/scans` }) },
  'knowledge_bases.whole': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await sameBase(program)).path}/whole` }) },
  'knowledge_bases.whole_file': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await sameBase(program)).path}/whole/file?version=1` }) },
  'knowledge_bases.document_place': { who: 'any_role', status: 200, onlyFor: BASE_READERS, saysNo: true, request: async (program) => ({ path: `${(await printedBase(program)).path}/document/place?name=letter&part=1` }) },
  'knowledge_bases.set_readers': { who: 'any_role', status: 204, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await sameBase(program)).path}/document/readers?name=limits`, body: { readers: ['role:administrator', 'role:approver'] } }) },
  'knowledge_bases.erase': { who: 'any_role', status: 204, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await newBase(program)).path}/document?name=limits` }) },
  'knowledge_bases.begin_file': { who: 'any_role', status: 201, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await sameBase(program)).path}/files?name=letter.txt`, body: BYTES }) },
  'knowledge_bases.go_on_with_file': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program, _, caller) => ({ path: `${(await sameBase(program)).path}/files/${(await handedIn(program, caller, null)).id}?from=0`, body: BYTES }) },
  'knowledge_bases.drop_file': { who: 'any_role', status: 204, onlyFor: ['administrator'], saysNo: true, request: async (program, _, caller) => ({ path: `${(await sameBase(program)).path}/files/${(await handedIn(program, caller, null)).id}` }) },
  'knowledge_bases.change': { who: 'any_role', status: 201, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await sameBase(program)).path}/changes?wait=0`, body: { put: [{ name: 'time', title: 'Time', text: 'After 14 days.', address: 'https://intranet.example.com/time', changedOn: '2027-01-01T08:00:00Z', readers: 'all' }], remove: ['old'] } }) },
  'knowledge_bases.changes': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await sameBase(program)).path}/changes` }) },
  'knowledge_bases.get_change': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await sameBase(program)).path}/changes/1` }) },
  'knowledge_bases.unreadable': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await sameBase(program)).path}/unreadable` }) },
  'knowledge_bases.forget_unreadable': { who: 'any_role', status: 204, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await sameBase(program)).path}/unreadable?name=limits` }) },
  'knowledge_bases.versions': { who: 'any_role', status: 200, onlyFor: EVERY_ROLE, request: async (program) => ({ path: `${(await sameBase(program)).path}/versions` }) },
  'knowledge_bases.compare': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${await changedBase(program)}/compare?from=1&to=2` }) },
  'knowledge_bases.settings': { who: 'any_role', status: 200, onlyFor: EVERY_ROLE, request: async (program) => ({ path: `${(await sameBase(program)).path}/settings` }) },
  'knowledge_bases.days': { who: 'any_role', status: 200, onlyFor: BASE_READERS, saysNo: true, request: async (program) => ({ path: `${(await sameBase(program)).path}/days` }) },
  'knowledge_bases.set_settings': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await newBase(program)).path}/settings`, body: { limit: 8, sort: true } }) },
  'knowledge_bases.read_again': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await newBase(program)).path}/settings/rebuild` }) },
  'knowledge_bases.stop_rebuild': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await newBase(program)).path}/settings/rebuild` }) },
  'knowledge_bases.approve': { who: 'any_role', keys: false, status: 204, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await newBase(program, { needsApproval: true })).path}/approve`, body: { version: 1, until: '2099-12-31', note: 'Read.' } }) },
  'knowledge_bases.refuse': { who: 'any_role', keys: false, status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await newBase(program, { needsApproval: true })).path}/refuse`, body: { note: 'The amount is wrong.' } }) },
  'knowledge_bases.withdraw': { who: 'any_role', status: 204, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${await approvedBase(program)}/withdraw`, body: { note: 'It is old.' } }) },
  'knowledge_bases.back': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${await changedBase(program)}/back`, body: { version: 1 } }) },
  'knowledge_bases.search': { who: 'any_role', status: 200, onlyFor: BASE_READERS, saysNo: true, request: async (program) => ({ path: `${(await sameBase(program)).path}/search`, body: { question: 'refund for a night', by: 'both', limit: 3, version: 1 } }) },
  // several bases as one: whoever may do it in none of them hears nothing of them
  'knowledge_groups.list': { who: 'any_role', status: 200, request: async () => ({ path: `${GROUPS_OF_BASES}` }) },
  'knowledge_groups.search': { who: 'any_role', status: 200, onlyFor: BASE_READERS, saysNo: true, request: async (program) => ({ path: `${GROUPS_OF_BASES}/search`, body: { in: { bases: [(await sameBase(program)).id] }, question: 'refund for a night', by: 'both', limit: 3 } }) },
  'knowledge_groups.choosing': { who: 'any_role', status: 200, request: async () => ({ path: `${GROUPS_OF_BASES}/choosing` }) },
  'knowledge_groups.set_choosing': { who: ['administrator'], status: 200, request: async () => ({ path: `${GROUPS_OF_BASES}/choosing`, body: { by: 'meaning', mostUsd: 1 } }) },
  'knowledge_groups.days': { who: 'any_role', status: 200, onlyFor: BASE_READERS, saysNo: true, request: async (program) => ({ path: `${GROUPS_OF_BASES}/days?bases=${(await sameBase(program)).id}` }) },
  'knowledge_groups.measured': { who: 'any_role', status: 200, request: async (program) => ({ path: `${GROUPS_OF_BASES}/measured?bases=${(await knownBase(program)).id}` }) },
  'knowledge_groups.measure': { who: 'any_role', status: 201, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${GROUPS_OF_BASES}/measurements`, body: { in: { bases: [(await knownBase(program)).id] } } }) },
  'knowledge_groups.measurement': { who: 'any_role', status: 200, onlyFor: ['administrator'], request: async (program) => ({ path: `${await measuredGroup(program)}?only=missed` }) },
  'knowledge_groups.stop_measuring': { who: 'any_role', status: 200, onlyFor: ['administrator'], request: async (program) => ({ path: `${await measuredGroup(program)}/stop` }) },
  'knowledge_bases.index': { who: ['administrator'], keys: false, status: 200, request: async (program) => ({ path: `${(await sameBase(program)).path}/index` }) },
  // nobody answers there: a test says so, and nothing is kept of it
  'knowledge_bases.test_index': { who: ['administrator'], keys: false, status: 200, request: async (program) => ({ path: `${(await emptyBase(program)).path}/index/test`, body: { settings: NOBODYS_INDEX, secret: { key: 'made-up' }, replaces: null } }) },
  // this store has no list of its indexes, and says so
  'knowledge_bases.list_indexes': { who: ['administrator'], keys: false, status: 200, request: async (program) => ({ path: `${(await emptyBase(program)).path}/index/there`, body: { settings: NOBODYS_INDEX, secret: { key: 'made-up' }, replaces: null } }) },
  // what holds already is said again: no connection of the made-up base is there
  'knowledge_bases.take_index_away': { who: ['administrator'], keys: false, status: 409, request: async (program) => ({ path: `${(await emptyBase(program)).path}/index/take-away`, body: { replaces: null, reason: 'It is searched here again' } }) },
  'knowledge_bases.save_index': { who: ['administrator'], keys: false, status: 409, request: async (program) => ({ path: `${(await emptyBase(program)).path}/index`, body: { settings: NOBODYS_INDEX, secret: { key: 'made-up' }, replaces: null, reason: 'The help desk works with it' } }) },
  'knowledge_bases.questions': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await knownBase(program)).path}/questions?state=known&search=night` }) },
  'knowledge_bases.add_question': { who: 'any_role', status: 201, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await knownBase(program)).path}/questions`, body: { question: `What is ${crypto.randomUUID()} of a night?`, right: [{ document: 'limits', text: 'We refund 80 euros for a night.' }, { document: 'limits', isWrong: true }] } }) },
  'knowledge_bases.mark_part': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await knownBase(program)).path}/questions/mark`, body: { question: 'What do we refund?', document: 'limits', version: 1, part: 1, is: 'right' } }) },
  'knowledge_bases.set_question': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => (await ofQuestion(program, (id) => ({ deed: `/${id}`, body: { question: 'How much is a night?', right: [{ document: 'limits', text: null }] } }))) },
  'knowledge_bases.remove_questions': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => (await ofQuestion(program, (id) => ({ deed: '/remove', body: { questions: [id] } }))) },
  'knowledge_bases.bring_questions': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await knownBase(program)).path}/questions/file?try=true`, body: new Blob(['question,document\nWhen?,limits\n'], { type: 'text/csv' }) }) },
  'knowledge_bases.questions_file': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await knownBase(program)).path}/questions/file?language=de` }) },
  'knowledge_bases.draft_questions': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await newBase(program)).path}/questions/drafting`, body: { count: 3 } }) },
  'knowledge_bases.stop_drafting': { who: 'any_role', status: 204, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await sameBase(program)).path}/questions/drafting` }) },
  'knowledge_bases.measured': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await knownBase(program)).path}/measured` }) },
  'knowledge_bases.compare_settings': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await sameBase(program)).path}/measured/compared`, body: { by: 'words', limit: 8 } }) },
  'knowledge_bases.compare_no_more': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await sameBase(program)).path}/measured/compared/0123456789ab` }) },
  'knowledge_bases.measurements': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await knownBase(program)).path}/measurements?limit=5` }) },
  'knowledge_bases.measure': { who: 'any_role', status: 201, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await knownBase(program)).path}/measurements`, body: { compare: { by: 'words', limit: 8 } } }) },
  'knowledge_bases.measurement': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await knownBase(program)).path}/measurements/1?only=missed` }) },
  'knowledge_bases.stop_measuring': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await knownBase(program)).path}/measurements/1/stop` }) },
  'knowledge_bases.measurement_file': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await knownBase(program)).path}/measurements/1/file?language=en` }) },
  // the area has no such connection to a document system: document-systems.integration.ts has one
  'knowledge_bases.source_places': { who: ['administrator'], keys: false, status: 409, request: async (program) => ({ path: `${(await sameBase(program)).path}/source-places?connection=nobodys` }) },
  'knowledge_records.view': { who: 'any_role', status: 200, onlyFor: BASE_READERS, saysNo: true, request: async (program) => ({ path: `${(await sameBase(program)).path}/records` }) },
  // no package in use has such a thing: document-records.integration.ts has one. A program cannot do it, because the list is read with the rights of a person
  'knowledge_records.add': { who: 'any_role', keys: false, status: 409, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await sameBase(program)).path}/records`, body: { package: 'refund', thing: 'customer' } }) },
  // one that is gone already is gone
  'knowledge_records.remove': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await sameBase(program)).path}/records/01950000-0000-7000-8000-000000000001` }) },
  'knowledge_records.compare': { who: 'any_role', keys: false, status: 404, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await sameBase(program)).path}/records/01950000-0000-7000-8000-000000000001/compare` }) },
  'knowledge_records.names': { who: 'any_role', keys: false, status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await sameBase(program)).path}/records/names?limit=5` }) },
  // nobody is asked about it any more
  'knowledge_records.decide': { who: 'any_role', keys: false, status: 409, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await sameBase(program)).path}/records/names/1`, body: { is: 'none' } }) },
  'knowledge_facts.view': { who: 'any_role', status: 200, onlyFor: BASE_READERS, saysNo: true, request: async (program) => ({ path: `${(await sameFactBase(program)).path}/facts` }) },
  'knowledge_facts.set_kinds': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await newBase(program, { isEmpty: true })).path}/facts/kinds`, body: { ...FACT_KINDS, trusted: [], kindsVersion: 0 } }) },
  'knowledge_facts.read': { who: 'any_role', status: 201, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await newFactBase(program)).path}/facts/readings`, body: { mostUsd: 1, again: true } }) },
  'knowledge_facts.change_reading': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await newFactBase(program, { hasReading: true })).path}/facts/readings/1`, body: { do: 'stop' } }) },
  'knowledge_facts.waiting': { who: 'any_role', status: 200, onlyFor: BASE_READERS, saysNo: true, request: async (program) => ({ path: `${(await sameFactBase(program)).path}/facts/waiting?limit=5` }) },
  'knowledge_facts.of_document': { who: 'any_role', status: 200, onlyFor: BASE_READERS, saysNo: true, request: async (program) => { const { path, document } = await sameFactBase(program); return { path: `${path}/facts/documents/${document}?state=approved` } } },
  // a program approves nothing, and says of no two names that they mean the same
  'knowledge_facts.decide': { who: 'any_role', keys: false, status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => { const { path, fact } = await newFactBase(program); return { path: `${path}/facts/decisions`, body: { facts: [fact], was: 'approved', is: 'refused' } } } },
  'knowledge_facts.things': { who: 'any_role', status: 200, onlyFor: BASE_READERS, saysNo: true, request: async (program) => ({ path: `${(await sameFactBase(program)).path}/facts/things?search=p&kind=part&limit=5` }) },
  'knowledge_facts.around': { who: 'any_role', status: 200, onlyFor: BASE_READERS, saysNo: true, request: async (program) => { const { path, part } = await sameFactBase(program); return { path: `${path}/facts/things/${part}?each=5` } } },
  // no thing of the business map is in this base, so no system is asked: customer-papers.integration.ts has one
  'knowledge_facts.records': { who: 'any_role', keys: false, status: 200, onlyFor: BASE_READERS, saysNo: true, request: async (program) => { const { path, part } = await sameFactBase(program); return { path: `${path}/facts/things/${part}/records` } } },
  'knowledge_facts.records_list': { who: 'any_role', keys: false, status: 404, onlyFor: BASE_READERS, saysNo: true, request: async (program) => { const { path, part } = await sameFactBase(program); return { path: `${path}/facts/things/${part}/records/01950000-0000-7000-8000-000000000001/invoice-customer` } } },
  'knowledge_facts.pairs': { who: 'any_role', status: 200, onlyFor: BASE_READERS, saysNo: true, request: async (program) => ({ path: `${(await sameFactBase(program)).path}/facts/pairs?state=open&limit=5` }) },
  // nobody has asked whether these two are the same
  'knowledge_facts.decide_pair': { who: 'any_role', keys: false, status: 409, onlyFor: ['administrator'], saysNo: true, request: async (program) => { const { path, part, unit } = await sameFactBase(program); return { path: `${path}/facts/pairs/decisions`, body: { one: part, two: unit, was: 'open', is: 'same' } } } },
  'knowledge_facts.ask': { who: 'any_role', status: 200, onlyFor: BASE_READERS, saysNo: true, request: async (program) => ({ path: `${(await sameFactBase(program)).path}/facts/questions`, body: { question: 'Which units is P-20 built into?' } }) },
  'knowledge_facts.whole': { who: 'any_role', status: 200, onlyFor: BASE_READERS, saysNo: true, request: async (program) => { const { path, part } = await sameFactBase(program); return { path: `${path}/facts/whole?open=part&thing=${part}&confirmed=all` } } },
  'knowledge_facts.whole_things': { who: 'any_role', status: 200, onlyFor: BASE_READERS, saysNo: true, request: async (program) => ({ path: `${(await sameFactBase(program)).path}/facts/whole/things?place=part&sort=name&limit=5` }) },
  'knowledge_facts.whole_facts': { who: 'any_role', status: 200, onlyFor: BASE_READERS, saysNo: true, request: async (program) => ({ path: `${(await sameFactBase(program)).path}/facts/whole/facts?kind=part&from=part&to=unit&since=2020-01-01&limit=5` }) },
  'knowledge_facts.whole_looks': { who: 'any_role', status: 200, onlyFor: BASE_READERS, saysNo: true, request: async (program) => ({ path: `${(await sameFactBase(program)).path}/facts/whole/looks` }) },
  'knowledge_facts.whole_way': { who: 'any_role', status: 200, onlyFor: BASE_READERS, saysNo: true, request: async (program) => { const { path, part, unit } = await sameFactBase(program); return { path: `${path}/facts/whole/way?start=${part}&end=${unit}` } } },
  'knowledge_facts.whole_file': { who: 'any_role', status: 200, onlyFor: BASE_READERS, saysNo: true, request: async (program) => ({ path: `${(await sameFactBase(program)).path}/facts/whole/file?format=graphml` }) },
  'knowledge_facts.graph': { who: ['administrator'], keys: false, status: 200, request: async (program) => ({ path: `${(await sameFactBase(program)).path}/graph` }) },
  // nobody answers there: a test says so, and nothing is kept of it (fact-graphs.integration.ts has one that answers)
  'knowledge_facts.test_graph': { who: ['administrator'], keys: false, status: 200, request: async (program) => ({ path: `${(await sameFactBase(program)).path}/graph/test`, body: { settings: NOBODYS_GRAPH, secret: { password: 'made-up' }, replaces: null } }) },
  'knowledge_facts.look_at_graph': { who: ['administrator'], keys: false, status: 200, request: async (program) => ({ path: `${(await sameFactBase(program)).path}/graph/there`, body: { settings: NOBODYS_GRAPH, secret: { password: 'made-up' }, replaces: null } }) },
  'knowledge_facts.save_graph': { who: ['administrator'], keys: false, status: 409, request: async (program) => ({ path: `${(await sameFactBase(program)).path}/graph`, body: { settings: NOBODYS_GRAPH, secret: { password: 'made-up' }, replaces: null, reason: 'The plant works with it' } }) },
  // the facts lie only here already
  'knowledge_facts.take_graph_away': { who: ['administrator'], keys: false, status: 409, request: async (program) => ({ path: `${(await sameFactBase(program)).path}/graph/take-away`, body: { replaces: null, reason: 'They lie here again' } }) },
  'knowledge_facts.differences': { who: 'any_role', status: 200, onlyFor: BASE_READERS, saysNo: true, request: async (program) => ({ path: `${(await sameFactBase(program)).path}/graph/differences` }) },
  'knowledge_facts.settle_differences': { who: 'any_role', keys: false, status: 409, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await sameFactBase(program)).path}/graph/differences/decisions`, body: { those: [{ what: 'thing', id: '1', kind: 'gone' }], does: 'put_back' } }) },
  'knowledge_bases.sources': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await sameSource(program)).path}/sources` }) },
  'knowledge_bases.add_source': { who: 'any_role', status: 201, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await newBase(program, { isEmpty: true })).path}/sources`, body: { title: 'Help pages', repeats: '0 3 * * 1', website: { start: [NO_SITE], take: ['/guides/*'], leave: [], depth: 2, most: 50, files: true, connection: null } } }) },
  // nobody answers there, and the answer says so
  'knowledge_bases.try_page': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await sameBase(program)).path}/try-page`, body: { address: `${NO_SITE}/guides/1`, website: { start: [NO_SITE], leavesOut: 'nav' } } }) },
  'knowledge_bases.source': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ofSource(await sameSource(program), '') },
  'knowledge_bases.set_source': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ofSource(await newSource(program), '', { title: 'Help', website: { depth: 3 } }) },
  'knowledge_bases.delete_source': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ofSource(await newSource(program), '?documents=go') },
  'knowledge_bases.read_source': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ofSource(await sameSource(program), '/read') },
  'knowledge_bases.pause_source': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ofSource(await newSource(program), '/pause') },
  'knowledge_bases.resume_source': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ofSource(await sameSource(program), '/resume') },
  'knowledge_bases.source_pages': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ofSource(await sameSource(program), '/pages?group=broken&search=help&marked=false') },
  // nobody has taken out a page there
  'knowledge_bases.take_page_again': { who: 'any_role', status: 404, onlyFor: ['administrator'], saysNo: true, request: async (program) => ofSource(await sameSource(program), '/take-again', { address: NO_SITE }) },
  'knowledge_bases.source_readings': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ofSource(await sameSource(program), '/readings?limit=5') },
  'knowledge_bases.source_news': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ofSource(await sameSource(program), '/news?limit=5') },
  // it reads a website, and none sends notices: source-news.integration.ts has a document system
  'knowledge_bases.ask_for_notices': { who: 'any_role', status: 400, onlyFor: ['administrator'], saysNo: true, request: async (program) => ofSource(await sameSource(program), '/notices', {}) },
  'knowledge_bases.people': { who: 'any_role', status: 200, onlyFor: ['administrator'], saysNo: true, request: async (program) => ({ path: `${(await sameBase(program)).path}/people?search=mia` }) },
  // no run of these tests searches in a base: knowledge-questions.integration.ts has those
  'knowledge_bases.search_of_run': { who: 'any_role', status: 404, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/searches/r-1` }) },
  'kept.list': { who: ['operator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/kept') },
  'kept.get': { who: ['operator', 'auditor'], status: 200, request: async (program) => ({ path: await keptIn(program) }) },
  'kept.look': { who: ['operator', 'auditor'], status: 200, request: async (program) => ({ path: `${await keptIn(program, 'seen')}/look`, body: { entry: 'a1' } }) },
  'kept.correct': { who: ['operator'], keys: false, status: 204, request: async (program) => ({ path: await keptIn(program), body: { version: 1, value: 4, reason: 'One was lost.' } }) },
  'kept.delete_entry': { who: ['operator'], keys: false, status: 200, request: async (program) => ({ path: `${await keptIn(program, 'seen')}/entries/delete`, body: { entry: 'a1', reason: 'It has to be done once more.' } }) },
  'kept.delete': { who: ['operator'], keys: false, status: 204, request: async (program) => ({ path: `${await keptIn(program)}/delete`, body: { version: 1, reason: 'It begins again.' } }) },
  'pages.list': { who: 'any_role', keys: false, status: 200, request: at('/api/v1/areas/finance/pages') },
  // looking and approving is for the roles that the settings name: here for each of them
  'pages.find': { who: 'any_role', keys: false, status: 200, request: async (program, owners) => ({ path: '/api/v1/areas/finance/pages/find', body: { connection: (await document(program, { owners })).connection, question: 'returns' } }) },
  'pages.read': { who: 'any_role', keys: false, status: 200, request: async (program, owners) => ({ path: `/api/v1/areas/finance/pages/text?${nameIn(await document(program, { owners }))}` }) },
  'pages.approve': { who: 'any_role', keys: false, status: 204, request: async (program, owners) => ({ path: '/api/v1/areas/finance/pages', body: approvalOf(await document(program, { owners }), owners[0]) }) },
  'pages.withdraw': { who: 'any_role', keys: false, status: 204, request: async (program, [owner]) => ({ path: `/api/v1/areas/finance/pages?${nameIn(await approvedPage(program, { owner }))}` }) },
  'pages.answers': { who: 'any_role', keys: false, status: 200, request: async (program, [owner]) => (await sourceAnswer(program, await recordedRun(program), { owner }), { path: '/api/v1/areas/finance/pages/answers' }) },
  'sources.list_changes': { who: 'any_role', status: 200, request: at('/api/v1/areas/finance/source-changes') },
  'sources.get_changes': { who: 'any_role', status: 200, request: async (program) => ({ path: await changedSource(program) }) },
  // the owner of the entry is a role that the caller has
  'sources.confirm': { who: 'any_role', keys: false, status: 204, request: async (program, roles) => ({ path: `${await changedSource(program, { owner: roles[0] ?? 'finance-lead' })}/confirm`, body: CONFIRMED }) },
  'sources.list_not_right': { who: 'any_role', status: 200, request: at('/api/v1/areas/finance/answers-not-right') },
  'sources.end_not_right': { who: 'any_role', keys: false, status: 204, request: async (program, roles) => ({ path: `${await wrongAnswer(program, { owner: roles[0] })}/seen`, body: { upTo: new Date(program.runtime.clock.now().getTime() + 1000).toISOString() } }) },
  'tools.list_changes': { who: 'any_role', status: 200, request: at('/api/v1/areas/finance/tool-changes') },
  'tools.get_change': { who: 'any_role', status: 200, request: async (program) => ({ path: await changedTool(program) }) },
  // whoever is not the owner is refused by the route itself: here every role that calls is one
  'tools.confirm_change': { who: 'any_role', keys: false, status: 204, request: async (program, roles) => ({ path: `${await changedTool(program, { owner: roles[0] })}/confirm`, body: { digest: NEW_TOOL } }) },
  'approvals.asked_often': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: at('/api/v1/areas/finance/asked-often?days=30') },
  'inbox.list': { who: 'any_role', keys: false, status: 200, request: at('/api/v1/areas/finance/inbox?for=role&kind=approval&limit=10') },
  'inbox.count': { who: 'any_role', keys: false, status: 200, request: at('/api/v1/areas/finance/inbox/count') },
  'approvals.get': { who: 'any_role', keys: false, status: 200, onlyFor: ASKED, request: async (program) => ({ path: `/api/v1/areas/finance/approvals/${await askApproval(program)}` }) },
  // this one asks for a refund, so it has no lines of a repository: what they look like with some is in repairs.integration.ts
  'approvals.change': { who: 'any_role', keys: false, status: 404, onlyFor: ASKED, request: async (program) => ({ path: `/api/v1/areas/finance/approvals/${await askApproval(program)}/change` }) },
  'approvals.change_picture': { who: 'any_role', keys: false, status: 404, onlyFor: ASKED, request: async (program) => ({ path: `/api/v1/areas/finance/approvals/${await askApproval(program)}/change/picture?name=${'a'.repeat(40)}` }) },
  'approvals.translate': { who: 'any_role', keys: false, status: 200, onlyFor: ASKED, request: async (program) => ({ path: `/api/v1/areas/finance/approvals/${await askApproval(program)}/translate`, body: { language: 'de' } }) },
  'approvals.now': { who: 'any_role', keys: false, status: 200, onlyFor: ASKED, request: async (program) => ({ path: `/api/v1/areas/finance/approvals/${await askApproval(program)}/now` }) },
  'approvals.decide': { who: 'any_role', keys: false, status: 200, onlyFor: ASKED, request: async (program) => ({ path: `/api/v1/areas/finance/approvals/${await askApproval(program)}/decide`, body: { answer: 'yes' } }) },
  'approvals.ask_back': { who: 'any_role', keys: false, status: 200, onlyFor: ASKED, request: async (program) => ({ path: `/api/v1/areas/finance/approvals/${await askApproval(program)}/ask-back`, body: { question: 'Was it paid before?' } }) },
  'approvals.take_back': { who: 'any_role', keys: false, status: 200, onlyFor: ASKED, request: async (program, _, caller) => {
    const id = await askApproval(program)
    // whoever may not decide is refused here, and has nothing to take back
    if (caller) await program.runtime.approvals.decide({ areaId: 'finance', approvalId: id, person: caller.id, answer: 'yes', reason: null, mayTakeBack: true })
    return { path: `/api/v1/areas/finance/approvals/${id}/take-back` }
  } },
  'approvals.hand_over': { who: 'any_role', keys: false, status: 200, onlyFor: ASKED, request: async (program) => ({ path: `/api/v1/areas/finance/approvals/${await askApproval(program, { standIn: 'finance-head' })}/hand-over` }) },
  'approvals.steps': { who: 'any_role', keys: false, status: 200, onlyFor: ASKED, request: async (program) => ({ path: `/api/v1/areas/finance/approvals/${await askApproval(program)}/steps` }) },
  // an empty list for whoever cannot decide it
  'approvals.alike': { who: 'any_role', keys: false, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/approvals/${await askApproval(program)}/alike` }) },
  'approvals.decide_together': { who: 'any_role', keys: false, status: 200, request: async (program) => ({ path: '/api/v1/areas/finance/approvals/decide-together', body: { approvals: [await askApproval(program, { together: 'small ones' })], answer: 'yes' } }) },
  'questions.get': { who: 'any_role', keys: false, status: 200, onlyFor: ASKED, request: async (program) => ({ path: `/api/v1/areas/finance/questions/${await askQuestion(program)}` }) },
  'questions.translate': { who: 'any_role', keys: false, status: 200, onlyFor: ASKED, request: async (program) => ({ path: `/api/v1/areas/finance/questions/${await askQuestion(program)}/translate`, body: { language: 'de' } }) },
  'questions.answer': { who: 'any_role', keys: false, status: 200, onlyFor: ASKED, request: async (program) => ({ path: `/api/v1/areas/finance/questions/${await askQuestion(program)}/answer`, body: { answer: { address: 'new' } } }) },
  'questions.add_file': { who: 'any_role', keys: false, status: 200, onlyFor: ASKED, request: async (program) => ({ path: `/api/v1/areas/finance/questions/${await askQuestion(program)}/files?field=letter&name=letter.txt&type=text/plain`, body: new Blob(['Dear all'], { type: 'application/octet-stream' }) }) },
  'outside_page.look': { who: 'anyone', status: 200, request: async (program) => ofLink(program, 'look') },
  'outside_page.code': { who: 'anyone', status: 200, request: async (program) => ofLink(program, 'code') },
  'outside_page.open': { who: 'anyone', status: 200, request: async (program) => ofLink(program, 'open', { code: '000000' }) },
  'outside_page.get': { who: 'anyone', status: 200, request: async (program) => ofPage(program, '') },
  'outside_page.take_back': { who: 'anyone', status: 200, request: async (program) => ofPage(program, '/take-back') },
  'outside_page.answer': { who: 'anyone', status: 200, request: async (program) => ofPage(program, '/answer', { form: { address: 'new' } }) },
  'outside_page.add_file': { who: 'anyone', status: 200, request: async (program) => ofPage(program, '/files?field=letter&name=letter.txt', BYTES) },
  'outside_page.file': { who: 'anyone', status: 200, request: fileOfPage },
  'outside_rules.get': { who: ['administrator', 'operator', 'builder', 'auditor'], status: 200, request: at('/api/v1/areas/finance/outside') },
  'outside_rules.allow_domain': { who: ['administrator'], keys: false, status: 200, request: async () => ({ path: `/api/v1/areas/finance/outside/domains/${crypto.randomUUID()}.test`, body: { packages: null, seen: null, reason: 'Customers answer.' } }) },
  'outside_rules.forbid_domain': { who: ['administrator'], keys: false, status: 200, request: async () => ({ path: '/api/v1/areas/finance/outside/domains/other.test/forbid', body: { reason: 'No customers there any more.' } }) },
  'outside_rules.allow_kinds': { who: ['administrator'], keys: false, status: 200, request: async () => ({ path: '/api/v1/areas/finance/outside/kinds', body: { kinds: ['amount'], seen: null, reason: 'They know the price.' } }) },
  'mail_designs.get': { who: ['administrator', 'operator', 'builder', 'auditor'], status: 200, request: at('/api/v1/areas/finance/mail-designs') },
  'mail_designs.choose': { who: ['administrator'], keys: false, status: 200, request: async () => ({ path: '/api/v1/areas/finance/mail-designs/choice', body: { design: null, seen: null, reason: 'Our own look.' } }) },
  'mail_designs.allow_front': { who: ['administrator'], keys: false, status: 200, request: async () => ({ path: '/api/v1/areas/finance/mail-designs/fronts', body: { address: `https://www.northwind.test/${crypto.randomUUID()}`, reason: 'Our page.' } }) },
  'mail_designs.forbid_front': { who: ['administrator'], keys: false, status: 200, request: async () => ({ path: '/api/v1/areas/finance/mail-designs/fronts/forbid', body: { address: 'https://www.northwind.test/other', reason: 'It is gone.' } }) },
  // these two need the role in every area of the program
  'mail_designs.take': { who: ['administrator'], keys: false, status: 403, request: async () => ({ path: '/api/v1/areas/finance/mail-designs/versions', body: new Blob(['{}'], { type: 'application/json' }) }) },
  'mail_designs.remove': { who: ['administrator'], keys: false, status: 403, request: async () => ({ path: '/api/v1/areas/finance/mail-designs/suppliers/remove', body: { reason: 'An old look.' } }) },
  // that a design is drawn stands in mail-designs.integration.ts
  'mail_designs.shown': { who: ['administrator', 'operator', 'builder', 'auditor'], status: 404, request: at('/api/v1/areas/finance/mail-designs/suppliers/shown') },
  'outside_people.renew': { who: 'any_role', keys: false, status: 200, onlyFor: ['approver', 'operator'], request: async (program) => ({ path: `/api/v1/areas/finance/outside/people/${await invitedIn(program)}/renew`, body: { link: 1 } }) },
  'outside_people.take_back': { who: 'any_role', keys: false, status: 200, onlyFor: ['approver', 'operator'], request: async (program) => ({ path: `/api/v1/areas/finance/outside/people/${await invitedIn(program)}/take-back`, body: { link: 1 } }) },
  'outside_people.add': { who: 'any_role', keys: false, status: 200, onlyFor: ['approver', 'operator'], request: async (program) => ({ path: `/api/v1/areas/finance/outside/asked/question/${await invitedIn(program, 'aboutId')}/people`, body: { email: 'anna@weber.test', name: 'Anna Weber', language: 'en' } }) },
  'outside_people.remind': { who: 'any_role', keys: false, status: 200, onlyFor: ['approver', 'operator'], request: async (program) => ({ path: `/api/v1/areas/finance/outside/asked/question/${await invitedIn(program, 'aboutId')}/remind` }) },
  'events.follow': { who: 'any_role', status: 200, request: at('/api/v1/areas/finance/events?of=all') },
  'webhooks.list': { who: ['administrator', 'operator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/webhooks') },
  'webhooks.add': { who: ['administrator'], keys: false, status: 201, request: async () => ({ path: '/api/v1/areas/finance/webhooks', body: { address: `https://${crypto.randomUUID()}.test/agents`, ...HOOK, secret: null, reason: WHY } }) },
  'webhooks.allow_host': { who: ['administrator'], keys: false, status: 201, request: async () => ({ path: '/api/v1/areas/finance/webhooks/hosts', body: { host: `${crypto.randomUUID()}.test`, secret: null, reason: WHY } }) },
  'webhooks.change': { who: ['administrator'], keys: false, status: 200, request: ofHook('', ({ version }) => ({ ...HOOK, withOutput: true, seen: version, reason: WHY })) },
  'webhooks.switch': { who: ['administrator'], keys: false, status: 200, request: ofHook('/switch', ({ version, offAt }) => ({ on: offAt !== null, seen: version, reason: WHY })) },
  'webhooks.renew_secret': { who: ['administrator'], keys: false, status: 200, request: ofHook('/secret', ({ version }) => ({ secret: null, seen: version, reason: WHY })) },
  'webhooks.remove': { who: ['administrator'], keys: false, status: 200, request: ofHook('/remove', () => ({ reason: WHY })) },
  'webhooks.test': { who: ['administrator', 'operator'], keys: false, status: 200, request: ofHook('/test', () => ({})) },
  'webhook_calls.list': { who: ['administrator', 'operator', 'auditor'], status: 200, request: at('/api/v1/areas/finance/webhook-calls') },
  'webhook_calls.send_again': { who: ['administrator', 'operator'], keys: false, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/webhook-calls/${await sentCall(program)}/again`, body: {} }) },
  // others may hand in a file too when a start is open to a role of theirs, and whoever is asked something that names a file sees it: files.integration.ts, given-file.integration.ts
  'files.list': { who: ['operator', 'auditor'], status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/files?search=${(await handedIn(program)).name}` }) },
  'files.space': { who: ['operator', 'auditor', 'administrator'], status: 200, request: at('/api/v1/areas/finance/files-space') },
  'files.delete': { who: ['operator'], keys: false, status: 200, request: async (program) => ({ path: '/api/v1/areas/finance/files/deletions', body: { files: [(await handedIn(program)).id], reason: WHY } }) },
  'holds.list': { who: ['operator', 'auditor'], status: 200, request: async (program) => { await heldCase(program); return { path: '/api/v1/areas/finance/holds' } } },
  'holds.put': { who: ['operator'], keys: false, status: 204, request: async (program) => ({ path: '/api/v1/areas/finance/holds', body: { case: await caseOf(program), reason: 'A case at court.' } }) },
  'holds.end': { who: ['operator'], keys: false, status: 204, request: async (program) => ({ path: `/api/v1/areas/finance/holds/${await heldCase(program)}/end`, body: { reason: 'The case is over.' } }) },
  'files.begin': { who: 'any_role', programKey: ['files'], status: 201, onlyFor: ['operator', 'builder'], saysNo: true, request: async () => ({ path: '/api/v1/areas/finance/files?name=letter.txt', body: BYTES }) },
  // this area takes links from no place; from one that it knows: linked-files.integration.ts
  'files.link': { who: 'any_role', programKey: ['files'], status: 400, onlyFor: ['operator', 'builder'], saysNo: true, request: async () => ({ path: '/api/v1/areas/finance/files/links', body: { place: 'plans', path: 'Hall 2/measurements.csv' } }) },
  'files.go_on': { who: 'any_role', programKey: ['files'], status: 200, onlyFor: ['operator', 'builder'], saysNo: true, request: async (program, _, caller) => ({ path: `/api/v1/areas/finance/files/${(await handedIn(program, caller, null)).id}?from=0`, body: BYTES }) },
  'files.drop': { who: 'any_role', programKey: ['files'], status: 204, onlyFor: ['operator', 'builder'], saysNo: true, request: async (program, _, caller) => ({ path: `/api/v1/areas/finance/files/${(await handedIn(program, caller)).id}` }) },
  // whoever sees a file may open it, and this one is the caller's own. It needs no password: what becomes of one that does is in locked-files.integration.ts
  'files.open': { who: 'any_role', programKey: ['files'], status: 409, request: async (program, _, caller) => ({ path: `/api/v1/areas/finance/files/${(await handedIn(program, caller)).id}/open`, body: { password: 'maple-42' } }) },
  'files.get': { who: 'any_role', programKey: ['files', 'start'], programStatus: 404, status: 200, onlyFor: ['operator', 'auditor'], request: async (program) => ({ path: `/api/v1/areas/finance/files/${await fileOfRun(program)}` }) },
  'files.content': { who: 'any_role', programKey: ['files', 'start'], programStatus: 404, status: 200, onlyFor: ['operator', 'auditor'], request: async (program) => ({ path: `/api/v1/areas/finance/files/${await fileOfRun(program)}/content` }) },
  // that a program runs again, and for whom, is tested in calculate.integration.ts: here is no box
  'runs.program_again': { who: 'any_role', keys: false, status: 404, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${await recordedRun(program)}/programs/1/again` }) },
  'runs.files': { who: 'any_role', programKey: ['start'], programStatus: 404, status: 200, onlyFor: EVERY_ROLE, request: async (program) => ({ path: `/api/v1/areas/finance/runs/${(await photoOfRun(program)).run}/files` }) },
  'files.pages': { who: 'any_role', status: 200, onlyFor: ['operator', 'auditor'], request: async (program) => ({ path: `/api/v1/areas/finance/files/${(await photoOfRun(program)).file}/pages` }) },
  'outside_places.get': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: at('/api/v1/areas/finance/outside-places') },
  // nobody has connected one
  'outside_places.try': { who: ['administrator'], keys: false, status: 409, request: async () => ({ path: '/api/v1/areas/finance/outside-places/e2b/try', body: {} }) },
  'page_reading.get': { who: ['builder', 'operator', 'auditor', 'administrator'], status: 200, request: at('/api/v1/areas/finance/page-reading') },
  // nobody can read more than the words in this area
  'page_reading.try': { who: ['administrator'], keys: false, status: 409, request: async () => ({ path: '/api/v1/areas/finance/page-reading/try', body: { by: 'here' } }) },
  'page_reading.begin_test': { who: ['administrator'], keys: false, status: 409, request: async () => ({ path: '/api/v1/areas/finance/page-reading/tests', body: { pages: 20 } }) },
  'page_reading.stop_test': { who: ['administrator'], keys: false, status: 404, request: async () => ({ path: '/api/v1/areas/finance/page-reading/tests/nobody-knows-it/stop', body: {} }) },
  'files.page': { who: 'any_role', status: 200, onlyFor: ['operator', 'auditor'], request: async (program) => ({ path: `/api/v1/areas/finance/files/${(await photoOfRun(program)).file}/pages/1` }) },
  'files.page_picture': { who: 'any_role', status: 200, onlyFor: ['operator', 'auditor'], request: async (program) => ({ path: `/api/v1/areas/finance/files/${(await photoOfRun(program)).file}/pages/1/picture` }) },
  // an auditor looks at the page, and hears that they do not work on the case
  'files.table': { who: 'any_role', status: 200, onlyFor: ['operator', 'auditor'], request: async (program) => ({ path: `/api/v1/areas/finance/files/${(await runWith(program, await handIn(program, 'amounts.csv', new TextEncoder().encode('a;1\n')))).file}/table` }) },
  'files.versions': { who: 'any_role', status: 200, onlyFor: ['operator', 'auditor'], request: async (program) => ({ path: `/api/v1/areas/finance/files/${(await twoVersions(program)).second}/versions` }) },
  'files.lines': { who: 'any_role', status: 200, onlyFor: ['operator', 'auditor'], request: async (program) => ({ path: `/api/v1/areas/finance/files/${(await twoVersions(program)).second}/lines` }) },
  'files.text': { who: 'any_role', status: 200, onlyFor: ['operator', 'auditor'], request: async (program) => ({ path: `/api/v1/areas/finance/files/${await pageOfRun(program)}/text` }) },
  'files.shown': { who: 'any_role', status: 200, onlyFor: ['operator', 'auditor'], request: async (program) => ({ path: `/api/v1/areas/finance/files/${await pageOfRun(program)}/shown` }) },
  'files.compare': { who: 'any_role', status: 200, onlyFor: ['operator', 'auditor'], request: async (program) => { const { first, second } = await twoVersions(program); return { path: `/api/v1/areas/finance/files/${second}/compare?with=${first}` } } },
  'files.correct_word': { who: 'any_role', keys: false, status: 200, onlyFor: ['operator'], saysNo: 'to_auditor', request: async (program) => ({ path: `/api/v1/areas/finance/files/${(await photoOfRun(program)).file}/pages/1/words/2`, body: { was: 'l2', now: '12' } }) },
  'files.correct_piece': { who: 'any_role', keys: false, status: 200, onlyFor: ['operator'], saysNo: 'to_auditor', request: async (program) => ({ path: `/api/v1/areas/finance/files/${(await noteOfRun(program)).file}/pages/1/pieces/1`, body: { was: { kind: 'handwriting', text: 'two missing' }, now: { kind: 'handwriting', text: 'ten missing' } } }) },
  'files.set_reading': { who: 'any_role', keys: false, status: 200, onlyFor: ['operator'], saysNo: 'to_auditor', request: async (program) => ({ path: `/api/v1/areas/finance/files/${(await photoOfRun(program)).file}/reading`, body: { level: 'text', was: null } }) },
  // nobody is set up here who could read more than the words
  'files.read_page': { who: 'any_role', keys: false, status: 409, onlyFor: ['operator'], saysNo: 'to_auditor', request: async (program) => ({ path: `/api/v1/areas/finance/files/${(await photoOfRun(program)).file}/pages/1/read`, body: {} }) },
  'worker.next': { who: 'worker', status: 200, request: async () => ({ path: '/api/v1/worker/next', body: { worker: 'w-1', connection: WORKER_CONNECTION, functions: [OFFERED], waitSeconds: 0 } }) },
  // a worker whose ticket nobody knows hears so in the answer: it goes on with its work
  'worker.alive': { who: 'worker', status: 200, request: async () => ({ path: '/api/v1/worker/calls/wkt_nothing/alive', body: {} }) },
  'worker.result': { who: 'worker', status: 200, request: async () => ({ path: '/api/v1/worker/calls/wkt_nothing/result', body: { output: { tax: '1.00' } } }) },
  // the call is not there, so nobody gets a file of it, and nobody keeps one for it
  // a link that opens something is made by a call of a run: file-links.integration.ts
  'file_links.open': { who: 'anyone', status: 404, request: at(`/api/v1/file-links/finance.${'x'.repeat(43)}/file.pdf`) },
  'worker.file': { who: 'worker', status: 409, request: async () => ({ path: '/api/v1/worker/calls/wkt_nothing/files/file-1' }) },
  'worker.hand_over': { who: 'worker', status: 409, request: async () => ({ path: '/api/v1/worker/calls/wkt_nothing/files?name=letter.txt', body: BYTES }) },
  // the list of its tools; an agent whose package the area does not have gets the tools of the door alone
  'door.mcp': { who: 'outside_agent', status: 200, request: async () => ({ path: '/api/v1/door/mcp', body: { jsonrpc: '2.0', id: 1, method: 'tools/list' }, headers: { accept: 'application/json, text/event-stream' } }) },
  'workers.list': { who: ['operator', 'administrator', 'auditor', 'builder'], status: 200, request: at('/api/v1/areas/finance/workers') },
  'actions.find': { who: 'any_role', status: 200, request: async () => ({ path: '/api/v1/areas/finance/actions?number=R-A-1' }) },
  'actions.get': { who: ['operator', 'auditor'], keys: false, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/actions/${await unknownResult(program)}` }) },
  // the release of this one is not there, so nobody can ask the system
  'actions.look': { who: ['operator'], keys: false, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/actions/${await unknownResult(program)}/look` }) },
  // nobody knows yet whether it happened, so the answer says why not
  'actions.undo': { who: ['operator'], keys: false, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/actions/${await unknownResult(program)}/undo` }) },
  'unknown_results.list': { who: ['operator', 'auditor'], keys: false, status: 200, request: at('/api/v1/areas/finance/unknown-results') },
  'unknown_results.get': { who: ['operator', 'auditor'], keys: false, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/unknown-results/${await unknownResult(program)}` }) },
  'unknown_results.answer': { who: ['operator'], keys: false, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/unknown-results/${await unknownResult(program)}/answer`, body: { saw: 'happened', where: 'the list of refunds', words: 'It is there.' } }) },
  'unknown_results.note': { who: ['operator'], keys: false, status: 200, request: async (program) => ({ path: `/api/v1/areas/finance/unknown-results/${await unknownResult(program, { loud: true })}/note` }) },
}
