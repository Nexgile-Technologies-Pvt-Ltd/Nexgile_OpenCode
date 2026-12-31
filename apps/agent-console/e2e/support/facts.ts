/** The facts of a made-up plant for the browser tests (KBS-9, #2002), each test with a knowledge base of its own. */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { type GivenBase, type GivenText, madeBase } from './bases.ts'
import type { Bench } from './bench.ts'

/** It has the part `knowledge_facts`, and a made-up model that reads and writes paths (`apps/agent-runtime/src/__tests__/facts-model.ts`). */
export const FACT_AREA = 'almanack'
export const main = (page: Page): Locator => page.getByRole('main')
export const dialog = (page: Page): Locator => page.getByRole('dialog')
export const button = (page: Page, name: string | RegExp): Locator => main(page).getByRole('button', { name, exact: true })
export const answer = (page: Page): Locator => main(page).locator('[data-answer]')
export const toFacts = (page: Page): Promise<void> => main(page).getByRole('link', { name: 'Facts', exact: true }).last().click()
export const around = (page: Page): Locator => main(page).locator('[data-around]')

/** Those of the drawing: a pump, the unit into which it is built, and the order that waits for the unit. */
export const PLANT: GivenText[] = [
  { key: 'parts-list', title: 'Parts list', text: '# Parts list\n\n## Pumps\n\nPump P-20 is built into unit U-7.\n\nPump P-20 replaces pump P-18.\n\nPump P-18 is built into unit U-9.' },
  { key: 'order-book', title: 'Order book', text: '# Order book\n\n## June\n\nOrder 4711 waits for unit U-7.\n\nOrder 4712 waits for unit U-9.' },
  { key: 'deliveries', title: 'Deliveries', text: '# Deliveries\n\nSupplier Nordwerk delivers pump P-20.\n\nSupplier Nordwerk GmbH delivers pump P-18.' },
  { key: 'canteen', title: 'The canteen', text: '# The canteen\n\nOn Friday there is fish.' },
]
export const KINDS = {
  kinds: [{ id: 'part', title: 'Pump' }, { id: 'unit', title: 'Unit' }, { id: 'order', title: 'Order' }, { id: 'supplier', title: 'Supplier' }].map((kind) => ({ about: '', ...kind })),
  links: [
    { id: 'delivers', title: 'delivers', back: 'is delivered by', from: 'supplier', to: 'part' }, { id: 'built-into', title: 'is built into', back: 'contains', from: 'part', to: 'unit' },
    { id: 'replaces', title: 'replaces', back: 'is replaced by', from: 'part', to: 'part' }, { id: 'waits-for', title: 'waits for', back: 'is waited for by', from: 'order', to: 'unit' },
  ].map((link) => ({ about: '', one: null, ...link })),
}
export const fact = (document: string, from: [string, string], link: string, to: [string, string], words: string) => ({ document, from: { kind: from[0], name: from[1] }, link, to: { kind: to[0], name: to[1] }, words })
export const PLANT_FACTS = [
  fact('parts-list', ['part', 'P-20'], 'built-into', ['unit', 'U-7'], 'Pump P-20 is built into unit U-7.'), fact('parts-list', ['part', 'P-20'], 'replaces', ['part', 'P-18'], 'Pump P-20 replaces pump P-18.'),
  fact('order-book', ['order', '4711'], 'waits-for', ['unit', 'U-7'], 'Order 4711 waits for unit U-7.'), fact('order-book', ['order', '4712'], 'waits-for', ['unit', 'U-9'], 'Order 4712 waits for unit U-9.'), fact('parts-list', ['part', 'P-18'], 'built-into', ['unit', 'U-9'], 'Pump P-18 is built into unit U-9.'),
  fact('deliveries', ['supplier', 'Nordwerk'], 'delivers', ['part', 'P-20'], 'Supplier Nordwerk delivers pump P-20.'), fact('deliveries', ['supplier', 'Nordwerk GmbH'], 'delivers', ['part', 'P-18'], 'Supplier Nordwerk GmbH delivers pump P-18.'),
]
export const QUESTION = 'Which orders wait because of pump P-20?'

interface Asked extends GivenBase {
  roles?: string[]
  path?: string
  facts?: typeof PLANT_FACTS
  /** The kinds of things and links, when they are not those of `KINDS`. */
  map?: Pick<typeof KINDS, 'kinds'> & { links: object[] }
  isWaiting?: boolean
}
export async function factsOf(bench: Bench, context: BrowserContext, page: Page, { roles = ['administrator', 'support'], path = '/facts', facts, map = KINDS, isWaiting = false, ...base }: Asked = {}) {
  const id = await madeBase(bench, { area: FACT_AREA, title: 'The plant', changes: [PLANT], ...base })
  if (facts) await bench.tell('facts', { area: FACT_AREA, base: id, ...map, facts, isWaiting })
  const me = await bench.signInAs(context, 'Ada Admin', { [FACT_AREA]: roles })
  const api = `${bench.address}/api/v1/areas/${FACT_AREA}/knowledge-bases/${id}/facts`
  const get = async (more = ''): Promise<any> => (await page.request.get(api + more)).json()
  const at = `${bench.address}/areas/${FACT_AREA}/knowledge-bases/${id}`
  await page.goto(at + path)
  return { id, me, at, api, get }
}

export const ask = async (page: Page, question = QUESTION): Promise<void> => {
  await main(page).getByLabel('Question to the facts').fill(question)
  await button(page, 'Ask').click()
}

/** As if a model had just read them, and nobody had looked at them yet. */
export const allWait = (bench: Bench, base: string): Promise<unknown> => bench.tell('facts', { area: FACT_AREA, base, isWaiting: true })
