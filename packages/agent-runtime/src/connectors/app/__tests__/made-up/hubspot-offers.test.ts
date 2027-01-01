/** Products, lines and quotes of HubSpot (ACT-7, #2141) against the made-up copy, which counts every sum in a way of its own. */
import { describe, expect, test } from 'bun:test'
import { StoreError } from '../../../../store/index.ts'
import { hubspotWorld } from './hubspot-world.ts'

const { world, listed, contact, deal, requests } = hubspotWorld()
const [PRINTER, SERVICE] = ['70000000001', '70000000002']
const UNTIL = '2027-05-01'
const kim = () => contact('kim@kunde.test')
const quotes = () => listed('quotes')
const newDeal = async (currency: string, more: Record<string, string> = {}): Promise<string> => (await world.done('make-deal', { name: `Deal in ${currency}`, stage: 'contractsent', contact: kim(), ...more, more: { deal_currency_code: currency } })).deal
const newQuote = async (more: Record<string, any> = {}): Promise<any> => world.done('make-quote-for-deal', { deal: deal(), title: 'Angebot', expiresOn: UNTIL, ...more })
const opened = async (link: string): Promise<{ status: number; page: string }> => {
  const { host, pathname } = new URL(link)
  const answer = await fetch(`${world.apps.at(host)}${pathname}`)
  return { status: answer.status, page: await answer.text() }
}

/** What each one comes to was counted by hand, and once more in fractions with another program: discount, net, tax and total. */
const BY_HAND: Array<[name: string, currency: string, lines: Array<Record<string, string>>, discount: string, net: string, tax: string, total: string]> = [
  ['one piece', 'EUR', [{ quantity: '1', price: '100', taxRate: '101' }], '0.00', '100.00', '19.00', '119.00'],
  ['ten printers and a year of service', 'EUR', [{ quantity: '10', price: '199.99', taxRate: '101' }, { quantity: '12', price: '29.90', taxRate: '101' }], '0.00', '2358.70', '448.15', '2806.85'],
  ['two tax rates', 'EUR', [{ quantity: '3', price: '49.90', taxRate: '101' }, { quantity: '2', price: '19.95', taxRate: '102' }], '0.00', '189.60', '31.23', '220.83'],
  ['ten percent less', 'EUR', [{ quantity: '4', price: '25.50', discountPercent: '10', taxRate: '101' }], '10.20', '91.80', '17.44', '109.24'],
  ['a discount for each piece', 'EUR', [{ quantity: '7', price: '12.99', discountEach: '1.49', taxRate: '101' }], '10.43', '80.50', '15.30', '95.80'],
  ['half a cent goes up', 'EUR', [{ quantity: '1', price: '0.05', discountPercent: '50' }, { quantity: '1', price: '2.50', taxRate: '102' }], '0.02', '2.53', '0.18', '2.71'],
  ['a third of a cent goes down', 'EUR', [{ quantity: '3', price: '0.111' }], '0.00', '0.33', '0.00', '0.33'],
  ['a price with four places', 'EUR', [{ quantity: '1000', price: '0.0125', taxRate: '101' }], '0.00', '12.50', '2.38', '14.88'],
  ['half an hour', 'EUR', [{ quantity: '1.5', price: '80', taxRate: '101' }], '0.00', '120.00', '22.80', '142.80'],
  ['nothing is left', 'EUR', [{ quantity: '5', price: '10', discountPercent: '100', taxRate: '101' }], '50.00', '0.00', '0.00', '0.00'],
  ['a present beside what costs', 'EUR', [{ quantity: '1', price: '0', taxRate: '101' }, { quantity: '1', price: '59.50', taxRate: '101' }], '0.00', '59.50', '11.31', '70.81'],
  ['a hundred lines of a cent', 'EUR', Array.from({ length: 100 }, () => ({ quantity: '1', price: '0.01', taxRate: '101' })), '0.00', '1.00', '0.00', '1.00'],
  ['an odd percent', 'EUR', [{ quantity: '3', price: '33.33', discountPercent: '33.33', taxRate: '101' }], '33.33', '66.66', '12.67', '79.33'],
  ['dollars with a tax of 8.875 percent', 'USD', [{ quantity: '2', price: '1249.00', taxRate: '103' }, { quantity: '1', price: '89.95', discountPercent: '5', taxRate: '103' }], '4.50', '2583.45', '229.28', '2812.73'],
  ['dollars without a tax', 'USD', [{ quantity: '250', price: '3.20', discountEach: '0.20' }], '50.00', '750.00', '0.00', '750.00'],
  ['yen have no cents', 'JPY', [{ quantity: '3', price: '1500', taxRate: '102' }, { quantity: '1', price: '333', discountPercent: '10', taxRate: '102' }], '33', '4800', '336', '5136'],
  ['half a yen goes up', 'JPY', [{ quantity: '1', price: '25', discountPercent: '50' }, { quantity: '1', price: '50', taxRate: '101' }], '12', '63', '10', '73'],
  ['millions', 'EUR', [{ quantity: '1200', price: '99999.99', discountPercent: '2.5', taxRate: '101' }], '2999999.70', '116999988.30', '22229997.78', '139229986.08'],
  ['more than a computer counts with whole numbers', 'EUR', [{ quantity: '100000', price: '999999999.99', taxRate: '101' }], '0.00', '99999999999000.00', '18999999999810.00', '118999999998810.00'],
  ['everything at once', 'EUR', [{ quantity: '10', price: '199.99', discountPercent: '12.5', taxRate: '101' }, { quantity: '0.25', price: '120', discountEach: '20', taxRate: '102' }, { quantity: '3', price: '0.99' }, { quantity: '1', price: '1000', discountPercent: '0', taxRate: '101' }], '254.99', '2777.88', '524.23', '3302.11'],
]

