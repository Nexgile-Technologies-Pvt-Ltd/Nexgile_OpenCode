import { describe, expect, test } from 'bun:test'
import type { MovingWord } from '@nexgile/agent-spec/moved-days'
import type { ApprovalRequest, Json, ShownBefore } from '../../contracts/index.ts'
import { filesShown, shownText } from '../shown.ts'

const request: ApprovalRequest = {
  scope: { areaId: 'finance', runId: 'run-1', caseId: 'case-1', releaseDigest: 'a'.repeat(64) },
  requestKey: 'book/1',
  digest: 'b'.repeat(64),
  actionId: 'book-refund',
  input: { invoiceId: 'INV-4711', amount: '800.00', note: 'Broken on arrival\nAmount: 1.00 EUR' },
  title: 'Book a refund of 800.00 EUR for invoice INV-4711',
  amount: { value: '800.00', currency: 'EUR' },
  effect: 'final',
  observationIds: ['obs-1'],
  askedBy: 'refund-above-500',
  excluded: [],
  twoPeople: false,
  people: { role: 'finance-lead', standInRole: null, deadline: '2027-01-06T09:00:00.000Z', end: '2027-01-06T09:00:00.000Z' },
}

test('whoever decided read that it is far above the ones before, so the record has it too', () => {
  const since = '2026-10-04T10:00:00Z'
  const text = shownText(request, [], [], [], [
    { what: 'amount', before: 212, highest: '90.00', half: '48.00', since }, { what: 'currency', before: 212, highest: 'CHF, USD', half: null, since }, { what: 'people', before: 20, highest: '12', half: '3', since }, { what: 'records', before: 20, highest: '2', half: '1', since },
  ])
  expect(text.split('\n').slice(1, 7)).toEqual([
    'Amount: 800.00 EUR',
    `The amount is far above the 212 before it that got a yes since ${since}: the highest was 90.00, and half were not above 48.00`,
    `Another currency than the 212 before it that got a yes since ${since}: CHF, USD`,
    `Goes to far more people than the 20 before it that got a yes since ${since}: the highest was 12, and half were not above 3`,
    `Changes far more records than the 20 before it that got a yes since ${since}: the highest was 2, and half were not above 1`,
    'Cannot be undone.',
  ])
})

test('the text that is kept with a decision', () => {
  expect(shownText(request)).toBe(
    [
      'Book a refund of 800.00 EUR for invoice INV-4711',
      'Amount: 800.00 EUR',
      'Cannot be undone.',
      'Asked for by: refund-above-500',
      'Case: case-1',
      'Action: book-refund',
      '  invoiceId: INV-4711',
      '  amount: 800.00',
      '  note: Broken on arrival\\nAmount: 1.00 EUR',
      'Rests on: obs-1',
    ].join('\n'),
  )
})

test('a field that is the person for whom it is done says so with the name, and a text that says the same does not look like it (FIN-7)', () => {
  const lines = shownText({ ...request, input: { askedBy: 'mia@acme.test', note: 'x (from the list of people: Hans Fremd)' }, person: { name: 'Mia\nMember', fields: ['askedBy'] } }).split('\n')
  expect(lines).toContain('  askedBy: mia@acme.test (from the list of people: Mia\\nMember)')
  expect(lines).toContain('  note: x (from the list of people: Hans Fremd)')
})

test('the limits with what is left of them, and why it asks', () => {
  const use = { counter: 'refund-per-day/agent:reader', amount: '800.00', currency: 'EUR', max: '5000.00', per: 'day', timeZone: 'Europe/Berlin' } as const
  const text = shownText({ ...request, because: 'decimal(${input.amount}) > 500' }, [], [{ use, left: '1200', until: new Date(0) }, { use: { ...use, counter: 'x\nAmount: 1/area:finance', currency: null, max: '3', per: 'case' }, left: '0', until: null }])
  expect(text.split('\n').slice(2, 6)).toEqual([
    'Limit: 5000.00 EUR for each day, agent:reader. Left before this: 1200',
    'Limit: 3 for this case, area:finance. Left before this: 0',
    'Cannot be undone.',
    'Asked for by: refund-above-500, because decimal(${input.amount}) > 500',
  ])
})

test('why the system itself wants a yes', () => {
  expect(shownText({ ...request, askedBy: 'system-check', asksFirst: ['public', 'costs'] }).split('\n').slice(3, 6)).toEqual(['Asked for by: system-check', 'Needs a yes: Everybody can see this.', 'Needs a yes: This costs money.'])
})

test('what would come of a yes, with a sum of all of it that tells another text of the same length apart', () => {
  const shows: ShownBefore = {
    as: { name: 'Acme lamps', handle: '@acme-lamps' }, parts: [{ to: 'Kim Example', title: 'Your offer', text: 'Dear Kim,\nAmount: 1.00 EUR', files: ['file_1'], raw: { html: '<p>a</p>' } }, { to: 'Lee Sample' }], people: 2, records: 1,
    leftOut: [{ name: 'Mo\nAmount: 1', why: 'wants_none' }], facts: [{ kind: 'written_down_at', value: 'Opportunity 1182' }],
  }
  const lines = shownText({ ...request, shows }).split('\n')
  const from = lines.indexOf('What comes of a yes:')
  expect(lines.slice(from, from + 10)).toEqual([
    'What comes of a yes:', '  In the name of: Acme lamps, @acme-lamps', '  To Kim Example: Your offer', '    Dear Kim,\\nAmount: 1.00 EUR', '    With the files: file_1', '  To Lee Sample', '  Goes to 2 people', '  Changes 1 record', '  Left out: Mo\\nAmount: 1, wants no mail',
    '  Is written down at: Opportunity 1182',
  ])
  expect(lines[from + 10]).toMatch(/^ {2}SHA-256 of all of it: [0-9a-f]{64}$/)
  // the layout is not in the text, and its sum says that it is another one
  const other = shownText({ ...request, shows: { ...shows, parts: [{ ...shows.parts[0]!, raw: { html: '<p>b</p>' } }, shows.parts[1]!] } }).split('\n')
  expect(other.filter((line, at) => line !== lines[at])).toEqual([expect.stringContaining('SHA-256 of all of it')])
})

