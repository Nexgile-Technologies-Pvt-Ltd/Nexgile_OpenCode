/** WHL-2: the tree of a product: its order and codes, each change with what it refuses, what no change may ever break, and the estimate. */
import { describe, expect, test } from 'bun:test'
import { ID_PREFIX_REGEX } from '../requirement-ids.ts'
import { ASSUMED_TREE_RATES, branchesFor, branchOf, builtOf, changeTree, chosenBranches, decideTree, codeFor, familiesWithin, inOrder, isToWrite, partsOf, requirementsOf, TREE_MODEL_FACTORS, treeCount, treeDecision, treeEstimate, isWrittenAlready, treeOfDraft, type DraftFeature, type ProductFeature, type ProductTreeChange, type ProductTreeContext, type ProductTreeResult } from '../product-tree.ts'

let ids = 0
const newId = () => `f${String(++ids).padStart(4, '0')}`
const limits = { features: 1_000, levels: 5, sentenceChars: 300, places: 300, sources: 50, differences: 50 }
const ctx: ProductTreeContext = { by: 'person', newId, limits }
const place = (path: string, files: number, repository = 'acme/shop') => ({ repositoryId: null, repository, path, files })

const SHOP: DraftFeature[] = [
  { name: 'Catalogue and search', code: 'CAT', files: 0, parts: [{ name: 'Browse and filter', files: 30, places: [place('src/catalogue/', 30)] }, { name: 'Search by meaning', files: 9 }] },
  { name: 'Basket', code: 'BSK', files: 12, sentence: 'A person keeps what they want to buy', parts: [{ name: 'Change a basket', files: 4 }] },
  { name: 'Checkout and orders', code: 'ORD', files: 40, places: [place('src/orders/new/', 25), place('src/orders/old/', 15)], parts: [{ name: 'Place an order', files: 10 }, { name: 'Cancel an order', files: 6, parts: [{ name: 'Give the money back', files: 2 }] }] },
  { name: 'Returns', code: 'RET', files: 8, sentence: 'A person sends something back', places: [place('src/returns/', 8)] },
]
const shop = (draft = SHOP) => treeOfDraft(draft, ctx)
const named = (tree: readonly ProductFeature[], name: string) => tree.find((f) => f.name === name)!
const of = (tree: readonly ProductFeature[], name: string) => ({ id: named(tree, name).id, version: named(tree, name).version })
const make = (tree: readonly ProductFeature[], ...changes: ProductTreeChange[]): ProductFeature[] => {
  let now = [...tree]
  for (const change of changes) {
    const made = changeTree(now, change, ctx)
    if (!made.ok) throw new Error(`refused: ${made.reason}`)
    now = made.features
  }
  return now
}
const refusal = (made: ProductTreeResult) => (made.ok ? 'made' : made.reason)
const drawn = (tree: readonly ProductFeature[]) => inOrder(tree).map(({ feature, level }) => `${'  '.repeat(level - 1)}${feature.code} ${feature.name}${feature.state === 'in' ? '' : ' (out)'}`)
const files = (tree: readonly ProductFeature[]) => tree.reduce((n, f) => n + f.files, 0)

test('who chooses a feature chooses everything under it and the ones above it, each once', () => {
  const tree = shop()
  const chosen = (...names: string[]) => chosenBranches(tree, names.map((name) => named(tree, name).id)).map((f) => f.name)
  expect(chosen('Returns')).toEqual(['Returns'])
  expect(chosen('Checkout and orders')).toEqual(['Checkout and orders', 'Place an order', 'Cancel an order', 'Give the money back'])
  expect(chosen('Give the money back')).toEqual(['Checkout and orders', 'Cancel an order', 'Give the money back'])
  expect(chosen('Give the money back', 'Checkout and orders', 'Returns')).toHaveLength(5)
  expect(chosenBranches(tree, ['nobody'])).toEqual([])
  expect(chosenBranches(tree, [])).toEqual([])
})

describe('a tree from an answer', () => {
  test('every feature has a code of its place, and each code once', () => {
    expect(drawn(shop())).toEqual(['CAT Catalogue and search', '  CAT-B Browse and filter', '  CAT-S Search by meaning', 'BSK Basket', '  BSK-C Change a basket', 'ORD Checkout and orders', '  ORD-P Place an order', '  ORD-C Cancel an order', '    ORD-C-G Give the money back', 'RET Returns'])
  })
  test('a code that is badly written or there already is made from the name', () => {
    const tree = shop([{ name: 'Orders', code: 'ORD' }, { name: 'Old orders', code: 'ORD' }, { name: 'Payments', code: 'pay ments' }, { name: '支払い' }, { name: '返品' }])
    expect(new Set(tree.map((f) => f.code)).size).toBe(5)
    for (const f of tree) expect(f.code).toMatch(ID_PREFIX_REGEX)
  })
  test('what is deeper than five levels hangs under the last one, and nothing is lost', () => {
    const deep = (n: number): DraftFeature => ({ name: `Level ${n}`, files: 1, parts: n < 8 ? [deep(n + 1)] : [] })
    const tree = shop([deep(1)])
    expect(tree).toHaveLength(8)
    expect(Math.max(...inOrder(tree).map((o) => o.level))).toBe(5)
    expect(new Set(tree.map((f) => f.code)).size).toBe(8)
    expect(partsOf(tree).get(named(tree, 'Level 4').id)!.map((f) => [f.name, f.position])).toEqual([['Level 5', 1], ['Level 6', 2], ['Level 7', 3], ['Level 8', 4]])
  })
  test('codes stay free with many features of the same name', () => {
    const taken = new Set<string>()
    for (let i = 0; i < 400; i++) taken.add(codeFor('Orders', 'ORD', taken))
    expect(taken.size).toBe(400)
    for (const code of taken) expect(code).toMatch(ID_PREFIX_REGEX)
  })
  test('without room for another letter a part gets a code of its own', () => {
    const above = 'A-B-C-ABCDEFGHIJ'
    expect(codeFor('Orders', above, new Set([above]))).toMatch(ID_PREFIX_REGEX)
  })
})

