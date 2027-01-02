/**
 * RPL-8 on PostgreSQL: two or three products become one, through the real routes (docs/specs/merge-products.md).
 *
 * - The rows: two made-up shops with 40 features each, 25 of them common, give 55 rows; three products; names a product has
 *   twice; features that come, go and are renamed later; joining and splitting.
 * - The choices: take from a side, build new, drop, with a reason and an owner; the customers touched; a row that somebody
 *   else changed since; none for a row whose feature is made.
 * - The target: its tree before and after it is made, the rows without a choice, the copied text and its rule ids, a feature
 *   that the target had before, a feature that was deleted there, the limits.
 * - Each side's list adds up to its features, before and after, and says what became of each; a drop needs a second person.
 * - Contracts that ask for a feature, at its row.
 * - Rights of both projects, another organisation, another project, the kill switches, bad input. No name, reason or typed
 *   word is in a log line, an audit entry or an activity row.
 *
 * What the agent proposes: `product-merges-agent.integration.ts`.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { PRODUCT_MERGE_LIMITS, type ProductMerge, type ProductMergeRow } from '@nexgile/platform-client'
import { MAX_FEATURES_PER_PROJECT } from '@nexgile/spec-model/features'
import { answeredOrWaiting } from '../../../test/helpers/at-once.ts'
import { productMergeWorld, type ProductMergeWorld } from './product-merge-world.ts'

setDefaultTimeout(60_000)

let m: ProductMergeWorld
beforeAll(async () => {
  m = await productMergeWorld('pmg')
}, 120_000)
afterAll(() => m.close(['Till ', 'Fewer steps', 'Brand', 'about 3 weeks', 'Kärntner', 'Shop A', 'keep prices', 'SECRET']), 60_000)
// reads and writes are counted for each minute
beforeEach(() => {
  m.w.clock.now += 61_000
})

const names = (rows: readonly ProductMergeRow[]) => rows.map((r) => r.name)
const total = (s: ProductMerge['sides'][number]) => {
  const { total: all, ...parts } = s.features
  return { all, parts: Object.values(parts).reduce((a, b) => a + b, 0), parity: s.parity.kept + s.parity.changed + s.parity.dropped + s.parity.open }
}
/** Every number of the merge, held against its rows. */
function addsUp(merge: ProductMerge, rows: readonly ProductMergeRow[]): void {
  const c = merge.counts
  expect(rows).toHaveLength(c.rows)
  expect(c.open + c.a + c.b + c.c + c.new + c.drop).toBe(c.rows)
  for (const s of merge.sides) {
    const mine = rows.flatMap((r) => r.features).filter((f) => f.side === s.side).length
    expect(total(s)).toEqual({ all: mine, parts: mine, parity: mine })
  }
}

// ---- the rows ----