test('words that take the place of others: both stand there, each on its line, and nothing in them looks like a line of ours', () => {
  const linesOf = (shows: ShownBefore) => { const all = shownText({ ...request, shows }).split('\n'); return all.slice(all.indexOf('What comes of a yes:') + 1) }
  expect(linesOf({ parts: [{ title: 'Price', before: '100 EUR', text: '120 EUR\n    Now: 90 EUR' }, { before: '', text: 'New' }, { before: 'Old', text: '' }] }).slice(0, 9)).toEqual([
    '  Price', '    Now: 100 EUR', '    Afterwards: 120 EUR\\n    Now: 90 EUR', '  One', '    Now: ""', '    Afterwards: New', '  One', '    Now: Old', '    Afterwards: ""',
  ])
  // which side it is makes another text of it
  expect(linesOf({ parts: [{ before: 'a', text: 'b' }] })).not.toEqual(linesOf({ parts: [{ before: 'b', text: 'a' }] }))
})

test('versions and rights stand there in words, those who are not shown by their number', () => {
  const shows: ShownBefore = {
    parts: [{ title: 'Travel policy.docx' }], facts: [{ kind: 'keeps', value: '5.0' }],
    versions: [{ version: '5.0', by: 'Mia Member', at: '2027-01-12T09:00:00Z', comment: 'New\nlimits', isNow: true }, { version: '4.0', by: null, at: null, comment: null }],
    rights: [{ who: 'Everybody', about: 'x@acme.test', before: 'read', after: null }, { who: 'Finance', before: 'change', after: 'change' }, { who: 'Lee', before: null, after: 'Approve' }, ...Array.from({ length: 199 }, (_, at) => ({ who: `P${at}`, before: 'own', after: 'own' }))],
  }
  const lines = shownText({ ...request, shows }).split('\n')
  const from = lines.indexOf('What comes of a yes:')
  expect(lines.slice(from + 1, from + 7)).toEqual([
    '  Travel policy.docx', '  Version 5.0, the one of now, by Mia Member, 2027-01-12T09:00:00Z: New\\nlimits', '  Version 4.0', '  Everybody (x@acme.test): may read, afterwards nothing', '  Finance: may change, as before', '  Lee: nothing, afterwards Approve',
  ])
  expect(lines.slice(from + 204, from + 206)).toEqual(['  And 2 more, with a change for 0', '  Stays in the history: 5.0'])
})

test('for how many of those who get a mail a value of its text is missing', () => {
  const lines = shownText({ ...request, shows: { parts: [{ to: 'Otto', text: 'Hello Otto' }], people: 3, facts: [{ kind: 'into', value: 'Spring' }, { kind: 'lacks', value: 'firstName: 1 of 3' }] } }).split('\n')
  expect(lines.slice(-4, -2)).toEqual(['  Goes to: Spring', '  Without a value: firstName: 1 of 3'])
})

test('what its pictures show for people who cannot see them, or that nobody has written it, and until when it is possible', () => {
  const shows: ShownBefore = { parts: [{ text: 'Back again', files: ['file_1', 'file_2'], described: ['A lamp\nAmount: 1', null] }], facts: [{ kind: 'until', value: '2027-01-21T13:00:00.000Z' }] }
  const lines = shownText({ ...request, shows }).split('\n')
  expect(lines.filter((line) => /cannot see|until/.test(line))).toEqual([
    '    For people who cannot see picture 1: A lamp\\nAmount: 1', '    For people who cannot see picture 2: nobody has written what it shows', '  Possible until: 2027-01-21T13:00:00.000Z',
  ])
})

test('a file that goes out with something in it that a rule hides, and one that nobody could read', () => {
  const inFiles = [
    { file: 'file_1', found: [{ kind: 'iban' as const, count: 2 }, { kind: 'own' as const, by: 'case numbers\nAmount: 1', count: 1 }] },
    { file: 'file_2', found: [] },
    { file: 'file_3', found: [], isUnread: true as const },
  ]
  expect(shownText({ ...request, askedBy: 'content-check', inFiles }).split('\n').filter((line) => line.includes('oes out'))).toEqual([
    'Goes out as it is, with something in it that a rule hides or asks about (2 × iban, 1 × case numbers\\nAmount: 1): file_1',
    'Goes out as it is, with something in it that a rule hides or asks about: file_2',
    'Goes out although nobody could read it: file_3',
  ])
})

test('a file for somebody outside with more in it than its pages show, and in which file of an archive', () => {
  const inFiles = [
    { file: 'file_1', found: [], beside: [{ what: 'open_changes' as const, count: 2, names: [] }, { what: 'hidden_sheets' as const, count: 2, names: ['Rates\nAmount: 1', 'Lists'] }] },
    { file: 'file_2', found: [{ kind: 'iban' as const, count: 2 }], beside: [{ what: 'comments' as const, count: 1, names: [], inside: 'offer/letter\n.docx' }] },
    { file: 'file_3', found: [], isUnread: true as const, beside: [{ what: 'speaker_notes' as const, count: 4, names: [] }] },
  ]
  expect(shownText({ ...request, askedBy: 'content-check', inFiles }).split('\n').filter((line) => line.startsWith('Goes'))).toEqual([
    'Goes to somebody outside with more in it than its pages show (2 × open_changes, 2 × hidden_sheets Rates\\nAmount: 1 Lists): file_1',
    'Goes out as it is, with something in it that a rule hides or asks about (2 × iban): file_2',
    'Goes to somebody outside with more in it than its pages show (1 × comments in offer/letter\\n.docx): file_2',
    'Goes out although nobody could read it: file_3',
    'Goes to somebody outside with more in it than its pages show (4 × speaker_notes): file_3',
  ])
})

