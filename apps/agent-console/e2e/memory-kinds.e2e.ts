/** The page Memory where the area says what kinds of entries it has and how they fade (REM-3, #2167): the numbers by kind, the weight with the reason for it, what an operator says instead, and who sees which kind. */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const AREA = 'cabinet'
const main = (page: Page) => page.getByRole('main')
const unique = (name: string): string => `${name}-${crypto.randomUUID().slice(0, 8)}`
const row = (page: Page, text: string) => main(page).getByRole('row').filter({ hasText: text })
const kinds = (page: Page) => main(page).getByRole('navigation', { name: 'Kinds' })
const chip = (page: Page, name: RegExp) => kinds(page).getByRole('link', { name })
const entry = (page: Page, number: number) => main(page).getByRole('listitem').filter({ hasText: new RegExp(`Entry ${number}\\.\\d`) })
/** A press within a moment after a dialog came is none. */
const save = async (page: Page): Promise<void> => {
  await page.waitForTimeout(750)
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).press('Enter')
  await expect(page.getByRole('dialog')).toHaveCount(0)
}

async function open(bench: Bench, context: BrowserContext, { path = 'memory', area = AREA, roles = ['operator'], name = 'Olga' }: { path?: string; area?: string; roles?: string[]; name?: string } = {}): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  return page
}
const numberOn = async (page: Page, name: RegExp): Promise<number> => ((await chip(page, name).count()) === 0 ? 0 : Number((await chip(page, name).innerText()).replace(/\D/g, '')))

test('people see how many entries there are of each kind, ask for one of them, also with words and only from programs, and come back', async ({ context, bench }) => {
  const [customer, system] = [unique('C'), unique('CRM')]
  await bench.tell('remembered', { area: AREA, value: customer, texts: [`Prefers mail, says ${customer}.`, `Two years of warranty for ${customer}.`, `Has a cat, says ${customer}.`], kinds: ['preference', null, null] })
  await bench.tell('sentByProgram', { area: AREA, entries: [{ owner: { customer }, kind: 'agreement', text: `30 days to pay, says ${system}`, source: system }] })
  const page = await open(bench, context)
  await expect(chip(page, /^All/)).toHaveAttribute('aria-current', 'true')
  await expect(row(page, `warranty for ${customer}`)).toContainText('warranty')
  await expect(row(page, `warranty for ${customer}`)).toContainText('1.00 high · a year')
  const [all, own, none] = [await numberOn(page, /^All/), await numberOn(page, /^Own: warranty/), await numberOn(page, /^Without a kind/)]
  expect([all >= 4, own >= 1, none >= 1]).toEqual([true, true, true])
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }

  await chip(page, /^Own: warranty/).focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/kind=warranty$/)
  await expect(chip(page, /^Own: warranty/)).toHaveAttribute('aria-current', 'true')
  await expect(row(page, `warranty for ${customer}`)).toBeVisible()
  await expect(row(page, `Prefers mail, says ${customer}`)).toHaveCount(0)
  await chip(page, /^Without a kind/).click()
  await expect(page).toHaveURL(/kind=-$/)
  await expect(row(page, `Has a cat, says ${customer}`)).toBeVisible()

  // with words the kind stays, and the numbers of all entries do not stand beside a few that were found
  await main(page).getByLabel('In your own words, or the number of a customer').fill('mail')
  await main(page).getByRole('button', { name: 'Find' }).click()
  await expect(page).toHaveURL(/search=mail&kind=-$/)
  await expect(chip(page, /^Without a kind$/)).toHaveAttribute('aria-current', 'true')
  await chip(page, /^Preference$/).click()
  await expect(row(page, `Prefers mail, says ${customer}`)).toBeVisible()

  // only of this program: the numbers are those of this program
  await page.goto(`${bench.address}/areas/${AREA}/memory?from=${encodeURIComponent(`program:${system}`)}`)
  await expect(chip(page, /^All/)).toHaveText(/All\s*1$/)
  await expect(chip(page, /^Agreement/)).toHaveText(/Agreement\s*1$/)
  await expect(kinds(page).getByRole('link')).toHaveCount(2)
  // an address with a kind that nobody has ever had
  await page.goto(`${bench.address}/areas/${AREA}/memory?kind=%3Cb%3Enone`)
  await expect(main(page)).toContainText('Nothing that is remembered fits this search.')
  await expect(chip(page, /^<b>none/)).toHaveAttribute('aria-current', 'true')
  await chip(page, /^All/).click()
  await expect(row(page, `Has a cat, says ${customer}`)).toBeVisible()
})

