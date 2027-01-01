/** The page "New parts of Studio" (RDY-1) without a browser: a row in each state, and the words for each refusal. In the browser: apps/web/e2e/studio/new-parts.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { COST_OF_ALL_PARTS, STUDIO_GROUPS, TESTS_IN_BOTH_MODES } from '@nexgile/agent-spec/parts'
import { PlatformApiError, STUDIO_GAPS_GROUPS, STUDIO_PART_HOLDS, STUDIO_PART_STOPS, StudioPart, type StudioGapsGroup } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { partProblem, partsHere, partsOfRuntime, refusalOf, stateOf, WHAT } from '../part-words'
import { Cost, Tests } from '../Measured'
import { PartRow } from '../PartRow'

setupI18n()
const t = i18n.t.bind(i18n)
const words = (html: string) => html.replaceAll(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replaceAll(/\s+/g, ' ').trim()
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)

const OLIVIA = { id: '0198a000-0000-7000-8000-000000000001', name: 'Olivia Owner' }
const AT = '2026-12-30T10:00:00.000Z'
const part = (name: string, more: object = {}): StudioPart => StudioPart.parse({ part: name, standing: 'open', isOn: false, lacks: null, turned: null, number: 0, fromStart: false, asked: null, ...more })
const turned = (isOn: boolean, more: object = {}) => ({ isOn, by: OLIVIA, at: AT, reason: 'For <b>the</b> support team', ...more })
const row = (now: StudioPart, mayTurn = true) => {
  const shown = html(<PartRow part={partsHere([now])[0]!} mayTurn={mayTurn} onTurn={() => {}} onAsk={() => {}} />)
  expect(words(shown)).not.toMatch(/\{\{|studio\.parts|undefined|\[object|NaN/)
  expect(shown).not.toMatch(/<b>/)
  return shown
}

describe('a row', () => {
  test('each of the 17 says what people get, what it needs and how it was tried', () => {
    for (const name of STUDIO_GAPS_GROUPS) {
      const { title, does, needs, leaves, tried } = STUDIO_GROUPS[name]
      const shown = words(row(part(name)))
      for (const text of [title, does, needs ?? '', leaves ?? '', tried.how]) expect(shown, name).toContain(text)
      expect(shown, name).toContain({ account: 'Real account', program: 'Real program', made_up: 'Made-up service' }[tried.with])
    }
  })
  test('open and off: a switch that is off', () => {
    const shown = row(part('cnx'))
    expect([stateOf(part('cnx')), shown.includes('data-part-switch'), /<input[^>]* checked=""/.test(shown), shown.includes('data-part-ask')]).toEqual(['open', true, false, false])
    expect(shown).toContain('aria-label="“Connect systems” is on"')
  })
  test('on: a switch that is on, with who turned it, when and why', () => {
    const shown = row(part('cnx', { isOn: true, turned: turned(true), number: 1 }))
    expect(/<input[^>]* checked=""/.test(shown)).toBe(true)
    expect(words(shown)).toContain('Turned on Dec 30, 2026 by Olivia Owner: “For <b>the</b> support team”')
  })
  test('off again: who turned it off. Somebody whose account is gone has no name', () => {
    expect(words(row(part('cnx', { turned: turned(false, { by: null }), number: 2 })))).toContain('Turned off Dec 30, 2026 by somebody who is no longer here:')
  })
  test('what Nexgile turned on says so, until somebody turns it', () => {
    expect(words(row(part('cnx', { standing: 'on', isOn: true })))).toContain('We turned it on for you.')
    expect(words(row(part('cnx', { standing: 'on', turned: turned(false), number: 1 })))).not.toContain('We turned it on for you.')
  })
  test('what the organization began with says so, until somebody turns it', () => {
    const began = words(row(part('lib', { standing: 'on', isOn: true, fromStart: true })))
    expect(began).toContain('On from the start: your organization began with it.')
    expect(began).not.toContain('We turned it on for you.')
    expect(words(row(part('lib', { standing: 'on', fromStart: true, turned: turned(false), number: 1 })))).not.toContain('On from the start')
  })
  test('not open: the button to ask, or what was asked for', () => {
    const shown = row(part('mem', { standing: 'closed' }))
    expect([shown.includes('data-part-ask'), shown.includes('data-part-switch')]).toEqual([true, false])
    expect(words(shown)).toEndWith('Not open yet Ask for it : Memory')
    const asked = words(row(part('mem', { standing: 'closed', asked: { by: OLIVIA, at: AT, for: 'Answers\nabout orders' } })))
    expect(asked).toContain('Asked for on Dec 30, 2026 by Olivia Owner: Answers about orders')
    expect(asked).toEndWith('Not open yet Change what you wrote : Memory')
  })
  test('open, and this installation has no place for it: no switch, and it says why', () => {
    const shown = row(part('hst', { lacks: 'place' }))
    expect(shown).not.toMatch(/data-part-(switch|ask)/)
    expect(words(shown)).toContain('This installation has no place where Runtimes of ours run.')
  })
  test('whoever is no Owner and no Admin sees the same without a button', () => {
    for (const [now, last] of [[part('cnx'), 'Off'], [part('cnx', { isOn: true }), 'On'], [part('cnx', { standing: 'closed' }), 'Not open yet']] as const) {
      const shown = row(now, false)
      expect(shown).not.toMatch(/<button|<input/)
      expect(words(shown)).toEndWith(last)
    }
  })
  test('200 characters without a space stay in their column', () => {
    expect(row(part('cnx', { isOn: true, number: 1, turned: turned(true, { reason: 'x'.repeat(200) }) }))).toContain('wrap-anywhere')
  })
})

describe('the words', () => {
  test('a part that is newer than the page is left out', () => {
    expect(partsHere([part('zzz'), part('mem'), part('cnx')]).map(({ name }) => name)).toEqual(['mem', 'cnx'] as StudioGapsGroup[])
  })
  test('the parts of the Runtime have the names that its Console shows', () => {
    expect(partsOfRuntime(STUDIO_GROUPS.dat)).toMatch(/^“[A-Z][^“”]+”, “[A-Z][^“”]+”$/)
    expect(partsOfRuntime({ ...STUDIO_GROUPS.dat, parts: undefined })).toBe('')
  })
  test('everything that stops or holds has words for one and for many', () => {
    for (const what of [...STUDIO_PART_STOPS, ...STUDIO_PART_HOLDS]) {
      for (const count of [1, 2]) expect((en as Record<string, string>)[`${WHAT[what]}_${count === 1 ? 'one' : 'other'}`], what).toBeTruthy()
    }
  })
  test('why nothing came of a press', () => {
    const refused = (reason: string, now: StudioPart) => new PlatformApiError({ status: 409, code: 'conflict', message: 'The words of the service', details: { reason, part: now } })
    const said = (error: unknown) => {
      const problem = partProblem(t, error)
      return 'text' in problem ? problem.text : problem.key
    }
    expect(said(refused('turned', part('cnx', { isOn: true, number: 1, turned: turned(true) })))).toStartWith('Olivia Owner turned it on meanwhile: “For <b>the</b> support team”')
    expect(said(refused('turned', part('cnx', { number: 2, turned: turned(false) })))).toStartWith('Olivia Owner turned it off meanwhile:')
    expect(said(refused('closed', part('cnx', { standing: 'closed' })))).toContain('not open for your organisation any more')
    expect(said(refused('open_already', part('cnx')))).toContain('open for your organisation already')
    expect(said(refused('no_place', part('hst', { lacks: 'place' })))).toContain('no place where Runtimes of ours run')
    // what this page does not know goes the way of every other error
    expect(refusalOf(refused('something_new', part('cnx')))).toBeNull()
    expect(said(refused('something_new', part('cnx')))).toMatch(/^studio\.errors\.|^web\./)
    expect(refusalOf(new PlatformApiError({ status: 500, code: 'internal', message: 'x' }))).toBeNull()
  })
})

describe('what was measured with every part on (RDY-2)', () => {
  const four = (green: number, red = 0) => ({ none: { green: 1, red: 0 }, all: { green, red } })
  test('the tests of both modes stand beside each other, and a red one is said', () => {
    const shown = html(<Tests measured={{ on: '2026-12-31', suites: { runtime: four(1912), console: four(604), studio: four(729, 2), packages: four(1) } }} />)
    expect(shown.match(/<tr/g)).toHaveLength(5)
    for (const text of ['Tests with every part on', 'Dec 31, 2026', '1,912 green', '604 green', '729 green, 2 red', '1 green']) expect(words(shown)).toContain(text)
    expect(shown.match(/destructive-text/g)).toHaveLength(1)
  })
  test('each number of the cost has its unit, and one that is more than allowed stands out', () => {
    const one = (none: number, all: number, allowed: number) => ({ none, all, allowed })
    const shown = html(<Cost measured={{ on: '2026-12-31', employees: 1000, agents: 100, lines: { memory: one(300, 320.5, 450), start: one(3.1, 4.4, 5.1), connections: one(17, 19, 40), queries: one(99000, 1234567, 297000), overview: one(0.4, 0.7, 1) } }} />)
    for (const text of ['1,000 employees and 100 agents', '300.0 MB', '320.5 MB', '4.4 s', '19', '1,234,567', '0.7 s']) expect(words(shown)).toContain(text)
    expect(shown.match(/font-semibold text-\[color:var\(--destructive-text\)\]/g)).toHaveLength(1)
  })
  test('the page shows the numbers of the guide', () => {
    expect(words(html(<Tests />))).toContain(`${TESTS_IN_BOTH_MODES.suites.runtime.all.green.toLocaleString('en-US')} green`)
    expect(words(html(<Cost />))).toContain(COST_OF_ALL_PARTS.lines.queries.all.toLocaleString('en-US'))
  })
})