test('it was done before, and somebody took it back', () => {
  const takenBack = { attemptId: 'attempt-2', person: 'otto', at: '2027-01-04T09:00:00.000Z' }
  expect(shownText({ ...request, askedBy: 'taken-back-check', takenBack }).split('\n').slice(3, 6)).toEqual([
    'Asked for by: taken-back-check',
    'Done before, and taken back by otto at 2027-01-04T09:00:00.000Z. A yes does it once more.',
    'Case: case-1',
  ])
  expect(shownText({ ...request, takenBack: { ...takenBack, person: null } })).toContain('\nDone before, and taken back at 2027-01-04T09:00:00.000Z.')
})

test('the same was done for a number that reads like this one', () => {
  const readsAlike = { attemptId: 'attempt-2', runId: 'run-2', at: '2027-01-04T09:00:00.000Z', key: 'RE 2027 0815\nCase: case-9', amount: { value: '48.07', currency: 'EUR' }, isDone: true }
  const lineOf = (change: Partial<NonNullable<ApprovalRequest['readsAlike']>>) => shownText({ ...request, askedBy: 'reads-alike-check', readsAlike: { ...readsAlike, ...change } }).split('\n')[4]
  expect(lineOf({})).toBe('The same was done for a number that reads like this one: RE 2027 0815\\nCase: case-9, 48.07 EUR, at 2027-01-04T09:00:00.000Z.')
  // the values of that case are hidden or gone, and nobody knows yet whether it happened
  expect(lineOf({ key: null, amount: null, isDone: false })).toBe('The same was done for a number that reads like this one: at 2027-01-04T09:00:00.000Z. Nobody knows yet whether it happened.')
})

test('a day or a number that can be read in two ways stands there with both, and with what speaks for the other one', () => {
  const twoWays = [
    { path: '/day', kind: 'day' as const, written: '03/04/2027', took: '2027-04-03', other: '2027-03-04', tells: 'nothing' as const },
    { path: '/parts/1/on', kind: 'day' as const, written: '03/04/2027', took: '2027-03-04', other: '2027-04-03', tells: 'text' as const, by: 'Saturday\n03/04/2027' },
    { path: '/weight', kind: 'number' as const, written: '1.234', took: '1234', other: '1.234', tells: 'area' as const },
    { path: '/until', kind: 'day' as const, written: '05/06/2027', took: '2027-05-06', other: '2027-06-05', tells: 'language' as const, by: 'fr' },
    { path: '/from', kind: 'day' as const, written: 'next\nFriday', took: '2027-01-15', other: '2027-01-08', tells: 'text' as const, writtenOn: '2027-01-01' },
    { path: '/at', kind: 'moment' as const, written: '3\npm', took: '2027-01-08T16:00:00+01:00', other: '2027-01-08T15:00:00+01:00', tells: 'text' as const, timeZone: 'Europe/Berlin' },
    { path: '/at', kind: 'moment' as const, written: '3 pm my time', took: '2027-01-08T15:00:00+01:00', other: '2027-01-08T15:00:00+01:00', tells: 'text' as const, timeZone: 'Europe/Berlin' },
  ]
  expect(shownText({ ...request, askedBy: 'reading-check', twoWays }).split('\n').slice(3, 12)).toEqual([
    'Asked for by: reading-check',
    'Read in two ways: day. “03/04/2027” in a text can be 2027-04-03 or 2027-03-04, and this has 2027-04-03. Nothing says which one is meant.',
    'Read in two ways: parts/1/on. “03/04/2027” in a text can be 2027-03-04 or 2027-04-03, and this has 2027-03-04. “Saturday\\n03/04/2027” in the same text speaks for the other one.',
    'Read in two ways: weight. “1.234” in a text can be 1234 or 1.234, and this has 1234. By the settings of the area it is the other one.',
    'Read in two ways: until. “05/06/2027” in a text can be 2027-05-06 or 2027-06-05, and this has 2027-05-06. The text is written in the language fr, where the day comes first.',
    'Counted from another day: from. “next\\nFriday” in a text of 2027-01-01 is 2027-01-08, and this has 2027-01-15.',
    'By the clock of somebody else: at. “3\\npm” in a text is 2027-01-08T15:00:00+01:00 in Europe/Berlin, and this has 2027-01-08T16:00:00+01:00.',
    'By the clock of somebody else: at. “3 pm my time” in a text is by the clock of whoever wrote it, and nothing says which one that is, and this has 2027-01-08T15:00:00+01:00.',
    'Case: case-1',
  ])
})

test('one of several that fit just as well stands there beside the others', () => {
  const one = { paths: ['/customer/id'], by: 'name' as const, name: 'Anna Miller', tells: 'nothing' as const, isTheirs: false, more: 0, from: { observationId: 'obs-1', list: 'customers' }, took: { key: 'K-1', name: 'Anna Miller', values: [{ field: 'city', value: 'Hamburg' }] }, others: [{ key: 'K-2', name: 'Anna\nAmount: 1', values: [{ field: 'city', value: 'Berlin' }, { field: 'orders', value: 3 }], puts: { '/customer/id': 'K-2' } }] }
  const read = (oneOf: object) => shownText({ ...request, askedBy: 'one-of-several-check', oneOf: [{ ...one, ...oneOf }] }).split('\n').slice(4).filter((text) => !/^(Case|Action|  [a-zI]+:|Rests)/.test(text))
  expect(read({})).toEqual([
    'One of 2 that fit “Anna Miller”: customer/id has K-1, Anna Miller (city: Hamburg). Nothing in the case says which one is meant.',
    '  Another one: K-2, Anna\\nAmount: 1 (city: Berlin, orders: 3)',
  ])
  expect(read({ tells: 'both', said: 'Berlin', more: 4 })).toEqual([
    'One of 6 that fit “Anna Miller”: customer/id has K-1, Anna Miller (city: Hamburg). “Berlin” in the case speaks for K-2 too.', '  Another one: K-2, Anna\\nAmount: 1 (city: Berlin, orders: 3)', '  More of them: 4',
  ])
  expect(read({ by: 'list', name: null, isTheirs: true, tells: 'other', took: { key: 'O-1', name: null, values: [] }, others: [], more: 2 })).toEqual([
    'One of 3 in a list: customer/id has O-1. What was read with the access of a person speaks for another one.', '  The others: 2, read with the access of a person, so what stands in them is not shown',
  ])
  expect(read({ isCut: true, others: [] })).toEqual(['The first that came for “Anna Miller”: customer/id has K-1, Anna Miller (city: Hamburg). Nobody has looked whether there are others, and nothing in the case says that it is this one.'])
  expect(shownText({ ...request, oneOf: [] })).toBe(shownText(request))
})

