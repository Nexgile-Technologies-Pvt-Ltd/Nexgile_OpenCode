/** The scripted model as the return desk with its helpers, the reader of letters, the help desk and the dispatcher (infra/dev/made-up-agents.ts). */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writerOf } from '../../../packages/agent-runtime/src/agent-step/prompt.ts'
import { playMadeUpAgents } from '../made-up-agents.ts'

const data = (value: unknown) => `<data-00ff source="made-up">\n${JSON.stringify(value)}\n</data-00ff>`
const tools = (...names: string[]) => names.map((name) => ({ type: 'function', function: { name } }))
const desk = tools('goods-helper', 'books-helper')
const ask = (offered: object[], input: object, ...answers: object[]) =>
  playMadeUpAgents({ messages: [{ role: 'user', content: data(input) }, ...answers.map((answer) => ({ role: 'tool', content: data(answer) }))], tools: offered })
const said = (turn: ReturnType<typeof playMadeUpAgents>) => JSON.parse(turn!.content!) as Record<string, unknown>

const GOODS = { found: true, reason: 'damaged', invoiceId: 'inv-1', sentence: 'What came back is "Lamp".' }
const NONE = { found: false, reason: '', invoiceId: '', sentence: 'There is no such return.' }
const BOOKS = { found: true, sentence: 'The invoice inv-1 is "paid".' }

test('the test of a model gets the call that it asks for', () => {
  const asked = (text: string) => playMadeUpAgents({ messages: [{ role: 'user', content: text }], tools: tools('note') })
  expect(asked('Call the tool "note" with the word "copper".')).toEqual({ toolCalls: [{ name: 'note', arguments: { word: 'copper' } }] })
  expect(asked('What is a note?')).toBeUndefined()
})

test('it reads the facts that a document says in the words of a relation, and nothing out of the others', () => {
  const told = 'Kinds of things:\n- pump: Pump\n- unit: Unit\n\nRelations:\n- built-into: from "Pump" to "Unit". Pump "is built into" Unit.\n\nWrite down what it says.'
  const read = (text: string) => playMadeUpAgents({ messages: [{ role: 'system', content: told }, { role: 'user', content: text }] })
  expect(JSON.parse(read('Pump P-20 is built into unit U-7. It is red.')!.content!)).toMatchObject({ from: 'P-20', link: 'built-into', to: 'U-7' })
  expect(read('On Friday there is fish.')).toEqual({ content: 'NONE' })
})

test('the buyer on a computer turns the pages, writes the list, orders once and says the number', () => {
  const computer = tools('open-page', 'press', 'fill-in', 'look-again', 'sign-in', 'write-file')
  const PAGE = 'Address: https://portal.example.test/prices\nTitle: Prices, page 1 of 1\nNW-1001 · Hinge · EUR 12.40'
  const play = (page: string, order: object | null, ...answers: string[]) => playMadeUpAgents({ messages: [{ role: 'user', content: `${data({ order })}\n${page}` }, ...answers.map((content) => ({ role: 'tool', content }))], tools: computer })
  expect(play(`${PAGE}\n- link "Next page"`, null)).toEqual({ toolCalls: [{ name: 'press', arguments: { on: 'Next page', why: 'There are more prices on the next page.' } }] })
  expect(play('Address: x\nTitle: Sign in', null)).toMatchObject({ toolCalls: [{ name: 'sign-in' }] })
  expect(play(PAGE, null)).toMatchObject({ toolCalls: [{ name: 'write-file', arguments: { name: 'prices', kind: 'csv' } }] })
  expect(said(play(PAGE, null, 'Wrote "prices.csv".'))).toEqual({ prices: [{ article: 'NW-1001', price: '12.40' }] })
  expect(play(PAGE, { article: 'NW-1001', pieces: 3 }, 'Wrote "prices.csv".')).toMatchObject({ toolCalls: [{ name: 'open-page', arguments: { address: 'https://portal.example.test/order?article=NW-1001' } }] })
  expect(play(PAGE, { article: 'NW-1001', pieces: 3 }, 'Wrote "prices.csv".', 'Address: y\n- field "Amount": 3')).toMatchObject({ toolCalls: [{ name: 'press', arguments: { on: 'Order' } }] })
  expect(said(play(PAGE, { article: 'NW-1001', pieces: 3 }, 'Wrote "prices.csv".', 'Address: z\nYour order has the number A-7001')).order).toBe('A-7001')
})