test('an operator reads why an entry weighs what it does, and says another kind and weight with the keyboard alone', async ({ context, bench }) => {
  const { id } = await bench.tell('remembered', { area: AREA, value: unique('C'), texts: ['Is away until May.', 'Wants letters.'], kinds: ['date', null] })
  const page = await open(bench, context, { path: `memory/${id}` })
  const one = entry(page, 1)
  await expect(one).toContainText('Date')
  await expect(one).toContainText('Weight today 0.80 usual · a month')
  await one.getByText('Weight today').click()
  await expect(one).toContainText('0.80 for its importance (usual) times 1.00 for its age.')
  await expect(one).toContainText(/It loses half of its weight in a month, counted from .+, when it was written\./)
  await expect(one).toContainText('The area says so for this kind.')
  await expectAccessible(page)

  await one.getByRole('button', { name: 'Kind and weight' }).press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Kind and weight of entry 1.1' })
  await expect(dialog.getByRole('combobox', { name: 'Kind', exact: true })).toBeFocused()
  await expect(dialog.getByRole('combobox', { name: 'Kind', exact: true })).toHaveValue('date')
  await expect(dialog.getByRole('combobox', { name: 'Kind', exact: true }).locator('option')).toHaveCount(11)
  await expectAccessible(page)
  await dialog.getByRole('combobox', { name: 'Kind', exact: true }).selectOption('Decision')
  await dialog.getByLabel('How important is it?').selectOption('High')
  await dialog.getByLabel('How fast does it fade?').selectOption('Never')
  await save(page)
  await expect(one).toContainText('Decision')
  await expect(one).toContainText('Weight today 1.00 high · never fades')
  await expect(one).toContainText('A person has said so for this entry.')
  await expect(one.getByRole('button', { name: 'Kind and weight' })).toBeFocused()
  // and back to what the area says, also after a reload
  await page.reload()
  await one.getByRole('button', { name: 'Kind and weight' }).click()
  await dialog.getByRole('combobox', { name: 'Kind', exact: true }).selectOption('Without a kind')
  await dialog.getByLabel('How important is it?').selectOption('As the area says')
  await dialog.getByLabel('How fast does it fade?').selectOption('As the area says')
  await save(page)
  await expect(one).toContainText('Weight today 0.80 usual · a year')
  await expect(one).not.toContainText('Decision')
})

test('somebody else was faster: the dialog says so, and nothing is written over', async ({ context, bench }) => {
  const { id } = await bench.tell('remembered', { area: AREA, value: unique('C'), texts: ['Wants letters.'] })
  const page = await open(bench, context, { path: `memory/${id}` })
  await entry(page, 1).getByRole('button', { name: 'Kind and weight' }).click()
  const answer = await context.request.put(`${bench.address}/api/v1/areas/${AREA}/memory/${id}/entries/1/kind`, { headers: { origin: new URL(bench.address).origin }, data: { version: 1, seen: { kind: null, importance: null, fades: null }, kind: 'contact' } })
  expect(answer.status()).toBe(204)
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('combobox', { name: 'Kind', exact: true }).selectOption('Preference')
  await page.waitForTimeout(750)
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toContainText('This entry has changed in the meantime.')
  await dialog.getByRole('button', { name: 'Go back' }).click()
  await expect(entry(page, 1)).toContainText('Contact')
})

test('an auditor sees no button and no entry of a kind that is for operators, and reads how many are left out', async ({ context, bench }) => {
  const customer = unique('C')
  const { id } = await bench.tell('remembered', { area: AREA, value: customer, texts: ['Two years of warranty.', 'Wants letters.'] })
  const page = await open(bench, context, { roles: ['auditor'], name: 'Audrey', path: `memory/${id}` })
  await expect(main(page)).toContainText('Wants letters.')
  await expect(main(page)).toContainText('1 more entry is of a kind that your roles do not show you.')
  await expect(main(page)).not.toContainText('Two years')
  await expect(main(page).getByRole('button', { name: 'Kind and weight' })).toHaveCount(0)
  await main(page).getByRole('link', { name: 'All memories' }).click()
  await expect(chip(page, /^All/)).toBeVisible()
  await expect(kinds(page)).not.toContainText('warranty')
  await main(page).getByLabel('In your own words, or the number of a customer').fill(`years of warranty ${customer}`)
  await main(page).getByRole('button', { name: 'Find' }).click()
  await expect(main(page)).not.toContainText('Two years of warranty.')
})

test('whoever an entry is about reads its kind and its weight, also of a kind that is for operators', async ({ context, bench }) => {
  const number = unique('S')
  await bench.tell('remembered', { area: AREA, field: 'employee_id', value: number, texts: ['Has a warranty until 2029.', 'Works in Leipzig.'], kinds: [null, 'person'] })
  await bench.signInAs(context, 'Mia', {}, { groups: [`staff-${number}`] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${AREA}/memory/me`)
  await expect(entry(page, 1)).toContainText('warranty')
  await expect(entry(page, 1)).toContainText('Weight today 1.00 high · a year')
  await expect(entry(page, 2)).toContainText('Person')
  await expect(main(page).getByRole('button', { name: 'Kind and weight' })).toHaveCount(0)
  await expectAccessible(page)
})

test('in German, on a phone, and at 200 %', async ({ context, bench }) => {
  const customer = unique('C')
  const { id } = await bench.tell('remembered', { area: AREA, value: customer, texts: [`Ist bis Mai verreist, sagt ${customer}.`], kinds: ['date'] })
  const page = await open(bench, context)
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  const arten = main(page).getByRole('navigation', { name: 'Arten' })
  await expect(arten.getByRole('link', { name: /^Alle/ })).toBeVisible()
  await expect(row(page, `sagt ${customer}`)).toContainText('0,80 üblich · ein Monat')
  for (const width of [1280, 720, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await fits(page)
    await expectAccessible(page)
  }
  await page.goto(`${bench.address}/areas/${AREA}/memory/${id}`)
  await main(page).getByText('Gewicht heute').click()
  await expect(main(page)).toContainText(/Er verliert die Hälfte seines Gewichts in einem Monat, gezählt ab .+, als er geschrieben wurde\./)
  await main(page).getByRole('button', { name: 'Art und Gewicht' }).click()
  await fits(page)
  await expectAccessible(page)
})