describe('changes', () => {
  test('a name, a sentence and a code; the codes under it follow', () => {
    const tree = shop()
    const now = make(tree, { do: 'rename', ...of(tree, 'Checkout and orders'), name: 'Orders', sentence: 'A person buys', code: 'BUY' })
    expect(drawn(now).slice(5, 9)).toEqual(['BUY Orders', '  BUY-P Place an order', '  BUY-C Cancel an order', '    BUY-C-G Give the money back'])
    expect(named(now, 'Orders')).toMatchObject({ sentence: 'A person buys', changed: ['code', 'name', 'sentence'], changedBy: 'person', version: 2 })
    // what is not touched is the same object, so that no row is drawn again
    expect(named(now, 'Basket')).toBe(named(tree, 'Basket'))
  })
  test('the same name again changes nothing', () => {
    const tree = shop()
    expect(changeTree(tree, { do: 'rename', ...of(tree, 'Basket'), name: 'Basket' }, ctx)).toMatchObject({ ok: true, touched: [], removed: [] })
  })
  test('a code that another feature has is refused', () => {
    const tree = shop()
    expect(refusal(changeTree(tree, { do: 'rename', ...of(tree, 'Basket'), code: 'CAT' }, ctx))).toBe('code_taken')
  })
  test('"put the returns under orders": it gets the code of its place', () => {
    const tree = shop()
    const now = make(tree, { do: 'move', ...of(tree, 'Returns'), parentId: named(tree, 'Checkout and orders').id })
    expect(drawn(now).slice(5)).toEqual(['ORD Checkout and orders', '  ORD-P Place an order', '  ORD-C Cancel an order', '    ORD-C-G Give the money back', '  ORD-RET Returns'])
    expect(named(now, 'Returns').changed).toEqual(['moved'])
    // the word that people know it by is taken there: one from its name
    const taken = make(tree, { do: 'rename', ...of(tree, 'Place an order'), code: 'ORD-RET' })
    expect(named(make(taken, { do: 'move', ...of(taken, 'Returns'), parentId: named(taken, 'Checkout and orders').id }), 'Returns').code).toBe('ORD-R')
  })
  test('a code that a person chose stays, and so does the one of a page that the project has', () => {
    const tree = shop()
    const own = make(tree, { do: 'rename', ...of(tree, 'Place an order'), code: 'BUY' })
    expect(named(make(own, { do: 'move', ...of(own, 'Place an order'), parentId: named(own, 'Basket').id }), 'Place an order').code).toBe('BUY')
    const paged = tree.map((f) => (f.name === 'Returns' ? { ...f, documentId: 'd1' } : f))
    expect(named(make(paged, { do: 'move', ...of(paged, 'Returns'), parentId: named(paged, 'Basket').id }), 'Returns').code).toBe('RET')
  })
  test('the order: first, after another one, last; the ones beside it keep their version', () => {
    const tree = shop()
    const tops = (t: readonly ProductFeature[]) => partsOf(t).get(null)!.map((f) => f.code)
    expect(tops(make(tree, { do: 'move', ...of(tree, 'Returns'), parentId: null, after: null }))).toEqual(['RET', 'CAT', 'BSK', 'ORD'])
    expect(tops(make(tree, { do: 'move', ...of(tree, 'Returns'), parentId: null, after: named(tree, 'Basket').id }))).toEqual(['CAT', 'BSK', 'RET', 'ORD'])
    const last = changeTree(tree, { do: 'move', ...of(tree, 'Basket'), parentId: null }, ctx)
    expect(last.ok && [tops(last.features), last.touched]).toEqual([['CAT', 'ORD', 'RET', 'BSK'], [named(tree, 'Basket').id]])
    if (last.ok) expect(partsOf(last.features).get(null)!.map((f) => f.position)).toEqual([1, 2, 3, 4])
    // two people move two features at the same time
    expect(tops(make(tree, { do: 'move', ...of(tree, 'Returns'), parentId: null, after: null }, { do: 'move', ...of(tree, 'Basket'), parentId: null }))).toEqual(['RET', 'CAT', 'ORD', 'BSK'])
  })
  test('to where it is already: nothing changes', () => {
    const tree = shop()
    expect(changeTree(tree, { do: 'move', ...of(tree, 'Returns'), parentId: null }, ctx)).toMatchObject({ ok: true, touched: [] })
  })
  test('not under itself, not deeper than five levels, not after one that is elsewhere', () => {
    const tree = shop()
    const orders = named(tree, 'Checkout and orders').id
    expect(refusal(changeTree(tree, { do: 'move', ...of(tree, 'Checkout and orders'), parentId: named(tree, 'Give the money back').id }, ctx))).toBe('cycle')
    expect(refusal(changeTree(tree, { do: 'move', ...of(tree, 'Checkout and orders'), parentId: orders }, ctx))).toBe('cycle')
    expect(refusal(changeTree(tree, { do: 'move', ...of(tree, 'Returns'), parentId: orders, after: named(tree, 'Basket').id }, ctx))).toBe('gone')
    expect(refusal(changeTree(tree, { do: 'move', ...of(tree, 'Returns'), parentId: 'nobody' }, ctx))).toBe('gone')
    const four = make(tree, { do: 'add', parentId: named(tree, 'Give the money back').id, name: 'By card', sentence: '' })
    expect(refusal(changeTree(four, { do: 'move', ...of(four, 'Cancel an order'), parentId: named(four, 'Browse and filter').id }, ctx))).toBe('made')
    const five = make(four, { do: 'add', parentId: named(four, 'By card').id, name: 'The same day', sentence: '' })
    expect(refusal(changeTree(five, { do: 'add', parentId: named(five, 'The same day').id, name: 'More', sentence: '' }, ctx))).toBe('too_deep')
    expect(refusal(changeTree(five, { do: 'move', ...of(five, 'Checkout and orders'), parentId: named(five, 'Basket').id }, ctx))).toBe('too_deep')
  })
  test('two become one: files, places and parts go along, and both sentences are said', () => {
    const tree = shop()
    const now = make(tree, { do: 'join', ...of(tree, 'Checkout and orders'), into: named(tree, 'Returns').id, intoVersion: 1 })
    expect(drawn(now)).toEqual(['CAT Catalogue and search', '  CAT-B Browse and filter', '  CAT-S Search by meaning', 'BSK Basket', '  BSK-C Change a basket', 'RET Returns', '  RET-P Place an order', '  RET-C Cancel an order', '    RET-C-G Give the money back'])
    expect(named(now, 'Returns')).toMatchObject({ files: 48, sentence: 'A person sends something back; Checkout and orders', position: 3 })
    expect(named(now, 'Returns').places.map((p) => p.path)).toEqual(['src/returns/', 'src/orders/new/', 'src/orders/old/'])
    expect(files(now)).toBe(files(tree))
  })
  test('a part can go into the one above it, but not the other way round', () => {
    const tree = shop()
    const now = make(tree, { do: 'join', ...of(tree, 'Cancel an order'), into: named(tree, 'Checkout and orders').id, intoVersion: 1 })
    expect(drawn(now).slice(5, 8)).toEqual(['ORD Checkout and orders', '  ORD-P Place an order', '  ORD-G Give the money back'])
    expect(refusal(changeTree(tree, { do: 'join', ...of(tree, 'Checkout and orders'), into: named(tree, 'Cancel an order').id, intoVersion: 1 }, ctx))).toBe('cycle')
    expect(refusal(changeTree(tree, { do: 'join', ...of(tree, 'Basket'), into: named(tree, 'Basket').id, intoVersion: 1 }, ctx))).toBe('cycle')
  })
  test('two that have a page each are not put together, one page goes along', () => {
    const tree = shop().map((f) => (f.name === 'Returns' ? { ...f, documentId: 'd1' } : f))
    expect(named(make(tree, { do: 'join', ...of(tree, 'Returns'), into: named(tree, 'Basket').id, intoVersion: 1 }), 'Basket').documentId).toBe('d1')
    const both = tree.map((f) => (f.name === 'Basket' ? { ...f, documentId: 'd2' } : f))
    expect(refusal(changeTree(both, { do: 'join', ...of(both, 'Returns'), into: named(both, 'Basket').id, intoVersion: 1 }, ctx))).toBe('two_pages')
  })
  test('one is divided: below it, or beside it with some of its places', () => {
    const tree = shop()
    const under = make(tree, { do: 'divide', ...of(tree, 'Returns'), where: 'under', parts: [{ name: 'Ask for a label' }, { name: 'Get the money back', sentence: 'By card' }] })
    expect(drawn(under).slice(9)).toEqual(['RET Returns', '  RET-A Ask for a label', '  RET-G Get the money back'])
    const beside = make(tree, { do: 'divide', ...of(tree, 'Checkout and orders'), where: 'beside', parts: [{ name: 'Old orders', places: [{ repository: 'acme/shop', path: 'src/orders/old/' }] }] })
    expect(partsOf(beside).get(null)!.map((f) => [f.name, f.files, f.places.map((p) => p.path)])).toEqual([['Catalogue and search', 0, []], ['Basket', 12, []], ['Checkout and orders', 25, ['src/orders/new/']], ['Old orders', 15, ['src/orders/old/']], ['Returns', 8, ['src/returns/']]])
    expect(files(beside)).toBe(files(tree))
    expect(refusal(changeTree(tree, { do: 'divide', ...of(tree, 'Returns'), where: 'under', parts: [{ name: 'X', places: [{ repository: 'acme/shop', path: 'src/nowhere/' }] }] }, ctx))).toBe('place_gone')
  })
  test('left out with everything under it, and back with what went with it', () => {
    let tree = shop()
    tree = make(tree, { do: 'leave_out', ...of(tree, 'Place an order'), reason: 'a page of its own' })
    tree = make(tree, { do: 'leave_out', ...of(tree, 'Checkout and orders'), reason: 'not now' })
    expect(tree.filter((f) => f.state === 'left_out').map((f) => [f.name, f.reason])).toEqual([['Checkout and orders', 'not now'], ['Place an order', 'a page of its own'], ['Cancel an order', null], ['Give the money back', null]])
    expect(refusal(changeTree(tree, { do: 'add', parentId: named(tree, 'Cancel an order').id, name: 'X', sentence: '' }, ctx))).toBe('parent_left_out')
    const back = make(tree, { do: 'take_back', ...of(tree, 'Checkout and orders') })
    // it was left out by itself before
    expect(back.filter((f) => f.state === 'left_out').map((f) => f.name)).toEqual(['Place an order'])
    // one part comes back with the ones above it, the others stay out for the reason of the family
    const one = make(tree, { do: 'take_back', ...of(tree, 'Give the money back') })
    expect(one.filter((f) => f.state === 'left_out').map((f) => [f.name, f.reason, f.leftWith])).toEqual([['Place an order', 'a page of its own', null]])
    const other = make(tree, { do: 'take_back', ...of(tree, 'Cancel an order') })
    expect(other.filter((f) => f.state === 'left_out').map((f) => [f.name, f.reason, f.leftWith])).toEqual([['Place an order', 'a page of its own', null], ['Give the money back', 'not now', null]])
    expect(named(back, 'Checkout and orders').changed).toEqual(['taken_back'])
  })
  test('what the program left out is written already, until a person or an agent has a word in it', () => {
    const tree = shop().map((f) => (f.name === 'Basket' ? { ...f, state: 'left_out' as const, reason: 'Shopping basket' } : f));
    const basket = (list: readonly ProductFeature[]) => isWrittenAlready(named(list, 'Basket'));
    expect(basket(tree)).toBe(true);
    // renamed it is still written already; with a reason of its own it is what a person says
    expect(isWrittenAlready(named(make(tree, { do: 'rename', ...of(tree, 'Basket'), name: 'Cart' }), 'Cart'))).toBe(true);
    const said = make(tree, { do: 'leave_out', ...of(tree, 'Basket'), reason: 'Not wanted' });
    expect([basket(said), named(said, 'Basket').reason]).toEqual([false, 'Not wanted']);
    const back = make(tree, { do: 'take_back', ...of(tree, 'Basket') });
    expect([basket(back), named(back, 'Basket').state, named(back, 'Basket').reason]).toEqual([false, 'in', null]);
    expect(basket(make(back, { do: 'leave_out', ...of(back, 'Basket') }))).toBe(false);
    // one that a person added and left out again, and what goes with the feature above it
    const more = make(tree, { do: 'add', parentId: null, name: 'Gift cards', sentence: '' });
    expect(isWrittenAlready(named(make(more, { do: 'leave_out', ...of(more, 'Gift cards') }), 'Gift cards'))).toBe(false);
    const family = make(tree, { do: 'leave_out', ...of(tree, 'Checkout and orders') });
    expect(family.filter(isWrittenAlready).map((f) => f.name)).toEqual(['Basket']);
  })
  test('somebody else was faster, or it is gone, or a person approved it', () => {
    const tree = shop()
    const now = make(tree, { do: 'rename', ...of(tree, 'Basket'), name: 'Cart' })
    expect(changeTree(now, { do: 'rename', ...of(tree, 'Basket'), name: 'Trolley' }, ctx)).toEqual({ ok: false, reason: 'version', id: named(now, 'Cart').id, version: 2 })
    expect(refusal(changeTree(now, { do: 'leave_out', id: 'nobody', version: 1 }, ctx))).toBe('gone')
    const approved = tree.map((f) => (f.name === 'Cancel an order' ? { ...f, approvedAt: '2027-01-01T00:00:00.000Z' } : f))
    expect(refusal(changeTree(approved, { do: 'rename', ...of(tree, 'Cancel an order'), name: 'X' }, ctx))).toBe('approved')
    for (const change of [{ do: 'leave_out' }, { do: 'move', parentId: null, after: null }, { do: 'join', into: named(tree, 'Basket').id, intoVersion: 1 }] as const) expect(refusal(changeTree(approved, { ...change, ...of(tree, 'Checkout and orders') }, ctx))).toBe('approved')
  })
  test('the agent marks what it changed as its own', () => {
    const tree = shop()
    const made = changeTree(tree, { do: 'move', ...of(tree, 'Returns'), parentId: named(tree, 'Basket').id }, { ...ctx, by: 'agent' })
    expect(made.ok && named(made.features, 'Returns')).toMatchObject({ changed: ['moved'], changedBy: 'agent' })
  })
  test('no more than the limit', () => {
    const tree = shop()
    expect(refusal(changeTree(tree, { do: 'add', parentId: null, name: 'X', sentence: '' }, { ...ctx, limits: { ...limits, features: tree.length } }))).toBe('too_many')
  })
})

