/** How the ready connections of an area stand (CNX-3): whose account it is, what it may not do, and who hears of it before a run fails. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { DEV_TODOIST } from '../../../../../../infra/dev/fake-apps.ts'
import type { JsonObject } from '../../../contracts/index.ts'
import { refundsPackage } from '../../../gateway/__tests__/package.ts'
import { forgetConnectionLook, listConnectionLooks, listTroubles, pauseConnection, putIdentity } from '../../../store/index.ts'
import { ACCOUNT_TROUBLE, ReadyConnections, type ReadyConnectionsDeps } from '../index.ts'
import { type AreaWorld, areaWorld, TODOIST_PAGE } from './world.ts'

const HOUR = 60 * 60_000
let w: AreaWorld
let ready: ReadyConnections
/** The packages that new runs of the area take. */
let packages: AgentPackage[]
beforeAll(async () => void (w = await areaWorld()))
afterAll(() => w?.drop())
beforeEach(async () => {
  await w.reset()
  packages = []
  ready = open()
})

const open = (more: Partial<ReadyConnectionsDeps> = {}) =>
  new ReadyConnections({ store: w.t.store, clock: w.clock, accounts: w.access, accountOf: (...args) => w.connectors().accountOf(...args), packagesOf: async () => packages, isOn: () => true, ...more })

/** A package whose agents make and read tasks with these actions of Todoist. */
function tasksPackage(...actions: string[]): AgentPackage {
  const it = refundsPackage()
  const { state, source, owner, valid } = it.actions['book-refund']!
  for (const action of actions) {
    const one = { id: action, title: action, call: { action, version: '1' }, connection: 'to-dos', state, source, owner, valid }
    if (['find-tasks', 'read-task'].includes(action)) Object.assign(it.reads, { [action]: one })
    else Object.assign(it.actions, { [action]: one })
  }
  Object.assign(it.connections!.connections, { 'to-dos': { kind: 'app', app: 'todoist', access: 'itself' } })
  return it
}
const readOnly = () => w.consent({ actions: ['find-tasks', 'read-task'] })
const one = async (name = 'to-dos') => (await ready.list('finance')).find(({ connection }) => connection === name)!
const needs = (...actions: string[]) => w.inArea((tx) => ready.needsIn(tx, tasksPackage(...actions)))
const troubles = async () => (await w.inArea((tx) => listTroubles(tx, {}))).filter(({ code }) => code === ACCOUNT_TROUBLE).map(({ about, message }) => [about, message])
const looks = () => w.inArea(listConnectionLooks)
const CHANGE = { right: 'data:read_write', title: { en: 'Read and change tasks and projects', de: 'Aufgaben und Projekte lesen und ändern' } }
const DELETE = { right: 'data:delete', title: { en: 'Delete tasks', de: 'Aufgaben löschen' } }

/** Of a connection that nobody has used, with settings that allow everything. */
const ALL = { isInstalled: false, allows: { actions: null, starts: null, only: {} }, actsFor: null, people: null, usedAt: null, fields: {}, isMadeUp: true }

test('from no account to one that may do everything, and each time it is known what is missing', async () => {
  expect(await ready.list('finance')).toEqual([{ connection: 'to-dos', app: 'todoist', system: 'Todoist', way: 'area', account: { state: 'none', agreedBy: null, connectedAt: null }, look: null, lacks: null, ...ALL }])
  expect(await needs('find-tasks')).toEqual([{ connection: 'to-dos', system: 'Todoist', state: 'none', rights: [], page: TODOIST_PAGE }])

  await w.put('to-dos', readOnly())
  await w.agree('nora')
  expect(await ready.look('finance', 'to-dos')).toMatchObject({ account: { state: 'ready', agreedBy: 'olivia' }, look: { at: w.clock.now(), problem: null, account: { name: 'Nora Nobody' } }, lacks: null })
  // the area allows more by now
  await w.put('to-dos')
  expect(await one()).toMatchObject({ look: null, lacks: { system: 'Todoist', rights: [DELETE, CHANGE], page: TODOIST_PAGE } })
  // a package that only reads needs none of it
  expect(await needs('find-tasks', 'read-task')).toEqual([])
  expect(await needs('find-tasks', 'make-task')).toEqual([{ connection: 'to-dos', system: 'Todoist', state: 'ready', rights: [CHANGE], page: TODOIST_PAGE }])

  await w.agree('nora')
  expect([await needs('make-task', 'delete-task'), (await one()).lacks]).toEqual([[], null])
})

