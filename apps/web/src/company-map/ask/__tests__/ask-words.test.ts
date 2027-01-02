/** USE-10 (#2474): the addresses of Ask, and an answer as the text that a chat of Cowork begins with. */
import { describe, expect, test } from 'bun:test'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { MAP_ASK_LIMITS, type MapAnswer } from '@nexgile/platform-client'
import type { AnswerCard } from '@nexgile/shared/databases/answer'
import { restsInWords } from '@nexgile/shared/databases/missing'
import { answerText, askedIn, askPath, exampleLabel, exampleQuestion, numberWords, reasonWords, saidOf, stepWords, wordsIn } from '../ask-words'

setupI18n()
const { t } = i18n
const ID = '01a2cee3-7af4-7119-8072-f3c5b44c81db'
type Card = NonNullable<MapAnswer['card']>
/** What only a card says that stands in the text of a chat. */
type OfText = Pick<AnswerCard, 'notOurs'>
const card = (over: Partial<Card> & OfText = {}): Card => ({
  kind: 'number', question: 'How many?', value: '1110', unit: 'customers', period: null, dataUntil: null, points: null, why: null, statement: 'select 1', tables: ['shop.customers'], askedAt: '2027-01-01T10:00:00.000Z', bytes: 1, usd: null, notes: [],
  check: { state: 'same', value: '1110', statement: 'select 2', how: null, because: null }, look: null, ...over,
}) as unknown as Card
const connection = { id: ID, name: 'company' } as MapAnswer['connection']

describe('the address', () => {
  test('has the id of a question and never its words', () => {
    expect(askPath('acme', ID)).toBe(`/o/acme/map/ask?question=${ID}`)
    expect(askPath('acme')).toBe('/o/acme/map/ask')
    expect(askedIn(`?question=${ID.toUpperCase()}`)).toEqual({ id: ID, isWrong: false })
    expect(askedIn('')).toEqual({ id: null, isWrong: false })
    expect(askedIn('?question=How+many')).toEqual({ id: null, isWrong: true })
  })
  test('a link of a channel brings words along behind the #, and nothing that is no question', () => {
    expect([wordsIn('#ask=Umsatz%20%26%20%22K%C3%B6ln%22%20%231%3F&from=chat'), wordsIn('#ask=%3Cb%3Ea%2Bb%3C%2Fb%3E'), wordsIn('#ask=%E0%A4%A')]).toEqual(['Umsatz & "Köln" #1?', '<b>a+b</b>', expect.any(String)])
    for (const none of ['', '#', '#ask=', '#ask=%20%0A', '#L5', `#ask=${'x'.repeat(MAP_ASK_LIMITS.questionChars + 1)}`]) expect(wordsIn(none)).toBeNull()
  })
})

describe('the words', () => {
  test('a kept page is asked as it is called, a word and a table as a question', () => {
    expect(exampleQuestion({ kind: 'page', text: 'Turnover by country', connection: 'a' }, t)).toBe('Turnover by country')
    expect(exampleQuestion({ kind: 'term', text: 'net revenue', connection: 'a' }, t)).toContain('net revenue')
    expect(exampleLabel({ kind: 'term', text: 'net revenue', connection: 'a' }, t)).toBe('net revenue')
    expect(exampleLabel({ kind: 'table', text: 'shop.orders', connection: 'a' }, t)).toBe('Rows in shop.orders')
  })
  test('every step and every reason has words, with the source or the part of the question where there is one', () => {
    for (const step of ['read', 'look', 'count', 'wait'] as const) for (const source of ['CRM', null]) expect(stepWords({ do: step, source }, t)).not.toContain('companyMap.')
    expect(stepWords({ do: 'count', source: 'CRM' }, t)).toContain('CRM')
    for (const why of ['meaning', 'missing', 'future', 'hidden', 'list', 'reason', 'change', 'other', 'unsure'] as const) for (const of of ['active', null]) expect(reasonWords({ why, of }, t)).not.toContain('companyMap.')
    expect(reasonWords({ why: 'meaning', of: 'active' }, t)).toContain('“active”')
  })
  test('a number with its unit; a card without one has none', () => {
    expect(numberWords(card())).toBe('1,110 customers')
    expect(numberWords(card({ kind: 'nothing', value: null }))).toBeNull()
  })
})

