/** Whose tests have to run again, in the words of the page (CNX-2). */
import { describe, expect, test } from 'bun:test'
import { LOCALES } from '../../i18n/all.ts'
import { makeTexts } from '../../i18n/index.ts'
import { areOpen, canStart, havePassed, inOrder, lastText, type LastTests, noStart, REFUSED, reportText, stillAsked, type Used } from '../used-by.ts'

const en = makeTexts('en', LOCALES.en)
const de = makeTexts('de', LOCALES.de)
const ZONE = 'Europe/Berlin'
type Tests = NonNullable<Used['tests']>
const again = (why: NonNullable<Tests['again']>['why'], more: Partial<NonNullable<Tests['again']>> = {}): Tests['again'] => ({ why, was: null, message: null, ...more })
// half past eleven at night in London is the next day in Berlin
const used = (tests: Partial<Tests> | null, more: Partial<Used> = {}): Used => ({ package: 'refund', title: 'Refunds', version: '1.4.0', agents: [], moreAgents: false, tests: tests && { at: '2026-12-27T23:30:00.000Z', again: null, last: null, ...tests }, ...more })
const last = (more: Partial<LastTests> = {}): LastTests =>
  ({ id: '7', state: 'waiting', place: 'sandbox', by: { id: 'ada', name: 'Ada' }, at: '2026-12-28T09:31:00.000Z', endedAt: null, version: null, tests: null, right: null, why: null, message: null, asNow: null, sameFiles: null, older: null, ranAs: null, ...more }) as LastTests

describe('the report of the release', () => {
  const said = (tests: Partial<Tests> | null, texts = en) => reportText(texts, used(tests), ZONE)

  test('says when the tests ran, on the day of the area, and why they have to run again', () => {
    expect(said({})).toEqual({ tone: 'good', words: 'Tested on 28 Dec 2026 with this model and these values.', more: null })
    expect(said({ again: again('other_model', { was: 'large-1' }) })).toEqual({ tone: 'waiting', words: 'Its tests have to run again: on 28 Dec 2026 they ran with large-1.', more: null })
    expect(said({ again: again('other_model') }).words).toBe('Its tests have to run again: on 28 Dec 2026 they ran without this role.')
    expect(said({ again: again('other_values', { was: 'large-1' }) }).words).toBe('Its tests have to run again: on 28 Dec 2026 this model worked with other values.')
    expect(said({ at: null, again: again('no_report') }).words).toBe('Its tests have to run: this release has no test report.')
    expect(said({ again: again('other', { message: 'The tests are 91 days old.' }) })).toEqual({ tone: 'waiting', words: 'Its tests have to run again.', more: 'The tests are 91 days old.' })
    expect(said({ again: again('other_version', { was: 'large-2026-08-01' }) })).toEqual({ tone: 'waiting', words: 'Its tests have to run again: on 28 Dec 2026 another model answered behind this name, large-2026-08-01.', more: null })
    expect(said({ again: again('levels') })).toEqual({ tone: 'waiting', words: 'Its tests have not run with the cheaper model for easy requests, as it is set now.', more: null })
    expect(said(null)).toMatchObject({ tone: 'plain', words: 'This is an area for tests, so it needs no test report.' })
    expect(said({ again: again('other_model', { was: 'large-1' }) }, de).words).toBe('Die Tests müssen noch einmal laufen: Am 28.12.2026 liefen sie mit large-1.')
  })

  test('shows a character that turns a line around, and leaves nothing out of a name', () => {
    expect(said({ again: again('other_model', { was: 'large\u202E<b>1</b>' }) }).words).not.toContain('\u202E')
    expect(said({ again: again('other_model', { was: 'large<b>1</b>' }) }).words).toContain('large<b>1</b>')
  })
})