const PERSON = { sign_in: { person: { client_id: DEV_TODOIST.clientId } } }

test('what the settings of the connection leave out is named before a run needs it, whoever signs in and whatever the account may do', async () => {
  const [make, remove] = [{ id: 'make-task', title: { en: 'Make a task', de: 'Eine Aufgabe anlegen' } }, { id: 'delete-task', title: { en: 'Delete a task', de: 'Eine Aufgabe löschen' } }]
  const need = { connection: 'to-dos', system: 'Todoist', page: TODOIST_PAGE }
  await w.put('to-dos', w.consent({ actions: ['find-tasks', 'read-task', 'make-task'] }))
  // nobody has connected an account yet, and that is said beside it
  expect(await needs('make-task', 'delete-task')).toEqual([{ ...need, state: 'none', rights: [], notAllowed: [remove] }])
  await w.agree('nora')
  expect([await needs('find-tasks', 'make-task'), await needs('make-task', 'delete-task')]).toEqual([[], [{ ...need, state: 'ready', rights: [DELETE], notAllowed: [remove] }]])

  packages = [tasksPackage('make-task', 'delete-task')]
  await ready.tell('finance')
  expect(await troubles()).toEqual([[{ connection: 'to-dos' }, `The connection "to-dos": its account lacks the right "Delete tasks" (data:delete), so the steps that need it fail. An administrator of Todoist gives it here: ${TODOIST_PAGE}. Its settings do not allow "Delete a task", so the steps that need it fail. An administrator of the area ticks it on the page of the connection.`]])
  await w.put('to-dos')
  await w.agree('nora')
  await ready.tell('finance')
  expect([await needs('make-task', 'delete-task'), await troubles()]).toEqual([[], []])

  // where each person has an account of their own, the settings hold for all of them
  await w.put('to-dos', w.consent({ ...PERSON, actions: ['find-tasks'] }))
  expect(await needs('make-task')).toEqual([{ ...need, state: 'ready', rights: [], notAllowed: [make] }])
  await w.put('to-dos', w.consent(PERSON))
  expect(await needs('make-task')).toEqual([])
})

test('a start that the settings leave out, one that no description knows, and a list of actions beside no list of starts', async () => {
  const waits = (...starts: string[]): AgentPackage => {
    const it = tasksPackage()
    const [flow] = Object.values(it.workflows)
    Object.assign(flow!, { triggers: starts.map((start) => ({ kind: 'app', id: start, connection: 'to-dos', start, version: '1' })) })
    return it
  }
  const left = async (pkg: AgentPackage) => (await w.inArea((tx) => ready.needsIn(tx, pkg))).map(({ notAllowed }) => notAllowed?.map(({ id, title }) => [id, title.en]))
  await w.put('to-dos', w.consent({ starts: ['task-finished'] }))
  await w.agree('nora')
  expect([await left(waits('task-finished')), await left(waits('task-finished', 'task-made'))]).toEqual([[], [[['task-made', expect.any(String)]]]])
  expect(await left(waits('nothing-like-it'))).toEqual([[['nothing-like-it', 'nothing-like-it']]])
  await w.put('to-dos', w.consent({ actions: ['find-tasks'] }))
  await w.agree('nora')
  expect(await left(waits('task-finished'))).toEqual([[['task-finished', expect.any(String)]]])
})

