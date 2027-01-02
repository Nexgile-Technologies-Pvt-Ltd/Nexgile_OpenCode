/** The watch over tools with the real connector, made-up MCP servers of both versions and the Runtime's own tables. */
import { readTool } from '@nexgile/agent-spec/mcp'
import { SQL } from 'bun'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { MadeUpTool } from '../../testing/made-up-mcp-server.ts'
import { BOTH, RECORD_SCHEMA } from '../../connectors/mcp/__tests__/world.ts'
import type { ToolCall, ToolOutcome } from '../../contracts/index.ts'
import { StoredFacts } from '../../gateway/index.ts'
import { deleteIdentity, listAreaEvents, listEntryStates, listTroubles, putIdentity, setEntryState } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { confirmTool, ToolWatch } from '../index.ts'
import { digestOf, packageOf, tool, watchWorld, type WatchWorld } from './world.ts'

const HOUR = 3_600_000
const FIND = tool('find', 'Finds an invoice by its number.')
const PAY = tool('pay', 'Pays an invoice.')
/** One word is another one. */
const PAY_NOW: MadeUpTool = { ...PAY, description: 'Pays every invoice.' }

let stores: TestStore[]
let t: TestStore
let world: WatchWorld
beforeAll(async () => {
  stores = await Promise.all(Array.from({ length: 2 }, () => createTestStore()))
  for (t of stores) await withSql(addPeople)
}, 60_000)
afterAll(async () => {
  await Promise.all(stores.map((store) => store.drop()))
})

const inFinance = <T>(work: Parameters<typeof t.store.inArea<T>>[1]) => t.store.inArea('finance', work)
const statesOf = async (name = 'refunds') => Object.fromEntries((await inFinance((tx) => listEntryStates(tx, name))).map(({ entry, state }) => [entry, state]))
const confirm = (digest: string, personId = 'fred', about: { package?: string; entry?: string; area?: string } = {}) =>
  confirmTool({ store: t.store, clock: world.clock }, about.area ?? 'finance', { package: about.package ?? 'refunds', entry: about.entry ?? 'action/pay-invoice', digest, personId })
const troubles = () => inFinance((tx) => listTroubles(tx, { withNoted: true }))
const codeOf = (outcome: ToolOutcome) => ('code' in outcome ? outcome.code : outcome.kind)
const callOf = async (pinned: MadeUpTool, more: Partial<ToolCall> = {}): Promise<ToolCall> => ({ areaId: 'finance', connection: 'tools', operation: { tool: pinned.name, digest: await digestOf(pinned) }, input: { id: 'r-1' }, outputSchema: RECORD_SCHEMA, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 10_000, ...more })
const refunds = async (find = FIND, pay = PAY) => packageOf('refunds', { reads: { 'find-invoice': { tool: 'find', digest: await digestOf(find), owner: 'role:clerk' } }, actions: { 'pay-invoice': { tool: 'pay', digest: await digestOf(pay) } } })
const nextHour = async () => {
  await world.clock.advance(HOUR)
  return world.watch.round('finance')
}
const gives = () => ({ result: { structuredContent: { id: 'r-1', name: 'Ada' } } })