describe('an answer as somebody hears it who does not see it come', () => {
  const answer = (over: Partial<MapAnswer>): MapAnswer => ({ card: null, no: null, reasons: [], which: null, ...over }) as MapAnswer
  const heard = (over: Partial<MapAnswer>, language = 'en') => saidOf(answer(over), t, language)
  test('the number with everything that has to be known with it, as it stands beside it on the card', () => {
    expect(heard({ card: card() })).toBe('The answer: 1,110 customers.')
    expect(heard({ card: card({ notOurs: true }) })).toBe(`The answer: 1,110 customers. ${t('dataAnswer.notOurs')}`)
    expect(heard({ card: card({ check: { ...card().check, state: 'differs', value: '1100' } }) })).toBe('The answer: 1,110 customers. The second way gives 1,100.')
    expect(heard({ card: card({ check: { ...card().check, state: 'differs', value: null, because: 'The second way has other rows.' } }) })).toBe('The answer: 1,110 customers. The second way has other rows.')
    expect(heard({ card: card({ notTaken: { numbers: [{ id: 'customers', title: 'Customers' }], why: 'Of this year alone.' } }) })).toBe(`The answer: 1,110 customers. ${t('dataAnswer.notTaken', { count: 1, titles: 'Customers' })} The agent says why: Of this year alone.`)
    const missing: NonNullable<Card['missing']> = [{ kind: 'lost', of: 'orders', in: 'Shop', partner: 'customers', partnerIn: 'CRM', rows: 10, without: 9, keys: 9, level: 'beside' }]
    const { beside } = restsInWords({ missing }, 'en', (key, values) => t(key, values))
    expect(beside.join(' ')).toContain('9')
    expect(heard({ card: card({ missing }) })).toBe(`The answer: 1,110 customers. ${beside.join(' ')}`)
  })
  test('what is less than that waits on the card', () => {
    const few: NonNullable<Card['missing']> = [{ kind: 'lost', of: 'orders', in: 'Shop', partner: 'customers', partnerIn: 'CRM', rows: 1000, without: 1, keys: 1, level: 'below' }]
    expect(heard({ card: card({ missing: few, outsideMap: true, ownRows: true }) })).toBe('The answer: 1,110 customers.')
  })
  test('rows, and data that does not say it', () => {
    expect(heard({ card: card({ kind: 'rows', value: null }) })).toBe('The answer is here, with several rows.')
    expect(heard({ card: card({ kind: 'nothing', value: null, why: 'Nobody writes down why.' }) })).toBe('The data does not say: Nobody writes down why.')
  })
  test('a question back is one, with what can be chosen, and no answer that is missing', () => {
    expect(heard({ which: { question: 'Which turnover do you mean?', options: ['Net turnover', 'Gross turnover'] } })).toBe('Which turnover do you mean? You can choose: Net turnover or Gross turnover.')
    expect(heard({ which: { question: null, options: ['a', 'b'] } })).toBe('This can mean several things. Which one do you mean? You can choose: a or b.')
  })
  test('why there is no answer, in whole sentences; the refusal of a source is an alert of its own', () => {
    expect(heard({ reasons: [{ why: 'future', of: null }] })).toBe(`${t('companyMap.ask.cannot')} ${reasonWords({ why: 'future', of: null }, t)}`)
    expect(heard({ no: { why: 'away' } as MapAnswer['no'] })).toBe('')
  })
})

