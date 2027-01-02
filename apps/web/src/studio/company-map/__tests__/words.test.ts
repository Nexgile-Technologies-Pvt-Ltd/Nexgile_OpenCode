/** What a project reads about the company map (CMP-5), without a browser. In the browser: apps/web/e2e/studio/from-company-map.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, STUDIO_SHARED_KINDS, type StudioMapCopy, type StudioTakeEffect } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import en from '../../../../../../packages/shared/src/i18n/locales/en.json'
import { asksNothing } from '../Newer'
import { NOTHING_SAID, saidBody } from '../use-project-map'
import { companyMapProblem, copyOfWords, inPartWords, isOld, kindsInWords, kindsOf, messageWords, newerWords, pageInMap, takeWords, testWords, totalOf, versionInText } from '../words'

setupI18n()
const t = i18n.t
const AT = '2026-12-20T08:00:00.000Z'
const MAP = { at: AT, number: 32 }, CLOSED = { at: AT, number: null }
const tests = (count: number, otherCount: number, unsureCount: number) => testWords(t, { count, otherCount, unsureCount, other: [], unsure: [] })

describe('what the line above a project says', () => {
  test('the version by its number, and by its moment for whoever is not told how many there are', () => {
    expect(newerWords(t, MAP, { number: 1 })).toBe('Version 32 is there: 1 number changed.')
    expect(newerWords(t, MAP, { object: 2, number: 1 })).toMatch(/^Version 32 is there: 2 tables and 1 number changed\.$/)
    for (const words of [newerWords(t, CLOSED, { word: 3 }), copyOfWords(t, CLOSED), takeWords(t, CLOSED)]) {
      expect(words).toContain('2026')
      expect(words).not.toMatch(/null|\{\{|studio\./)
    }
    expect([copyOfWords(t, MAP), takeWords(t, MAP)]).toEqual(['copy of version 32', 'Take version 32'])
  })
  test('each kind by its own word, one or several, and nothing of a kind that is not there', () => {
    const copies = STUDIO_SHARED_KINDS.flatMap((kind, place) => Array.from({ length: place + 1 }, () => ({ kind }) as StudioMapCopy))
    const of = kindsOf(copies)
    expect([totalOf(of), kindsInWords(t, of)]).toEqual([21, '1 table, 2 things, 3 links, 4 numbers, 5 words, and 6 matches'])
    expect([totalOf({}), kindsInWords(t, kindsOf([]))]).toEqual([0, ''])
    expect(kindsInWords(t, { number: 1_204 })).toBe('1,204 numbers')
  })
  test('what the tests of the project would say, and nothing where none of them asks', () => {
    expect(tests(0, 0, 0)).toBe('')
    expect(tests(2, 2, 0)).toBe('2 tests of the project would give another result.')
    expect(tests(3, 1, 2)).toBe('1 test of the project would give another result. 2 tests ask for a changed number, and only a run shows their results.')
    expect(tests(1, 0, 0)).toBe('The test of the project that asks for it gives the same result.')
  })
  test('the new version of the project is called after what was taken', () => {
    expect(messageWords(t, MAP, ['Turnover'], true)).toBe('Version 32 of the company map: Turnover')
    expect(messageWords(t, MAP, ['A', 'B', 'C', 'D', 'E'], false)).toBe('From the company map: A, B, C, and 2 more')
    expect(messageWords(t, CLOSED, ['Turnover'], true)).toBe('From the company map: Turnover')
  })
})

describe('when the service says no', () => {
  const error = (code: string, details: Record<string, unknown>, status = 409) => new PlatformApiError({ status, code: code as never, message: 'Not so.', details, requestId: 'r' } as never)
  test('each reason has its own sentence, and after those of old news the page looks again', () => {
    const reasons = ['newer_version', 'newer_map', 'same_place_changed', 'broken_file', 'not_given', 'too_long']
    const found = reasons.map((reason) => companyMapProblem(t, error('conflict', { reason })))
    expect(new Set(found.map(({ key }) => key)).size).toBe(reasons.length)
    for (const { key, isRefusal } of found) expect([isRefusal, key in en]).toEqual([true, true])
    expect(reasons.filter((reason) => isOld(error('conflict', { reason })))).toEqual(['newer_version', 'newer_map', 'same_place_changed', 'not_given'])
  })
  test('a limit says how many, a project that is gone says so, and everything else is as in the rest of Studio', () => {
    expect(companyMapProblem(t, error('limit_reached', { limit: 'studio_package_entries', max: 2_000 }, 422))).toEqual({ key: 'studio.companyMap.refused.packageFull', values: { max: '2,000' }, isRefusal: true })
    expect(companyMapProblem(t, error('not_found', {}, 404))).toEqual({ key: 'studio.companyMap.refused.gone', isRefusal: true })
    expect(companyMapProblem(t, error('unavailable', {}, 503)).isRefusal).toBeUndefined()
    expect(isOld(error('unavailable', {}, 503))).toBe(false)
  })
})

describe('a version and an entry of the map', () => {
  test('have words and an address of Studio, without the page of the map', () => {
    expect([versionInText(t, { at: AT, number: 32 }), versionInText(t, { at: AT, number: null }).startsWith('the version of ')]).toEqual(['version 32', true])
    expect(pageInMap('a b', { kind: 'number', id: 'turnover' })).toBe('/o/a%20b/map/entries?entry=number%2Fturnover')
  })
})

describe('what one press takes', () => {
  const entry = { kind: 'number', id: 'turnover', title: 'Turnover', becomes: 'newer', chosen: true, at: AT, changes: [], moreChanges: 0, approveAgain: false } as const
  const effect = { map: MAP, projectVersion: 3, entries: [entry], refused: [], conflicts: [], sources: [], rows: { tables: 0, roles: [], own: [] }, readers: { closed: [] }, withoutPaper: 0 } as unknown as StudioTakeEffect
  test('only what asks nobody anything', () => {
    expect(asksNothing(effect)).toBe(true)
    const others: Record<string, Partial<StudioTakeEffect>> = {
      'a place that both changed': { conflicts: [{ file: 'f', path: ['formula'], what: 'value' }] as never },
      'an entry that does not come': { refused: [{ kind: 'number', id: 'margin', title: 'Margin', why: 'full' }] as never },
      'a table whose rows nobody has given to a role': { rows: { tables: 1, roles: [], own: [] } },
      'somebody who works on the project and may not ask the source': { readers: { closed: [{ key: 'erp' }] } as never },
      'a source that the project does not connect': { sources: [{ key: 'erp', is: 'new' }] as never },
      'a document that somebody of the project may not open': { withoutPaper: 1 },
      'a thing that they see only a part of': { entries: [entry, { ...entry, kind: 'thing', id: 'customer', title: 'Customer', becomes: 'new', chosen: false, inPart: true }] as never },
      'nothing at all': { entries: [{ ...entry, becomes: 'same' }] as never },
    }
    for (const [what, more] of Object.entries(others)) expect([what, asksNothing({ ...effect, ...more })]).toEqual([what, false])
  })
  test('of a thing that they see only a part of they read so, with its name, unless nothing of it comes in', () => {
    const thing = { ...entry, kind: 'thing', id: 'customer', title: 'Customer', becomes: 'new', inPart: true } as const
    expect(inPartWords(t, [entry])).toBeNull()
    expect(inPartWords(t, [{ ...thing, becomes: 'same' }, { ...thing, becomes: 'kept' }])).toBeNull()
    expect(inPartWords(t, [entry, thing])).toStartWith('You see only a part of Customer in the company map')
    expect(inPartWords(t, ['A', 'B', 'C', 'D', 'E'].map((title) => ({ ...thing, title })))).toStartWith('You see only a part of A, B, C, and 2 more in')
  })
  test('nothing that nobody said is sent', () => {
    expect(saidBody(NOTHING_SAID)).toEqual({})
    expect(saidBody({ connections: { erp: 'sap' }, decisions: [], rowsFor: 'role:employee' })).toEqual({ connections: { erp: 'sap' }, rowsFor: 'role:employee' })
  })
})
