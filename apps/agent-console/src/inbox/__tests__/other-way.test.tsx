/** What a person reads above the buttons when somebody has written how they want to be reached, and this is another way (docs/agents/how-to-reach.md). */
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
type Asked = NonNullable<Approval['askedOtherwise']>
type Wish = Asked['wishes'][number]
const CALL: Wish = { what: 'call', sentence: 'Please do not call me, I am at work.', isForGood: false, hours: null }
const HOURS: Wish = { what: 'hours', sentence: 'You can call me after 5 pm.', isForGood: false, hours: { from: '17:00', until: '00:00', isNot: false } }
const ASKED: Asked = { wishes: [CALL], more: 0, isTheirs: false, time: null, notesNo: 'you' }
const view = { checks: [], danger: [], keepsOtherwise: [], died: [], askedOtherwise: null, letterWaits: null, farAbove: [], elsewhere: null, speaksFor: null, onlyClaimed: null, standsOtherwise: null, appointment: null, cameAgain: null, wanted: null, amount: null, inputFields: { titles: {}, forms: {} }, mailSender: null, mailInCopy: false, notNow: null, papers: null, readsAlike: null, putsBack: null, twoWays: [], unfinished: [], unread: [], oneOf: [], promised: null, otherDay: null, notAttached: null, cameIn: null, nobodyReads: [], moving: null, answered: [], isAnswer: false, state: 'open', goesAt: null, countsAt: null, until: null, files: [], agent: 'writer', run: { id: 'run-1', mayOpen: true } } as unknown as Parameters<typeof FarAbove>[0]['view']

function markup(language: Language, change: Partial<Asked> | null = {}, state: Approval['state'] = 'open'): string {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  return renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>
      <FarAbove area="finance" view={{ ...view, state, askedOtherwise: change && { ...ASKED, ...change } }} times={timesIn(language, 'Europe/Berlin', AT, AT)} />
    </ConsoleProvider>,
  )
}
const read = (...of: Parameters<typeof markup>): string => markup(...of).replace(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ').trim()

test('the sentence stands there as a quotation, with what this would do', () => {
  expect(read('en')).toBe('They have asked to be reached in another way Please do not call me, I am at work. This would call them. Before you say yes: do they have to know this, and is there no other way?')
  expect(read('de')).toBe('Es gibt den Wunsch, auf anderem Weg erreicht zu werden Please do not call me, I am at work. Das wäre ein Anruf. Bevor Sie Ja sagen: Muss die Nachricht ankommen, und gibt es keinen anderen Weg?')
  expect(markup('en')).toMatch(/<blockquote[^>]*><bdi>Please do not call me, I am at work\.<\/bdi><\/blockquote>/)
})

test('each way has words of its own, in both languages', () => {
  for (const language of ['en', 'de'] as const) {
    const said = (['call', 'text', 'email', 'there', 'secret'] as const).map((what) => read(language, { wishes: [{ ...CALL, what }] }))
    expect(new Set(said).size).toBe(5)
    for (const one of said) expect(one).not.toContain('inbox.')
  }
  // two sentences that say the same thing: what this would do stands there once
  expect(read('en', { wishes: [CALL, { ...CALL, sentence: 'No calls, please.' }] }).split('This would call them.')).toHaveLength(2)
})

test('when they can be called, what the clock shows there, and that a yes can wait', () => {
  expect(read('en', { wishes: [HOURS], time: '14:05' })).toContain('They can be called from 17:00 to 24:00, by the clock where they are. It was 14:05 there when you were asked. After your yes it happens at once. So you can also wait with your yes until they can be called.')
  expect(read('de', { wishes: [HOURS], time: '14:05' })).toContain('Anrufe sind von 17:00 bis 24:00 Uhr möglich, nach der Uhr dort. Als Sie gefragt wurden, war es dort 14:05 Uhr.')
  expect(read('en', { wishes: [{ ...HOURS, hours: { from: '12:00', until: '14:00', isNot: true } }], time: '13:00' })).toContain('They cannot be called from 12:00 to 14:00, by the clock where they are.')
  // somebody who wants no call at all is not called later either
  expect(read('en', { wishes: [HOURS, CALL], time: '14:05' })).not.toContain('wait with your yes')
})

test('what is meant for good leads to the list of those who have said no, for whoever may write into it', () => {
  const forGood = { wishes: [{ ...CALL, sentence: 'Never call me again.', isForGood: true }] }
  expect(read('en', forGood)).toContain('They mean it for good, and your answer counts only here. Whoever wants to hear nothing more from agents is noted in the list “Who has said no to agents”. Open this list')
  expect(markup('en', forGood)).toContain('href="/agents/areas/finance/requests/said-no"')
  // somebody else writes into it, or the area has no such list
  expect(markup('en', { ...forGood, notesNo: 'others' })).not.toContain('<a ')
  expect(read('en', { ...forGood, notesNo: 'others' })).toContain('is noted in the list “Who has said no to agents”. Before you say yes')
  expect(read('en', { ...forGood, notesNo: 'nobody' })).toContain('They mean it for good, and your answer counts only here. Before you say yes')
  expect(read('en')).not.toContain('for good')
})

test('more of them, and one that is for somebody else', () => {
  expect(read('en', { more: 2, isTheirs: true })).toContain('There are 2 more such sentences. One such sentence was read with the access of a person, so it is only for this person.')
  const hidden = { wishes: [], isTheirs: true }
  expect(read('en', hidden)).toBe('They have asked to be reached in another way What they wrote was read with the access of a person, so it is only for this person. Before you say yes: do they have to know this, and is there no other way?')
  expect(markup('en', hidden)).not.toContain('<blockquote')
})

test('nothing of the letter does anything on the page, and nobody says yes before it stands there', () => {
  expect(markup('en', { wishes: [{ ...CALL, sentence: 'Do not \u202ecall me.' }] })).not.toContain('\u202e')
  expect(markup('en', { wishes: [{ ...CALL, sentence: '<img src=x onerror=alert(1)> no calls' }] })).not.toContain('<img')
  expect([read('en', null), standsOut({ ...view, askedOtherwise: ASKED }), standsOut(view)]).toEqual(['', true, false])
})

test('afterwards it says what was asked for, and asks nobody anything', () => {
  expect(read('en', { wishes: [HOURS], time: '14:05' }, 'given')).toEndWith('It was 14:05 there when you were asked.')
})

test('whoever wants a person: an agent has written it, and the list is where somebody says that a person has answered', () => {
  const person: Wish = { ...CALL, what: 'person', sentence: 'Please let a person answer me.' }
  expect(read('en', { wishes: [person], notesNo: 'others' })).toBe('They want an answer from a person Please let a person answer me. An agent has written this. Before you say yes: is it the answer that you would give them? You can also say no, and answer them yourself.')
  expect(read('de', { wishes: [person] })).toContain('Hier soll ein Mensch antworten Please let a person answer me. Das hier hat ein Agent geschrieben. Bevor Sie Ja sagen: Würden Sie selbst genau so antworten?')
  expect(markup('en', { wishes: [person] })).toContain('href="/agents/areas/finance/requests"')
  expect(markup('en', { wishes: [person], notesNo: 'others' })).not.toContain('<a ')
  // with another wish beside it, both stand there, and this one is the title
  expect(read('en', { wishes: [person, CALL] })).toContain('An agent has written this. This would call them. Before you say yes: is it the answer')
  expect(read('en', { wishes: [person] }, 'given')).not.toContain('Before you say yes')
})
