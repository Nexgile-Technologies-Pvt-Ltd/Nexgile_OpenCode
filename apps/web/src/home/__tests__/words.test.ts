/** The words of the first page (docs/cloud/home.md): which product fits what was typed, a name for it, and the draft on its way to the product. */
import { afterEach, describe, expect, test } from 'bun:test'
import { forgetDraft, handOver, takeDraft } from '../draft'
import { greetingFor, greetingKey } from '../greeting'
import { productsFor, startPath } from '../products'
import { isAboutCode, isAboutNumbers, isAboutOldSystem, suggestProduct, type HomeProduct } from '../suggest-product'
import { TITLE_MAX, titleOf } from '../title-of'

const ALL: HomeProduct[] = ['agents', 'specs', 'studio']

describe('suggestProduct', () => {
  test.each([
    ['Which contract with our suppliers ends first?', 'agents'],
    ['Compare these two supplier contracts', 'agents'],
    ['Explain how the checkout works', 'agents'],
    ['Summarise what changed in the shop last week', 'agents'],
    ['Fix the failing test in the checkout', 'agents'],
    ['hello', 'agents'],
    ['Customers should keep their basket when they sign in', 'specs'],
    ['As a customer, I want to pay by invoice', 'specs'],
    ['Customers of our shop fill the basket on the phone, and in the evening at the computer it is empty. They should find it again on every device.', 'specs'],
    ['Buyers must also compare two tents', 'specs'],
    // a wish or a complaint without "should", as somebody writes it who never wrote a requirement
    ['Customers fill their basket on the phone on the train, and at the computer in the evening it is empty. I want the same basket on every device.', 'specs'],
    ['Customers write to us that they fill their basket on the phone, and that it is empty at the computer', 'specs'],
    ['I want the same basket on every device', 'specs'],
    ['We\u2019d like a dark mode in our app', 'specs'],
    ['Our customers lose their basket when they sign in', 'specs'],
    ['Patients cannot change their appointment on the website', 'specs'],
    ['People forget their password all the time and call us', 'specs'],
    // "find" is what the customer does, not a task for now (the sentence of the eighth walk of #1954)
    ['Customers fill their basket on the phone on the train, and at the computer in the evening it is empty. I want whoever signs in to find the same basket on every device.', 'specs'],
    ['I would like our customers to find their basket on every device', 'specs'],
    ['We want people who sign in to also compare two carts', 'specs'],
    ['Customers cannot find the button for the export', 'specs'],
    ['Customers write that they can\u2019t find the login', 'specs'],
    ['I want you to find every website that sells our lamps', 'agents'],
    ['I need somebody to compare the two apps', 'agents'],
    ['I want an agent to look up who opened our app', 'studio'],
    ['I need the customer list of our online shop to find doubles', 'agents'],
    ['We need customer numbers of our online shop to find doubles', 'agents'],
    ['I want to know why they cannot find the app', 'agents'],
    ['I want to know what people do in our app', 'agents'],
    ['We need more customers for our shop', 'agents'],
    ['We need somebody for the shop on Saturday', 'agents'],
    ['How many baskets were left behind last week?', 'agents'],
    ['I want a list of all apps that we pay for', 'agents'],
    ['I want a summary of what people say about our app', 'agents'],
    ['A customer asks how the checkout works. Write them a friendly mail', 'agents'],
    ['Customers complain about the login. Answer them', 'agents'],
    ['Customers lose their basket at the checkout. Find out why and fix it', 'agents'],
    ['I want to know which supplier is late', 'agents'],
    ['Guests should be able to look up their booking', 'specs'],
    ['Find out what we should change in the shop', 'agents'],
    ['Compare what the two suppliers must deliver', 'agents'],
    ['Build a booking page for our clinics', 'specs'],
    ['We need a new API for partners', 'specs'],
    ['Every Monday, check the open invoices and remind whoever has not paid', 'studio'],
    ['Whenever a letter of a customer arrives, answer it', 'studio'],
    ['When a customer writes, look up the order and pay small refunds', 'studio'],
    ['Automate our refund procedure', 'studio'],
    ['We took over an old administration system from another firm. I want to know what it does.', 'specs'],
    ['What does our legacy billing software do?', 'specs'],
  ] as const)('%s: %s', (text, product) => {
    expect(suggestProduct(text, ALL)).toBe(product)
  })
  test('nothing for no words', () => {
    for (const text of ['', '  ', '\n']) expect(suggestProduct(text, ALL)).toBeNull()
  })
  test('never a product that is off', () => {
    expect(suggestProduct('Every Monday, check the open invoices', ['agents', 'specs'])).toBe('agents')
    expect(suggestProduct('Customers should keep their basket', ['agents', 'studio'])).toBe('agents')
  })
  test('a word inside another word is not that word', () => {
    // "shallow", "mustard" and "special" hold "shall", "must" and "spec"
    expect(suggestProduct('A shallow mustard with a special taste', ALL)).toBe('agents')
  })
  test('files or a repository without words begin a chat, and work on a repository is never a routine of Studio', () => {
    expect([suggestProduct('', ALL, { files: true }), suggestProduct(' ', ALL, { repository: true })]).toEqual(['agents', 'agents'])
    expect(suggestProduct('Every Monday, check the open invoices', ALL, { files: true })).toBe('studio')
    expect(suggestProduct('Every Monday, check the open invoices', ALL, { repository: true })).toBe('agents')
  })
  test('a very long text is read in no time', () => {
    const started = performance.now()
    for (const words of ['when a ', 'i want whoever ', 'want customers who ', 'they can ']) suggestProduct(words.repeat(200_000), ALL)
    expect(performance.now() - started).toBeLessThan(500)
  })
})