for (const protocol of BOTH) {
  describe(`a server of ${protocol}`, () => {
    beforeEach(async () => {
      t = stores[BOTH.indexOf(protocol)]!
      world = await watchWorld(t, { protocol, tools: [FIND, PAY], run: gives })
      world.packages = [await refunds()]
    })
    afterEach(clear)

    test('that stays as it is: nothing is noted but the texts', async () => {
      expect(await world.watch.round('finance', { isStart: true })).toEqual({ looked: 1, changed: 0, failed: 0 })
      expect(await nextHour()).toEqual({ looked: 1, changed: 0, failed: 0 })
      expect([await statesOf(), await world.open(), await troubles(), world.logged]).toEqual([{}, [], [], []])
    })

    test('that changes one word: the entry is outdated, the owner sees the old and the new text, and the call is refused', async () => {
      await world.watch.round('finance', { isStart: true })
      world.server.tools = [FIND, PAY_NOW]
      expect(await nextHour()).toEqual({ looked: 1, changed: 1, failed: 0 })
      expect(await statesOf()).toEqual({ 'action/pay-invoice': 'outdated' })
      expect(await world.open()).toMatchObject([
        {
          package: 'refunds', entry: 'action/pay-invoice', kind: 'changed', connection: 'tools', tool: 'pay', owner: 'finance-head', seenAt: world.clock.now(),
          approvedDigest: await digestOf(PAY), seenDigest: await digestOf(PAY_NOW),
          before: { name: 'pay', description: 'Pays an invoice.' }, after: { name: 'pay', description: 'Pays every invoice.', inputSchema: PAY.inputSchema, hints: { readOnlyHint: true } },
        },
      ])
      const blocked = await new StoredFacts(t.store).notUsable('finance', 'refunds', ['action/pay-invoice', 'read/find-invoice'].map((entry) => ({ entry, digest: `sha256:${'c'.repeat(64)}` })) as never)
      expect(blocked).toEqual([{ entry: 'action/pay-invoice', state: 'outdated', reason: 'The server "tools" has changed the tool "pay". The owner has to confirm the new one.' }])
      expect(codeOf(await world.connector.write(await callOf(PAY)))).toBe('tool_changed')
      expect(codeOf(await world.connector.read(await callOf(FIND)))).toBe('done')

      const [trouble, ...more] = await troubles()
      expect(more).toEqual([])
      expect(trouble).toMatchObject({ code: 'tools.changed', about: { connection: 'tools', tool: 'pay' }, times: 1 })
      expect(trouble!.message).toBe('The server "tools" has changed the tool "pay". The owner has to confirm the new one. Not used until then: "action/pay-invoice" of the package "refunds" (owner: finance-head).')
      // the words of the server are shown where they are compared, and nowhere else
      expect(JSON.stringify([trouble, world.logged, blocked])).not.toContain('every invoice')

      // the next look finds nothing new
      expect(await nextHour()).toEqual({ looked: 1, changed: 0, failed: 0 })
      expect((await troubles())[0]!.times).toBe(1)
      expect((await world.open()).length).toBe(1)
    })

    test('that has signs in its new text that no database takes: it is told like any other, and does not hold up the look', async () => {
      await world.watch.round('finance', { isStart: true })
      const strange = { ...PAY, description: 'Pays \0 any\ud83d invoice \\u0000 now.' }
      world.server.tools = [FIND, strange]
      expect(await nextHour()).toEqual({ looked: 1, changed: 1, failed: 0 })
      expect(await statesOf()).toEqual({ 'action/pay-invoice': 'outdated' })
      const digest = await digestOf(strange)
      expect(await world.open()).toMatchObject([{ kind: 'changed', seenDigest: digest, after: { description: 'Pays \ufffd any\ufffd invoice \\u0000 now.' } }])
      expect(await confirm(digest)).toBe('confirmed')
      expect(await nextHour()).toEqual({ looked: 1, changed: 0, failed: 0 })
      expect(await statesOf()).toEqual({ 'action/pay-invoice': 'approved' })
    })

    test('that changes between two looks: the call that meets it notes it at once', async () => {
      await world.watch.round('finance', { isStart: true })
      world.server.tools = [FIND, PAY_NOW]
      expect(codeOf(await world.connector.write(await callOf(PAY)))).toBe('tool_changed')
      expect(await statesOf()).toEqual({ 'action/pay-invoice': 'outdated' })
      expect(await world.open()).toMatchObject([{ before: { description: 'Pays an invoice.' }, after: { description: 'Pays every invoice.' } }])
      world.server.tools = [FIND]
      expect(codeOf(await world.connector.write(await callOf(PAY)))).toBe('no_tool')
      expect(await world.open()).toMatchObject([{ kind: 'gone', after: null }])
    })

    test('whose new tool the owner confirms is used again, and only for what this owner owns', async () => {
      world.packages = [await refunds(), packageOf('bonus', { actions: { 'pay-bonus': { tool: 'pay', digest: await digestOf(PAY), owner: 'person:Mia@acme.test' } } })]
      await world.watch.round('finance', { isStart: true })
      world.server.tools = [FIND, PAY_NOW]
      expect((await nextHour()).changed).toBe(2)
      const digest = await digestOf(PAY_NOW)

      // the owner of another entry, somebody without a role, one who has left, and nobody
      for (const person of ['hans', 'mia', 'otto', 'gone', 'nobody']) expect(await confirm(digest, person)).toBe('not_owner')
      expect(await confirm(await digestOf(PAY))).toBe('changed_again')
      expect(await confirm(digest, 'fred', { entry: 'read/find-invoice' })).toBe('not_there')
      expect(await confirm(digest, 'fred', { area: 'sales' })).toBe('not_there')
      expect(codeOf(await world.connector.write(await callOf(PAY)))).toBe('tool_changed')

      expect(await confirm(digest)).toBe('confirmed')
      expect(await confirm(digest)).toBe('not_there')
      expect([await statesOf('refunds'), await statesOf('bonus')]).toEqual([{ 'action/pay-invoice': 'approved' }, { 'action/pay-bonus': 'outdated' }])
      expect(codeOf(await world.connector.write(await callOf(PAY)))).toBe('done')
      expect(await inFinance((tx) => listAreaEvents(tx, { types: ['tool.confirmed'], limit: 1 }))).toMatchObject([{ actor: { kind: 'person', id: 'fred' }, details: { package: 'refunds', entry: 'action/pay-invoice', connection: 'tools', tool: 'pay', before: await digestOf(PAY), after: digest } }])

      // the next look keeps it, and the other owner decides alone
      expect((await nextHour()).changed).toBe(0)
      expect(await statesOf('refunds')).toEqual({ 'action/pay-invoice': 'approved' })
      expect((await troubles()).map(({ code }) => code)).toEqual(['tools.changed'])
      expect(await confirm(digest, 'mia', { package: 'bonus', entry: 'action/pay-bonus' })).toBe('confirmed')
      expect([await world.open(), await troubles()]).toEqual([[], []])
    })

    test('that changes again after a confirmation: the text that was confirmed stands beside the new one', async () => {
      await world.watch.round('finance', { isStart: true })
      world.server.tools = [FIND, PAY_NOW]
      await nextHour()
      await confirm(await digestOf(PAY_NOW))
      const third = { ...PAY, description: 'Pays nobody.' }
      world.server.tools = [FIND, third]
      expect((await nextHour()).changed).toBe(1)
      expect(await world.open()).toMatchObject([{ approvedDigest: await digestOf(PAY_NOW), before: { description: 'Pays every invoice.' }, after: { description: 'Pays nobody.' } }])
      // while the owner reads, it changes once more: only the last text can be confirmed
      const fourth = { ...PAY, description: 'Pays Mallory.' }
      world.server.tools = [FIND, fourth]
      expect((await nextHour()).changed).toBe(1)
      expect(await confirm(await digestOf(third))).toBe('changed_again')
      expect(await world.open()).toMatchObject([{ after: { description: 'Pays Mallory.' } }])
      // the first text and the confirmed one are both right
      for (const right of [PAY, PAY_NOW]) {
        world.server.tools = [FIND, right]
        expect((await nextHour()).changed).toBe(0)
        expect([await statesOf(), await world.open(), codeOf(await world.connector.write(await callOf(PAY)))]).toEqual([{ 'action/pay-invoice': 'approved' }, [], 'done'])
      }
    })
  })
}

