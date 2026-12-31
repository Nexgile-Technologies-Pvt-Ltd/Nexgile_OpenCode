/** PAS-1: what is one piece of work, what was taken back, and what is not told, without an agent. */
import { describe, expect, test } from 'bun:test'
import type { PastWorkLeftOut } from '@nexgile/platform-client'
import { joinWork, JOIN_LIMITS, seriesOf, type JoinableWork } from '../join.ts'

const DAY = 86_400_000
const START = Date.UTC(2023, 0, 1)
type Given = Partial<Omit<JoinableWork, 'at'>> & { day?: number }

/** Works from the oldest to the newest, a day apart, called `a`, `b`, … */
function works(...given: Array<string | Given>): JoinableWork[] {
  return given.map((g, i) => {
    const { day = i, ...w } = typeof g === 'string' ? { title: g } : g
    return { id: String.fromCharCode(97 + i), repository: 'shop', sha: String(i).padStart(40, '0'), at: START + day * DAY, place: i, title: `Work ${i} of its own`, note: '', request: null, tickets: [], files: [`src/${i}/file.ts`], leftOut: null, ...w }
  })
}
/** `ab c | d: taken_back` */
const joined = (list: JoinableWork[]) => {
  const { bundles, leftOut } = joinWork(list)
  const one = bundles.map((b) => [...b].sort().join('')).sort()
  // each is in exactly one place
  expect([...bundles.flat(), ...leftOut.keys()].sort()).toEqual(list.map((w) => w.id).sort())
  return { one, main: bundles.map((b) => b[0]).sort(), out: Object.fromEntries([...leftOut].sort()) as Record<string, PastWorkLeftOut> }
}

