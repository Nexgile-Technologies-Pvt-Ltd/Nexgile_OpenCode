/** SOU-2: which flags of two answers about one page are the same difference (add.ts). */
import { describe, expect, test } from 'bun:test'
import { sameFlag } from '../add.ts'
import type { ProposalFlag } from '../stored.ts'

const FEE = { type: 'file' as const, fileId: '01a2c92c-1ed8-7646-aa8d-c0319d940bc4', quote: 'Free delivery | from 40 euros of goods | 7' }
const flag = (over: Partial<ProposalFlag> = {}): ProposalFlag => ({
  kind: 'contradicts', anchor: 'AC-WDC-001.1', anchorText: 'WHEN the goods are 50 euros or more THEN THE delivery SHALL be free', quote: null, says: 'Page 2 says 40 euros.', wrote: '50 euros.',
  question: 'Is the delivery free from 50 euros or from 40 euros?', answers: [], recommended: null, other: FEE, ...over,
})

describe('two flags are one', () => {
  test('at one line with the same words of the same place, however each of them asks', () => {
    expect(sameFlag(flag(), flag({ question: 'What costs the parcel?' }))).toBe(true)
    expect(sameFlag(flag({ other: null }), flag({ other: null }))).toBe(true)
    expect(sameFlag(flag({ other: null }), flag({ other: null, question: 'Who pays for a truck?' }))).toBe(false)
  })
  test('when one of them stands at a heading, or nowhere, with the words that the other one has at its criterion', () => {
    const loose = { quote: '50', question: 'From how much of goods is the delivery free: 40 euros or 50 euros?' }
    for (const anchor of ['#requirements', '']) expect([sameFlag(flag(), flag({ ...loose, anchor })), sameFlag(flag({ ...loose, anchor }), flag())]).toEqual([true, true])
    // other words of the file, or none at all, are another difference
    expect(sameFlag(flag(), flag({ ...loose, anchor: '#requirements', other: { ...FEE, quote: 'A truck costs 19 euros' } }))).toBe(false)
    expect(sameFlag(flag({ other: null }), flag({ anchor: '#requirements', other: null }))).toBe(false)
  })
  test('at two criteria the same words of a place are two', () => {
    expect(sameFlag(flag(), flag({ anchor: 'AC-WDC-002.1' }))).toBe(false)
  })
  test('#2420: of two runs only the same words of the same place are one: the same question about a text of today is asked once more', () => {
    const [first, later] = ['01a2ccea-4c9e-71da-8923-01b370fb9e5d', '01a2ccea-4c9e-71da-8923-01b370fb9e5e']
    const today = { ...FEE, quote: 'Free delivery | from 60 euros of goods | 7' }
    expect(sameFlag(flag({ run: first }), flag({ run: later }))).toBe(true)
    expect([sameFlag(flag({ run: first }), flag({ run: later, other: today })), sameFlag(flag(), flag({ run: later, other: today })), sameFlag(flag({ run: later }), flag({ run: later, other: today }))]).toEqual([false, false, true])
  })
})