test('a connection that leads to another system than the one of the release: nothing of it works, and that is all there is to say', async () => {
  const pkg = tasksPackage('make-task')
  Object.assign(pkg.connections!.connections['to-dos']!, { app: 'google-workspace' })
  await w.agree('nora')
  const need = { connection: 'to-dos', system: 'Todoist', page: TODOIST_PAGE, state: 'ready', rights: [], madeFor: 'Google Workspace' }
  expect(await w.inArea((tx) => ready.needsIn(tx, pkg))).toEqual([need] as never)
  packages = [pkg]
  await ready.tell('finance')
  expect(await troubles()).toEqual([[{ connection: 'to-dos' }, 'The connection "to-dos" leads to Todoist, and a release that works with it was made for Google Workspace, so every step with it fails. An administrator of the area makes a connection to Google Workspace.']])
  Object.assign(pkg.connections!.connections['to-dos']!, { app: 'nobody-knows-it' })
  expect((await w.inArea((tx) => ready.needsIn(tx, pkg)))[0]!.madeFor).toBe('nobody-knows-it')
})

test('the catalogue calls no action of a package that it does not know a need', async () => {
  // no connection of the kind, and one that the area does not have
  expect(await w.inArea((tx) => ready.needsIn(tx, refundsPackage()))).toEqual([])
  await w.sql`delete from connections`
  expect([await needs('make-task'), await ready.list('finance'), await ready.look('finance', 'to-dos')]).toEqual([[], [], null])
})

describe('a key that somebody made over there', () => {
  beforeEach(async () => {
    await w.put('to-dos', { app: 'todoist', sign_in: 'key', made_up: w.apps.url })
    w.secrets['to-dos'] = DEV_TODOIST.personalToken('mia')
  })

  test('whose it is, and that nobody says what it may do', async () => {
    expect(await one()).toMatchObject({ way: 'key', account: null, look: null })
    expect(await ready.look('finance', 'to-dos')).toMatchObject({ way: 'key', account: null, look: { problem: null, account: { name: 'Mia Member' } }, lacks: null })
    expect(await needs('delete-task')).toEqual([])
  })

  test('an app that is installed over there is told from a program with a certificate', async () => {
    await w.put('code', { app: 'github', sign_in: { certificate: { client_id: 'the-app', user: '4711' } }, made_up: w.apps.url })
    await w.put('pages', { app: 'salesforce', sign_in: { certificate: { client_id: 'the-app', user: 'bot@acme.test' } }, fields: { site: 'acme' }, made_up: w.apps.url })
    expect(await Promise.all(['code', 'pages', 'to-dos'].map(async (name) => ((found) => [found.way, found.isInstalled])(await one(name))))).toEqual([['certificate', true], ['certificate', false], ['key', false]])
  })

  test('one that is wrong or missing: the page says so, and so does the need of a release', async () => {
    w.secrets['to-dos'] = 'made-up-wrong'
    expect(await ready.look('finance', 'to-dos')).toMatchObject({ look: { account: null, problem: { code: 'sign_in_needed', message: expect.any(String) } } })
    expect(await needs('find-tasks')).toMatchObject([{ state: 'over' }])
    expect(JSON.stringify(await looks())).not.toContain('made-up-wrong')
    // the system is away: that says nothing about the account
    w.secrets['to-dos'] = DEV_TODOIST.personalToken('mia')
    w.apps.fault({ fault: 'error_500', service: 'todoist', times: 5 })
    expect(await ready.look('finance', 'to-dos')).toMatchObject({ look: { problem: { code: expect.any(String) }, account: null } })
    expect(await needs('find-tasks')).toEqual([])
    w.apps.clearFaults()
    expect(await ready.look('finance', 'to-dos')).toMatchObject({ look: { problem: null } })
  })

  test('the account has another name over there: the next look has it', async () => {
    await ready.look('finance', 'to-dos')
    w.secrets['to-dos'] = DEV_TODOIST.personalToken('eddie')
    expect((await one()).look?.account?.name).toBe('Mia Member')
    expect((await ready.look('finance', 'to-dos'))?.look?.account?.name).toBe('Eddie Editor')
  })
})

