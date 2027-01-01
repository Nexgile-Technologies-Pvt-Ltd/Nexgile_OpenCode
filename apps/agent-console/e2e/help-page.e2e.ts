/** The page "Help from Nexgile" (RDY-8, #2134): in a Runtime that Nexgile runs for its customer, an administrator says whether somebody of the support may look inside, sees what they looked at, and ends it. */
import type { Browser, BrowserContext, BrowserContextOptions, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const AREA = 'finance'
const HOUR = 3_600_000
const unique = (word: string): string => `${word}-${crypto.randomUUID().slice(0, 6)}`
const picture = async (page: Page, name: string): Promise<void> => {
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/help-${name}.png`, fullPage: true })
}
async function openAs(browser: Browser, bench: Bench, name: string, roles: Record<string, string[]>, options: BrowserContextOptions = {}): Promise<{ page: Page; context: BrowserContext }> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce', ...options })
  await bench.signInAs(context, name, roles)
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${AREA}/help`)
  return { page, context }
}
interface Told { id: string; person: string; reason: string; withTexts: boolean; areas: string[]; hours: number; askedBy: string | null; askedAt: string; ended: string | null }
const door = (more: Partial<Told> = {}): Told => ({ id: crypto.randomUUID(), person: unique('Kim Example'), reason: 'Runs wait since noon, and nobody knows why', withTexts: false, areas: [], hours: 4, askedBy: 'Olivia Owner', askedAt: new Date().toISOString(), ended: null, ...more })
const card = (page: Page, { person }: Told): Locator => page.getByRole('main').getByRole('listitem', { name: `${person}, support of Nexgile`, exact: true })
const heard = (page: Page, text: string): Promise<void> => expect(page.getByRole('status')).toContainText(text)

/** The Console ignores clicks in the first moment of a page. There is not always a button to wait for here. */
const settled = async (page: Page): Promise<void> => {
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible()
  await page.waitForTimeout(800)
}

test.afterEach(({ bench }) => bench.tell('leaveHelp'))

test('from the question to the end: an administrator reads what the person would see, lets them in, sees each look, and ends it', async ({ browser, bench }) => {
  test.setTimeout(75_000)
  const one = door({ withTexts: true, areas: [AREA] })
  await bench.tell('help', { area: AREA, doors: [] })
  const { page } = await openAs(browser, bench, 'Pia', { [AREA]: ['administrator', 'operator'] })
  await settled(page)
  await expect(page.getByRole('navigation').getByRole('link', { name: 'Help from Nexgile', exact: true })).toBeVisible()
  await expect(page.getByRole('main')).toContainText('Nobody of Nexgile can look inside, and nobody asks to.')
  await expectAccessible(page)
  await picture(page, 'nobody')

  // it comes by itself, without a click
  await bench.tell('help', { area: AREA, doors: [one] })
  const its = card(page, one)
  await expect(its).toContainText('Waits for you', { timeout: 15_000 })
  await expect(its).toContainText('Runs wait since noon, and nobody knows why')
  await expect(its).toContainText('It would be open for 4 hours from the first yes on.')
  expect(await bench.tell('helpLook', { door: one.id, what: 'runs', area: AREA })).toEqual({ refused: 'closed' })
  await expectAccessible(page)
  await picture(page, 'asked')

  const ask = its.getByRole('button', { name: `Let in ${one.person} …` })
  await ask.press('Enter')
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('no file is given out, and nothing can be changed')
  await expectAccessible(page)
  await picture(page, 'let-in')
  // a change of mind opens nothing
  await page.keyboard.press('Escape')
  await expect(ask).toBeFocused()
  await expect(its).toContainText('Waits for you')
  await ask.press('Enter')
  await dialog.getByRole('button', { name: 'Let in for 4 hours', exact: true }).press('Enter')
  await heard(page, `${one.person} can look inside now.`)
  await expect(its).toContainText('Can look inside')
  await expect(its).toContainText('Looked at nothing yet.')

  const { text } = (await bench.tell('helpLook', { door: one.id, what: 'runs', area: AREA })) as { text: string }
  const [run] = (JSON.parse(text) as { runs: Array<{ id: string }> }).runs
  if (run) await bench.tell('helpLook', { door: one.id, what: 'run', area: AREA, id: run.id })
  else await bench.tell('helpLook', { door: one.id, what: 'numbers' })
  await its.getByText('Looked 2 times').click({ timeout: 15_000 })
  await expect(its).toContainText('The list of the runs')
  await expect(its).toContainText(run ? 'One run.' : 'How the machine is, and the numbers of the runs')
  await expectAccessible(page)
  await picture(page, 'open')

  await its.getByRole('button', { name: `End it now for ${one.person} …` }).press('Enter')
  await dialog.getByRole('button', { name: 'End it now', exact: true }).press('Enter')
  await heard(page, `${one.person} cannot look inside.`)
  await expect(page.getByRole('heading', { name: 'Asked for and open' })).toBeFocused()
  await expect(its).toContainText('An administrator ended it')
  await expect(its.getByRole('button')).toHaveCount(0)
  expect(await bench.tell('helpLook', { door: one.id, what: 'runs', area: AREA })).toEqual({ refused: 'closed' })
  await expectAccessible(page)
  await picture(page, 'ended')
})