test('5,000 changes in any order: no file is lost, no code is there twice, nothing is too deep or under itself', () => {
  let seed = 42
  const random = (n: number) => Math.floor(((seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648) * n)
  const pick = <T,>(list: readonly T[]): T => list[random(list.length)]!
  let tree = shop()
  const all = files(tree)
  const made: Record<string, number> = {}
  for (let i = 0; i < 5_000; i++) {
    const own = pick(tree)
    const at = { id: own.id, version: own.version }
    const parentId = random(4) === 0 ? null : pick(tree).id
    const other = pick(tree)
    const change: ProductTreeChange = pick<() => ProductTreeChange>([
      () => ({ do: 'rename', ...at, name: `Name ${i}`, ...(random(5) === 0 ? { code: `N${i}` } : {}) }),
      () => ({ do: 'move', ...at, parentId, ...(random(2) === 0 ? { after: null } : {}) }),
      () => ({ do: 'join', ...at, into: other.id, intoVersion: other.version }),
      () => ({ do: 'divide', ...at, where: pick(['under', 'beside']), parts: [{ name: `Part ${i}`, places: own.places.slice(0, 1) }, { name: `Rest ${i}` }] }),
      () => ({ do: 'leave_out', ...at }),
      () => ({ do: 'take_back', ...at }),
      () => ({ do: 'add', parentId, name: `Added ${i}`, sentence: '' }),
    ])()
    const before = new Map(tree.map((f) => [f.id, f]))
    const answer = changeTree(tree, change, { ...ctx, limits: { ...limits, features: 60 } })
    if (!answer.ok) continue
    made[change.do] = (made[change.do] ?? 0) + 1
    tree = answer.features
    expect(files(tree)).toBe(all)
    expect(new Set(tree.map((f) => f.code)).size).toBe(tree.length)
    expect(inOrder(tree)).toHaveLength(tree.length)
    expect(Math.max(...inOrder(tree).map((o) => o.level))).toBeLessThanOrEqual(5)
    for (const list of partsOf(tree).values()) expect(list.map((f) => f.position)).toEqual(list.map((_, n) => n + 1))
    for (const f of tree) {
      expect(f.code).toMatch(ID_PREFIX_REGEX)
      // nothing is in under one that is left out
      if (f.state === 'in' && f.parentId !== null) expect(tree.find((p) => p.id === f.parentId)!.state).toBe('in')
      const was = before.get(f.id)
      const { position: _, ...rest } = f
      if (was && !answer.touched.includes(f.id)) expect(rest).toEqual((({ position: __, ...r }) => r)(was))
      else if (was) expect(f.version).toBe(was.version + 1)
    }
    if (tree.length < 4) tree = shop()
  }
  for (const kind of ['rename', 'move', 'join', 'divide', 'leave_out', 'take_back', 'add']) expect(made[kind]).toBeGreaterThan(20)
})

describe('the first release and what comes later', () => {
  const NEW: DraftFeature[] = [
    { name: 'Invoices', code: 'INV', requirements: 2, parts: [{ name: 'Receive one', requirements: 6 }, { name: 'Approve one', requirements: 8, parts: [{ name: 'While away', requirements: 3 }] }] },
    { name: 'Exports', code: 'EXP', requirements: 4, later: true, parts: [{ name: 'For the tax adviser', requirements: 5, later: true }] },
    { name: 'Seeing who did what', code: 'LOG', requirements: 3, idea: 'An auditor asks for it' },
  ]
  const later = (tree: readonly ProductFeature[]) => inOrder(tree).filter(({ feature }) => feature.later).map(({ feature }) => feature.name)
  const estimate = (tree: readonly ProductFeature[]) => treeEstimate(tree, { rates: ASSUMED_TREE_RATES, factors: TREE_MODEL_FACTORS, shared: 0, model: 'recommended' })

  test('what the agents said of a feature stays with it', () => {
    const tree = shop(NEW)
    expect(later(tree)).toEqual(['Exports', 'For the tax adviser'])
    expect(named(tree, 'Seeing who did what').idea).toBe('An auditor asks for it')
    expect('later' in named(tree, 'Invoices') || 'idea' in named(tree, 'Invoices')).toBe(false)
  })
  test('putting one later takes everything under it along; bringing one back brings the ones above it', () => {
    const tree = shop(NEW)
    const out = make(tree, { do: 'release', ...of(tree, 'Approve one'), later: true })
    expect(later(out)).toEqual(['Approve one', 'While away', 'Exports', 'For the tax adviser'])
    expect(named(out, 'Approve one')).toMatchObject({ later: true, changed: ['release'], changedBy: 'person', version: 2 })
    const back = make(out, { do: 'release', ...of(out, 'While away'), later: false }, { do: 'release', ...of(out, 'For the tax adviser'), later: false })
    expect(later(back)).toEqual([])
  })
  test('one that is there already is no change, and one that somebody else changed is refused', () => {
    const tree = shop(NEW)
    const same = changeTree(tree, { do: 'release', ...of(tree, 'Exports'), later: true }, ctx)
    expect(same.ok && same.touched.length).toBe(0)
    expect(refusal(changeTree(tree, { do: 'release', id: named(tree, 'Exports').id, version: 9, later: false }, ctx))).toBe('version')
  })
  test('what is put or added under a later feature is later', () => {
    const tree = shop(NEW)
    const now = make(tree, { do: 'move', ...of(tree, 'Approve one'), parentId: named(tree, 'Exports').id }, { do: 'add', parentId: named(tree, 'Exports').id, name: 'For the bank', sentence: '' })
    expect(later(now)).toEqual(['Exports', 'For the tax adviser', 'Approve one', 'While away', 'For the bank'])
  })
  test('joined: the first release holds, and what a source asks for is no idea', () => {
    const tree = shop(NEW)
    const joined = make(tree, { do: 'join', ...of(tree, 'Receive one'), into: named(tree, 'Exports').id, intoVersion: 1 })
    expect(later(joined)).toEqual(['For the tax adviser'])
    const asked = make(tree, { do: 'join', ...of(tree, 'Receive one'), into: named(tree, 'Seeing who did what').id, intoVersion: 1 })
    expect('idea' in named(asked, 'Seeing who did what')).toBe(false)
    // an idea that goes into a feature of a source makes it none
    const other = make(tree, { do: 'join', ...of(tree, 'Seeing who did what'), into: named(tree, 'Receive one').id, intoVersion: 1 })
    expect('idea' in named(other, 'Receive one')).toBe(false)
  })
  test('divided: the parts are what the whole was', () => {
    const tree = shop(NEW)
    const now = make(tree, { do: 'divide', ...of(tree, 'Seeing who did what'), where: 'under', parts: [{ name: 'By invoice', sentence: '' }] }, { do: 'divide', ...of(tree, 'For the tax adviser'), where: 'beside', parts: [{ name: 'For the bank', sentence: '' }] })
    expect(named(now, 'By invoice').idea).toBe('An auditor asks for it')
    expect(named(now, 'For the bank').later).toBe(true)
  })
  test('a later feature is a short page without a requirement', () => {
    const tree = shop(NEW)
    expect(requirementsOf(named(tree, 'Exports'))).toBe(0)
    const now = estimate(tree)
    const all = estimate(make(tree, { do: 'release', ...of(tree, 'For the tax adviser'), later: false }))
    expect(now.pages).toBe(all.pages)
    expect(all.requirements).toBe(now.requirements + 9)
    expect(now.lowUsd).toBeLessThan(all.lowUsd)
    // only what comes later is left: it is written all the same
    const only = estimate(make(tree, { do: 'leave_out', ...of(tree, 'Invoices') }, { do: 'leave_out', ...of(tree, 'Seeing who did what') }))
    expect(only).toMatchObject({ pages: 2, requirements: 0, criteria: 0 })
    expect(only.minutes).toBeGreaterThan(0)
    expect(only.highUsd).toBeGreaterThan(0)
  })
})

describe('WHL-7: what is built of the pages of the project', () => {
  const lacks = { kind: 'differs' as const, short: 'no download', text: 'The page asks for a download.', notBuilt: true as const }
  const paged = (...names: string[]) => (tree: ProductFeature[]) => tree.map((f) => (names.includes(f.name) ? { ...f, documentId: f.id } : f))
  const states = (tree: ProductFeature[]) => {
    const built = builtOf(tree)
    return Object.fromEntries(tree.flatMap((f) => (built.has(f.id) ? [[f.name, built.get(f.id)]] : [])))
  }
  const PLAN = [
    { name: 'Invoices', files: 0, parts: [{ name: 'Approving', files: 4 }, { name: 'Paying', files: 0 }] },
    { name: 'Suppliers', files: 0, parts: [{ name: 'Their addresses', files: 2 }] },
    { name: 'Reminders', files: 0 },
    { name: 'Reports', files: 7, differences: [lacks] },
    { name: 'Search', files: 3, differences: [{ kind: 'differs' as const, short: 'two values', text: 'The page says 10, the code 20.' }] },
    { name: 'Only in the code', files: 9 },
  ]
  test('a page with code, one without, and one of which something was not found; what has no page is not in it', () => {
    expect(states(paged('Invoices', 'Approving', 'Paying', 'Suppliers', 'Their addresses', 'Reminders', 'Reports', 'Search')(shop(PLAN)))).toEqual({
      // one of its parts is not built
      Invoices: 'partly',
      Approving: 'built',
      Paying: 'not_built',
      // a heading whose parts are all built
      Suppliers: 'built',
      'Their addresses': 'built',
      Reminders: 'not_built',
      Reports: 'partly',
      // it does something else, and it does it
      Search: 'built',
    })
  })
  test('a page whose code stands in the files of another feature is built, and partly when the comparison found something missing', () => {
    const shared = [{ ...place('src/loans.ts', 0), alsoRead: true as const }]
    const tree = paged('Borrowing', 'Keeping longer', 'Giving back', 'Reminders')(shop([
      { name: 'Borrowing', files: 1, places: [place('src/loans.ts', 1)] },
      { name: 'Keeping longer', files: 0, places: shared },
      { name: 'Giving back', files: 0, places: shared, differences: [lacks] },
      { name: 'Reminders', files: 0 },
    ]))
    expect(states(tree)).toEqual({ Borrowing: 'built', 'Keeping longer': 'built', 'Giving back': 'partly', Reminders: 'not_built' })
  })
  test('parts without a page say that something of the page above is there; a part that is left out says nothing', () => {
    expect(states(paged('Suppliers')(shop(PLAN)))).toEqual({ Suppliers: 'built' })
    const tree = paged('Invoices', 'Approving', 'Paying')(shop(PLAN))
    expect(states(make(tree, { do: 'leave_out', ...of(tree, 'Paying') }))).toEqual({ Invoices: 'built', Approving: 'built' })
    expect(states(make(tree, { do: 'leave_out', ...of(tree, 'Approving') }))).toEqual({ Invoices: 'not_built', Paying: 'not_built' })
    expect(states(shop(PLAN))).toEqual({})
  })
})

describe('every file counts once', () => {
  const beside = { leftOut: [{ files: 100 }, { files: 7 }], shared: [{ files: 40 }] }
  test('in a feature, in a part that several use, or left out, whoever left it out', () => {
    const tree = shop()
    expect(treeCount(tree, beside)).toEqual({ files: 268, inFeatures: 121, shared: 40, leftOut: 107 })
    expect(treeCount(make(tree, { do: 'leave_out', ...of(tree, 'Returns') }), beside)).toEqual({ files: 268, inFeatures: 113, shared: 40, leftOut: 115 })
    expect(treeCount([], { leftOut: [], shared: [] })).toEqual({ files: 0, inFeatures: 0, shared: 0, leftOut: 0 })
  })
  test('a place that one feature writes down and the other only read is written down by both together', () => {
    const read = { ...place('src/orders/', 0), alsoRead: true as const }
    const tree = shop([{ name: 'Orders', files: 12, places: [place('src/orders/', 12)] }, { name: 'Returns', files: 3, places: [place('src/returns/', 3), read] }])
    for (const [from, to] of [['Orders', 'Returns'], ['Returns', 'Orders']] as const) {
      const one = named(make(tree, { do: 'join', ...of(tree, from), into: named(tree, to).id, intoVersion: 1 }), to)
      expect(one.files).toBe(15)
      expect(one.places.toSorted((a, b) => (a.path < b.path ? -1 : 1))).toEqual([place('src/orders/', 12), place('src/returns/', 3)])
    }
  })
})

describe('what it will be', () => {
  const o = { rates: ASSUMED_TREE_RATES, factors: TREE_MODEL_FACTORS, shared: 4, model: 'strong' } as const
  /** Until the last page is written; the rules are still compared with the code then. */
  const written = { ...o, rates: { ...o.rates, checkMinutes: 0 } }
  test('pages, requirements, criteria, designs, time and cost follow each change', () => {
    const tree = shop()
    const all = treeEstimate(tree, o)
    expect(all).toMatchObject({ pages: 10, designs: 10 + 4 })
    expect(all.requirements).toBe(tree.reduce((n, f) => n + requirementsOf(f), 0))
    expect(all.criteria).toBe(all.requirements * 8)
    expect(all.highUsd).toBeGreaterThan(all.lowUsd)
    const less = treeEstimate(make(tree, { do: 'leave_out', ...of(tree, 'Checkout and orders') }), o)
    expect(less).toMatchObject({ pages: 6, designs: 6 + 4 })
    expect(less.highUsd).toBeLessThan(all.highUsd)
    expect(treeEstimate(make(tree, { do: 'add', parentId: null, name: 'Gift cards', sentence: '' }), o).requirements).toBe(all.requirements + 3)
  })
  test('the shop of the plan: 23 features of 778 files are about 160 requirements, written in about 50 minutes and checked in about 100', () => {
    const tree = shop(Array.from({ length: 23 }, (_, i) => ({ name: `Feature ${i}`, files: 34 })))
    const { requirements, criteria, minutes } = treeEstimate(tree, o)
    expect(requirements).toBe(161)
    expect(criteria).toBe(1_288)
    expect(treeEstimate(tree, written).minutes).toBe(54)
    expect(minutes).toBe(103)
  })
  test('one family takes its time, however many helpers there are; a large one is divided among them', () => {
    const parts = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `Part ${i}`, requirements: 10 }))
    const family = (n: number) => treeEstimate(shop([{ name: 'All of it', requirements: 10, parts: parts(n - 1) }]), written).minutes
    expect([family(3), family(6), family(12)]).toEqual([60, 120, 120])
    expect(treeEstimate(shop(parts(10)), written).minutes).toBe(34)
    // half of the writing goes on beside the checks, and what is left of them comes after it
    expect(treeEstimate(shop(parts(10)), o).minutes).toBe(Math.ceil((100 / 6) * 2 + 100 * o.rates.checkMinutes - 100 / 6))
    // without code a helper gets fewer of them, and more write at the same time (WHL-7)
    const planned = (n: number) => treeEstimate(shop([{ name: 'All of it', requirements: 10, parts: parts(n - 1) }]), { ...o, isNew: { pages: 0 } }).minutes
    expect([planned(3), planned(6), planned(12)]).toEqual([60, 60, 60])
    // a part of it never takes longer than all of it: small pages beside three large ones do not make them quicker
    const uneven = (small: number) => treeEstimate(shop([{ name: 'All of it', requirements: 10, parts: [...parts(2), ...Array.from({ length: small }, (_, i) => ({ name: `Small ${i}`, requirements: 1 }))] }]), { ...o, isNew: { pages: 0 } }).minutes
    expect([uneven(0), uneven(6)]).toEqual([60, 60])
  })
  test('a branch costs something however little it writes, and a page of the design too', () => {
    const { branchUsd, pageUsd } = o.factors.strong
    const wide = o.rates.highUsd / ((o.rates.lowUsd + o.rates.highUsd) / 2)
    const high = (features: Parameters<typeof shop>[0], shared = 0) => treeEstimate(shop(features), { ...o, shared }).highUsd
    const some = (n: number, requirements: number) => Array.from({ length: n }, (_, i) => ({ name: `Feature ${i}`, requirements }))
    // one of six requirements is a branch with its designs, six of one are two
    expect(high(some(6, 1)) - high(some(1, 6))).toBeCloseTo((branchUsd + pageUsd) * wide, 1)
    // each part that several share has its page, and the whole of it one
    expect(high(some(1, 6), 3) - high(some(1, 6))).toBeCloseTo(4 * pageUsd * wide, 1)
    expect([branchesFor(0, false), branchesFor(1, false), branchesFor(36, false), branchesFor(6, true)]).toEqual([0, 1, 8, 3])
  })
  test('DGN-2: a run that knows which pages of the design of the system it writes counts these, and not one for each shared part', () => {
    const tree = shop()
    const [guess, knows, none] = [undefined, 2, 0].map((system) => treeEstimate(tree, { ...o, system }))
    expect([guess!.designs, knows!.designs, none!.designs]).toEqual([14, 12, 10])
    const wide = o.rates.highUsd / ((o.rates.lowUsd + o.rates.highUsd) / 2)
    // the overview is one of those that it knows, and comes on top of a guess
    expect(guess!.highUsd - knows!.highUsd).toBeCloseTo((4 + 1 - 2) * o.factors.strong.pageUsd * wide, 1)
    expect(knows!.highUsd - none!.highUsd).toBeCloseTo(2 * o.factors.strong.pageUsd * wide, 1)
    // every feature has its page: the design of the system may still be to write
    const paged = tree.map((f) => ({ ...f, documentId: f.id }))
    expect(treeEstimate(paged, { ...o, system: 2 })).toMatchObject({ pages: 0, designs: 2, highUsd: Math.round(2 * o.factors.strong.pageUsd * wide * 100) / 100 })
    // a product that nobody built has none, and what a budget is enough for is counted without them
    expect(treeEstimate(tree, { ...o, system: 2, isNew: { pages: 0 } }).designs).toBe(10)
    expect(familiesWithin(tree, 100, { ...o, system: 200 })).toHaveLength(tree.filter((f) => f.parentId === null).length)
  })
  test('nothing in it costs nothing; what is approved is not counted again; a quicker model costs less', () => {
    const tree = shop()
    const out = tree.filter((f) => f.parentId === null).reduce((now, f) => make(now, { do: 'leave_out', id: f.id, version: 1 }), tree)
    expect(treeEstimate(out, o)).toEqual({ pages: 0, requirements: 0, criteria: 0, designs: 0, product: 0, minutes: 0, lowUsd: 0, highUsd: 0 })
    expect(treeEstimate(tree.map((f) => ({ ...f, approvedAt: '2027-01-01T00:00:00.000Z' })), o).pages).toBe(0)
    expect(treeEstimate(tree, { ...o, model: 'quick' }).highUsd).toBeLessThan(treeEstimate(tree, { ...o, model: 'recommended' }).highUsd)
  })
  test('WHL-7: nobody writes a page that the project has: it is not counted and costs nothing', () => {
    const tree = shop()
    const paged = tree.map((f) => (f.name === 'Returns' ? { ...f, documentId: 'd1' } : f))
    const [all, less] = [treeEstimate(tree, o), treeEstimate(paged, o)]
    expect(less.pages).toBe(all.pages - 1)
    expect(less.requirements).toBe(all.requirements - requirementsOf(named(tree, 'Returns')))
    expect(less.highUsd).toBeLessThan(all.highUsd)
    expect(treeEstimate(tree.map((f) => ({ ...f, documentId: f.id })), o)).toEqual({ pages: 0, requirements: 0, criteria: 0, designs: 0, product: 0, minutes: 0, lowUsd: 0, highUsd: 0 })
    expect(paged.filter(isToWrite)).toHaveLength(tree.length - 1)
  })
  test('WHL-7: of a product that nobody built: its own pages come first, once however many families there are, and a design for each feature', () => {
    const tree = shop()
    const [built, planned] = [treeEstimate(tree, o), treeEstimate(tree, { ...o, shared: 0, isNew: { pages: 4 } })]
    expect([planned.designs, planned.product, planned.pages]).toEqual([10, 4, built.pages])
    // what comes later has its purpose alone, and nobody thinks of how it is built
    expect(treeEstimate(tree.map((f) => (f.name === 'Returns' ? { ...f, later: true } : f)), { ...o, shared: 0, isNew: { pages: 4 } }).designs).toBe(9)
    expect(planned.highUsd).toBeGreaterThan(built.highUsd + 4 * o.rates.highUsd - 5 * o.factors.strong.pageUsd * 1.4)
    // nobody begins before they are there; then more of them write at the same time than in code
    const features = treeEstimate(tree, { ...o, isNew: { pages: 0 } }).minutes
    expect(planned.minutes).toBe(features + 4 * o.rates.minutes)
    expect(features).toBeLessThan(built.minutes)
    const all = familiesWithin(tree, 100, { ...o, isNew: { pages: 4 } })
    expect(all).toHaveLength(4)
    // a budget that holds a family alone does not hold it with them
    const one = treeEstimate(branchOf(tree, all[0]!.id), { ...o, shared: 0 }).highUsd
    expect(familiesWithin(tree, one, { ...o, isNew: { pages: 4 } }).map((f) => f.code)).not.toContain(all[0]!.code)
    expect(familiesWithin(tree, one + 4 * o.rates.highUsd + 2, { ...o, isNew: { pages: 4 } }).map((f) => f.code)).toContain(all[0]!.code)
  })
  test('WHL-7: a page for later is short, takes its part of the time, and has no requirement', () => {
    const tree = shop().map((f) => ({ ...f, later: true as const }))
    const e = treeEstimate(tree, o)
    expect([e.requirements, e.criteria, e.pages]).toEqual([0, 0, tree.length])
    // nobody designs what comes later: beside its pages there are only the branches, and the parts that several share
    expect(e.designs).toBe(4)
    expect(e.highUsd).toBeLessThan(treeEstimate(shop(), o).highUsd / 2)
    expect(e.minutes).toBeGreaterThan(0)
  })
  test('which families a budget holds', () => {
    const tree = shop()
    const cost = (name: string) => treeEstimate(branchOf(tree, named(tree, name).id), { ...o, shared: 0 }).highUsd
    expect(familiesWithin(tree, 100, o).map((f) => f.code)).toEqual(['CAT', 'BSK', 'ORD', 'RET'])
    // the large one in the middle does not fit, the small one after it does
    expect(familiesWithin(tree, cost('Catalogue and search') + cost('Basket') + cost('Returns'), o).map((f) => f.code)).toEqual(['CAT', 'BSK', 'RET'])
    expect(familiesWithin(tree, 0.01, o)).toEqual([])
  })
})