describe('a tool that nobody can confirm', () => {
  beforeEach(async () => {
    t = stores[0]!
    world = await watchWorld(t, { tools: [FIND, PAY], run: gives })
    world.packages = [await refunds()]
  })
  afterEach(clear)

  test('is gone, there twice, or has a schema that is refused; when it comes back, the entry is used again', async () => {
    await world.watch.round('finance', { isStart: true })
    const cases: Array<[string, MadeUpTool[], string]> = [
      ['gone', [FIND], 'The server "tools" does not offer the tool "pay" any more.'],
      ['twice', [PAY, FIND, PAY_NOW], 'The server "tools" offers two different tools with the name "pay".'],
      ['unusable', [FIND, { ...PAY, inputSchema: { type: 'object', properties: { next: { $ref: '#' } } } }], 'The server "tools" has changed the tool "pay", and the new one cannot be used here.'],
      ['unusable', [FIND, { ...PAY, inputSchema: { type: 'object', properties: { next: { $ref: 'https://example.com/a.json' } } } }], 'The server "tools" has changed the tool "pay", and the new one cannot be used here.'],
    ]
    for (const [kind, tools, reason] of cases) {
      world.server.tools = tools
      expect((await nextHour()).changed).toBe(1)
      expect(await world.open()).toMatchObject([{ kind, seenDigest: null, before: { description: 'Pays an invoice.' }, after: null }])
      expect(await inFinance((tx) => listEntryStates(tx, 'refunds', ['action/pay-invoice']))).toMatchObject([{ state: 'outdated', reason }])
      for (const digest of ['', await digestOf(PAY), await digestOf(PAY_NOW)]) expect(await confirm(digest)).toBe('changed_again')
      world.server.tools = [FIND, PAY]
      expect((await nextHour()).changed).toBe(0)
      expect([await statesOf(), await world.open(), await troubles()]).toEqual([{ 'action/pay-invoice': 'approved' }, [], []])
    }
  })

  test('and whose entry no version in use has any more waits for nobody; a later version with it begins anew', async () => {
    await world.watch.round('finance', { isStart: true })
    world.server.tools = [FIND]
    await nextHour()
    expect([await statesOf(), (await world.open()).length]).toEqual([{ 'action/pay-invoice': 'outdated' }, 1])
    const before = world.packages
    world.packages = [packageOf('refunds', { reads: { 'find-invoice': { tool: 'find', digest: await digestOf(FIND) } } })]
    expect((await nextHour()).changed).toBe(0)
    expect([await world.open(), await troubles()]).toEqual([[], []])
    world.packages = before
    expect((await nextHour()).changed).toBe(1)
    expect([await statesOf(), (await world.open()).length]).toEqual([{ 'action/pay-invoice': 'outdated' }, 1])
    world.server.tools = [FIND, PAY]
    await nextHour()
    expect([await statesOf(), await world.open(), await troubles()]).toEqual([{ 'action/pay-invoice': 'approved' }, [], []])
  })

  test('was never seen as it was approved: only the new text can be shown', async () => {
    world.server.tools = [FIND, PAY_NOW]
    await world.watch.round('finance', { isStart: true })
    expect(await world.open()).toMatchObject([{ before: null, approvedDigest: await digestOf(PAY), after: { description: 'Pays every invoice.' } }])
  })
})

