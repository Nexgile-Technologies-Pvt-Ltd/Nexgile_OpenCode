/** The whole graph of a base (KNW-5, #2159) for the browser tests: a made-up plant with so many facts that nobody reads them one by one, and what somebody does with the picture. */
import { expect, type Locator, type Page } from '@playwright/test'
import type { GivenText } from './bases.ts'
import { main } from './facts.ts'

const link = (id: string, title: string, back: string, from: string, to: string, one: 'to' | null = null) => ({ id, title, back, from, to, one, about: '' })
export const PLANT_KINDS = {
  kinds: ['Pump', 'Order', 'Supplier', 'Person', 'Unit', 'Building', 'Country'].map((title) => ({ id: title.toLowerCase(), title, about: '' })),
  links: [
    link('asks-for', 'asks for', 'is asked for by', 'order', 'pump'), link('placed-with', 'is placed with', 'has', 'order', 'supplier'), link('ordered-by', 'was ordered by', 'has ordered', 'order', 'person'), link('delivers', 'delivers', 'is delivered by', 'supplier', 'pump'),
    link('built-into', 'is built into', 'contains', 'pump', 'unit', 'to'), link('stands-in', 'stands in', 'has', 'unit', 'building', 'to'), link('looks-after', 'looks after', 'is looked after by', 'person', 'building'), link('lies-in', 'lies in', '', 'building', 'country', 'to'), link('replaces', 'replaces', 'is replaced by', 'pump', 'pump'),
  ],
}
const PEOPLE = ['Mara Quist', 'Tilo Brandt', 'Ines Falk', 'Jonas Reed', 'Lea Vogt', 'Nils Aker', 'Rosa Lind', 'Emil Hart']
const range = <T>(count: number, make: (i: number) => T): T[] => Array.from({ length: count }, (_, i) => make(i))
/** Two of them are the same one, written in two ways. */
const SUPPLIERS = ['Northwind lamps', 'Northwind lamps GmbH', ...range(28, (i) => `Supplier ${String(i + 1).padStart(2, '0')}`)]

type Given = { document: string; from: { kind: string; name: string }; link: string; to: { kind: string; name: string }; words: string }
function said(document: string, id: string, from: string, to: string): Given {
  const { title, from: one, to: other } = PLANT_KINDS.links.find((own) => own.id === id)!
  return { document, from: { kind: one, name: from }, link: id, to: { kind: other, name: to }, words: `${from} ${title} ${to}.` }
}
/** 90 pumps, 300 orders, 30 suppliers, 8 people, 20 units, 6 buildings and one country. A pump of them is built into two units, which cannot be. */
export function madePlant(orders = 300): { changes: GivenText[][]; facts: Given[] } {
  const pumps = range(90, (i) => `P-${101 + i}`)
  const units = range(20, (i) => `U-${i + 1}`)
  const halls = range(6, (i) => `Hall ${i + 1}`)
  const facts = [
    ...pumps.map((pump, i) => said('parts', 'built-into', pump, units[i % 20]!)), said('parts', 'built-into', 'P-101', 'U-9'), said('parts', 'replaces', 'P-190', 'P-101'),
    ...units.map((unit, i) => said('halls', 'stands-in', unit, halls[i % 6]!)), ...halls.map((hall) => said('halls', 'lies-in', hall, 'Norway')), ...PEOPLE.map((person, i) => said('halls', 'looks-after', person, halls[i % 6]!)),
    ...SUPPLIERS.map((supplier, i) => said('suppliers', 'delivers', supplier, pumps[(i * 7 + 3) % 90]!)),
    ...range(orders, (i) => `Order ${8001 + i}`).flatMap((order, i) => {
      const document = i < orders / 2 ? 'orders-may' : 'orders-june'
      // every third one is placed with the same supplier, so there is something to group
      return [said(document, 'asks-for', order, pumps[(i * 13) % 90]!), said(document, 'placed-with', order, SUPPLIERS[i % 3 === 0 ? 0 : (i * 5) % 30]!), said(document, 'ordered-by', order, PEOPLE[i % 8]!)]
    }),
  ]
  const titles: Record<string, string> = { parts: 'Parts list', halls: 'Halls', suppliers: 'Suppliers', 'orders-may': 'Order book, May', 'orders-june': 'Order book, June' }
  const texts = Object.entries(titles).map(([key, title]) => ({ key, title, text: `# ${title}\n\n${facts.filter(({ document }) => document === key).map(({ words }) => words).join('\n\n')}` }))
  return { changes: [texts], facts }
}
/** How many facts that are. */
export const FACTS_OF_PLANT = madePlant().facts.length

