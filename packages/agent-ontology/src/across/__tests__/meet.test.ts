import { describe, expect, test } from 'bun:test'
import type { NoAnswer } from '../../checks/rows.ts'
import { SqlFailed } from '../../from-sql/connection.ts'
import { ConnectionLost } from '../../from-sql/describe.ts'
import type { KeyEnds, KeyPlace } from '../keys.ts'
import { findKeyRule, findKeyRules, type KeyEnd } from '../meet.ts'
import { sayMeeting, sayRule } from '../say.ts'
import { endsFor, waysOf } from '../slice.ts'
import type { RawKey } from '../tried.ts'

const numbers = (from: number, to: number, write: (number: number) => string): RawKey[] => Array.from({ length: to - from }, (_, at) => [write(from + at)])
const padded = (length: number) => (number: number) => String(number).padStart(length, '0')
const isFilled = (key: RawKey) => key.every((text) => text !== null && text.trim() !== '')

/** A source that holds its keys in memory. Its keys have gaps, as those of a real one have. */
function end(source: string, keys: readonly RawKey[], more: { isKey?: boolean; days?: readonly string[]; fails?: NoAnswer | Error; stops?: Error; believed?: number } = {}): KeyEnd {
  const filled = keys.map((key, at) => ({ key, rows: 1, day: more.days?.[at] ?? null })).filter(({ key }) => isFilled(key))
  const answer = async <T>(value: T, isLater = true) => { if (more.fails instanceof Error) throw more.fails; if (isLater && more.stops) throw more.stops; return (more.fails ? { ok: false as const, why: more.fails } : { ok: true as const, value }) }
  return {
    source, table: { name: source, rows: { count: more.believed ?? keys.length, how: 'statistics' } }, columns: keys[0]!.map((_, at) => `col${at}`), ...(more.days ? { day: 'since' } : {}),
    ask: {
      count: () => answer({ rows: keys.length, empty: keys.length - filled.length, long: 0, keys: filled.length, isKey: more.isKey ?? true }, false),
      look: (_: KeyPlace, most: number) => answer(filled.slice(0, most).map(({ key }) => key)),
      keys: (_: KeyPlace, most: number, ends?: KeyEnds) => { const found = ends ? filled.filter(({ key }) => ends.in.some((one) => key[ends.column]!.toUpperCase().endsWith(one))) : filled; return answer({ all: !ends && found.length <= most, keys: found.slice(0, most) }) },
    },
  } as unknown as KeyEnd
}
const withGaps = (keys: readonly RawKey[], gap: number) => keys.filter((_, at) => (at * 7 + 3) % gap !== 0)

const CRM = withGaps(numbers(1000, 2900, (number) => `C-${padded(6)(number)}`), 5)
const ERP = withGaps(numbers(1100, 3100, padded(10)), 7)
const names = { lead: 'CRM', other: 'ERP' }

