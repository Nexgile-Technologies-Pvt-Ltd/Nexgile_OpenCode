/** The way to a system of the catalogue: the tests that every connector passes, and what only a ready connection has. */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import type { AppFunction, FunctionParts } from '@nexgile/agent-connectors/run'
import { type AppDescription, ASKS_FIRST } from '@nexgile/agent-connectors/schema'
import { LEFT_OUT, SHOWN_FACTS } from '@nexgile/agent-spec/shown-before'
import { ASK_REASONS, type Json, type JsonObject, LEFT_OUT_BECAUSE, SHOWN_KINDS, type ToolCall, type ToolOutcome } from '../../../contracts/index.ts'
import { connectorTests, type ConnectorRig } from '../../../testing/index.ts'
import { closedPort } from '../../http/__tests__/world.ts'
import { failureIn } from '../../http/answer.ts'
import { SignIns } from '../../http/sign-ins/index.ts'
import { meantBy } from '../answer.ts'
import { CallFailure } from '../../failure.ts'
import { exampleSettings } from '@nexgile/agent-connectors/settings'
import { appSettingsProblem, asksNobodyIn, createAppConnector, openApp, rightsLackingIn } from '../index.ts'
import { valuesOf } from '../values.ts'
import { ODD, ODD_FUNCTIONS } from './odd-app.ts'
import { callOf, connectorTo, OddSystem, settingsAt, text } from './system.ts'

const open: OddSystem[] = []
const systemOf = async (...accounts: string[]): Promise<OddSystem> => {
  const system = await OddSystem.open()
  for (const account of accounts) system.accounts.set(`key-of-${account}`, account)
  open.push(system)
  return system
}
afterAll(() => Promise.all(open.map((system) => system.close())))
const done = (outcome: ToolOutcome) => {
  if (outcome.kind !== 'done') throw new Error(`It should be done: ${JSON.stringify(outcome)}`)
  return outcome
}

for (const [write, knowsKeys] of [['make-record', true], ['make-marked', false]] as const) describe(`the shared tests of connectors, with "${write}"`, () => {
  connectorTests(async (): Promise<ConnectorRig> => {
    const system = await OddSystem.open()
    const secret = 'key-of-mia'
    system.accounts.set(secret, 'mia')
    const settings = settingsAt(system.url)
    const connection = { settings, secret }
    const outputSchema: JsonObject = { type: 'object', properties: { id: text, name: text }, required: ['id'] }
    return {
      connector: connectorTo({ odd: connection }),
      read: (id): ToolCall => callOf('read-record', { id }, { outputSchema: { ...outputSchema, required: ['id', 'name'] } }),
      write: (id): ToolCall => callOf(write, { id }, { outputSchema, attemptId: `a-${id}`, key: knowsKeys ? `key-${id}` : null }),
      knowsKeys,
      // a system that knows our key keeps no number of ours that we could ask for
      findsAnswersOnly: knowsKeys,
      foreignOperation: { method: 'GET', path: '/records' },
      records: async () => [...system.records.keys()],
      calls: async () => system.calls.length,
      async fault(kind) {
        settings.made_up = kind === 'not_reachable' ? `http://127.0.0.1:${await closedPort()}` : system.url
        system.fault = kind
      },
      secret,
      close: () => system.close(),
    }
  })
})

test('two hundred calls through two accounts of the same system at once never mix', async () => {
  const system = await systemOf('sales', 'support')
  const connector = connectorTo({ sales: { settings: settingsAt(system.url), secret: 'key-of-sales' }, support: { settings: settingsAt(system.url), secret: 'key-of-support' } })
  const work = Array.from({ length: 200 }, (_, index) => ({ connection: index % 2 === 0 ? 'sales' : 'support', isRead: index % 4 < 2, index }))
  await Promise.all(work.map(async ({ connection, isRead, index }) => {
    const outcome = isRead ? await connector.read(callOf('pages-by-skip', {}, { connection })) : await connector.write(callOf('make-record', { id: `n-${index}` }, { connection, key: `k-${index}` }))
    expect(done(outcome).output).toEqual(isRead ? [{ id: connection }] : { id: `n-${index}` })
    if (!isRead) expect(system.records.get(`n-${index}`)!.by).toBe(connection)
  }))
  expect(system.calls.length).toBe(200)
  expect(system.calls.filter(({ account }) => account === 'sales').length).toBe(100)
})

test('two accounts that sign in as programs get their own tokens, also when both ask at the same moment', async () => {
  const system = await systemOf()
  const as = (client_id: string) => settingsAt(system.url, { sign_in: { program: { client_id } } })
  const connector = connectorTo({ one: { settings: as('client-1'), secret: 's' }, two: { settings: as('client-2'), secret: 's' } })
  await Promise.all(Array.from({ length: 40 }, (_, index) => connector.read(callOf('pages-by-skip', {}, { connection: index % 2 === 0 ? 'one' : 'two' }))))
  expect(system.tokens).toBe(2)
})