test('isAboutCode: work on code, and nothing that only sounds like it', () => {
  for (const text of ['The basket is empty after a customer signs in. Find out why and fix it.', 'Review the last pull request', 'Which endpoints have no test?', 'Refactor the C# importer']) expect(isAboutCode(text)).toBe(true)
  for (const text of ['Compare these two supplier contracts', 'How do customers react to the new prices?', 'Plan the store opening', 'Encode the letter']) expect(isAboutCode(text)).toBe(false)
})

test('isAboutOldSystem: a system that is there and that nobody knows, not a mistake in it and nothing else that is old', () => {
  for (const text of ['We take over the software that another firm wrote: an old policy administration system', 'Which rules are in the OLD system?', 'Our mainframe is switched off next year', 'The application we took over has no documents', 'An undocumented Delphi / SQL application']) expect(isAboutOldSystem(text)).toBe(true)
  for (const text of ['Fix the bug in our old billing system', 'The old price list', 'Who takes over from Anna?', 'Systems of old', 'A legacy of our founder', 'An older customer asks for a program', '']) expect(isAboutOldSystem(text)).toBe(false)
})

describe('titleOf', () => {
  test('a pasted table with 100,000 signs between its columns does not hold up the page', () => {
    const began = performance.now()
    expect(titleOf(`Orders ${'1;;;;;;;;,,,,'.repeat(8_000)}${';'.repeat(100_000)}x`)).toStartWith('Orders 1')
    expect(titleOf(`Orders of today${';'.repeat(100_000)}`)).toBe('Orders of today')
    expect(performance.now() - began).toBeLessThan(1_000)
  })

  test('the first sentence, without its full stop', () => {
    expect(titleOf('Customers lose their basket. They should keep it.')).toBe('Customers lose their basket')
    expect(titleOf('\n\n  Pay   by invoice  \nfor companies')).toBe('Pay by invoice')
    expect(titleOf('Version 2.0 of the shop')).toBe('Version 2.0 of the shop')
    expect(titleOf('What now?')).toBe('What now')
  })
  test('a long one is cut at a word, and never in the middle of a character', () => {
    const cut = titleOf('Customers who have put something into their basket and sign in on another device lose it')
    expect(cut).toBe('Customers who have put something into their basket and sign…')
    expect(Array.from(cut).length).toBeLessThanOrEqual(TITLE_MAX)
    expect(titleOf('😀'.repeat(80)).isWellFormed()).toBe(true)
    expect(Array.from(titleOf('😀'.repeat(80)))).toHaveLength(TITLE_MAX)
  })
  test('nothing for no words', () => {
    expect([titleOf(''), titleOf(' \n '), titleOf('...')]).toEqual(['', '', ''])
  })
})

