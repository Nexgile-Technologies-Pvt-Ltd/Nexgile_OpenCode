/** MAP-5: what is said of a "do not touch", on the map and in the block beside a design. */
import { beforeAll, describe, expect, test } from 'bun:test'
import i18n, { type TFunction } from 'i18next'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider, initReactI18next } from 'react-i18next'
import type { ReactNode } from 'react'
import en from '../../../../../../packages/shared/src/i18n/locales/en.json'
import { MarksBlock } from '../MarksBlock'
import { foundWords, inTurn, standingWords, type Mark } from '../mark-words'

const instance = i18n.createInstance()
let t: TFunction
beforeAll(async () => {
  t = await instance.use(initReactI18next).init({ lng: 'en', keySeparator: false, nsSeparator: false, interpolation: { escapeValue: false }, resources: { en: { translation: en } } })
})
const mark = (more: Partial<Mark> = {}): Mark => ({ pointId: `p${more.number ?? 1}`, number: 1, title: 'Clearing job runs at 03:10, not at midnight', why: 'At midnight the old price list is still loaded.', verdict: 'keep', by: 'Adam', at: '2026-11-14T10:00:00.000Z', until: null, question: null, difference: null, ...more })
const AT = { orgSlug: 'acme-dev', projectKey: 'SHOP' }
const draw = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={instance}>{node}</I18nextProvider>)
const text = (html: string) => html.replace(/<svg.*?<\/svg>/g, '').replace(/<[^>]+>/g, '|').replace(/\|+/g, '|').replaceAll('&#x27;', "'")
const NOW = Date.parse('2026-12-28T12:00:00Z')

describe('the words of one', () => {
  test('who found it and when, with the year when it is another', () => {
    expect(foundWords(t, mark(), NOW)).toBe('Found by Adam, November 14.')
    expect(foundWords(t, mark({ by: null }), NOW)).toBe('Found on November 14.')
    expect(foundWords(t, mark(), NOW + 30 * 86_400_000)).toBe('Found by Adam, November 14, 2026.')
  })
  test('where it stands: nothing for one that stays, else what is open', () => {
    expect(standingWords(t, mark())).toEqual([])
    expect(standingWords(t, mark({ verdict: null }))).toEqual(['Leave it as it is until somebody decides whether it stays.'])
    expect(standingWords(t, mark({ until: '2027-03-01' }))).toEqual(['It stays until Mar 1, 2027.'])
    expect(standingWords(t, mark({ until: '2026-12-01', question: 'date_over' }))).toEqual(['It was to stay until Dec 1, 2026. Open the entry again to decide what happens now.'])
    expect(standingWords(t, mark({ until: '2027-03-01', question: 'code_gone' }))).toEqual(['It stays until Mar 1, 2027.', 'Its code is not there any more: look whether this still holds.'])
  })
  test('those that wait for a word come first, the others as they were', () => {
    const all = [mark({ number: 1 }), mark({ number: 2, question: 'date_over' }), mark({ number: 3 }), mark({ number: 4, difference: 9 }), mark({ number: 5, question: 'code_gone' })]
    expect(inTurn(all).map((m) => m.number)).toEqual([4, 2, 5, 1, 3])
  })
})

describe('the block beside a design', () => {
  const place = { repository: 'acme/shop', path: 'services/checkout/src/clearing.ts', lineFrom: 2, lineTo: 4, isGone: false }
  test('is not there when nothing is marked', () => {
    expect(draw(<MarksBlock at={AT} marks={[]} mayDecide />)).toBe('')
  })
  test('says what, why and who, and leads to its page', () => {
    const html = draw(<MarksBlock at={AT} marks={[mark()]} mayDecide />)
    expect(text(html)).toMatch(/\|Clearing job runs at 03:10, not at midnight\|At midnight the old price list is still loaded\.\|Found by Adam, .*\.\|Read why\|$/)
    expect(html).toContain('href="/o/acme-dev/specs/SHOP/open-points/OP-1"')
    expect(html).not.toContain('data-mark-difference')
  })
  test('has the way to the difference: to decide it, or only to read it', () => {
    const marks = [mark({ difference: 7 })]
    const html = draw(<MarksBlock at={AT} marks={marks} mayDecide />)
    expect(html).toContain('href="/o/acme-dev/specs/SHOP/differences/7"')
    expect(text(html)).toContain('|Decide the difference|')
    expect(text(draw(<MarksBlock at={AT} marks={marks} mayDecide={false} />))).toContain('|Read the difference|')
  })
  test('what somebody wrote is text', () => {
    const html = draw(<MarksBlock at={AT} marks={[mark({ title: '<img src=x>', why: '<b>no</b>', by: '<i>' })]} mayDecide />)
    expect(html).not.toMatch(/<img|<b>|<i>/)
    expect(html).toContain('&lt;img src=x&gt;')
  })
  test('names its places, and says of one that it is gone', () => {
    const html = text(draw(<MarksBlock at={AT} marks={[{ ...mark(), places: [place, { ...place, path: 'a.ts', lineFrom: null, lineTo: null, isGone: true }], hasHiddenPlaces: false }]} mayDecide />))
    expect(html).toContain('|services/checkout/src/clearing.ts, lines 2 to 4|')
    expect(html).toContain('|a.ts| (not there any more)|')
    expect(html).not.toContain('cannot open')
  })
  test('says that there is code which the reader cannot open, and names none of it', () => {
    expect(text(draw(<MarksBlock at={AT} marks={[{ ...mark(), places: [], hasHiddenPlaces: true }]} mayDecide />))).toContain('|It is in code that you cannot open.|')
    expect(text(draw(<MarksBlock at={AT} marks={[{ ...mark(), places: [place], hasHiddenPlaces: true }]} mayDecide />))).toContain('|It is also in code that you cannot open.|')
    // the map does not know the places: it says nothing about them
    expect(text(draw(<MarksBlock at={AT} marks={[mark()]} mayDecide />))).not.toContain('code')
  })
})