describe('what does not leave', () => {
  let system: OddSystem
  beforeEach(async () => { system = await systemOf('mia') })
  const to = (more: JsonObject = {}) => connectorTo({ odd: { settings: settingsAt(system.url, more), secret: 'key-of-mia' } })

  test('a package that means another system, an action or a version that is not there, and one that is not what the package says', async () => {
    const connector = to()
    expect(await connector.read(callOf('read-record', { id: 'r-1' }, {}, { app: 'todoist' }))).toMatchObject({ kind: 'not_sent', code: 'other_connection', message: expect.stringContaining('Odd Records') })
    expect(await connector.read(callOf('fly', {}))).toMatchObject({ kind: 'not_sent', code: 'no_action' })
    expect(await connector.read(callOf('read-record', { id: 'r-1' }, {}, { version: '9' }))).toMatchObject({ kind: 'not_sent', code: 'no_action' })
    expect(await connector.read(callOf('delete-record', { id: 'r-1' }))).toMatchObject({ kind: 'not_sent', code: 'bad_operation' })
    expect(await connector.write(callOf('read-record', { id: 'r-1' }))).toMatchObject({ kind: 'not_sent', code: 'bad_operation' })
    expect(system.calls).toEqual([])
  })

  test('an action that the area does not allow', async () => {
    const connector = to({ actions: ['read-record'] })
    expect(await connector.write(callOf('make-record', { id: 'r-2' }))).toMatchObject({ kind: 'not_sent', code: 'action_not_allowed' })
    expect((await connector.read(callOf('read-record', { id: 'r-1' }))).kind).toBe('done')
    expect(system.calls.length).toBe(1)
  })

  test('a mail to an address that no administrator has allowed, however it is written', async () => {
    const mail = (to: string[], more: JsonObject = {}) => callOf('send-mail', { to, ...more })
    expect(await to().write(mail(['mia@acme.test']))).toMatchObject({ kind: 'not_sent', code: 'value_not_allowed', message: expect.stringContaining('"only"') })
    const connector = to({ only: { 'send-mail': { to: ['acme.test', '@Globex.test'], project: ['p-1', 'p-2'] } } })
    const refused = ['eve@evil.test', 'mia@acme.test.evil.test', 'mia@sub.acme.test', 'mia@acme.test, eve@evil.test', 'Mia <eve@evil.test>', 'mia@acme.test@evil.test', '"mia@acme.test"@evil.test', 'mia', '', 'mia@acme.test\neve@evil.test', 'mia@acme.test;eve@evil.test', 'mia(eve@evil.test)@acme.test', 'mia@аcme.test']
    for (const address of refused) expect({ address, ...(await connector.write(mail(['gus@globex.test', address], { project: 'p-1' }))) }).toMatchObject({ address, kind: 'not_sent', code: 'value_not_allowed' })
    for (const project of ['p-3', 'P-1', '']) expect(await connector.write(mail(['mia@acme.test'], { project }))).toMatchObject({ kind: 'not_sent', code: 'value_not_allowed' })
    // without a project the system would take one of its own
    expect(await connector.write(mail(['mia@acme.test']))).toMatchObject({ kind: 'not_sent', code: 'value_not_allowed' })
    expect(system.calls).toEqual([])
    await connector.write(mail(['Mia.Member+x@ACME.test', 'gus@globex.test'], { project: 'p-2' }))
    expect(system.calls.length).toBe(1)
  })

  describe('a value that lies in one of the list', () => {
    const NESTED = { ...ODD, actions: { ...ODD.actions, 'send-mail': { ...ODD.actions['send-mail']!, bounds: { project: { of: 'values' as const, within: 'above' } } } } }
    /** Below "p-1" lies "p-1-a", and below that "p-1-a-x". "gone" is not there any more. */
    const nested = (above?: (value: string) => Promise<string[]>) => {
      const asked: string[] = []
      const places = { odd: { above: async (value: string) => { asked.push(value); return above ? above(value) : value.startsWith('p-1-a') ? ['p-1-a', 'p-1'] : [] } } }
      return { asked, connector: connectorTo({ odd: { settings: settingsAt(system.url, { only: { 'send-mail': { project: ['p-1'] } } }), secret: 'key-of-mia' } }, { apps: { odd: NESTED }, places }) }
    }
    const mail = (project: string, more: JsonObject = {}) => callOf('send-mail', { to: ['mia@acme.test'], project }, more)
    test('may go, and the system is asked for it anew each time', async () => {
      const { asked, connector } = nested()
      for (const project of ['p-1', 'p-1-a', 'p-1-a-x', 'p-1-a']) expect([project, await connector.write(mail(project))]).not.toMatchObject([project, { kind: 'not_sent' }])
      expect(system.calls.length).toBe(4)
      // what is on the list needs no question
      expect(asked).toEqual(['p-1-a', 'p-1-a-x', 'p-1-a'])
    })
    test('any other one may not, and nothing is sent', async () => {
      const { asked, connector } = nested()
      expect(await connector.write(mail('p-2'))).toMatchObject({ kind: 'not_sent', code: 'value_not_allowed' })
      // whatever else is wrong is said without a question
      expect(await connector.write(callOf('send-mail', { to: 'mia', project: 'p-3' }))).toMatchObject({ kind: 'not_sent', code: 'bad_input' })
      expect([asked, system.calls]).toEqual([['p-2'], []])
    })
    test('is no way around the list when the system does not say where it lies', async () => {
      const away = nested(async () => { throw new CallFailure('not_known', 'server_error', 'The system failed.', true) })
      expect((await away.connector.write(mail('p-1-a'))).kind).toBe('not_sent')
      const gone = nested(async () => { throw new CallFailure('refused', 'not_found', 'There is no such project.') })
      expect(await gone.connector.write(mail('p-1-a'))).toMatchObject({ kind: 'not_sent', code: 'value_not_allowed' })
      const unknown = connectorTo({ odd: { settings: settingsAt(system.url, { only: { 'send-mail': { project: ['p-1'] } } }), secret: 'key-of-mia' } }, { apps: { odd: NESTED }, places: {} })
      expect(await unknown.write(mail('p-1-a'))).toMatchObject({ kind: 'not_sent', code: 'no_action' })
      expect(system.calls).toEqual([])
    })
    test('that is gone by the doing of an earlier try is let through again, so that the end is seen', async () => {
      const { connector } = nested(async () => { throw new CallFailure('refused', 'not_found', 'There is no such project.') })
      const memory = { known: { begun: true }, write: async () => {} } as unknown as JsonObject
      await connector.write(mail('p-1-a', { memory }))
      expect(system.calls.length).toBe(1)
    })
  })

  test('an input that does not fit, with the field and what is possible, and never its value', async () => {
    const connector = to()
    const bad = async (input: JsonObject) => ((await connector.write(callOf('make-record', input))) as { message: string }).message
    expect(await bad({ id: 'r-2', name: 'x'.repeat(101) })).toBe('"make-record" does not take this input: "name" has a value that is not possible there. It can have at most 100 characters.')
    expect(await bad({ id: 'r-2', state: 'secret-state' })).toBe('"make-record" does not take this input: "state" has to be one of "open", "closed".')
    expect(await bad({ id: 'r-2', amount: '12.123456789' })).not.toContain('12.123')
    expect(await connector.read(callOf('pages-by-header', {}))).toMatchObject({ kind: 'refused', code: 'bad_input', message: expect.stringContaining('"text" is empty') })
    expect(system.calls).toEqual([])
  })
})

test('the values of the package go in, and what the input has by the same name', async () => {
  const system = await systemOf('mia')
  const connector = connectorTo({ odd: { settings: settingsAt(system.url), secret: 'key-of-mia' } })
  const outcome = await connector.write(callOf('make-record', { invoice: 'i-7', amount: 12.5 }, { key: 'k' }, { values: { id: 'new-${input.invoice}', state: 'closed' } }))
  expect(done(outcome).output).toEqual({ id: 'new-i-7' })
  // an amount that the gateway made a number is an amount again, and goes as this system takes it
  expect(JSON.parse(system.calls[0]!.body)).toEqual({ id: 'new-i-7', amount: 12.5, state: 2 })
})

