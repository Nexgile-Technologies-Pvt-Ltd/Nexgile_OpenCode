/** USE-4 (#2468): what the bot says about a question for a number: each sentence, what stands in none of them, and when a chart is drawn. */
import { describe, expect, test } from 'bun:test'
import type { DataAnswerCard, MapAnswer } from '@nexgile/platform-client'
import { notKnownBefore } from '@nexgile/shared/databases/answer-notes'
import { type AloneWhy, answerShown, askedBack, askLink, chartIn, type DataContent, dataMessage, holdsAnswer, noNumber, noteMessage, type NotWhy, partInWords, type Shown, whyAlone } from '../data/words.ts'

const ID = '01a2cff0-0e42-7729-948c-402626926955'
const card = (over: Partial<DataAnswerCard> = {}): DataAnswerCard => ({
  version: 1, kind: 'number', question: 'Turnover of December?', connection: 'ERP', value: '41870.20', unit: 'EUR', period: '1 to 31 December 2026', dataUntil: null, askedAt: '2027-01-01T08:00:00.000Z', change: null, points: null, why: null,
  statement: 'select 1', tables: ['"sales"."orders"'], bytes: null, usd: null, check: { state: 'same', statement: null, value: null, how: null, because: null }, notes: [], asked: null, checked: null, look: null, ...over,
})
const shown = (over: Partial<Shown> = {}) => ({ id: ID, agent: 'Nexgile', to: 'all' as const, link: 'https://app.test/x', timeZone: 'Europe/Berlin', aside: null, isLess: false, rows: 20, ...over })
const content = (over: Partial<DataContent> = {}): DataContent => ({ personId: ID, to: 'all', roomId: ID, question: 'q', of: null, follows: null, why: null, end: null, ...over })
const points = (values: Array<string | null>, labels = values.map((_, i) => `n${i}`), isCut = false): NonNullable<DataAnswerCard['points']> => ({ labels, series: [{ name: '', values }], isCut })
/** A text without the signs that keep Markdown from reading it: what a person sees. */
const plain = (message: { text: string } | string | null): string => (typeof message === 'string' ? message : message?.text ?? '').replace(/\\([!-/:-@[-`{-~])/g, '$1')
const labelsOf = (message: { buttons?: Array<{ label: string }> } | null) => (message?.buttons ?? []).map(({ label }) => label)

describe('the answer', () => {
  test('never stands for the number of the company when it was counted beside the map', () => {
    expect(plain(answerShown(card({ outsideMap: true }), [], shown()))).toEndWith('Not out of the company map: this was counted with a statement of its own.')
    expect(answerShown(card(), [], shown()).text).not.toContain('Not out of the company map')
  })
  test('calls the days of the week by their names, in the list and in the chart', () => {
    const message = answerShown(card({ kind: 'rows', value: null, points: { ...points(['10', '20', '30'], ['1', '2', '7']), of: 'weekday' } }), [], shown({ rows: 10 }))
    expect(message.text).toContain('- Monday: **')
    expect(JSON.stringify(message)).toContain('["Monday","Tuesday","Sunday"]')
  })
  test('names the time once, also when the question names it already', () => {
    expect(answerShown(card({ question: 'Turnover of December 2026?', period: 'december 2026' }), [], shown()).text).toContain('\nTurnover of December 2026? Out of')
    expect(answerShown(card({ question: 'Turnover of last month?', period: 'December 2026' }), [], shown()).text).toContain('\nTurnover of last month, December 2026? Out of')
  })
  test('has the number, its period, the source, the time in the zone of the organisation, and which part it is', () => {
    const message = answerShown(card(), [{ table: 'sales.orders', column: 'region', values: ['North'] }], shown())
    expect(plain(message)).toBe([
      '**€41,870.20**', 'Turnover of December, 1 to 31 December 2026? Out of **ERP**, 1 Jan 2027, 09:00 (Europe/Berlin).', 'Only what everybody in this channel may see: region North.', 'Counted in two ways, and both say the same.',
    ].join('\n\n'))
    expect(labelsOf(message)).toEqual(['Ask with my rights, only for me', 'Open', 'This is wrong'])
  })

  test('says that it is less without the values when nobody can name them, and nothing when everybody sees all of it', () => {
    expect(answerShown(card({ ownRows: true }), [], shown()).text).toContain('Only what everybody in this channel may see.')
    expect(answerShown(card(), [], shown({ isLess: true })).text).toContain('Only what everybody in this channel may see.')
    const says = answerShown(card({ differs: ['Name: CRM says "*Lind*", and ERP says "Lind & Co". CRM counts.', 'b', 'c', 'd'] }), [], shown()).text
    expect(says).toContain('CRM says "\\*Lind\\*", and ERP says "Lind & Co"\\. CRM counts\\.\nb\nc')
    expect(says).not.toContain('\nd')
    const all = answerShown(card(), [], shown())
    expect([all.text.includes('Only what'), labelsOf(all)]).toEqual([false, ['Open', 'This is wrong']])
    // alone it is what this person sees
    expect(answerShown(card({ ownRows: true }), [{ table: 't', column: 'region', values: ['North', 'South'] }], shown({ to: 'me' })).text).toContain('Only the rows that you may see: region North and South.')
  })

  test('of many values says how many, and of a table that nobody may see a part of says nothing', () => {
    expect(partInWords([{ table: 't', column: 'sales_region', values: ['a', 'b', 'c', 'd', 'e'] }])).toBe('sales region: 5 of them')
    expect(partInWords([{ table: 't', column: 'region', values: ['a'] }, { table: 'u', column: 'region', values: ['a'] }, { table: 'v', column: 'branch', values: ['x', 'y'] }])).toBe('region a and branch x and y')
    expect(partInWords([{ table: 't', column: null, values: null }])).toBeNull()
  })

  test('says it when the source has more rows than came', () => {
    const of = (isCut: boolean) => plain(answerShown(card({ kind: 'rows', value: null, points: { ...points(['10', '20'], ['a', 'b']), isCut } }), [], shown({ rows: 10 })))
    expect([of(true).includes('There are more rows than the 2 of this answer. So do not add these up.'), of(false).includes('more rows')]).toEqual([true, false])
  })

  test('calls nobody and leads nowhere, whatever a source is called', () => {
    const bad = '[press](https://evil.example) <!here> **bold**'
    const message = answerShown(card({ question: bad, connection: bad, period: bad, unit: bad, kind: 'rows', value: null, points: points(['1', '2'], [bad, 'b']) }), [{ table: 't', column: bad, values: [bad] }], shown())
    expect(message.text).not.toContain('](https://evil.example)')
    expect(message.text).not.toContain('<!here>')
  })
})

describe('no answer', () => {
  const WHYS: AloneWhy[] = ['guest', 'other_company', 'bot', 'not_linked', 'no_member', 'too_many', 'rights', 'room', 'unknown', 'asked']
  test('says alone what keeps it out of the channel, each in its own words, and to the channel always the same', () => {
    const said = WHYS.map((why) => whyAlone({ why, whose: 'Gail' }, 'sales-north')!)
    expect(new Set(said).size).toBe(WHYS.length)
    for (const one of said) expect(plain(one)).toContain('#sales-north')
    expect(whyAlone({ why: 'guest' }, null)).toBe('Asked in a channel. Somebody is a guest there, and a guest sees nothing of a source. So the answer comes only to you.')
    expect(whyAlone({ why: null }, 'x')).toBeNull()
    expect(dataMessage(content({ end: { what: 'alone', name: 'Eddie' }, why: 'guest', whose: 'Gail' }), { id: ID, agent: 'Nexgile' })!.text).toBe('Eddie, not everybody in this channel may see what this needs. So the answer comes only to you.')
  })

  test('that can be tried again has a button for it, and every end has a sentence', () => {
    const all: NotWhy[] = ['access', 'source', 'off', 'no_model', 'budget', 'limited', 'rules', 'away', 'again', 'people']
    const messages = all.map((why) => dataMessage(content({ end: { what: 'not', why } }), { id: ID, agent: 'Nexgile' })!)
    expect(new Set(messages.map(({ text }) => text)).size).toBe(all.length)
    expect(all.filter((_, i) => labelsOf(messages[i]!).includes('Try again'))).toEqual(['limited', 'away', 'again', 'people'])
    expect(dataMessage(content({ end: { what: 'shown' } }), { id: ID, agent: 'Nexgile' })).toBeNull()
  })

  test('tells the channel nothing of what is somewhere else', () => {
    const none = { result: 'none', reasons: [{ why: 'missing', of: 'weather' }, { why: 'future', of: null }], no: null, closest: [] } as unknown as MapAnswer
    expect(noNumber(none, shown({ isLess: true }))).toMatchObject({ text: '**I have no number for this.**\n\nNo source that may be asked here has anything about “weather”. The sources know what was, not what will be.' })
    const no = { result: 'no', reasons: [], no: { why: 'limit', message: 'sales.orders is over the limit of the day.' }, closest: [] } as unknown as MapAnswer
    expect(plain(noNumber(no, shown()))).not.toContain('sales.orders')
    expect(plain(noNumber(no, shown({ to: 'me' })))).toContain('sales.orders')
    expect(labelsOf(noNumber({ ...no, no: { why: 'away', message: '' } }, shown()))).toEqual(['Try again'])
    // when the first row is, only whoever asked hears: nobody else there knows what they may see
    const before = { ...no, no: { why: 'no_rows' as const, message: notKnownBefore('2026-10-01') } }
    expect([plain(noNumber(before, shown())), plain(noNumber(before, shown({ to: 'me' })))]).toEqual([expect.not.stringContaining('2026-10-01'), expect.stringContaining('The first row of what was counted is of 2026-10-01.')])
    // CMP-8: everybody hears that it is stopped, and whoever asked alone what it is
    const stopped = { ...no, no: { why: 'stopped' as const, message: '“Turnover”: The column "total" of the table "sales.orders" is gone.' } }
    expect(plain(noNumber(stopped, shown()))).toContain('has changed in its source or was stopped')
    expect([plain(noNumber(stopped, shown())).includes('sales.orders'), plain(noNumber(stopped, shown({ to: 'me' }))).includes('sales.orders')]).toEqual([false, true])
  })

  test('says what can be answered in its place: whoever asked alone hears of what is somewhere else (#2461)', () => {
    const away = { result: 'no', reasons: [], closest: [{ kind: 'term', text: 'Open complaint', connection: 'Support' }], no: { why: 'away', message: 'x', source: 'ERP', instead: { alone: [{ of: 'Complaint', in: 'Support' }] } } } as unknown as MapAnswer
    expect(plain(noNumber(away, shown({ to: 'me' })))).toContain('“ERP” does not answer now. Try it again in a moment. Without it you can ask about “Complaint” (Support).')
    expect(plain(noNumber(away, shown({ to: 'me' })))).toContain('Closest that can be answered: “Open complaint”.')
    for (const word of ['ERP', 'Complaint', 'complaint', 'Closest']) expect([word, plain(noNumber(away, shown())).includes(word)]).toEqual([word, false])
    // how much is missing stands on the card of a channel too, so it is said here
    const missing = { kind: 'lost', of: 'Complaint', in: 'Support', partner: 'Customer', partnerIn: 'ERP', rows: 100, without: 40, keys: 12, level: 'no_number' }
    const many = { ...away, closest: [], no: { why: 'stopped', message: 'x', instead: { missing, alone: [{ of: 'Complaint', in: 'Support' }] } } } as unknown as MapAnswer
    for (const to of ['me', 'all'] as const) {
      expect(plain(noNumber(many, shown({ to })))).toContain('That is too many for a number: it would look right and be wrong. What can be answered is the same about “Complaint” (Support) alone.')
      expect(plain(noNumber(many, shown({ to })))).not.toContain('nobody has put it right')
    }
  })
})

test('a question back has a button for each meaning, and long ones stand in the text too', () => {
  const long = 'x'.repeat(90)
  expect(askedBack({ question: null, options: ['All', 'Paid ones'] }, shown()).buttons).toEqual([{ label: 'All', choice: `dw:${ID}:All`, isMain: true }, { label: 'Paid ones', choice: `dw:${ID}:Paid ones` }])
  const message = askedBack({ question: 'Which?', options: [long, 'b'] }, shown())
  expect([labelsOf(message)[0]!.length, message.text.includes(long)]).toEqual([75, true])
})

test('the form for what is wrong goes to the agent, and has a second button for a rule of the source', () => {
  const words = { id: ID, agent: 'Nexgile' }
  const note = { of: ID, isLooked: true as const, connectionId: ID, source: 'ERP', table: { schema: 'sales', name: 'orders' } }
  const form = noteMessage(note, words)
  expect([form.card!.fields.map(({ name, isRequired }) => [name, isRequired]), labelsOf(form), form.card!.notes[0]]).toEqual([[['right', undefined], ['number', undefined]], ['Send', 'Write it down as a note'], expect.stringContaining('everybody who asks ERP')])
  // of an answer with several rows one number says nothing
  expect(noteMessage({ ...note, hasRows: true }, words).card!.fields).toEqual([expect.objectContaining({ name: 'right', hint: 'Write which row it is, and the right number when you know it.' })])
  // out of several sources: there is no table that a note could be about
  const across = noteMessage({ of: ID, isLooked: true, problem: 'Say what is wrong.' }, words)
  expect([across.card!.rows, across.card!.notes, across.card!.problem, labelsOf(across)]).toEqual([[], [], 'Say what is wrong.', ['Send']])
  const told = noteMessage({ ...note, told: { by: 'Eddie', link: 'https://app.test/x' } }, words)
  expect([told.card, plain(told), told.buttons]).toEqual([undefined, '**Eddie** said that this is wrong. The agent looks why, and Eddie hears in the app what comes of it.', [{ label: 'What became of it', link: 'https://app.test/x' }]])
})

test('the form for what is right says whom it counts for, and ends with who wrote it', () => {
  const note = { of: ID, connectionId: ID, source: 'ERP', table: { schema: 'sales', name: 'orders' } }
  expect(noteMessage(note, { id: ID, agent: 'Nexgile' }).card).toMatchObject({ rows: [{ name: 'About', value: 'sales.orders, ERP' }], fields: [{ name: 'right', isLong: true, longest: 600 }] })
  const kept = noteMessage({ ...note, kept: { by: 'Eddie' } }, { id: ID, agent: 'Nexgile' })
  expect([kept.card, plain(kept), labelsOf(kept)]).toEqual([undefined, '**Eddie** wrote down what is right about sales.orders in **ERP**. It counts for everybody who asks it.', ['Ask again']])
})

test('the link of a channel brings the question along for the others, behind a sign that no server gets, and never a link that is too long', () => {
  const link = `https://app.test/o/acme%20dev/map/ask?question=${ID}`
  expect([askLink('https://app.test/', 'acme dev', ID), askLink('https://app.test', 'acme dev', ID, 'Umsatz & "Köln" #1?')]).toEqual([link, `${link}#ask=Umsatz%20%26%20%22K%C3%B6ln%22%20%231%3F&from=chat`])
  expect(new URLSearchParams(new URL(askLink('https://app.test', 'x', ID, 'a+b & c')).hash.slice(1)).get('ask')).toBe('a+b & c')
  expect([askLink('https://app.test/', 'acme dev', ID, 'ü'.repeat(1000)), askLink('https://app.test/', 'acme dev', ID, `half \ud83d`)]).toEqual([link, `${link}#ask=half%20%EF%BF%BD&from=chat`])
})

test('an answer is known in a message as the chat program gives it back, and nothing else the bot says is one', () => {
  const link = askLink('https://app.test', 'x', ID)
  const answers = [answerShown(card(), [], shown({ link })), answerShown(card(), [], shown({ link, to: 'me' })), askedBack({ question: null, options: ['North', 'South'] }, shown({ link }))]
  for (const message of answers) expect([holdsAnswer(message), holdsAnswer({ attachments: [{ content: JSON.stringify(message) }] })]).toEqual([true, true])
  const others = [dataMessage(content(), { id: ID, agent: 'Nexgile' }), dataMessage(content({ end: { what: 'not', why: 'off' } }), { id: ID, agent: 'Nexgile' }), dataMessage(content({ end: { what: 'alone', name: 'Mia' } }), { id: ID, agent: 'Nexgile' }), { text: `dw: ${ID}` }, { text: '/map/ask?question=mine' }, undefined]
  for (const message of others) expect(holdsAnswer(message)).toBe(false)
})

describe('a chart', () => {
  const of = (over: Partial<DataAnswerCard>, row: 'first' | 'last' | 'all' = 'all') => chartIn(card({ kind: 'rows', value: null, ...over }), row)
  test('is drawn of three to twenty numbers, as a line only for a long time', () => {
    expect(of({ points: points(['1', '2.5', '-3']) })).toEqual({ title: 'Turnover of December?', isLine: false, labels: ['n0', 'n1', 'n2'], series: [{ name: 'EUR', values: [1, 2.5, -3] }] })
    const months = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`)
    expect(of({ points: points(months.map(() => '1'), months) })?.isLine).toBe(true)
    expect(of({ points: points(['1', '2', '3'], months.slice(0, 3)) })?.isLine).toBe(false)
    expect(of({ points: points(['1', '2', '3'], ['East', 'West', '']) })?.labels).toEqual(['East', 'West', '(empty)'])
  })
  test('is left out where it would say something else: a gap, a part of the rows, more digits than it keeps, too few or too many', () => {
    for (const one of [null, points(['1', null, '3']), points(['1', '2', '3'], undefined, true), points(['1', '2', '12345678901234567890']), points(['1', '2']), points(Array.from({ length: 21 }, () => '1'))]) expect(of({ points: one })).toBeNull()
  })
})
