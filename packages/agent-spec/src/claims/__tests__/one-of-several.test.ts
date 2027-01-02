import { describe, expect, test } from 'bun:test'
import { canBeOneOf, oneOfSeveral, type SearchedAnswer, standsBesideOthers } from '../index.ts'

const HAMBURG = { id: 'K-4711', name: 'Anna Miller', email: 'anna.miller@one.test', city: 'Hamburg', birthday: '1980-04-03', phone: '+49 170 1234567', status: 'active' }
const BERLIN = { id: 'K-0815', name: 'Anna Miller', email: 'a.miller@two.test', city: 'Berlin', birthday: '1991-11-30', phone: '+49 30 7654321', status: 'closed' }
const MUNICH = { id: 'K-9000', name: 'Anna Miller', email: 'anna@three.test', city: 'München', birthday: '1975-01-20', phone: '+49 89 5550001', status: 'active' }
const ALL = [HAMBURG, BERLIN, MUNICH]
const search = (output: unknown, input: unknown = { query: 'Anna Miller' }): SearchedAnswer => ({ input: input as never, output: output as never })
const LETTER = 'I have moved, please change my address to Lindenstrasse 5.\nAnna Miller'

/** What is said of an action on the customer in Hamburg. */
const look = (texts: string[], answers: SearchedAnswer[] = [search(ALL)], input: unknown = { customer_id: 'K-4711', street: 'Lindenstrasse 5' }, fields?: string[]) =>
  oneOfSeveral({ input: input as never, answers, texts, ...(fields && { fields }) })
const tells = (...given: Parameters<typeof look>) => look(...given).map(({ tells: what, said }) => (said === undefined ? what : `${what}: ${said}`))