describe('#2421: what a person decided about a tree', () => {
  const NEW: DraftFeature[] = [
    { name: 'Books', code: 'BOK', sources: [{ kind: 'document', fileId: null, title: 'Brief.md', at: null }], parts: [{ name: 'Telling readers', code: 'BOK-TEL', idea: 'They wait for it' }] },
    { name: 'Looking after it', code: 'ADM', idea: 'Somebody has to', parts: [{ name: 'Seeing who did what', code: 'ADM-LOG', idea: 'An auditor asks for it', parts: [{ name: 'Export of the list', code: 'ADM-LOG-X', idea: 'For a report' }] }, { name: 'Rights', code: 'ADM-RGT', idea: 'Not everybody may do it' }] },
  ]
  const ASK = 'Should people see who did what?'
  const ideas = (tree: readonly ProductFeature[]) => tree.filter((f) => f.idea !== undefined).map((f) => f.code)
  const sources = (tree: readonly ProductFeature[], name: string) => named(tree, name).sources.map((s) => [s.kind, s.title, s.at])
  const decide = (tree: readonly ProductFeature[], answer: string, wants: string[] | null, ask = ASK) => decideTree(tree, treeDecision(ask, answer, wants?.map((name) => named(tree, name).id) ?? null), ctx)

  test('a feature that an answer asks for is no idea any more, nor what is under it and what holds it, and the answer is what asks for it', () => {
    const before = shop(NEW)
    const now = decide(before, 'Yes', ['Seeing who did what'])
    expect(ideas(now)).toEqual(['BOK-TEL', 'ADM-RGT'])
    expect(sources(now, 'Seeing who did what')).toEqual([['decision', ASK, 'Yes']])
    expect(sources(now, 'Export of the list')).toEqual([['decision', ASK, 'Yes']])
    // the heading above it holds it, and nobody asked for the heading
    expect(sources(now, 'Looking after it')).toEqual([])
    // the features beside it are the same objects, and nothing is said of a change by hand
    expect(['Books', 'Telling readers', 'Rights'].every((name) => named(now, name) === named(before, name))).toBe(true)
    expect([named(now, 'Seeing who did what').version, named(now, 'Seeing who did what').changed]).toEqual([2, []])
    // the same answer once more changes nothing
    expect(decide(now, 'Yes', ['Seeing who did what'])).toEqual(now)
  })
  test('one that somebody left out before is in the tree again; one that is approved stays as it is, and one that is gone is nothing', () => {
    const before = shop(NEW)
    const out = make(before, { do: 'leave_out', ...of(before, 'Looking after it'), reason: 'Not now' })
    const back = decide(out, 'Yes', ['Seeing who did what'])
    expect(drawn(back)).toEqual(['BOK Books', '  BOK-TEL Telling readers', 'ADM Looking after it', '  ADM-LOG Seeing who did what', '    ADM-LOG-X Export of the list (out)', '  ADM-RGT Rights (out)'])
    expect(ideas(back)).not.toContain('ADM-LOG')
    const approved = before.map((f) => ({ ...f, approvedAt: '2027-01-01T00:00:00.000Z' }))
    expect(decide(approved, 'Yes', ['Seeing who did what'])).toEqual(approved)
    expect(decideTree(before, treeDecision(ASK, 'Yes', ['nobody']), ctx)).toEqual(before)
  })
  test('another answer takes the place of the one before: what it asks for keeps its source, and the rest is an idea again', () => {
    const yes = decide(shop(NEW), 'Yes', ['Seeing who did what'])
    const own = decide(yes, 'Yes, for the head  of the\nlibrary', null)
    expect(ideas(own)).toEqual(['BOK-TEL', 'ADM-RGT'])
    expect(sources(own, 'Seeing who did what')).toEqual([['decision', ASK, 'Yes, for the head of the library']])
    const later = decide(yes, 'Yes, but later', ['Seeing who did what'])
    expect([ideas(later), sources(later, 'Export of the list')]).toEqual([['BOK-TEL', 'ADM-RGT'], [['decision', ASK, 'Yes, but later']]])
    const no = decide(yes, 'No', [])
    expect(ideas(no)).toEqual(['BOK-TEL', 'ADM-LOG', 'ADM-LOG-X', 'ADM-RGT'])
    expect([named(no, 'Seeing who did what').idea, sources(no, 'Seeing who did what')]).toEqual(['', []])
    // an answer to another question leaves it alone
    expect(decide(yes, 'No', [], 'Should there be rights?')).toEqual(yes)
  })
  test('a feature that a document asks for stays as it is, and one that loses its answer keeps the document', () => {
    const before = shop(NEW)
    expect(decide(before, 'Yes', ['Books']).map((f) => f.idea)).toEqual(before.map((f) => (f.code.startsWith('BOK') ? undefined : f.idea)))
    expect(sources(decide(before, 'Yes', ['Books']), 'Books')).toEqual([['document', 'Brief.md', null]])
    const both = make(decide(before, 'Yes', ['Rights']), { do: 'join', ...of(before, 'Books'), into: named(before, 'Rights').id, intoVersion: 2 })
    expect(sources(both, 'Rights')).toEqual([['decision', ASK, 'Yes'], ['document', 'Brief.md', null]])
    const no = decide(both, 'No', [])
    expect([sources(no, 'Rights'), named(no, 'Rights').idea]).toEqual([[['document', 'Brief.md', null]], undefined])
  })
  test('what the agent adds because of a decision has it as its source, and what a person adds by hand has none', () => {
    const decision = treeDecision(ASK, 'Yes', []).source
    const made = changeTree(shop(NEW), { do: 'add', name: 'Undo', sentence: '', parentId: null }, { ...ctx, by: 'agent', decision })
    expect(made.ok && sources(made.features, 'Undo')).toEqual([['decision', ASK, 'Yes']])
    expect(sources(make(shop(NEW), { do: 'add', name: 'Undo', sentence: '', parentId: null }), 'Undo')).toEqual([])
  })
  test('the longest question and answer are cut to what a source holds', () => {
    const { source } = treeDecision('q'.repeat(400), `${'a'.repeat(300)}`, null)
    expect([source.title.length, source.at!.length, source.at!.endsWith('…')]).toEqual([300, 200, true])
  })
})

test('1,000 features are changed and counted in less than 50 ms', () => {
  const tree = shop(Array.from({ length: 100 }, (_, i) => ({ name: `Family ${i}`, files: 5, parts: Array.from({ length: 9 }, (__, n) => ({ name: `Part ${i} ${n}`, files: 3 })) })))
  expect(tree).toHaveLength(1_000)
  const times: number[] = []
  for (let i = 0; i < 20; i++) {
    const from = performance.now()
    const now = make(tree, { do: 'move', id: tree[20]!.id, version: 1, parentId: tree[500]!.parentId === null ? tree[500]!.id : tree[500]!.parentId })
    treeEstimate(now, { rates: ASSUMED_TREE_RATES, factors: TREE_MODEL_FACTORS, shared: 0, model: 'strong' })
    times.push(performance.now() - from)
  }
  expect(times.toSorted((a, b) => a - b)[10]!).toBeLessThan(50)
})