describe('rights', () => {
  const programme = async (scope: string | null, more: JsonObject = {}) => {
    const system = await systemOf()
    system.scope = scope
    return { system, connector: connectorTo({ odd: { settings: settingsAt(system.url, { sign_in: { program: { client_id: 'c' } }, only: { 'send-mail': { to: ['acme.test'] } }, ...more }), secret: 's' } }) }
  }

  const lackingOf = (granted: string | null, more: JsonObject = {}) => rightsLackingIn(openApp({ ...settingsAt('http://127.0.0.1:1'), ...more }, { odd: ODD })!, granted)

  test('one that the account does not have is named before anything leaves, with where to get it', async () => {
    const { system, connector } = await programme('Records.Read openid')
    expect((await connector.read(callOf('read-record', { id: 'r-1' }))).kind).toBe('done')
    const calls = system.calls.length
    expect(await connector.write(callOf('send-mail', { to: ['mia@acme.test'] }))).toEqual({
      kind: 'not_sent', code: 'right_missing',
      message: 'The account of the connection "odd" may not do this in Odd Records. It needs the rights "Read and change records" (records.write) and "Send mail" (mail.send). An administrator of Odd Records gives it here: https://admin.odd.example.test/rights',
    })
    expect(system.calls.length).toBe(calls)
    expect(await connector.account('office', 'odd', null)).toEqual({ ok: true, id: 'client_credentials', name: 'Account client_credentials', granted: 'Records.Read openid' })
    expect(lackingOf('Records.Read openid')).toEqual({ system: 'Odd Records', rights: [{ right: 'mail.send', title: ODD.rights['mail.send']!.title }, { right: 'records.write', title: ODD.rights['records.write']!.title }], page: 'https://admin.odd.example.test/rights' })
  })

  test('a larger right has the smaller ones in it, and a service that says nothing is asked', async () => {
    for (const scope of ['records.all', null]) {
      const { system, connector } = await programme(scope)
      expect((await connector.write(callOf('make-record', { id: 'r-2' }, { key: 'k' }))).kind).toBe('done')
      expect(await connector.account('office', 'odd', null)).toMatchObject({ ok: true, granted: scope })
      expect(lackingOf(scope, { actions: ['make-record'] })).toBeNull()
      expect(system.records.size).toBe(2)
    }
  })

  test('only the rights of the allowed actions are missing, and only they are asked for', async () => {
    expect(lackingOf('records.read', { actions: ['read-record', 'make-record'] })?.rights.map(({ right }) => right)).toEqual(['records.write'])
    expect(lackingOf('records.read', { actions: ['read-record'] })).toBeNull()
    const scopeOf = (actions?: string[], way = 'person') => (openApp({ ...settingsAt('http://127.0.0.1:1'), sign_in: { [way]: { client_id: 'c' } }, ...(actions && { actions }) }, { odd: ODD })!.sign_in as Record<string, { scope: string }>)[way]!.scope
    expect(scopeOf(['read-record'])).toBe('offline records.read')
    expect(scopeOf(['read-record', 'make-record'])).toBe('offline records.write')
    expect(scopeOf()).toBe('offline mail.send records.write')
    expect(scopeOf([])).toBe('offline')
    // what begins work is named by itself
    const startsOf = (starts?: string[], actions?: string[]) => [...(openApp({ ...settingsAt('http://127.0.0.1:1'), ...(starts && { starts }), ...(actions && { actions }) }, { odd: ODD })!.allowed.starts ?? ['all'])]
    expect([startsOf(), startsOf([]), startsOf(['mail-came']), startsOf(undefined, ['read-record']), startsOf(['mail-came'], [])]).toEqual([['all'], [], ['mail-came'], [], ['mail-came']])
    expect(lackingOf('records.read', { actions: ['read-record'], starts: ['mail-came'] })?.rights.map(({ right }) => right)).toEqual(['mail.send'])
    expect(scopeOf(['read-record'], 'area')).toBe('offline records.read')
  })
})

test('with the account of a person: their own token, renewed once, and never the one of the connection', async () => {
  const system = await systemOf('mia')
  const settings = settingsAt(system.url, { sign_in: { person: { client_id: 'c' } } })
  let renewed = 0
  const connector = connectorTo({ odd: { settings, secret: 'old', scope: 'records.read', async renew() { renewed++; return 'key-of-mia' } } })
  expect(done(await connector.read(callOf('pages-by-skip', {}, { forPerson: 'person-1' }))).output).toEqual([{ id: 'mia' }])
  expect(renewed).toBe(1)
  expect(await connector.read(callOf('pages-by-skip'))).toMatchObject({ kind: 'not_sent', code: 'bad_connection' })
  expect(await connector.write(callOf('make-record', { id: 'r-2' }, { forPerson: 'person-1' }))).toMatchObject({ kind: 'not_sent', code: 'right_missing' })
  const ofAll = connectorTo({ odd: { settings: settingsAt(system.url), secret: 'key-of-mia' } })
  expect(await ofAll.read(callOf('pages-by-skip', {}, { forPerson: 'person-1' }))).toMatchObject({ kind: 'not_sent', code: 'bad_connection' })
})

test('a change is refused when somebody else was faster, and only a change that carries the version is about the same record', async () => {
  const system = await systemOf('mia')
  const connector = connectorTo({ odd: { settings: settingsAt(system.url), secret: 'key-of-mia' } })
  const read = callOf('read-record', { id: 'r-1' })
  const { version } = done(await connector.read(read))
  expect(version).toBe('v-1')
  const change = callOf('change-record', { id: 'r-1', name: 'New' }, { expectVersion: version })
  const same = (one: ToolCall, other: ToolCall) => connector.isSameRecord!(one, other)
  expect(same(read, change)).toBeTrue()
  expect(same(callOf('read-record', { id: 'r-2' }), change)).toBeFalse()
  expect(same(callOf('read-record', { number: 'r-1' }, {}, { values: { id: '${input.number}' } }), change)).toBeTrue()
  expect(same(callOf('pages-by-skip'), change)).toBeFalse()
  expect(same(read, callOf('delete-record', { id: 'r-1' }))).toBeFalse()
  expect(same({ ...read, operation: { method: 'GET', path: '/' } }, change)).toBeFalse()
  expect(same(callOf('read-record', {}), change)).toBeFalse()
  expect((await connector.write(change)).kind).toBe('done')
  expect(await connector.write(change)).toMatchObject({ kind: 'refused', code: 'version_changed' })
  expect(system.records.get('r-1')!.name).toBe('New')
})

test('a release that names an older version of an action gets that one', async () => {
  const system = await systemOf('mia')
  await connectorTo({ odd: { settings: settingsAt(system.url), secret: 'key-of-mia' } }).write(callOf('delete-record', { id: 'r-1' }, {}, { version: '2' }))
  expect(system.calls.map(({ method, path }) => `${method} ${path}`)).toEqual(['POST /api/v2/records/r-1/delete'])
})

