/** What would come of a yes: whoever decides reads the finished text, who gets it and who is left out, in both languages. */
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { LEFT_OUT, SHOWN_FACTS } from '@nexgile/agent-spec/shown-before'
import type { Language } from '../../i18n/all.ts'
import '../../i18n/all.ts'
import { timesIn } from '../../runs/times.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { ComesOfIt } from '../pages/ComesOfIt.tsx'
import type { Approval } from '../words.ts'

type Shows = NonNullable<Approval['shows']>
const NOTHING: Shows = { as: null, parts: [], others: [], people: null, records: null, leftOut: [], facts: [] }
const letter = (more: Partial<Shows['parts'][number]> = {}): Shows['parts'][number] => ({ to: 'Kim Example', title: 'Your offer 1182 ends on 29 January', text: 'Dear Kim Example,\nthe prices hold until Friday.', files: [], ...more })

function read(shows: Partial<Shows> | null, { language = 'en', ...more }: { language?: Language } & Partial<Approval> = {}): string {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  return renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>
      <ComesOfIt area="finance" view={{ shows: shows && { ...NOTHING, ...shows }, files: [], asksFirst: [], ...more }} times={timesIn(language, 'Europe/Berlin', '2027-01-01T00:00:00Z', '2027-01-31T00:00:00Z')} />
    </ConsoleProvider>,
  )
}
const textOf = (html: string): string => html.replaceAll(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ').trim()

test('the letter stands there as it will be, with who gets it, who is left out and where it is written down', () => {
  const text = textOf(read({ parts: [letter(), letter({ to: 'Lee Sample' })], people: 2, leftOut: [{ name: 'Mo Muster', why: 'wants_none' }], facts: [{ kind: 'written_down_at', value: 'Opportunity 006-1182' }, { kind: 'at', value: '2027-01-21T08:00:00Z' }] }))
  for (const words of ['What goes out', 'To Kim Example', 'Your offer 1182 ends on 29 January', 'Dear Kim Example, the prices hold until Friday.', '1 of 2', 'Goes to 2 people', 'Left out: 1 person who does not want mail Mo Muster', 'Is written down at Opportunity 006-1182', 'exactly this is done']) expect(text).toContain(words)
  // the time is that of the area
  expect(text).toMatch(/Goes out at .*0?9:00/)
  // the second letter is one press away, and its text does not stand in between
  expect(text).not.toContain('Lee Sample')
})

test('what everybody can see says so first, in the name of the account and with its picture', () => {
  const file = { id: 'file_1', name: 'lamp.png', type: 'image/png', size: 10, values: 'shown' } as unknown as Approval['files'][number]
  const html = read({ as: { name: 'Acme lamps', handle: '@acme-lamps' }, parts: [letter({ to: null, title: null, text: 'Our reading lamp is back.', files: ['file_1', 'gone'] })] }, { asksFirst: ['public'], files: [file] })
  expect(textOf(html)).toMatch(/It goes out as @acme-lamps Public .*A Acme lamps @acme-lamps Our reading lamp is back\. lamp\.png/)
  expect(html).toContain('/files/file_1/pages/1')
  // of another person only the name
  expect(read({ parts: [letter({ files: ['file_1'] })] }, { files: [{ ...file, values: 'other_person' }] })).not.toContain('<img')
})

test('a change of many records is a list of names with a button for the rest', () => {
  const text = textOf(read({ parts: Array.from({ length: 200 }, (_, at) => letter({ to: `Account ${at + 1}.`, title: null, text: null })), records: 200, facts: [{ kind: 'goes_to', value: 'Lee Sample' }] }))
  for (const words of ['What it changes', 'Account 10.', 'Show all 200', 'Changes 200 records', 'Belongs afterwards to Lee Sample']) expect(text).toContain(words)
  expect(text).not.toContain('Account 11.')
  expect(textOf(read({ parts: [letter({ to: 'One', title: null, text: null })], records: 1 }))).toContain('Changes 1 record')
})

test('every reason and every fact has words in both languages, and nothing where a system shows nothing', () => {
  for (const language of ['en', 'de'] as const) {
    for (const count of [1, 2]) for (const why of LEFT_OUT) expect(textOf(read({ leftOut: Array.from({ length: count }, () => ({ name: 'Kim', why })) }, { language }))).not.toContain('inbox.comes')
    for (const kind of SHOWN_FACTS) expect(textOf(read({ facts: [{ kind, value: 'x' }] }, { language }))).not.toContain('inbox.comes')
  }
  expect(textOf(read({ parts: [letter()], people: 2, leftOut: [{ name: 'Mo', why: 'wants_none' }] }, { language: 'de' }))).toMatch(/Was hinausgeht .*Geht an 2 Personen Ausgelassen: 1 Person, die keine E-Mails will Mo/)
  expect(read(null)).toBe('')
})

test('nothing in a text from outside hides', () => {
  expect(read({ parts: [letter({ title: 'a\u202eb', text: '<b>x</b>' })], leftOut: [{ name: 'a\u202eb', why: 'twice' }] })).toMatch(/a\[U\+202E\]b.*&lt;b&gt;x&lt;\/b&gt;.*a\[U\+202E\]b/s)
})