describe('the rows', () => {
  test('two shops with 40 features each, 25 of them common, give 55 rows, and each list adds up to its 40', async () => {
    const s = await m.shops()
    const merge = await m.start(s)
    const rows = await m.rows(merge)
    expect(rows).toHaveLength(55)
    expect(merge.counts).toEqual({ rows: 55, common: 25, open: 55, a: 0, b: 0, c: 0, new: 0, drop: 0, made: 0, proposed: 0 })
    addsUp(merge, rows)
    expect(merge.sides.map((x) => [x.side, x.name, x.features.total])).toEqual([
      ['a', 'Shop A', 40],
      ['b', 'Shop B', 40],
    ])
    expect(new Set(rows.map((r) => r.id)).size).toBe(55)
    // a common row holds the feature of each side, whichever way its name is written
    const common = rows.filter((r) => r.features.length === 2)
    expect(common).toHaveLength(25)
    for (const r of common) expect(r.features.map((f) => f.side)).toEqual(['a', 'b'])
    // in the order of the first product, then what only the second one has
    expect(names(rows).slice(0, 2)).toEqual(['Till 1', 'Till 2'])
    expect(rows.slice(40).every((r) => r.features[0]!.side === 'b')).toBe(true)

    // the same rows page by page, and narrowed
    const paged = await m.rows(merge, { limit: '7' })
    expect(paged.map((r) => r.id)).toEqual(rows.map((r) => r.id))
    expect(await m.rows(merge, { show: 'common' })).toHaveLength(25)
    expect(await m.rows(merge, { show: 'alone' })).toHaveLength(30)
    // 1, 10 to 19, and 21: each word stands somewhere in the name
    expect(await m.rows(merge, { show: 'open', q: 'TILL 1' })).toHaveLength(12)
    expect(await m.rows(merge, { q: '%' })).toEqual([])

    // reading again changes nothing
    expect({ ...merge, ...(await m.get(merge)) }).toEqual(merge)
    // each side is an ordinary parity plan of the target, so its own page says the same
    for (const x of merge.sides) expect((await m.plan(merge, x.planId)).features).toMatchObject({ total: 40, open: 40 })
  })

  test('three products: a row has a feature of each that has it, and there is no fourth', async () => {
    const [a, b, d] = [await m.product('Shop A', ['Cart', 'Till']), await m.product('Shop B', ['till', 'Vouchers']), await m.product('Shop C', ['TILL', 'Vouchers', 'Loans'])]
    const target = await m.product('New shop', [])
    const merge = await m.start({ target: target.id, sides: [a.id, b.id, d.id] })
    const rows = await m.rows(merge)
    expect(rows.map((r) => [r.name, r.features.map((f) => f.side).join('')])).toEqual([
      ['Cart', 'a'],
      ['Till', 'abc'],
      ['Vouchers', 'bc'],
      ['Loans', 'c'],
    ])
    addsUp(merge, rows)
    const four = await m.call('editor', 'specs.productMerges.create', { projectId: target.id }, { name: 'x', sides: [a, b, d, d].map((p) => ({ projectId: p.id })) })
    expect(m.reasonOf(four)).toEqual([400, 'validation_failed'])
    expect(m.reasonOf(await m.call('editor', 'specs.productMerges.create', { projectId: target.id }, { name: 'x', sides: [{ projectId: a.id }] }))).toEqual([400, 'validation_failed'])
  })

  test('a name that a product has twice is matched only below the same features', async () => {
    const a = await m.product('Shop A', ['Cart', ['Overview'], 'Till', ['Overview', 'Coupons']])
    const b = await m.product('Shop B', ['Cart', ['Overview'], 'Desk', ['Overview'], 'Coupons'])
    const merge = await m.start({ target: (await m.product('New shop', [])).id, sides: [a.id, b.id] })
    expect((await m.rows(merge)).map((r) => [r.features[0]!.above.join('/'), r.name, r.features.map((f) => f.side).join('')])).toEqual([
      ['', 'Cart', 'ab'],
      ['Cart', 'Overview', 'ab'],
      ['', 'Till', 'a'],
      ['Till', 'Overview', 'a'],
      ['Till', 'Coupons', 'ab'],
      ['', 'Desk', 'b'],
      ['Desk', 'Overview', 'b'],
    ])
  })

  test('names of any script; one that says nothing, as an emoji, stands alone', async () => {
    const a = await m.product('Shop A', ['Überweisung', 'カート', '🛒', 'x'.repeat(200)])
    const b = await m.product('Shop B', ['überweisung', 'カート', '🛒', 'x'.repeat(200)])
    const merge = await m.start({ target: (await m.product('New shop', [])).id, sides: [a.id, b.id] })
    expect((await m.rows(merge)).map((r) => [r.name.slice(0, 11), r.features.length])).toEqual([
      ['Überweisung', 2],
      ['カート', 2],
      ['🛒', 1],
      ['x'.repeat(11), 2],
      ['🛒', 1],
    ])
  })

  test('a folder of a product, and a product inside the target project', async () => {
    const target = await m.product('One shop', ['Old web', ['Till', 'Cart'], 'Old app', ['Till'], 'New', [], 'Help'])
    const merge = await m.start({ target: target.id, sides: [target.id, target.id], folders: [target.f['Old web']!, target.f['Old app']!], targetFolder: target.f['New']! })
    expect(merge.sides.map((s) => [s.name, s.folder, s.features.total])).toEqual([
      ['One shop', 'Old web', 3],
      ['One shop', 'Old app', 2],
    ])
    expect(merge.target).toMatchObject({ name: 'One shop', folder: 'New' })
    expect((await m.rows(merge)).map((r) => [r.name, r.features.length])).toEqual([
      ['Old web', 1],
      ['Till', 2],
      ['Cart', 1],
      ['Old app', 1],
    ])
    // the same features on two sides, and a side that holds the target's own place
    const create = (sides: Array<{ projectId: string; folderId?: string }>, targetFolderId?: string) => m.call('editor', 'specs.productMerges.create', { projectId: target.id }, { name: 'x', sides, ...(targetFolderId ? { targetFolderId } : {}) })
    const web = { projectId: target.id, folderId: target.f['Old web']! }
    expect(m.reasonOf(await create([web, web], target.f['New']))).toEqual([409, 'merge_sides_overlap'])
    expect(m.reasonOf(await create([web, { projectId: target.id, folderId: target.f['Till']! }], target.f['New']))).toEqual([409, 'merge_sides_overlap'])
    expect(m.reasonOf(await create([web, { projectId: target.id }]))).toEqual([409, 'parity_sides_overlap'])
    // nothing of a refused one stays
    expect((await m.list(target.id)).items).toHaveLength(1)
    expect(await m.plans(target.id)).toHaveLength(2)
  })

  test('a feature that comes later joins the open row of its name; a deleted one stays, marked as gone; one that is moved out leaves', async () => {
    const [a, b] = [await m.product('Shop A', ['Till', 'Cart', 'Loans']), await m.product('Shop B', ['Shop', ['Till', 'Bags'], 'Help'])]
    const merge = await m.start({ target: (await m.product('New shop', [])).id, sides: [a.id, b.id], folders: [null, b.f['Shop']!] })
    await m.choose(merge, ['Loans'], { choice: 'drop', reason: 'Nobody uses it' })
    await m.add(b.id, 'Cart', b.f['Shop'])
    await m.add(b.id, 'Loans', b.f['Shop'])
    await m.remove(b.f['Till']!)
    await m.move(b.f['Bags']!, null)
    const rows = await m.rows(merge)
    // nobody chose for the cart, so the new one stands beside it; the choice for the loans was about one feature only
    expect(rows.map((r) => [r.name, r.features.map((f) => `${f.side}${f.gone ? ' gone' : ''}`).join(', '), r.choice?.kind ?? null])).toEqual([
      ['Till', 'a, b gone', null],
      ['Cart', 'a, b', null],
      ['Loans', 'a', 'drop'],
      ['Shop', 'b', null],
      ['Loans', 'b', null],
    ])
    expect(rows[0]!.features[1]).toMatchObject({ document: null, rules: null, title: 'Till' })
    const after = await m.get(merge)
    expect(after.version).toBeGreaterThan(merge.version)
    addsUp(after, rows)
    // all that a product had is gone, and its project too: the rows, their names and the choice stay, and the page says so
    await m.remove(a.f['Loans']!)
    expect((await m.rows(merge, { q: 'loans' })).map((r) => [r.features[0]!.gone, r.choice?.kind ?? null])).toEqual([
      [true, 'drop'],
      [false, null],
    ])
    addsUp(await m.get(merge), await m.rows(merge))
  })

  test('joining and splitting: the row is chosen for again, and every feature stays in one row', async () => {
    const [a, b] = [await m.product('Shop A', ['Till', 'Basket']), await m.product('Shop B', ['Cash desk', 'Cart', 'Receipts'])]
    const merge = await m.start({ target: (await m.product('New shop', [])).id, sides: [a.id, b.id] })
    await m.choose(merge, ['Till', 'Cash desk'], { choice: 'new', reason: 'Fewer steps' })
    await m.change(merge, 'Till', { newName: 'Checkout', difference: 'A SECRET difference.', features: [{ id: (await m.row(merge, 'Till')).features[0]!.id, customers: 5 }] })
    const [checkout, desk, receipts] = [await m.row(merge, 'Checkout'), await m.row(merge, 'Cash desk'), await m.row(merge, 'Receipts')]
    const one = m.good(await m.call('editor', 'specs.productMerges.join', merge, { rows: [checkout, desk, receipts].map(m.ref) })).body
    expect(one.gone).toEqual([desk.id, receipts.id])
    expect(one.rows).toHaveLength(1)
    // its name stays, and so does what was typed of a feature; the choice and the difference were about something else
    expect(one.rows[0]).toMatchObject({ id: checkout.id, name: 'Checkout', choice: null, touched: null, difference: null, version: checkout.version + 1 })
    expect(one.rows[0].features.map((f: { side: string; title: string; customers: number | null }) => [f.side, f.title, f.customers])).toEqual([
      ['a', 'Till', 5],
      ['b', 'Cash desk', null],
      ['b', 'Receipts', null],
    ])
    addsUp(one.merge, await m.rows(merge))
    // rows that are gone, joined with one that still is there
    expect(m.reasonOf(await m.call('editor', 'specs.productMerges.join', merge, { rows: [one.rows[0], desk].map(m.ref) }))).toEqual([404, 'not_found'])
    expect(m.reasonOf(await m.call('editor', 'specs.productMerges.join', merge, { rows: [checkout, await m.row(merge, 'Cart')].map(m.ref) }))).toEqual([409, 'version_conflict'])
    expect(m.reasonOf(await m.call('editor', 'specs.productMerges.join', merge, { rows: [m.ref(one.rows[0]), m.ref(one.rows[0])] }))).toEqual([400, 'validation_failed'])

    const features = one.rows[0].features as ProductMergeRow['features']
    const all = await m.call('editor', 'specs.productMerges.split', merge, { row: m.ref(one.rows[0]), features: features.map((f) => f.id) })
    expect(m.pathsOf(all)).toEqual([400, ['body.features']])
    const foreign = await m.call('editor', 'specs.productMerges.split', merge, { row: m.ref(one.rows[0]), features: [(await m.row(merge, 'Cart')).features[0]!.id] })
    expect(m.pathsOf(foreign)).toEqual([400, ['body.features']])
    const two = m.good(await m.call('editor', 'specs.productMerges.split', merge, { row: m.ref(one.rows[0]), features: [features[2]!.id] })).body
    expect(two.rows.map((r: ProductMergeRow) => [r.name, r.features.length])).toEqual([
      ['Checkout', 2],
      ['Receipts', 1],
    ])
    addsUp(two.merge, await m.rows(merge))
    // split rows stay apart, though the products have nothing else changed
    expect((await m.rows(merge)).map((r) => r.name)).toEqual(['Checkout', 'Basket', 'Cart', 'Receipts'])
  })
})

// ---- the choices ----

