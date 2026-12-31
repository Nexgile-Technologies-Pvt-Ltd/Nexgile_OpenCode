/** "Check everything" on the page of a ready connection (RDY-3), over its routes, with the real program against the made-up systems. */
import { APPS } from '@nexgile/agent-connectors/all'
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { COPIES } from '../../../../infra/dev/connection-copies/accounts.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { ChecksWorld } from './checks-world.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

let world: ChecksWorld
let otto: TestCaller
let gina: TestCaller
beforeAll(async () => {
  world = await ChecksWorld.open(['todoist', 'slack', 'telegram', 'discord', 'google-workspace-program'], { more: (line, direct) => ({
    live: line('todoist', { made_up: undefined }, {}), narrow: line('todoist', { actions: ['find-tasks', 'make-task'] }),
    group: line('telegram', { only: onlyIn('telegram') }), server: line('discord', { only: onlyIn('discord') }),
    sheets: line('google-workspace-program', { ...direct, actions: ['make-folder', 'list-tabs', 'change-cells', 'read-rows', 'add-rows'] }),
  }) })
  otto = await addPerson(world.program, 'Otto', { finance: ['operator', 'builder', 'auditor'] })
  gina = await addPerson(world.program, 'Gina', { sales: ['administrator'] })
})
afterAll(() => world?.drop())

/** Every action goes only to the places that a check of the made-up copy gets: `chat` is a chat or the group. */
function onlyIn(system: string): object {
  const given = Object.entries(COPIES[system]!.given!) as Array<[string, string]>
  const valuesOf = (field: string) => (['chat', 'from'].includes(field) ? given.map(([, value]) => value) : given.flatMap(([name, value]) => (name === field ? [value] : [])))
  const only = Object.entries(APPS[system]!.actions).map(([name, { bounds = {} }]) => [name, Object.fromEntries(Object.keys(bounds).map((field) => [field, valuesOf(field)]).filter(([, values]) => values!.length > 0))] as const)
  return Object.fromEntries(only.filter(([, fields]) => Object.keys(fields).length > 0))
}
const stateOf = (last: any, name: string) => last.now.results.find((one: any) => one.name === name)
const refusal = ({ status, body }: { status: number; body: any }) => [status, body.error?.reason]
const changesOf = (app: string) => Object.entries(APPS[app]!.actions).filter(([, { changes }]) => changes).map(([name]) => name)

test('with everything allowed, it tries each action and each start, and nothing is left', async () => {
  expect(await world.look('todoist')).toMatchObject({ can: { app: 'todoist', isMadeUp: true, isOfPeople: false, whyNoChanges: null, asks: [], lasts: [] }, last: null, triedAt: null, timeZone: expect.any(String) })
  const last = await world.whole('todoist')
  expect(last).toMatchObject({ state: 'done', why: null, what: 'changes', by: { id: world.ada.id, name: 'Ada' }, question: null, left: [], isOld: false, endedAt: expect.any(String), now: { doing: null, waits: null } })
  const { results, made, takenAway } = last.now
  expect(results.filter(({ state }: any) => state !== 'works')).toEqual([])
  const { actions, starts = {} } = APPS.todoist!
  expect(results.filter(({ kind }: any) => kind === 'action').map(({ name }: any) => name)).toEqual(Object.keys(actions))
  expect(results.filter(({ kind }: any) => kind === 'start').map(({ name }: any) => name)).toEqual(Object.keys(starts))
  expect([made > 0, takenAway, world.marks('todoist')]).toEqual([true, made, []])
})

test('without a word it only reads, and nothing is changed over there: also in an area and with a connection for real work', async () => {
  const before = JSON.stringify(world.apps.state('todoist'))
  const asked = world.apps.log.length
  expect(await world.look('todoist', { area: 'sales' })).toMatchObject({ can: { whyNoChanges: 'area_not_for_tests' }, last: null })
  const last = await world.whole('todoist', { what: 'reads' }, { area: 'sales' })
  expect(last).toMatchObject({ state: 'done', what: 'reads', left: [], now: { made: 0, takenAway: 0 } })
  for (const name of changesOf('todoist')) expect([name, stateOf(last, name)]).toMatchObject([name, { state: 'not_tried', why: 'not_allowed', ms: null }])
  expect(stateOf(last, 'find-tasks').state).toBe('works')
  expect(JSON.stringify(world.apps.state('todoist'))).toBe(before)
  expect(world.apps.log.slice(asked).filter(({ service, what }) => service === 'todoist' && !what.startsWith('GET '))).toEqual([])
})