describe('what a quote comes to', () => {
  test.each(BY_HAND)('%s, in %s', async (name, currency, lines, discount, net, tax, total) => {
    const on = await newDeal(currency)
    const quote = await newQuote({ deal: on, title: name, lines: lines.map((line, at) => ({ name: `Ware ${at + 1}`, ...line })) })
    expect(quote).toMatchObject({ currency, discount, net, tax, total, deal: on, state: 'draft', link: null })
    expect(quote.lines.map((line: any) => line.name)).toEqual(lines.map((_, at) => `Ware ${at + 1}`))
    // what the person sees who says yes, what HubSpot counts by itself, and what the customer reads on the page
    const { facts, parts } = await world.shown('share-quote', { quote: quote.quote })
    const said = Object.fromEntries(facts.map(({ kind, value }: any) => [kind, value]))
    expect(said).toMatchObject({ net: `${net} ${currency}`, tax: `${tax} ${currency}`, total: `${total} ${currency}`, seen_by: 'Kim Kunde, kim@kunde.test', until: UNTIL })
    expect(said.discount).toBe(Number(discount) === 0 ? undefined : `${discount} ${currency}`)
    expect(parts).toHaveLength(lines.length + 1)
    const shared = await world.done('share-quote', { quote: quote.quote })
    expect(shared).toMatchObject({ state: 'shared', total, currency })
    expect((await opened(shared.link)).page).toContain(`Discount ${discount} ${currency}. Net ${net} ${currency}. Tax ${tax} ${currency}. Total ${total} ${currency}.`)
  })
  test('there are twenty of them, in three currencies', () => expect([BY_HAND.length, new Set(BY_HAND.map(([, currency]) => currency)).size]).toEqual([20, 3]))
})