describe('three customers with one name', () => {
  test('nothing says which one: all of them stand side by side, with what tells them apart', () => {
    expect(look([LETTER])).toEqual([{
      paths: ['/customer_id'], by: 'name', name: 'Anna Miller', tells: 'nothing', isTheirs: false, more: 0, from: { answer: 0, list: '' },
      took: { key: 'K-4711', name: 'Anna Miller', values: [{ field: 'email', value: 'anna.miller@one.test' }, { field: 'phone', value: '+49 170 1234567' }, { field: 'city', value: 'Hamburg' }, { field: 'birthday', value: '1980-04-03' }, { field: 'status', value: 'active' }] },
      others: [
        { key: 'K-0815', name: 'Anna Miller', values: [{ field: 'email', value: 'a.miller@two.test' }, { field: 'phone', value: '+49 30 7654321' }, { field: 'city', value: 'Berlin' }, { field: 'birthday', value: '1991-11-30' }, { field: 'status', value: 'closed' }], puts: { '/customer_id': 'K-0815' } },
        { key: 'K-9000', name: 'Anna Miller', values: expect.any(Array), puts: { '/customer_id': 'K-9000' } },
      ],
    }])
  })

  test.each([
    ['the town', 'Anna Miller, Hamburg'],
    ['the address of the sender', 'From: Anna.Miller@one.test\n\nI have moved. Anna Miller'],
    ['the number', 'Customer K-4711, Anna Miller'],
    ['the number, as people write it', 'Customer K 4711, Anna Miller'],
    ['the telephone, written for inland', 'Anna Miller, 0170 / 123 45 67'],
    ['the day of birth, in words', 'Anna Miller, born 3 April 1980'],
    ['the day of birth, as in Germany', 'Anna Miller, geb. 03.04.1980'],
  ])('the case says it with %s: nobody is asked', (_, text) => {
    expect(look([text])).toEqual([])
  })

  test.each([
    ['the town', 'I live in Berlin now. Anna Miller', 'Berlin'],
    ['a town with an umlaut, written without it', 'Anna Miller, Munchen', 'Munchen'],
    ['the address', 'From: a.miller@two.test\nAnna Miller', 'a.miller@two.test'],
    ['the number', 'My number is K-0815. Anna Miller', 'K-0815'],
    ['the day', 'Anna Miller, 30 November 1991', '30 November 1991'],
  ])('it says another one, with %s', (_, text, said) => {
    const [found] = look([text])
    expect(found).toMatchObject({ tells: 'other', said })
    expect(found!.others[0]!.key).toBe(said.startsWith('Mun') ? 'K-9000' : 'K-0815')
  })

  test('something of both, and what says more wins', () => {
    expect(tells(['I have moved from Hamburg to Berlin. Anna Miller'])).toEqual(['both: Berlin'])
    // a number says more than a town
    expect(look(['I have moved to Berlin. Anna Miller, K-4711'])).toEqual([])
    expect(tells(['I have moved to Hamburg. Anna Miller, K-0815'])).toEqual(['other: K-0815'])
  })

  test('what stands in a field about the state says nothing', () => {
    expect(tells(['My account is closed, please open it. Anna Miller'])).toEqual(['nothing'])
  })

  test('an email that is sent to one of them', () => {
    expect(look([LETTER], undefined, { to: ['anna.miller@one.test'], text: 'Dear Anna Miller, it is done.' })).toMatchObject([{ paths: ['/to/0'], took: { key: 'anna.miller@one.test' }, others: [{ puts: { '/to/0': 'a.miller@two.test' } }, {}] }])
  })

  test('two fields that come from one record are one choice', () => {
    const [found, ...rest] = look([LETTER], undefined, { customer: { id: 'K-4711', mail: 'anna.miller@one.test' }, status: 'active' })
    expect(rest).toEqual([])
    expect(found).toMatchObject({ paths: ['/customer/id', '/customer/mail'] })
    expect(found!.others[0]!.puts).toEqual({ '/customer/id': 'K-0815', '/customer/mail': 'a.miller@two.test' })
  })

  test('which answer and which list of it they stood in, so that a page can call their fields what the package calls them', () => {
    const answer = { found: 3, page: { customers: ALL } }
    expect(look([LETTER], [search({ id: 1 }), search(answer)])[0]!.from).toEqual({ answer: 1, list: 'page.customers' })
    expect(look([LETTER], [search({ content: [{ text: JSON.stringify(answer) }] })])[0]!.from).toEqual({ answer: 0, list: 'content.text.page.customers' })
  })

  test('a number stays a number, and where the other record has none nobody can put it there', () => {
    const rows = [{ id: 12, name: 'Anna Miller' }, { id: 13, name: 'Anna Miller' }, { id: 14, name: 'Anna Miller', email: 'x@y.test' }]
    expect(look([LETTER], [search(rows)], { id: 12 })[0]!.others.map(({ puts }) => puts)).toEqual([{ '/id': 13 }, { '/id': 14 }])
    expect(look([LETTER], [search(rows)], { to: 'x@y.test', id: 14 })[0]!.others.map(({ puts }) => puts)).toEqual([null, null])
  })
})

