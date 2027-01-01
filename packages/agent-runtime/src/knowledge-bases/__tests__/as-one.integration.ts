/** What a person finds in several knowledge bases that are searched as one (KNW-8): which bases were chosen and why, what each gave, and that every base keeps its own rights. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { madeUpModels, madeUpVectorModel } from '../../testing/index.ts'
import type { AskedOfGroup } from '../group/searching.ts'
import { type Asker, BaseRefused, type GivenDocument } from '../index.ts'
import { asOneIn } from './as-one.ts'
import { ADA, AREA, type BasesWorld, basesWorld, BRITTA, EDDIE, NILS, OLGA, ROBOT, RULES, SVEN } from './world.ts'

let w: BasesWorld
let one: ReturnType<typeof asOneIn>
let label = ''
let count = 0
const models = madeUpModels(madeUpVectorModel({ scale: { from: 0.3, to: 0.95, alike: 0.9 }, least: null }))
beforeAll(async () => {
  w = await basesWorld({ models })
  one = asOneIn({ store: w.t.store, clock: w.clock, models })
})
afterAll(() => w.drop())
beforeEach(() => {
  label = `group-${++count}`
  one.before.clear()
  one.searched.length = 0
})

const id = (name: string) => `${name}-${count}`
async function make(name: string, documents: GivenDocument[], more: Partial<Parameters<BasesWorld['bases']['make']>[2]> = {}): Promise<void> {
  await w.bases.make(AREA, ADA, { id: id(name), ...RULES, title: `About ${name}`, about: `What we say about ${name}.`, labels: [label], ...more })
  if (documents.length > 0) await w.bases.change(AREA, ADA, id(name), { put: documents })
}
async function settle(): Promise<void> {
  await w.read()
  await w.indexer.round(AREA, new AbortController().signal)
  await w.read()
}
const lantern = (key: string, text: string, more: Partial<GivenDocument> = {}): GivenDocument => ({ key, title: `The ${key}`, text, ...more })
const search = (by: Asker, question = 'lantern', more: Omit<AskedOfGroup, 'question'> = {}) => one.searching.search(AREA, by, { label }, { question, ...more })
const refused = async (work: Promise<unknown>) => {
  const err = await work.then(() => null, (thrown: unknown) => thrown)
  if (!(err instanceof BaseRefused)) throw err ?? new Error('It was not refused.')
  return err.code
}
const eventsOf = async (type: string): Promise<Array<{ by: string; details: Record<string, unknown> }>> => (await w.sql`select actor_kind as kind, actor_id as id, details::text as details from area_events where area_id = ${AREA} and type = ${type} order by 1, 2`).map(({ kind, id: by, details }: { kind: string; id: string; details: string }) => ({ by: `${kind} ${by}`, details: JSON.parse(details) as Record<string, unknown> }))
const wasOf = ({ bases }: Awaited<ReturnType<typeof search>>) => Object.fromEntries(bases.map((base) => [base.id.replace(/-\d+$/, ''), base.was]))
const NAMES = ['refunds', 'shops', 'travel', 'parking', 'meals', 'badges']

describe('A few bases as one', () => {
  beforeEach(async () => {
    await make('refunds', [lantern('limits', 'A lantern comes back within 30 days.'), lantern('both', 'Every lantern has a green handle and a number below it.')])
    await make('shops', [lantern('same', 'Every lantern has a green handle and a number below it.')])
    await settle()
  })

  test('all are asked, one order holds the parts of all, and the same text is there once with both places', async () => {
    const found = await search(SVEN, 'lantern with a green handle')
    expect(found.chosen).toMatchObject({ by: 'all', why: null, model: null })
    expect(found.bases.map(({ id, title, version, was, score, trouble, isHeld, found: parts }) => ({ id, title, version, was, score, trouble, isHeld, parts }))).toEqual([
      { id: id('refunds'), title: 'About refunds', version: 1, was: 'asked', score: null, trouble: null, isHeld: false, parts: 2 },
      { id: id('shops'), title: 'About shops', version: 1, was: 'asked', score: null, trouble: null, isHeld: false, parts: 1 },
    ])
    const [first] = found.parts
    expect(first!.document).toMatchObject({ version: '1', at: expect.any(Date) as never })
    expect([[first!.base, first!.document.name], ...first!.alsoInBases.map(({ base, name }) => [base, name])].toSorted()).toEqual([[id('refunds'), 'both'], [id('shops'), 'same']])
    expect(found.parts.filter(({ text }) => text.includes('green handle'))).toHaveLength(1)
    expect([found.found, found.more, found.parts.length]).toEqual([2, false, 2])
  })

  test('a list of bases is a group like a label, in the order in which they are named', async () => {
    const found = await one.searching.search(AREA, SVEN, { bases: [id('shops'), id('refunds'), 'never-there'] }, { question: 'lantern' })
    expect(found.bases.map((base) => base.id).toSorted()).toEqual([id('refunds'), id('shops')])
    expect(found.parts).toHaveLength(2)
  })

  test('another version of one base is searched when somebody says so', async () => {
    await w.bases.change(AREA, ADA, id('refunds'), { put: [lantern('limits', 'A lantern comes back within 14 days.')] })
    await settle()
    const texts = async (versions?: Record<string, number>) => (await search(OLGA, 'lantern days', versions && { versions })).parts.map(({ text }) => text).join(' ')
    expect([(await texts()).includes('14 days'), (await texts({ [id('refunds')]: 1 })).includes('30 days')]).toEqual([true, true])
    expect(await refused(search(OLGA, 'lantern', { versions: { [id('refunds')]: 9 } }))).toBe('not_there')
  })

  test('for a decision a base whose version nobody has approved says so', async () => {
    await make('approved', [lantern('approved', 'A lantern of the approved kind has three legs.')], { needsApproval: true })
    await settle()
    // nobody has searched in it by now, because it waits for its owner
    expect(wasOf(await search(SVEN))).toEqual({ refunds: 'asked', shops: 'asked', approved: 'empty' })
    await w.bases.approve(AREA, OLGA, id('approved'), 1, { note: null })
    const held = async (isForDecision: boolean) => (await search(OLGA, 'lantern', { isForDecision })).bases.map((base) => [base.id, base.isHeld])
    expect(await held(true)).toEqual([[id('approved'), false], [id('refunds'), true], [id('shops'), true]])
    expect(await held(false)).toEqual([[id('approved'), false], [id('refunds'), false], [id('shops'), false]])
  })

  test('a base that is slow, and one that fails, hold up nobody and are named', async () => {
    one.before.set(id('shops'), () => Bun.sleep(3_000))
    const begun = performance.now()
    const late = await search(SVEN)
    expect(performance.now() - begun).toBeLessThan(1_500)
    expect(late.bases.map((base) => [base.id, base.trouble, base.found])).toEqual([[id('refunds'), null, 2], [id('shops'), 'late', 0]])
    one.before.set(id('shops'), () => { throw new Error('it is broken') })
    const failed = await search(SVEN)
    expect([failed.bases.map(({ trouble }) => trouble), failed.parts.map(({ base }) => base)]).toEqual([[null, 'failed'], [id('refunds'), id('refunds')]])
  })
})

describe('Many bases as one', () => {
  beforeEach(async () => {
    for (const name of NAMES) await make(name, [lantern(name, `The lantern of the ${name} hangs at the door.`)])
    await settle()
  })

  test('four are asked, the one that fits first, and each says how well it fits', async () => {
    const found = await search(SVEN, 'What about parking?')
    expect(found.chosen).toMatchObject({ by: 'meaning', why: null, model: 'made-up@1:384' })
    expect(found.bases[0]).toMatchObject({ id: id('parking'), was: 'asked', found: 1 })
    expect(found.bases.map(({ was }) => was)).toEqual(['asked', 'asked', 'asked', 'asked', 'left', 'left'])
    const scores = found.bases.map(({ score }) => score!)
    expect(scores).toEqual(scores.toSorted((a, b) => b - a))
    expect(one.searched).toHaveLength(4)
  })

  test('without a model for the meaning all are asked, and it says why', async () => {
    const model = models.now
    models.now = null
    const found = await search(SVEN).finally(() => void (models.now = model))
    expect([found.chosen.by, found.chosen.why, found.bases.filter(({ was }) => was === 'asked').length]).toEqual(['all', 'no_model', 6])
  })

  test('no more parts than somebody wants, and it says that there are more', async () => {
    const found = await search(SVEN, 'lantern', { limit: 2 })
    expect([found.parts.length, found.more, found.found]).toEqual([2, true, 4])
  })
})

describe('The rights of each base', () => {
  beforeEach(async () => {
    await make('open', [lantern('open', 'The lantern of the hall is of tin.')])
    await make('board', [lantern('board', 'The lantern of the board is of gold.')], { title: 'Secrets of the board', searchers: ['finance-head'] })
    await settle()
  })

  test('one in which somebody may not search is not asked, and nothing names it', async () => {
    const found = await search(SVEN)
    expect(found.bases.map((base) => base.id)).toEqual([id('open')])
    expect(JSON.stringify(found)).not.toMatch(/board|gold/i)
    expect(one.searched).toEqual([id('open')])
    expect((await search(OLGA)).parts).toHaveLength(2)
  })

  test('whoever may search in none hears it only when they know of one', async () => {
    expect([await refused(search(NILS)), await refused(search(BRITTA)), await refused(one.searching.search(AREA, SVEN, { bases: [id('board')] }, { question: 'lantern' }))]).toEqual(['not_there', 'not_allowed', 'not_there'])
    expect(await refused(one.searching.search(AREA, ADA, { label: 'nobody-has-it' }, { question: 'lantern' }))).toBe('not_there')
  })

  test('as somebody else: only in the bases that one owns, and one that is closed for them says so', async () => {
    const asSven = await search(OLGA, 'lantern', { as: { person: 'sven' } })
    expect([wasOf(asSven), asSven.parts.map(({ base }) => base)]).toEqual([{ open: 'asked', board: 'closed' }, [id('open')]])
    expect([await refused(search(SVEN, 'lantern', { as: { person: 'olga' } })), await refused(search(EDDIE, 'lantern', { as: { person: 'olga' } })), await refused(search(ADA, 'lantern', { as: { person: 'nobody' } }))]).toEqual(['not_allowed', 'not_allowed', 'not_there'])
    const looked = (await eventsOf('bases.searched_as')).filter(({ details }) => details.group === `#${label}`)
    expect(looked.map(({ by, details }) => [by, details.person])).toEqual([['person olga', 'sven']])
    expect(JSON.stringify(looked)).not.toContain('lantern')
  })

  test('as nobody: what an agent finds that works for nobody', async () => {
    await w.bases.change(AREA, ADA, id('open'), { put: [lantern('clerks', 'The lantern of the clerks is of silver.', { readers: ['role:clerk'] })] })
    await settle()
    expect((await search(SVEN)).parts.map(({ document }) => document.name).toSorted()).toEqual(['clerks', 'open'])
    expect((await search(ADA, 'lantern', { as: 'nobody' })).parts.map(({ document }) => document.name).toSorted()).toEqual(['board', 'open'])
    // the owner may read this one, and an agent that works for nobody may not
    await w.bases.change(AREA, ADA, id('open'), { put: [lantern('heads', 'The lantern of the heads is of copper.', { readers: ['role:finance-head'] })] })
    await settle()
    const names = async (more: object) => (await search(OLGA, 'lantern', more)).parts.map(({ document }) => document.name).toSorted()
    expect([await names({}), await names({ as: 'nobody' })]).toEqual([['board', 'heads', 'open'], ['board', 'open']])
    expect((await search(ROBOT)).bases).toHaveLength(2)
  })

  test('a base in which nothing is yet says so, and a group of such bases finds nothing', async () => {
    await make('new', [])
    expect(wasOf(await search(OLGA))).toEqual({ board: 'asked', open: 'asked', new: 'empty' })
    const none = await one.searching.search(AREA, OLGA, { bases: [id('new')] }, { question: 'lantern' })
    expect([wasOf(none), none.parts, none.found]).toEqual([{ new: 'empty' }, [], 0])
  })
})

describe('Which groups there are', () => {
  const pkg = (name: string, connection: object) => ({ manifest: { name, title: `The ${name}` }, connections: { connections: { rules: { kind: 'knowledge', ...connection } } } }) as never

  test('labels and the groups of packages, with the bases that are for this one alone', async () => {
    await make('open', [])
    await make('board', [], { title: 'Secrets of the board', searchers: ['finance-head'] })
    await make('alone', [], { labels: [], searchers: ['finance-head'] })
    const desk = asOneIn({ store: w.t.store, clock: w.clock, models, packages: () => [pkg('refunds', { label }), pkg('answers', { bases: [id('board'), id('open')] }), pkg('single', { base: id('open') }), pkg('gone', { bases: [id('open'), 'never-there'] })] }).desk
    const plain = (base: string) => base.replace(/-\d+$/, '')
    const of = async (asker: Asker) => {
      const { bases, groups } = await desk.groups(AREA, asker)
      const own = bases.filter((base) => base.id.endsWith(`-${count}`)).map((base) => [plain(base.id), base.maySearch, base.mayChange, base.maySet])
      return [own, groups.filter((group) => group.bases.some((base) => base.endsWith(`-${count}`))).map(({ label: named, bases: those, packages }) => [named, those.map(plain), packages.map(({ name }) => name)])]
    }
    expect(await of(OLGA)).toEqual([[['alone', true, true, true], ['open', true, true, true], ['board', true, true, true]], [[label, ['open', 'board'], ['refunds']], [null, ['board', 'open'], ['answers']]]])
    expect(await of(SVEN)).toEqual([[['open', true, false, false]], [[label, ['open'], ['refunds']]]])
    expect(await of(ADA)).toEqual([[['alone', false, true, true], ['open', false, true, true], ['board', false, true, true]], (await of(OLGA))[1]!])
    expect(JSON.stringify(await desk.groups(AREA, SVEN))).not.toContain('Secrets')
    expect([await of(NILS), await of(BRITTA)]).toEqual([[[], []], [[], []]])
  })
})

describe('How the bases are chosen', () => {
  test('an administrator says it for the area, nobody overwrites what they have not seen, and the record says who', async () => {
    const [first, second] = [await one.desk.choosing(AREA, ADA), await one.desk.choosing(AREA, SVEN)]
    expect([first, second].map(({ by, mostUsd, changed, today, models, mayChange }) => ({ by, mostUsd, changed, today: today && today.usd, models, mayChange }))).toEqual([
      { by: 'meaning', mostUsd: '1', changed: null, today: '0', models: { meaning: true, model: false }, mayChange: true }, { by: 'meaning', mostUsd: '1', changed: null, today: null, models: { meaning: true, model: false }, mayChange: false },
    ])
    for (const asker of [OLGA, SVEN, BRITTA]) expect(await refused(one.desk.setChoosing(AREA, asker, { by: 'model', mostUsd: '2' }))).toBe('not_allowed')
    // two administrators press Save at the same moment, and both have seen the same
    const both = await Promise.allSettled([{ by: 'model', mostUsd: '2.5' }, { by: 'model', mostUsd: '4' }].map((wanted) => one.desk.setChoosing(AREA, ADA, wanted as never, first.seen)))
    expect(both.map(({ status }) => status).toSorted()).toEqual(['fulfilled', 'rejected'])
    const now = await one.desk.choosing(AREA, ADA)
    expect([now.by, now.changed?.by]).toEqual(['model', 'ada'])
    // the same once more is no change, also from whoever has seen something older
    expect((await one.desk.setChoosing(AREA, ADA, { by: 'model', mostUsd: now.mostUsd }, first.seen)).seen).toBe(now.seen)
    const events = await eventsOf('bases.choosing_changed')
    expect(events.map(({ by, details }) => [by, details])).toEqual([['person ada', { before: { by: 'meaning', mostUsd: '1' }, after: { by: 'model', mostUsd: now.mostUsd } }]])
    await one.desk.setChoosing(AREA, ADA, { by: 'meaning', mostUsd: '1' }, now.seen)
  })
})

describe('Newer documents count more (KNW-9)', () => {
  const ago = (days: number): Date => new Date(w.clock.now().getTime() - days * 86_400_000)
  const MUCH = { days: 90, floor: 0.3, day: 'changed', field: null } as const
  const told = ({ parts }: Awaited<ReturnType<typeof search>>) => parts.map(({ base, document, aged }) => [base.replace(/-\d+$/, ''), document.name, aged && Number(aged.weight.toFixed(2))])
  beforeEach(async () => {
    await make('news', [lantern('n-old', 'The price of a lantern is 40 euros.', { changedOn: ago(700) }), lantern('n-new', 'The price of a lantern is 45 euros.', { changedOn: ago(9) })])
    await make('law', [lantern('l-old', 'The price of a lantern is 41 euros.', { changedOn: ago(4_000) })])
    await settle()
  })

  test('how it counts in each base, and which days the documents have, for whoever may search there', async () => {
    await w.searching.set(AREA, ADA, id('news'), { age: MUCH }, {})
    await make('closed', [lantern('c', 'A lantern of the board.', { changedOn: ago(1) })], { searchers: ['board'] })
    await settle()
    const days = async (by: Asker) => (await one.searching.days(AREA, by, { label })).map(({ id: base, age, days }) => [base.replace(/-\d+$/, ''), age?.days ?? null, days?.documents, days?.changed, days?.made])
    expect(await days(ADA)).toEqual([['closed', null, 1, 1, 0], ['law', null, 1, 1, 0], ['news', 90, 2, 2, 0]])
    // whoever may change it can do so with what they have seen here
    const seen = async (by: Asker) => Object.fromEntries((await one.searching.days(AREA, by, { label })).map((base) => [base.id, base.seen]))
    const [mine, his] = [await seen(ADA), await seen(SVEN)]
    expect(Object.values(his)).toEqual([null, null])
    await w.searching.set(AREA, ADA, id('law'), { age: MUCH }, { seen: mine[id('law')]! })
    expect(await refused(w.searching.set(AREA, ADA, id('law'), { age: null }, { seen: mine[id('law')]! }))).toBe('changed')
    await w.searching.set(AREA, ADA, id('law'), { age: null }, {})
    expect(await days(SVEN)).toEqual([['law', null, 1, 1, 0], ['news', 90, 2, 2, 0]])
  })

  test('each base counts it as its own settings say: a law of eleven years ago is not old', async () => {
    const before = await search(OLGA, 'price of a lantern')
    expect(before.parts.every(({ aged }) => aged === null)).toBe(true)
    await w.searching.set(AREA, ADA, id('news'), { age: MUCH }, {})
    const got = await search(OLGA, 'price of a lantern')
    expect(told(got).toSorted()).toEqual([['law', 'l-old', null], ['news', 'n-new', 0.93], ['news', 'n-old', 0.3]])
    expect(got.parts.at(-1)!.document.name).toBe('n-old')
    for (const { score, aged } of got.parts) if (aged) expect(score).toBeCloseTo(aged.fits * aged.weight, 10)
  })

  test('or as this one search says, for all of them, and "not at all" is the search of before', async () => {
    const before = await search(OLGA, 'price of a lantern')
    const got = await search(OLGA, 'price of a lantern', { age: { half_after_days: 90, day: 'changed' } })
    expect(told(got)).toEqual([['news', 'n-new', 0.93], ['news', 'n-old', 0.3], ['law', 'l-old', 0.3]])
    await w.searching.set(AREA, ADA, id('news'), { age: MUCH }, {})
    expect((await search(OLGA, 'price of a lantern', { age: { counts: 'not_at_all' } })).parts).toEqual(before.parts)
  })

  test('the same text in two bases is as new as its newest document that this one may see', async () => {
    const text = 'The price of a lantern is 45 euros.'
    await make('board', [lantern('b-new', text, { changedOn: ago(1), readers: ['role:finance-head'] })])
    await make('shops', [lantern('s-old', text, { changedOn: ago(2_000) })])
    await settle()
    const age = { half_after_days: 90, day: 'changed' } as const
    const heads = async (by: Asker) => (await search(by, 'price of a lantern', { age })).parts.filter((part) => part.text.includes('45')).map(({ base, document, alsoInBases, aged }) => [base.replace(/-\d+$/, ''), document.name, alsoInBases.map(({ name }) => name).toSorted(), Number(aged!.weight.toFixed(2))])
    expect(await heads(OLGA)).toEqual([['board', 'b-new', ['n-new', 's-old'], 0.99]])
    expect(await heads(SVEN)).toEqual([['news', 'n-new', ['s-old'], 0.93]])
  })
})