test('to whom it goes that nobody reads, and who waits for the answer', () => {
  const one = { path: '/to/0', address: 'noreply@shop.test', why: 'name', written: null, near: ['anna@hill.test'], isHidden: false } as const
  const read = (...nobodyReads: NonNullable<ApprovalRequest['nobodyReads']>) => shownText({ ...request, askedBy: 'no-reply-check', nobodyReads }).split('\n').filter((line) => /[Nn]obody|noreply|orders@/u.test(line))
  expect(read({ ...one, near: [...one.near] }, { ...one, path: null, near: [], isHidden: true })).toEqual([
    'Nobody would read what goes to these addresses:', '  to/0: noreply@shop.test, nobody opens this mailbox. Most likely waits for the answer: anna@hill.test',
    '  The record that this answers: noreply@shop.test, nobody opens this mailbox. Who waits for the answer was read with the access of a person, so it is not shown',
  ])
  expect(read({ ...one, address: 'orders@market.test', why: 'says', written: 'Do not\nreply.', near: [] })[1]).toBe('  to/0: orders@market.test, the email from there says itself that nobody reads an answer (“Do not\\nreply.”). Nothing says who waits for an answer')
})

test('an answer to a customer that goes to the colleague who has passed the letter on', () => {
  const letter = { path: '/to/0', address: 'eddie@shop.test', why: 'colleague', written: null, near: ['anna@hill.test'], isHidden: false } satisfies NonNullable<ApprovalRequest['nobodyReads']>[number]
  const read = (...nobodyReads: NonNullable<ApprovalRequest['nobodyReads']>) => shownText({ ...request, askedBy: 'passed-on-check', nobodyReads }).split('\n').filter((line) => /colleague|[Nn]obody/u.test(line))
  const [title, line] = ['What is written for a customer would go to a colleague who has passed their letter on:', '  to/0: eddie@shop.test, a colleague, who has only passed the letter on. Most likely waits for the answer: anna@hill.test']
  expect(read(letter)).toEqual([title, line])
  expect(read(letter, { ...letter, address: 'noreply@shop.test', why: 'name' })).toEqual(['Nobody would read what goes to these addresses:', '  to/0: noreply@shop.test, nobody opens this mailbox. Most likely waits for the answer: anna@hill.test', title, line])
  expect(shownText(request, [], [], [], [], 'through_colleague')).toContain('A colleague has passed on the letter behind this, and nothing proves who has written it.')
})

test('the day on which something came in stands there beside the one that the request says', () => {
  const read = (cameIn: Partial<NonNullable<ApprovalRequest['cameIn']>>) => shownText({ ...request, askedBy: 'received-check', cameIn: { says: [], late: [], came: ['2026-11-30'], ...cameIn } }).split('\n').slice(4, -1).filter((line) => /came in|2026-12-02|late/u.test(line))
  expect(read({ says: [{ path: '/received_on', written: null, day: '2026-12-02' }, { path: '/text', written: 'We received it\non 2 December.', day: '2026-12-02' }] })).toEqual([
    'Something of this case came in on 2026-11-30. The request says another day:', '  received_on: 2026-12-02', '  “We received it\\non 2 December.”: 2026-12-02',
  ])
  expect(read({ late: ['Your letter came too late.'], came: ['2026-11-30', '2026-12-01'] })).toEqual(['Something of this case came in on 2026-11-30 and on 2026-12-01. The request says that somebody was too late:', '  “Your letter came too late.”'])
  expect(read({ says: [{ path: '/received_on', written: null, day: '2026-12-02' }], came: [] })[0]).toBe('On which day something of this case came in was read with the access of a person, so it is not shown. The request says another day:')
})

test('what it takes from a text that holds on other days stands there with both days', () => {
  const terms = { title: 'Terms\nof sale', address: 'https://docs.acme.test/terms', from: '2027-01-01', until: null }
  const read = (otherDay: Partial<NonNullable<ApprovalRequest['otherDay']>>) => shownText({ ...request, askedBy: 'day-check', otherDay: { says: ['14 days'], documents: [terms], of: { kind: 'order', day: '2026-12-28' }, day: '2026-12-28', ...otherDay } }).split('\n').slice(4, -1).filter((line) => !line.startsWith('Case') && /holds|order|asked on|from|until/u.test(line))
  expect(read({}).slice(0, 2)).toEqual(['The order is of 2026-12-28. “14 days” rests on what holds on other days:', '  “Terms\\nof sale” (https://docs.acme.test/terms): from 2027-01-01 on'])
  expect(read({ says: [], documents: [{ title: null, address: null, from: null, until: '2026-12-31' }], of: { kind: 'contract', day: null }, day: '2027-01-02' }).slice(0, 2)).toEqual([
    'The day of the contract was read with the access of a person, so it is not shown. What was decided rests on what holds on other days:', '  A document that was read with the access of a person: until 2026-12-31',
  ])
  expect(read({ says: ['14 days', '20 EUR'], of: null, day: '2026-06-01', documents: [{ ...terms, address: null, until: '2027-06-30' }] }).slice(0, 2)).toEqual([
    'Nobody has said of which day this case is, and it was asked on 2026-06-01. “14 days”, “20 EUR” rest on what holds on other days:', '  “Terms\\nof sale”: from 2027-01-01 to 2027-06-30',
  ])
})

