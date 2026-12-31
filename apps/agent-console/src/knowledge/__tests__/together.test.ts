/** Several knowledge bases that are searched as one (KNW-8): how a group is named and found in an address, and what the page says of each base. */
import { describe, expect, test } from 'bun:test'
import { LANGUAGES, textsOf } from '../../i18n/all.ts'
import { type AsOne, asOneIn, asOneMeasurementPath, asOnePath } from '../address.ts'
import { searchOfRunPath } from '../of-run.ts'
import { askedText, type BaseAsked, groupFrom, groupName, groupOf, isOnlyAsOne, saidOf, toneOf, whyThese, wordOf } from '../together.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
const GROUPS: AsOne[] = [{ label: 'service' }, { bases: ['shops', 'refund-rules'] }]
const queryOf = (path: string) => new URL(path, 'https://agents.acme.test/').searchParams
const base = (more: Partial<BaseAsked> = {}): BaseAsked => ({ id: 'shops', title: 'Shops', version: 3, was: 'asked', score: null, found: 2, more: false, by: 'both', withoutMeaning: null, trouble: null, isHeld: false, said: [], notAsked: [], ms: 12, ...more })

describe('a group', () => {
  test('is in the address, comes out of it as it was, and has one word', () => {
    for (const group of GROUPS) expect(asOneIn(queryOf(asOnePath('finance', group)))).toEqual(group)
    expect(asOnePath('finance', GROUPS[0]!)).toBe('areas/finance/knowledge-bases/_test?label=service')
    expect(asOneIn(queryOf(asOneMeasurementPath('finance', GROUPS[0]!, 'm-1', { only: 'missed' })))).toEqual(GROUPS[0]!)
    for (const nothing of ['', 'label=', 'bases=', 'bases=,,']) expect(asOneIn(new URLSearchParams(nothing))).toBeNull()
    expect(GROUPS.map(wordOf)).toEqual(['#service', '+refund-rules+shops'])
    expect(GROUPS.map((group) => wordOf(groupFrom(wordOf(group))!))).toEqual(GROUPS.map(wordOf))
    expect([groupFrom('shops'), groupOf({ label: null, bases: ['a'] }), groupOf({ label: 'x', bases: ['a'] })]).toEqual([null, { bases: ['a'] }, { label: 'x' }])
  })

  test('has a name with how many it has, and of many ones the first are named', () => {
    const all = ['One', 'Two', 'Three', 'Four', 'Five'].map((title) => ({ id: title.toLowerCase(), title }))
    const named = (count: number) => groupName(en, { bases: all.slice(0, count).map(({ id }) => id) }, all, null)
    expect([named(2), named(4), named(5)]).toEqual(['One and Two', 'One, Two, Three, and Four', 'One, Two, Three, and 2 more'])
    expect([groupName(en, GROUPS[0]!, all, 5), groupName(en, GROUPS[0]!, all, 1), groupName(de, GROUPS[0]!, all, null)]).toEqual(['Label “service”: 5 knowledge bases', 'Label “service”: 1 knowledge base', 'Kennzeichen „service“'])
    // one that is not for this person has no title here
    expect(groupName(en, { bases: ['one', 'secret'] }, all, null)).toBe('One and secret')
  })

  test('of a run leads to the same page, with the run that has asked', () => {
    expect(searchOfRunPath('finance', 'shops', 'r-1', 'O-1')).toBe('areas/finance/knowledge-bases/shops/test?run=r-1&read=O-1')
    expect(searchOfRunPath('finance', '#service', 'r-1', 'O-1')).toBe('areas/finance/knowledge-bases/_test?label=service&run=r-1&read=O-1')
    expect(asOneIn(queryOf(searchOfRunPath('finance', '+a+b', 'r-1', 'O-1')))).toEqual({ bases: ['a', 'b'] })
  })
})

describe('what became of a base', () => {
  test('stands on it in a word', () => {
    expect([askedText(en, base()), askedText(en, base({ score: 0.916 })), askedText(de, base({ score: 0.916 })), askedText(en, base({ score: 0.9, trouble: 'late' })), askedText(en, base({ trouble: 'failed' }))]).toEqual(['Shops', 'Shops · 0.91', 'Shops · 0,91', 'Shops · too slow', 'Shops · no answer'])
    expect((['empty', 'closed'] as const).flatMap((was) => [askedText(en, base({ was })), askedText(de, base({ was }))])).toEqual(['Shops · empty', 'Shops · leer', 'Shops · may not be searched', 'Shops · darf nicht durchsucht werden'])
    expect([toneOf(base()), toneOf(base({ was: 'left' })), toneOf(base({ trouble: 'late' }))]).toEqual(['good', 'none', 'bad'])
  })

  test('is said in sentences, in both languages', () => {
    for (const texts of LANGUAGES.map((language) => textsOf(language))) {
      expect(saidOf(texts, base())).toEqual([])
      const said = [base({ was: 'empty' }), base({ was: 'closed' }), base({ isHeld: true }), base({ isHeld: true, version: 0 }), base({ withoutMeaning: 'away' }), base({ notAsked: ['IT Service', 'Guides'] })].map((one) => saidOf(texts, one))
      expect(said.map((one) => one.length)).toEqual([1, 1, 1, 1, 1, 1])
      expect(new Set(said.flat()).size).toBe(6)
      expect(said[5]![0]).toMatch(/IT Service (and|und) Guides/)
    }
    // a base that was not asked holds back nothing now
    expect(saidOf(en, base({ was: 'left', isHeld: true }))).toEqual([])
  })

  test('why these ones were asked: also with a word that this page does not know yet', () => {
    const why = (by: 'all' | 'meaning' | 'model', because: string | null = null) => whyThese(en, { by, why: because })
    expect(why('all')).toBe('Up to 4 knowledge bases are simply all asked.')
    expect(new Set([why('all'), why('meaning'), why('model'), why('all', 'no_model'), why('all', 'no_money'), why('all', 'kept'), why('all', 'away')]).size).toBe(7)
    expect(why('all', 'a_new_one')).toBe(why('all', 'away'))
    expect(['all', 'not_asked', 'missed', 'lost', '', null].map(isOnlyAsOne)).toEqual([true, true, true, false, false, false])
  })
})
