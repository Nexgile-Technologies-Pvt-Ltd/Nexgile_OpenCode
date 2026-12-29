/** A search in the words of people finds the project that does it (LIB-4). */
import { describe, expect, test } from 'bun:test'
import { askedWords, findProjects, READY, READY_IDS, searchWords, type Ready, type ReadyId } from '../index.ts'

const words = await searchWords()
const find = (search: string, all: readonly Ready[] = READY) => findProjects(all, search, ({ id, title, description, industry }) => ({ title, description, words: `${words[id]} ${industry ?? ''}` }))
const first = (search: string, count: number) => find(search).list.slice(0, count).map(({ id }) => id)

describe('what people write, and what has to be among the first three', () => {
  const ASKED: ReadonlyArray<readonly [string, ReadyId]> = [
    ['claims', 'incoming-claims'], ['claims', 'car-claim'], ['a customer has not paid the invoice', 'open-invoice'], ['unpaid bills', 'open-invoice'], ['dunning', 'open-invoice'],
    ['somebody wants their money back', 'goods-back'], ['returns', 'goods-back'], ['open an account for a new client', 'new-customer'], ['KYC', 'new-customer'], ['stolen card', 'unknown-payment'],
    ['I do not recognise this transaction', 'unknown-payment'], ['mortgage', 'loan-papers'], ['the machine is broken', 'machine-stop'], ['downtime', 'machine-stop'], ['defective parts', 'bad-parts'],
    ['parts are running out', 'order-parts'], ['reorder stock', 'order-parts'], ['notes for the next shift', 'shift-handover'], ['book a doctor appointment', 'appointment'], ['explain a medical report', 'plain-letter'],
    ['the bill of the hospital is wrong', 'bill-check'], ['order gloves', 'order-supplies'], ['write a product description', 'product-text'], ['reply to google reviews', 'answer-review'], ['pothole', 'street-damage'],
    ['a street lamp does not work', 'street-damage'], ['missing papers for a permit', 'application-complete'], ['freedom of information', 'office-documents'], ['opening hours of the town hall', 'citizen-questions'],
    ['terminate a contract', 'cancel-contract'], ['is this covered by the policy?', 'contract-answers'], ['car accident', 'car-claim'], ['complaint about bank fees', 'bank-complaint'], ['holiday request', 'leave-request'],
    ['GDPR', 'data-request'], ['travel receipts', 'expenses'], ['quotation', 'offer'], ['password helpdesk', 'it-tickets'], ['supplier is late', 'late-delivery'], ['review an NDA', 'contract-check'],
    ['changed IBAN of a vendor', 'maker-reviewer'], ['new leads', 'enquiries'], ['FAQ', 'help-answers'],
    ['somebody is ill', 'leave-request'], ['a pipe burst and the kitchen is under water', 'incoming-claims'], ['forgot my password', 'it-tickets'], ['the parts have not arrived', 'late-delivery'],
  ]
  test.each([...ASKED])('"%s" finds %s', (search, id) => expect(first(search, 3)).toContain(id))
})

test('each project is found first by its own title', () => {
  expect(READY.filter(({ id, title }) => first(title, 1)[0] !== id).map(({ id }) => id)).toEqual([])
  expect(Object.keys(words).sort()).toEqual([...READY_IDS].sort())
})

test('an industry finds its four', () => {
  expect(find('insurance').list.slice(0, 4).map(({ industry }) => industry)).toEqual(['insurance', 'insurance', 'insurance', 'insurance'])
  expect(find('factory').list.map(({ industry }) => industry)).toEqual(expect.arrayContaining(['factory']))
})

test('while somebody types, the begin of a word is enough', () => {
  expect(first('insu', 4)).toContain('incoming-claims')
  expect(first('CLAIM', 3)).toEqual(first('claims', 3))
})

test('when nothing has all of the words, those come that have most of them, and it is said', () => {
  const { list, isNear } = find('remind of an open invoice with a carrier pigeon')
  expect(isNear).toBeTrue()
  expect(list[0]?.id).toBe('open-invoice')
  expect(find('remind of an open invoice').isNear).toBeFalse()
})

test('nothing is found when nothing fits, and one word of many is a chance', () => {
  expect(find('zeppelin')).toEqual({ list: [], isNear: false })
  expect(find('invoice zeppelin submarine volcano orchestra').list).toEqual([])
  expect(findProjects([], 'claims', () => ({ title: '', description: '', words: '' }))).toEqual({ list: [], isNear: false })
})

test('without a search everything stays in its order', () => {
  for (const nothing of ['', '   ', '?!']) expect(find(nothing)).toEqual({ list: [...READY], isNear: false })
})

test('small words say nothing, and alone they are what somebody looks for', () => {
  expect(askedWords("What's wrong with the invoice?")).toEqual(['whats', 'wrong', 'invoice'])
  expect(askedWords('who')).toEqual(['who'])
  expect(askedWords('Größe größe GRÖSSE')).toEqual(['große', 'grosse'])
})

test('a text full of signs is a text, and 200 characters are read at once', () => {
  const odd = { title: '<b>🚚 مرحبا</b> (.*)+$', description: '\\', words: '' }
  expect(findProjects([odd], 'مرحبا', (one) => one).list).toEqual([odd])
  expect(findProjects([odd], '(.*)+$', (one) => one).list).toEqual([odd])
  const began = performance.now()
  findProjects(Array.from({ length: 2_000 }, (_, n) => ({ title: `Project ${n}`, description: 'word '.repeat(200), words: '' })), 'x '.repeat(100), (one) => one)
  expect(performance.now() - began).toBeLessThan(2_000)
})