describe('products', () => {
  test('are found by their words and their number, made, changed and put away', async () => {
    world.later(60_000)
    expect(await world.read('find-products', { number: 'DR-4711' })).toMatchObject([{ product: PRINTER, name: 'Drucker DR-4711', price: '199.99', cost: '120.00', currency: 'EUR' }])
    expect(await world.read('find-products', { words: 'wartung' })).toMatchObject([{ product: SERVICE, every: 'monthly', lasts: 'P12M' }])
    const { product } = await world.done('make-product', { name: 'Toner "schwarz" & Co.', number: 'T-1', price: '12.50', cost: '4', every: 'annually', lasts: 'P2Y', address: 'https://shop.kunde.test/t-1', more: { kind_of_ware: 'device' } })
    // the package names the property of the company that it wants
    const outputSchema = { type: 'object', properties: { more: { type: 'object', properties: { kind_of_ware: { type: 'string' } } } } }
    expect(await world.read('read-product', { product }, { outputSchema })).toEqual({ more: { kind_of_ware: 'device' } } as never)
    expect(await world.read('read-product', { product })).toMatchObject({ name: 'Toner "schwarz" & Co.', number: 'T-1', price: '12.50', cost: '4.00', every: 'annually', lasts: 'P2Y', address: 'https://shop.kunde.test/t-1' })
    await world.done('change-product', { product, price: '13', every: null, about: 'Für 2.000 Seiten' })
    expect(await world.read('read-product', { product })).toMatchObject({ price: '13.00', every: null, about: 'Für 2.000 Seiten', number: 'T-1' })
    await world.done('archive-product', { product })
    await world.notDone('archive-product', { product }, /no product with this number/)
  })
  test('a price that is none, a time that is none and an unknown field are refused with nothing sent', async () => {
    for (const [more, words] of [[{ price: '-1' }, /"price" has to be an amount/], [{ price: '1,50' }, /"price"/], [{ price: '1', lasts: '12 months' }, /"lasts" has to be a time/], [{ price: '1', more: { colour: 'red' } }, /no field "colour"/]] as const) await world.notDone('make-product', { name: 'X', ...more }, words)
    await world.notDone('change-product', { product: PRINTER }, /Say what to change/)
  })
  test('one that was made while its answer was lost is found by our number, and not made twice', async () => {
    const { found } = await world.lost('make-product', { name: 'Toner', price: '1' }, { method: 'POST' })
    expect(found).toMatchObject({ kind: 'found' })
    expect(listed('products').filter(({ name }) => name === 'Toner')).toHaveLength(1)
    const changed = await world.lost('change-product', { product: PRINTER, price: '210.00' }, { method: 'PATCH' })
    expect(changed.found).toMatchObject({ kind: 'found' })
    // HubSpot keeps "210.00" as "210"
    expect(await world.read('read-product', { product: PRINTER })).toMatchObject({ price: '210.00' })
  })
})

