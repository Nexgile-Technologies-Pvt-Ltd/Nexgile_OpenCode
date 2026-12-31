import { describe, expect, test } from 'bun:test'
import { besideOf, thingAt } from '../graph.ts'
import { type Group, GROUP_LIMITS, groupsIn, ofKind, thingsIn } from '../groups.ts'
import { aloneIn, contradictionsIn, singleKinds } from '../looks.ts'
import { type Circle, PICTURE_LIMITS, pictureOf } from '../picture.ts'
import { shortestWay } from '../way.ts'
import { type Made, made, type Said, three, times } from './made.ts'

const COMPANY: Said[] = [
  ['part:P-10', 'built_into', 'unit:U-1'], ['part:P-20', 'built_into', 'unit:U-1'], ['part:P-20', 'built_into', 'unit:U-2'],
  ['unit:U-1', 'waited_for', 'order:4711'], ['unit:U-2', 'waited_for', 'order:4712'], ['supplier:Nordwerk', 'delivers', 'part:P-10'], ['supplier:Nordwerk GmbH', 'delivers', 'part:P-20'],
  ['supplier:Nordwerk', 'belongs_to', 'supplier:Birke'],
]
const stepsOf = (groups: Group[] | null) => groups?.map(({ step, things }) => [step, things.length])

describe('The facts as a graph', () => {
  test('two names of one thing are one thing, and each fact counts once for each of its things', () => {
    const { graph, at } = made(COMPANY, { same: { 'supplier:Nordwerk GmbH': 'supplier:Nordwerk' } })
    expect(graph.kinds).toEqual(['order', 'part', 'supplier', 'unit'])
    expect(graph.links).toEqual(['belongs_to', 'built_into', 'delivers', 'waited_for'])
    expect([graph.ids.length, graph.fact.length]).toEqual([8, 8])
    expect([graph.degree[at('supplier:Nordwerk')], graph.degree[at('part:P-20')], graph.degree[at('supplier:Birke')]]).toEqual([3, 3, 1])
    expect(at('supplier:Nordwerk GmbH')).toBe(-1)
  })

  test('is the same graph in whatever order the database sends its rows', async () => {
    const [one, other] = [made(COMPANY), made(COMPANY, { turned: true })]
    expect(Array.from(other.graph.ids)).toEqual(Array.from(one.graph.ids))
    expect(await pictureOf(other.graph, { open: ['part', 'unit'] }, other.rankOf)).toEqual(await pictureOf(one.graph, { open: ['part', 'unit'] }, one.rankOf))
  })

  test('knows its neighbours, and a fact that joins two names of one thing leads nowhere', () => {
    const { graph, at } = made([...COMPANY, ['supplier:Nordwerk', 'belongs_to', 'supplier:Nordwerk GmbH']], { same: { 'supplier:Nordwerk GmbH': 'supplier:Nordwerk' } })
    const { begin, other } = besideOf(graph)
    const around = (name: string) => Array.from(other.subarray(begin[at(name)], begin[at(name) + 1])).sort()
    expect(around('supplier:Nordwerk')).toEqual([at('part:P-10'), at('part:P-20'), at('supplier:Birke')].sort())
    expect(graph.degree[at('supplier:Nordwerk')]).toBe(4)
  })

  test('finds a thing by its number, and none that is not there', () => {
    const { graph, id, at } = made(COMPANY)
    expect(thingAt(graph, id('unit:U-2'))).toBe(at('unit:U-2'))
    expect([thingAt(graph, 0), thingAt(graph, 999)]).toEqual([-1, -1])
  })

  test('without a fact it is empty, and so is every answer about it', async () => {
    const { graph, rankOf } = made([])
    expect(await pictureOf(graph, { open: ['part'] }, rankOf)).toEqual({ circles: [], lines: [], left: { lines: 0, facts: 0 }, isCrowded: false, at: [] })
    expect([contradictionsIn(graph, []), singleKinds(graph), await thingsIn(graph, 'part', rankOf)]).toEqual([[], [], null])
  })
})

