/** What would come of a yes: whoever decides reads the finished text, who gets it and who is left out, in both languages. */
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { LEFT_OUT, SEEN_BY, SHOWN_FACTS } from '@nexgile/agent-spec/shown-before'
import type { Language } from '../../i18n/all.ts'
import '../../i18n/all.ts'
import { timesIn } from '../../runs/times.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { ComesOfIt } from '../pages/ComesOfIt.tsx'
import { WhatChanges } from '../pages/WhatChanges.tsx'
import type { Approval } from '../words.ts'

type Shows = NonNullable<Approval['shows']>
const NOTHING: Shows = { as: null, parts: [], others: [], people: null, records: null, leftOut: [], facts: [] }
const letter = (more: Partial<Shows['parts'][number]> = {}): Shows['parts'][number] => ({ to: 'Kim Example', title: 'Your offer 1182 ends on 29 January', text: 'Dear Kim Example,\nthe prices hold until Friday.', files: [], ...more })

function read(shows: Partial<Shows> | null, { language = 'en', ...more }: { language?: Language } & Partial<Approval> = {}): string {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  const times = timesIn(language, 'Europe/Berlin', '2027-01-01T00:00:00Z', '2027-01-31T00:00:00Z')
  return renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>
      <ComesOfIt area="finance" view={{ shows: shows && { ...NOTHING, ...shows }, files: [], asksFirst: [], ...more }} times={times} />
      {/* its code comes later, and nothing comes later here */}
      {(shows?.rights ?? shows?.versions) && <WhatChanges rights={shows!.rights} versions={shows!.versions} times={times} />}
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
  // what is deleted goes nowhere
  expect(textOf(read({ as: { name: 'Acme lamps', handle: '@acme-lamps' }, parts: [letter({ to: null, title: null, text: 'Our reading lamp is back.' })] }, { asksFirst: ['deletes'] }))).toContain('What it changes It is done as @acme-lamps ')
  // of another person only the name
  expect(read({ parts: [letter({ files: ['file_1'] })] }, { files: [{ ...file, values: 'other_person' }] })).not.toContain('<img')
})

test('the last day of an offer is a day without an hour, and the same one in every place', () => {
  expect(textOf(read({ facts: [{ kind: 'until', value: '2027-04-30' }] }))).toContain('Possible until 30 Apr 2027')
  expect(textOf(read({ facts: [{ kind: 'until', value: '2027-04-30' }] }))).not.toContain(':')
  expect(textOf(read({ facts: [{ kind: 'until', value: '2027-04-30T00:00:00Z' }] }))).toContain('30 Apr 2027, 02:00')
})