describe('names', () => {
  const two = (a: object, b: object) => [search([{ id: 'K-1', ...a }, { id: 'K-2', ...b }])]
  const of = (text: string, answers: SearchedAnswer[]) => tells([text], answers, { id: 'K-1' })

  test.each([
    ['in two fields', two({ first_name: 'Anna', last_name: 'Miller' }, { first_name: 'Anna', last_name: 'Miller' }), 'Anna Miller'],
    ['with the last name first', two({ name: 'Miller, Anna' }, { name: 'Anna Miller' }), 'Anna Miller'],
    ['with an umlaut', two({ name: 'Jörg Müller' }, { name: 'Joerg Mueller' }), 'Jörg Müller'],
    ['deeper in the record', two({ properties: { firstname: 'Anna', lastname: 'Miller' } }, { properties: { firstname: 'ANNA', lastname: 'MILLER' } }), 'Anna Miller'],
    ['of a company', two({ company: 'Northwind Ltd' }, { company: 'Northwind Ltd' }), 'We are Northwind Ltd.'],
  ])('%s', (_, answers, text) => {
    expect(of(text, answers)).toEqual(['nothing'])
  })

  test('whoever is called exactly so is meant, and not somebody with one name more', () => {
    const [exact, longer] = [{ id: 'K-1', name: 'Anna Miller' }, { id: 'K-2', name: 'Anna Miller-Jones' }]
    expect(look([LETTER], [search([exact, longer])], { id: 'K-1' })).toEqual([])
    expect(tells([LETTER], [search([exact, longer])], { id: 'K-2' })).toEqual(['other: Anna Miller'])
    // and when the letter says the longer one, that one is right
    expect(look(['Anna Miller-Jones'], [search([exact, longer])], { id: 'K-2' })).toEqual([])
  })

  test('a search by a part of the name', () => {
    const all = [search([{ id: 'K-1', name: 'Anna Miller' }, { id: 'K-2', name: 'Bob Miller' }], { q: 'Miller' })]
    expect(of('Miller has written', all)).toEqual(['nothing'])
    expect(of('Anna Miller has written', all)).toEqual([])
    expect(of('Bob Miller has written', all)).toEqual(['other: Bob'])
  })

  test('a list of everybody, without a search', () => {
    expect(tells([LETTER], [search([...ALL, { id: 'K-1', name: 'Bob Smith', city: 'Bremen' }], {})])).toEqual(['nothing'])
  })

  test('nobody has said the name, so nobody has looked for one of them: a list that is worked through', () => {
    const overdue = [search(ALL, { overdue: true })]
    expect(look([], overdue)).toEqual([])
    expect(look(['Send a reminder to each customer who owes us something.'], overdue)).toEqual([])
  })
})

describe('what other answers say', () => {
  const ticket = (more: object): SearchedAnswer => search({ id: 'T-55', subject: 'My address', body: LETTER, ...more }, { ticket: 'T-55' })

  test('the ticket says who has written it', () => {
    expect(look([], [ticket({ requester_id: 'K-4711' }), search(ALL)])).toEqual([])
    expect(look([], [ticket({ requester: { email: 'ANNA.MILLER@one.test' } }), search(ALL)])).toEqual([])
    expect(tells([], [ticket({ requester_id: 'K-0815' }), search(ALL)])).toEqual(['other: K-0815'])
    expect(tells([], [ticket({}), search(ALL)])).toEqual(['nothing'])
  })

  test('reading more about the one who was taken proves nothing', () => {
    const more = search({ id: 'K-4711', name: 'Anna Miller', city: 'Hamburg', email: 'anna.miller@one.test' }, { customer_id: 'K-4711' })
    expect(tells([LETTER], [search(ALL), more])).toEqual(['nothing'])
    expect(tells([LETTER], [search(ALL), search([HAMBURG], { query: 'Anna Miller Hamburg' })])).toEqual(['nothing'])
    // the first page of the same search
    expect(tells([LETTER], [search([HAMBURG], { query: 'Anna Miller', limit: 1 }), search(ALL)])).toEqual(['nothing'])
  })

  test('but it can bring what the case asks for: the number of an order that only one of them has', () => {
    const text = 'Order A-77 has not come. Anna Miller'
    const orders = (of: string, ...numbers: string[]) => search(numbers.map((number) => ({ number, total: '10.00' })), { customer_id: of })
    expect(look([text], [search(ALL), orders('K-4711', 'A-77', 'A-12'), orders('K-0815', 'A-90')])).toEqual([])
    expect(tells([text], [search(ALL), orders('K-4711', 'A-12'), orders('K-0815', 'A-77', 'A-90')])).toEqual(['other: A-77'])
  })

  test('a narrower search with what the letter says', () => {
    const rows = ALL.map(({ id, name }) => ({ id, name }))
    expect(look(['Anna Miller, Hamburg'], [search(rows), search([{ id: 'K-4711', name: 'Anna Miller' }], { query: 'Anna Miller', city: 'Hamburg' })])).toEqual([])
  })
})

