/** What the map says in words (MAP-2): on a box, in the list and for a screen reader; and what the forms send. */
import { beforeAll, describe, expect, test } from 'bun:test'
import i18n, { type TFunction } from 'i18next'
import en from '../../../../../../packages/shared/src/i18n/locales/en.json'
import { readingLines } from '../FromCode'
import { changeOf, faultOf, fieldFor, firstValues, isLineCut } from '../MapForm'
import { inOrder, shownMap } from '../map-model'
import { madeByRun, missingLines, partsOnMap } from '../map-run'
import { boxWords, calledInCode, spokenWords } from '../map-words'
import { othersWithPage, partsThatRun, sharedPieces } from '../MapTree'
import { arrow, box, CHECKOUT, many, mark, SHOP, system } from './a-system'

let t: TFunction
beforeAll(async () => {
  t = await i18n.createInstance().init({ lng: 'en', keySeparator: false, nsSeparator: false, interpolation: { escapeValue: false }, resources: { en: { translation: en } } })
})
const say = (map = SHOP, id = 'name:orders', part: string | null = 'name:checkoutservice') => {
  const shown = shownMap(map, part ? CHECKOUT : null, { part, groups: [] })
  return spokenWords(t, shown, inOrder(shown).find((i) => i.id === id)!, 'en')
}

describe('a box says', () => {
  test('the words that stand in it, then its kind and its arrows', () => {
    expect(say(SHOP, 'name:checkoutservice', null)).toBe('Checkout service. Basket, prices and orders. 1 difference. Service. Has 4 pieces. Sends to Payment gateway (takes the money), Baskets and orders, and Card provider. Used by Web shop')
    expect(say(SHOP, 'name:orders')).toBe('Orders. Makes the order once. Piece. Sends to Baskets and orders and Card provider')
    expect(say(SHOP, 'name:webshop', null)).toBe('Web shop. Pages of the shop. Matches the code. Application. Sends to Checkout service. Used by Customer')
  })
  test('that something of it must not be touched, after what is known of the code', () => {
    const marked = { ...SHOP, marks: [mark(1, ['clearingjob']), mark(2, ['orders'])] }
    expect(say(marked, 'name:clearingjob')).toBe('Clearing job. Removes old baskets every night. 1 difference. Do not touch. Job. Sends to Baskets and orders')
    expect(say(marked, 'name:checkoutservice', null)).toStartWith('Checkout service. Basket, prices and orders. 1 difference. Do not touch: 2 things. Service. ')
  })
  test('what kind of part it is, in the place of the words that nobody wrote yet, and only once', () => {
    const [night] = shownMap(system([box('NIGHT', { kind: 'job', line: null })]), null, { part: null, groups: [] }).items
    expect(boxWords(t, night!)).toMatchObject({ name: 'NIGHT', line: 'Job' })
    expect(say(system([box('NIGHT', { kind: 'job', line: null })]), 'name:night', null)).toBe('NIGHT. Job. Not checked')
  })
  test('a line that ends in a full stop has one', () => {
    expect(say(system([box('Shop', { line: 'Sells things.' })]), 'name:shop', null)).toBe('Shop. Sells things. Not checked. Service')
  })
  test('what the code calls it, only when that is another name, and only where the map shows it (DGN-1)', () => {
    expect([calledInCode({ name: 'Ordering', component: 'OrderingApi' }), calledInCode({ name: 'Order processor', component: 'OrderProcessor' }), calledInCode({ name: 'Web app', component: 'web-app' }), calledInCode({ name: 'Ordering', component: null })]).toEqual(['OrderingApi', null, null, null])
    const map = system([box('Ordering', { component: 'OrderingApi', line: 'Takes the order' })])
    const words = (withCalled: boolean) => { const shown = shownMap(map, null, { part: null, groups: [] }, 'state', withCalled); return [boxWords(t, shown.items[0]!, shown.about).called, spokenWords(t, shown, shown.items[0]!, 'en')] }
    expect(words(true)).toEqual(['OrderingApi', 'Ordering. OrderingApi. Takes the order. Not checked. Service'])
    expect(words(false)).toEqual([null, 'Ordering. Takes the order. Not checked. Service'])
  })
  test('what is joined says how many, and what a press does', () => {
    const map = many(60)
    expect(say(map, 'group:service', null)).toStartWith('49 more services. Press to show them. ')
  })
})

