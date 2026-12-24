/**
 * IMP-10: when two reports are one security finding (`finding-match.ts`).
 */
import { describe, expect, test } from 'bun:test'
import type { SecurityFindingEvidence } from '@nexgile/platform-client'
import { mergedEvidence, normalPath, sameFinding, samePlace, type FindingReport } from '../finding-match.ts'

const at = (over: Partial<SecurityFindingEvidence> = {}): SecurityFindingEvidence => ({ repository: 'acme/shop', path: 'src/orders.ts', startLine: null, endLine: null, place: null, ...over })
const report = (over: Partial<FindingReport> = {}): FindingReport => ({ title: 'Anyone can change a price', kind: 'access_check', evidence: [at({ startLine: 40, endLine: 52, place: 'updatePrice' })], ...over })

describe('sameFinding', () => {
  test('the same place told in other words is one finding', () => {
    expect(sameFinding(report(), report({ title: 'PUT /prices has no role check' }))).toBe(true)
    // the same lines, the place named by its route
    expect(sameFinding(report(), report({ title: 'Price route is open', evidence: [at({ startLine: 41, endLine: 42, place: 'PUT /prices/:id' })] }))).toBe(true)
    // lines moved a little between the runs
    expect(sameFinding(report(), report({ title: 'Price route is open', evidence: [at({ startLine: 60, endLine: 61 })] }))).toBe(true)
    // the same function, no lines given, its class and call brackets written or not
    expect(sameFinding(report(), report({ title: 'Prices', evidence: [at({ place: 'Orders.updatePrice()' })] }))).toBe(true)
    // the two kinds a missing check goes by
    expect(sameFinding(report(), report({ kind: 'authentication' }))).toBe(true)
    // the repository left out, and a path written another way
    expect(sameFinding(report(), report({ title: 'Prices', evidence: [at({ repository: null, path: './src/orders.ts', startLine: 45 })] }))).toBe(true)
    // one of several places is enough
    expect(sameFinding(report(), report({ title: 'Prices', evidence: [at({ path: 'src/other.ts', startLine: 1 }), at({ startLine: 41 })] }))).toBe(true)
  })

  test('another place, another file, another kind or another repository is another finding', () => {
    const other = (over: Partial<FindingReport>) => sameFinding(report(), report({ title: 'Something else', ...over }))
    expect(other({ evidence: [at({ startLine: 90, place: 'deleteOrder' })] })).toBe(false)
    expect(other({ evidence: [at({ place: 'deleteOrder' })] })).toBe(false)
    // the next route of the file misses its own check
    expect(other({ evidence: [at({ startLine: 54, endLine: 60, place: 'deletePrice' })] })).toBe(false)
    expect(other({ evidence: [at({ path: 'src/prices.ts', startLine: 40, place: 'updatePrice' })] })).toBe(false)
    expect(other({ evidence: [at({ repository: 'acme/admin', startLine: 40, place: 'updatePrice' })] })).toBe(false)
    expect(other({ kind: 'injection' })).toBe(false)
    // what a function gives away, and nobody being asked who they are there, are two
    expect(other({ kind: 'data_exposure' })).toBe(false)
  })

  test('a report that names no more than the file is the same one only with the same title', () => {
    const file = [at()]
    expect(sameFinding(report(), report({ evidence: file, title: 'Another weakness here' }))).toBe(false)
    expect(sameFinding(report(), report({ evidence: file, title: 'anyone can CHANGE a price.' }))).toBe(true)
    // whatever the kind: the words and the file are the same
    expect(sameFinding(report(), report({ evidence: file, kind: 'other' }))).toBe(true)
    // the same words about another file
    expect(sameFinding(report(), report({ evidence: [at({ path: 'src/refunds.ts' })] }))).toBe(false)
    // a title without letters or digits says nothing
    expect(sameFinding(report({ title: '???', evidence: file }), report({ title: '!!!', evidence: file }))).toBe(false)
  })

  test('titles in other scripts are compared by their letters', () => {
    const file = [at()]
    expect(sameFinding(report({ title: 'Цена без проверки', evidence: file }), report({ title: 'цена, без проверки!', evidence: file }))).toBe(true)
    expect(sameFinding(report({ title: '価格を誰でも変更できる', evidence: file }), report({ title: '注文を誰でも削除できる', evidence: file }))).toBe(false)
  })
})

describe('places', () => {
  test('ranges at most ten lines apart are one place', () => {
    expect(samePlace(at({ startLine: 10, endLine: 20 }), at({ startLine: 30, endLine: 35 }))).toBe(true)
    expect(samePlace(at({ startLine: 10, endLine: 20 }), at({ startLine: 31, endLine: 35 }))).toBe(false)
    expect(samePlace(at({ startLine: 31, endLine: 35 }), at({ startLine: 10, endLine: 20 }))).toBe(false)
    // an end before its start counts as one line
    expect(samePlace(at({ startLine: 50, endLine: 1 }), at({ startLine: 55 }))).toBe(true)
  })

  test('paths are compared as one spelling, with their case', () => {
    expect(normalPath('./src//a.ts')).toBe('src/a.ts')
    expect(normalPath('/src/a.ts')).toBe('src/a.ts')
    expect(normalPath('src\\a.ts')).toBe('src/a.ts')
    expect(normalPath('.github/a.yml')).toBe('.github/a.yml')
    expect(samePlace(at({ path: 'src/A.ts', startLine: 1 }), at({ path: 'src/a.ts', startLine: 1 }))).toBe(false)
  })

  test('a second report adds its new places, up to the limit', () => {
    const first = [at({ startLine: 1, place: 'a' })]
    const more = [at({ startLine: 5 }), at({ path: 'src/b.ts', startLine: 9 }), at({ path: 'src/b.ts' }), at({ path: 'src/c.ts' })]
    expect(mergedEvidence(first, more, 20)).toEqual([first[0]!, more[1]!, more[3]!])
    expect(mergedEvidence(first, more, 2)).toHaveLength(2)
  })
})