describe('one of a few that stand in a list', () => {
  const orders = search([{ id: 'A-77', total: '12.00', placed_at: '2026-12-28' }, { id: 'A-78', total: '40.00', placed_at: '2026-12-30' }], { customer_id: 'K-4711' })
  const of = (text: string, answer = orders) => look([text], [answer], { order_id: 'A-78' })

  test('is told, and nobody is asked because of it: who reads it decides what that means', () => {
    expect(of('Please cancel my order.')).toMatchObject([{ by: 'list', name: null, tells: 'nothing', took: { key: 'A-78' }, others: [{ key: 'A-77', puts: { '/order_id': 'A-77' } }] }])
    expect(of('Please cancel A-77.')).toMatchObject([{ by: 'list', tells: 'other', said: 'A-77' }])
    expect(of('Please cancel A-78.')).toEqual([])
    expect(of('Please cancel the order of 30 December 2026.')).toEqual([])
    expect(of('Please cancel the one over EUR 40,00.')).toEqual([])
  })

  test('a list of kinds, or a long one, is no choice of somebody', () => {
    expect(of('Please cancel my order.', { ...orders, input: {} })).toEqual([])
    expect(of('Please cancel my order.', search(Array.from({ length: 11 }, (_, at) => ({ id: `A-${70 + at}` })), { customer_id: 'K-4711' }))).toEqual([])
  })
})

describe('how an answer looks', () => {
  test('a list deeper in it, nodes, and a server of tools that gives text', () => {
    expect(tells([LETTER], [search({ data: { customers: { edges: ALL.map((node) => ({ node })) } } })])).toEqual(['nothing'])
    expect(tells([LETTER], [search({ content: [{ type: 'text', text: JSON.stringify({ results: ALL }) }] })])).toEqual(['nothing'])
    expect(tells([LETTER], [search(JSON.stringify(ALL))])).toEqual(['nothing'])
  })

  test('two files of one mail: its subject is the name of the mail, and each file has one of its own', () => {
    const [prices, map] = [{ file: 'file-1a', name: 'prices.txt', mail: 'AAk1', subject: 'Our prices' }, { file: 'file-2b', name: 'map.png', mail: 'AAk1', subject: 'Our prices' }]
    const mails = search([{ mail: 'AAk1', fromName: 'Otto Outside', subject: 'Our prices' }], { from: 'otto@one.test' })
    const files = search([prices, map], { mails: ['AAk1'] })
    expect(look(['Make a page of it.'], [mails, files], { picture: 'file-2b' }).filter(({ by }) => by === 'name')).toEqual([])
    // without a name of its own, a ticket is called like its subject
    const tickets = search([{ ticket: 'T-1001', subject: 'Broken lamp' }, { ticket: 'T-1002', subject: 'Broken lamp' }], { query: 'Broken lamp' })
    expect(look(['Please close the ticket "Broken lamp".'], [tickets], { ticket: 'T-1001' })).toMatchObject([{ by: 'name', name: 'Broken lamp' }])
  })

  test('the key that the package names', () => {
    const rows = [{ account: 'north', name: 'Anna Miller' }, { account: 'south', name: 'Anna Miller' }]
    expect(look([LETTER], [search(rows)], { account: 'north' })).toEqual([])
    expect(tells([LETTER], [{ ...search(rows), keys: ['account'] }], { account: 'north' })).toEqual(['nothing'])
  })

  test('the same record twice is one', () => {
    expect(look([LETTER], [search([HAMBURG, { ...HAMBURG }])])).toEqual([])
    expect(look([LETTER], [search([HAMBURG, { ...HAMBURG }, BERLIN])])[0]!.others).toHaveLength(1)
  })

  test('one answer, none, and values that only look alike', () => {
    expect(look([LETTER], [search([HAMBURG])])).toEqual([])
    expect(look([LETTER], [])).toEqual([])
    expect(look([LETTER], undefined, { city: 'Hamburg', status: 'active', note: 'Call her' })).toEqual([])
  })

  test('many hits: the count, and five of them', () => {
    const rows = Array.from({ length: 40 }, (_, at) => ({ id: `K-${1000 + at}`, name: 'Anna Miller' }))
    expect(look([LETTER], [search(rows)], { id: 'K-1003' })).toMatchObject([{ others: { length: 5 }, more: 34 }])
  })

  test('only the fields that were chosen by a model', () => {
    expect(look([LETTER], undefined, { customer_id: 'K-4711' }, ['text'])).toEqual([])
    expect(tells([LETTER], undefined, { customer_id: 'K-4711' }, ['customer_id'])).toEqual(['nothing'])
    expect(canBeOneOf({ text: 'Dear Anna' })).toBe(false)
    expect(canBeOneOf({ customer_id: 'K-4711' }, ['text'])).toBe(false)
    expect(canBeOneOf({ lines: [{ id: 4 }] })).toBe(true)
  })

  test('what was read with the access of a person says so', () => {
    expect(look([LETTER], [{ ...search(ALL), isTheirs: true }])[0]!.isTheirs).toBe(true)
  })
})