describe('two sources', () => {
  test('the rule, what was counted, and one sentence for each side', async () => {
    const met = await findKeyRule(end('CRM', CRM), end('ERP', ERP))
    if (!met.ok) throw new Error(met.why)
    expect([sayRule(met.lead), sayRule(met.other)]).toEqual(['take "C-" off, no zeros in front', 'no zeros in front'])
    const { lead, other, all } = met.proof
    expect(all).toBe(true)
    expect([lead.one + lead.none, lead.looked, lead.same, lead.several]).toEqual([CRM.length, CRM.length, 0, 0])
    expect(other.one).toBe(lead.one)
    expect(sayMeeting(met, names)[0]).toMatch(/^1,\d{3} of 1,520 keys of CRM \(\d\d%\) find a partner in ERP, \d+ find none\.$/)
  })

  test('no sentence, no example and no finding has a key of a source in it', async () => {
    const met = [await findKeyRule(end('CRM', CRM), end('ERP', ERP)), await findKeyRule(end('CRM', CRM), end('TICKETS', numbers(1, 900, (number) => `zz${number}x${number * 31}`))), await findKeyRule(end('CRM', CRM, { fails: 'no_right' }), end('ERP', ERP))]
    const said = JSON.stringify(met) + met.flatMap((one) => sayMeeting(one, names)).join(' ')
    for (const [key] of [...CRM, ...ERP]) expect(said).not.toContain(key!)
  })

  test('a made-up example for each side, which the rules make the same', async () => {
    const met = await findKeyRule(end('CRM', CRM), end('ERP', ERP))
    if (!met.ok) throw new Error(met.why)
    expect(met.examples).toHaveLength(3)
    for (const { lead, other, common } of met.examples) {
      expect(lead[0]).toBe(`C-00${common}`)
      expect(other[0]).toBe(`000000${common}`)
    }
  })

  test('days stay days and hexadecimal keys stay hexadecimal in the examples', async () => {
    const days = Array.from({ length: 400 }, (_, at) => new Date(Date.UTC(2024, 0, 1 + at * 2)).toISOString().slice(0, 10))
    const met = await findKeyRule(end('CRM', days.map((day) => [day])), end('ERP', days.slice(30).map((day) => [day.replaceAll('-', '')])))
    if (!met.ok) throw new Error(met.why)
    for (const { lead } of met.examples) expect(Number.isNaN(Date.parse(lead[0]!))).toBe(false)
    const hex = Array.from({ length: 400 }, (_, at) => Bun.hash(String(at)).toString(16).padStart(16, '0'))
    const other = await findKeyRule(end('CRM', hex.map((key) => [key.toUpperCase()])), end('ERP', hex.slice(30).map((key) => [key])))
    if (!other.ok) throw new Error(other.why)
    expect(other.examples.length).toBeGreaterThan(0)
    for (const { lead } of other.examples) expect(lead[0]).toMatch(/^[0-9A-F]{16}$/)
  })

  test('rows without a key are counted and said, and are no reason to refuse', async () => {
    const met = await findKeyRule(end('CRM', [...CRM, ...Array.from({ length: 80 }, () => [' '])]), end('ERP', ERP))
    expect(sayMeeting(met, names)).toContain('CRM: 80 rows of 1,600 have no key.')
  })

  test('numbers without a gap on both sides meet, and the sentence says that this means little', async () => {
    const met = await findKeyRule(end('CRM', numbers(1, 1000, String)), end('ERP', numbers(1, 1000, String)))
    expect(met.ok).toBe(true)
    expect(sayMeeting(met, names).at(-1)).toStartWith('The numbers of both sides follow one another without gaps')
  })
})

describe('several sources', () => {
  test('one that is away says so in one sentence, and the others go on', async () => {
    const away: [NoAnswer, string][] = [['no_right', 'TICKETS could not be looked at. The account may not read it.'], ['too_slow', 'TICKETS could not be looked at. The database did not answer in time.']]
    for (const [fails, sentence] of away) {
      const [erp, tickets] = await findKeyRules(end('CRM', CRM), [end('ERP', ERP), end('TICKETS', ERP, { fails })])
      expect(erp!.ok).toBe(true)
      expect(sayMeeting(tickets!, { lead: 'CRM', other: 'TICKETS' })).toEqual([sentence])
    }
  })

  test('one that stops in the middle, or lets its account in no more, disturbs no other one', async () => {
    const ways: [{ fails?: Error; stops?: Error }, string][] = [
      [{ fails: new ConnectionLost('gone') }, 'TICKETS could not be looked at. The database does not answer any more.'],
      [{ stops: new ConnectionLost('gone') }, 'TICKETS could not be looked at. The database does not answer any more.'],
      [{ stops: new SqlFailed('28P01', 'password of kim') }, 'TICKETS could not be looked at. The database does not let its account in any more, so somebody has to enter the password anew.'],
    ]
    for (const [more, sentence] of ways) {
      const met = await findKeyRules(end('CRM', CRM), [end('TICKETS', ERP, more), end('ERP', ERP)])
      expect(met.map(({ ok }) => ok)).toEqual([false, true])
      expect(sayMeeting(met[0]!, { lead: 'CRM', other: 'TICKETS' })).toEqual([sentence])
      // is it the leading one, no rule can be found for anybody
      const without = await findKeyRules(end('CRM', CRM, more), [end('ERP', ERP), end('TICKETS', ERP)])
      expect(without.map((one) => (one.ok ? '' : one.why))).toEqual(['not_asked', 'not_asked'])
    }
  })

  test('a mistake in a question of ours is no answer, but an error', async () => {
    await expect(findKeyRules(end('CRM', CRM), [end('ERP', ERP, { fails: new SqlFailed('42601', 'syntax error') })])).rejects.toThrow('syntax error')
  })

  test('an empty source has no key', async () => {
    const [met] = await findKeyRules(end('CRM', CRM), [end('ERP', [[null], ['']])])
    expect(met).toEqual({ ok: false, why: 'no_keys', source: 'ERP' })
  })

  test('the leading source has the same rule for all of them', async () => {
    const met = await findKeyRules(end('CRM', CRM), [end('ERP', ERP), end('TICKETS', withGaps(numbers(1000, 2600, (number) => `c${number}`), 6))])
    const rules = met.map((one) => (one.ok ? sayRule(one.lead) : one.why))
    expect(new Set(rules).size).toBe(1)
  })
})