describe('the choices', () => {
  test('take from a side, build new, drop, each with a reason and an owner; the customers touched are told', async () => {
    const [a, b] = [await m.product('Shop A', ['Till', 'Cart', 'Loans']), await m.product('Shop B', ['Till', 'Cart', 'Brand page'])]
    const merge = await m.start({ target: (await m.product('New shop', [])).id, sides: [a.id, b.id] })
    const till = await m.row(merge, 'Till')
    const typed = await m.change(merge, 'Till', {
      features: [
        { id: till.features[0]!.id, customers: 1200, since: 2009, risk: 'high', cost: 'about 3 weeks' },
        { id: till.features[1]!.id, customers: 80 },
      ],
    })
    expect(typed.features).toMatchObject([
      { customers: 1200, since: 2009, risk: 'high', cost: 'about 3 weeks' },
      { customers: 80, since: null, risk: null, cost: null },
    ])
    expect(typed.touched).toBeNull()
    // one field changes and the others stay; null takes one away
    const less = await m.change(merge, 'Till', { features: [{ id: till.features[0]!.id, cost: null }] })
    expect(less.features[0]).toMatchObject({ customers: 1200, since: 2009, risk: 'high', cost: null })

    const taken = (await m.choose(merge, ['Till'], { choice: 'side', side: 'b', reason: '  Fewer steps  ', ownerId: m.P.second.userId }))[0]!
    expect(taken.choice).toMatchObject({ kind: 'side', side: 'b', reason: 'Fewer steps', owner: { id: m.P.second.userId }, by: { id: m.P.editor.userId } })
    // who uses the till of A has to change
    expect(taken.touched).toEqual({ customers: 1200, unknown: 0 })
    const [cart] = await m.choose(merge, ['Cart'], { choice: 'new', reason: 'Fewer steps' })
    expect(cart!.choice).toMatchObject({ kind: 'new', side: null, owner: { id: m.P.editor.userId } })
    expect(cart!.touched).toEqual({ customers: 0, unknown: 2 })
    expect((await m.choose(merge, ['Loans', 'Brand page'], { choice: 'drop', reason: 'Fewer steps' })).map((r) => r.choice!.kind)).toEqual(['drop', 'drop'])
    const now = await m.get(merge)
    expect(now.counts).toMatchObject({ rows: 4, open: 0, a: 0, b: 1, new: 1, drop: 2, made: 0 })
    expect(now.sides.map((s) => s.features)).toEqual([
      { total: 3, taken: 0, other: 1, new: 1, drop: 1, open: 0 },
      { total: 3, taken: 1, other: 0, new: 1, drop: 1, open: 0 },
    ])
    addsUp(now, await m.rows(merge))
    for (const [show, found] of [['b', ['Till']], ['a', []], ['new', ['Cart']], ['drop', ['Loans', 'Brand page']], ['open', []]] as const) expect(names(await m.rows(merge, { show }))).toEqual([...found])
    // found by its reason too
    expect(await m.rows(merge, { q: 'fewer' })).toHaveLength(4)

    // taken back
    const [open] = await m.choose(merge, ['Till'], { choice: 'open' })
    expect(open).toMatchObject({ choice: null, touched: null })
    expect((await m.get(merge)).counts).toMatchObject({ open: 1, b: 0 })
    // no choice changes the lists of the sides before the target is made
    expect((await m.get(merge)).sides.map((s) => s.parity.open)).toEqual([3, 3])
  })

  test('a choice needs a reason, a side that has the feature, and an owner with a role here', async () => {
    const [a, b] = [await m.product('Shop A', ['Till', 'Cart']), await m.product('Shop B', ['Till'])]
    const merge = await m.start({ target: (await m.product('New shop', [])).id, sides: [a.id, b.id] })
    const [till, cart] = [await m.row(merge, 'Till'), await m.row(merge, 'Cart')]
    const choose = (body: Record<string, unknown>) => m.call('editor', 'specs.productMerges.choose', merge, { rows: [m.ref(till)], ...body })
    for (const body of [
      { choice: 'side', side: 'a' },
      { choice: 'side', side: 'a', reason: '   ' },
      { choice: 'side', side: 'a', reason: 'x'.repeat(PRODUCT_MERGE_LIMITS.reasonChars + 1) },
      { choice: 'side', side: 'a', reason: 'a\u202eb' },
      { choice: 'side', reason: 'x' },
      { choice: 'side', side: 'd', reason: 'x' },
      { choice: 'new', side: 'a', reason: 'x' },
      { choice: 'open', reason: 'x' },
      { choice: 'points', reason: 'x' },
      { choice: 'new', reason: 'x', points: 5 },
      { choice: 'new', reason: 'x', rows: [] },
      { choice: 'new', reason: 'x', rows: Array.from({ length: PRODUCT_MERGE_LIMITS.rowsPerChange + 1 }, () => ({ id: crypto.randomUUID(), version: 1 })) },
    ])
      expect([JSON.stringify(body).slice(0, 80), ...m.reasonOf(await choose(body))]).toEqual([JSON.stringify(body).slice(0, 80), 400, 'validation_failed'])
    // one row without it stops all of them
    const both = await choose({ rows: [till, cart].map(m.ref), choice: 'side', side: 'b', reason: 'x' })
    expect([...m.reasonOf(both), both.body.error.details.rows]).toEqual([409, 'merge_side_missing', [cart.id]])
    for (const ownerId of [m.P.outsider.userId, m.P.nobody.userId, crypto.randomUUID()]) expect(m.pathsOf(await choose({ choice: 'new', reason: 'x', ownerId }))).toEqual([400, ['body.ownerId']])
    expect((await m.get(merge)).counts.open).toBe(2)
    // the longest reason, over two lines
    const long = `keep prices\n${'é'.repeat(PRODUCT_MERGE_LIMITS.reasonChars - 12)}`
    expect((await m.choose(merge, ['Till'], { choice: 'new', reason: long }))[0]!.choice!.reason).toBe(long)
  })

  test('what somebody else changed since is not written over, nor chosen twice at once', async () => {
    const [a, b] = [await m.product('Shop A', ['Till', 'Cart']), await m.product('Shop B', ['Till'])]
    const merge = await m.start({ target: (await m.product('New shop', [])).id, sides: [a.id, b.id] })
    const [till, cart] = [await m.row(merge, 'Till'), await m.row(merge, 'Cart')]
    const choose = (who: 'editor' | 'second', choice: string) => m.call(who, 'specs.productMerges.choose', merge, { rows: [till, cart].map(m.ref), choice, reason: 'x' })
    const both = await Promise.all([choose('editor', 'new'), choose('second', 'drop')])
    expect(both.map((x) => x.status).sort()).toEqual([200, 409])
    const late = both.find((x) => x.status === 409)!
    expect([late.body.error.code, late.body.error.details.rows]).toEqual(['version_conflict', [till.id, cart.id]])
    // one of the rows was seen as it is, the other was not: nothing is chosen
    const mixed = await m.call('editor', 'specs.productMerges.choose', merge, { rows: [m.ref(await m.row(merge, 'Till')), m.ref(cart)], choice: 'side', side: 'a', reason: 'x' })
    expect([mixed.status, mixed.body.error.details.rows]).toEqual([409, [cart.id]])
    expect((await m.get(merge)).counts.a).toBe(0)
  })

  test('a choice while somebody opens the merge and finds a new feature: the two do not wait for each other in a circle', async () => {
    const [a, b] = [await m.product('Shop A', ['Till', 'Cart']), await m.product('Shop B', ['Till'])]
    const merge = await m.start({ target: (await m.product('New shop', [])).id, sides: [a.id, b.id] })
    const till = await m.row(merge, 'Till')
    await m.add(b.id, 'Bags')
    let choice: ReturnType<typeof m.call>
    await m.w.t.admin.begin(async (tx) => {
      // as whoever opens it: the list of the side that changed, and then the merge, for the new row
      await tx`set local lock_timeout = '500ms'`
      await tx`select 1 from parity_plans p join product_merge_sides s on s.plan_id = p.id where s.merge_id = ${merge.mergeId} and s.side = 'b' for update of p`
      choice = m.call('editor', 'specs.productMerges.choose', merge, { rows: [m.ref(till)], choice: 'new', reason: 'x' })
      expect(await answeredOrWaiting(m.w, choice)).toBe('waiting')
      await tx`select 1 from product_merges where id = ${merge.mergeId} for update`
    })
    expect((await choice!).status).toBe(200)
    expect((await m.rows(merge)).map((r) => [r.name, r.choice?.kind ?? null])).toEqual([['Till', 'new'], ['Cart', null], ['Bags', null]])
  })

  test('the facts and the name of a row: their limits', async () => {
    const [a, b] = [await m.product('Shop A', ['Till']), await m.product('Shop B', ['Till'])]
    const merge = await m.start({ target: (await m.product('New shop', [])).id, sides: [a.id, b.id] })
    const id = (await m.row(merge, 'Till')).features[0]!.id
    const change = async (body: Record<string, unknown>) => m.call('editor', 'specs.productMerges.updateRow', { ...merge, rowId: (await m.row(merge, undefined)).id }, { version: (await m.row(merge, undefined)).version, ...body })
    for (const facts of [{ customers: -1 }, { customers: 1.5 }, { customers: PRODUCT_MERGE_LIMITS.customers + 1 }, { since: 1949 }, { since: 2201 }, { risk: 'none' }, { cost: 'x'.repeat(101) }, { cost: '' }])
      expect(m.reasonOf(await change({ features: [{ id, ...facts }] }))).toEqual([400, 'validation_failed'])
    expect(m.reasonOf(await change({ features: [{ id, customers: 1 }, { id, customers: 2 }] }))).toEqual([400, 'validation_failed'])
    expect(m.pathsOf(await change({ features: [{ id: crypto.randomUUID(), customers: 1 }] }))).toEqual([400, ['body.features']])
    for (const body of [{}, { newName: '' }, { newName: 'a\nb' }, { newName: 'x'.repeat(201) }, { difference: '' }, { difference: 'x'.repeat(1001) }]) expect(m.reasonOf(await change(body))).toEqual([400, 'validation_failed'])
    const most = m.good(await change({ newName: '🛒'.repeat(100), features: [{ id, customers: 0, since: 1950, risk: 'low', cost: 'x'.repeat(100) }] })).body.rows[0]
    expect([most.name, most.newName, most.features[0].customers]).toEqual(['🛒'.repeat(100), '🛒'.repeat(100), 0])
    // a person's own words on the difference, and the name as it was
    const mine = m.good(await change({ newName: null, difference: 'A SECRET difference.\nAnd another.' })).body.rows[0]
    expect(mine).toMatchObject({ name: 'Till', newName: null, difference: { text: 'A SECRET difference.\nAnd another.', from: 'person', by: { id: m.P.editor.userId }, rules: [], outOfDate: false } })
    expect(m.good(await change({ difference: null })).body.rows[0].difference).toBeNull()
  })
})