test('a long case with long answers is looked at in a moment', () => {
  const rows = Array.from({ length: 5_000 }, (_, at) => ({ id: `K-${10_000 + at}`, name: at % 50 === 0 ? 'Anna Miller' : `Customer ${at}`, city: `Town ${at}`, note: 'Has called about an invoice. '.repeat(5) }))
  const begin = performance.now()
  const long = `${'I have written to you before, and nobody has answered me. '.repeat(2_000)}\nAnna Miller`
  look([long], [search(rows.slice(0, 200)), ...Array.from({ length: 30 }, (_, at) => search({ id: `T-${at}`, body: long.slice(0, 5_000) }, { ticket: `T-${at}` }))], { id: 'K-10000' })
  expect(performance.now() - begin).toBeLessThan(3_000)
})

describe('only the first one was looked at', () => {
  const first = (input: unknown, output: unknown = [HAMBURG]) => search(output, input)
  const FIRST = { query: 'Anna Miller', limit: 1 }

  test('one was asked for with the name, and nobody knows whether there are others', () => {
    expect(look([LETTER], [first(FIRST)])).toEqual([{
      paths: ['/customer_id'], by: 'name', name: 'Anna Miller', tells: 'nothing', isTheirs: false, isCut: true, more: 0, others: [], from: { answer: 0, list: '' },
      took: { key: 'K-4711', name: 'Anna Miller', values: [{ field: 'name', value: 'Anna Miller' }, { field: 'email', value: 'anna.miller@one.test' }, { field: 'phone', value: '+49 170 1234567' }, { field: 'city', value: 'Hamburg' }, { field: 'birthday', value: '1980-04-03' }] },
    }])
    for (const how of [{ name: 'Anna Miller', $top: '1' }, { lastName: 'Miller', firstName: 'Anna', maxResults: 1, sort: 'name' }, { q: 'miller', page_size: 1, page: 1 }]) expect(look([LETTER], [first(how)])).toMatchObject([{ isCut: true }])
  })

  test.each([
    ['how many there are', { total: 3, customers: [HAMBURG] }],
    ['how many there are, as a text', { '@odata.count': '12', value: [HAMBURG] }],
    ['that there are more', { customers: [HAMBURG], has_more: true }],
    ['where the next ones are, in one address', { '@odata.nextLink': 'https://one.test/?skip=1', value: [HAMBURG] }],
    ['where the next ones are', { results: [HAMBURG], paging: { next: { after: '1' } } }],
    ['it in text of a server', { content: [{ type: 'text', text: JSON.stringify({ customers: [HAMBURG], nextPageToken: 'abc' }) }] }],
  ])('the answer says %s', (_, output) => expect(look([LETTER], [first({ query: 'Anna Miller' }, output)])).toMatchObject([{ isCut: true, more: 0 }]))

  test('there is only this one', () => {
    for (const output of [[HAMBURG], { total: 1, customers: [HAMBURG], has_more: false, next: null }, { customers: [{ ...HAMBURG, total: 120, orders: { count: 7 } }] }]) expect(look([LETTER], [first({ query: 'Anna Miller' }, output)])).toEqual([])
    // somebody has looked again
    expect(look([LETTER], [first(FIRST), first({ query: 'Anna Miller', limit: 20 })])).toEqual([])
    expect(look([LETTER], [first({ query: 'Anna Miller' }), first(FIRST)])).toEqual([])
  })

  test('with the others, they stand there', () => expect(look([LETTER], [first(FIRST), search(ALL)])).toMatchObject([{ others: [{ key: 'K-0815' }, { key: 'K-9000' }] }]))
  test('the case says that it is this one', () => {
    expect(look(['Anna Miller, Hamburg'], [first(FIRST)])).toEqual([])
    expect(look(['Anna Miller, K-4711'], [first(FIRST)])).toEqual([])
    expect(look([LETTER], [first({ query: 'Anna Miller', city: 'Hamburg', limit: 1 })])).toEqual([])
    expect(look([LETTER], [search({ from: 'anna.miller@one.test' }, { ticket: 7 }), first(FIRST)])).toEqual([])
  })
  test('the other town of the letter is no proof of another one, and says nothing for this one', () => expect(look(['Anna Miller, Berlin'], [first(FIRST)])).toMatchObject([{ isCut: true, tells: 'nothing' }]))
  test('nobody has said the name', () => expect(look(['Please help me.'], [first(FIRST)])).toEqual([]))
  test('the newest order of a customer', () => expect(look(['Where is my order? Anna Miller'], [search([{ id: 'O-1', total: 12 }], { customer: 'K-4711', limit: 1, sort: '-created' })], { order: 'O-1' })).toEqual([]))
  test('two fields of it are one choice', () => expect(look([LETTER], [first(FIRST)], { id: 'K-4711', mail: 'anna.miller@one.test' })).toMatchObject([{ paths: ['/id', '/mail'] }]))
  test('the program asks for the texts of the case then', () => {
    expect(standsBesideOthers({ input: { id: 'K-4711' }, answers: [first(FIRST)] })).toBe(true)
    expect(standsBesideOthers({ input: { id: 'K-9999' }, answers: [first(FIRST)] })).toBe(false)
  })
})