describe('what was found out counts only for what holds', () => {
  test('the settings change while the system is asked: nothing is kept of it', async () => {
    await w.agree('nora')
    let meanwhile: () => Promise<unknown> = () => w.put('to-dos', readOnly())
    const slow = open({
      async accountOf(...args) {
        const answer = await w.connectors().accountOf(...args)
        await meanwhile()
        return answer
      },
    })
    expect((await slow.look('finance', 'to-dos'))?.look).toBeNull()
    // another account in between
    meanwhile = async () => {
      w.clock.forward(1_000)
      await w.agree('mia')
    }
    expect((await slow.look('finance', 'to-dos'))?.look).toBeNull()
    // taken back in between
    meanwhile = () => w.access.takeBack('finance', 'to-dos', 'adam')
    expect(await slow.look('finance', 'to-dos')).toMatchObject({ look: null, account: { state: 'taken_back' } })
    // the connection has gone
    await w.agree('mia')
    meanwhile = () => w.sql`delete from connections`
    expect(await slow.look('finance', 'to-dos')).toBeNull()
    expect(await looks()).toEqual([])
  })

  test('another account, and one that is taken back, begin without a look', async () => {
    await w.agree('nora')
    await ready.look('finance', 'to-dos')
    await w.agree('mia')
    expect((await one()).look).toBeNull()
    await ready.look('finance', 'to-dos')
    await w.access.takeBack('finance', 'to-dos', 'olivia')
    expect(await one()).toMatchObject({ look: null, account: { state: 'taken_back' } })
    expect(await needs('find-tasks')).toMatchObject([{ state: 'taken_back' }])
  })
})

describe('the list of the operators', () => {
  test('names what holds up a release in use, with who repairs it, and is empty again when it is repaired', async () => {
    await ready.tell('finance')
    expect(await troubles()).toEqual([])
    packages = [tasksPackage('find-tasks', 'delete-task')]
    await ready.tell('finance')
    expect(await troubles()).toEqual([[{ connection: 'to-dos' }, 'The connection "to-dos": No account of Todoist is connected yet, so every step with it fails. An administrator of the area connects one.']])

    await w.put('to-dos', readOnly())
    await w.agree('nora')
    await w.put('to-dos')
    await ready.look('finance', 'to-dos')
    expect(await troubles()).toEqual([[{ connection: 'to-dos' }, `The connection "to-dos": its account lacks the right "Delete tasks" (data:delete), so the steps that need it fail. An administrator of Todoist gives it here: ${TODOIST_PAGE}`]])
    // the same once more is no second entry
    await ready.tell('finance')
    expect(await troubles()).toHaveLength(1)

    await w.agree('nora')
    await ready.look('finance', 'to-dos')
    expect(await troubles()).toEqual([])
    // it ends over there: the next look finds that
    await w.apps.do('todoist', 'revoke', { person: 'nora' })
    await ready.look('finance', 'to-dos')
    expect((await troubles()).map(([, message]) => message)).toEqual([expect.stringMatching(/The access to Todoist has ended.*connects the account again/)])
    // nothing that is in use needs it any more
    packages = []
    await ready.tell('finance')
    expect(await troubles()).toEqual([])
  })

  test('an agent with an account of its own is held against that one', async () => {
    await w.put('notes', readOnly())
    await w.agree('nora')
    await w.agree('mia', { connection: 'notes' })
    await w.inArea((tx) => putIdentity(tx, { kind: 'agent', package: 'refunds', id: 'refund-agent', sponsor: 'ada', until: '2027-06-30', connections: { 'to-dos': 'notes' }, by: 'olivia', at: w.clock.now() }))
    expect(await needs('make-task')).toEqual([{ connection: 'notes', system: 'Todoist', state: 'ready', rights: [CHANGE], page: TODOIST_PAGE, notAllowed: [{ id: 'make-task', title: { en: 'Make a task', de: 'Eine Aufgabe anlegen' } }] }])
  })
})