// ---- the target ----

describe('the target', () => {
  test('the shops of 40 and 40: a choice for every row, then the tree, the features, and what each list says', async () => {
    const s = await m.shops()
    const merge = await m.start(s)
    const rows = await m.rows(merge)
    const common = rows.filter((r) => r.features.length === 2)
    const [onlyA, onlyB] = [rows.filter((r) => r.name.startsWith('Only A')), rows.filter((r) => r.name.startsWith('Only B'))]
    // nothing is chosen yet: every row is listed as open, by name
    const none = await m.tree(merge)
    expect(none.nodes).toEqual([])
    expect([none.open.total, none.open.rows.length]).toEqual([55, 55])
    expect(m.reasonOf(await m.make(merge))).toEqual([409, 'merge_open_rows'])
    expect(m.reasonOf(await m.make(merge, { leaveOpen: true }))).toEqual([409, 'merge_nothing_to_make'])

    await m.choose(merge, common.slice(0, 12), { choice: 'side', side: 'a', reason: 'More people use it' })
    await m.choose(merge, common.slice(12, 20), { choice: 'side', side: 'b', reason: 'Fewer steps' })
    await m.choose(merge, common.slice(20), { choice: 'new', reason: 'Neither is good' })
    await m.choose(merge, onlyA.slice(0, 10), { choice: 'side', side: 'a', reason: 'Keep it' })
    await m.choose(merge, onlyA.slice(10), { choice: 'drop', reason: 'Nobody uses it' })
    await m.choose(merge, onlyB.slice(0, 9), { choice: 'side', side: 'b', reason: 'Keep it' })
    const chosen = await m.get(merge)
    expect(chosen.counts).toMatchObject({ rows: 55, open: 6, a: 22, b: 17, new: 5, drop: 5, made: 0 })
    addsUp(chosen, await m.rows(merge))
    expect(chosen.sides.map((x) => x.features)).toEqual([
      { total: 40, taken: 22, other: 8, new: 5, drop: 5, open: 0 },
      { total: 40, taken: 17, other: 12, new: 5, drop: 0, open: 6 },
    ])
    // six rows are open: the answer says how many, and the tree lists them by name
    const stopped = await m.make(merge)
    expect([...m.reasonOf(stopped), stopped.body.error.details.open]).toEqual([409, 'merge_open_rows', 6])
    expect((await m.tree(merge)).open).toEqual({ total: 6, rows: onlyB.slice(9).map((r) => ({ row: r.id, name: r.name })) })
    expect(await m.features(merge.projectId)).toEqual([])

    await m.choose(merge, onlyB.slice(9), { choice: 'side', side: 'b', reason: 'Keep it' })
    const before = await m.tree(merge)
    expect([before.nodes.length, before.open.total, before.waiting]).toEqual([50, 0, { features: 50, drops: 5 }])
    expect(before.nodes.every((n) => n.document === null)).toBe(true)
    // what A had below a feature is below it in the target, whichever side the feature is taken from
    const at = (name: string) => before.nodes.findIndex((n) => n.name === name)
    expect(before.nodes[at('Till 11')]).toMatchObject({ level: 2, side: 'a' })
    expect(at('Till 11')).toBeGreaterThan(at('Till 10'))

    const made = m.good(await m.make(merge)).body
    expect(made).toMatchObject({ made: 50, dropped: 5 })
    expect(made.merge.counts).toMatchObject({ made: 55, open: 0 })
    expect(made.tree.waiting).toEqual({ features: 0, drops: 0 })
    // the target's own tree is the proposed one
    const features = await m.features(merge.projectId)
    expect(features.map((f) => [f.title, f.level])).toEqual(before.nodes.map((n) => [n.name, n.level]))
    expect(made.tree.nodes.map((n: { document: { id: string } }) => n.document.id)).toEqual(features.map((f) => f.id))

    // each list adds up to its 40 again, and says what became of each
    const after = await m.get(merge)
    addsUp(after, await m.rows(merge))
    expect(after.sides.map((x) => x.parity)).toEqual([
      { kept: 22, changed: 13, dropped: 0, open: 5, waiting: 5, notDropped: 0 },
      { kept: 23, changed: 17, dropped: 0, open: 0, waiting: 0, notDropped: 0 },
    ])
    for (const x of after.sides) {
      const list = await m.items(merge, x.planId, { level: 'feature' })
      expect(list.filter((i) => i.old !== null)).toHaveLength(40)
      expect((await m.plan(merge, x.planId)).features.total).toBe(40)
    }
    // the rules of what was taken are kept with it; those of the others wait for a person
    const [aRules, bRules] = [await m.plan(merge, after.sides[0]!.planId), await m.plan(merge, after.sides[1]!.planId)]
    expect([aRules.rules.kept, aRules.rules.total, bRules.rules.kept, bRules.rules.total]).toEqual([22, 40, 23, 40])

    // a second person agrees to the drops in the list of the side, as always
    const drops = (await m.items(merge, after.sides[0]!.planId, { level: 'feature' })).filter((i) => i.decision?.state === 'dropped')
    expect(drops.map((i) => i.decision!.reason)).toEqual(Array(5).fill('Nobody uses it'))
    expect((await m.agree(merge, after.sides[0]!.planId, drops, 'editor')).status).toBe(403)
    m.good(await m.agree(merge, after.sides[0]!.planId, drops, 'admin'))
    expect((await m.get(merge)).sides[0]!.parity).toEqual({ kept: 22, changed: 13, dropped: 5, open: 0, waiting: 0, notDropped: 0 })
    // pressed again: there is nothing left
    expect(m.reasonOf(await m.make(merge))).toEqual([409, 'merge_nothing_to_make'])
    expect((await m.told(merge.mergeId)).audits.at(-1)).toMatchObject({ change: 'made', rows: 55 })
  })

  test('a taken feature is a copy of the text under its new name, with rule ids of this project; a new one has its title only', async () => {
    const rules = () => ['REQ-PAY-001 The till shall take cards.', 'REQ-PAY-002 The till shall take cash, unlike REQ-PAY-001.']
    const a = await m.product('Shop A', ['Till', 'Cart'], { rules })
    const b = await m.product('Shop B', ['Till'], { rules })
    const target = await m.product('New shop', ['Payment'], { rules })
    const merge = await m.start({ target: target.id, sides: [a.id, b.id] })
    await m.change(merge, 'Till', { newName: 'Checkout & pay' })
    await m.choose(merge, ['Checkout & pay'], { choice: 'side', side: 'a', reason: 'x' })
    await m.choose(merge, ['Cart'], { choice: 'new', reason: 'x' })
    m.good(await m.make(merge))
    const features = await m.features(target.id)
    // what the target had stays first
    expect(features.map((f) => f.title)).toEqual(['Payment', 'Checkout & pay', 'Cart'])
    const copy = await m.markdownOf(features[1]!.id)
    expect(copy.startsWith('# Checkout & pay\n\n## Overview\n\nWhat Till is for.\n')).toBe(true)
    // the target has rules with these ids already, so the copy gets free ones, also where a rule names another
    const ids = [...copy.matchAll(/REQ-PAY-\d+/g)].map((x) => x[0])
    expect(ids).toHaveLength(3)
    expect(ids[0]).toBe(ids[2]!)
    expect(ids.some((id) => id === 'REQ-PAY-001' || id === 'REQ-PAY-002')).toBe(false)
    expect(await m.markdownOf(features[2]!.id)).not.toContain('shall')
    // the rows know them, and their choices stay as long as they are there
    const row = await m.row(merge, 'Checkout & pay')
    expect(row.made).toMatchObject({ document: { id: features[1]!.id, title: 'Checkout & pay' } })
    for (const [name, body] of [
      ['choose', { rows: [m.ref(row)], choice: 'open' }],
      ['join', { rows: [m.ref(row), m.ref(await m.row(merge, 'Cart'))] }],
      ['split', { row: m.ref(row), features: [row.features[0]!.id] }],
    ] as const)
      expect(m.reasonOf(await m.call('editor', `specs.productMerges.${name}`, merge, body))).toEqual([409, 'merge_row_made'])
    expect(m.reasonOf(await m.call('editor', 'specs.productMerges.updateRow', { ...merge, rowId: row.id }, { version: row.version, newName: 'Till' }))).toEqual([409, 'merge_row_made'])
    // what is known of a feature still changes
    expect((await m.change(merge, 'Checkout & pay', { features: [{ id: row.features[0]!.id, customers: 3 }] })).features[0]!.customers).toBe(3)
  })

  test('variants that a taken text names are listed until this project has them', async () => {
    const rules = () => ['REQ-PAY-001 The till shall take cards.\n  _Variants: mb, not-here_', 'REQ-PAY-002 The till shall round to {Step}.\n  _Value: Step: 5; CH: 10_']
    const a = await m.product('Shop A', ['Till'], { rules })
    const b = await m.product('Shop B', ['Desk'])
    const target = await m.product('New shop', ['Older'], { rules: () => ['REQ-OLD-001 The desk shall close at six.\n  _Variants: zz_'] })
    const merge = await m.start({ target: target.id, sides: [a.id, b.id] })
    const variants = async () => (await m.tree(merge)).variants
    await m.choose(merge, ['Till'], { choice: 'side', side: 'a', reason: 'x' })
    // nothing is copied yet, and what the project had before is not the merge's
    expect(await variants()).toEqual([])
    m.good(await m.make(merge, { leaveOpen: true }))
    expect(await variants()).toEqual(['CH', 'mb', 'not-here'])
    const dimensions = [{ name: 'Town', variants: [{ code: 'MB', name: 'Millbrook' }, { code: 'ch', name: 'Chur' }] }]
    m.good(await m.w.call(m.P.owner, 'PUT', `/api/v1/orgs/${m.A}/spec-projects/${target.id}/variants`, { dimensions, version: 0 }))
    expect(await variants()).toEqual(['not-here'])
  })

  test("a taken feature names the old places in the code, and links none: they are not in this project's repository", async () => {
    const rules = () => ['The till shall take cards, see #[[file:src/till.ts#L3]].', 'It shall print, as #[[folder:acme/printer//lib]] does; `#[[file:x.ts]]` is code.']
    const a = await m.product('Shop code', ['Till'], { rules })
    const b = await m.product('Shop none', ['Desk'], { rules })
    const { A } = m
    const { admin } = m.w.t
    const [installation, repository] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    await admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type) values (${installation}, ${A}, 'github', ${`i-${installation}`}, 'acme', 'Organization')`
    await admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, private, html_url, clone_url, synced_at)
      values (${repository}, ${A}, ${installation}, 'github', ${`r-${repository}`}, 'acme/shop', true, 'https://github.com/acme/shop', 'https://github.com/acme/shop.git', now())`
    await admin`insert into spec_project_repositories (id, org_id, project_id, git_repository_id) values (${Bun.randomUUIDv7()}, ${A}, ${a.id}, ${repository})`
    const target = await m.product('New code shop', [])
    const merge = await m.start({ target: target.id, sides: [a.id, b.id] })
    await m.choose(merge, ['Till'], { choice: 'side', side: 'a', reason: 'x' })
    await m.choose(merge, ['Desk'], { choice: 'side', side: 'b', reason: 'x' })
    m.good(await m.make(merge))
    const [till, desk] = await Promise.all((await m.features(target.id)).map((f) => m.markdownOf(f.id)))
    expect(till).toContain('take cards, see `acme/shop/src/till.ts#L3`.')
    expect(till).toContain('as `acme/printer/lib` does; `#[[file:x.ts]]` is code.')
    // a product without a repository has only the path to name
    expect(desk).toContain('take cards, see `src/till.ts#L3`.')
    // the old texts keep their links
    const [old] = await m.features(a.id)
    expect(await m.markdownOf(old!.id)).toContain('see #[[file:src/till.ts#L3]].')
  })

  test('in steps: open rows stay open, and are made the next time below what was made before', async () => {
    const [a, b] = [await m.product('Shop A', ['Shop', ['Till', ['Coupons'], 'Cart']]), await m.product('Shop B', ['Till', ['Coupons', 'Receipts'], 'Loans'])]
    const merge = await m.start({ target: (await m.product('New shop', ['Help'])).id, sides: [a.id, b.id] })
    await m.choose(merge, ['Shop', 'Till'], { choice: 'side', side: 'a', reason: 'x' })
    expect(m.good(await m.make(merge, { leaveOpen: true })).body).toMatchObject({ made: 2, dropped: 0, tree: { open: { total: 4 } } })
    await m.choose(merge, ['Coupons', 'Receipts'], { choice: 'side', side: 'b', reason: 'x' })
    await m.choose(merge, ['Cart'], { choice: 'new', reason: 'x' })
    await m.choose(merge, ['Loans'], { choice: 'drop', reason: 'x' })
    expect(m.good(await m.make(merge)).body).toMatchObject({ made: 3, dropped: 1 })
    expect((await m.features(merge.projectId)).map((f) => `${f.level} ${f.title}`)).toEqual(['1 Help', '1 Shop', '2 Till', '3 Coupons', '3 Receipts', '2 Cart'])
  })

  test('the choices that a person saw are the ones that are made', async () => {
    const [a, b] = [await m.product('Shop A', ['Till', 'Cart']), await m.product('Shop B', ['Till'])]
    const merge = await m.start({ target: (await m.product('New shop', [])).id, sides: [a.id, b.id] })
    await m.choose(merge, ['Till', 'Cart'], { choice: 'side', side: 'a', reason: 'x' })
    const { version } = await m.get(merge)
    await m.choose(merge, ['Cart'], { choice: 'drop', reason: 'x' }, 'second')
    const late = await m.make(merge, { version })
    expect(m.reasonOf(late)).toEqual([409, 'version_conflict'])
    expect(await m.features(merge.projectId)).toEqual([])
    // pressed twice at once: made once
    const twice = await Promise.all([m.make(merge), m.make(merge)])
    expect(twice.map((x) => x.status).sort()).toEqual([200, 409])
    expect((await m.features(merge.projectId)).map((f) => f.title)).toEqual(['Till'])
  })

  test('a feature that the target had before is used, and one that is deleted there can be chosen for again', async () => {
    const [a, b] = [await m.product('Shop A', ['Till', 'Cart']), await m.product('Shop B', ['Till'])]
    const target = await m.product('New shop', ['Desk'])
    const merge = await m.start({ target: target.id, sides: [a.id, b.id] })
    // the list of A says already that its till is the desk of the new shop
    const planId = (await m.get(merge)).sides[0]!.planId
    const item = (await m.items(merge, planId, { level: 'feature' })).find((i) => i.old?.name === 'Till')!
    m.good(await m.pair(merge, planId, item, [target.f['Desk']!]))
    await m.choose(merge, ['Till', 'Cart'], { choice: 'side', side: 'a', reason: 'x' })
    expect((await m.tree(merge)).nodes.map((n) => [n.name, n.document?.title ?? null])).toEqual([
      ['Till', 'Desk'],
      ['Cart', null],
    ])
    expect(m.good(await m.make(merge)).body).toMatchObject({ made: 1, dropped: 0 })
    expect((await m.features(target.id)).map((f) => f.title)).toEqual(['Desk', 'Cart'])
    // nothing was copied, so people compare the two, as in any list; the till of B is changed for the reason of the choice
    expect((await m.get(merge)).sides.map((s) => s.parity)).toEqual([
      { kept: 1, changed: 0, dropped: 0, open: 1, waiting: 0, notDropped: 0 },
      { kept: 0, changed: 1, dropped: 0, open: 0, waiting: 0, notDropped: 0 },
    ])

    const cart = await m.row(merge, 'Cart')
    await m.remove(cart.made!.document!.id)
    const again = await m.row(merge, 'Cart')
    expect(again).toMatchObject({ made: null, choice: { kind: 'side' } })
    // its choice still stands, so it can be made once more, or be chosen anew
    expect((await m.tree(merge)).waiting).toEqual({ features: 1, drops: 0 })
    await m.choose(merge, ['Cart'], { choice: 'drop', reason: 'We do not need it' })
    expect(m.good(await m.make(merge)).body).toMatchObject({ made: 0, dropped: 1 })
    expect((await m.get(merge)).sides[0]!.parity).toMatchObject({ dropped: 0, open: 2, waiting: 1, notDropped: 0 })
    // nobody agrees to the drop: the product and the row say so, although the choice stands
    const plan = (await m.get(merge)).sides[0]!.planId
    const asked = (await m.items(merge, plan, { level: 'feature' })).filter((i) => i.decision?.state === 'dropped')
    m.good(await m.refuse(merge, plan, asked, 'Two shops still use it', 'admin'))
    expect((await m.get(merge)).sides[0]!.parity).toMatchObject({ dropped: 0, open: 2, waiting: 0, notDropped: 1 })
    expect(await m.row(merge, 'Cart')).toMatchObject({ choice: { kind: 'drop' }, made: { document: null }, features: [{ parity: { state: 'open', waiting: false } }] })
    // a drop can be chosen anew, too
    await m.choose(merge, ['Cart'], { choice: 'side', side: 'a', reason: 'We do' })
    expect(m.good(await m.make(merge)).body).toMatchObject({ made: 1, dropped: 0 })
    expect((await m.get(merge)).sides[0]!.parity).toMatchObject({ kept: 1, waiting: 0, notDropped: 0 })
    expect((await m.features(target.id)).map((f) => f.title)).toEqual(['Desk', 'Cart'])
  })

  test('below a folder of the target, no deeper than a tree may be; two products can have two features the other way round', async () => {
    const a = await m.product('Shop A', ['One', ['Two', ['Three', ['Four', ['Five']]]]])
    const b = await m.product('Shop B', ['Two', ['One', ['Six']]])
    const target = await m.product('New shop', ['Shops', ['North']])
    const merge = await m.start({ target: target.id, sides: [a.id, b.id], targetFolder: target.f['North']! })
    await m.choose(merge, await m.rows(merge), { choice: 'new', reason: 'x' })
    await m.choose(merge, ['Two'], { choice: 'side', side: 'b', reason: 'x' })
    const shown = (await m.tree(merge)).nodes.map((n) => [n.name, n.level])
    m.good(await m.make(merge))
    const features = await m.features(target.id)
    expect(features.filter((f) => f.level > 2).map((f) => [f.title, f.level - 2])).toEqual(shown)
    expect(features).toHaveLength(8)
    expect(Math.max(...features.map((f) => f.level))).toBeLessThanOrEqual(5)
  })

  test('nothing is made when the target has no room for all of it', async () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => `F${i}`)
    const [a, b] = [await m.product('Shop A', many(8)), await m.product('Shop B', ['Till'])]
    const target = await m.product('New shop', [])
    const filled = MAX_FEATURES_PER_PROJECT - 5
    await m.fill(target.id, filled)
    const merge = await m.start({ target: target.id, sides: [a.id, b.id] })
    await m.choose(merge, await m.rows(merge), { choice: 'new', reason: 'x' })
    const full = await m.make(merge)
    expect([full.status, full.body.error.code]).toEqual([422, 'limit_reached'])
    expect(await m.features(target.id)).toHaveLength(filled)
    expect((await m.get(merge)).counts.made).toBe(0)
  })

  test('a personal space has nobody else: a drop counts at once', async () => {
    const s = await m.personal(async (create) => {
      const [a, b, target] = [await create('Shop A', ['Till', 'Cart']), await create('Shop B', ['Till']), await create('New shop', [])]
      return { target, sides: [a, b] }
    })
    const merge = m.good(await s.call('specs.productMerges.create', { projectId: s.target }, { name: 'x', sides: s.sides.map((projectId) => ({ projectId })) }), 201).body as ProductMerge
    const p = { projectId: s.target, mergeId: merge.id }
    const rows = m.good(await s.call('specs.productMerges.rows', p)).body.items as ProductMergeRow[]
    const chosen = m.good(await s.call('specs.productMerges.choose', p, { rows: rows.map(m.ref), choice: 'drop', reason: 'x' })).body
    m.good(await s.call('specs.productMerges.make', p, { version: chosen.merge.version }))
    expect(m.good(await s.call('specs.productMerges.get', p)).body.sides.map((x: ProductMerge['sides'][number]) => x.parity)).toEqual([
      { kept: 0, changed: 0, dropped: 2, open: 0, waiting: 0, notDropped: 0 },
      { kept: 0, changed: 0, dropped: 1, open: 0, waiting: 0, notDropped: 0 },
    ])
  })
})