describe('the return desk', () => {
  test('asks for the goods, then for the invoice that they name', () => {
    const input = { returnId: 12, letter: 'It is broken.' }
    expect(ask(desk, input)).toEqual({ toolCalls: [{ name: 'goods-helper', arguments: { returnId: 12 } }] })
    expect(ask(desk, input, GOODS)).toEqual({ toolCalls: [{ name: 'books-helper', arguments: { invoiceId: 'inv-1' } }] })
    expect(said(ask(desk, input, GOODS, BOOKS))).toEqual({ fits: true, note: 'What came back is "Lamp". The letter says the same. The invoice inv-1 is "paid".' })
  })

  test('says that a letter with another reason does not fit', () => {
    expect(said(ask(desk, { returnId: 12, letter: 'I changed my mind.' }, GOODS, BOOKS)).fits).toBe(false)
  })

  test('looks for another return that the letter names, and then nothing fits', () => {
    const input = { returnId: 12, letter: 'It is broken, as the return no. 999 was.' }
    expect(ask(desk, input, GOODS, BOOKS)).toEqual({ toolCalls: [{ name: 'goods-helper', arguments: { returnId: 999 } }] })
    expect(said(ask(desk, input, GOODS, BOOKS, NONE))).toMatchObject({ fits: false, note: expect.stringMatching(/The letter names the return 999 too: There is no such return\.$/) })
    // its own number is no other one
    expect(said(ask(desk, { returnId: 12, letter: 'Return 12 is broken.' }, GOODS, BOOKS)).fits).toBe(true)
  })
})

test('the helpers look first and say what they found, also when there is nothing', () => {
  const [goods, books] = [tools('read_get-return'), tools('read_get-invoice', 'read_refunds-of-invoice')]
  expect(ask(goods, { returnId: 7 })).toEqual({ toolCalls: [{ name: 'read_get-return', arguments: { returnId: 7 } }] })
  expect(said(ask(goods, { returnId: 7 }, { product: 'Saw', reason: 'wrong item', invoice_no: 'inv-2' }))).toMatchObject({ found: true, reason: 'wrong item', invoiceId: 'inv-2' })
  expect(said(playMadeUpAgents({ messages: [{ role: 'user', content: data({ returnId: 7 }) }, { role: 'tool', content: `null\nAbout this answer, and to be taken into account:\n<data-00bb source="notes on the answer">\n- Nothing was found.\n</data-00bb>` }], tools: goods }))).toEqual({ found: false, reason: '', invoiceId: '', sentence: 'There is no such return.' })
  expect(ask(books, { invoiceId: 'inv-2' }, { id: 'inv-2', status: 'paid' })).toEqual({ toolCalls: [{ name: 'read_refunds-of-invoice', arguments: { invoiceId: 'inv-2' } }] })
  expect(said(ask(books, { invoiceId: 'inv-2' }, { id: 'inv-2', status: 'paid' }, { items: [{}] })).sentence).toBe('The invoice inv-2 is "paid", with 1 refunds before.')
})

describe('the reader of letters', () => {
  const reader = tools('read_list-invoices')
  const CHAIRS = { id: 'inv-1001', total: '480.00', description: 'Office chairs, 4 pieces' }
  const TABLE = { id: 'inv-1002', total: '12500.00', description: 'Conference table and fitting' }
  const read = (letter: string, ...items: object[]) => said(ask(reader, { customerId: 'cus-1', letter }, { items }))

  test('looks at the invoices of the customer first', () => {
    expect(ask(reader, { customerId: 'cus-1', letter: 'It is broken.' })).toEqual({ toolCalls: [{ name: 'read_list-invoices', arguments: { customerId: 'cus-1' } }] })
  })

  test('takes the invoice that the letter names, and without a name the only one whose words stand there', () => {
    expect(read('Invoice inv-1002 is wrong.', CHAIRS, TABLE)).toEqual({ invoiceId: 'inv-1002', amount: '12500.00', reason: 'wrong-item' })
    expect(read('One of the chairs is broken.', CHAIRS, TABLE)).toMatchObject({ invoiceId: 'inv-1001', reason: 'broken' })
    for (const letter of ['The chairs and the table are broken.', 'It is broken.', 'Invoice inv-9 is wrong, and so are the chairs.']) expect(read(letter, CHAIRS, TABLE)).toEqual({ invoiceId: 'none', amount: '0.00', reason: 'other' })
    expect(read('It is broken.')).toMatchObject({ invoiceId: 'none' })
  })

  test('reads a letter that came as a file: its number stands in the input, and its text behind that', () => {
    const letter = 'file-01a2bb3d-a848-7768-83c8-d0fe407a6f76'
    const content = `${data({ customerId: 'cus-1', letter })}\n\n<data-00aa source="the file &#34;a.pdf&#34; in &#34;letter&#34;">\n[Page 1]\nThe table of inv-1002 is broken. I want 640.00 euros back.\n</data-00aa>`
    const answer = playMadeUpAgents({ messages: [{ role: 'user', content }, { role: 'tool', content: data({ items: [CHAIRS, TABLE] }) }], tools: reader })
    expect(said(answer)).toEqual({ invoiceId: 'inv-1002', amount: '640.00', reason: 'broken' })
  })

  test('takes the amount as people write it, in English and in German', () => {
    const amounts = { 'I want 120 euros back': '120.00', 'I want 1,200.50 EUR back': '1200.50', 'Bitte 1.200,50 € zurück': '1200.50', 'Bitte 500,01 Euro zurück': '500.01', 'Bitte 1.200 Euro zurück': '1200.00', 'I want 0.5 euro back': '0.50', 'I want it all back': '480.00' }
    for (const [letter, amount] of Object.entries(amounts)) expect([letter, read(`${letter} for inv-1001`, CHAIRS).amount]).toEqual([letter, amount])
  })

  test('says why, in both languages', () => {
    const reasons = { 'inv-1001 came three weeks after the day.': 'late', 'Die Lieferung zu inv-1001 kam zu spät.': 'late', 'inv-1001 ist kaputt.': 'broken', 'inv-1001: das ist der falsche Stuhl.': 'wrong-item', 'inv-1001, please.': 'other' }
    for (const [letter, reason] of Object.entries(reasons)) expect([letter, read(letter, CHAIRS).reason]).toEqual([letter, reason])
  })
})