describe('lines', () => {
  test('a deal has its own, each with what it comes to', async () => {
    expect(await world.read('find-line-items', { deal: deal() })).toMatchObject([{ name: 'Drucker DR-4711', quantity: '10', price: '199.99', net: '1999.90', total: '1999.90' }, { name: 'Wartung', quantity: '1', net: '29.90' }])
    const { lineItem } = await world.done('make-line-item', { deal: deal(), product: PRINTER, quantity: '3', discountPercent: '10', taxRate: '101' })
    // the name, the number and the price come from the product
    expect(await world.read('read-line-item', { lineItem })).toMatchObject({ name: 'Drucker DR-4711', number: 'DR-4711', price: '199.99', discountPercent: '10', taxPercent: '19', net: '539.97', tax: '102.59', total: '642.56', deal: deal(), quote: null })
    await world.done('change-line-item', { lineItem, quantity: '2', discountEach: '9.99', taxRate: null })
    // the one discount takes the place of the other
    expect(await world.read('read-line-item', { lineItem })).toMatchObject({ quantity: '2', discountPercent: null, discountEach: '9.99', net: '380.00', tax: '0.00', total: '380.00' })
    await world.done('archive-line-item', { lineItem })
    expect(await world.read('find-line-items', { deal: deal() })).toHaveLength(2)
    world.later(60_000)
    expect(await world.read('find-line-items', { product: SERVICE })).toMatchObject([{ name: 'Wartung' }])
  })
  test('what does not fit is refused before anything leaves', async () => {
    for (const [input, words] of [
      [{ product: PRINTER }, /one deal or to one quote/], [{ deal: deal(), quote: '1', product: PRINTER }, /one deal or to one quote/], [{ deal: deal(), name: 'Something' }, /a product, or a name and a price/],
      [{ deal: deal(), product: PRINTER, discountPercent: '10', discountEach: '1' }, /not both/], [{ deal: deal(), product: PRINTER, discountPercent: '101' }, /part of a hundred/], [{ deal: deal(), product: PRINTER, quantity: 'ten' }, /"quantity"/],
      [{ deal: deal(), product: PRINTER, taxRate: '1' }, /no tax rate 1 that can be used/], [{ deal: deal(), product: PRINTER, taxRate: '104' }, /no tax rate 104 that can be used/],
    ] as const) await world.notDone('make-line-item', input, words)
    await world.notRead('find-line-items', {}, /nothing here narrows the search/)
    await world.notRead('find-line-items', { deal: deal(), quote: '1' }, /not both/)
  })
  test('the rates and the templates that can be used', async () => {
    expect(await world.read('list-tax-rates', {})).toMatchObject([{ taxRate: '101', percent: '19', isUsed: true }, { percent: '7' }, { percent: '8.875' }, { percent: '16', isUsed: false }])
    // the templates of before make quotes of another kind
    expect(await world.read('list-quote-templates', {})).toEqual([{ template: '80000000001', name: 'Angebot mit Briefkopf' }] as never)
  })
})