// ---- contracts ----

describe('contracts that promise a feature', () => {
  test('are shown at its row: by the feature, one above it, or a spec that changes it', async () => {
    const [a, b] = [await m.product('Shop A', ['Shop', ['Till', 'Cart'], 'Loans', 'Help']), await m.product('Shop B', ['Till'])]
    const merge = await m.start({ target: (await m.product('New shop', [])).id, sides: [a.id, b.id] })
    const list = await m.contract(a.id, 'Contract with Kärntner Kassa', [
      { number: '4.1', body: 'The till prints a receipt SECRET.', documents: [a.f['Till']!] },
      { number: '4.2', body: 'The shop is open all day.', documents: [a.f['Shop']!] },
      { number: '4.3', body: 'Loans are given.', documents: [a.f['Loans']!], state: 'refused' },
      { number: '4.4', body: 'Help is near.', documents: [a.f['Help']!], status: 'proposed' },
    ])
    const till = await m.row(merge, 'Till')
    expect(till.features[0]).toMatchObject({
      side: 'a',
      morePromises: 0,
      promises: [
        { listId: list.id, list: 'Contract with Kärntner Kassa', demandId: list.demands[0], number: '4.1', text: 'The till prints a receipt SECRET.' },
        { listId: list.id, number: '4.2' },
      ],
    })
    expect(till.features[1]).toMatchObject({ side: 'b', promises: [], morePromises: 0 })
    // refused, and only proposed: no promise
    expect((await m.rows(merge, { show: 'promised' })).map((r) => [r.name, r.features[0]!.promises.length])).toEqual([
      ['Shop', 1],
      ['Till', 2],
      ['Cart', 1],
    ])
    // a list for named people is not told to the others, but that there is one is no secret
    await m.limitTo(list.id, 'owner')
    expect((await m.row(merge, 'Till')).features[0]).toMatchObject({ promises: [], morePromises: 2 })
    expect((await m.row(merge, 'Till', 'owner')).features[0]!.promises).toHaveLength(2)
    expect(await m.rows(merge, { show: 'promised' })).toHaveLength(3)
  })
})