test('why a person says yes first is known without asking the system, by the names of the action and not by those of the package', () => {
  const { asksFirst } = connectorTo({})
  const why = (input: JsonObject, more: JsonObject = {}, action = 'send-mail') => asksFirst!({ ...callOf(action, input, {}, more), input })
  expect(why({ to: ['mia@acme.test', 'ben@acme.test'] })).toEqual(['many'])
  expect(why({ to: ['mia@acme.test'] })).toEqual([])
  expect(why({ all: ['mia@acme.test', 'ben@acme.test'] }, { values: { to: '${input.all}' } })).toEqual(['many'])
  // a package that writes the receivers down itself does not get around it
  expect(why({}, { values: { to: ['mia@acme.test', 'ben@acme.test'] } })).toEqual(['many'])
  // what cannot be sent is told by the call, and an action of another kind has no reason
  expect([why({}), why({ to: 'mia@acme.test' }), why({ id: 'r-1' }, {}, 'delete-record'), why({}, { version: '9' })]).toEqual([[], [], [], []])
  expect(asksFirst!({ operation: { app: 'other', action: 'send-mail', version: '1' }, input: {} })).toEqual([])
})

test('who gets something is known by the fields of the system, whatever the package calls them, and no system is asked', () => {
  const { getsIt } = createAppConnector({ connectionOf: () => Promise.reject(new Error('Nobody asks a system.')) })
  const who = (app: string, action: string, version: string, input: JsonObject, values?: JsonObject) => getsIt!({ operation: { app, action, version, ...(values && { values }) }, input })
  const mail = { subject: 'Lamps', text: 'Here.' }
  expect(who('google-workspace', 'send-mail', '2', { ...mail, to: ['Anna@Shop.test'], cc: ['bo@harbour.test'] })).toEqual(['anna@shop.test', 'bo@harbour.test'])
  expect(who('google-workspace', 'send-mail', '2', { ...mail, customers: ['anna@shop.test'] }, { to: '${input.customers}', cc: ['tax@office.test'] })).toEqual(['anna@shop.test', 'tax@office.test'])
  // a record with an address in it is sent to nobody, and what does not fit is told by the call
  expect([who('hubspot', 'make-contact', '1', { mail: 'anna@shop.test' }), who('google-workspace', 'send-mail', '99', mail), who('nowhere', 'send-mail', '1', mail)]).toEqual([null, null, null])
})

test('the catalogue, the approvals and the pages know the same reasons and facts', () => {
  expect([...ASK_REASONS]).toEqual([...ASKS_FIRST])
  expect([...LEFT_OUT_BECAUSE]).toEqual([...LEFT_OUT])
  expect([...SHOWN_KINDS]).toEqual([...SHOWN_FACTS])
})

test('only the settings of the area let it go without a yes', () => {
  expect(asksNobodyIn({ asks_nobody: ['send-mail'] }, { action: 'send-mail' })).toBeTrue()
  for (const settings of [{}, { asks_nobody: ['delete-record'] }, { asks_nobody: 'send-mail' }, { asks_nobody: null }]) expect(asksNobodyIn(settings, { action: 'send-mail' })).toBeFalse()
})

test('settings that are wrong say where and what is right', () => {
  const problem = (more: JsonObject) => appSettingsProblem({ ...settingsAt('http://127.0.0.1:1'), ...more }, { odd: ODD })
  expect(problem({})).toBeNull()
  expect(problem({ app: 'nothing' })).toBe('"app": The catalogue here has no system "nothing". There is "odd".')
  expect(problem({ sign_in: 'nobody' })).toStartWith('"sign_in": Say how the Runtime signs in: key,')
  // that nobody signs in is a way too, and not the one of a system that knows accounts
  expect(problem({ sign_in: 'none' })).toStartWith('"sign_in": Odd Records does not sign in like this. It takes key or')
  expect(problem({ fields: { mail: 'mia@acme.test' } })).toBe('"fields.site": is missing: Name of the site, such as "acme".')
  for (const site of ['evil.test/', 'a.evil.test#', 'a b', 'a@evil.test', '-a', 'a:1', '..', 'a%2f']) expect(problem({ fields: { site, mail: 'mia@acme.test' } })).toStartWith('"fields.site": is not in the form')
  expect(problem({ fields: { site: 'acme', mail: 'mia@acme.test', more: 'x' } })).toStartWith('"fields.more": Odd Records has no such field.')
  expect(problem({ actions: ['read-record', 'fly'] })).toStartWith('"actions.1": Odd Records has no action "fly".')
  const lacks = { ...ODD, not_here: { 'print-record': { en: 'Records are printed in the browser.', de: 'Im Browser.' } } }
  expect(appSettingsProblem({ ...settingsAt('http://127.0.0.1:1'), actions: ['print-record'] }, { odd: lacks })).toBe('"actions.0": Odd Records does not offer "print-record" to a program. Records are printed in the browser.')
  expect(problem({ only: { 'send-mail': { text: ['x'] } } })).toBe('"only.send-mail.text": Nobody can hold "text" of "send-mail" to a list. That is possible for "to", "project".')
  expect(problem({ asks_nobody: ['send-mail'] })).toBeNull()
  expect(problem({ asks_nobody: ['send-mail', 'delete-record'] })).toBe('"asks_nobody.1": Nobody is asked before "delete-record" anyway, unless a package says so.')
  expect(problem({ asks_nobody: ['fly'] })).toBe('"asks_nobody.0": Odd Records has no action "fly".')
  // what nobody can bring back waits for a second person, whatever an administrator writes
  const forever: AppDescription = { ...ODD, actions: { ...ODD.actions, 'delete-record': { ...ODD.actions['delete-record']!, asks_first: [{ because: 'for_good' }] } } }
  expect(appSettingsProblem({ ...settingsAt('http://127.0.0.1:1'), asks_nobody: ['send-mail', 'delete-record'] }, { odd: forever })).toBe('"asks_nobody.1": Nobody can ever bring back what "delete-record" does, so a second person always decides.')
  expect(problem({ only: { fly: {} } })).toBe('"only.fly": Odd Records has no action and no start "fly".')
  expect(problem({ only: { 'record-changed': { state: ['open'] } } })).toBeNull()
  expect(problem({ only: { 'record-changed': { id: ['r-1'] } } })).toBe('"only.record-changed.id": Nobody can hold "id" of "record-changed" to a list. That is possible for "state".')
  expect(problem({ only: { 'mail-came': { id: ['r-1'] } } })).toBe('"only.mail-came.id": Nobody can hold "id" of "mail-came" to a list.')
  expect(problem({ starts: ['record-changed', 'fly'] })).toStartWith('"starts.1": Odd Records has no start "fly".')
  expect(problem({ made_up: 'http://fakes.example.test:4154' })).toStartWith('"made_up": This address is not encrypted.')
  expect(problem({ url: 'https://evil.test' })).not.toBeNull()
  // a system that signs in in one way only says which
  const { consent: _, program: __, ...key } = ODD.sign_in
  expect(appSettingsProblem({ ...settingsAt('http://127.0.0.1:1'), sign_in: { person: { client_id: 'c' } } }, { odd: { ...ODD, sign_in: key } })).toBe('"sign_in": Odd Records does not sign in like this. It takes key.')
})

