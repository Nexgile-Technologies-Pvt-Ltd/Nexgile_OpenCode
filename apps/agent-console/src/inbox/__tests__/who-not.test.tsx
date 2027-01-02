/** Who is kept out of a decision, and that it may be about whoever reads this, on the page of an approval, of a question and in a conversation (#2215). */
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Language } from '../../i18n/all.ts'
import '../../i18n/all.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { WhoNot } from '../pages/WhoNot.tsx'

type View = Parameters<typeof WhoNot>[0]['view']

function read(language: Language, view: Partial<View>): string {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  return renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>
      <WhoNot view={{ neverBy: [], state: 'open', you: { may: true }, ...view }} />
    </ConsoleProvider>,
  ).replace(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ').trim()
}
const people = (many: number) => Array.from({ length: many }, (_, at) => `p${at}@acme.test`)

test('one, a few, and many in one line', () => {
  expect([read('en', { neverBy: people(1) }), read('de', { neverBy: people(1) })]).toEqual(['Not asked, because it is about this person: p0@acme.test.', 'Nicht gefragt, weil es um diese Person geht: p0@acme.test.'])
  expect(read('de', { neverBy: people(2) })).toBe('Nicht gefragt, weil es um sie geht: p0@acme.test und p1@acme.test.')
  // six have room, and nobody reads “1 other” in the place of one address
  expect(read('en', { neverBy: people(6) })).toBe('Not asked, because it is about them: p0@acme.test, p1@acme.test, p2@acme.test, p3@acme.test, p4@acme.test, and p5@acme.test.')
  expect(read('en', { neverBy: people(40) })).toContain('p4@acme.test, and 35 others.')
  expect(read('de', { neverBy: people(40) })).toContain('p4@acme.test und 35 weitere.')
})

test('whoever can decide about something with their own address in it reads so, and nobody else', () => {
  expect(read('en', { isAboutYou: true })).toStartWith('This may be about you Your own email address stands in this request.')
  expect(read('de', { isAboutYou: true })).toStartWith('Das kann Sie selbst betreffen Ihre eigene E-Mail-Adresse steht in dieser Anfrage.')
  expect([read('en', { isAboutYou: true, state: 'used' }), read('en', { isAboutYou: true, you: { may: false } }), read('en', {}), read('en', { isAboutYou: false })]).toEqual(['', '', '', ''])
})

test('a character that nobody sees cannot turn the line around', () => {
  expect(read('en', { neverBy: ['mia\u202E@acme.test'] })).not.toContain('\u202E')
})