describe('what belongs together', () => {
  test('nothing in common: each is one', () => {
    expect(joined(works('Basket with a sum', 'Search by colour')).one).toEqual(['a', 'b'])
    expect(joined([])).toEqual({ one: [], main: [], out: {} })
    expect(joined(works('Only one commit')).one).toEqual(['a'])
  })

  test('the same ticket, also in another repository, until a pause of three months', () => {
    const list = works({ tickets: ['SHOP-1'] }, 'Another one', { tickets: ['SHOP-1'], repository: 'app' }, { tickets: ['SHOP-1'], day: 2 + JOIN_LIMITS.ticketPauseDays + 1 })
    expect(joined(list).one).toEqual(['ac', 'b', 'd'])
  })

  test('an issue of the host by its number is another one in another repository', () => {
    expect(joined(works({ tickets: ['#4'] }, { tickets: ['#4'], repository: 'app' }, { tickets: ['#4'] })).one).toEqual(['ac', 'b'])
  })

  test('a ticket that very much was done for is a theme: its works stay apart, and the finished ticket itself only joins them', () => {
    const list = Array.from({ length: JOIN_LIMITS.perTicket + 1 }, (_, i): JoinableWork => ({ ...works({ tickets: ['SHOP-1'], title: `Piece number ${i} with its own words` })[0]!, id: `w${i}`, sha: null, at: START + i * DAY, place: i }))
    const ticket: JoinableWork = { ...works('The whole shop')[0]!, id: 'ticket', repository: null, sha: null, tickets: ['SHOP-1'], files: [] }
    const { bundles, leftOut } = joinWork([...list, ticket])
    expect(bundles).toHaveLength(list.length)
    expect([...leftOut]).toEqual([['ticket', 'joins']])
  })

  test('a finished ticket goes with the last work that names it, and stands alone when none does', () => {
    const ticket = (id: string, key: string, day = 210): JoinableWork => ({ ...works({ title: `Ticket ${key}`, day })[0]!, id, repository: null, sha: null, tickets: [key], files: [], place: 0 })
    const done = works({ tickets: ['SHOP-1'] }, { tickets: ['SHOP-1'], day: 200 })
    expect(joined([...done, ticket('x', 'SHOP-1'), ticket('y', 'SHOP-2')]).one).toEqual(['a', 'bx', 'y'])
    // closed only when somebody tidied up
    expect(joined([...done, ticket('x', 'SHOP-1', 900)]).one).toEqual(['a', 'bx'])
    // closed long before the work that names it again: that is other work, and as old as itself
    expect(joined([...done, ticket('x', 'SHOP-1', 5)]).one).toEqual(['ax', 'b'])
    expect(joined([done[1]!, ticket('x', 'SHOP-1', 5)]).one).toEqual(['b', 'x'])
  })

  test('the same commit, or the same words of the same second, in two repositories', () => {
    const [a, b] = works('Prices with tax', 'Vouchers')
    const copies: JoinableWork[] = [{ ...a!, id: 'c', repository: 'fork' }, { ...b!, id: 'd', repository: 'imported', sha: 'f'.repeat(40) }]
    expect(joined([a!, b!, ...copies]).one).toEqual(['ac', 'bd'])
  })

  test('"part 2 of 3" in every form, but no other series', () => {
    expect(joined(works('Returns page (part 1 of 3)', 'Something else', 'Returns page, part 2/3', 'feat: returns page [3/3]')).one).toEqual(['acd', 'b'])
    expect(joined(works('Kasse Teil 1', 'Kasse Teil 2', 'Lager Teil 1')).one).toEqual(['ab', 'c'])
    expect(joined(works('Orders (1/2)', { title: 'Orders (2/2)', day: 400 })).one).toEqual(['a', 'b'])
    expect(seriesOf('Take part in the survey')).toBeNull()
    expect(seriesOf('Raise the limit to 3/4')).toBeNull()
    expect(seriesOf('Counterpart 2 of the contract')).toBeNull()
    expect(seriesOf('決済画面 その2')).toBe('決済画面')
    expect(seriesOf('Part 2')).toBeNull()
  })

  test('the same words soon after, and a follow-up by number', () => {
    expect(joined(works('Vouchers at the checkout', 'Vouchers at the checkout.', { title: 'Vouchers at the checkout', day: 90 })).one).toEqual(['ab', 'c'])
    expect(joined(works({ title: 'Send a mail after the order', request: 12 }, 'Between', { title: 'Mail in German too', note: 'Follow-up to #12' }, { title: 'Look at the numbers', note: 'as in #12' })).one).toEqual(['ac', 'b', 'd'])
  })

  test('messages that say nothing go to what was done next to it in the same files, before rather than after', () => {
    const list = works({ title: 'Basket with a sum', files: ['src/basket/sum.ts'] }, { title: 'fix', files: ['src/basket/sum.ts'] }, { title: 'wip', files: ['src/search/a.ts'] }, { title: 'Search by colour', files: ['src/search/b.ts'] }, { title: 'asdf', files: ['docs/x.md'] })
    const { one, main, out } = joined(list)
    expect(one).toEqual(['ab', 'cd'])
    expect(main).toEqual(['a', 'd'])
    expect(out).toEqual({ e: 'says_nothing' })
  })

  test('one that says nothing but names a ticket stays with what is known of the ticket', () => {
    const list = works({ title: 'Keep the basket on the server', tickets: ['SHP-3'], repository: null, sha: null }, { title: 'SHP-3 wip', tickets: ['SHP-3'], files: ['basket/a.ts'] }, { title: 'SHP-4 wip', tickets: ['SHP-4'], files: ['x.ts'] })
    const { one, main, out } = joined(list)
    expect(one).toEqual(['ab'])
    expect(main).toEqual(['a'])
    expect(out).toEqual({ c: 'says_nothing' })
  })

  test('a whole history that says nothing tells nothing', () => {
    expect(joined(works('fix', 'wip', '.', 'updates', 'asdf')).out).toEqual({ a: 'says_nothing', b: 'says_nothing', c: 'says_nothing', d: 'says_nothing', e: 'says_nothing' })
  })

  test('no chain of small reasons makes one piece of work of a year', () => {
    const list = Array.from({ length: 200 }, (_, i): JoinableWork => ({ ...works({ title: 'Prices again', files: ['p.ts'] })[0]!, id: `w${i}`, sha: null, at: START + i * DAY, place: i }))
    for (const bundle of joinWork(list).bundles) expect(bundle.length).toBeLessThanOrEqual(JOIN_LIMITS.bundle)
  })
})