test('null empties a field that may be null, wherever the call takes it from, and says nothing about any other one', () => {
  const schema = { type: 'object', properties: { id: { type: 'string' }, note: { type: 'string', nullable: true }, name: { type: 'string' } }, required: ['id'] } as const
  const valued = (input: JsonObject, values?: JsonObject) => valuesOf({ action: 'change', ...(values && { values }) }, { input: schema as never }, { input }, (message) => new CallFailure('not_sent', 'bad_input', message))
  expect(valued({ id: 'r-1', note: null })).toEqual({ id: 'r-1', note: null })
  expect(valued({ id: 'r-1' })).toEqual({ id: 'r-1' })
  expect(valued({ id: 'r-1', name: null })).toEqual({ id: 'r-1' })
  expect(valued({ id: 'r-1', answer: { note: null } }, { note: '${input.answer.note}' })).toEqual({ id: 'r-1', note: null })
  // nobody has said that it is empty
  for (const input of [{ id: 'r-1' }, { id: 'r-1', answer: null }, { id: 'r-1', answer: {} }] as JsonObject[]) expect(valued(input, { note: '${input.answer.note}' })).toEqual({ id: 'r-1' })
})

test('a setting that is the whole host may have a port and a path, and nothing that leads elsewhere', () => {
  const app = { ...ODD, addresses: { api: 'https://${settings.site}/rest', files: 'https://${settings.site}' }, sign_in: { key: ODD.sign_in.key! }, settings: { ...ODD.settings!, site: { ...ODD.settings!.site!, pattern: '^.*$' } } }
  const problem = (site: string, more: Partial<typeof app> = {}) => appSettingsProblem({ ...settingsAt('http://127.0.0.1:1'), sign_in: 'key', fields: { site, mail: 'mia@acme.test' } }, { odd: { ...app, ...more } })
  for (const site of ['jira.acme.test', 'jira.acme.test:8443', 'tools.acme.test/jira', 'tools.acme.test:8443/a/b.c']) expect({ site, problem: problem(site) }).toEqual({ site, problem: null })
  for (const site of ['a@evil.test', 'evil.test/?', 'evil.test#', 'a b', 'a.test/..', 'a.test/../b', 'a.test/./b', 'a.test//b', 'a.test/', 'a.test:x', 'a.test:123456', 'a.test/%2e%2e', 'a.test\\b', '.', '-a.test']) expect({ site, problem: problem(site) }).toEqual({ site, problem: expect.stringContaining('is not in the form') as never })
  // a part of a host stays a part
  for (const files of ['https://files.${settings.site}', 'https://${settings.site}.test', 'https://odd.test/${settings.site}', 'https://${settings.site}/${settings.site}']) expect(problem('jira.acme.test/a', { addresses: { ...app.addresses, files } })).toContain('is not in the form')
})

test('a key can stand in a header with a setting beside it, and cannot get out of its place there', async () => {
  const key = { ...ODD.sign_in.key!, as: { header: 'Authorization', with: 'OAuth mail="${settings.mail}", token="${key}"' } }
  const { sign_in } = openApp({ app: 'odd', sign_in: 'key', fields: { site: 'acme', mail: 'mia@acme.test' } }, { odd: { ...ODD, sign_in: { key } } })!
  const sent = async (secret: string) => (await new SignIns(fetch, () => new Date()).of({ settings: { url: 'https://acme.odd.example.test', sign_in }, secret }, { connection: 'odd', forPerson: null }, 'the Odd System', () => {})())!
  const { signed, secrets } = await sent('made-up-key')
  expect([signed({ method: 'GET', url: 'https://acme.odd.example.test', headers: new Headers(), body: null }, new Date(), () => {}).headers.get('authorization'), secrets]).toEqual(['OAuth mail="mia@acme.test", token="made-up-key"', ['made-up-key']])
  await expect(sent('x", mail="olivia@acme.test')).rejects.toMatchObject({ code: 'bad_secret' })
})

test('a setting that only stands beside a key is asked for with a key, and not with another way to sign in', () => {
  const app = { ...ODD, settings: { ...ODD.settings, app_key: { title: { en: 'Key of your app', de: 'Schlüssel Ihrer App' }, example: 'app-1', optional: true as const } }, sign_in: { ...ODD.sign_in, key: { ...ODD.sign_in.key!, as: { header: 'Authorization', with: 'OAuth app="${settings.app_key}", token="${key}"' } } } }
  const problem = (sign_in: object, more: Record<string, string> = {}) => appSettingsProblem({ ...settingsAt('http://127.0.0.1:1'), sign_in, fields: { site: 'acme', mail: 'mia@acme.test', ...more } }, { odd: app })
  expect(problem('key' as unknown as object)).toContain('is missing: Key of your app, such as "app-1".')
  expect([problem('key' as unknown as object, { app_key: 'app-2' }), problem({ person: { client_id: 'c' } })]).toEqual([null, null])
  expect([exampleSettings(app, 'key').fields, exampleSettings(app, 'person').fields]).toEqual([expect.objectContaining({ app_key: 'app-1' }), expect.not.objectContaining({ app_key: 'app-1' })])
})

