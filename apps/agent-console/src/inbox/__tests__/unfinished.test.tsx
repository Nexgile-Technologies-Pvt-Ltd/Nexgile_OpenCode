/**
 * What a person reads above the buttons when nobody has finished a letter (docs/agents/unfinished-letters.md), and which texts they can change. And of an
 * address that the agent has read nowhere (docs/agents/who-gets-it.md).
 */
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Language } from '../../i18n/all.ts'
import '../../i18n/all.ts'
import { timesIn } from '../../runs/times.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { textsOf } from '../pages/ChangeText.tsx'
import { FarAbove } from '../pages/FarAbove.tsx'
import { standsOut } from '../read-first.ts'
import type { Approval } from '../words.ts'

const AT = '2027-01-05T10:00:00.000Z'
const view = { farAbove: [], cameAgain: null, amount: null, inputFields: { titles: { text: 'The letter' }, forms: {} }, mailSender: null, readsAlike: null, twoWays: [], unfinished: [], unread: [], oneOf: [], answered: [], isAnswer: false, state: 'open', agent: 'writer' } as unknown as Parameters<typeof FarAbove>[0]['view']
const open = (...unfinished: Array<Omit<Approval['unfinished'][number], 'read'> & { read?: string }>) => ({ ...view, unfinished: unfinished.map((one) => ({ read: null, ...one })) })

function read(language: Language, of: typeof view): string {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  return renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>
      <FarAbove area="finance" view={of} times={timesIn(language, 'Europe/Berlin', AT, AT)} />
    </ConsoleProvider>,
  ).replace(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ').trim()
}

test('each open place stands there with its words, and what the person can do', () => {
  const of = open({ kind: 'gap', path: ['text'], written: '[Customer Name]' }, { kind: 'attachment', path: ['lines', '0', 'note'], written: 'the label is attached.' }, { kind: 'to_us', path: ['text'], written: 'Here is the letter:' })
  expect(read('en', of)).toBe('The text is not finished The letter: “[Customer Name]” is a gap that nobody has filled in. lines › 1 › note speaks of an attachment, and nothing is attached: “the label is attached.” The letter says something to whoever works with the agent, and not to whoever gets the text: “Here is the letter:” Change the text, or say no and write what belongs there. Then the agent can send it anew.')
  expect(read('de', of)).toStartWith('Der Text ist nicht fertig The letter: „[Customer Name]“ ist eine Lücke, die niemand gefüllt hat.')
  // no agent is there to write it anew
  expect(read('en', { ...of, agent: null })).not.toContain('Change the text')
  expect([read('en', open()), standsOut(of as never), standsOut(open() as never)]).toEqual(['', true, false])
})

test('a number that the agent has read nowhere is no gap: whoever knows it can say yes', () => {
  const number = { kind: 'nowhere' as const, path: ['text'], written: '0800 123 4567' }
  expect(read('en', open(number))).toBe('Something in the text may be made up The letter names “0800 123 4567”, and the agent has read that nowhere. Say yes only when you know that it is right. Otherwise change the text, or say no and write what belongs there.')
  expect(read('de', open(number))).toStartWith('Etwas im Text ist vielleicht erfunden The letter nennt „0800 123 4567“, und der Agent hat das nirgends gelesen.')
  expect(read('en', open({ kind: 'gap', path: ['text'], written: '[Name]' }, number))).toStartWith('The text is not finished')
  expect(read('en', { ...open(number), agent: null })).toEndWith('nowhere. Say yes only when you know that it is right.')
})

test('somebody who may be addressed in the wrong way', () => {
  const wrong = { kind: 'salutation' as const, path: ['text'], written: 'Herr Kim', read: 'gender: female' }
  expect(read('en', open(wrong))).toBe('Somebody may be addressed in the wrong way The letter says “Herr Kim”, and the agent has read “gender: female”. Say yes only when you know that it is right. Otherwise change the text, or say no and write what belongs there.')
  expect(read('de', open({ kind: 'salutation', path: ['text'], written: 'Herr Kim' }))).toStartWith('Jemand wird vielleicht falsch angeredet The letter sagt „Herr Kim“, und nichts, was der Agent gelesen hat, sagt, ob das ein Mann oder eine Frau ist.')
  expect(read('en', open(wrong, { kind: 'nowhere', path: ['text'], written: '0800 123 4567' }))).toStartWith('Something in the text may be made up')
})

test('a word that turns the text around does nothing here', () => {
  expect(read('en', open({ kind: 'gap', path: ['text'], written: '[\u202eemaN]' }))).not.toContain('\u202e')
})

test('an address that the agent has read nowhere stands there, with the one that it has read', () => {
  const unread = (...all: Approval['unread']) => ({ ...view, unread: all })
  const of = unread({ path: ['to', '0'], address: 'mara@hil.test', near: ['mara@hill.test', 'mark@hil.test'] }, { path: ['text'], address: 'bo@harbour.test', near: [] })
  expect(read('en', of)).toBe('to › 1: the agent has read this address nowhere “mara@hil.test” stands in nothing that the agent had for this work. It has read mara@hill.test and mark@hil.test. The letter: the agent has read this address nowhere “bo@harbour.test” stands in nothing that the agent had for this work: no document, no email, no message. If it is wrong, what is sent to it reaches somebody else. Look it up before you say yes.')
  expect(read('de', of)).toContain('mara@hill.test und mark@hil.test')
  expect([standsOut(of as never), standsOut(unread() as never)]).toEqual([true, false])
  expect(read('en', unread({ path: ['to'], address: 'moc.\u202etset@aram', near: ['\u202emara@hill.test'] }))).not.toContain('\u202e')
})

test('the text with the open place can be changed there, also where its system shows nothing of it', () => {
  const input = { text: 'Dear [Name]', invoiceId: 'INV-3', lines: [{ note: 'For [Name]' }] }
  const of = { agent: 'writer', takesBack: false, input, shows: null, unfinished: [{ kind: 'gap', path: ['text'], written: '[Name]', read: null }, { kind: 'gap', path: ['lines', '0', 'note'], written: '[Name]', read: null }] } as Parameters<typeof textsOf>[0]
  expect(textsOf(of)).toEqual(['text'])
  expect([textsOf({ ...of, unfinished: [] }), textsOf({ ...of, agent: null }), textsOf({ ...of, takesBack: true })]).toEqual([[], [], []])
})