describe('the last tests', () => {
  const said = (more: Partial<LastTests>, texts = en) => lastText(texts, last(more), 'Try-out', ZONE)
  const over = { endedAt: '2026-12-28T09:45:00.000Z', version: '1.5.0', tests: 12, right: 12, asNow: true, sameFiles: false, older: false } as const

  test('on their way, passed and failed', () => {
    expect(said({})).toEqual({ tone: 'waiting', words: expect.stringMatching(/^Ada started the tests on 28 December 2026 at 10:31\. They begin in a moment\.$/), more: null })
    expect(said({ state: 'running' }).words).toMatch(/^The tests run in “Try-out”\. Ada started them on .*10:31\.$/)
    expect(said({ state: 'running', by: { id: 'x', name: null } }).words).not.toContain('null')
    expect(said({ ...over, state: 'passed' })).toMatchObject({ tone: 'good', words: expect.stringMatching(/10:45: 12 of 12 are right\. They ran with version 1\.5\.0 of the project: release it in Studio, then make it active here\.$/) })
    expect(said({ ...over, state: 'passed', sameFiles: true }).words).toEndWith('Sign this version again there with it, then install it here once more.')
    expect(said({ ...over, state: 'passed', tests: 1, right: 1 }).words).toContain('1 of 1 is right.')
    expect(said({ ...over, state: 'failed', right: 9 })).toMatchObject({ tone: 'bad', words: expect.stringContaining('did not pass with this model') })
    expect(said({ ...over, state: 'passed' }, de).words).toMatch(/^Die Tests sind mit diesem Modell bestanden, am .*: 12 von 12 sind richtig\./)
  })

  test('whose report the active release already has leave nothing to do', () => {
    const passed = last({ ...over, state: 'passed', sameFiles: true })
    expect(lastText(en, passed, 'Try-out', ZONE, true)).toEqual({ tone: 'good', words: 'The tests passed with this model on 28 December 2026 at 10:45: 12 of 12 are right.', more: null })
    // those of a newer version wait for its release, whatever the active one has
    expect(lastText(en, { ...passed, sameFiles: false }, 'Try-out', ZONE, true).words).toEndWith('release it in Studio, then make it active here.')
  })

  test('that ran before another change say nothing good or bad about the model of now', () => {
    for (const state of ['passed', 'failed'] as const) expect(said({ ...over, state, asNow: false })).toMatchObject({ tone: 'waiting', words: expect.stringContaining('before the model was changed again') })
  })

  test('that ran while another model answered behind the same name say which one, and not that somebody has changed the setting', () => {
    for (const state of ['passed', 'failed'] as const) {
      expect(said({ ...over, state, asNow: false, ranAs: 'large-2026-08-01' })).toMatchObject({ tone: 'waiting', words: expect.stringMatching(/^The last tests ran on .*, when another model answered behind this name: large-2026-08-01\.$/) })
    }
    expect(canStart(used({ again: again('other_version'), last: last({ ...over, state: 'passed', asNow: false, ranAs: 'large-2026-08-01' }) }))).toBe(true)
  })

  test('that ran with a version before the active one say so, whatever they brought, and may run again', () => {
    for (const state of ['passed', 'failed'] as const) expect(said({ ...over, state, version: '1.1.0', older: true })).toEqual({ tone: 'waiting', words: 'The last tests ran on 28 December 2026 at 10:45 with version 1.1.0 of the project, which is older than the active one.', more: null })
    expect(canStart(used({ again: again('levels'), last: last({ ...over, state: 'passed', older: true }) }))).toBe(true)
  })

  test('that did not run say why, also with a word that this page does not know', () => {
    const notRun = (why: string, message: string | null = null) => said({ state: 'not_run', endedAt: over.endedAt, why, message })
    expect(notRun('lost')).toEqual({ tone: 'bad', words: expect.stringMatching(/^The tests of .* did not run\. The program that ran them does not answer any more\.$/), more: null })
    expect(notRun('no_place', 'The Runtime belongs to another unit.')).toMatchObject({ words: expect.stringContaining('Studio cannot run the tests there.'), more: 'The Runtime belongs to another unit.' })
    expect(notRun('could_not_run', 'The login may not make a database.')).toMatchObject({ words: expect.stringMatching(/did not run\.$/), more: 'The login may not make a database.' })
    // Studio does not listen to this Runtime (found on the walk of #1968): the sentence, and not our word for it, here and in the dialog
    expect(notRun('studio_off')).toMatchObject({ words: expect.stringMatching(/did not run\. Studio starts no tests for a Runtime at the moment\./), more: null })
    for (const why of ['runtime_unknown', 'signature_invalid']) expect(notRun(why)).toMatchObject({ words: expect.stringContaining('Studio does not know this Runtime any more.'), more: null })
    for (const why of ['studio_off', 'runtime_unknown', 'signature_invalid']) expect(notRun(why).words).toEndWith(en.t(REFUSED[why]!))
    for (const why of ['word_of_later', 'constructor', '__proto__']) expect(notRun(why)).toMatchObject({ words: expect.stringMatching(/did not run\.$/), more: why })
  })
})