test('a function can take only some codes of a status, for a system that says every no with the same one', async () => {
  let said = ''
  const taken: unknown[] = []
  const service = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => Response.json({ error_summary: said }, { status: 409 }) })
  const functions = { odd: { ...ODD_FUNCTIONS.odd, 'read-old-paper': async ({ ask }: FunctionParts) => { taken.push((await ask({ method: 'GET', path: '/x' }, {}, { takes: [409], only: ['not_found', 'conflict'] })).value); return { paper: null } } } }
  const app = { ...ODD, refusals: { code: 'error_summary', between: '/', codes: { not_found: 'not_found' as const, no_permission: 'not_allowed' as const } } }
  const asking = async (code: string) => {
    said = code
    return connectorTo({ odd: { settings: settingsAt(service.url.origin), secret: 'key-of-mia' } }, { functions, apps: { odd: app } }).read(callOf('read-old-paper', { id: 'p-1' }))
  }
  for (const code of ['path/not_found/..', 'path/conflict/file/']) await asking(code)
  expect(taken).toEqual([{ error_summary: 'path/not_found/..' }, { error_summary: 'path/conflict/file/' }])
  expect(await asking('path/no_permission/')).toMatchObject({ kind: 'refused', code: 'not_allowed' })
  expect(await asking('path/other/')).toMatchObject({ kind: 'refused' })
  expect(taken.length).toBe(2)
  await service.stop(true)
})
test('a function that takes a status as an answer does not get the refusals that only say "later" with it', async () => {
  let said = ''
  const taken: unknown[] = []
  const service = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => Response.json([{ code: said, message: 'Words of it' }], { status: 409 }) })
  const functions = { odd: { ...ODD_FUNCTIONS.odd, 'read-old-paper': async ({ ask }: FunctionParts) => { taken.push((await ask({ method: 'GET', path: '/x' }, {}, { takes: [409] })).value); return { paper: null } } } }
  const app = { ...ODD, refusals: { ...ODD.refusals!, codes: { ...ODD.refusals!.codes, RUNNING: 'still_running' as const, OUT: 'sign_in_needed' as const } } }
  const asking = async (code: string) => {
    said = code
    return connectorTo({ odd: { settings: settingsAt(service.url.origin), secret: 'key-of-mia' } }, { functions, apps: { odd: app } }).read(callOf('read-old-paper', { id: 'p-1' }))
  }
  // what is said of the record is an answer, and so is a code that nobody knows
  for (const code of ['LOCKED', 'STALE', 'OTHER']) await asking(code)
  expect(taken).toEqual(['LOCKED', 'STALE', 'OTHER'].map((code) => [{ code, message: 'Words of it' }]))
  expect(await asking('HURRY')).toMatchObject({ kind: 'refused', code: 'too_many_calls', message: expect.stringContaining('Words of it') })
  expect(await asking('SPENT')).toMatchObject({ kind: 'refused', code: 'day_used_up' })
  expect(await asking('OUT')).toMatchObject({ kind: 'refused', code: 'sign_in_needed' })
  expect(await asking('RUNNING')).toMatchObject({ kind: 'not_known' })
  expect(taken.length).toBe(3)
  await service.stop(true)
})

test('a program says for which company it asks, and only a program has to know it', async () => {
  const company = { title: { en: 'Number of your company', de: 'Nummer Ihrer Firma' }, example: '4711', pattern: '^[0-9]+$', optional: true as const }
  const app = { ...ODD, settings: { ...ODD.settings, company }, sign_in: { ...ODD.sign_in, program: { ...ODD.sign_in.program!, extra: { subject_type: 'company', subject_id: '${settings.company}', grant_type: 'password' } } } }
  const program = { program: { client_id: 'c' } }
  const settings = (sign_in: object, more: Record<string, string> = {}) => ({ ...settingsAt('http://127.0.0.1:1'), sign_in, fields: { site: 'acme', mail: 'mia@acme.test', ...more } })
  const problem = (sign_in: object, more?: Record<string, string>) => appSettingsProblem(settings(sign_in, more), { odd: app })
  expect(problem(program)).toContain('is missing: Number of your company, such as "4711".')
  expect(problem(program, { company: '47&scope=all' })).toContain('is not in the form that')
  expect([problem(program, { company: '4712' }), problem('key' as unknown as object), problem({ person: { client_id: 'c' } })]).toEqual([null, null, null])
  expect([exampleSettings(app, 'program').fields, exampleSettings(app, 'key').fields]).toEqual([expect.objectContaining({ company: '4711' }), expect.not.objectContaining({ company: '4711' })])
  const asked: Record<string, string>[] = []
  const service = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: async (request) => { asked.push(Object.fromEntries(new URLSearchParams(await request.text()))); return Response.json({ access_token: 'token-1', expires_in: 3600 }) } })
  const { sign_in } = openApp({ app: 'odd', sign_in: { program: { client_id: 'c' } }, fields: { site: 'acme', mail: 'mia@acme.test', company: '4712' }, made_up: `http://127.0.0.1:${service.port}` }, { odd: app })!
  await (await new SignIns(fetch, () => new Date()).of({ settings: { url: 'https://acme.odd.example.test', sign_in }, secret: 's' }, { connection: 'odd', forPerson: null }, 'the Odd System', () => {}))()
  await service.stop(true)
  // what the description adds never takes the place of what the way to sign in says itself
  expect(asked).toEqual([expect.objectContaining({ grant_type: 'client_credentials', subject_type: 'company', subject_id: '4712' })])
})

test('a function hears whose account it is without asking again, and another key is another account', async () => {
  const system = await systemOf('mia', 'eddie')
  let [secret, mail, time] = ['key-of-mia', 'mia@acme.test', Date.parse('2027-03-30T11:00:00Z')]
  const heard: string[] = []
  const lookInside: AppFunction = async ({ me }) => {
    heard.push(await me(), await me())
    return { id: 'r-1', name: 'x', note: 'x' }
  }
  const connector = connectorTo({ get odd() { return { settings: { ...settingsAt(system.url), fields: { site: 'acme', mail } }, secret } } }, { functions: { odd: { 'look-inside': lookInside } }, now: () => new Date(time) })
  const read = async () => {
    done(await connector.read(callOf('look-inside', { id: 'r-1' })))
    return system.calls.map(({ account, path }) => `${account} ${path}`)
  }
  await read()
  expect(await read()).toEqual(['mia /api/v2/me'])
  expect(heard).toEqual(['mia', 'mia', 'mia', 'mia'])
  secret = 'key-of-eddie'
  expect(await read()).toEqual(['mia /api/v2/me', 'eddie /api/v2/me'])
  // the same key with other settings can be another account
  mail = 'mia@globex.test'
  expect(await read()).toHaveLength(3)
  time += 60 * 60_000
  await read()
  expect(await read()).toHaveLength(4)
})

test('a system that refuses with a line of text is heard, and its words can say what it means', async () => {
  const refusals = { code: ['code'], codes: {}, unless: [{ status: 401, says: 'permission requested', means: 'not_allowed' as const }] }
  const of = async (text: string, type = 'text/plain') => failureIn(new Response(text, { status: 401, headers: { 'content-type': type } }), 'Odd Records', new Date(), ['s3cret'], (answer, status) => meantBy(answer, status, refusals))
  expect(await of('unauthorized card permission requested')).toMatchObject({ code: 'not_allowed', message: expect.stringContaining('unauthorized card permission requested') })
  expect(await of('invalid key')).toMatchObject({ code: 'sign_in_needed', message: expect.stringContaining('invalid key') })
  // a secret that comes back is not repeated, and a page is no line of text
  expect((await of('invalid token s3cret'))!.message).not.toContain('s3cret')
  expect(await of('permission requested', 'text/html')).toMatchObject({ code: 'sign_in_needed' })
})