/** Two hundred and fifty orders of each of three customers, and some that have only their own part. */
const ORDERS: Said[] = [
  ...times(750, (n): Said => [`order:${three(n)}`, 'placed_by', `customer:C-${n % 3}`]),
  ...times(30, (n): Said => [`order:${three(1000 + n)}`, 'waits_for', `part:P-${n}`]),
]

describe('How the things of a kind are divided', () => {
  test('few of them are shown themselves', async () => {
    const { graph, rankOf } = made(times(GROUP_LIMITS.things, (n) => [`order:${three(n)}`, 'placed_by', 'customer:C'] as Said))
    expect(await groupsIn(graph, ofKind(graph, 'order'), new Set(), rankOf)).toBeNull()
  })

  test('around what most of them belong to, and the others in a group of their own', async () => {
    const { graph, rankOf, id, at } = made(ORDERS)
    const groups = (await groupsIn(graph, ofKind(graph, 'order'), new Set(), rankOf))!
    expect(stepsOf(groups)).toEqual([[`h${id('customer:C-1')}`, 250], [`h${id('customer:C-2')}`, 250], [`h${id('customer:C-0')}`, 250], ['r', 30]])
    expect(groups[0]!.about).toEqual({ is: 'around', hub: at('customer:C-1') })
  })

  test('one thing that everything belongs to divides nothing: what comes after it does', async () => {
    const { graph, rankOf, id } = made([...ORDERS, ...times(780, (n): Said => [`order:${three(n <= 750 ? n : 250 + n)}`, 'sold_by', 'company:Us'])])
    expect(stepsOf(await groupsIn(graph, ofKind(graph, 'order'), new Set(), rankOf))![0]).toEqual([`h${id('customer:C-1')}`, 250])
  })

  test('one thing with 20,000 relations: its things are divided by their names, and each part again, until they can be shown', async () => {
    const own = made(times(20_000, (n) => [`order:${three(n)}`, 'sold_by', 'company:Us'] as Said))
    const { graph, rankOf, nameOf } = own
    const groups = (await groupsIn(graph, ofKind(graph, 'order'), new Set(), rankOf))!
    expect(groups).toHaveLength(GROUP_LIMITS.groups)
    expect(groups[0]).toMatchObject({ step: 'n1', about: { is: 'names' } })
    const first = groups[0]!.about as { first: number; last: number }
    expect([nameOf(first.first), nameOf(first.last)]).toEqual(['order:00001', 'order:00500'])
    const inner = (await groupsIn(graph, groups[0]!.things, new Set(), rankOf))!
    expect(stepsOf(inner)).toEqual([['n1', 166], ['n2', 167], ['n3', 167]])
  })

  test('a long chain has nothing in its middle, so its names divide it', async () => {
    const { graph, rankOf } = made(times(3_000, (n) => [`step:${three(n)}`, 'follows', `step:${three(n + 1)}`] as Said))
    const groups = (await groupsIn(graph, ofKind(graph, 'step'), new Set(), rankOf))!
    expect(new Set(groups.map(({ about }) => about.is))).toEqual(new Set(['names']))
    expect(groups.reduce((sum, { things }) => sum + things.length, 0)).toBe(3_001)
  })

  test('nothing is lost and nothing is there twice, at no depth, and every group becomes smaller', async () => {
    const own = made(randomFacts(12_000))
    const { graph, rankOf } = own
    const down = async (things: readonly number[], used: ReadonlySet<number>, depth: number): Promise<number> => {
      const groups = await groupsIn(graph, things, used, rankOf)
      if (groups === null) return depth
      expect(groups.length).toBeGreaterThan(1)
      expect(groups.length).toBeLessThanOrEqual(GROUP_LIMITS.groups)
      expect(new Set(groups.map(({ step }) => step)).size).toBe(groups.length)
      expect(groups.flatMap((group) => group.things).sort((a, b) => a - b)).toEqual([...things].sort((a, b) => a - b))
      let deepest = depth
      for (const { things: inner, about } of groups) deepest = Math.max(deepest, await down(inner, about.is === 'around' ? new Set([...used, about.hub]) : used, depth + 1))
      return deepest
    }
    for (const kind of graph.kinds) expect(await down(ofKind(graph, kind), new Set(), 0)).toBeLessThan(12)
  })

  test('a place names always the same things, and one that is not there names none', async () => {
    const { graph, rankOf, id, at } = made(ORDERS)
    const place = `order.h${id('customer:C-1')}`
    const things = (await thingsIn(graph, place, rankOf))!
    expect(things).toHaveLength(250)
    expect(things).toContain(at('order:00001'))
    expect(await thingsIn(graph, `${place}.n2`, rankOf)).toHaveLength(125)
    expect(await thingsIn(graph, `part.t${id('part:P-3')}`, rankOf)).toEqual([at('part:P-3')])
    for (const no of ['', 'nothing', 'order.h99999', 'order.x', 'part.t1', `part.t${id('part:P-3')}.n1`, '__proto__']) expect([no, await thingsIn(graph, no, rankOf)]).toEqual([no, null])
  })
})