test('the button is there when they have to run again and nobody runs them', () => {
  const needs = again('other_model', { was: 'large-1' })
  expect(canStart(used({}))).toBe(false)
  expect(canStart(used(null))).toBe(false)
  expect(canStart(used({ again: needs }))).toBe(true)
  const after = (more: Partial<LastTests>) => canStart(used({ again: needs, last: last(more) }))
  expect([after({}), after({ state: 'running' }), after({ state: 'passed', asNow: true })]).toEqual([false, false, false])
  expect([after({ state: 'passed', asNow: false }), after({ state: 'failed', asNow: true }), after({ state: 'not_run' })]).toEqual([true, true, true])
  expect([last({ state: 'passed', asNow: true }), last({ state: 'passed', asNow: false }), last({ state: 'failed', asNow: true }), last(), null].map((one) => havePassed(used({ last: one })))).toEqual([true, false, false, false, false])
  expect([used({ last: last() }), used({ last: last({ state: 'running' }) }), used({ last: last({ state: 'passed' }) }), used({}), used(null)].map(areOpen)).toEqual([true, true, false, false, false])
})

test('after the tests passed with the model of now, the next release waits for none, and easy requests wait for that release', () => {
  const passed = last({ state: 'passed', asNow: true })
  const count = (...all: Used[]) => stillAsked(all).length
  expect([count(), count(used({}), used(null)), count(used({ again: again('other_model') })), count(used({ again: again('other_model'), last: last() }))]).toEqual([0, 0, 1, 1])
  expect([count(used({ again: again('other_model'), last: passed })), count(used({ again: again('levels'), last: passed }))]).toEqual([0, 1])
  // one of two is right, and the other one still asks
  expect(count(used({ again: again('other_model'), last: passed }), used({ again: again('other_values') }))).toBe(1)
})

test('what a person has to do something about stands first, and the rest stays in its order', () => {
  const names = (all: Used[]) => inOrder(all).map((one) => one.package)
  expect(names([used({}, { package: 'a' }), used({ again: again('no_report') }, { package: 'b' }), used(null, { package: 'c' }), used({ again: again('other') }, { package: 'd' })])).toEqual(['b', 'd', 'a', 'c'])
})

test('without Studio, or without an area for tests, a sentence stands in the place of the button', () => {
  const places = [{ id: 'sandbox', name: 'Sandbox' }]
  expect(noStart({ studio: 'on', places })).toBeNull()
  expect(noStart({ studio: 'on', places: [] })).toBe('models.used.places.none')
  const words = (['none', 'not_taken', 'not_connected'] as const).map((studio) => noStart({ studio, places })!)
  expect(new Set(words).size).toBe(3)
  // what the route answers has the same words
  expect((['none', 'not_taken', 'not_connected'] as const).map((why) => REFUSED[why]!)).toEqual(words)
})