test('what a picture shows stands there for people who cannot see it, and that nobody has written it', () => {
  const post = (described?: Array<string | null>, language: Language = 'en') => textOf(read({ parts: [letter({ to: null, title: null, text: 'Back', files: ['file_1'], ...(described && { described }) })], facts: [{ kind: 'until', value: '2027-01-21T13:00:00Z' }] }, { asksFirst: ['public'], language }))
  expect(post(['A lamp on a desk'])).toContain('A lamp on a desk')
  for (const language of ['en', 'de'] as const) {
    const [none, some, untold] = [post([null], language), post(['A lamp'], language), post(undefined, language)]
    expect(new Set([none, some, untold]).size).toBe(3)
    for (const text of [none, some, untold]) expect(text).not.toContain('inbox.comes')
  }
  // the end is a time of the area
  expect(post()).toMatch(/14:00/)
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

test('of an email whose system shows nothing before: what the company has below it, under the title of what goes out', () => {
  const shows = { facts: [{ kind: 'below' as const, value: 'Example GmbH\nMusterstadt, HRB 12345' }] }
  expect(textOf(read(shows))).toMatch(/^What goes out Below the email stands Example GmbH\s+Musterstadt, HRB 12345$/)
  expect(textOf(read(shows, { language: 'de' }))).toMatch(/^Was hinausgeht Unter der E-Mail steht Example GmbH/)
  expect(read(shows)).toContain('whitespace-pre-line')
})

test('who sees it is said in the language of whoever reads, and a name stays as it is', () => {
  const said = (value: string, language: Language = 'en'): string => textOf(read({ facts: [{ kind: 'seen_by', value }] }, { language }))
  for (const value of Object.values(SEEN_BY)) {
    expect(said(value)).toContain(`Seen by ${value}`)
    expect(said(value, 'de')).toMatch(/Sichtbar für (?:Alle|Ihre|Die|Nur|Niemand)/)
    // only there: a page can have this name
    expect(textOf(read({ facts: [{ kind: 'stands_in', value }] }, { language: 'de' }))).toContain(value)
  }
  for (const name of ['Office', 'Alle Mitarbeitenden', 'toString', 'inbox.comes.seen.nobody']) expect(said(name, 'de')).toContain(`Sichtbar für ${name}`)
})

test('nothing in a text from outside hides', () => {
  expect(read({ parts: [letter({ title: 'a\u202eb', text: '<b>x</b>' })], leftOut: [{ name: 'a\u202eb', why: 'twice' }] })).toMatch(/a\[U\+202E\]b.*&lt;b&gt;x&lt;\/b&gt;.*a\[U\+202E\]b/s)
})

const POLICY = letter({ to: null, title: 'Travel policy.docx', text: null })
test('of an older version: which one people see now, which one they will see, and that nothing is lost', () => {
  const versions = [{ version: '5.0', by: 'Mia Member', at: '2027-01-12T09:00:00Z', comment: 'New limits', isNow: true }, { version: '4.0', by: 'Eddie Editor', at: '2027-01-08T09:00:00Z', comment: null, isNow: false }]
  const text = textOf(read({ parts: [POLICY], versions, facts: [{ kind: 'keeps', value: '5.0' }, { kind: 'stands_in', value: 'https://x.test' }] }))
  for (const words of ['What it changes', 'Travel policy.docx', 'Version By When Comment', '5.0 now', 'Mia Member', 'New limits', '4.0', 'Eddie Editor', 'Version 5.0 stays in the history', 'Stands in']) expect(text).toContain(words)
  expect(text).not.toContain('Stays in the history')
  const german = textOf(read({ parts: [POLICY], versions, facts: [{ kind: 'keeps', value: '5.0' }] }, { language: 'de' }))
  for (const words of ['Version Von Wann Kommentar 5.0 jetzt', 'Version 5.0 bleibt im Versionsverlauf']) expect(german).toContain(words)
})

test('of rights: who may do what before and after, everybody for whom something changes at once', () => {
  const row = (who: string, before: string | null, after: string | null, about: string | null = null) => ({ who, about, before, after })
  const rows = [row('Everybody in the company', 'read', null), row('Auditors', null, 'Approve', 'Lee, Kim'), ...Array.from({ length: 20 }, (_, at) => row(`Team ${at + 1}.`, 'change', 'change')), row('Olivia Owner', 'own', 'own')]
  const text = textOf(read({ parts: [POLICY], rights: { rows, more: 3, moreChanges: 0 } }))
  for (const words of ['What it changes', 'Who Before After', 'Everybody in the company Before: may read After: nothing', 'Auditors Lee, Kim Before: nothing After: Approve', 'Team 8. Before: may change After: may change', 'Show all 23', 'And 3 more who do not stand here. A right changes for 0 of them.']) expect(text).toContain(words)
  expect(text).not.toContain('Team 9.')
  const many = textOf(read({ parts: [POLICY], rights: { rows: rows.map((one) => ({ ...one, after: null })), more: 0, moreChanges: 0 } }, { language: 'de' }))
  expect(many).toMatch(/Wer Vorher Nachher .*Team 20\..*Olivia Owner Vorher: darf alles Nachher: nichts/)
  expect(many).not.toContain('Alle 23')
})

test('of rights: a line that is no single person says so, and a closed page above stands beside it', () => {
  const rows = [['Sales', 'everybody', 'read', null], ['Olivia Owner', 'us', null, 'change'], ['Finance', 'group', null, 'read']].map(([who, standsFor, before, after]) => ({ who: who!, about: null, standsFor: standsFor as 'us', before: before!, after: after! }))
  const shown: Partial<Shows> = { parts: [POLICY], rights: { rows, more: 0, moreChanges: 3 }, facts: [{ kind: 'closed_above', value: 'Contracts' }] }
  for (const words of ['Everybody who may open Sales Before: may read After: nothing', 'Olivia Owner', 'Finance', 'Contracts']) expect(textOf(read(shown))).toContain(words)
  expect(textOf(read(shown))).not.toMatch(/undefined|closed_above/)
  expect(textOf(read(shown, { language: 'de' }))).toContain('Alle, die Sales öffnen dürfen')
})

test('what goes into the bin does not "go out"', () => {
  expect(textOf(read({ parts: [letter({ to: null, title: 'Approvals', text: 'Title\nAmount' })], records: 2 }, { asksFirst: ['deletes'] }))).toMatch(/^What it changes .*Approvals.*Changes 2 records/)
})

test('words that take the place of others: both stand there with a heading, all of them below each other, and it does not "go out"', () => {
  const change = (nth: number, more: Partial<Shows['parts'][number]> = {}) => letter({ to: null, title: null, before: `The price ${nth} is 100 EUR.`, text: `The price ${nth} is 120 EUR.`, ...more })
  const html = read({ parts: [change(1), change(2, { text: '' }), change(3, { before: '', title: 'Amount' })], facts: [{ kind: 'stands_in', value: 'Offer' }] })
  expect(textOf(html)).toMatch(/^What it changes .*As it is now The price 1 is 100 EUR\. As it will be then The price 1 is 120 EUR\. As it is now The price 2 is 100 EUR\. As it will be then Nothing Amount As it is now Nothing As it will be then The price 3 is 120 EUR\./)
  expect(textOf(html)).not.toMatch(/What goes out|1 of 3|The next one/)
  expect(textOf(read({ parts: [change(1)] }, { language: 'de' }))).toStartWith('Was sich dadurch ändert')
  expect(textOf(read({ parts: [change(1)] }, { language: 'de' }))).toMatch(/So steht es jetzt da The price 1 is 100 EUR\. So steht es danach da The price 1 is 120 EUR\./)
  // two more than ten need no button
  expect(textOf(read({ parts: Array.from({ length: 12 }, (_, at) => change(at + 1)) }))).toMatch(/The price 12 is 120/)
  const many = textOf(read({ parts: Array.from({ length: 30 }, (_, at) => change(at + 1)), others: ['The price 31', 'The price 32'] }))
  expect(many).toMatch(/The price 10 is 120 EUR\. Show all 32/)
  expect(many).not.toMatch(/The price 11|The price 31/)
  // so long that not even the second one is whole
  expect(textOf(read({ parts: [change(1)], others: ['The price 2'] }))).toMatch(/These are not shown as a whole here\..* The price 2$|These are not shown as a whole here\..* The price 2 /)
})

test('in changed words nothing hides, and signs that turn the text around are written out', () => {
  const html = read({ parts: [letter({ to: null, title: null, before: '<b>1</b>', text: 'a\u202Eb' })] })
  expect(html).toContain('&lt;b&gt;1&lt;/b&gt;')
  expect(html).not.toContain('\u202E')
})