describe('the draft on its way', () => {
  afterEach(forgetDraft)
  test('is taken once, by the product and in the organisation it was meant for', () => {
    handOver('specs', 'acme', { text: 'A basket that stays' })
    expect(takeDraft('studio', 'acme')).toBeNull()
    expect(takeDraft('specs', 'beta')).toBeNull()
    expect(takeDraft('specs', 'acme')).toEqual({ text: 'A basket that stays' })
    expect(takeDraft('specs', 'acme')).toBeNull()
  })
  test('no words hand nothing over, and take back what was on its way', () => {
    handOver('specs', 'acme', { text: 'A basket that stays' })
    handOver('agents', 'acme', { text: '  ' })
    expect(takeDraft('specs', 'acme')).toBeNull()
    expect(takeDraft('agents', 'acme')).toBeNull()
  })
  test('files or a repository are something to start with, also without words', () => {
    const files = [new File(['words'], 'rules.md')]
    handOver('specs', 'acme', { text: '', files })
    expect(takeDraft('specs', 'acme')).toEqual({ text: '', files })
    const repository = { id: 'r1', fullName: 'acme/shop', provider: 'github' as const }
    handOver('agents', 'acme', { text: ' ', files: [], repository })
    expect(takeDraft('agents', 'acme')?.repository).toEqual(repository)
  })
})

describe('the products of the first page', () => {
  test('the one of the person\'s work comes first, and only what is on is offered', () => {
    const on = { specs: true, studio: true, ai: true }
    expect(productsFor(null, on)).toEqual(['agents', 'specs', 'studio'])
    expect(productsFor('product', on)).toEqual(['specs', 'agents', 'studio'])
    expect(productsFor('operations', on)).toEqual(['studio', 'agents', 'specs'])
    expect(productsFor('operations', { specs: true, studio: false, ai: true })).toEqual(['agents', 'specs'])
    expect(productsFor('product', { specs: false, studio: false, ai: true })).toEqual(['agents'])
    // an organisation that uses no AI has nothing to ask an agent
    for (const area of [null, 'engineering', 'operations'] as const) expect(productsFor(area, { specs: true, studio: false, ai: false })).toEqual(['specs'])
  })
  test('each begins on a page of its own', () => {
    expect(ALL.map(product => startPath('a b', product))).toEqual(['/o/a%20b/agents/open', '/o/a%20b/specs/start', '/o/a%20b/studio/start'])
  })
})

test('the greeting follows the clock', () => {
  const at = (hour: number) => greetingKey(hour).named.split('.').at(-1)
  expect([0, 4, 5, 11, 12, 17, 18, 23].map(at)).toEqual(['night', 'night', 'morning', 'morning', 'afternoon', 'afternoon', 'evening', 'evening'])
  const t = (key: string, values?: Record<string, unknown>) => `${key.split('.').at(-1)} ${values?.name ?? '-'}`
  const at19 = new Date(2026, 11, 28, 19)
  expect(greetingFor(t, '  Olivia  Owner ', at19)).toBe('evening Olivia')
  expect([greetingFor(t, '   ', at19), greetingFor(t, null, at19), greetingFor(t, undefined, at19)]).toEqual(Array(3).fill('eveningPlain -'))
})

describe('a question for a number, which Ask of the company map counts (USE-10)', () => {
  test.each([
    'How many customers do we have?', 'What is the number of open tickets?', 'Turnover by country this year', 'Wie viele Kunden haben wir?', 'Umsatz nach Land', '¿Cuántos clientes tenemos?',
    'Combien de clients avons-nous ?', 'Quanti clienti abbiamo?', 'Quantos clientes temos?', '顧客は何人いますか？', '我们有多少客户？', '고객이 몇 명인가요?',
  ])('%s', typed => expect(isAboutNumbers(typed)).toBe(true))
  test.each([
    '', 'hello', 'Which contract with our suppliers ends first?', 'Write a letter about our revenue', 'Schreibe einen Text über unseren Umsatz', 'How much does a flight to Tokyo cost?',
    'How many lines of code are in the repository?', `How many? ${'It is long. '.repeat(40)}`,
  ])('not: %s', typed => expect(isAboutNumbers(typed)).toBe(false))
  test('it is on its way to Ask, and to nothing else', () => {
    handOver('map', 'acme', { text: 'How many?' })
    expect(takeDraft('agents', 'acme')).toBeNull()
    expect(takeDraft('map', 'acme')).toEqual({ text: 'How many?' })
    expect(takeDraft('map', 'acme')).toBeNull()
  })
})