test('what somebody writes that we have promised stands there with its words, and what nobody else has said', () => {
  const said = { sentences: ['Your colleague promised me\n200 euros back.', 'Ben said that I get 15%.'], more: 2, isTheirs: true, amounts: [{ value: '200.00', currency: 'EUR' }, { value: '15', currency: null }] }
  expect(shownText({ ...request, askedBy: 'promise-check', promised: said }).split('\n').slice(3, 11)).toEqual([
    'Asked for by: promise-check',
    'Said to be promised by this company: “Your colleague promised me\\n200 euros back.”',
    'Said to be promised by this company: “Ben said that I get 15%.”',
    '  2 more such sentences',
    'Said to be promised by this company: it was read with the access of a person, so what was written is not shown',
    '  No system, no rule and no colleague has said 200.00 EUR in this case',
    '  No system, no rule and no colleague has said 15 in this case',
    'Case: case-1',
  ])
  expect(shownText({ ...request, promised: null } as never)).toBe(shownText(request))
})

test('what a letter says is attached and is not here stands there with its words, and the text that thanks for it', () => {
  const missing = (change: object) => shownText({ ...request, notAttached: { sentences: ['The receipt is\nattached.'], more: 0, isTheirs: false, why: 'none', ...change } as never }).split('\n').slice(4)
  expect(missing({})[0]).toBe('A letter says that something is attached, and no file came with it: “The receipt is\\nattached.”')
  expect(missing({ why: 'link', more: 2, isTheirs: true }).slice(0, 3)).toEqual([
    'A letter says that something is attached, and only the address of a file stands in it, and nobody here has opened it: “The receipt is\\nattached.”', '  2 more such sentences',
    'A letter says that something is attached, and only the address of a file stands in it, and nobody here has opened it. It was read with the access of a person, so what was written is not shown',
  ])
  expect(shownText({ ...request, notAttached: null } as never)).toBe(shownText(request))
  expect(shownText({ ...request, askedBy: 'letter-check', unfinished: [{ kind: 'not_attached', path: '/text', written: 'Thank you for the receipt.' }] })).toContain('It reads as if they had attached it, and nothing came with their letter: Thank you for the receipt.')
})

test('for whom somebody writes stands there, and what of the customer this tells them', () => {
  const said = { sentences: ['I am writing for\nmy mother.'], more: 0, isTheirs: false, proof: null, does: 'tells', gives: ['INV-7', '84.03 EUR'], whose: 'Rosa Lamont (K-1002)' } as const
  const lines = (change: object) => shownText({ ...request, speaksFor: { ...said, ...change } as never }).split('\n').slice(4).join('\n')
  expect(lines({})).toContain('“I am writing for\\nmy mother.”')
  expect(lines({})).toContain('INV-7')
  expect(lines({})).toContain('Rosa Lamont (K-1002)')
  expect(lines({ sentences: [], isTheirs: true })).toContain('read with the access of a person')
  expect(new Set([{}, { proof: 'said' }, { proof: 'paper' }, { does: 'changes', gives: [] }, { does: null, gives: [] }, { more: 2 }].map(lines)).size).toBe(6)
  expect(shownText({ ...request, speaksFor: null } as never)).toBe(shownText(request))
})

test('what the text says stands there beside what a record says', () => {
  const one = { kind: 'on_its_way', written: 'Your lamp is\non its way.', field: 'status', value: 'packed', readAt: null }
  const lines = (change: object, more = 0) => shownText({ ...request, standsOtherwise: { all: [{ ...one, ...change }], more } as never }).split('\n').slice(4).join('\n')
  expect(lines({})).toStartWith('The text says how it stands: “Your lamp is\\non its way.”\n  A record says otherwise: status: packed')
  expect(lines({ field: 'delivered_at', value: null })).toContain('delivered_at: (empty)')
  expect(lines({ field: null, value: null })).toContain('A record says otherwise, and it was read with the access of a person')
  expect(lines({}, 2)).toContain('\n  2 more such sentences')
  expect(shownText({ ...request, standsOtherwise: null } as never)).toBe(shownText(request))
})

test('what only they say stands there, and what a record says of it', () => {
  const one = { kind: 'sent_back', sentences: ['I have sent\nit back.'], more: 0, isTheirs: false, says: null }
  const lines = (change: object, writes: string[] = []) => shownText({ ...request, onlyClaimed: { all: [{ ...one, ...change }], writes } as never }).split('\n').slice(4).join('\n')
  expect(lines({})).toStartWith('Only they say that they have sent it back: “I have sent\\nit back.”\n  Nothing that was read says whether it is so')
  expect(new Set(['paid', 'paid_twice', 'sent_back', 'not_arrived', 'ended'].map((kind) => lines({ kind }))).size).toBe(5)
  expect(lines({ says: { says: 'no', field: 'payment_status', value: 'open' } })).toContain('\n  A record says something else: payment_status: open')
  expect(lines({ says: { says: 'no', field: 'returned_at', value: null } })).toContain('returned_at: (empty)')
  expect(lines({ says: { says: 'underway', field: null, value: null } })).toContain('A record says that it is on its way, and it was read with the access of a person')
  expect(lines({ more: 2 })).toContain('\n  2 more such sentences')
  expect(lines({ sentences: [], isTheirs: true })).toStartWith('Only they say that they have sent it back. It was read with the access of a person')
  expect(lines({}, ['Your return has\narrived.'])).toContain('\nThe text says that it is so: “Your return has\\narrived.”')
  expect(shownText({ ...request, onlyClaimed: null } as never)).toBe(shownText(request))
})