describe('an answer with a long page that was read from a picture', () => {
  const box = (at: number) => ({ text: `word${at}`, confidence: 0.98, boundingBox: { left: at % 90, top: Math.floor(at / 12), width: 7, height: 2 }, lineNumber: Math.floor(at / 12) })
  const page = (words: number) => ({ pages: [{ pageNumber: 1, lines: Array.from({ length: words / 12 }, (_, line) => ({ lineNumber: line, words: Array.from({ length: 12 }, (_, at) => box(line * 12 + at)) })) }] })
  const order = { order: { id: 'PO-77120', supplier: 'S-1001', lines: Array.from({ length: 30 }, (_, at) => ({ lineId: `L-${9000 + at}`, quantity: at })) } }

  // 46 invoices at once: the program stood still for 5 seconds, and nobody got a page
  test('each value of an action does not read the page again', () => {
    const input = { supplierId: 'S-1001', orderId: 'PO-77120', lines: order.order.lines.map(({ lineId }) => ({ lineId })) }
    const answers = [search(page(6_000), { file: 'F-1' }), search(order, { id: 'PO-77120' })]
    const begun = performance.now()
    for (let time = 0; time < 5; time++) expect(oneOfSeveral({ input, answers: answers.map((one) => ({ ...one })), texts: ['Please book it.'] })).toEqual([])
    expect(performance.now() - begun).toBeLessThan(3_000)
  })

  test('the only customer of a search is found behind it all the same, and that there are more', () =>
    expect(look([LETTER], [search(page(600), { file: 'F-1' }), search({ data: [HAMBURG], paging: { next: 'p2' } }, { query: 'Anna Miller' })])).toMatchObject([{ isCut: true, from: { answer: 1, list: 'data' } }]))
})