test('without a made-up copy, every address is the one of the vendor', () => {
  const { url, sign_in, hosts, at_once } = openApp({ app: 'odd', sign_in: { program: { client_id: 'c' } }, fields: { site: 'acme', mail: 'mia@acme.test' } }, { odd: ODD })!
  expect(url).toBe('https://acme.odd.example.test/api/v2')
  expect(sign_in).toEqual({ oauth: { token_url: 'https://login.odd.example.test/token', client_id: 'c', scope: 'records.all', audience: 'odd' } })
  // a program that says itself what it wants asks for the rights of what the area allows, each once
  const { program } = ODD.sign_in
  const asks = (scope?: string) => openApp({ app: 'odd', sign_in: { program: { client_id: 'c' } }, actions: ['read-record', 'delete-record'], fields: { site: 'acme', mail: 'mia@acme.test' } }, { odd: { ...ODD, sign_in: { program: { ...program!, scope, asks_rights: true } } } })!.sign_in
  expect(asks()).toMatchObject({ oauth: { scope: 'records.write' } })
  expect(asks('records.read')).toMatchObject({ oauth: { scope: 'records.read records.write' } })
  // one right for all, that is named after the site of the company
  const scope = 'https://${settings.site}.odd.example.test/use offline_access'
  const signedIn = (sign_in: object) => openApp({ app: 'odd', sign_in, fields: { site: 'acme', mail: 'mia@acme.test' } }, { odd: { ...ODD, sign_in: { program: { ...program!, scope }, consent: { ...ODD.sign_in.consent!, scope } } } })!.sign_in
  for (const way of ['program', 'person']) expect(JSON.stringify(signedIn({ [way]: { client_id: 'c' } }))).toContain('"scope":"https://acme.odd.example.test/use offline_access"')
  // a service that gives the rights to the program itself, takes no form and knows nothing of PKCE. What such an access may do is known to nobody
  const consent = { ...ODD.sign_in.consent!, asks_in: 'json' as const, pkce: false as const, told_in: 'nowhere' as const }
  const agreedTo = (more: object) => openApp({ app: 'odd', sign_in: { person: { client_id: 'c' } }, fields: { site: 'acme', mail: 'mia@acme.test' } }, { odd: { ...ODD, sign_in: { consent: { ...consent, ...more } } } })!.sign_in as { person: JsonObject }
  const { person } = agreedTo({ asks_rights: false, always: [] })
  expect(person).toMatchObject({ asksInJson: true, knowsNoPkce: true, saysNoRights: true, asksOtherwise: true })
  expect(person).not.toHaveProperty('scope')
  // the page has a word of its own for all of it, and else the rights that were asked for are what the access may do
  expect(agreedTo({ scope: 'all' }).person).toMatchObject({ scope: 'all', asksOtherwise: true })
  expect(agreedTo({}).person).not.toHaveProperty('asksOtherwise')
  // one that has no refresh token, puts its answer elsewhere and has another word for the rights
  const renews_itself = { change: { url: 'https://${settings.site}.odd.example.test/long', grant: 'to_long' }, renew: { url: 'https://login.odd.example.test/again', grant: 'again' }, after: '1d' }
  expect(agreedTo({ told_in: 'permissions', answer_at: ['data', 0], renews_itself }).person).toMatchObject({
    rightsIn: 'permissions', answerAt: ['data', 0], renewsItself: { change: { url: 'https://acme.odd.example.test/long', grant: 'to_long' }, renew: { url: 'https://login.odd.example.test/again', grant: 'again' }, afterMs: 86_400_000 },
  })
  for (const name of ['rightsIn', 'answerAt', 'renewsItself', 'optional']) expect(agreedTo({}).person).not.toHaveProperty(name)
  // a right that only a larger plan has is asked for behind a name of its own, and only where an allowed action needs it
  const larger = (more: object, plan?: string) => {
    const right = 'records.write'
    const app = { ...ODD, rights: { ...ODD.rights, [right]: { ...ODD.rights[right]!, ...(plan !== undefined && { larger_plan: plan }) } }, sign_in: { consent: { ...consent, ...more } } }
    return { right, person: (openApp({ app: 'odd', sign_in: { person: { client_id: 'c' } }, fields: { site: 'acme', mail: 'mia@acme.test' } }, { odd: app })!.sign_in as { person: JsonObject }).person }
  }
  const { right, person: withPlan } = larger({ optional_as: 'optional_scope' }, 'Enterprise')
  expect(withPlan.optional).toEqual({ as: 'optional_scope', rights: [right] })
  // it stays one of the rights that were asked for, so somebody hears when the account has it not
  expect(String(withPlan.scope).split(' ')).toContain(right)
  expect([larger({ optional_as: 'optional_scope' }).person, larger({}, 'Enterprise').person].some((one) => 'optional' in one)).toBeFalse()
  expect(hosts.files).toEqual({ url: 'https://files.odd.example.test', real: 'https://files.odd.example.test' })
  expect(at_once).toBe(50)
})

test('a code of a refusal means what the description says, and any other nothing', () => {
  const refusals = { code: ['error', 'errors', 0, 'reason'], codes: { tooFast: 'too_many_calls' as const, 7: 'not_found' as const } }
  const of = (reason: Json) => meantBy({ error: { errors: [{ reason }] } }, 403, refusals).as
  expect([of('tooFast'), of(7), of('7'), of('other'), of('constructor'), of(null), of(['tooFast'])]).toEqual([429, 404, 404, null, null, null, null])
  const nothing = { as: null, words: null }
  expect([meantBy(undefined, 403, refusals), meantBy('tooFast', 403, refusals), meantBy({ code: 'tooFast' }, 403, undefined)]).toEqual([nothing, { as: null, words: 'tooFast' }, nothing])
})

test('a second code that is finer than the first one counts where it means something', () => {
  const refusals: AppDescription['refusals'] = { code: ['error', 'code'], finer: ['error', 'error_subcode'], codes: { 100: 'not_possible', 33: 'not_found', 4: 'too_many_calls' } }
  const of = (error: Json) => meantBy({ error }, 400, refusals).as
  expect([of({ code: 100, error_subcode: 33 }), of({ code: 100, error_subcode: 99 }), of({ code: 100 }), of({ code: 7, error_subcode: 4 }), of({ error_subcode: 33 }), of({ code: 7, error_subcode: null })]).toEqual([404, 422, 422, 429, 404, null])
})