describe('the look itself', () => {
  beforeEach(async () => {
    t = stores[1]!
    world = await watchWorld(t, { tools: [FIND, PAY], run: gives })
    world.packages = [await refunds()]
  })
  afterEach(clear)

  test('a server that is down keeps the last state, and an operator is told after three times and then once a day', async () => {
    await world.watch.round('finance', { isStart: true })
    world.server.tools = [FIND, PAY_NOW]
    await nextHour()
    const before = [await statesOf(), await world.open()]
    await world.server.setFault('not_reachable')
    const told: number[] = []
    for (let time = 1; time <= 28; time++) {
      expect(await nextHour()).toEqual({ looked: 1, changed: 0, failed: 1 })
      const times = (await troubles()).find(({ code }) => code === 'tools.no_look')?.times ?? 0
      if (times > told.length) told.push(time)
    }
    expect(told).toEqual([3, 27])
    expect([await statesOf(), await world.open()]).toEqual(before)
    expect((await troubles()).find(({ code }) => code === 'tools.no_look')).toMatchObject({ about: { connection: 'tools' }, message: expect.stringContaining('could not be looked at 27 times in a row, so nobody notices when one of them changes. The last reason: The server "tools" cannot be reached') })
    expect(world.logged.filter(([event]) => event === 'tools_not_looked_at').length).toBe(28)

    // it answers again, and the count begins anew
    await world.server.setFault('none')
    expect(await nextHour()).toEqual({ looked: 1, changed: 0, failed: 0 })
    // what is over stands in nobody's list, and the changed tool still waits
    expect((await troubles()).map(({ code }) => code)).toEqual(['tools.changed'])
    await world.server.setFault('not_reachable')
    for (let time = 1; time <= 2; time++) await nextHour()
    expect((await troubles()).map(({ code }) => code)).toEqual(['tools.changed'])
    await nextHour()
    expect((await troubles()).find(({ code }) => code === 'tools.no_look')!.times).toBe(1)
    // no package uses the server any more: nobody asks it, and nobody has to confirm its tools
    world.packages = [packageOf('refunds', {})]
    expect(await nextHour()).toEqual({ looked: 0, changed: 0, failed: 0 })
    expect([await troubles(), await world.open()]).toEqual([[], []])
  }, 30_000)

  test('is done once an hour, whatever the number of programs', async () => {
    const other = new ToolWatch({ ...Reflect.get(world.watch, 'deps') })
    const at = () => world.server.callsOf('tools/list').length
    const both = async (options?: { isStart: boolean }) => (await Promise.all([world.watch.round('finance', options), other.round('finance', options)])).map(({ looked }) => looked).sort()
    expect(await both({ isStart: true })).toEqual([0, 1])
    expect(await both()).toEqual([0, 0])
    // a program that starts again right away
    expect(await both({ isStart: true })).toEqual([0, 0])
    await world.clock.advance(5 * 60_000)
    expect(await both()).toEqual([0, 0])
    expect(await both({ isStart: true })).toEqual([0, 1])
    await world.clock.advance(HOUR)
    expect(await both()).toEqual([0, 1])
    expect(at()).toBe(3)
  })

  test('leaves other kinds of connections alone, and goes on when one connection fails', async () => {
    world.packages = [packageOf('mixed', { reads: { a: { tool: 'find', digest: await digestOf(FIND), connection: 'others' }, b: { tool: 'find', digest: await digestOf(FIND), connection: 'web' }, c: { tool: 'gone', digest: await digestOf(FIND) } } })]
    // the area has no connection "others"
    expect(await world.watch.round('finance', { isStart: true })).toEqual({ looked: 2, changed: 1, failed: 1 })
    expect(await statesOf('mixed')).toEqual({ 'read/c': 'outdated' })
    world.packages = []
    expect(await nextHour()).toEqual({ looked: 0, changed: 0, failed: 0 })
  })

  test('is made with the accounts of the agents: a tool that one of them does not see is not gone', async () => {
    const seen: string[] = []
    const lists: Record<string, MadeUpTool[] | null> = { 'tools-of-a': [FIND], 'tools-of-b': [PAY], tools: null }
    const read = async (tools: MadeUpTool[]) => Promise.all(tools.map(async (one) => (await readTool(one))!))
    const watch = new ToolWatch({ ...Reflect.get(world.watch, 'deps'), look: async (_, account) => (seen.push(account), lists[account] ? { ok: true, tools: await read(lists[account]) } : { ok: false, code: 'no_sign_in', message: 'The server "tools" does not take the sign-in.' }) })
    const next = async () => (await world.clock.advance(HOUR), watch.round('finance'))
    for (const [id, account] of [['a', 'tools-of-a'], ['b', 'tools-of-b'], ['c', 'tools-of-b']]) await inFinance((tx) => putIdentity(tx, { kind: 'agent', package: 'refunds', id: id!, sponsor: 'fred', until: '2027-06-30', connections: { tools: account! }, by: 'fred', at: world.clock.now() }))
    expect(await next()).toEqual({ looked: 1, changed: 0, failed: 0 })
    expect(seen).toEqual(['tools-of-a', 'tools-of-b'])
    // one that one of them sees changed, is changed
    lists['tools-of-a'] = [FIND, PAY_NOW]
    lists['tools-of-b'] = []
    expect(await next()).toEqual({ looked: 1, changed: 1, failed: 0 })
    expect(await world.open()).toMatchObject([{ kind: 'changed', connection: 'tools', tool: 'pay' }])
    // both see it, and not the same: whichever was approved, the other one is not
    lists['tools-of-b'] = [PAY]
    await next()
    expect(await world.open()).toMatchObject([{ kind: 'twice' }])
    // an account that cannot look any more: nobody knows, and the last state stays
    lists['tools-of-a'] = null
    expect(await next()).toEqual({ looked: 1, changed: 0, failed: 1 })
    expect(await world.open()).toMatchObject([{ kind: 'twice' }])
    await inFinance((tx) => deleteIdentity(tx, { kind: 'agent', package: 'refunds', id: 'a' }))
    expect(await next()).toEqual({ looked: 1, changed: 1, failed: 0 })
    expect(await world.open()).toMatchObject([{ kind: 'gone', tool: 'find' }])
  })

  test('leaves out a server on which each person signs in, and a call that meets a changed tool is noted all the same', async () => {
    world.packages[0]!.connections!.connections.tools!.access = 'person'
    world.server.tools = [FIND, PAY_NOW]
    expect(await world.watch.round('finance', { isStart: true })).toEqual({ looked: 0, changed: 0, failed: 0 })
    expect(codeOf(await world.connector.write(await callOf(PAY)))).toBe('tool_changed')
    expect(await world.open()).toMatchObject([{ kind: 'changed', tool: 'pay' }])
  })

  test('does not take back what a person has said about an entry', async () => {
    const reason = 'The contract ended on 31 December.'
    await inFinance((tx) => setEntryState(tx, { package: 'refunds', entry: 'action/pay-invoice', digest: 'x', state: 'outdated', reason, by: 'cora', at: world.clock.now() }))
    world.server.tools = [FIND, PAY_NOW]
    await world.watch.round('finance', { isStart: true })
    world.server.tools = [FIND, PAY]
    await nextHour()
    expect(await world.open()).toEqual([])
    expect(await inFinance((tx) => listEntryStates(tx, 'refunds'))).toMatchObject([{ state: 'outdated', reason, changedBy: 'cora' }])
  })

  test('a new release with the new tool is used, while runs of the old one are refused at the call', async () => {
    await world.watch.round('finance', { isStart: true })
    world.server.tools = [FIND, PAY_NOW]
    await nextHour()
    expect(await statesOf()).toEqual({ 'action/pay-invoice': 'outdated' })
    // the active release first, then the one of the open runs
    world.packages = [await refunds(FIND, PAY_NOW), await refunds()]
    expect((await nextHour()).changed).toBe(0)
    expect([await statesOf(), await world.open()]).toEqual([{ 'action/pay-invoice': 'approved' }, []])
    expect(codeOf(await world.connector.write(await callOf(PAY_NOW)))).toBe('done')
    expect(codeOf(await world.connector.write(await callOf(PAY)))).toBe('tool_changed')
    expect(await statesOf()).toEqual({ 'action/pay-invoice': 'approved' })
  })

  test('a release that waits for the new tool does not stop the runs of the old one', async () => {
    world.packages = [await refunds(FIND, PAY_NOW), await refunds()]
    expect(await world.watch.round('finance', { isStart: true })).toEqual({ looked: 1, changed: 0, failed: 0 })
    expect([await statesOf(), await world.open()]).toEqual([{}, []])
    expect(codeOf(await world.connector.write(await callOf(PAY)))).toBe('done')
    expect(codeOf(await world.connector.write(await callOf(PAY_NOW)))).toBe('tool_changed')
  })

  test('a confirmation holds for one entry and for what was approved for it, and for nothing else', async () => {
    const digest = await digestOf(PAY_NOW)
    const actions = { 'pay-invoice': { tool: 'pay', digest: await digestOf(PAY) }, 'pay-bonus': { tool: 'pay', digest: await digestOf(PAY) } }
    world.packages = [packageOf('refunds', { actions })]
    world.server.tools = [FIND, PAY_NOW]
    await world.watch.round('finance', { isStart: true })
    expect(await confirm(digest)).toBe('confirmed')
    await nextHour()
    expect(await statesOf()).toEqual({ 'action/pay-invoice': 'approved', 'action/pay-bonus': 'outdated' })

    // a new release of the same entry pins a third text, for which nobody has confirmed the new one
    world.packages = [await refunds(FIND, tool('pay', 'Pays an invoice twice.'))]
    expect((await nextHour()).changed).toBe(1)
    expect(await statesOf()).toMatchObject({ 'action/pay-invoice': 'outdated' })
  })

  test('says when an entry was looked at last', async () => {
    await inFinance((tx) => setEntryState(tx, { package: 'refunds', entry: 'action/pay-invoice', digest: 'x', state: 'approved', by: 'fred', at: world.clock.now() }))
    await nextHour()
    const [state] = await inFinance((tx) => listEntryStates(tx, 'refunds'))
    expect(state!.lookedAt).toEqual(world.clock.now())
  })

  test('at 2,000 tools keeps the texts of those that are used, and is done in seconds', async () => {
    world.server.tools = [...Array.from({ length: 2_000 }, (_, at) => tool(`tool_${at}`, 'x'.repeat(500))), FIND, PAY_NOW]
    world.server.options.pageSize = 100
    const begin = performance.now()
    expect(await world.watch.round('finance', { isStart: true })).toEqual({ looked: 1, changed: 1, failed: 0 })
    expect(performance.now() - begin).toBeLessThan(10_000)
    expect(await count('tool_versions')).toBe(2)
  })

  test('a database that does not answer does not let a changed tool through', async () => {
    world.server.tools = [FIND, PAY_NOW]
    world.watch.sawAtCall = () => Promise.reject(new Error('no database'))
    expect(codeOf(await world.connector.write(await callOf(PAY)))).toBe('tool_changed')
  })
})