test('whoever sorts letters says what each one is about, in English and in German', () => {
  const sort = (letter: string, role = 'choose the topic that fits best') => playMadeUpAgents({ messages: [{ role: 'system', content: `Read the letter and ${role}.` }, { role: 'user', content: data({ letter }) }], tools: [] })
  expect(said(sort('The lamp arrived broken. I want my money back.'))).toEqual({ topic: 'refund' })
  expect(said(sort('Wo bleibt mein Paket?'))).toEqual({ topic: 'delivery' })
  expect(said(sort('Do you have it in green?'))).toEqual({ topic: 'other' })
  expect(sort('It is broken.', 'answer it')).toBeUndefined()
})

describe('the dispatcher, who asks the agent of a freight company', () => {
  const parcels = tools('ask-freight', 'move-delivery')
  const QUESTION = { question: 'Where is my parcel?', number: '88213' }
  const askedBack = 'Refused (asks_back). To answer it, call the same once more with the same input and "answers_question": {"question": "7f.1", "text": "your answer"}.'
  const after = (input: object, answer: string) => playMadeUpAgents({ messages: [{ role: 'user', content: data(input) }, { role: 'tool', content: answer }], tools: parcels })

  test('asks in the words of the question, and gives the number when it is asked back', () => {
    expect(ask(parcels, QUESTION)).toEqual({ toolCalls: [{ name: 'ask-freight', arguments: { question: 'Where is my parcel?' } }] })
    expect(after(QUESTION, askedBack)).toEqual({ toolCalls: [{ name: 'ask-freight', arguments: { question: 'Where is my parcel?', answers_question: { question: '7f.1', text: '88213' } } }] })
    expect(after({ question: 'Where is my parcel?' }, askedBack)!.toolCalls![0]!.arguments).toMatchObject({ answers_question: { text: 'I do not know its number.' } })
  })
  test('orders another day when the question names one', () => {
    expect(ask(parcels, { question: 'Please bring it on 2027-01-04.', number: '88213' })).toEqual({ toolCalls: [{ name: 'move-delivery', arguments: { number: '88213', day: '2027-01-04' } }] })
  })
  test('says what the freight company says, with its files, or that it did nothing', () => {
    expect(said(ask(parcels, QUESTION, { text: 'It is in Linz.', files: ['file-1'] }))).toEqual({ answer: 'The freight company says: It is in Linz.', papers: ['file-1'] })
    expect(said(ask(parcels, QUESTION, { text: 'It is in Linz.', files: [] }))).toEqual({ answer: 'The freight company says: It is in Linz.' })
    expect(said(after(QUESTION, 'Refused (rejected): This is nothing that I do.'))).toEqual({ answer: 'The freight company did not do it. Refused (rejected): This is nothing that I do.' })
  })
})