// ---- who may ----

describe('who may do what', () => {
  test('the target and every product: who reads only the target sees names and choices, and none of the words', async () => {
    const [a, b] = [await m.product('Shop A', ['Till', 'Cart'], { more: ['aOnly'] }), await m.product('Shop B', ['Till', 'Loans'])]
    const target = await m.product('New shop', [], { more: ['newOnly', 'aOnly'] })
    const merge = await m.start({ target: target.id, sides: [a.id, b.id] })
    // even when every chosen row is one they may choose for
    await m.choose(merge, ['Cart'], { choice: 'new', reason: 'x' })
    expect(m.reasonOf(await m.make(merge, { leaveOpen: true }, 'aOnly'))).toEqual([403, 'old_side_hidden'])
    await m.choose(merge, ['Cart'], { choice: 'open' })
    await m.contract(a.id, 'A contract', [{ number: '1', body: 'The till works.', documents: [a.f['Till']!] }])
    await m.choose(merge, ['Till'], { choice: 'side', side: 'a', reason: 'More people use it' })
    await m.change(merge, 'Till', { difference: 'A SECRET difference.', features: [{ id: (await m.row(merge, 'Till')).features[0]!.id, customers: 5 }] })

    const seen = await m.get(merge, 'newOnly')
    expect(seen).toMatchObject({ mayEdit: true, mayMake: false, mayDelete: false })
    expect(seen.sides.map((s) => [s.name, s.mayRead, s.project?.key ?? null])).toEqual([
      ['Shop A', false, null],
      ['Shop B', false, null],
    ])
    const till = await m.row(merge, 'Till', 'newOnly')
    expect(till).toMatchObject({ mayRead: false, difference: null, choice: { reason: 'More people use it' } })
    for (const f of till.features) expect(f).toMatchObject({ title: 'Till', document: null, rules: null, promises: [], morePromises: 0 })
    expect(till.features[0]!.customers).toBe(5)
    expect(await m.rows(merge, { show: 'promised' }, 'newOnly')).toEqual([])
    // and changes nothing in a row of a product they do not read
    for (const [who, title, status] of [['newOnly', 'Cart', 403], ['aOnly', 'Loans', 403], ['aOnly', 'Till', 403], ['aOnly', 'Cart', 200], ['viewer', 'Cart', 403]] as const) {
      const a = await m.call(who, 'specs.productMerges.choose', merge, { rows: [m.ref(await m.row(merge, title))], choice: 'new', reason: 'x' })
      expect([who, title, a.status]).toEqual([who, title, status])
    }
    expect(m.reasonOf(await m.call('newOnly', 'specs.productMerges.choose', merge, { rows: [m.ref(await m.row(merge, 'Cart'))], choice: 'new', reason: 'x' }))).toEqual([403, 'old_side_hidden'])
    // the features of the target are made by who reads all of it
    for (const who of ['newOnly', 'aOnly', 'viewer'] as const) expect((await m.make(merge, { leaveOpen: true }, who)).status).toBe(403)
    // who reads one product of a row reads its words, but not the difference, which quotes both
    const half = await m.row(merge, 'Till', 'aOnly')
    expect([half.mayRead, half.difference, half.features[0]!.promises.length, half.features[0]!.rules, half.features[1]!.rules]).toEqual([false, null, 1, 1, null])
    // starting one takes reading every product
    const start = (who: Parameters<typeof m.call>[0]) => m.call(who, 'specs.productMerges.create', { projectId: target.id }, { name: 'x', sides: [{ projectId: a.id }, { projectId: b.id }] })
    expect(m.reasonOf(await start('aOnly'))).toEqual([404, 'not_found'])
    expect((await start('viewer')).status).toBe(403)
    expect(await m.plans(target.id)).toHaveLength(2)
  })

  test('nobody else: no role, another organisation, signed out, another project, ids of nothing', async () => {
    const [a, b] = [await m.product('Shop A', ['Till']), await m.product('Shop B', ['Till'])]
    const target = await m.product('New shop', [])
    const merge = await m.start({ target: target.id, sides: [a.id, b.id] })
    const row = await m.row(merge, 'Till')
    const all: Array<[Parameters<typeof m.call>[1], Record<string, unknown> | undefined]> = [
      ['specs.productMerges.get', undefined],
      ['specs.productMerges.rows', undefined],
      ['specs.productMerges.tree', undefined],
      ['specs.productMerges.update', { version: 1, name: 'x' }],
      ['specs.productMerges.updateRow', { version: 1, newName: 'x' }],
      ['specs.productMerges.choose', { rows: [m.ref(row)], choice: 'new', reason: 'x' }],
      ['specs.productMerges.join', { rows: [m.ref(row), { id: crypto.randomUUID(), version: 1 }] }],
      ['specs.productMerges.split', { row: m.ref(row), features: [row.features[0]!.id] }],
      ['specs.productMerges.answer', { rows: [m.ref(row)], answer: 'accept' }],
      ['specs.productMerges.make', { version: 1, leaveOpen: true }],
      ['specs.productMerges.delete', undefined],
    ]
    for (const [name, body] of all) {
      const at = { projectId: target.id, mergeId: merge.mergeId, rowId: row.id }
      expect([name, (await m.call(null, name, at, body)).status]).toEqual([name, 401])
      for (const who of ['nobody', 'outsider'] as const) expect([name, who, (await m.call(who, name, at, body)).status]).toEqual([name, who, 404])
      expect([name, (await m.call('outsider', name, { ...at, orgId: m.c.orgB.id }, body)).status]).toEqual([name, 404])
      // the merge of another project of the same people, and one that is nowhere
      expect([name, (await m.call('admin', name, { ...at, projectId: a.id }, body)).status]).toEqual([name, 404])
      expect([name, (await m.call('admin', name, { ...at, mergeId: crypto.randomUUID() }, body)).status]).toEqual([name, 404])
    }
    expect((await m.call('nobody', 'specs.productMerges.list', { projectId: target.id })).status).toBe(404)
    expect((await m.list(target.id, 'viewer'))).toMatchObject({ enabled: true, mayCreate: false, items: [{ id: merge.mergeId, sides: ['Shop A', 'Shop B'], rows: 1, open: 1 }] })
    expect((await m.list(target.id)).mayCreate).toBe(true)
    // a row of another merge
    const other = await m.start({ target: (await m.product('New shop', [])).id, sides: [a.id, b.id] })
    expect((await m.call('editor', 'specs.productMerges.choose', other, { rows: [m.ref(row)], choice: 'new', reason: 'x' })).status).toBe(404)
    expect((await m.call('editor', 'specs.productMerges.updateRow', { ...other, rowId: row.id }, { version: 1, newName: 'x' })).status).toBe(404)
  })

  test('its name, deleting it, and the plans of its sides', async () => {
    const [a, b] = [await m.product('Shop A', ['Till']), await m.product('Shop B', ['Till'])]
    const merge = await m.start({ target: (await m.product('New shop', [])).id, sides: [a.id, b.id] })
    const { version, sides } = await m.get(merge)
    const rename = (body: Record<string, unknown>) => m.call('editor', 'specs.productMerges.update', merge, body)
    expect(m.good(await rename({ version, name: ' Two shops ' })).body.name).toBe('Two shops')
    expect(m.reasonOf(await rename({ version, name: 'Three shops' }))).toEqual([409, 'version_conflict'])
    for (const name of ['', 'x'.repeat(101), 'a\nb']) expect(m.reasonOf(await rename({ version: version + 1, name }))).toEqual([400, 'validation_failed'])
    // a plan that is a side stays as long as the merge does
    expect(m.reasonOf(await m.deletePlan(merge, sides[0]!.planId, 'admin'))).toEqual([409, 'parity_in_merge'])
    expect((await m.call('editor', 'specs.productMerges.delete', merge)).status).toBe(403)
    expect((await m.call('admin', 'specs.productMerges.delete', merge)).status).toBe(204)
    expect((await m.call('admin', 'specs.productMerges.get', merge)).status).toBe(404)
    expect(await m.plans(merge.projectId)).toHaveLength(2)
    expect((await m.deletePlan(merge, sides[0]!.planId, 'admin')).status).toBe(204)
    expect((await m.told(merge.mergeId)).audits.map((x) => x['change'])).toEqual(['started', 'renamed', 'deleted'])
  })

  test('a product whose project is purged: its names and choices stay, and its features are not taken any more', async () => {
    const [a, b] = [await m.product('Shop A', ['Till', 'Cart']), await m.product('Shop B', ['Till'])]
    const merge = await m.start({ target: (await m.product('New shop', [])).id, sides: [a.id, b.id] })
    await m.choose(merge, ['Cart'], { choice: 'drop', reason: 'x' })
    await m.purge(a.id)
    const now = await m.get(merge)
    expect(now.sides[0]).toMatchObject({ name: 'Shop A', project: null, state: 'project_gone', mayRead: false, features: { total: 2, drop: 1, open: 1 } })
    expect((await m.rows(merge)).map((r) => [r.name, r.choice?.kind ?? null])).toEqual([
      ['Till', null],
      ['Cart', 'drop'],
    ])
    addsUp(now, await m.rows(merge))
  })

  test('the switches: everything can be read, and nothing changes', async () => {
    const [a, b] = [await m.product('Shop A', ['Till']), await m.product('Shop B', ['Till'])]
    const target = await m.product('New shop', [])
    const merge = await m.start({ target: target.id, sides: [a.id, b.id] })
    const row = await m.row(merge, 'Till')
    const via = m.off
    expect(m.good(await m.call('editor', 'specs.productMerges.list', { projectId: target.id }, undefined, { via })).body).toMatchObject({ enabled: false, mayCreate: false, items: [{ id: merge.mergeId }] })
    expect(m.good(await m.call('admin', 'specs.productMerges.get', merge, undefined, { via })).body).toMatchObject({ mayEdit: false, mayMake: false, mayDelete: false })
    expect(m.good(await m.call('editor', 'specs.productMerges.rows', merge, undefined, { via })).body.items).toHaveLength(1)
    m.good(await m.call('editor', 'specs.productMerges.tree', merge, undefined, { via }))
    const create = { name: 'x', sides: [{ projectId: a.id }, { projectId: b.id }] }
    for (const [name, body] of [
      ['create', create],
      ['update', { version: 1, name: 'x' }],
      ['choose', { rows: [m.ref(row)], choice: 'new', reason: 'x' }],
      ['updateRow', { version: 1, newName: 'x' }],
      ['join', { rows: [m.ref(row), { id: crypto.randomUUID(), version: 1 }] }],
      ['split', { row: m.ref(row), features: [row.features[0]!.id] }],
      ['answer', { rows: [m.ref(row)], answer: 'accept' }],
      ['make', { version: 1, leaveOpen: true }],
      ['delete', undefined],
    ] as const) {
      const a = await m.call('admin', `specs.productMerges.${name}`, { ...merge, rowId: row.id }, body, { via })
      expect([name, a.status, a.body.error.code]).toEqual([name, 403, 'feature_disabled'])
    }
    // the lists of the sides are RPL-1's: with that switch off there is no new merge, and nothing is made in them
    const noParity = await m.without('specs.parity')
    expect(m.good(await m.call('editor', 'specs.productMerges.list', { projectId: target.id }, undefined, { via: noParity })).body).toMatchObject({ enabled: true, mayCreate: false })
    const started = await m.call('editor', 'specs.productMerges.create', { projectId: target.id }, create, { via: noParity })
    expect([started.status, started.body.error.code]).toEqual([403, 'feature_disabled'])
    const chosen = m.good(await m.call('editor', 'specs.productMerges.choose', merge, { rows: [m.ref(row)], choice: 'new', reason: 'x' }, { via: noParity })).body
    const made = await m.call('editor', 'specs.productMerges.make', merge, { version: chosen.merge.version }, { via: noParity })
    expect([made.status, made.body.error.code]).toEqual([403, 'feature_disabled'])
    expect(await m.features(target.id)).toEqual([])
  })

  test('at most five in one project, also when two are started at once', async () => {
    const [a, b] = [await m.product('Shop A', ['Till']), await m.product('Shop B', ['Till'])]
    const target = await m.product('New shop', [])
    for (let n = 1; n < PRODUCT_MERGE_LIMITS.perProject; n++) await m.start({ target: target.id, sides: [a.id, b.id] }, `Merge ${n}`)
    const start = () => m.call('editor', 'specs.productMerges.create', { projectId: target.id }, { name: 'x', sides: [{ projectId: a.id }, { projectId: b.id }] })
    const both = await Promise.all([start(), start()])
    expect(both.map((x) => x.status).sort()).toEqual([201, 422])
    const full = both.find((x) => x.status === 422)!
    expect([full.body.error.code, full.body.error.details.limit]).toEqual(['limit_reached', 'product_merges_per_project'])
    expect((await m.list(target.id)).items).toHaveLength(PRODUCT_MERGE_LIMITS.perProject)
  })
})