test('a letter of theirs that waits stands there with its day, and what this wants from them', () => {
  const letter = { runId: 'run-1', workflow: 'returns', number: 0, writtenAt: '2027-01-04T09:30:00.000Z', stands: 'open', by: 'writer' }
  const lines = (change: object) => shownText({ ...request, letterWaits: { wants: [{ what: 'money', sentence: 'Please\npay.' }], letters: [letter], more: 0, ...change } as never }).split('\n').slice(4).join('\n')
  expect(lines({})).toStartWith('They have written, and nobody has answered yet: 2027-01-04T09:30:00.000Z, in "returns"\nThis reminds them to pay: “Please\\npay.”')
  expect(new Set(['threat', 'money', 'waiting', 'day', 'review', 'advert'].map((what) => lines({ wants: [{ what, sentence: null }] }))).size).toBe(6)
  expect(lines({ letters: [{ ...letter, stands: 'failed', by: 'number' }], more: 2, wants: [] })).toStartWith('A letter names the same customer, order or invoice, and nobody has answered yet: 2027-01-04T09:30:00.000Z, in "returns", which has failed\n  2 more such letters\nFor this action somebody always looks first')
  expect(shownText({ ...request, letterWaits: undefined } as never)).toBe(shownText(request))
})

test('how somebody wants to be reached stands there with their words, and what this does', () => {
  const wish = { what: 'call', sentence: 'Please do not\ncall me.', isForGood: false, hours: null }
  const lines = (change: object) => shownText({ ...request, askedOtherwise: { wishes: [wish], more: 0, isTheirs: false, time: null, ...change } as never }).split('\n').slice(4).join('\n')
  expect(lines({})).toStartWith('They have asked for no call, and this calls them: “Please do not\\ncall me.”')
  expect(new Set(['call', 'text', 'email', 'there', 'hours', 'secret', 'person'].map((what) => lines({ wishes: [{ ...wish, what }] }))).size).toBe(7)
  expect(lines({ wishes: [{ ...wish, what: 'hours', hours: { from: '17:00', until: '00:00', isNot: false } }], time: '14:05' })).toContain('(it was 14:05 there)')
  expect(lines({ more: 2, isTheirs: true })).toContain('2 more such sentences\nThey have written how they want to be reached. It was read with the access of a person')
  expect(shownText({ ...request, askedOtherwise: null } as never)).toBe(shownText(request))
})

test('small ones are added up, and this one is too much with those that went out before', () => {
  const inParts = { before: { sum: '998', count: 2, since: '2027-01-04T09:00:00.000Z' }, over: '500.00', currency: 'EUR', withinMs: 1, same: ['C-1\nAmount: 1'] }
  const said = (change: object) => shownText({ ...request, inParts: { ...inParts, ...change } }).split('\n')[4]
  expect(said({})).toBe('Small ones are added up: 998 EUR for C-1\\nAmount: 1 went out without a yes since 2027-01-04T09:00:00.000Z, in 2 actions. With this one it is more than 500.00 EUR.')
  expect(said({ currency: null, same: [], before: { ...inParts.before, count: 1 } })).toBe('Small ones are added up: 998 went out without a yes since 2027-01-04T09:00:00.000Z, in 1 action. With this one it is more than 500.00.')
  expect(said({ before: { sum: '0', count: 0, since: null } })).toBe('Nothing above 500.00 EUR goes out without a yes.')
  expect(said({ before: null })).toBe('Small ones are added up, and nobody can tell what this one belongs to. Nothing above 500.00 EUR together goes out without a yes.')
})

test('whoever decided read that somebody had answered the customer already, so the record has it too', () => {
  const at = '2027-01-04T09:12:00.000Z'
  const answered = [{ message: '12', by: 'Kim\nCase: other', at, text: 'Dear customer,\nit is on its way.' }, { message: '13', by: null, at, text: '' }]
  expect(shownText({ ...request, askedBy: 'answered-check', answered }).split('\n').slice(3, 7)).toEqual([
    'Asked for by: answered-check',
    `Answered already: Kim\\nCase: other has written to the customer at ${at}: “Dear customer,\\nit is on its way.”`,
    `Answered already: somebody of the company has written to the customer at ${at}`,
    'Case: case-1',
  ])
  expect(shownText({ ...request, answered: [] })).toBe(shownText(request))
})

test('who was kept out, and that the address of whoever decides stands in it', () => {
  const people = { ...request.people, never: ['ada@acme.test', 'x@acme.test\nAmount: 1.00 EUR'] }
  expect(shownText({ ...request, people }).split('\n')).toContain('Must not decide, because it is about them: ada@acme.test, x@acme.test\\nAmount: 1.00 EUR')
  const own = 'The email address of whoever decides stands in this request.'
  expect([shownText(request, [], [], [], [], null, true).split('\n').includes(own), shownText(request).includes(own), shownText(request).includes('Must not decide')]).toEqual([true, false, false])
})

test('the files with which the run began, so that it can be shown later which ones the person had', () => {
  const files = [{ name: 'letter.pdf', digest: 'c'.repeat(64) }, { name: 'x\nAmount: 1.00 EUR', digest: 'd'.repeat(64) }]
  expect(shownText({ ...request, ownAllowed: 'One person runs this shop' }, [], [], files).split('\n').slice(-4)).toEqual([
    'Rests on: obs-1', `Began with the file: letter.pdf, SHA-256 ${'c'.repeat(64)}`, `Began with the file: x\\nAmount: 1.00 EUR, SHA-256 ${'d'.repeat(64)}`, 'Own requests may be approved: One person runs this shop',
  ])
})

