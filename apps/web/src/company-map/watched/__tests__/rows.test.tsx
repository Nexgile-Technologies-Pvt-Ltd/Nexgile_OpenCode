/** A watched number and its form without a browser (USE-6): what each state shows, and what can be done in it. In the browser: apps/web/e2e/company-map-watched.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { NUMBER_LOOK_STATES, NUMBER_WATCH_PAUSES, type NumberWatch } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { MapWords } from '../../../studio/ontology/map-text'
import { COMPANY_WORDS } from '../../words'
import { draftOf } from '../draft'
import type { WatchClient } from '../tasks'
import { Tells } from '../Tells'
import { WatchForm } from '../WatchForm'
import { WatchRow, type WatchPlace } from '../WatchRow'
import { look, watch } from './watches'

setupI18n()
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><MapWords.Provider value={COMPANY_WORDS}>{node}</MapWords.Provider></I18nextProvider>)
const textOf = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ')
/** A key instead of its words, or a value that is none. */
const RAW = /companyMap\.[a-z]+|web\.data\.[a-z]+|\{\{|\}\}|undefined|\[object|NaN/
const client: WatchClient = { call: () => new Promise(() => {}) } as unknown as WatchClient
const place: WatchPlace = { orgId: 'o', slug: 'acme', client, isPersonal: false }
const row = (one: NumberWatch, isNamed = false) => html(<WatchRow place={place} watch={one} isNamed={isNamed} onChanged={() => {}} onGone={() => {}} onOld={() => {}} />)
const buttonsOf = (markup: string) => [...markup.matchAll(/<button[^>]*data-watch-([a-z-]+)=/g)].map(([, name]) => name)

describe('a row', () => {
  test('of every state has words, and no key is left', () => {
    for (const one of [watch(), ...NUMBER_WATCH_PAUSES.map((paused) => watch({ paused, nextAt: null })), ...NUMBER_LOOK_STATES.map((state) => watch({ last: look({ state }) })), ...NUMBER_LOOK_STATES.map((state) => watch({ last: look({ state, value: null, from: null, to: null, rows: null, message: 'The ERP does not answer.', endedAt: null }) }))]) {
      for (const isNamed of [true, false]) expect(textOf(row(one, isNamed))).not.toMatch(RAW)
    }
  })
  test('of too few rows says up to when the table goes, in the language of whoever reads', () => {
    const message = 'The newest "done_on" of the rows of "Delivery" is 2026-12-27, so there is none of 2027-01-02, which was asked for. Say up to when the numbers go.'
    const markup = row(watch({ last: look({ state: 'few', value: null, rows: 0, message }) }))
    expect(markup).toContain('data-watch-message')
    expect(textOf(markup)).toContain('“done_on” in “Delivery” is Dec 27, 2026')
    expect(row(watch({ last: look({ state: 'few', rows: 2 }) }))).not.toContain('data-watch-message')
  })
  test('can be looked at, changed, paused and taken out; one that waits for its source is not asked once more', () => {
    expect(buttonsOf(row(watch()))).toEqual(['look', 'change', 'pause', 'take-out'])
    expect(row(watch({ last: look({ state: 'waiting', value: null }) }))).toMatch(/<button[^>]*disabled=""[^>]*data-watch-look=/)
    expect(row(watch({ last: look() }))).not.toMatch(/<button[^>]*disabled=""[^>]*data-watch-look=/)
  })
  test('that stopped says why and how it goes on; a limit that somebody has to look at never goes on by the general button', () => {
    expect(buttonsOf(row(watch({ paused: 'person' })))).toEqual(['change', 'go-on', 'take-out'])
    expect(row(watch({ paused: 'person' }))).not.toContain('data-watch-stopped')
    for (const paused of ['no_right', 'not_there', 'own_rows'] as const) {
      const markup = row(watch({ paused }))
      expect(buttonsOf(markup)).toEqual(['change', 'go-on', 'take-out'])
      expect(markup).toContain(`data-watch-stopped="${paused}"`)
    }
    expect(buttonsOf(row(watch({ paused: 'meaning' })))).toEqual(['right', 'change', 'take-out'])
  })
  test('of a number that this person may not see any more has no name, no value and no form', () => {
    const markup = row(watch({ number: { id: 'on-time', title: null, unit: null, noDays: null, hasRows: false }, paused: 'no_right' }), true)
    expect(textOf(markup)).toContain('A number that you cannot ask for now')
    expect(markup).not.toContain('data-watch-number')
    expect(buttonsOf(markup)).toEqual(['go-on', 'take-out'])
    expect(buttonsOf(row(watch({ number: { id: 'on-time', title: null, unit: null, noDays: null, hasRows: false }, paused: 'meaning' }), true))).toEqual(['take-out'])
  })
  test('leads to the page of its number where that is somewhere else', () => {
    expect(row(watch(), true)).toContain('href="/o/acme/map/entries?entry=number%2Fon-time"')
    expect(row(watch())).not.toContain('data-watch-number')
  })
  test('says who of the others hears less', () => {
    const markup = textOf(row(watch({ people: [{ id: 'a', name: 'Adam Admin', mayAsk: true }, { id: 'v', name: 'Victor Viewer', mayAsk: false }] })))
    expect(markup).toContain('Victor Viewer may not ask for this number')
    expect(markup).not.toContain('Adam Admin may not')
  })
  test('what was found by the rule of before is no value of now, and stands among the looks', () => {
    const markup = row(watch({ last: look({ state: 'told', value: '78.93', isOld: true, message: 'x' }) }))
    expect(textOf(markup)).toContain('Not looked at yet')
    expect(markup).not.toContain('data-watch-last')
    expect(markup).not.toContain('data-watch-message')
    expect(markup).toContain('data-watch-history')
  })
  test('a look without an answer shows its reason, and never a value of nothing', () => {
    const markup = row(watch({ last: look({ state: 'left_out', value: null, from: null, to: null, rows: null, message: 'The ERP does not answer.' }) }))
    expect(textOf(markup)).toContain('The ERP does not answer.')
    expect(markup).not.toContain('data-watch-last')
    expect(textOf(row(watch({ last: look({ state: 'told', value: null }) })))).toContain('No value')
  })
})

describe('the form', () => {
  const form = (more: Partial<Parameters<typeof WatchForm>[0]['number']> = {}, before: NumberWatch | null = null) =>
    html(<WatchForm place={place} number={{ id: 'on-time', title: 'Orders delivered on time', unit: '%', noDays: null, hasRows: true, ...more }} before={before} onSaved={() => {}} onOld={() => {}} onCancel={null} />)
  test('says in three lines what is chosen, before anything of it is opened', () => {
    const text = textOf(form())
    for (const part of ['Over yesterday', 'Look Each day at 7:00', 'Then tells you, and is then silent for 3 days', 'Try it now', 'It is asked with your rights']) expect(text).toContain(part)
    expect(text).not.toMatch(RAW)
  })
  test('every field has a name', () => {
    for (const markup of [form(), form({}, watch({ rule: { is: 'changes', percent: 5 }, when: { days: [1] }, leastRows: 20 })), form({}, watch({ when: { monthDay: 3 } })), form({}, watch({ when: { each: 'hour' } }))]) {
      const withLabel = markup.replace(/<label[\s\S]*?<\/label>/g, '')
      for (const [field] of withLabel.matchAll(/<(?:select|input)[^>]*>/g)) expect([field, /aria-label=|aria-labelledby=|id="/.test(field)]).toEqual([field, true])
    }
  })
  test('offers only what the number can do', () => {
    expect(textOf(form({ noDays: 'It is worked out over two tables.' }))).toContain('Over everything that there is')
    expect(textOf(form({}, watch({ leastRows: 20, twice: true })))).toContain('Over yesterday, only with at least 20 rows, only after two times in a row')
    expect(textOf(form({ hasRows: false }, watch({ leastRows: 20, twice: true })))).toContain('Over yesterday, only after two times in a row')
    expect(form({}, watch({ rule: { is: 'changes', percent: 5 }, twice: true }))).not.toContain('two times in a row')
  })
  test('in a personal space nobody else is offered', () => {
    const tells = (isPersonal: boolean) => html(<Tells place={{ ...place, isPersonal }} numberId="on-time" draft={draftOf(null, { noDays: false })} disabled={false} onChange={() => {}} known={new Map()} onRooms={() => {}} isWrong={false} />)
    expect([...tells(true).matchAll(/data-watch-chosen="([a-z]+)"/g)].map(([, name]) => name)).toEqual(['tasks'])
    expect([...tells(false).matchAll(/data-watch-chosen="([a-z]+)"/g)].map(([, name]) => name)).toEqual(['people', 'tasks'])
  })
})