test('when it came to its end, its day stands on the page and in the list, until the connection is another one', async () => {
  const { triedAt } = await world.look('todoist')
  expect(Date.parse(triedAt)).toBeGreaterThan(Date.now() - 60_000)
  const listed = async () => Object.fromEntries((await call(world.program, otto, 'GET', '/api/v1/areas/finance/connections')).body.connections.map((one: any) => [one.name, one.checkedAt]))
  expect(await listed()).toEqual({ todoist: triedAt, slack: null, telegram: null, discord: null, live: null, narrow: null, group: null, server: null, 'google-workspace-program': null, sheets: null })
  await world.t.owner`update connection_checks set tried_what = 'of other settings', checked_what = 'of other settings' where connection = 'todoist' and area_id = 'finance'`
  expect(await listed()).toMatchObject({ todoist: null })
  expect(await world.look('todoist')).toMatchObject({ triedAt: null, last: { isOld: true } })
})

test('for an issue there are a report and, when nothing differs, no test: nothing of the account is in it', async () => {
  const { last } = await world.look('todoist')
  const { status, body } = await world.ask('GET', 'todoist', `/${last.id}/files`)
  expect([status, body.test]).toEqual([200, null])
  expect(body.report.name).toMatch(/^nexgile-check-todoist-\d{4}-\d\d-\d\d-\d{6}\.md$/)
  expect(body.report.text).toStartWith('# Todoist, checked with a made-up copy\n\nIt says nothing about the real system.\n')
  expect(body.report.text).toContain('signed in with a key')
  expect(body.report.text).toContain('Nothing is left.')
  for (const secret of [world.secretOf('todoist'), last.account, world.way.url]) expect(body.report.text).not.toContain(secret)
  expect((await world.ask('GET', 'todoist', `/${crypto.randomUUID()}/files`)).status).toBe(404)
})

test('only an administrator of the area sees it and does it', async () => {
  const id = crypto.randomUUID()
  const all = [['GET', ''], ['POST', '/account'], ['POST', '', { id, what: 'reads' }], ['POST', '/stop', { id }], ['POST', '/answer', { id, question: 1, does: true }], ['POST', '/clean-up', { id }], ['GET', `/${id}/files`]] as const
  for (const [method, path, body] of all) {
    expect((await world.ask(method, 'todoist', path, body, { by: otto })).status).toBe(403)
    // of another area, nobody hears that there is one
    expect((await world.ask(method, 'todoist', path, body, { by: gina })).status).toBe(404)
    expect((await world.ask(method, 'nobody-has-it', path, body)).status).toBe(404)
  }
})

test('what may not begin is refused, with a word for the page, before anything goes out', async () => {
  const begins = async (connection: string, body: object, more = {}) => refusal(await world.ask('POST', connection, '', { id: crypto.randomUUID(), what: 'changes', account: 'Mia Member', ...body }, more))
  const before = world.apps.log.length
  expect(await begins('todoist', {}, { area: 'sales' })).toEqual([409, 'area_not_for_tests'])
  expect(await begins('live', {})).toEqual([409, 'connection_not_for_tests'])
  expect(await begins('todoist', { given: { somewhere: 'else' } })).toEqual([400, 'given_wrong'])
  expect(await begins('slack', { given: { channel: 'not a channel' } })).toEqual([400, 'given_wrong'])
  // who waits for what happens at Todoist asks now and then whose account it is
  expect(world.apps.log.slice(before).filter(({ what }) => !what.endsWith('/api/v1/user'))).toEqual([])
  const wrong = await world.ask('POST', 'todoist', '', { id: crypto.randomUUID(), what: 'changes', account: 'Somebody else' })
  expect([...refusal(wrong), wrong.body.error.fields]).toEqual([400, 'not_its_name', [expect.objectContaining({ field: 'account' })]])
  expect(await begins('todoist', { account: null })).toEqual([400, 'not_its_name'])
  expect((await world.look('todoist')).last.state).toBe('done')
})