describe('a map that a long run drew (DGN-1)', () => {
  const RUN = { id: 'run-1', drawnAt: '2026-12-30T10:00:00.000Z', madeMap: true, parts: 3, notRead: [], hidden: 0, broken: [], left: 0 }
  test('says so, with the parts that it has now; people and shared pieces are none', () => {
    const boxes = [...SHOP.boxes, box('Money', { kind: 'piece', level: 'piece' })]
    expect(partsOnMap(system(boxes))).toBe(5)
    const made = madeByRun(system(boxes, [], { run: RUN }))!
    expect([made.runId, t(made.key, made.values)]).toEqual(['run-1', 'made by the run that wrote the requirements, 5 parts'])
    expect([madeByRun(system(boxes)), madeByRun(system(boxes, [], { run: { ...RUN, madeMap: false } }))]).toEqual([null, null])
  })
  test('says what may be missing, each reason in a sentence, and nothing when all was read', () => {
    expect(missingLines(RUN)).toEqual([])
    const lines = missingLines({ notRead: [{ fullName: 'acme/bank', reason: 'no_access' } as never], hidden: 2, broken: [{ repository: 'acme/shop', path: 'web/package.json' }], left: 1 })
    expect(lines.map((l) => t(l.key, l.values))).toEqual([
      'Something may be missing: the run could not read acme/bank.',
      'Something may be missing: who started the run may not open 2 repositories of this project.',
      'This file does not read, so what it starts may be missing: web/package.json',
      '1 part had no room. “Update from the code” goes on with it.',
    ])
  })
})

test('the tree has the parts that run, and the pieces that several use', () => {
  expect(partsThatRun(SHOP).map((b) => b.name)).toEqual(['Web shop', 'Checkout service', 'Payment gateway'])
  const shop = system([...SHOP.boxes, box('Money', { kind: 'piece', level: 'piece' })], [arrow('webshop', 'pricecheck'), arrow('orders', 'pricecheck'), arrow('orders', 'basketmerge'), arrow('clearingjob', 'basketmerge')])
  // the price check is used from two parts; the basket merge only from inside its own; the money is in no part
  expect(sharedPieces(shop).map((b) => b.name)).toEqual(['Price check', 'Money'])
})
test('the page of a system of others is no part that runs, and stays in the tree (WLK-2)', () => {
  const page = { id: 'd1', title: 'Dellbrook Nursery integration', scope: 'service' as const, name: 'dellbrook-integration', spec: null }
  const shop = system([...SHOP.boxes, box('Dellbrook Nursery', { kind: 'outside', documents: [page] }), box('Letter office', { kind: 'outside', documents: [{ ...page, id: 'd2', scope: 'overview' }] })], [])
  expect(partsThatRun(shop).map((b) => b.name)).not.toContain('Dellbrook Nursery')
  expect(othersWithPage(shop).map((b) => b.name)).toEqual(['Dellbrook Nursery'])
})

describe('the forms send', () => {
  test('a new part, and a new piece in its part', () => {
    expect(changeOf({ what: 'part' }, { ...firstValues({ what: 'part' }), name: '  Mail service ', line: ' Sends the mails ' })).toEqual({ what: 'box', name: 'Mail service', kind: 'service', line: 'Sends the mails', partOf: null })
    const piece = { what: 'piece', partOf: 'name:shop' } as const
    expect(changeOf(piece, { ...firstValues(piece), name: 'Basket' })).toEqual({ what: 'box', name: 'Basket', kind: 'piece', line: null, partOf: 'name:shop' })
  })
  test('of other words only what is another', () => {
    const of = { what: 'words', box: box('Shop', { line: 'Sells' }) } as const
    expect(firstValues(of)).toMatchObject({ name: 'Shop', line: 'Sells' })
    expect(changeOf(of, { ...firstValues(of), name: 'Shop ' })).toBeNull()
    expect(changeOf(of, { ...firstValues(of), line: 'Sells more' })).toEqual({ what: 'words', box: 'name:shop', line: 'Sells more' })
    expect(changeOf(of, { ...firstValues(of), name: 'Store', line: '' })).toEqual({ what: 'words', box: 'name:shop', name: 'Store', line: null })
  })
  test('nothing of words that stand elsewhere', () => {
    const of = { what: 'words', box: box('Shop', { changes: ['line'] }) } as const
    expect(changeOf(of, { ...firstValues(of), name: 'Store' })).toBeNull()
  })
  test('what is refused is said at a field that the form has', () => {
    expect(fieldFor({ what: 'part' }, 'name')).toBe('name')
    expect(fieldFor({ what: 'arrow', from: null }, 'line')).toBe('to')
    expect(fieldFor({ what: 'words', box: box('Shop', { changes: ['line'] }) }, 'name')).toBe('line')
    expect(fieldFor({ what: 'words', box: box('Shop', { changes: ['name', 'line'] }) }, 'name')).toBe('name')
  })
  test('an arrow, with its word or without', () => {
    const of = { what: 'arrow', from: 'name:a' } as const
    expect(changeOf(of, { ...firstValues(of), to: 'name:b' })).toEqual({ what: 'arrow', from: 'name:a', to: 'name:b', word: null })
    expect(changeOf(of, { ...firstValues(of), to: 'name:b', word: ' mail ' })).toMatchObject({ word: 'mail' })
  })
  test('of a long first sentence the map has only the beginning: another one is written to its end, as it takes the place of all of it', () => {
    const line = `Orders ${'keeps orders, '.repeat(10)}holding order…`
    const of = { what: 'words', box: box('Orders', { line }) } as const
    expect([isLineCut(of), isLineCut({ what: 'words', box: box('Orders', { line: 'Orders and so on…' }) }), isLineCut({ what: 'words', box: box('Orders') }), isLineCut({ what: 'part' })]).toEqual([true, false, false, false])
    const fault = (more: Partial<ReturnType<typeof firstValues>>) => faultOf(of, { ...firstValues(of), ...more })
    expect(fault({ line: `The ${line}` })).toEqual({ field: 'line', key: 'specs.designMap.form.lineEnd' })
    // another name alone leaves the sentence as it is, and so does a line that was not touched
    expect([fault({ name: 'Order service' }), fault({ line: 'Keeps the orders' }), fault({ line: '' })]).toEqual([null, null, null])
    expect(fault({})).toEqual({ field: 'line', key: 'specs.designMap.form.noChange' })
    expect(fault({ name: ' ' })).toEqual({ field: 'name', key: 'specs.designMap.form.nameRequired' })
    const arrow = { what: 'arrow', from: 'name:a' } as const
    expect([faultOf(arrow, firstValues(arrow)), faultOf(arrow, { ...firstValues(arrow), to: 'name:b' })]).toEqual([{ field: 'to', key: 'specs.designMap.form.bothEnds' }, null])
  })
})