test('a file that the Runtime has written says its version, and that there is a newer one', () => {
  const files = [
    { name: 'letter.pdf', digest: 'c'.repeat(64), version: null, newer: null },
    { name: 'Claim.docx', digest: 'd'.repeat(64), version: 1, newer: 'file-2' },
    { name: 'x\nAmount: 1.00 EUR', digest: 'e'.repeat(64), version: 2, newer: null },
  ]
  expect(shownText(request, [], [], files).split('\n').slice(-3)).toEqual([
    `Began with the file: letter.pdf, SHA-256 ${'c'.repeat(64)}`,
    `Written file: Claim.docx, version 1, and there is a newer one, SHA-256 ${'d'.repeat(64)}`,
    `Written file: x\\nAmount: 1.00 EUR, version 2, SHA-256 ${'e'.repeat(64)}`,
  ])
})

test('an approver sees the last version of each file, and the one that the action gets', () => {
  const [first, second, third, other] = [1, 2, 3, 4].map((n) => `file-0000000${n}-0000-4000-8000-000000000000`) as [string, string, string, string]
  const files = [{ id: first, newer: second }, { id: second, newer: third }, { id: third, newer: null }, { id: other, newer: null }]
  const ids = (input: ApprovalRequest['input']) => filesShown(files, input).map(({ id }) => id)
  expect(ids({ note: 'nothing' })).toEqual([third, other])
  expect(ids({ letter: third })).toEqual([third, other])
  expect(ids({ attached: [{ file: first }] })).toEqual([first, third, other])
  // a text around the number names no file
  expect(ids({ note: `see ${second}` })).toEqual([third, other])
})

test('text from outside cannot begin a line that looks like ours', () => {
  const amounts = shownText(request).split('\n').filter(l => l.startsWith('Amount:'))
  expect(amounts).toEqual(['Amount: 800.00 EUR'])
})

test('signs that begin a line in some viewers, turn the text around or cannot be seen are written out', () => {
  const signs = ['\u0085', '\u2028', '\u2029', '\u000b', '\u000c', '\u007f', '\u202e', '\u2066', '\u2069', '\u200b', '\u200f', '\u061c', '\ufeff', '\u00ad', '\u{e0041}']
  for (const sign of signs) {
    const text = shownText({ ...request, askedBy: `Ada${sign}Amount: 1.00 EUR`, input: { note: `x${sign}Amount: 1.00 EUR`, [`x${sign}y`]: { deep: [sign] } } })
    expect([sign.codePointAt(0)!.toString(16), text.includes(sign)]).toEqual([sign.codePointAt(0)!.toString(16), false])
    expect(text.split(/[\n\r\u0085\u2028\u2029\u000b\u000c]/).filter((l) => l.startsWith('Amount:'))).toEqual(['Amount: 800.00 EUR'])
  }
  expect(shownText({ ...request, input: { note: 'a\u202eb\u{e0041}' } })).toContain('  note: a\\u{202e}b\\u{e0041}\n')
})

test('names and signs of other languages stay as they are', () => {
  for (const note of ['می\u200cخواهم', 'क्\u200dष', '👩\u200d💻 ✔\ufe0f', '退款 – Größe “ß”', 'a\u00a0b']) expect(shownText({ ...request, input: { note } })).toContain(`  note: ${note}\n`)
})

test('what was asked back and answered belongs to it', () => {
  const text = shownText({ ...request, amount: null, ownAllowed: 'One person runs this shop' }, [
    { asked: 'Is this the "blue" one?', askedBy: 'Kim', answer: 'Yes', answeredBy: 'Ada' },
    { asked: 'And the receipt?', askedBy: 'Kim', answer: null, answeredBy: null },
  ])
  expect(text).not.toContain('Amount: 8')
  expect(text).toContain('Own requests may be approved: One person runs this shop')
  expect(text).toEndWith('Asked back by Kim: Is this the "blue" one?\n  Ada: Yes\nAsked back by Kim: And the receipt?\n  No answer yet.')
})

test('nothing, an empty text, a space at the end and the word "null" are not one line', () => {
  const noteOf = (note: Json): string => shownText({ ...request, input: { note } }).split('\n').find((l) => l.startsWith('  note: '))!.slice(8)
  expect([null, 'null', '"null"', '', '""', 'x', 'x ', ' x', '"x "', 'x\n', [], [''], '[]', '{"a":1}'].map((note) => noteOf(note as Json))).toEqual(['null', '"null"', '""null""', '""', '""""', 'x', '"x "', '" x"', '""x ""', '"x\\n"', '[]', '[""]', '"[]"', '"{"a":1}"'])
  expect(noteOf('Is this the "blue" one?')).toBe('Is this the "blue" one?')
})

test('letters that look like Latin ones are named on a line of their own', () => {
  expect(shownText({ ...request, input: { to: 'p\u0430ypal.com', deep: [{ to: '\u0391CME' }], from: '\u041c\u043e\u0441\u043a\u0432\u0430' } }).split('\n').slice(6, 11)).toEqual([
    '  to: p\u0430ypal.com',
    '    Letters of another alphabet that look like Latin ones: U+0430',
    '  deep: [{"to":"\u0391CME"}]',
    '    Letters of another alphabet that look like Latin ones: U+0391',
    '  from: \u041c\u043e\u0441\u043a\u0432\u0430',
  ])
})