test('a door that Studio closes while the dialog is open says so, one whose time is over closes on the page, and a refusal holds', async ({ browser, bench }) => {
  test.setTimeout(60_000)
  const [gone, late, no] = [door(), door({ hours: 1 }), door({ askedBy: null })]
  await bench.tell('help', { area: AREA, doors: [gone, late, no] })
  const { page } = await openAs(browser, bench, 'Pia', { [AREA]: ['administrator'] })
  const dialog = page.getByRole('dialog')
  await card(page, gone).getByRole('button', { name: `Let in ${gone.person} …` }).click()
  await bench.tell('help', { area: AREA, doors: [{ ...gone, ended: 'owner' }, late, no] })
  await dialog.getByRole('button', { name: 'Let in for 4 hours' }).click()
  // the page shows what is true now, and the keyboard is where it goes on
  await expect(dialog).toHaveCount(0)
  await heard(page, 'The question is closed, because the page has changed in the meantime.')
  await expect(page.getByRole('heading', { name: 'Asked for and open' })).toBeFocused()
  await expect(card(page, gone)).toContainText('It was closed in Studio')

  await card(page, late).getByRole('button', { name: `Let in ${late.person} …` }).click()
  await dialog.getByRole('button', { name: 'Let in for 1 hour', exact: true }).click()
  await expect(card(page, late)).toContainText('Can look inside')
  await bench.tell('help', { area: AREA, later: HOUR + 1_000 })
  // the page asks every ten seconds, and leaves a time out when it asked shortly before
  await expect(card(page, late)).toContainText('Its time was over', { timeout: 25_000 })

  await card(page, no).getByRole('button', { name: `Refuse ${no.person} …` }).click()
  await dialog.getByRole('button', { name: 'Refuse', exact: true }).click()
  await expect(card(page, no)).toContainText('An administrator refused it')
})

test('an auditor reads it and decides nothing, whoever only works here finds no such page, and a Runtime of your own has none', async ({ browser, bench }) => {
  const one = door()
  await bench.tell('help', { area: AREA, doors: [one] })
  const { page: auditor } = await openAs(browser, bench, 'Ada', { [AREA]: ['auditor'] })
  await expect(card(auditor, one)).toContainText('Waits for you')
  await expect(card(auditor, one).getByRole('button')).toHaveCount(0)
  const { page: operator } = await openAs(browser, bench, 'Omar', { [AREA]: ['operator'] })
  await settled(operator)
  await expect(operator.getByRole('navigation').getByRole('link', { name: 'Help from Nexgile' })).toHaveCount(0)
  await expect(operator.getByRole('main')).not.toContainText(one.person)
  await bench.tell('leaveHelp')
  const { page } = await openAs(browser, bench, 'Pia', { [AREA]: ['administrator'] })
  await settled(page)
  await expect(page.getByRole('navigation').getByRole('link', { name: 'Help from Nexgile' })).toHaveCount(0)
})

test('on a phone, in German, with a name and a reason as long as they can be', async ({ browser, bench }) => {
  const one = door({ person: `Kim ${'Beispielhausen-'.repeat(12)}`, reason: `Läufe warten ${'seit-heute-Mittag-'.repeat(27)}`, withTexts: true, areas: [AREA] })
  await bench.tell('help', { area: AREA, doors: [one] })
  const { page } = await openAs(browser, bench, 'Pia', { [AREA]: ['administrator'] }, { viewport: { width: 320, height: 700 }, locale: 'de-DE' })
  await settled(page)
  await expect(page.getByRole('main').getByRole('listitem').first()).toContainText('Wartet auf Sie')
  await fits(page)
  await expectAccessible(page)
  await picture(page, 'phone')
  await page.getByRole('main').getByRole('button', { name: /^Hereinlassen/ }).click()
  await fits(page)
  await expectAccessible(page)
})