describe('a source with very many rows', () => {
  const orders = Array.from({ length: 3_000 }, (_, at): RawKey => [padded(10)(1000 + (at % 1_500))])
  const huge = (source: string, keys: readonly RawKey[]) => end(source, keys, { believed: 200_000_000, isKey: false })

  test('a part of it is asked, and nobody says that the others have no partner', async () => {
    const met = await findKeyRule(end('CRM', CRM), huge('ORDERS', orders))
    if (!met.ok) throw new Error(met.why)
    expect(met.proof).toMatchObject({ all: false, other: { partOf: 200_000_000 } })
    const said = sayMeeting(met, { lead: 'CRM', other: 'ORDERS' })
    expect(said[0]).toContain('keys of ORDERS')
    expect(said[1]).toBe('ORDERS is very large: 3,000 of about 200,000,000 rows were looked at.')
    expect(said.join(' ')).not.toMatch(/keys of CRM \(/)
  })

  test('are all of them so large, the smallest one is asked as a whole', async () => {
    const met = await findKeyRule(end('CRM', CRM, { believed: 100_000_000 }), huge('ORDERS', orders))
    expect(met.proof?.lead.partOf).toBeUndefined()
    expect(met.proof?.other.partOf).toBe(200_000_000)
  })
})

describe('a shape for each time', () => {
  const before = withGaps(numbers(1000, 1900, (number) => `C-${padded(6)(number)}`), 5)
  const since = withGaps(numbers(1900, 2600, (number) => `K${number}/24`), 5)
  const days = [...before.map((_, at) => `2022-0${1 + (at % 9)}-11`), ...since.map((_, at) => `2024-0${1 + (at % 9)}-11`)]
  const erp = withGaps(numbers(1000, 2600, padded(10)), 7)

  test('two rules are named, with the day on which the second one begins', async () => {
    const met = await findKeyRule(end('CRM', [...before, ...since], { days }), end('ERP', erp))
    expect(met.split).toMatchObject({ side: 'lead', parts: [{ keys: before.length }, { keys: since.length, since: '2024-01-11' }] })
    const said = sayMeeting(met, names).find((text) => text.includes('2 ways'))!
    expect(said).toContain('CRM writes its keys in 2 ways, and each needs a rule of its own: take "C-" off, no zeros in front (as "C-')
    expect(said).toContain('since 2024-01-11')
  })

  test('without days the two rules are named alone', async () => {
    const met = await findKeyRule(end('CRM', [...before, ...since]), end('ERP', erp))
    expect(met.split?.parts.every((part) => part.since === undefined)).toBe(true)
  })

  test('one shape has no second rule', async () => {
    expect((await findKeyRule(end('CRM', CRM), end('ERP', ERP))).split).toBeUndefined()
  })
})

describe('the same part of two large tables', () => {
  test('it finds the rule of 90,000 keys out of 4,000, and says that it was a part', async () => {
    const [lead, other] = [withGaps(numbers(10_000, 100_000, (number) => `C-${padded(6)(number)}`), 9), withGaps(numbers(20_000, 110_000, padded(10)), 11)]
    const met = await findKeyRule(end('CRM', lead), end('ERP', other), { most: 4_000 })
    if (!met.ok) throw new Error(met.why)
    expect(met.proof.all).toBe(false)
    expect(met.proof.lead.looked).toBeLessThanOrEqual(4_000)
    expect(met.proof.lead.looked).toBeGreaterThan(1_000)
    expect(met.proof.lead.one / met.proof.lead.looked).toBeGreaterThan(0.75)
    expect(sayMeeting(met, names)).toContainEqual(expect.stringMatching(/^Not every key was compared, but the same part on both sides: \d,\d{3} of 80,000 keys of CRM and \d,\d{3} of 81,\d{3} keys of ERP\.$/))
  })

  test('the ends of a number are not taken from what stands behind it', () => {
    const keys = Array.from({ length: 300 }, (_, at) => `${padded(6)(4000 + at * 7)}-01`)
    expect(waysOf(keys)).toContainEqual({ from: '-' })
    expect(waysOf(keys)).not.toContainEqual(null)
  })

  test('no end begins with a zero, and texts that all end alike give none', () => {
    const keys = Array.from({ length: 300 }, (_, at) => padded(6)(4000 + at * 7))
    const ends = endsFor(keys, null, 1_000_000, 10_000)!
    expect(ends.length).toBeGreaterThanOrEqual(50)
    expect(ends.every((text) => !text.startsWith('0'))).toBe(true)
    expect(endsFor(Array.from({ length: 300 }, () => 'X'), null, 1_000_000, 10_000)).toBeNull()
  })
})