describe('from a deal to its quote', () => {
  test('it takes the lines, the people and the name of the deal, and the deal keeps its own lines', async () => {
    const quote = await world.done('make-quote-for-deal', { deal: deal(), expiresOn: UNTIL, letter: 'Guten Tag,', comments: 'Ab Lager', terms: 'Zahlbar in 14 Tagen', payWithinDays: 14, template: '80000000001' })
    expect(quote).toMatchObject({ title: 'Zehn Drucker', dealName: 'Zehn Drucker', state: 'draft', expiresOn: UNTIL, letter: 'Guten Tag,', comments: 'Ab Lager', terms: 'Zahlbar in 14 Tagen', acceptedBy: 'clickwrap', total: '2029.80', people: [{ mail: 'kim@kunde.test', signs: false }] })
    expect(quote.lines.map(({ name, quantity }: any) => [name, quantity])).toEqual([['Drucker DR-4711', '10'], ['Wartung', '1']])
    expect(await world.read('find-line-items', { deal: deal() })).toHaveLength(2)
    expect(await world.read('find-line-items', { quote: quote.quote })).toHaveLength(2)
    expect(listed('line_items')).toHaveLength(4)
    world.later(60_000)
    expect(await world.read('find-quotes', { deal: deal(), state: 'draft' })).toMatchObject([{ quote: quote.quote, total: '2029.80' }])
    expect(await world.read('find-quotes', { state: 'shared' })).toEqual([] as never)
  })
  test('one that people sign names them, and they are its contacts too', async () => {
    const signer = contact('otto@northwind.test')
    const quote = await newQuote({ signers: [signer] })
    expect(quote).toMatchObject({ acceptedBy: 'print_and_sign' })
    expect(quote.people).toEqual(expect.arrayContaining([expect.objectContaining({ mail: 'otto@northwind.test', signs: true }), expect.objectContaining({ mail: 'kim@kunde.test', signs: false })]))
    expect(await world.done('share-quote', { quote: quote.quote })).toMatchObject({ state: 'shared' })
    for (const acceptedBy of ['esignature', 'print_and_sign']) await world.notDone('make-quote-for-deal', { deal: deal(), expiresOn: UNTIL, acceptedBy }, /who signs it/)
  })
  test('a deal without a company goes, and one without a contact needs somebody', async () => {
    const lonely = (await world.done('make-deal', { name: 'Ohne jemand', stage: 'contractsent' })).deal
    const lines = [{ name: 'Ware', price: '1' }]
    await world.notDone('make-quote-for-deal', { deal: lonely, expiresOn: UNTIL, lines }, /has no contact/)
    await world.notDone('make-quote-for-deal', { deal: lonely, expiresOn: UNTIL, contacts: [kim()] }, /would have no line/)
    await world.notDone('make-quote-for-deal', { deal: lonely, expiresOn: UNTIL, contacts: ['12345'], lines }, /no contact 12345/)
    expect(await world.done('make-quote-for-deal', { deal: lonely, expiresOn: UNTIL, contacts: [kim()], lines })).toMatchObject({ company: null, total: '1.00' })
  })
  test('nothing is changed into another currency: a price in euros is no price of a deal in dollars', async () => {
    const dollars = await newDeal('USD')
    await world.notDone('make-quote-for-deal', { deal: dollars, expiresOn: UNTIL, lines: [{ name: 'Fracht', price: '1' }, { product: PRINTER }] }, /Line 2: "Drucker DR-4711" has its price in EUR, and this deal is in USD/)
    expect(await newQuote({ deal: dollars, lines: [{ product: PRINTER, price: '219' }] })).toMatchObject({ currency: 'USD', total: '219.00', lines: [{ currency: 'USD', name: 'Drucker DR-4711' }] })
  })
  test('a line that is wrong is named with its place, and there is no quote', async () => {
    for (const [line, words] of [[{ product: '99' }, /Line 2: HubSpot has no product 99/], [{ name: 'X' }, /Line 2: it needs a product/], [{ product: PRINTER, taxRate: '104' }, /Line 2: HubSpot has no tax rate 104/], [{ product: PRINTER, quantity: '0' }, /Line 2: "quantity"/]] as const) {
      await world.notDone('make-quote-for-deal', { deal: deal(), expiresOn: UNTIL, lines: [{ product: PRINTER }, line] }, words)
    }
    expect(quotes()).toEqual([])
  })
  test('when HubSpot refuses a line, no half of a quote is left', async () => {
    await world.apps.do('hubspot', 'rule', { object: 'line_items', property: 'description', most: 20 })
    for (const refuses of ['each', 'whole', 'unnamed']) {
      await world.apps.do('hubspot', 'batches', { refuses })
      const outcome: any = await world.write('make-quote-for-deal', { deal: deal(), expiresOn: UNTIL, lines: [{ product: PRINTER }, { name: 'Ware', price: '1', about: 'x'.repeat(21) }] })
      expect(outcome).toMatchObject({ code: 'bad_input', message: expect.stringMatching(/refuses the lines: .*So there is no quote/s) })
      expect(quotes()).toEqual([])
    }
  })
})