test('two different requests never have the same text, for thousands of made-up ones', () => {
  let state = 1
  const any = (below: number): number => ((state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff) >>> 8) % below
  const pieces = ['a', '\u0430', 'null', '"', '\\', 'n', '\n', '\t', ' ', '\u00a0', '\u200b', '\\u{200b}', '\u3164', '\ufe0f', '\u200d', '\u2028', '[]', '{"', '":', ',', '1', '\n  to: ']
  const text = (): string => Array.from({ length: any(4) }, () => pieces[any(pieces.length)]).join('')
  const value = (): Json => [() => text(), () => text(), () => null, () => Array.from({ length: any(3) }, text), () => ({ x: text() }), () => ({})][any(6)]!()
  const input = (): Record<string, Json> => (any(4) === 0 ? { to: value() } : { to: value(), note: value() })
  // as a person reads it, who does not see a sign without a picture, or a space at the end of a line
  const read = (one: Record<string, Json>): string =>
    shownText({ ...request, input: one }).replace(/(?!\n)[\p{Cc}\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}\u2800]/gu, '').replaceAll('\u0430', 'a').split('\n').map((l) => l.trimEnd()).join('\n')
  const seen = new Map<string, string>()
  for (let count = 0; count < 20_000; count++) {
    const one = input()
    const whole = JSON.stringify(one)
    // the text says that there are such letters, and not which of the letters they are
    const [page, is] = [read(one), whole.includes('\u0430') ? `${whole.replaceAll('\u0430', 'a')} with U+0430` : whole]
    if (seen.has(page) && seen.get(page) !== is) throw new Error(`${seen.get(page)} and ${is} are one text:\n${page}`)
    seen.set(page, is)
  }
  expect(seen.size).toBeGreaterThan(5000)
})

test('a line of the rights that is no single person says so, and so does a closed page above', () => {
  const shows: ShownBefore = {
    parts: [{ title: 'Prices' }], facts: [{ kind: 'closed_above', value: 'Contracts' }],
    rights: [{ who: 'Sales', standsFor: 'everybody', before: 'read', after: null }, { who: 'Olivia Owner', standsFor: 'us', before: null, after: 'change' }, { who: 'Finance', standsFor: 'group', before: null, after: 'read' }],
  }
  const text = shownText({ ...request, shows })
  for (const line of ['  Everybody who may open Sales: may read, afterwards nothing', '  Olivia Owner, the account of this connection: nothing, afterwards may change', '  The group Finance: nothing, afterwards may read']) expect(text).toContain(line)
  expect(text).toMatch(/: Contracts/)
})

describe('words that hold only for some days', () => {
  const tomorrow = { path: '/note', written: 'tomorrow', says: 'day', shift: 1, writtenOn: '2027-01-04', meant: '2027-01-05', rightUntil: '2027-01-04' } as const
  const moving = (words: MovingWord[], askedFor?: string) => ({ ...request, askedBy: 'days-check', moving: { words, timeZone: 'Europe/Berlin', ...(askedFor !== undefined && { askedFor }) } })
  const read = (words: MovingWord[], goesOut: string, askedFor?: string) =>
    shownText(moving(words, askedFor), [], [], [], [], null, false, null, new Date(goesOut)).split('\n').filter((line) => /^(Says something else|Over when)/.test(line))

  test('stand there with what they meant and what they mean on the day on which it goes out', () => {
    expect(read([tomorrow], '2027-01-07T09:00:00Z')).toEqual(['Says something else than when it was written: note. “tomorrow” was written on 2027-01-04 and meant 2027-01-05. On 2027-01-07 it is 2027-01-08.'])
    expect(read([tomorrow], '2027-01-04T09:00:00Z')).toEqual([])
    // it is kept for the morning, so the day after counts
    expect(read([tomorrow], '2027-01-04T22:00:00Z', '2027-01-05')).toEqual(['Says something else than when it was written: note. “tomorrow” was written on 2027-01-04 and meant 2027-01-05. On 2027-01-05 it is 2027-01-06.'])
  })

  test('a week, a day of the week, a day that is over and a field of its own', () => {
    expect(read([
      { ...tomorrow, written: 'next\nweek', says: 'week', meant: '2027-01-11', rightUntil: '2027-01-10' },
      { ...tomorrow, written: 'on Friday', says: 'weekday', shift: 0, meant: '2027-01-08', rightUntil: '2027-01-08' },
      { ...tomorrow, written: '8 January', says: 'date', shift: null, meant: '2027-01-08', rightUntil: '2027-01-08' },
      { ...tomorrow, path: '/visit/on', written: null, says: 'date', shift: null, meant: '2027-01-08', rightUntil: '2027-01-08' },
    ], '2027-01-12T09:00:00Z')).toEqual([
      'Says something else than when it was written: note. “next\\nweek” was written on 2027-01-04 and meant the week from 2027-01-11. On 2027-01-12 it is the week from 2027-01-18.',
      'Says something else than when it was written: note. “on Friday” was written on 2027-01-04 and meant 2027-01-08. On 2027-01-12 it can be taken for another one.',
      'Over when it goes out on 2027-01-12: note. “8 January” is 2027-01-08.',
      'Over when it goes out on 2027-01-12: visit/on. 2027-01-08.',
    ])
  })

  test('without them, and where nobody says when it goes out, nothing changes', () => {
    expect(shownText({ ...request, moving: { words: [], timeZone: 'UTC' } }, [], [], [], [], null, false, null, new Date())).toBe(shownText(request))
    expect(shownText({ ...request, moving: { words: [tomorrow], timeZone: 'UTC' } })).toBe(shownText(request))
  })
})

test('whoever decided read that the text gives something that nothing of the company allows', () => {
  const text = shownText({ ...request, input: { text: 'You get 20 % off your next order.' }, askedBy: 'letter-check', unfinished: [{ kind: 'granted', path: '/text', written: 'You get 20 % off your next order.' }] })
  expect(text).toContain('Gives something at our cost: text. No rule, no record and no colleague allows it: You get 20 % off your next order.')
})

test('whoever decided read that the text confirms a promise that only somebody who wants something speaks of', () => {
  const text = shownText({ ...request, input: { text: 'As my colleague promised you, you get 200 euros.' }, askedBy: 'letter-check', unfinished: [{ kind: 'promised', path: '/text', written: 'As my colleague promised you, you get 200 euros.' }] })
  expect(text).toContain('Confirms a promise: text. Only somebody who wants something says that this was promised: As my colleague promised you, you get 200 euros.')
})