describe('what was found in the code', () => {
  const answer = { document: null, isDocumentNew: false, suggested: [], known: 0, waiting: 0, rejected: 0, read: 1, notRead: [], more: false }
  const say = (more: Partial<Parameters<typeof readingLines>[0]>) => readingLines({ ...answer, ...more }).map((line) => t(line.key, line.values ?? {}))
  const suggested = { suggestionId: 's', documentId: 'd', name: 'Shop', kind: 'service' as const, line: null, isNew: true, arrows: [], seenIn: [] }
  test('is said in sentences', () => {
    expect(say({ suggested: [suggested, suggested], waiting: 1, rejected: 3, more: true })).toEqual(['2 parts of the code are suggested for the map. They are there when somebody accepts them.', '1 earlier suggestion waits for an answer.', '3 parts were rejected earlier, and are not suggested again.', 'There is more. Answer these suggestions first, then update again.'])
    expect(say({ known: 4 })).toEqual(['The map has all 4 parts that were found in the code.'])
    expect(say({})).toEqual([expect.stringMatching(/^Nothing in the code says how a part starts, .* Draft a design from a requirement instead/)])
  })
  test('what waits or was rejected was found, so nothing says that there is none, or that the map has all of it', () => {
    expect(say({ waiting: 20 })).toEqual(['20 earlier suggestions wait for an answer.'])
    expect(say({ rejected: 1 })).toEqual(['1 part was rejected earlier, and is not suggested again.'])
    expect(say({ known: 4, waiting: 1 })).toEqual(['The map has 4 of the parts that were found in the code.', '1 earlier suggestion waits for an answer.'])
    expect(say({ known: 1, rejected: 2 })).toEqual(['The map has 1 of the parts that were found in the code.', '2 parts were rejected earlier, and are not suggested again.'])
  })
  test('what may be missing is said: a repository that the person may not open, and a build file that does not read', () => {
    expect(say({ known: 4, hidden: 2, broken: [{ repository: 'acme/shop', path: 'services/tax/package.json' }] })).toEqual([
      'The map has all 4 parts that were found in the code.', 'Something may be missing: you may not open 2 repositories of this project.', 'This file does not read, so what it starts may be missing: services/tax/package.json',
    ])
    expect(say({ read: 0, hidden: 1 })).toEqual(['Something may be missing: you may not open 1 repository of this project.'])
    expect(say({ known: 4, hidden: 0, broken: [] })).toEqual(['The map has all 4 parts that were found in the code.'])
  })
  test('nothing when there is no repository, or none could be read', () => {
    expect(say({ read: 0 })).toEqual(['This project has no repository yet, so there is no code to read.'])
    expect(say({ read: 0, notRead: [{ fullName: 'acme/shop', provider: 'github', error: 'not_found' as never }] })).toEqual(['Could not be read: acme/shop'])
  })
})