describe('an answer that is lost', () => {
  const parts = [['the quote', { method: 'POST', path: '/quotes' }], ['its lines', { method: 'POST', path: '/line_items/batch/create' }], ['what it reads behind them', { method: 'GET', path: '/crm/objects/2026-09/quotes/' }]] as const
  test.each(parts)('of %s leaves one quote with each line once', async (_, fault) => {
    world.apps.fault({ fault: 'lost_answer', service: 'hubspot', ...fault })
    const wants = world.call('make-quote-for-deal', { deal: deal(), expiresOn: UNTIL })
    let outcome: any
    for (let tries = 0; tries < 10 && outcome?.kind !== 'done'; tries++) {
      outcome = await world.connector.write(wants)
      // and never "nothing happened": the run would begin anew then, and the next attempt knows nothing of a quote that is there already
      if (outcome.kind !== 'done') expect([outcome.kind, outcome.code]).toEqual(['not_known', expect.stringMatching(/^(connection_lost|timeout)$/)])
      world.later(20_000)
    }
    expect(outcome.output).toMatchObject({ total: '2029.80' })
    expect(quotes()).toHaveLength(1)
    expect(listed('line_items')).toHaveLength(4)
  })
  test('lines that do not get there leave it to the same try, and a clear no leaves no quote', async () => {
    const lines = (answer: () => Response | never) => world.onTheWay(async ([method, { pathname }], send) => (method === 'POST' && pathname.endsWith('/line_items/batch/create') ? answer() : send()))
    const away = (): never => { throw Object.assign(new Error('Unable to connect'), { code: 'ENOTFOUND' }) }
    for (const answer of [away, () => Response.json({ message: 'Too many.' }, { status: 429, headers: { 'retry-after': '2' } })]) {
      const wants = world.call('make-quote-for-deal', { deal: deal(), expiresOn: UNTIL }, { timeoutMs: 1_500 })
      lines(answer)
      expect(await world.connector.write(wants)).toMatchObject({ kind: 'not_known', message: expect.stringMatching(/stands there, and HubSpot has not taken its lines yet/) })
      expect([quotes().length, listed('line_items').length]).toEqual([1, 2])
      world.onTheWay((_, send) => send())
      // the pause that HubSpot has asked for
      await Bun.sleep(2_100)
      expect((await world.untilDone(wants)).outcome).toMatchObject({ kind: 'done', output: { total: '2029.80' } })
      expect([quotes().length, listed('line_items').length]).toEqual([1, 4])
      world.apps.reset()
    }
    lines(() => Response.json({ message: 'You may not.', category: 'MISSING_SCOPES' }, { status: 403 }))
    expect(await world.write('make-quote-for-deal', { deal: deal(), expiresOn: UNTIL })).toMatchObject({ kind: 'refused' })
    expect(quotes()).toEqual([])
  })
  test('our own database that goes away between the quote and its lines leaves one quote too', async () => {
    const wants = world.call('make-quote-for-deal', { deal: deal(), expiresOn: UNTIL }, { timeoutMs: 1_200 })
    const { memory } = wants as { memory: { write(value: unknown): Promise<void> } }
    const { write } = memory
    let notes = 0
    memory.write = (value: unknown) => (++notes === 1 ? write(value) : Promise.reject(new StoreError('unreachable', 'away')))
    expect(await world.connector.write(wants)).toMatchObject({ kind: 'not_known' })
    expect([quotes().length, listed('line_items').length]).toEqual([1, 2])
    memory.write = write
    // a look with "find-quotes" would show a quote now, and take it for the whole
    expect(await world.connector.findWrite!(wants)).toMatchObject({ kind: 'not_known', cannotTell: true, mayBeAPart: true })
    expect((await world.untilDone(wants)).outcome).toMatchObject({ kind: 'done', output: { total: '2029.80' } })
    expect([quotes().length, listed('line_items').length]).toEqual([1, 4])
  })
  test('of the sharing leaves it shared, with the link that belongs to it', async () => {
    const { quote } = await newQuote()
    const { found } = await world.lost('share-quote', { quote }, { method: 'PATCH', times: 3 })
    expect(found).toMatchObject({ kind: 'found', output: { quote, state: 'shared', total: '2029.80' } })
    expect((await opened(quotes()[0]!.hs_quote_link!)).status).toBe(200)
  })
  test('of the taking back leaves a draft', async () => {
    const { quote } = await newQuote()
    await world.done('share-quote', { quote })
    expect((await world.lost('take-quote-back', { quote }, { method: 'PATCH', times: 3 })).found).toMatchObject({ kind: 'found' })
    expect(quotes()[0]).toMatchObject({ hs_status: 'DRAFT' })
  })
})

