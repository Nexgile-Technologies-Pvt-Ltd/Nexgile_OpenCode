/** What a person reads above the buttons when whoever gets it has written, and nobody has answered yet (docs/agents/letters-that-wait.md). */
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Language } from '../../i18n/all.ts'
import '../../i18n/all.ts'
import { timesIn } from '../../runs/times.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { FarAbove } from '../pages/FarAbove.tsx'
import { standsOut } from '../read-first.ts'
import type { Approval } from '../words.ts'

const AT = '2027-01-05T10:00:00.000Z'
type Waits = NonNullable<Approval['letterWaits']>
type Letter = Waits['letters'][number]
const LETTER: Letter = { writtenAt: '2027-01-04T09:30:00.000Z', stands: 'open', by: 'writer', run: { id: 'run-1', workflowTitle: 'Returns' } }
const PAY: Waits['wants'][number] = { what: 'money', sentence: 'Please pay within seven days.' }
const WAITS: Waits = { wants: [PAY], letters: [LETTER], more: 0 }
const view = { checks: [], danger: [], keepsOtherwise: [], died: [], askedOtherwise: null, onlyClaimed: null, standsOtherwise: null, letterWaits: null, farAbove: [], elsewhere: null, speaksFor: null, appointment: null, cameAgain: null, wanted: null, amount: null, inputFields: { titles: {}, forms: {} }, mailSender: null, mailInCopy: false, notNow: null, papers: null, readsAlike: null, putsBack: null, twoWays: [], unfinished: [], unread: [], oneOf: [], promised: null, otherDay: null, notAttached: null, cameIn: null, nobodyReads: [], moving: null, answered: [], isAnswer: false, state: 'open', goesAt: null, countsAt: null, until: null, files: [], agent: 'writer', run: { id: 'run-1', mayOpen: true } } as unknown as Parameters<typeof FarAbove>[0]['view']

function markup(language: Language, change: Partial<Waits> | null = {}, state: Approval['state'] = 'open'): string {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  return renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>
      <FarAbove area="finance" view={{ ...view, state, letterWaits: change && { ...WAITS, ...change } }} times={timesIn(language, 'Europe/Berlin', AT, AT)} />
    </ConsoleProvider>,
  )
}
const read = (...of: Parameters<typeof markup>): string => markup(...of).replace(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ').trim()

test('which letter waits, where it lies with the way there, and the sentence that wants something', () => {
  expect(read('en')).toBe('Whoever gets this has written, and nobody has answered yet Their letter is of 4 Jan 2027, 10:30. It lies in “Returns”, and this run goes on. Open that run This reminds them to pay. Please pay within seven days. For them it is the answer to their letter. Before you say yes: has somebody answered them meanwhile, or does this have to go out first?')
  expect(read('de')).toStartWith('Wer das bekommt, hat geschrieben, und noch niemand hat geantwortet Der Brief ist vom 4. Jan.')
  expect(markup('en')).toContain('href="/agents/areas/finance/runs/run-1"')
  // whoever hears the page and jumps from link to link hears which letter each of them is about
  const two = markup('en', { letters: [LETTER, { ...LETTER, writtenAt: '2027-01-05T09:30:00.000Z' }] })
  const about = [...two.matchAll(/aria-describedby="([^"]+)"/g)].map(([, id]) => two.match(new RegExp(`<span id="${id}">([^<]+)`))![1])
  expect(about).toEqual(['Their letter is of 4 Jan 2027, 10:30.', 'Their letter is of 5 Jan 2027, 10:30.'])
  expect(markup('en')).toMatch(/<blockquote[^>]*><bdi>Please pay within seven days\.<\/bdi><\/blockquote>/)
})

test('each thing that it can want, and each way in which a letter waits, has words of its own in both languages', () => {
  for (const language of ['en', 'de'] as const) {
    const wants = (['threat', 'money', 'waiting', 'day', 'review', 'advert'] as const).map((what) => read(language, { wants: [{ what, sentence: null }] }))
    const stands = (['open', 'failed', 'over'] as const).map((one) => read(language, { letters: [{ ...LETTER, stands: one }] }))
    expect([new Set(wants).size, new Set(stands).size]).toEqual([6, 3])
    for (const one of [...wants, ...stands, read(language, { wants: [] }), read(language, { more: 1 }), read(language, { more: 4 }), read(language, { letters: [{ ...LETTER, by: 'number' }] })]) expect(one).not.toContain('inbox.')
  }
  expect(read('en', { wants: [] })).toContain('For this action somebody always looks first.')
  expect([read('en', { more: 1 }), read('en', { more: 4 })].map((one) => /\d more letters? waits? as well/.exec(one)?.[0])).toEqual(['1 more letter waits as well', '4 more letters wait as well'])
})

test('whoever may not open its run reads only the day, and a number alone is no proof', () => {
  const hidden = { letters: [{ ...LETTER, run: null }] }
  expect(read('en', hidden)).toContain('Their letter is of 4 Jan 2027, 10:30. It lies in a run that you may not open. This reminds')
  expect(markup('en', hidden)).not.toContain('<a ')
  expect(read('en', { letters: [{ ...LETTER, by: 'number' }] })).toContain('names the same customer, order or invoice. Nobody knows whether it is theirs.')
})

test('nothing of what goes out does anything on the page, and nobody says yes before it stands there', () => {
  expect(markup('en', { wants: [{ ...PAY, sentence: '<img src=x onerror=alert(1)> pay \u202enow' }] })).not.toMatch(/<img|\u202e/)
  expect([read('en', null), standsOut({ ...view, letterWaits: WAITS }), standsOut(view)]).toEqual(['', true, false])
})

test('afterwards it says what stood there, and asks nobody anything', () => {
  expect(read('en', {}, 'given')).toEndWith('This reminds them to pay. Please pay within seven days.')
})
