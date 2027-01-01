/** CMP-3: whether two connections lead to the same database, by digests that say nothing by themselves. */
import { describe, expect, test } from 'bun:test'
import { isOnlyHere, marksOf, type SameSource, sameSource, SqlSettingsSchema } from '../alone/index.ts'
import { DIFFERENT_PAIRS, type MarkedPair, SAME_PAIRS } from './marks-pairs.ts'

const SECRET = new Uint8Array(32).fill(7)
const marked = ({ hosts, ...settings }: MarkedPair[0], secret = SECRET) => {
  const read = SqlSettingsSchema.parse(settings)
  const named = hosts ?? ('host' in read && read.host ? [read.host] : [])
  return { ...marksOf(read, secret, named), isOnlyHere: isOnlyHere(named) }
}
const verdict = ([one, other]: MarkedPair): SameSource | null => {
  const [here, there] = [sameSource(marked(one), marked(other)), sameSource(marked(other), marked(one))]
  expect(here).toBe(there)
  return here
}

describe('whether two connections lead to the same database', () => {
  for (const [what, pair, expected] of SAME_PAIRS) test(`the same: ${what}`, () => expect(verdict(pair)).toBe(expected))
  for (const [what, pair] of DIFFERENT_PAIRS) test(`two of them: ${what}`, () => expect(verdict(pair)).toBeNull())

  test('a digest says no address, and another organisation has another one', () => {
    const [[, [one]]] = SAME_PAIRS as unknown as [[string, MarkedPair]]
    const [mine, theirs] = [marked(one), marked(one, new Uint8Array(32).fill(8))]
    expect(mine.exact).toEqual([expect.stringMatching(/^[\w-]{43}$/)])
    expect(mine.exact).not.toEqual(theirs.exact)
    expect(sameSource(mine, theirs)).toBeNull()
    expect(JSON.stringify(mine)).not.toMatch(/erp|sales|1433|example/i)
  })

  test('an account, a password, a way to sign in and a limit have no part in it', () => {
    const base = { system: 'sqlserver', host: 'erp.example.com', database: 'ERP', user: 'one' }
    expect(verdict([base, { ...base, user: 'another', tls: 'verify', at_once: 3, most_rows: 100, time_zone: 'Europe/Berlin' }])).toBe('sure')
  })
})