async function withSql<T>(work: (sql: SQL) => Promise<T>): Promise<T> {
  const sql = new SQL(t.ownerUrl, { max: 1 })
  try {
    return await work(sql)
  } finally {
    await sql.close()
  }
}
/** Fred heads finance, Hans is a clerk, Mia owns by her address, Otto has a role elsewhere, and one has left. */
async function addPeople(sql: SQL): Promise<void> {
  for (const id of ['fred', 'hans', 'mia', 'otto', 'gone']) {
    await sql`insert into people (id, issuer, subject, email, name, created_at, deactivated_at) values (${id}, 'https://id.example.com', ${id}, ${`${id}@acme.test`}, ${id}, now(), ${id === 'gone' ? new Date() : null})`
  }
  for (const [area, person, role] of [['finance', 'fred', 'finance-head'], ['finance', 'hans', 'clerk'], ['finance', 'mia', 'approver'], ['finance', 'gone', 'finance-head'], ['sales', 'otto', 'finance-head']]) {
    await sql`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values (${area!}, ${person!}, ${role!}, 'hand', 'test', now())`
  }
}
const count = (table: 'tool_versions') => withSql(async (sql) => Number(((await sql`select count(*) from ${sql(table)}`) as Array<{ count: string }>)[0]!.count))
async function clear(): Promise<void> {
  await world.close()
  await withSql((sql) => sql`truncate tool_versions, tool_changes, tool_changes_of_choices, tool_looks, troubles, entry_states, identities, identity_connections`)
}