describe('the watch looks by itself', () => {
  const asked = () => w.calls.filter((call) => call === 'GET /user').length

  test('once a day at each connection, and not at one that is paused, has no account, or belongs to each person', async () => {
    await w.agree('nora')
    await w.put('notes')
    await w.put('of-each', w.consent({ sign_in: { person: { client_id: DEV_TODOIST.clientId } } }))
    await ready.round('finance')
    expect([asked(), (await one()).look?.account?.name, (await one('notes')).look, await one('of-each')]).toEqual([1, 'Nora Nobody', null, expect.objectContaining({ way: 'person', account: null, look: null })])
    expect(await ready.look('finance', 'of-each')).toBeNull()
    w.clock.forward(23 * HOUR)
    await ready.round('finance')
    expect(asked()).toBe(1)
    w.clock.forward(HOUR)
    await ready.round('finance')
    expect(asked()).toBe(2)
    w.clock.forward(25 * HOUR)
    await w.inArea((tx) => pauseConnection(tx, 'to-dos', w.clock.now()))
    await ready.round('finance')
    expect(asked()).toBe(2)
  })

  test('nothing at all where the area has the part switched off, and one that does not answer holds up no other', async () => {
    await w.agree('nora')
    await w.put('notes')
    await w.agree('mia', { connection: 'notes' })
    await open({ isOn: () => false }).round('finance')
    expect([asked(), await looks()]).toEqual([0, []])
    // the first of the two in the row
    await w.apps.do('todoist', 'revoke', { person: 'mia' })
    await ready.round('finance')
    expect([await one('notes'), (await one()).look?.problem]).toEqual([expect.objectContaining({ account: expect.objectContaining({ state: 'over' }), look: expect.objectContaining({ account: null, problem: expect.objectContaining({ code: 'sign_in_needed' }) }) }), null])
    // and an account that ends between two looks is not one that works, whatever was found the last time
    await w.apps.do('todoist', 'revoke', { person: 'nora' })
    await w.tasks()
    expect(await one()).toMatchObject({ account: { state: 'over' }, look: null })
  })

  test('a program that stops while it looks writes down nothing, and the next one finds out how it stands', async () => {
    await w.agree('nora')
    const stop = new AbortController()
    const cut = open({ accountOf: (...args) => (stop.abort(new Error('The program stops')), w.connectors().accountOf(...args)) })
    await expect(cut.round('finance', stop.signal)).rejects.toThrow('The program stops')
    expect([(await one()).look, await troubles()]).toEqual([null, []])
    await ready.round('finance')
    expect((await one()).look).toMatchObject({ problem: null, account: { name: 'Nora Nobody' } })
  })

  test('a system that is too slow for whoever asks is one that does not answer in time, and nobody reads that something was canceled', async () => {
    await w.agree('nora')
    const slow = open({ accountOf: async (area, name, person, signal) => (await Bun.sleep(30), w.connectors().accountOf(area, name, person, signal)) })
    const { look } = (await slow.look('finance', 'to-dos', AbortSignal.timeout(5)))!
    expect(look?.problem).toEqual({ code: 'timeout', message: expect.stringMatching(/^The system "to-dos" .* in time\.$/) })
  })

  test('two programs at the same moment end with one look and one entry', async () => {
    packages = [tasksPackage('make-task')]
    await Promise.all(Array.from({ length: 5 }, () => open().round('finance')))
    expect(await troubles()).toHaveLength(1)
    await w.agree('nora')
    await Promise.all(Array.from({ length: 5 }, () => open().look('finance', 'to-dos')))
    expect([await troubles(), (await looks()).length]).toEqual([[], 1])
    await w.inArea((tx) => forgetConnectionLook(tx, 'to-dos'))
    expect((await one()).look).toBeNull()
  })
})