/** Always the same ones, that look as if nobody had chosen them: some things have very many facts. */
function randomFacts(count: number): Said[] {
  let seed = 7
  const next = (below: number): number => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
    return Math.floor((seed / 2_147_483_648) ** 3 * below)
  }
  const kinds = ['part', 'unit', 'order', 'customer']
  return times(count, () => {
    const at = next(3)
    return [`${kinds[at]}:${three(next(4_000))}`, `leads_${at}`, `${kinds[at + 1]}:${three(next(900))}`]
  })
}

const placesOf = (circles: readonly Circle[]) => circles.map(({ place }) => place)

describe('The picture', () => {
  test('begins with the kinds, how many things each has, and what joins them', async () => {
    const { graph, rankOf } = made(COMPANY)
    const picture = await pictureOf(graph, { open: [] }, rankOf)
    expect(picture.circles.map(({ kind, what, things, facts, isOpen }) => [kind, what, things, facts, isOpen])).toEqual([['order', 'kind', 2, 2, false], ['part', 'kind', 2, 5, false], ['supplier', 'kind', 3, 3, false], ['unit', 'kind', 2, 5, false]])
    expect(picture.lines).toEqual([
      { from: 'part', to: 'unit', link: 'built_into', facts: 3 }, { from: 'supplier', to: 'part', link: 'delivers', facts: 2 }, { from: 'unit', to: 'order', link: 'waited_for', facts: 2 },
      // between two things of one kind
      { from: 'supplier', to: 'supplier', link: 'belongs_to', facts: 1 },
    ])
    expect(picture).toMatchObject({ left: { lines: 0, facts: 0 }, isCrowded: false, at: [] })
  })

  test('a kind that is open has its things inside, and the lines go to them', async () => {
    const { graph, rankOf, id } = made(COMPANY)
    const { circles, lines } = await pictureOf(graph, { open: ['part'] }, rankOf)
    expect(circles.filter(({ inside }) => inside === 'part')).toMatchObject([{ place: `part.t${id('part:P-10')}`, what: 'thing', things: 1, facts: 2, opens: false }, { place: `part.t${id('part:P-20')}`, facts: 3 }])
    expect(circles.find(({ place }) => place === 'part')).toMatchObject({ isOpen: true, facts: 5 })
    expect(lines).toContainEqual({ from: `part.t${id('part:P-20')}`, to: 'unit', link: 'built_into', facts: 2 })
    expect(lines.some(({ from, to }) => from === 'part' || to === 'part')).toBe(false)
  })

  test('every fact is in a line or among those that had no room, whatever is open', async () => {
    const { graph, rankOf } = made(randomFacts(12_000))
    const first = await pictureOf(graph, { open: [] }, rankOf)
    const second = await pictureOf(graph, { open: ['part', 'unit', 'order', 'customer'] }, rankOf)
    const third = await pictureOf(graph, { open: placesOf(second.circles.filter(({ opens }) => opens)) }, rankOf)
    for (const { circles, lines, left } of [first, second, third]) {
      expect(lines.reduce((sum, { facts }) => sum + facts, 0) + left.facts).toBe(12_000)
      expect(circles.length + lines.length).toBeLessThanOrEqual(PICTURE_LIMITS.marks)
      expect(circles.length).toBeLessThanOrEqual(PICTURE_LIMITS.circles)
      expect(new Set(placesOf(circles)).size).toBe(circles.length)
      // the circles inside of another one have all its things
      for (const outer of circles.filter(({ isOpen }) => isOpen)) expect(circles.filter(({ inside }) => inside === outer.place).reduce((sum, { things }) => sum + things, 0)).toBe(outer.things)
      expect([...lines].sort((a, b) => b.facts - a.facts).map(({ facts }) => facts)).toEqual(lines.map(({ facts }) => facts))
    }
    expect([first.isCrowded, third.isCrowded]).toEqual([false, true])
    expect(third.left.lines).toBeGreaterThan(0)
  })

  test('a place inside opens those around it, and one that is not there opens nothing', async () => {
    const { graph, rankOf, id } = made(ORDERS)
    const inside = `order.h${id('customer:C-2')}`
    const { circles } = await pictureOf(graph, { open: [`${inside}.n1`] }, rankOf)
    expect(circles.filter(({ isOpen }) => isOpen).map(({ place }) => place)).toEqual(['order', inside, `${inside}.n1`])
    expect(circles.filter(({ inside: at }) => at === `${inside}.n1`)).toHaveLength(125)
    const closed = await pictureOf(graph, { open: ['nothing.r', 'order.h1', '', 'customer.t1.t1'] }, rankOf)
    expect(closed.circles.filter(({ isOpen }) => isOpen).map(({ place }) => place)).toEqual(['customer', 'order'])
  })

  test('a thing that somebody looks for is opened before all others', async () => {
    const own = made(randomFacts(12_000))
    const { graph, rankOf, id, at } = own
    const wanted = own.nameOf(ofKind(graph, 'part').at(-1)!)
    const open = (await pictureOf(graph, { open: graph.kinds }, rankOf)).circles.filter(({ opens }) => opens).map(({ place }) => place)
    const picture = await pictureOf(graph, { open, things: [at(wanted)] }, rankOf)
    expect(picture.at[0]).toEndWith(`.t${id(wanted)}`)
    expect(picture.circles.find(({ place }) => place === picture.at[0])).toMatchObject({ what: 'thing', things: 1, thing: at(wanted) })
    expect(picture.isCrowded).toBe(true)
  })
})