export const WHOLE = '/facts?view=whole'
export const picture = (page: Page): Locator => main(page).locator('[data-whole]')
/** The place in it that takes the keyboard. */
export const field = (page: Page): Locator => main(page).getByRole('application')
export const canvas = (page: Page): Locator => picture(page).locator('canvas')
export const chosen = (page: Page): Locator => main(page).locator('[data-chosen]')
export const looks = (page: Page, which: string): Locator => main(page).locator(`[data-look=${which}]`)
export const menu = (page: Page, name: string | RegExp): Locator => page.locator('main summary', { hasText: name })
/** Everything has come, and nothing moves any more. */
export async function rests(page: Page): Promise<void> {
  await expect(picture(page)).toBeVisible()
  await expect(picture(page).locator('[data-not-yet]')).toHaveCount(0)
  let before = ''
  await expect
    .poll(async () => {
      const now = await canvas(page).evaluate((one) => (one as HTMLCanvasElement).toDataURL())
      const isStill = now === before
      before = now
      return isStill
    }, { intervals: [200] })
    .toBe(true)
}

/** The box that says what is under the mouse. */
export const tip = (page: Page): Locator => picture(page).locator('.pointer-events-none')
/** Looks for something in the picture, and puts the mouse there: the first place where the box beside the mouse begins with these words. `every`: in steps of so many pixels. */
export async function under(page: Page, words: string | RegExp, every = [40, 20, 10]): Promise<[x: number, y: number]> {
  const [source, flags] = typeof words === 'string' ? [`^${words.replaceAll(/[.()]/g, String.raw`\$&`)}$`, ''] : [words.source, words.flags]
  const at = await canvas(page).evaluate(
    async (one, { source, flags, every }) => {
      const is = new RegExp(source, flags)
      const box = one.getBoundingClientRect()
      for (const step of every) {
        for (let y = step / 2; y < box.height; y += step) {
          for (let x = step / 2; x < box.width; x += step) {
            // what floats above the picture hides it from the mouse
            const top = document.elementFromPoint(box.x + x, box.y + y)
            if (top && top !== one) continue
            one.dispatchEvent(new PointerEvent('pointermove', { clientX: box.x + x, clientY: box.y + y, pointerType: 'mouse' }))
            await new Promise((done) => setTimeout(done))
            if (is.test(one.closest('figure')!.querySelector('.pointer-events-none p')?.textContent ?? '')) return [x, y] as const
          }
        }
      }
      return null
    },
    { source: source!, flags: flags!, every },
  )
  if (!at) throw new Error(`Nothing in the picture is called ${words}`)
  await canvas(page).hover({ position: { x: at[0], y: at[1] } })
  await expect(tip(page).locator('p').first()).toHaveText(words)
  const { x, y } = (await canvas(page).boundingBox())!
  return [x + at[0], y + at[1]]
}
export const press = async (page: Page, words: string | RegExp): Promise<void> => {
  await page.mouse.click(...(await under(page, words)))
  await rests(page)
}

/** Looks for a thing by its name and the word for its kind, and lets the picture fly there. */
export async function find(page: Page, name: string, kind: string): Promise<void> {
  await menu(page, 'Find a thing').click()
  await page.locator('main details[open] input[type=search]').fill(name)
  await page.locator('main details[open]').getByRole('button', { name: `${name} ${kind}`, exact: true }).click()
}