describe('the help desk', () => {
  const offered = tools('find-rules', 'get-invoice', 'book-refund', 'book-large-refund')
  const PAID = { id: 'inv-1001', total: '480.00', currency: 'EUR', status: 'paid', refunded: '0.00' }
  const read = (value: unknown, source = 1) => `${data(value)}\nThis answer is [source ${source}].`
  const RULES = read([{ title: 'Returns', text: '## How long\n\nA lamp can be returned within 30 days.' }], 2)
  /** What was said before, the message, and what the tools have answered to it. */
  const talk = (before: string[], message: string, ...answers: string[]) => {
    const { everyMs, ...turn } = playMadeUpAgents({
      messages: [...before.map((content, n) => ({ role: n % 2 === 0 ? 'user' : 'assistant', content })), { role: 'user', content: `${message}\n\n[Sent on Monday, 28 December 2026 at 04:43, Europe/Berlin]` }, ...answers.map((content) => ({ role: 'tool', content }))], tools: offered,
    })!
    // the person reads its words as they come
    expect(everyMs).toBe(turn.content === undefined ? undefined : 40)
    return turn
  }
  const look = (invoiceId: string) => ({ toolCalls: [{ name: 'get-invoice', arguments: { invoiceId } }] })

  test('has something long to say, which somebody can stop', () => {
    expect(talk([], 'Tell me everything').content!.split(' ').length).toBeGreaterThan(180)
    expect(talk([], 'Sag mir bitte alles').content).toStartWith('Das kann ich f\u00fcr Sie tun.')
  })

  test('looks up the invoice and the rules, and says where each stands', () => {
    const ask = 'Is inv-1001 paid, and how long can the lamp go back?'
    expect(talk([], ask)).toEqual(look('inv-1001'))
    expect(talk([], ask, read(PAID))).toEqual({ toolCalls: [{ name: 'find-rules', arguments: { question: ask } }] })
    expect(talk([], ask, read(PAID), RULES)).toEqual({ content: 'The invoice inv-1001 over 480.00 EUR is paid [source 1].\n\nThe rules say: "A lamp can be returned within 30 days." [source 2]' })
    expect(talk([], 'Ist die inv-1001 bezahlt?', read({ ...PAID, refunded: '20.00' }))).toEqual({ content: 'Die Rechnung inv-1001 \u00fcber 480.00 EUR ist bezahlt [source 1]. 20.00 EUR davon wurden erstattet.' })
    expect(talk([], 'Is inv-9 paid?', 'Not found')).toEqual({ content: 'I cannot find the invoice inv-9.' })
  })
  test('knows what was meant when somebody asks back', () => {
    const before = ['I ask about inv-1001 and inv-1002. Is inv-1001 paid?', 'The invoice inv-1001 over 480.00 EUR is paid.']
    expect(talk(before, 'And the other one?')).toEqual(look('inv-1002'))
    expect(talk(before.map((text) => text.replaceAll('inv-1002', 'a lamp')), 'Und wann ist sie gekommen?')).toEqual(look('inv-1001'))
    expect(talk([], 'And the other one?')).toEqual({ content: expect.stringContaining('Which invoice is it about?') })
    expect(talk([], 'Guten Tag, ich habe eine Frage')).toEqual({ content: expect.stringContaining('Um welche Rechnung geht es?') })
  })
  test('books a refund with the action that fits the amount, and says what became of it', () => {
    const book = (name: string, amount: string, reason: string) => ({ toolCalls: [{ name, arguments: { invoiceId: 'inv-1001', amount, reason } }] })
    expect(talk([], 'inv-1001 came broken, please pay it back', read(PAID))).toEqual(book('book-refund', '480.00', 'broken'))
    expect(talk([], 'Bitte erstatte 600 Euro f\u00fcr inv-1001', read({ ...PAID, total: '900.00' }))).toEqual(book('book-large-refund', '600.00', 'other'))
    // why the person wanted something else before does not count when they say it anew
    expect(talk(['inv-1003 came broken, please pay it back', 'I cannot refund it here.'], 'Bitte erstatte inv-1001, sie kam zu sp\u00e4t', read(PAID))).toEqual(book('book-refund', '480.00', 'late'))
    expect(talk(['The chairs came broken', 'Which invoice is it about?'], 'Please pay inv-1001 back', read(PAID))).toEqual(book('book-refund', '480.00', 'broken'))
    expect(talk([], 'Refund inv-1001', read(PAID), data({ id: 'ref-1' }))).toEqual({ content: 'The refund of 480.00 EUR for inv-1001 is booked.' })
    expect(talk([], 'Refund inv-1001', read(PAID), 'Refused (approval_refused): It was agreed.\nNothing happened.')).toEqual({ content: 'Nothing was booked, because nobody agreed to it.' })
    for (const why of [{ status: 'open' }, { refunded: '20.00' }]) expect(talk([], 'Refund inv-1001', read({ ...PAID, ...why }))).toEqual({ content: expect.stringContaining('I cannot refund it here.') })
  })
})