describe('what was taken back', () => {
  const sha = (n: number) => String(n).padStart(40, '0')

  test('by its commit, its pull request or its title: neither of the two is told', () => {
    expect(joined(works('Vouchers', { title: 'Revert "Vouchers"', note: `This reverts commit ${sha(0)}.` }, 'Search')).out).toEqual({ a: 'taken_back', b: 'taken_back' })
    expect(joined(works({ title: 'Vouchers', request: 7 }, { title: 'Take the vouchers out', note: 'Reverts acme/shop#7' })).out).toEqual({ a: 'taken_back', b: 'taken_back' })
    expect(joined(works('feat: Vouchers', 'Search', 'Revert "feat: Vouchers"')).out).toEqual({ a: 'taken_back', c: 'taken_back' })
    expect(joined(works('Vouchers', { title: 'Out again', note: `This reverts commit ${sha(0).slice(0, 12)}` })).out).toEqual({ a: 'taken_back', b: 'taken_back' })
  })

  test('made, taken back and made again: one piece of work, however it was made again', () => {
    expect(joined(works('Vouchers', 'Revert "Vouchers"', 'Reapply "Vouchers"')).one).toEqual(['abc'])
    expect(joined(works('Vouchers', 'Revert "Vouchers"', 'Revert "Revert "Vouchers""')).one).toEqual(['abc'])
    expect(joined(works('Vouchers', 'Revert "Vouchers"', 'Search', 'Vouchers')).one).toEqual(['abd', 'c'])
    expect(joined(works({ title: 'Vouchers', tickets: ['SHOP-9'] }, 'Revert "Vouchers"', { title: 'Vouchers, now with a limit', tickets: ['SHOP-9'] })).one).toEqual(['abc'])
  })

  test('made again and taken back again', () => {
    expect(joined(works('Vouchers', 'Revert "Vouchers"', 'Reapply "Vouchers"', { title: 'Out for good', note: `This reverts commit ${sha(2)}.` })).out).toEqual({ a: 'taken_back', b: 'taken_back', c: 'taken_back', d: 'taken_back' })
  })

  test('what was taken back does not come in again through its ticket, and the ticket goes with it', () => {
    const list = works({ title: 'Vouchers', tickets: ['SHOP-9'] }, 'Revert "Vouchers"', { title: 'Mail after the order', tickets: ['SHOP-3'] })
    const ticket: JoinableWork = { ...list[0]!, id: 't', repository: null, sha: null, title: 'Vouchers for customers', files: [] }
    expect(joined([...list, ticket])).toMatchObject({ one: ['c'], out: { a: 'taken_back', b: 'taken_back', t: 'taken_back' } })
  })

  test('a revert of something that nobody knows is a piece of work of its own', () => {
    expect(joined(works('Revert "What was there before the history begins"', 'Search')).one).toEqual(['a', 'b'])
  })

  test('a version that went up and down again stays a change of versions', () => {
    const list = works({ title: 'Bump react from 18 to 19', leftOut: 'versions' }, 'Revert "Bump react from 18 to 19"', { title: 'Bump react from 18 to 19', leftOut: 'versions' })
    expect(joined(list).out).toEqual({ a: 'versions', b: 'versions', c: 'versions' })
  })
})

test('20,000 pieces of work are joined in a moment', () => {
  const list = Array.from({ length: 20_000 }, (_, i): JoinableWork => ({
    id: `w${i}`, repository: `r${i % 3}`, sha: null, at: START + (i * DAY) / 20, place: i, title: i % 9 === 0 ? 'fix' : i % 50 === 0 ? `Revert "Thing ${i - 3} for shoppers"` : `Thing ${i} for shoppers`, note: 'A few more words', request: i, tickets: [`SHOP-${i % 8_000}`], files: [`src/${i % 40}/f${i % 700}.ts`], leftOut: null,
  }))
  const began = performance.now()
  const { bundles, leftOut } = joinWork(list)
  expect(bundles.flat().length + leftOut.size).toBe(20_000)
  expect(performance.now() - began).toBeLessThan(4_000)
})