test('the words beside a code, a status and the fields that are wrong say more than the code', () => {
  const refusals: AppDescription['refusals'] = {
    code: [0, 'errorCode'], codes: { LIMIT: 'day_used_up' }, unless: [{ code: 'LIMIT', says: 'Concurrent', means: 'too_many_calls' }], statuses: { 409: 'still_running' },
    details: [{ at: [0, 'output', 'fieldErrors', '*', '*'], says: '{fieldLabel}: {message}' }, { at: [0, 'output', 'errors', '*'], says: '{message}' }],
  }
  const of = (answer: Json | undefined, status = 400) => meantBy(answer, status, refusals)
  expect(of([{ errorCode: 'LIMIT', message: 'TotalRequests Limit exceeded.' }]).as).toBe('day_used_up')
  expect(of([{ errorCode: 'LIMIT', message: 'too many concurrent requests' }]).as).toBe(429)
  // the words count only beside their code, and a code counts before a status
  expect([of([{ errorCode: 'OTHER', message: 'concurrent' }]).as, of([{ errorCode: 'LIMIT' }], 409).as, of('x', 409).as, of(undefined, 409).as, of(undefined, 400).as]).toEqual([null, 'day_used_up', 425, 425, null])
  const wrong = (output: Json) => of([{ message: 'An error occurred.', output }]).words
  expect(wrong({ errors: [{ message: 'A return needs its number.' }], fieldErrors: { Name: [{ fieldLabel: 'Name', message: 'Too long.' }, { fieldLabel: 'Name', message: 'Too long.' }], City: [{ fieldLabel: 'City', message: 'Missing.' }] } })).toBe('Name: Too long. City: Missing. A return needs its number.')
  // what has another form says nothing, and then the first sentence stands
  for (const output of [null, 'x', {}, { errors: {}, fieldErrors: [] }, { fieldErrors: { Name: 'Too long.' } }, { errors: [{ words: 'x' }, null, 7] }] as Json[]) expect(wrong(output)).toBeNull()
})

describe('a place that keeps files for a system', () => {
  const asking = async (ask: AppFunction) => {
    const system = await systemOf('mia')
    return connectorTo({ odd: { settings: settingsAt(system.url), secret: 'key-of-mia' } }, { functions: { odd: { ...ODD_FUNCTIONS.odd, 'read-old-paper': ask } } }).read(callOf('read-old-paper', { id: 'p-1' }))
  }
  const link = 'https://vault.odd.example.test/old/7?right=abc'
  test('is asked only for the file behind a link that the system has given', async () => {
    for (const ask of [
      async ({ ask }) => (await ask({ method: 'GET', at: 'vault', path: '/old/7' })).value!,
      async ({ ask }) => (await ask({ method: 'POST', at: 'vault', path: '/' }, {}, { link })).value!,
    ] satisfies AppFunction[]) await expect(asking(ask)).rejects.toThrow('asks the store "vault" for something else than the file behind a link')
  })
  test('is no other place, whatever the link says', async () => {
    for (const other of ['https://files.odd.example.test/old/7', 'https://vault.odd.example.test.evil.test/old/7', 'http://127.0.0.1:1/old/7', '//evil.test/old/7']) {
      expect(await asking(async ({ ask }) => (await ask({ method: 'GET', at: 'vault', path: '/' }, {}, { link: other })).value!)).toMatchObject({ kind: 'refused', code: 'redirected' })
    }
  })
  test('takes bytes without our sign-in, and says that it has them in JSON or in words of its own', async () => {
    const took: string[] = []
    const vault = Bun.serve({
      port: 0, hostname: '127.0.0.1',
      async fetch(request) {
        took.push(`${request.method} ${await request.text()} ${request.headers.get('content-type')} ${request.headers.get('authorization')}`)
        return took.length === 1 ? Response.json({ next: ['5-'] }) : new Response('OK - 5')
      },
    })
    const said: unknown[] = []
    const put: AppFunction = async ({ ask }) => {
      for (const _ of [1, 2]) said.push((await ask({ method: 'POST', at: 'vault', path: '/' }, {}, { link, bytes: { data: new TextEncoder().encode('bytes'), type: 'text/plain' } })).value)
      return { paper: null }
    }
    await connectorTo({ odd: { settings: settingsAt(vault.url.origin), secret: 'key-of-mia' } }, { functions: { odd: { ...ODD_FUNCTIONS.odd, 'read-old-paper': put } } }).read(callOf('read-old-paper', { id: 'p-1' }))
    await vault.stop(true)
    expect(said).toEqual([{ next: ['5-'] }, undefined])
    expect(took).toEqual(Array(2).fill('POST bytes text/plain null'))
  })
  test('may have many hosts below one name, and nothing beside it', async () => {
    const at = async (link: string) => {
      const system = await systemOf('mia')
      const outcome = await connectorTo({ odd: { settings: settingsAt(system.url), secret: 'key-of-mia' } }, { functions: { odd: { ...ODD_FUNCTIONS.odd, 'read-old-paper': async ({ ask }) => (await ask({ method: 'GET', at: 'shelves', path: '/' }, {}, { link })).value! } } }).read(callOf('read-old-paper', { id: 'p-1' }))
      return { outcome, asked: [...system.links, ...system.calls] }
    }
    // it is asked there as the link says, and without the key
    expect((await at('https://a.b.shelves.example.test/old/7?right=a%2Fb')).asked).toEqual([{ link: '/a.b.shelves.example.test/old/7?right=a%2Fb', signIn: undefined }])
    // and so is the name itself: some systems keep files there too
    expect((await at('https://shelves.example.test/7')).asked).toEqual([{ link: '/shelves.example.test/7', signIn: undefined }])
    for (const other of ['https://evilshelves.example.test/7', 'https://a.shelves.example.test.evil.test/7', 'https://evil.test/a.shelves.example.test', 'http://a.shelves.example.test/7', 'https://a.shelves.example.test:8443/7', 'https://mia:x@a.shelves.example.test/7', 'https://a.shelves.example.test/7#x', '/old/7', '//a.shelves.example.test/7', 'x']) {
      const { outcome, asked } = await at(other)
      expect({ other, outcome, asked }).toMatchObject({ outcome: { kind: 'refused', code: 'redirected' }, asked: [] })
    }
  })
})

test('which actions give the signs of Markdown their form when they are told to', () => {
  const { marks } = createAppConnector({ connectionOf: async () => null })
  const is = (app: string, action: string, version = '2'): boolean => marks!.isFor({ app, action, version })
  expect([is('google-workspace', 'send-mail'), is('freshdesk', 'answer-customer'), is('slack', 'send-message')]).toEqual([true, true, true])
  // a package with the one of before, in which nobody can say it: there every sign stays
  expect(is('google-workspace', 'send-mail', '1')).toBe(true)
  // Zendesk reads Markdown in every text, and an event has no such text
  expect([is('zendesk', 'answer-customer'), is('google-workspace', 'make-event'), is('nobody', 'send-mail'), is('google-workspace', 'no-such-action')]).toEqual([false, false, false, false])
})
