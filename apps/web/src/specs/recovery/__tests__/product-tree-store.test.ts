/** WHL-2: changes of the tree on their way to the service: they show at once, arrive one after another and once, and none is lost or made over somebody else's. */
import { describe, expect, test } from 'bun:test'
import type { RecoveryTreeFeatureChange } from '@nexgile/platform-client'
import { isUnsent } from '../product-tree'
import { ProductTreeStore } from '../product-tree-store'
import { newTree, refusedWith, tree, TreeService } from './tree-fixtures'

async function open(service = new TreeService()) {
  const { client } = service
  const call = (name: string, body?: unknown, idempotencyKey?: string) => (client.call as never as (n: string, i: unknown, o?: unknown) => Promise<never>)(name, body ? { body } : {}, idempotencyKey ? { idempotencyKey } : undefined)
  const store = new ProductTreeStore({
    read: () => call('specs.recovery.tree.get'),
    change: (changes, key) => call('specs.recovery.tree.change', { changes }, key),
    undo: (version) => call('specs.recovery.tree.undo', { version }),
    ask: (text, key) => call('specs.recovery.tree.ask', { text }, key),
    answer: (answer) => call('specs.recovery.tree.answer', answer),
  })
  await store.read()
  const id = (code: string) => store.get().features.find((f) => f.code === code)!.id
  const nameOf = (code: string) => store.get().features.find((f) => f.code === code)?.name
  const rename = (code: string, name: string): RecoveryTreeFeatureChange => ({ do: 'rename', id: id(code), version: store.get().features.find((f) => f.code === code)!.version, name })
  const sent = () => service.calls.filter((c) => c.name === 'specs.recovery.tree.change').length
  return { service, store, id, nameOf, rename, sent }
}
const gate = () => {
  let let_ = () => {}
  const through = new Promise<void>((resolve) => { let_ = resolve })
  return { through, open: () => let_() }
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('a change', () => {
  test('shows at once and is stored; a second one of the same feature waits for it', async () => {
    const { service, store, nameOf, rename, sent } = await open()
    const { through, open: go } = gate()
    service.before = (name) => (name.endsWith('change') ? through : undefined)
    expect(store.change(rename('CAT', 'One'))).toBeNull()
    expect(store.change(rename('CAT', 'Two'))).toBeNull()
    expect([nameOf('CAT'), store.get().isSaving, sent()]).toEqual(['Two', true, 1])
    go()
    expect(await store.settled()).toMatchObject({ isAsSeen: true })
    expect([nameOf('CAT'), store.get().isSaving, sent(), store.get().tree!.version]).toEqual(['Two', false, 2, 3])
    expect(service.now.features.find((f) => f.code === 'CAT')!.name).toBe('Two')
  })
  test('that cannot be made is not even sent', async () => {
    const { store, id, sent } = await open()
    expect(store.change({ do: 'move', id: id('CAT'), version: 1, parentId: id('CAT-B') })).toBe('cycle')
    expect(store.change({ do: 'rename', id: id('CAT'), version: 1, code: 'BSK' })).toBe('code_taken')
    expect(sent()).toBe(0)
  })
  test('that adds a feature has an id of the page until the answer comes', async () => {
    const { store } = await open()
    store.change({ do: 'add', parentId: null, name: 'Gift cards', sentence: 'Buy and redeem' })
    const own = () => store.get().features.filter((f) => f.name === 'Gift cards')
    expect(own().map((f) => isUnsent(f.id))).toEqual([true])
    await store.settled()
    expect(own().map((f) => isUnsent(f.id))).toEqual([false])
  })
  test('draws only the features that are other ones', async () => {
    const { store, id, rename } = await open()
    const before = new Map(store.get().features.map((f) => [f.id, f]))
    store.change(rename('CAT', 'Other'))
    await store.settled()
    expect(store.get().features.filter((f) => before.get(f.id) !== f).map((f) => f.id)).toEqual([id('CAT')])
    // and with every answer after it
    for (let i = 0; i < 3; i++) {
      const shown = new Set(store.get().features)
      await store.read()
      expect(store.get().features.filter((f) => !shown.has(f))).toEqual([])
    }
  })
})

describe('without an answer', () => {
  for (const [what, code, status] of [['the line is gone', 'network', 0], ['the service answers 500', 'internal', 500], ['too many requests', 'rate_limited', 429]] as const) {
    test(`the change stays and can be sent again: ${what}`, async () => {
      const { service, store, nameOf, rename } = await open()
      service.before = (name) => { if (name.endsWith('change')) throw refusedWith(code, undefined, status) }
      store.change(rename('CAT', 'Kept'))
      expect(await store.settled()).toBeNull()
      expect([nameOf('CAT'), store.get().stuck?.is, store.get().isSaving]).toEqual(['Kept', 'unsent', false])
      // what the person does meanwhile waits behind it
      store.change(rename('BSK', 'Also kept'))
      service.before = () => {}
      expect(store.retry()).toBeNull()
      await store.settled()
      expect([service.now.version, store.get().stuck, nameOf('CAT'), nameOf('BSK')]).toEqual([3, null, 'Kept', 'Also kept'])
    })
  }
  test('one that did arrive is not made twice', async () => {
    const { service, store } = await open()
    service.before = (name) => (name.endsWith('change') ? 'lost' : undefined)
    store.change({ do: 'add', parentId: null, name: 'Gift cards', sentence: '' })
    await store.settled()
    service.before = () => {}
    store.retry()
    await store.settled()
    expect(service.now.features.filter((f) => f.name === 'Gift cards')).toHaveLength(1)
    expect(store.get().features.filter((f) => f.name === 'Gift cards')).toHaveLength(1)
  })
  test('the person can also leave it', async () => {
    const { service, store, nameOf, rename } = await open()
    service.before = (name) => { if (name.endsWith('change')) throw refusedWith('network', undefined, 0) }
    store.change(rename('CAT', 'Not kept'))
    await store.settled()
    store.drop()
    expect([nameOf('CAT'), store.get().stuck]).toEqual(['Catalogue and search', null])
    expect(await store.settled()).not.toBeNull()
  })
})

describe('two people', () => {
  test('the second one is told, sees the tree of now, and can still ask for it', async () => {
    const { service, store, id, nameOf, rename } = await open()
    service.change({ do: 'rename', id: id('CAT'), version: 1, name: 'Theirs' })
    store.change(rename('CAT', 'Mine'))
    store.change(rename('BSK', 'My basket'))
    expect(await store.settled()).toBeNull()
    await tick()
    const { stuck } = store.get()
    expect([stuck?.is, stuck?.changes.length, stuck?.problem.key]).toEqual(['refused', 2, 'specs.recovery.tree.refused.changed'])
    expect([nameOf('CAT'), nameOf('BSK')]).toEqual(['Theirs', 'Basket'])
    expect(store.retry()).toBeNull()
    await store.settled()
    expect([nameOf('CAT'), nameOf('BSK'), store.get().stuck]).toEqual(['Mine', 'My basket', null])
  })
  test('who did the same as the other one is told nothing: it is as they wanted it', async () => {
    const { service, store, id, nameOf, rename } = await open()
    const said: unknown[] = []
    store.subscribe(() => said.push(store.get().stuck))
    service.change({ do: 'rename', id: id('CAT'), version: 1, name: 'Same' })
    service.change({ do: 'leave_out', id: id('AST'), version: 1 })
    store.change(rename('CAT', 'Same'), { do: 'leave_out', id: id('AST'), version: 1 })
    expect(await store.settled()).toMatchObject({ isAsSeen: true })
    expect([nameOf('CAT'), store.get().features.find((f) => f.code === 'AST')!.state, store.get().isSaving]).toEqual(['Same', 'left_out', false])
    expect(said.filter(Boolean)).toEqual([])
  })
  test('a part of it that the other one did not do is still asked for', async () => {
    const { service, store, id, nameOf, rename } = await open()
    service.change({ do: 'leave_out', id: id('AST'), version: 1 })
    store.change({ do: 'leave_out', id: id('AST'), version: 1 }, rename('CAT', 'Mine'))
    expect(await store.settled()).toBeNull()
    expect([store.get().stuck?.is, nameOf('CAT')]).toEqual(['refused', 'Catalogue and search'])
    expect(store.retry()).toBeNull()
    await store.settled()
    expect([nameOf('CAT'), store.get().stuck]).toEqual(['Mine', null])
  })
  test('changes of two features go both, and the page knows that somebody else was there', async () => {
    const { service, store, id, nameOf, rename } = await open()
    service.change({ do: 'rename', id: id('CAT'), version: 1, name: 'Theirs' })
    store.change(rename('BSK', 'Mine'))
    expect(await store.settled()).toMatchObject({ isAsSeen: false })
    expect([nameOf('CAT'), nameOf('BSK')]).toEqual(['Theirs', 'Mine'])
    store.seen()
    expect(await store.settled()).toMatchObject({ isAsSeen: true })
  })
  test('a change of a feature that is gone cannot be asked for again', async () => {
    const { service, store, id, rename } = await open()
    service.change({ do: 'join', id: id('AST'), version: 1, into: id('CAT'), intoVersion: 1 })
    store.change(rename('AST', 'Assistant'))
    await store.settled()
    await tick()
    expect(store.retry()).toBe('gone')
    expect(store.get().features.some((f) => f.name === 'Assistant')).toBe(false)
  })
})

describe('reading', () => {
  test('waits for a change that is on its way, and an older answer is no news', async () => {
    const { service, store, nameOf, rename } = await open()
    const { through, open: go } = gate()
    service.before = (name) => (name.endsWith('change') ? through : undefined)
    store.change(rename('CAT', 'Mine'))
    await store.read()
    expect(service.calls.filter((c) => c.name.endsWith('tree.get'))).toHaveLength(1)
    go()
    await store.settled()
    await tick()
    expect(service.calls.filter((c) => c.name.endsWith('tree.get'))).toHaveLength(2)
    expect(nameOf('CAT')).toBe('Mine')
  })
  test('one that was asked before a change does not take it back', async () => {
    const { service, store, nameOf, rename } = await open()
    const { through, open: go } = gate()
    const before = structuredClone(service.now)
    service.before = (name) => (name.endsWith('get') ? through : undefined)
    const slow = store.read()
    store.change(rename('CAT', 'Mine'))
    await store.settled()
    service.now = { ...service.now, features: before.features }
    go()
    await slow
    expect(nameOf('CAT')).toBe('Mine')
  })
  test('a tree that cannot be read says why, and the one that is there stays', async () => {
    const { service, store } = await open()
    service.before = () => { throw refusedWith('internal', undefined, 500) }
    await store.read()
    expect([store.get().problem !== null, store.get().features.length]).toEqual([true, 23])
    service.before = () => {}
    await store.read()
    expect(store.get().problem).toBeNull()
  })
})

test('undo takes the last change back, and what is on its way is stored before', async () => {
  const { service, store, nameOf, rename } = await open()
  store.change(rename('CAT', 'Mine'))
  await store.undo()
  expect([nameOf('CAT'), service.now.version]).toEqual(['Catalogue and search', 3])
})

test('a question in words goes after the changes, and the answer shows that the agent works on it', async () => {
  const { service, store, rename } = await open(new TreeService(tree()))
  store.change(rename('CAT', 'Mine'))
  await store.ask('Put the returns under orders', 'k1')
  expect(service.calls.map((c) => c.name.split('.').at(-1))).toEqual(['get', 'change', 'ask'])
  expect(store.get().tree!.ask).toMatchObject({ state: 'working', text: 'Put the returns under orders' })
})

test('an answer tells which ideas it asks for, and nothing where a change could not be stored (#2421)', async () => {
  const first = newTree()
  const idOf = (code: string) => first.features.find((f) => f.code === code)!.id
  const questions = first.questions!.map((q) => (q.id === 'q1' ? { ...q, options: [{ ...q.options[0]!, wants: [idOf('LOG-E'), idOf('SUP')] }, q.options[1]!] } : q))
  const { service, store, rename } = await open(new TreeService({ ...first, questions }))
  // "Keeping the suppliers" was asked for before
  expect(await store.answerQuestion({ questionId: 'q1', option: 0 })).toEqual({ asked: ['Seeing who did what', 'Taking the record along'], version: service.now.version })
  expect(await store.answerQuestion({ questionId: 'q2', option: 0 })).toEqual({ asked: [], version: service.now.version })
  service.before = () => 'lost'
  store.change(rename('SUP', 'Mine'))
  for (let i = 0; i < 100 && store.get().stuck === null; i++) await tick()
  expect(store.get().stuck?.is).toBe('unsent')
  service.before = () => {}
  expect(await store.answerQuestion({ questionId: 'q2', option: 1 })).toBeNull()
  expect(service.calls.filter((c) => c.name.endsWith('.answer'))).toHaveLength(2)
})
