/** What somebody changed in the graph is never lost and never saved twice (GRF-2). */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { graphEntryOf, type GraphEntry } from '@nexgile/agent-ontology/graph'
import { type Join, joined, joinStep, make, type MapTexts, rename, takeOutStep } from '@nexgile/agent-ontology/edit'
import { PlatformApiError } from '@nexgile/platform-client'
import { Desk } from '../desk'
import { withChanges } from '../entries'
import { FakeMap, textOf } from './fake-map'
import { forgetRefused } from '../../../../shell/steady-storage'

const KEPT = new Map<string, string>()
const windowBefore = globalThis.window
const storage = { getItem: (key: string) => KEPT.get(key) ?? null, setItem: (key: string, value: string) => void KEPT.set(key, value), removeItem: (key: string) => void KEPT.delete(key) }
beforeEach(() => { KEPT.clear(); forgetRefused(); Object.assign(globalThis, { window: { ...(windowBefore ?? {}), sessionStorage: storage } }) })
afterEach(() => { Object.assign(globalThis, { window: windowBefore }) })

let reads = 0
const deskOf = (map: FakeMap): Desk => new Desk(map.calls, async () => { reads++ }, async () => undefined)
const titles = (texts: MapTexts) => Object.fromEntries([...texts].map(([key, { content }]) => [key, content.title]))
const named = (key: string, title: string) => (map: MapTexts, id: string) => rename(map, key, title, id)
const joinThem = (map: MapTexts, id: string) => {
  const both = joined(map, { into: 'object/customer', from: 'object/buyer' }) as Exclude<ReturnType<typeof joined>, string>
  return joinStep(map, { into: 'object/customer', from: 'object/buyer', thing: textOf('thing', 'customer', { ...both.content, title: 'Customer' }) } satisfies Join, id)
}

