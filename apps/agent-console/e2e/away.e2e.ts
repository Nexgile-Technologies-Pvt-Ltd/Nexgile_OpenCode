/** Somebody is on holiday, or ill (#2215): they say it beside what waits for them, an administrator says it on the page "Access", and a role is given until a day. */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { phone } from './support/phone.ts'
import { saidIn } from './support/said.ts'

const AREA = 'finance'
const unique = (name: string): string => `${name}-${crypto.randomUUID().slice(0, 8)}`
/** A day as a field wants it. */
const inDays = (days: number): string => {
  const day = new Date()
  day.setDate(day.getDate() + days)
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`
}
const shown = (day: string): string => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T00:00Z`))
const inbox = (bench: Bench): string => `${bench.address}/areas/${AREA}/inbox`
/** They were here before, so it is the same person in another browser. */
const signIn = async (context: BrowserContext, { cookie }: { cookie: Parameters<BrowserContext['addCookies']>[0][number] }): Promise<Page> => {
  await context.addCookies([cookie])
  return context.newPage()
}
const away = (page: Page): Locator => page.locator('[data-part="away"]')
const people = (page: Page): Locator => page.getByRole('region', { name: 'People', exact: true })
const of = (page: Page, name: string): Locator => people(page).getByRole('listitem').filter({ hasText: name }).first()

test('a person says with the keyboard that they are away, what comes then goes to the stand-in at once, and the person is back', async ({ page, context, bench }) => {
  const [lead, deputy, mia, sam] = [unique('lead'), unique('deputy'), unique('Mia'), unique('Sam')]
  const theDeputy = await bench.tell('person', { name: sam, roles: { [AREA]: [deputy] } })
  await bench.signInAs(context, mia, { [AREA]: [lead] })
  await page.goto(inbox(bench))
  const say = away(page).getByRole('button', { name: 'I am away…' })
  await say.focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'When are you away?' })
  await expect(dialog.getByLabel('First day')).toHaveValue(inDays(0))
  await expect(dialog).toContainText('Nobody is asked why.')
  await expectAccessible(page)
  // without a last day nothing is sent, and the field says so
  await dialog.getByRole('button', { name: 'Save' }).press('Enter')
  await expect(dialog).toContainText('Say until when.')
  await expect(dialog.getByLabel('Last day')).toBeFocused()
  await expectAccessible(page)
  // closed without saving, nothing holds
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(say).toBeFocused()
  await page.keyboard.press('Enter')
  await dialog.getByLabel('Last day').fill(inDays(4))
  await page.keyboard.press('Enter')
  await expect(dialog).toHaveCount(0)
  await expect(saidIn(away(page))).toContainText('Saved. It holds in every area in which you have a role.')
  await expect(away(page)).toContainText('You are away until')
  await expect(away(page)).toContainText('one message says what still waits')
  await expectAccessible(page)
  await page.reload()
  await expect(away(page).getByText('You are away until')).toHaveText(`You are away until ${shown(inDays(4))}.`)

  // what is asked now waits for the stand-in at once. Mia may answer it all the same
  const { id } = await bench.tell('ask', { role: lead, standIn: deputy, hours: 20 })
  await page.goto(`${inbox(bench)}/${id}`)
  await expect(page.getByText('Of those who are asked first, not enough are here or may decide this.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Book the refund: EUR 800.00' })).toBeVisible()
  const standIn = await context.browser()!.newContext()
  try {
    const theirs = await signIn(standIn, theDeputy)
    await theirs.goto(`${inbox(bench)}/${id}`)
    await expect(theirs.getByRole('button', { name: 'Book the refund: EUR 800.00' })).toBeVisible()
    await expect(theirs.getByText('Of those who are asked first, not enough are here or may decide this.')).toBeVisible()
  } finally {
    await standIn.close()
  }

  // other days, and back
  await page.goto(inbox(bench))
  await away(page).getByRole('button', { name: 'Change the days' }).click()
  await expect(dialog.getByLabel('Last day')).toHaveValue(inDays(4))
  await dialog.getByLabel('First day').fill(inDays(2))
  await dialog.getByLabel('Last day').fill(inDays(9))
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(away(page)).toContainText('You will be away from')
  await expect(away(page).getByRole('button', { name: 'I will not be away' })).toBeVisible()
  await away(page).getByRole('button', { name: 'Change the days' }).click()
  await expect(dialog.getByLabel('First day')).toHaveValue(inDays(2))
  await dialog.getByLabel('First day').fill(inDays(0))
  await dialog.getByRole('button', { name: 'Save' }).click()
  await away(page).getByRole('button', { name: 'I am back' }).press('Enter')
  await expect(saidIn(away(page))).toContainText('You are here again.')
  await expect(say).toBeVisible()
  await page.reload()
  await expect(say).toBeVisible()
})