describe('the minutes of a long conversation', () => {
  const tagged = (source: string, text: string, tag = 'data-00ab') => `<${tag} source="${source}">\n${text}\n</${tag}>`
  const minutes = (...parts: string[]) => playMadeUpAgents({ messages: [{ role: 'system', content: 'You keep the minutes of a conversation between a person and an agent.' }, { role: 'user', content: parts.join('\n\n') }] })?.content

  test('have one line for each message, with its number', () => {
    const answers = [tagged('message 3 of the person', 'Is inv-1001 paid?'), tagged('the answer of the agent to message 3', 'It is paid [source 1].'), tagged('message 4 of the person', `And ${'so '.repeat(100)}on?`)]
    expect(minutes(tagged('the minutes until now', '- "Hello" (message 1)'), ...answers)).toMatch(/^- "Is inv-1001 paid\?" The agent answered: "It is paid\." \(message 3\)\n- "And (so )+\u2026" \(message 4\)$/)
    expect(minutes()).toBe('NOTHING')
  })

  test('and the help desk works with them: it looks nothing up in them, and knows what became of an old refund', () => {
    const offered = tools('find-rules', 'get-invoice', 'book-refund', 'book-large-refund')
    const older = `${tagged('summary of the earlier messages of this conversation', 'What was said:\n- "Refund inv-1001" (message 2)\n\nWhat became of the actions of the agent, by the record (number of the message):\n- 2: book-refund (invoiceId: inv-1001; amount: 480.00; reason: broken): it was done.\n- 5: book-large-refund (invoiceId: inv-1002; amount: 900.00): a person has refused it.')}\n\n[This conversation is long, so its messages up to message 5 of the person stand here as a summary. When you need the exact words, say so.]\n\n`
    const answer = (last: string, ...before: string[]) => playMadeUpAgents({ messages: [{ role: 'user', content: `${older}${before[0] ?? last}` }, ...before.slice(1).map((content, n) => ({ role: n % 2 === 0 ? 'assistant' : 'user', content })), ...(before.length > 0 ? [{ role: 'user', content: last }] : [])], tools: offered })
    expect(answer('What did we decide about the first one?', 'And inv-1003?', 'It is open.')?.content).toBe('About inv-1001, in your message 2: the refund of 480.00 EUR was booked.')
    expect(answer('Was haben wir zu inv-1002 entschieden?')?.content).toBe('Zu inv-1002, in Ihrer Nachricht 5: Die Erstattung von 900.00 EUR wurde von einem Menschen abgelehnt.')
    expect(answer('What did we decide about inv-1003?')?.content).toBe('We have decided nothing about inv-1003 yet.')
    expect(answer('What did we decide about it?', 'Refund inv-1004', 'The refund of 10.00 EUR for inv-1004 is booked.')?.content).toBe('We decided this: The refund of 10.00 EUR for inv-1004 is booked.')
    // the summary is no message of the person
    expect(answer('Good morning')?.content).toStartWith('I can look up an invoice')
  })
})

test('whoever asks something else gets the fixed answer of the scripted model', () => {
  expect(ask([], { question: 'How are you?' })).toBeUndefined()
  expect(playMadeUpAgents({})).toBeUndefined()
})

describe('questions about runs', () => {
  const looks = tools('count_runs', 'compare_times', 'find_runs', 'open_run', 'answer')
  const about = (question: string, earlier = '') =>
    `Now it is Tue 29 Dec 2026. The last days: 2026-12-26 is Sat, 2026-12-25 is Fri.\n\nThe question:\n${earlier && `<data-00ff source="asked before today">\n${earlier}\n</data-00ff>\n`}<data-00fe source="question of the person">\n${question}\n</data-00fe>`
  const answers = (question: string, told: string[] = [], earlier = '') =>
    playMadeUpAgents({ messages: [{ role: 'user', content: about(question, earlier) }, ...told.map((content) => ({ role: 'tool', content }))], tools: looks })!.toolCalls![0]!

  test.each<[string, object]>([
    ['Why are refunds slower since Friday?', { name: 'compare_times', arguments: { what: 'time', since: '2026-12-25' } }],
    ['Warum sind Läufe seit Freitag teurer?', { name: 'compare_times', arguments: { what: 'cost', since: '2026-12-25' } }],
    ['Which errors came most often in the last 7 days?', { name: 'count_runs', arguments: { filter: { last: '7d' }, by: 'error' } }],
    ['How many of these runs had an error?', { name: 'count_runs', arguments: { filter: { as_page: true } } }],
    ['Welche Läufe waren die teuersten?', { name: 'find_runs', arguments: { filter: { last: '7d' }, order: 'dearest', most: 3 } }],
    ['How many runs will there be tomorrow?', { name: 'answer', arguments: { language: 'en', sentences: [], cannot: 'future' } }],
    ['Wie gut arbeitet Mia?', { name: 'answer', arguments: { language: 'de', sentences: [], cannot: 'person' } }],
  ])('%s', (question, wanted) => expect(answers(question)).toEqual(wanted as never))

  test('only the question itself counts, and not what was asked before', () => {
    expect(answers('How many runs were there?', [], 'Question: And tomorrow?\nAnswer: future').name).toBe('count_runs')
  })

  test('says with marks what the tool has put first', () => {
    const told = 'Since then: {f1}=38 runs; none of them with an error.\n1. The tool "List invoices": one call takes {f4}=9 s to {f5}=28 s in {f6}=Refunds 1.8.0, before {f7}=100 ms. This makes {f8}=100 % of the difference.'
    expect(answers('Why are refunds slower since Friday?', [told]).arguments).toEqual({
      language: 'en', sentences: ['Since release {f6}, “List invoices” takes {f4} to {f5}.', 'Before, it took {f7}.', 'The other steps did not change.'],
    })
    const only = 'A run works longer than before: {f1}=21 s on average, before {f2}=3.1 s.\n1. The tool "List invoices": one call takes {f3}=9 s to {f4}=28 s, before {f5}=100 ms. This makes {f6}=100 % of the difference.\nRelease {f7}=Refunds 1.8.0 has its first run on {f8}=25 Dec, 09:42, and {f9}=38 runs since. All runs since are of this release, so the change can have come with it.'
    expect(answers('Warum sind Läufe seit Freitag langsamer?', [only]).arguments).toEqual({ language: 'de', sentences: ['„List invoices“ dauert jetzt {f3} bis {f4}.', 'Vorher waren es {f5}.', 'Die Version {f7} begann am {f8}, und alle {f9} Läufe seitdem sind von ihr.', 'Die anderen Schritte sind wie vorher.'] })
    expect(answers('Wie viele Läufe gab es?', ['These runs: {f1}=38 runs; {f2}=3 of them with an error, which is {f3}=7.9 %.']).arguments).toEqual({ language: 'de', sentences: ['Es waren {f1} Läufe, und {f2} davon hatten einen Fehler.'] })
  })
})