describe('The shortest way', () => {
  const says = ({ nameOf, graph }: Made, way: ReturnType<typeof shortestWay>) => way?.map(({ to, isBack, fact }) => [isBack ? 'back' : 'there', graph.links[graph.link[fact]!], nameOf(to)])
  test('goes over the facts in both directions', () => {
    const own = made(COMPANY)
    const { graph, at } = own
    expect(says(own, shortestWay(graph, at('supplier:Nordwerk'), at('order:4712')))).toEqual([
      ['there', 'delivers', 'part:P-10'], ['there', 'built_into', 'unit:U-1'], ['back', 'built_into', 'part:P-20'], ['there', 'built_into', 'unit:U-2'], ['there', 'waited_for', 'order:4712'],
    ])
    expect(shortestWay(graph, at('part:P-10'), at('part:P-10'))).toEqual([])
  })

  test('none leads to something apart, and of two that are as short it is always the same', () => {
    const facts: Said[] = [...COMPANY, ['site:West', 'houses', 'unit:U-9'], ['part:P-99', 'built_into', 'unit:U-2'], ['part:P-99', 'built_into', 'unit:U-1']]
    const [one, other] = [made(facts), made(facts, { turned: true })]
    expect(shortestWay(one.graph, one.at('part:P-10'), one.at('site:West'))).toBeNull()
    const way = (own: Made) => says(own, shortestWay(own.graph, own.at('unit:U-1'), own.at('unit:U-2')))
    expect(way(one)).toEqual([['back', 'built_into', 'part:P-20'], ['there', 'built_into', 'unit:U-2']])
    expect(way(other)).toEqual(way(one))
  })

  test('a chain of 100,000 things is gone from end to end', () => {
    const { graph, at } = made(times(100_000, (n) => [`step:${n}`, 'follows', `step:${n + 1}`] as Said))
    expect(shortestWay(graph, at('step:100001'), at('step:1'))).toHaveLength(100_000)
  })
})