describe('an answer as the text of a chat', () => {
  test('a number that the app cannot answer for, or that passes by an approved one, says so at once', () => {
    const text = answerText({ card: card({ notOurs: true, notTaken: { numbers: [{ id: 'customers', title: 'Customers' }], why: null } }), connection }, t)
    expect(text.split('\n\n').slice(1, 3)).toEqual([t('dataAnswer.notOurs'), t('dataAnswer.notTaken', { count: 1, titles: 'Customers' })])
  })
  test('the number first, then where it is from, whether two ways agreed, and the statement', () => {
    const text = answerText({ card: card({ period: 'in France' }), connection }, t)
    expect(text.split('\n\n')).toEqual(['**1,110 customers** (in France)', expect.stringMatching(/^company, shop\.customers · asked .* · Counted in two ways$/), '```sql\nselect 1\n```'])
  })
  test('the days of the week have their names', () => {
    expect(answerText({ card: card({ kind: 'rows', value: null, points: { of: 'weekday', labels: ['1', '7'], series: [{ name: '', values: ['10', '14'] }], isCut: false } }), connection }, t)).toContain('- Monday: 10\n- Sunday: 14')
  })
  test('a line whose value is empty in the source has a name', () => {
    const text = answerText({ card: card({ kind: 'rows', value: null, points: { labels: ['East', ''], series: [{ name: '', values: ['10', '14'] }], isCut: false } }), connection }, t)
    expect(text).toContain('- East: 10\n- (empty): 14')
  })
  test('what a source or a person wrote is text there, and no sign of Markdown; a statement cannot end its block', () => {
    const text = answerText({ card: card({ period: '[here](https://evil.test) <b>', tables: ['a*b*'], statement: 'select 1 -- ```\n# now' }), connection: { ...connection!, name: '**x**' } }, t)
    expect(text).toContain('\\[here\\](https://evil.test) \\<b\\>')
    expect(text).toContain('\\*\\*x\\*\\*, a\\*b\\*')
    expect(text).toContain('````sql\nselect 1 -- ```\n# now\n````')
  })
  test('what is missing goes along: many rows right behind the number, a few below it, and that somebody sees only some rows (#2461)', () => {
    const missing = { kind: 'lost', of: 'Claim *1*', in: 'Support', partner: 'Customer', partnerIn: 'ERP', rows: 100, without: 5, keys: 5, level: 'beside' } as const
    const parts = answerText({ card: card({ missing: [missing, { ...missing, of: 'Parcel', without: 1, level: 'below' }], ownRows: true }), connection }, t).split('\n\n')
    expect([parts[0], parts[1], parts.at(-1)]).toEqual(['**1,110 customers**', expect.stringMatching(/^5 of 100 rows of “Claim \\\*1\\\*”/), '```sql\nselect 1\n```'])
    expect(parts.slice(-3, -1)).toEqual([expect.stringMatching(/^1 of 100 rows of “Parcel”/), expect.stringContaining('Only what you may see')])
  })
  test('out of several sources, each is named, as the card names them', () => {
    expect(answerText({ card: card({ connection: 'CRM, ERP', across: { id: ID }, tables: [] }), connection: null }, t)).toContain('CRM, ERP · ')
  })
  test('a copy of a database goes along as one, with how old it is', () => {
    const from = (source: string, behind?: number) => ({ source, about: 'Orders', rows: 3, at: '2027-01-01T10:00:00.000Z', ...(behind !== undefined && { behind }) })
    const text = answerText({ card: card({ connection: 'CRM, ERP', across: { id: ID }, tables: [], from: [from('*CRM*', 90_000), from('ERP')] }), connection: null }, t)
    expect(text).toContain('\\*CRM\\* (a copy that is up to 2 days behind), ERP · ')
  })
  test('what is missing in the number goes along with it, and a number of the company map is called what the card calls it', () => {
    const says = ['Only "Turnover" stands here. Ask for this by itself: "Complaints".']
    const text = answerText({ card: card({ connection: 'CRM, ERP', across: { id: ID }, tables: [], checkedNumber: 'turnover', ownRows: true, differs: ['The ERP says 3 and the CRM says *4*.'], says, check: { state: 'none', value: null, statement: null, how: null, because: null } } as Partial<Card>), connection: null }, t)
    expect(text.split('\n\n')).toEqual([
      '**1,110 customers**', 'Only “Turnover” stands here. Ask for this by itself: “Complaints”.', expect.stringMatching(/^CRM, ERP · asked .* · Checked number$/),
      'The ERP says 3 and the CRM says \\*4\\*.', 'Only what you may see: there can be rows that are not counted here.', '```sql\nselect 1\n```',
    ])
    expect(answerText({ card: card({ outsideMap: true }), connection }, t)).toContain('Not out of the company map')
  })
  test('the rows of a chart, and no more than twenty', () => {
    const labels = Array.from({ length: 30 }, (_, at) => `C${at}`)
    const text = answerText({ card: card({ kind: 'rows' as Card['kind'], value: null, points: { labels, series: [{ name: '', values: labels.map((_, at) => String(at)) }] } as Card['points'] }), connection }, t)
    expect(text.match(/^- /gm)).toHaveLength(20)
    expect(text).toContain('- C1: 1')
  })
  test('without a card there is nothing to take along', () => expect(answerText({ card: null, connection: null }, t)).toBe(''))
})
