/** Which texts are weak, which are too close to each other, and which promise more than their call does. */
import { describe, expect, test } from 'bun:test'
import { isShortForm, isUnclearField, promisesTooMuch, textsOf, tooClose, weakIn, withTexts, type Told } from '../index.ts'
import { callsOf, fileWith, GIVES_ID } from './shop.ts'

const calls = await callsOf()
const told = (key: string, texts: { title?: string; when?: string | null }): Told => {
  const { kind, content } = calls.find((one) => one.content.id === key)!
  const now = withTexts(content, texts)
  return { key, kind, content: now, texts: textsOf(now) }
}

describe('weak', () => {
  test('19 of the 46 calls of the shop, and none that somebody described', () => {
    expect(calls).toHaveLength(46)
    const weak = calls.filter(({ content }) => weakIn(content).length > 0).map(({ content }) => content.id)
    expect(weak).toHaveLength(19)
    expect(weak).toEqual(expect.arrayContaining(['get-ord-st', 'get-ord-st-v1', 'get-dlv-slots', 'del-cart-itm', 'add-cust-pts']))
  })

  test.each([
    ['a call without any text', 'get-ret', ['no_text']], ['two short forms', 'get-stk', ['says_little', 'short_forms']], ['a field x1', 'get-dlv-slots', ['no_text', 'short_forms', 'fields']], ['a good one', 'get-invoice', []],
  ])('%s', (_, id, weak) => expect<unknown>(weakIn(calls.find(({ content }) => content.id === id)!.content)).toEqual(weak))

  test('is nothing any more after somebody described the call and its fields', () => {
    const { content } = calls.find((one) => one.content.id === 'get-dlv-slots')!
    expect(weakIn(withTexts(content, { title: 'Find free times for a delivery', when: 'Shows the times at which a parcel can come to a postal code.', fields: { 'input.x1': 'How large the parcel is' } }))).toEqual([])
    // the name of the field in other words is no answer to what it holds
    expect(weakIn(withTexts(content, { title: 'Find free times for a delivery', when: 'Shows the times at which a parcel can come to a postal code.', fields: { 'input.x1': 'The x1' } }))).toEqual(['fields'])
  })

  test('a call in German is measured by the same rule', async () => {
    const german = await callsOf(fileWith({
      '/auftraege/{id}': { get: { summary: 'Auftrag lesen', description: 'Zeigt einen Auftrag mit seinen Positionen und dem Liefertag.', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], ...GIVES_ID } },
      '/auftraege': { get: { summary: 'Liste', ...GIVES_ID } },
    }))
    expect(german.map(({ content }) => weakIn(content))).toEqual(expect.arrayContaining([[], ['no_text']]))
  })

  test.each([['st', true], ['qty', true], ['ord', true], ['x1', true], ['pdf', false], ['id', false], ['order', false], ['url', false], ['any', false]])('%s is a short form: %p', (word, is) => expect(isShortForm(word)).toBe(is))
  test.each([['x1', null, true], ['x1', 'How large the parcel is', false], ['orderNumber', null, false], ['sn', 'sn', true], ['sn', 'Serial number of the device', false]])('the field %s with the text %p is unclear: %p', (name, text, is) => expect(isUnclearField(name, text)).toBe(is))
})

describe('promises more than the call does', () => {
  test.each([
    ['a read that cancels', 'get-ord-st', { title: 'Cancel an order' }, 'changes'], ['a read that deletes', 'get-msg', { when: 'Reads a message and deletes it.' }, 'deletes'], ['the call deletes', 'get-msg', { when: 'The call deletes a message.' }, 'deletes'],
    ['a change that pays', 'upd-shp', { when: 'Changes a parcel. Refunds the customer.' }, 'pays'], ['a change that sends', 'rsv-stk', { when: 'Holds an article and notifies the customer.' }, 'sends'], ['in German', 'get-ret', { when: 'Löscht eine Rücksendung.' }, 'deletes'],
  ] as const)('%s', (_, id, texts, does) => expect(promisesTooMuch(told(id, texts))).toMatchObject({ does }))

  test.each([
    ['a refund is a thing', 'get-refund', {}], ['refunds that are read', 'get-refund', { title: 'Read refunds', when: 'Lists open refunds and shows changes of a day.' }], ['by email address', 'find-customers', {}], ['orders that somebody cancelled', 'get-ord-st', { when: 'Shows an order that somebody cancelled or deleted.' }], ['the last bank transfer', 'get-pmt', { when: 'Shows the last bank transfer.' }],
    ['it says what it does not do', 'get-ord-st', { when: 'Never changes or deletes an order.' }], ['the call that deletes', 'del-cart-itm', { title: 'Delete a line of a cart' }], ['the call that sends', 'send-invoice', {}], ['the call that refunds', 'refund-order', {}],
  ])('not: %s', (_, id, texts) => expect(promisesTooMuch(told(id, texts))).toBeNull())

  test('no text of the shop does as it came', () => expect(calls.filter(({ content }) => promisesTooMuch(told(content.id, {})) !== null)).toEqual([]))
})

describe('too close to each other', () => {
  test('two that say the same, and not two that say what makes them different', () => {
    const state = { title: 'Read the state of an order', when: 'Says how far an order is.' }
    expect(tooClose([told('get-ord-st', state), told('get-ord-st-v1', state), told('get-invoice', {})])).toEqual([{ keys: ['get-ord-st', 'get-ord-st-v1'], share: 1 }])
    expect(tooClose([told('get-ord-st', state), told('get-ord-st-v1', { title: 'Read the state of an old order', when: 'Orders of the shop before the move to version two, with four states.' })])).toEqual([])
    expect(tooClose(calls.map(({ content }) => told(content.id, {})))).toEqual([])
  })

  test('a thing that is called by an empty word is another thing: a return is no message', () => {
    const about = (thing: string) => ({ title: `Read ${thing}`, when: `Take it when somebody asks about the ${thing}.` })
    expect(tooClose([told('get-ret', about('return')), told('get-invoice', about('message')), told('get-stk', about('list'))])).toEqual([])
    // "returns" and "gets" are still no difference
    expect(tooClose([told('get-ord-st', { title: 'State', when: 'Returns the state of an order.' }), told('get-ord-st-v1', { title: 'State', when: 'Gets the state of an order.' })])).toHaveLength(1)
  })

  test('400 calls are compared at once', () => {
    const many = Array.from({ length: 400 }, (_, index) => ({ ...told('get-invoice', { title: `Read the thing${index} of an invoice`, when: `Shows the thing${index} with its amount${index}.` }), key: String(index) }))
    const begun = performance.now()
    expect(tooClose(many)).toEqual([])
    expect(performance.now() - begun).toBeLessThan(1_000)
  })
})