test('an administrator says it of somebody who is ill; the person reads who said it, and ends it', async ({ page, context, bench }) => {
  const [mia, ada] = [unique('Mia'), unique('Ada')]
  const person = await bench.tell('person', { name: mia, roles: { [AREA]: ['approver'] } })
  await bench.signInAs(context, ada, { [AREA]: ['administrator'] })
  await page.goto(`${bench.address}/areas/${AREA}/access?search=${mia}`)
  await of(page, mia).getByRole('button', { name: `${mia} is away` }).click()
  const dialog = page.getByRole('dialog', { name: `When is ${mia} away?` })
  await expect(dialog).toContainText('without the days and without a reason')
  await dialog.getByLabel('Last day').fill(inDays(3))
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(saidIn(people(page))).toContainText(`Saved. ${mia} is away from`)
  await expect(of(page, mia)).toContainText('Away until')
  await expectAccessible(page)
  // of themselves they say it beside what waits for them, not here
  await page.goto(`${bench.address}/areas/${AREA}/access?search=${ada}`)
  await expect(of(page, ada)).toContainText('Administrator')
  await expect(of(page, ada).getByRole('button', { name: 'is away' })).toHaveCount(0)

  const theirs = await context.browser()!.newContext()
  try {
    const own = await signIn(theirs, person)
    await own.goto(inbox(bench))
    await expect(away(own)).toContainText('An administrator has said so.')
    await away(own).getByRole('button', { name: 'I am back' }).click()
    await expect(away(own).getByRole('button', { name: 'I am away…' })).toBeVisible()
  } finally {
    await theirs.close()
  }
  await page.goto(`${bench.address}/areas/${AREA}/access?search=${mia}`)
  await expect(of(page, mia)).toContainText('Approver')
  await expect(of(page, mia)).not.toContainText('Away until')

  // and the administrator ends it too, after a second look
  await of(page, mia).getByRole('button', { name: `${mia} is away` }).click()
  await dialog.getByLabel('First day').fill(inDays(1))
  await dialog.getByLabel('Last day').fill(inDays(3))
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(of(page, mia)).toContainText('Away from')
  await of(page, mia).getByRole('button', { name: `${mia} is back` }).click()
  await expect(of(page, mia)).toContainText(`What still waits for ${mia} goes to them now.`)
  await of(page, mia).getByRole('button', { name: 'Yes, they are back' }).press('Enter')
  await expect(saidIn(people(page))).toContainText(`${mia} is back.`)
  await expect(of(page, mia)).not.toContainText('Away from')
})

test('a role until a day, another last day, and none any more', async ({ page, context, bench }) => {
  const mia = unique('Mia')
  await bench.tell('person', { name: mia, roles: { [AREA]: ['approver'] } })
  await bench.signInAs(context, unique('Ada'), { [AREA]: ['administrator'] })
  await page.goto(`${bench.address}/areas/${AREA}/access?search=${mia}`)
  await of(page, mia).getByRole('button', { name: `Give a role to ${mia}` }).click()
  const give = page.getByRole('dialog', { name: `Give a role to ${mia}` })
  await give.getByLabel('Role').selectOption('Operator')
  await give.getByLabel('Last day, if it ends by itself').fill(inDays(14))
  await give.getByLabel('Why? It stands in the record').fill('Stands in during the holidays.')
  await expectAccessible(page)
  await give.getByRole('button', { name: 'Give the role' }).click()
  await expect(saidIn(people(page))).toContainText(`${mia} has the role “Operator” until`)
  const operator = of(page, mia).locator('[data-role=operator]')
  await expect(operator).toContainText('(until')
  await operator.getByRole('button', { name: `Another last day for: Operator of ${mia}` }).click()
  const other = page.getByRole('dialog', { name: `Another last day for: Operator of ${mia}` })
  await expect(other.getByLabel('Last day, if it ends by itself')).toHaveValue(inDays(14))
  await other.getByLabel('Last day, if it ends by itself').fill('')
  await other.getByLabel('Why? It stands in the record').fill('For good.')
  await other.getByRole('button', { name: 'Save' }).click()
  await expect(saidIn(people(page))).toContainText(`${mia} has the role “Operator” until somebody takes it back.`)
  await expect(operator).not.toContainText('(until')
  await page.reload()
  await expect(operator).toContainText('Stands in during the holidays.')
  await expect(operator).not.toContainText('(until')
})

test('on a phone, in German', async ({ browser, browserName, bench }) => {
  const context = await browser.newContext({ ...phone(browserName), locale: 'de-DE' })
  try {
    const mia = unique('Mia')
    await bench.signInAs(context, mia, { [AREA]: ['administrator', 'approver'] })
    const page = await context.newPage()
    await page.goto(inbox(bench))
    await away(page).getByRole('button', { name: 'Ich bin abwesend …' }).tap()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Letzter Tag').fill(inDays(3))
    await fits(page)
    await dialog.getByRole('button', { name: 'Speichern' }).tap()
    await expect(away(page)).toContainText('abwesend')
    await expect(away(page).getByRole('button', { name: 'Ich bin wieder da' })).toBeVisible()
    await fits(page)
    await expectAccessible(page)
    await page.goto(`${bench.address}/areas/${AREA}/access?search=${mia}`)
    await expect(page.getByText(/^Abwesend bis/)).toBeVisible()
    await fits(page)
  } finally {
    await context.close()
  }
})