describe('what somebody changed in the graph', () => {
  test('stays with them through a reload, step by step, and is gone when it is saved', async () => {
    const map = new FakeMap()
    const first = deskOf(map)
    await first.read(['object/order'])
    expect(titles(first.getSnapshot().base)).toMatchObject({ 'object/order': 'Order', 'number/orders': 'Orders', 'link/placed-by': 'was placed by', 'object/customer': 'Customer' })
    first.step(named('object/order', 'Purchase'))
    first.step(named('number/orders', 'Purchases'))
    first.undo()
    first.say('New words')
    const again = deskOf(map)
    expect([again.getSnapshot().work, again.getSnapshot().note, again.getSnapshot().nets.map(({ key }) => key)]).toEqual([first.getSnapshot().work, 'New words', ['object/order']])
    again.redo()
    await again.save(false)
    expect([map.done, again.getSnapshot().work.steps, again.getSnapshot().saving, again.getSnapshot().note, KEPT.size]).toEqual([['change object/order', 'change number/orders'], [], null, '', 0])
    expect(again.getSnapshot().outcome!.saved.entries.map(({ became }) => became)).toEqual(['draft', 'draft'])
    expect([...again.getSnapshot().outcome!.names]).toEqual([['object/order', 'Purchase'], ['number/orders', 'Purchases']])
  })
  test('is for one person in one organisation', async () => {
    const map = new FakeMap()
    const desk = deskOf(map)
    await desk.read(['object/order'])
    desk.step(named('object/order', 'Purchase'))
    const [[place]] = [...KEPT] as [[string, string]]
    expect(place).toBe('nexgile.studio.unsent..map.company.test.graph')
    expect(new Desk({ ...map.calls, name: 'company.other' }, async () => undefined).getSnapshot().nets).toEqual([])
  })
  test('an answer that gets lost is asked for again with the same key, also after a reload, and nothing is saved twice', async () => {
    for (const fate of ['after', 'before'] as const) {
      KEPT.clear()
      const map = new FakeMap()
      const desk = deskOf(map)
      await desk.read(['object/order'])
      desk.step(named('object/order', 'Purchase'))
      map.fate = [fate]
      await desk.save(false)
      expect([desk.getSnapshot().saving, desk.getSnapshot().nets.length, (desk.getSnapshot().problem as PlatformApiError).code]).toEqual([null, 1, 'network'])
      const after = deskOf(map)
      after.goOn()
      await until(() => after.getSnapshot().saving === null)
      expect([map.done, after.getSnapshot().work.steps, map.rows.get('object/order')!.text.content.title]).toEqual([['change object/order'], [], 'Purchase'])
    }
  })
  test('whoever goes on after a lost answer first gets that answer, and then saves the rest', async () => {
    const map = new FakeMap()
    const desk = deskOf(map)
    await desk.read(['object/order'])
    desk.step(named('object/order', 'Purchase'))
    map.fate = ['after']
    await desk.save(false)
    desk.step(named('number/orders', 'Purchases'))
    desk.step(named('object/order', 'Purchases'))
    await desk.save(false)
    expect([map.done, map.rows.get('object/order')!.text.content.title, desk.getSnapshot().problem]).toEqual([['change object/order', 'change object/order', 'change number/orders'].sort(), 'Purchases', null].map((one) => (Array.isArray(one) ? expect.arrayContaining(one) : one)))
    // and whoever took it back gets it taken back
    desk.step((_, id) => make(desk.getSnapshot().now, textOf('word', 'sale', { title: 'Sale' }), id))
    map.fate = ['after']
    await desk.save(false)
    desk.undo()
    await desk.save(false)
    expect([map.done.slice(-2), map.rows.has('word/sale'), desk.getSnapshot().work.steps]).toEqual([['make word/sale', 'take_out word/sale'], false, []])
  })
  test('what was taken back after a lost answer is not sent by itself when the line is back', async () => {
    const map = new FakeMap()
    const desk = deskOf(map)
    await desk.read(['object/order'])
    desk.step(named('object/order', 'Purchase'))
    map.fate = ['before']
    await desk.save(false)
    desk.undo()
    desk.goOn()
    expect([desk.getSnapshot().saving, map.done]).toEqual([null, []])
    desk.redo()
    desk.goOn()
    await until(() => desk.getSnapshot().saving === null)
    expect([map.done, desk.getSnapshot().work.steps]).toEqual([['change object/order'], []])
  })
  test('whoever is signed out while an answer is open still gets that answer, and not a change of their own as that of somebody else', async () => {
    for (const status of [401, 403, 429]) {
      KEPT.clear()
      const map = new FakeMap()
      const desk = deskOf(map)
      await desk.read(['object/order'])
      desk.step(named('object/order', 'Purchase'))
      map.fate = ['after', new PlatformApiError({ status, code: status === 401 ? 'unauthenticated' : status === 403 ? 'forbidden' : 'rate_limited', message: 'no' })]
      await desk.save(false)
      desk.step(named('number/orders', 'Purchases'))
      await desk.save(false)
      expect((desk.getSnapshot().problem as PlatformApiError).status).toBe(status)
      await desk.save(false)
      expect([map.done, desk.getSnapshot().clashes.size, desk.getSnapshot().problem, desk.getSnapshot().work.steps]).toEqual([['change object/order', 'change number/orders'], 0, null, []])
    }
  })
  test('whoever presses Save when the sign-in has ended finds it saved after the next one', async () => {
    const map = new FakeMap()
    const desk = deskOf(map)
    await desk.read(['object/order'])
    desk.step(named('object/order', 'Purchase'))
    map.fate = [new PlatformApiError({ status: 401, code: 'unauthenticated', message: 'no' })]
    await desk.save(false)
    expect(map.done).toEqual([])
    const after = deskOf(map)
    after.goOn()
    await until(() => after.getSnapshot().saving === null)
    expect([map.done, after.getSnapshot().work.steps]).toEqual([['change object/order'], []])
  })
  test('a request that the service still works on is waited for', async () => {
    const map = new FakeMap()
    const desk = deskOf(map)
    await desk.read(['object/order'])
    desk.step(named('object/order', 'Purchase'))
    map.fate = ['busy', 'busy', 'busy']
    const seen = new Set<unknown>()
    desk.subscribe(() => seen.add(desk.getSnapshot().saving))
    await desk.save(false)
    expect([map.done, [...seen], desk.getSnapshot().problem]).toEqual([['change object/order'], ['now', 'long', null], null])
  })
  test('while it is saved nothing else is changed, and two presses are one', async () => {
    const map = new FakeMap()
    const desk = deskOf(map)
    await desk.read(['object/order'])
    desk.step(named('object/order', 'Purchase'))
    const both = [desk.save(false), desk.save(false)]
    expect([desk.step(named('object/order', 'Other')), desk.getSnapshot().saving]).toEqual([false, 'now'])
    desk.undo()
    await Promise.all(both)
    expect([map.done, map.rows.get('object/order')!.text.content.title]).toEqual([['change object/order'], 'Purchase'])
  })

  test('when somebody else changed the same entry, both texts are there, and nothing is written over in silence', async () => {
    const map = new FakeMap()
    const desk = deskOf(map)
    await desk.read(['object/order'])
    desk.step(named('object/order', 'Purchase'))
    desk.step(named('number/orders', 'Purchases'))
    map.write('object/order', { ...map.rows.get('object/order')!.text.content, title: 'Sales order' })
    await desk.save(false)
    const { clashes, meanwhile, nets } = desk.getSnapshot()
    expect([map.done, meanwhile, clashes.get('object/order')!.text.content.title, nets.length]).toEqual([[], { is: 'changed', keys: ['object/order'] }, 'Sales order', 2])
    // it is still there after a reload, as soon as the page has looked
    const again = deskOf(map)
    await again.look()
    expect([...again.getSnapshot().clashes.keys()]).toEqual(['object/order'])
    expect(again.decide('object/order', 'theirs').map(({ what }) => what.do)).toEqual(['rename'])
    expect([titles(again.getSnapshot().now)['object/order'], again.getSnapshot().nets.map(({ key }) => key)]).toEqual(['Sales order', ['number/orders']])
    desk.decide('object/order', 'mine')
    await desk.save(false)
    expect([map.done, map.rows.get('object/order')!.text.content.title]).toEqual([['change object/order', 'change number/orders'], 'Purchase'])
  })
  test('an entry that somebody approved a second ago says what it said: the person is told, and presses once more', async () => {
    const map = new FakeMap()
    map.write('object/order', { ...map.rows.get('object/order')!.text.content, title: 'Order.' })
    const desk = deskOf(map)
    await desk.read(['object/order'])
    desk.step(named('object/order', 'Purchase'))
    map.approve('object/order')
    await desk.save(false)
    expect([map.done, desk.getSnapshot().meanwhile, desk.getSnapshot().clashes.size]).toEqual([[], { is: 'approved', keys: ['object/order'] }, 0])
    await desk.save(false)
    expect(map.done).toEqual(['change object/order'])
  })
  test('the same is said when the page hears of it before the press', async () => {
    const map = new FakeMap()
    map.write('object/order', { ...map.rows.get('object/order')!.text.content, title: 'Order.' })
    const desk = deskOf(map)
    await desk.read(['object/order', 'object/customer'])
    desk.step(named('object/order', 'Purchase'))
    map.approve('object/order')
    await desk.look()
    expect([map.done, desk.getSnapshot().meanwhile, desk.getSnapshot().clashes.size]).toEqual([[], { is: 'approved', keys: ['object/order'] }, 0])
    await desk.save(false)
    expect([map.done, desk.getSnapshot().meanwhile]).toEqual([['change object/order'], null])
    // what they have not changed is nothing to tell
    map.approve('object/customer')
    await desk.look()
    await desk.read(['object/customer'])
    expect(desk.getSnapshot().meanwhile).toBeNull()
  })
  test('an entry that is not there any more is left alone, with what was built on it', async () => {
    const map = new FakeMap()
    const desk = deskOf(map)
    await desk.read(['object/customer', 'object/buyer', 'object/order'])
    desk.step(joinThem)
    desk.step(named('thing/customer', 'Client'))
    desk.step(named('number/orders', 'Purchases'))
    map.rows.delete('number/orders')
    await desk.look()
    expect([...desk.getSnapshot().clashes]).toEqual([['number/orders', null]])
    desk.decide('number/orders', 'theirs')
    expect(desk.getSnapshot().work.steps.map(({ what }) => what.do)).toEqual(['join', 'rename'])
  })
  test('a new entry never takes the id of one that somebody else has made meanwhile, and what came with it follows', async () => {
    const map = new FakeMap()
    const desk = deskOf(map)
    await desk.read(['object/customer', 'object/buyer'])
    desk.step(joinThem)
    desk.step((now, id) => make(now, textOf('word', 'client', { title: 'Client', stands_for: { thing: 'customer' } }), id))
    map.write('thing/customer', { title: 'Somebody else' })
    await desk.save(false)
    expect([map.done, desk.getSnapshot().meanwhile?.is, titles(desk.getSnapshot().now)]).toEqual([[], 'taken', expect.objectContaining({ 'thing/customer': 'Somebody else', 'thing/customer-2': 'Customer' })])
    await desk.save(false)
    expect([map.rows.get('thing/customer')!.text.content.title, map.rows.get('thing/customer-2')!.text.content.title, map.rows.get('word/client')!.text.content.stands_for]).toEqual(['Somebody else', 'Customer', { thing: 'customer-2' }])
  })
  test('what another tab of the same person has saved already is not saved once more, and nothing is left to save', async () => {
    const map = new FakeMap()
    const first = deskOf(map)
    await first.read(['object/order'])
    first.step(named('object/order', 'Purchase'))
    first.step((now, id) => make(now, textOf('word', 'sale', { title: 'Sale' }), id))
    const twin = deskOf(map)
    await first.save(false)
    await twin.save(false)
    expect([map.done.toSorted(), twin.getSnapshot().meanwhile, twin.getSnapshot().work.steps, twin.getSnapshot().problem]).toEqual([['change object/order', 'make word/sale'], { is: 'there', keys: ['object/order', 'word/sale'] }, [], null])
  })
  test('an entry of which only the decision is another one is named, and not called approved', async () => {
    const map = new FakeMap()
    const desk = deskOf(map)
    await desk.read(['object/order'])
    desk.step(named('object/order', 'Purchase'))
    map.write('object/order', { ...map.rows.get('object/order')!.text.content })
    await desk.save(false)
    expect([map.done, desk.getSnapshot().meanwhile]).toEqual([[], { is: 'moved', keys: ['object/order'] }])
    await desk.save(false)
    expect(map.rows.get('object/order')!.text.content.title).toBe('Purchase')
  })
  test('what a browser has no room for is still there, and the person is told', async () => {
    const map = new FakeMap()
    const desk = deskOf(map)
    await desk.read(['object/order'])
    Object.assign(globalThis, { window: { sessionStorage: { ...storage, setItem: () => { throw new Error('full') } } } })
    desk.step(named('object/order', 'Purchase'))
    expect([desk.getSnapshot().isLoose, desk.getSnapshot().nets.length]).toEqual([true, 1])
  })
  test('what the browser kept and nobody can read is left out, without an error', () => {
    KEPT.set('nexgile.studio.unsent..map.company.test.graph', JSON.stringify({ base: [{ text: 1 }], work: { steps: [], at: 0 }, note: '', sending: null }))
    expect(deskOf(new FakeMap()).getSnapshot().work.steps).toEqual([])
  })
})