describe('What to look at', () => {
  const link = (id: string, one: 'from' | 'to' | 'both' | null) => ({ id, title: id, back: '', from: 'x', to: 'y', one, about: '' })
  test('a thing of which the documents name several, where there is only one', () => {
    const { graph, at } = made([['order:1', 'placed_by', 'customer:A'], ['order:1', 'placed_by', 'customer:B'], ['order:2', 'placed_by', 'customer:A'], ['order:2', 'placed_by', 'customer:A'], ['order:3', 'placed_by', 'customer:B'], ['order:3', 'placed_by', 'customer:C'], ['order:3', 'placed_by', 'customer:D']])
    expect(contradictionsIn(graph, [link('placed_by', 'to')])).toEqual([{ thing: at('order:3'), link: 'placed_by', side: 'from', others: 3 }, { thing: at('order:1'), link: 'placed_by', side: 'from', others: 2 }])
    expect(contradictionsIn(graph, [link('placed_by', 'from')]).map(({ thing, side }) => [thing, side])).toEqual([[at('customer:A'), 'to'], [at('customer:B'), 'to']])
    expect(contradictionsIn(graph, [link('placed_by', 'both')])).toHaveLength(4)
    expect(contradictionsIn(graph, [link('placed_by', null), link('other', 'to')])).toEqual([])
  })

  test('two names of one thing are no contradiction', () => {
    const { graph } = made([['order:1', 'placed_by', 'customer:A'], ['order:1', 'placed_by', 'customer:A GmbH']], { same: { 'customer:A GmbH': 'customer:A' } })
    expect(contradictionsIn(graph, [link('placed_by', 'to')])).toEqual([])
  })

  test('kinds with one thing alone', () => {
    const { graph, at } = made([...COMPANY, ['part:P-10', 'made_in', 'country:Norway'], ['part:P-20', 'made_in', 'country:Norway'], ['unit:U-1', 'built_in', 'year:2031']])
    expect(singleKinds(graph)).toEqual([{ kind: 'country', thing: at('country:Norway') }, { kind: 'year', thing: at('year:2031') }])
  })

  test('things to which no approved fact leads, with what somebody can do about each', () => {
    const { graph } = made(COMPANY)
    const others = {
      isPart: false,
      things: [{ kind: 'part', numbers: '2 2 50 50 51 50 52 52 53 53 54 54' }],
      facts: [
        // P-10 is known. 51 is another name of 50. 52 has a refused fact and one that waits, 53 one that is gone, and 54 a refused one alone
        { link: 'x', state: 'draft' as const, numbers: '1 50 100 1 52 101 51 1 104' }, { link: 'x', state: 'refused' as const, numbers: '52 1 102 54 50 105' }, { link: 'x', state: 'gone' as const, numbers: '53 1 103' },
      ],
    }
    expect(aloneIn(graph, { ...others, things: [{ kind: 'part', numbers: '1 1 50 50 51 50 52 52 53 53 54 54' }] })).toEqual([{ id: 50, why: 'waits', fact: 104 }, { id: 52, why: 'waits', fact: 101 }, { id: 53, why: 'gone', fact: 103 }, { id: 54, why: 'refused', fact: 105 }])
  })
})