test('asked twice, it is one check, and of two people at the same moment one begins', async () => {
  const [name, id] = [await world.account('todoist'), crypto.randomUUID()]
  const body = { what: 'changes', account: name }
  const [first, second, other] = await Promise.all([world.ask('POST', 'todoist', '', { id, ...body }), world.ask('POST', 'todoist', '', { id, ...body }), world.ask('POST', 'todoist', '', { id: crypto.randomUUID(), ...body })])
  const ends = [first, second, other].map(refusal)
  expect(ends.filter(([status]) => status === 200).length + ends.filter((one) => one[1] === 'at_work').length).toBe(3)
  const { last } = await world.look('todoist')
  expect(ends.filter(([status]) => status === 200)).toHaveLength(last.id === id ? 2 : 1)
  expect((await world.over('todoist')).id).toBe(last.id)
  expect(world.marks('todoist')).toEqual([])
})

test('Stop ends it after the call that runs, and what it has made is gone', async () => {
  const { triedAt } = await world.look('todoist')
  world.way.slow(60)
  const { id } = await world.begin('todoist')
  await until('it has made something', async () => (await world.look('todoist')).last.now?.made > 0)
  expect((await world.ask('POST', 'todoist', '/stop', { id: crypto.randomUUID() })).status).toBe(404)
  expect((await world.ask('POST', 'todoist', '/stop', { id })).status).toBe(204)
  const last = await world.over('todoist')
  world.way.slow(0)
  expect(last).toMatchObject({ state: 'stopped', why: 'asked', left: [] })
  expect(last.now.results.some(({ why }: any) => why === 'stopped')).toBe(true)
  expect(world.marks('todoist')).toEqual([])
  expect(refusal(await world.ask('POST', 'todoist', '/stop', { id }))).toEqual([409, 'is_over'])
  // it did not come to its end, so nothing says that it did
  expect((await world.look('todoist')).triedAt).toBe(triedAt)
})

test('what the settings of the connection do not allow is refused, and right so: what it has made goes all the same', async () => {
  const last = await world.whole('narrow')
  expect([last.state, last.left, world.marks('todoist')]).toEqual(['done', [], []])
  expect(stateOf(last, 'make-task')).toMatchObject({ state: 'works' })
  expect(stateOf(last, 'delete-task')).toMatchObject({ state: 'refused', why: 'settings' })
})

test('where an administrator has named the chats, the channels and the servers, what the check has made somewhere else goes as well', async () => {
  for (const [connection, system] of [['group', 'telegram'], ['server', 'discord']] as const) {
    const last = await world.whole(connection, { given: COPIES[system]!.given })
    expect([system, last.now.results.filter(({ state }: any) => state !== 'works')]).toEqual([system, []])
    expect([system, last.now.made > 0, last.now.takenAway, last.left]).toEqual([system, true, last.now.made, []])
  }
  expect(world.marks('discord')).toEqual([])
  expect((world.apps.state('telegram') as any).invitations.map(({ is_revoked }: any) => is_revoked)).toEqual([true])
})

test('whoever ticks all that they want tried gets it tried: a spreadsheet that only the check makes stands on no list, and is none of its results', async () => {
  const last = await world.whole('sheets', { given: { colleague: 'editor@acme.test' } })
  expect(['make-folder', 'list-tabs', 'change-cells', 'read-rows', 'add-rows'].map((name) => [name, stateOf(last, name)?.state])).toEqual(['make-folder', 'list-tabs', 'change-cells', 'read-rows', 'add-rows'].map((name) => [name, 'works']))
  expect([stateOf(last, 'make-sheet'), last.left]).toEqual([undefined, []])
})