describe('sharing', () => {
  test('the link opens exactly what the person has seen, and after taking it back it leads nowhere', async () => {
    const { quote } = await newQuote({ letter: 'Guten Tag,' })
    const agreed = await world.shown('share-quote', { quote })
    expect(agreed.parts.slice(1).map(({ title, text }: any) => [title, text])).toEqual([['Drucker DR-4711', '10 × 199.99 EUR = 1999.90 EUR'], ['Wartung', '1 × 29.90 EUR = 29.90 EUR']])
    const { link, pdf } = await world.done('share-quote', { quote }, { agreed })
    const { status, page } = await opened(link)
    expect(status).toBe(200)
    for (const words of ['Angebot', 'Drucker DR-4711', 'Kim Kunde (kim@kunde.test)', 'Total 2029.80 EUR', UNTIL]) expect(page).toContain(words)
    expect(pdf).toStartWith('https://app.hubspot.com/')
    // nobody changes what the customer is reading
    const [line] = await world.read('find-line-items', { quote })
    for (const [action, input] of [['change-quote', { quote, title: 'Neu' }], ['archive-quote', { quote }], ['make-line-item', { quote, product: PRINTER }], ['change-line-item', { lineItem: line.lineItem, quantity: '1' }], ['archive-line-item', { lineItem: line.lineItem }], ['share-quote', { quote }]] as const) await world.notDone(action, input, /shared/)
    await world.done('take-quote-back', { quote })
    expect((await opened(link)).status).toBe(404)
    await world.done('change-quote', { quote, title: 'Neu', expiresOn: '2027-06-01' })
    expect(await world.read('read-quote', { quote })).toMatchObject({ title: 'Neu', expiresOn: '2027-06-01', state: 'draft', link: null })
    await world.done('archive-quote', { quote })
    expect(quotes()).toEqual([])
  })
  test('a price that a colleague changed after the yes goes out to nobody', async () => {
    const { quote, lines } = await newQuote()
    const agreed = await world.shown('share-quote', { quote })
    await world.apps.do('hubspot', 'write_record', { object: 'line_items', record: lines[0].lineItem, properties: { price: '1.99' } })
    const outcome: any = await world.write('share-quote', { quote }, { agreed })
    expect(outcome.kind).not.toBe('done')
    expect(quotes()[0]).toMatchObject({ hs_status: 'DRAFT' })
    expect(quotes()[0]!.hs_quote_link).toBeUndefined()
  })
  test('what cannot be shared is said before anybody is asked', async () => {
    const { quote } = await newQuote({ expiresOn: '2027-03-30' })
    await world.notDone('share-quote', { quote }, /has run out on 2027-03-30/)
    const { lines } = await world.done('make-quote-for-deal', { deal: deal(), expiresOn: UNTIL, lines: [{ name: 'Ware', price: '1' }] })
    const [, second] = quotes()
    await world.done('archive-line-item', { lineItem: lines[0].lineItem })
    await world.notDone('share-quote', { quote: String(second!.id) }, /has no line/)
  })
  test('where a colleague has to say yes in HubSpot, it waits there, and nobody goes past that', async () => {
    await world.apps.do('hubspot', 'quote', { approvals: true })
    const { quote } = await newQuote()
    expect(await world.done('share-quote', { quote })).toMatchObject({ state: 'waits_for_yes', link: null })
    await world.notDone('share-quote', { quote }, /waits for a yes in HubSpot/)
  })
  test('one that the customer has accepted stays', async () => {
    const { quote } = await newQuote()
    await world.done('share-quote', { quote })
    await world.apps.do('hubspot', 'quote', { quote, does: 'accept' })
    await world.notDone('take-quote-back', { quote }, /has accepted this quote/)
    expect(await world.read('read-quote', { quote })).toMatchObject({ state: 'accepted' })
  })
  test('a quote takes few requests', async () => {
    await requests()
    await newQuote()
    const asked = (await requests()).all
    expect(asked).toBeLessThanOrEqual(16)
  })
})