describe('the graph with the changes of one person', () => {
  const entries = (map: FakeMap): GraphEntry[] => [...map.rows.values()].flatMap(({ text, state }) => graphEntryOf({ kind: text.kind, content: { ...text.content, id: text.id, title: String(text.content.title) } as never, state: state as 'draft' }) ?? []).map((entry) => ({ ...entry, sources: entry.id === 'buyer' ? ['erp'] : ['crm'] }))
  test('without a change it is the same list', () => { const all = entries(new FakeMap()); expect(withChanges(all, [])).toBe(all) })
  test('a joined thing stands in the sources of both, its lines follow, and what goes out is gone with its lines', async () => {
    const map = new FakeMap()
    const desk = deskOf(map)
    const all = entries(map)
    await desk.read(['object/customer', 'object/buyer'])
    desk.step(joinThem)
    const thing = withChanges(all, desk.getSnapshot().nets).find(({ kind }) => kind === 'thing')!
    expect([thing.sources, thing.parts, thing.state]).toEqual([['crm', 'erp'], ['object/customer', 'object/buyer'], 'draft'])
    await desk.read(['object/order'])
    desk.step((now, id) => takeOutStep(now, 'object/order', id))
    expect(withChanges(all, desk.getSnapshot().nets).map(({ kind, id }) => `${kind}/${id}`).sort()).toEqual(['object/buyer', 'object/customer', 'thing/customer'])
  })
  test('what is saved stays in the picture until the map was read again', async () => {
    const map = new FakeMap()
    const all = entries(map)
    let during: readonly GraphEntry[] = []
    const desk: Desk = new Desk(map.calls, async () => { during = withChanges(all, desk.getSnapshot().nets, desk.getSnapshot().lag) }, async () => undefined)
    await desk.read(['object/order'])
    desk.step(named('object/order', 'Purchase'))
    await desk.save(false)
    expect([during.find(({ id }) => id === 'order')!.title, desk.getSnapshot().lag]).toEqual(['Purchase', []])
  })
})

async function until(isSo: () => boolean): Promise<void> {
  for (let at = 0; at < 500 && !isSo(); at++) await new Promise((go) => { setTimeout(go, 1) })
  expect(isSo()).toBe(true)
}