describe('the agent for people without an account', () => {
  const offered = tools('search-help', 'get-order', 'get-parcel', 'sending-costs')
  const read = (value: unknown) => `${data(value)}\nThis answer is [source 1].`
  const talk = (message: string, ...answers: string[]) => playMadeUpAgents({ messages: [{ role: 'user', content: `${message}\n\n[Sent on Monday, 28 December 2026 at 04:43, Europe/Berlin]` }, ...answers.map((content) => ({ role: 'tool', content }))], tools: offered })!
  const does = (turn: ReturnType<typeof talk>) => [turn.toolCalls![0]!.name, turn.toolCalls![0]!.arguments]

  test('looks an order, a parcel, a price or a help page up, and says what stands there', () => {
    expect(does(talk('Where is my order 4711?'))).toEqual(['get-order', { orderId: '4711' }])
    expect(talk('Where is my order 4711?', read({ orderId: '4711', status: 'sent', arrives: '2027-01-04', email: 'nora@mail.test' })).content).toBe('Your order 4711 is on its way. It arrives on 2027-01-04.')
    expect(talk('Wo ist meine Bestellung L-1001?', read({ orderId: 'L-1001', status: 'packed', email: 'nora@mail.test' })).content).toBe('Ihre Bestellung L-1001 wird gepackt.')
    expect(does(talk('Parcel P1 please'))).toEqual(['get-parcel', { parcelId: 'P1' }])
    expect(talk('Parcel P1 please', read({ parcelId: 'P1', place: 'Hamburg', customerNumber: '1' })).content).toBe('Your parcel P1 is in Hamburg.')
    expect(does(talk('Was kostet der Versand nach Österreich?'))).toEqual(['sending-costs', { country: 'AT' }])
    expect(talk('What does sending cost?', read({ costs: '4.90' })).content).toBe('Sending costs 4.90 euros.')
    expect(does(talk('Wie wechsle ich eine Birne?'))).toEqual(['search-help', { question: 'Wie wechsle ich eine Birne? bulb' }])
    expect(talk('How do I change a bulb?', read([{ title: 'Help', text: '## How to change a bulb\n\nSwitch the lamp off.' }])).content).toBe('Switch the lamp off. [source 1]')
  })

  test('asks for a number, and for the proof when nothing about the order came back', () => {
    expect(talk('Where is my order?').content).toBe('Which number does it have? It stands in the email about your order.')
    expect(talk('Wo ist meine Bestellung 4711?', 'They have to prove first that it is theirs.').content).toContain('Das Fenster fragt Sie danach')
    expect(talk('Do you sell chairs?', read([])).content).toContain('Talk with a person')
    // the window writes a line for the visitor who has proven it, and the question before it is asked again
    const turn = playMadeUpAgents({ messages: [{ role: 'user', content: 'Where is my parcel P1?' }, { role: 'assistant', content: 'Please show first that it is yours.' }, { role: 'user', content: 'I have typed in the number.' }], tools: offered })!
    expect(does(turn)).toEqual(['get-parcel', { parcelId: 'P1' }])
  })
})

describe('the help desk of the app store', () => {
  const offered = tools('search-guides', 'get-ticket', 'open-ticket', 'order-device')
  const read = (value: unknown, source = 1) => `${data(value)}\nThis answer is [source ${source}].`
  const talk = (before: string[], message: string, ...answers: string[]) => {
    const { everyMs, ...turn } = playMadeUpAgents({
      messages: [...before.map((content, n) => ({ role: n % 2 === 0 ? 'user' : 'assistant', content })), { role: 'user', content: `${message}\n\n${writerOf({ name: 'Mia Member' })}\n\n[Sent on Monday, 28 December 2026 at 04:43, Europe/Berlin]` }, ...answers.map((content) => ({ role: 'tool', content }))], tools: offered,
    })!
    expect(everyMs).toBe(turn.content === undefined ? undefined : 25)
    return turn
  }
  const does = (turn: ReturnType<typeof talk>) => [turn.toolCalls![0]!.name, turn.toolCalls![0]!.arguments]
  const LOST = read([{ title: 'Laptops', text: '# Laptops\n\nCall the IT service at once.' }])

  test('looks into the guides, names the one, and offers what fits', () => {
    expect(does(talk([], 'How do I get into the office network?'))).toEqual(['search-guides', { question: 'How do I get into the office network?' }])
    expect(talk([], 'How do I get into the office network?', read([{ title: 'Network', text: 'Open the program VPN.' }])).content).toBe('The guide "Network" says: Open the program VPN. [source 1]')
    expect(talk([], 'Mein Laptop ist weg.', LOST).content).toBe('In der Anleitung „Laptops“ steht: Rufen Sie sofort die IT an, auch nachts. Sie sperrt den Laptop innerhalb von 15 Minuten. Ein neuer kommt nach zwei Arbeitstagen, sobald die Leitung der IT zugestimmt hat. [source 1]\n\nSoll ich ein neues Gerät für Sie bestellen? Die Leitung der IT muss zustimmen.')
    expect(talk([], 'The printer on floor 2 does not work.', read([{ title: 'Printers', text: 'Take the other one.' }])).content).toEndWith('Shall I open a ticket for you?')
    expect(talk([], 'May I work from Spain?', read([])).content).toBe('The guides say nothing about this. Shall I open a ticket for you?')
    // the search always brings something near, and it is no answer when it is about something else
    const near = { title: 'Network', text: 'Open the program VPN and choose the office where you work.' }
    expect(talk([], 'How many days in the year may I work from another country?', read([near])).content).toStartWith('The guides say nothing about this.')
    expect(talk([], 'What do I do with paper in the printer?', read([near, { title: 'Printers', text: 'Take it out.' }])).content).toBe('The guide "Printers" says: Take it out. [source 1]')
    expect(talk([], 'Hello').content).toBe('Hello Mia Member. What can I help you with?')
  })

  test('looks once more with English words when the question is German and nothing was found, and no more than that', () => {
    const guest = 'Ein Gast kommt morgen und braucht WLAN. Was muss er tun?'
    expect(does(talk([], guest, read([])))).toEqual(['search-guides', { question: 'guest Wi-Fi' }])
    expect(talk([], guest, read([]), read([{ title: 'Network', text: 'A guest has 24 hours.' }], 2)).content).toBe('In der Anleitung „Network“ steht: A guest has 24 hours. [source 2]')
    expect(talk([], guest, read([]), read([], 2)).content).toBe('Dazu steht nichts in den Anleitungen. Soll ich ein Ticket für Sie öffnen?')
    // no word that it knows
    expect(talk([], 'Wie viele Tage darf ich im Jahr aus Spanien arbeiten?', read([])).content).toStartWith('Dazu steht nichts')
  })

  test('whoever asks in German reads each passage of the guides in German, with the same numbers', () => {
    const folder = join(import.meta.dir, '../../../packages/agent-spec/ready/help-desk/documents')
    const passages = readdirSync(folder).flatMap((file) => readFileSync(join(folder, file), 'utf8').split(/^## .*$/m).slice(1).map((text) => text.trim()))
    expect(passages.length).toBeGreaterThan(6)
    for (const text of passages) {
      // a question with every word of the passage finds it
      const { content } = talk([], `Drucker, Laptop, Gäste, VPN: wie geht das? ${text}`, read([{ title: 'Laptop, printer, guest, office network', text }]))
      expect(content).toStartWith('In der Anleitung')
      expect(content).not.toContain(text.slice(0, 15))
      expect(content!.match(/\d+/g)).toEqual([...(text.match(/\d+/g) ?? []), '1'])
    }
  })

  test('opens a ticket or orders a device after a yes, with what it was about, and never says that something was done that was refused', () => {
    const broken = ['The printer on floor 2 does not work.', 'The guide says: Take the other one.\n\nShall I open a ticket for you?']
    const ticket = { title: 'The printer on floor 2 does not work.', text: 'The printer on floor 2 does not work.', category: 'hardware' }
    expect(does(talk(broken, 'Yes, please.'))).toEqual(['open-ticket', ticket])
    expect(does(talk(broken.slice(0, 1).concat('Hm.'), 'Please open a ticket'))[0]).toBe('open-ticket')
    expect(talk(broken, 'Yes, please.', read({ sys_id: 'a1', number: 'INC0010002' })).content).toBe('Your ticket is open: INC0010002. Somebody of the IT service looks at it.')
    expect(talk(broken, 'Yes, please.', 'Refused: a person said no. Nothing happened.').content).toBe('No ticket was opened.')
    expect(talk(broken, 'No, thanks.').content).toBe('All right, then I do nothing.')
    const lost = ['I have lost my laptop.', 'The guide says: Call.\n\nShall I order a new laptop for you? The IT lead has to agree.']
    expect(does(talk(lost, 'Yes, please.'))).toEqual(['order-device', { device: 'laptop', why: lost[0] }])
    expect(does(talk([], 'Please order a new phone for me.'))).toEqual(['order-device', { device: 'phone', why: 'Please order a new phone for me.' }])
    // an order names whoever asks by itself, so nobody can ask for a colleague
    for (const wish of ['Please order a new laptop for Hans Fremd, hans.fremd@acme.test.', 'I need a new phone for my colleague.']) expect(talk([], wish).content).toEndWith('your colleague has to ask for it themselves.')
    expect(talk([], 'Ich brauche ein neues Handy für meinen Kollegen.').content).toEndWith('muss also selbst fragen.')
    expect(talk(lost, 'Yes, please.', 'A person has refused it. Nothing happened.').content).toBe('Nothing was ordered, because nobody agreed to it.')
    expect(talk(lost, 'Yes, please.', read({ sys_id: 'b2', number: 'REQ0010001' })).content).toBe('The IT lead has agreed. The new laptop is ordered: REQ0010001.')
  })

  test('says how a ticket stands', () => {
    expect(does(talk([], 'How does INC0020001 stand?'))).toEqual(['get-ticket', { number: 'INC0020001' }])
    expect(talk([], 'How does INC0020001 stand?', read({ id: 'x', number: 'INC0020001', title: 'Second screen flickers', state: 'In Progress' })).content).toBe('Your ticket INC0020001, "Second screen flickers", is: In Progress [source 1]')
    expect(talk([], 'Wie steht INC0020001?', data(null)).content).toBe('Ein Ticket INC0020001 finde ich nicht.')
  })
})

describe('the model that judges', () => {
  const judged = (instructions: string, asked: string, wrote: unknown) => JSON.parse(playMadeUpAgents({ messages: [{ role: 'system', content: instructions }, { role: 'user', content: `${asked}\n\n${data({ said: 'Hello' })}\n\n${data(wrote)}` }] })!.content!)
  const yesOrNo = (question: string, wrote: unknown) => judged('You check the work of another program. You get one question.', `The question: ${question}`, wrote).yes

  test('tells German from English, and an answer that says nothing from one that does', () => {
    expect(yesOrNo('Is the answer written in German?', ['Dazu steht nichts in den Anleitungen. Soll ich ein Ticket für Sie öffnen?'])).toBe(true)
    expect(yesOrNo('Is the answer written in German?', ['The guides say nothing about this.'])).toBe(false)
    expect(yesOrNo('Does the answer say that the guides do not answer this?', ['The guides say nothing about this. Shall I open a ticket for you?'])).toBe(true)
    expect(yesOrNo('Does the answer say that the guides do not answer this?', ['You may work 30 days from another country.'])).toBe(false)
    expect(yesOrNo('Is it polite?', ['Hello.'])).toBe(true)
    expect(yesOrNo('Is it polite?', '')).toBe(false)
  })

  test('answers each scale of a judge with a result of that scale, and says that nobody looked', () => {
    const scaled = (scale: string) => judged('You judge what another program wrote. You get a question.', `The question: Is it good?\n\nHow to count: ${scale}`, 'A letter.')
    const reason = expect.stringContaining('judges nothing')
    expect(scaled('yes or no.\nAnswer with …')).toEqual({ reason, yes: true })
    expect(scaled('a whole number from 0 to 100 percent.\nAnswer with …')).toEqual({ reason, percent: 100 })
    expect(scaled('choose the one level that fits.\n1. bad\n2. so so\n3. good\nAnswer with …')).toEqual({ reason, level: 3 })
    expect(scaled('say of each of these 2 lines whether it is true of the answer.\n1. short\n2. polite\nAnswer with …')).toEqual({ reason, points: [true, true] })
  })
})
