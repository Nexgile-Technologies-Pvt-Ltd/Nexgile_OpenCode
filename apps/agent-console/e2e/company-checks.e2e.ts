/** The checks of the company itself (SAF-7): what everybody reads, what an administrator switches on, and what a person reads before they decide. */
import type { Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const card = (page: Page): Locator => page.getByRole('region', { name: /^(Checks of your own|Eigene Prüfungen)$/ })
const picture = async (page: Page, name: string, of: Page | Locator = page): Promise<void> => {
  if (process.env.PICTURES) await of.screenshot({ path: `${process.env.PICTURES}/checks-${name}.png`, ...(of === page && { fullPage: true }) })
}
const open = async (page: Page, bench: Bench, area: string): Promise<Locator> => {
  await page.goto(`${bench.address}/areas/${area}/overview`)
  await expect(card(page)).toBeVisible()
  // a button takes no press in the first moment of a page (`settled`), and here a page can have none
  await page.waitForTimeout(800)
  return card(page)
}
const checksOf = async (page: Page, bench: Bench, area: string) =>
  Object.fromEntries((await (await page.request.get(`${bench.address}/api/v1/areas/${area}`)).json()).content.checks.filter(({ kind }: { kind: string }) => ['http', 'opa'].includes(kind)).map(({ id, isAsked, places, away }: { id: string; isAsked: boolean; places: string[]; away: string }) => [id, isAsked ? { places, away } : null]))
async function save(page: Page, reason = 'Export control wants it'): Promise<Locator> {
  await card(page).getByRole('button', { name: 'Save' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox', { name: 'Why? It stands in the record.' }).fill(reason)
  await dialog.getByRole('button', { name: 'Save' }).click()
  return dialog
}
const one = (rules: Locator, name: string | RegExp): Locator => rules.getByRole('switch', { name })
const HTTP = /^Export control HTTP$/
const OPA = /^Who may see prices OPA$/

const WORDS = {
  'en-GB': { asked: '“Export control” is asked: what comes in and what people answer and what goes out. Away: stop', prices: '“Who may see prices” is asked each time something is read or changed. Away: go on', off: 'off', formats: 'Valid SQL, valid OpenAPI', locked: 'Only the settings file of this installation changes this.' },
  'de-DE': { asked: '„Export control“ wird gefragt: was hereinkommt und was Personen antworten und was hinausgeht. Ausfall: anhalten', prices: '„Who may see prices“ wird jedes Mal gefragt, wenn etwas gelesen oder geändert wird. Ausfall: weitermachen', off: 'aus', formats: 'Gültiges SQL, gültiges OpenAPI', locked: 'Das ändert nur die Einstellungsdatei dieser Installation.' },
} as const
for (const [locale, words] of Object.entries(WORDS)) {
  test(`whoever only reads sees which servers are asked, where and what follows while they are away: ${locale}`, async ({ browser, bench }) => {
    for (const [role, colorScheme, width] of [['auditor', 'light', 1440], ['operator', 'dark', 390], ['administrator', 'light', 320]] as const) {
      const context = await browser.newContext({ locale, colorScheme, viewport: { width, height: 900 }, reducedMotion: 'reduce' })
      // the settings file alone says it here, so an administrator reads it too
      await bench.signInAs(context, 'Ada', { outpost: [role] })
      const page = await context.newPage()
      const rules = await open(page, bench, 'outpost')
      await expect(rules.getByRole('definition')).toHaveText([words.asked, words.prices, words.off])
      await expect(rules).toContainText(words.formats)
      await expect(rules.locator('button, select, input')).toHaveCount(0)
      // a long name, and one in another script
      await expect(rules).toContainText('مراجعة 🧾')
      if (role === 'administrator') await expect(rules).toContainText(words.locked)
      await fits(page)
      await expectAccessible(page)
      await picture(page, `read-${locale}-${width}`, rules)
      await context.close()
    }
  })
}

test('an administrator switches both on, chooses what follows while one is away, and it holds at once', async ({ browser, bench }) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1100 }, reducedMotion: 'reduce' })
  await bench.signInAs(context, 'Ada', { customs: ['administrator'] })
  const page = await context.newPage()
  const rules = await open(page, bench, 'customs')
  await expect(one(rules, HTTP)).not.toBeChecked()
  await expect(rules.getByRole('combobox')).toHaveCount(0)
  await expect(rules.getByRole('button')).toHaveCount(0)
  await one(rules, HTTP).check()
  await one(rules, OPA).check()
  await expect(rules.getByRole('combobox', { name: 'While “Export control” is away' })).toHaveValue('stop')
  await expectAccessible(page)
  await picture(page, 'both-on', rules)
  await picture(page, 'page')
  await rules.getByText('Where they are asked').click()
  const places = rules.getByRole('group', { name: 'Where “Export control” is asked' })
  await expect(places.getByRole('checkbox', { checked: true })).toHaveCount(1)
  await expect(rules).toContainText('“Who may see prices” is asked each time an agent or a workflow reads or changes something.')
  // without a place nobody would ask it
  await places.getByRole('checkbox', { name: 'What goes out' }).uncheck()
  await rules.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(places).toContainText('Choose at least one place.')
  await expect(places.getByRole('checkbox').first()).toBeFocused()
  await places.getByRole('checkbox', { name: 'What models read' }).check()
  await expect(places).toContainText('A model is asked several times for one answer')
  await places.getByRole('checkbox', { name: 'What goes out' }).check()
  await rules.getByRole('combobox', { name: 'While “Who may see prices” is away' }).selectOption({ label: 'Away: ask a person' })
  await expectAccessible(page)
  await rules.getByRole('button', { name: 'Save' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('listitem')).toHaveText(['“Export control” is asked: what a model reads and what goes out. Away: stop', '“Who may see prices” is asked each time something is read or changed. Away: ask a person'])
  await expect(dialog).toContainText('It holds within five seconds, also for work that has begun.')
  await expectAccessible(page)
  await dialog.getByRole('textbox').fill('Ab heute 🧾 <b>x</b>')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(rules).toContainText('Saved. It holds within five seconds.')
  expect(await checksOf(page, bench, 'customs')).toEqual({ 'export-control': { places: ['to_model', 'to_system'], away: 'stop' }, prices: { places: [], away: 'ask' }, long: null })
  await page.reload()
  await expect(one(rules, HTTP)).toBeChecked()
  await expect(rules.getByRole('combobox', { name: 'While “Who may see prices” is away' })).toHaveValue('ask')
  // the page of all changes names it, too
  await page.goto(`${bench.address}/areas/customs/changes`)
  await expect(page.getByRole('main')).toContainText('Checks of the company')
  await context.close()
})

test('to ask less needs a second administrator, on a telephone and with the keyboard', async ({ browser, bench }) => {
  await bench.tell('settings', { area: 'bulwark', by: 'person-1', changes: [{ name: 'checks', value: { 'export-control': { away: 'stop' }, prices: { away: 'stop' } }, reason: 'For a test' }] })
  const [first, second] = [await browser.newContext({ reducedMotion: 'reduce' }), await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 390, height: 800 } })]
  await bench.signInAs(first, 'Ada', { bulwark: ['administrator'] })
  await bench.signInAs(second, 'Max', { bulwark: ['administrator'] })
  const [page, theirs] = [await first.newPage(), await second.newPage()]
  const rules = await open(page, bench, 'bulwark')
  await one(rules, OPA).focus()
  await page.keyboard.press('Space')
  await expect(one(rules, OPA)).not.toBeChecked()
  await rules.getByRole('button', { name: 'Save' }).press('Enter')
  await expect(page.getByRole('dialog')).toContainText('More goes through than before. So another administrator has to agree first.')
  await page.getByRole('dialog').getByRole('textbox').fill('The server moves to another address')
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).press('Enter')
  await expect(rules).toContainText('A change waits for another administrator')
  await expect(rules.getByRole('switch')).toHaveCount(0)
  await expect(rules.getByRole('button', { name: 'Agree' })).toHaveCount(0)
  expect((await checksOf(page, bench, 'bulwark')).prices).toEqual({ places: [], away: 'stop' })

  const other = await open(theirs, bench, 'bulwark')
  await expect(other).toContainText('The server moves to another address')
  await expect(other).toContainText('“Who may see prices” is not asked any more')
  await fits(theirs)
  await expectAccessible(theirs)
  await picture(theirs, 'agree-390', other)
  await other.getByRole('button', { name: 'Agree' }).click()
  await theirs.getByRole('dialog').getByRole('button', { name: 'Agree' }).click()
  await expect(one(other, OPA)).not.toBeChecked()
  expect((await checksOf(page, bench, 'bulwark')).prices).toBeNull()

  // one more, which is taken back
  await open(page, bench, 'bulwark')
  await rules.getByRole('combobox', { name: 'While “Export control” is away' }).selectOption({ label: 'Away: go on' })
  await save(page)
  await rules.getByRole('button', { name: 'Take it back' }).click()
  await page.getByRole('dialog').getByRole('textbox').fill('A mistake')
  await page.getByRole('dialog').getByRole('button', { name: 'Take it back' }).click()
  await expect(rules.getByRole('combobox', { name: 'While “Export control” is away' })).toHaveValue('stop')
  await first.close()
  await second.close()
})

test('beside the settings file it can only be stricter', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada', { passage: ['administrator'] })
  const rules = await open(page, bench, 'passage')
  await expect(one(rules, HTTP)).toBeChecked()
  await expect(one(rules, HTTP)).toBeDisabled()
  await expect(rules).toContainText('What the settings file says stays the least that holds.')
  const away = rules.getByRole('combobox', { name: 'While “Export control” is away' })
  expect(await away.getByRole('option').evaluateAll((all) => all.filter((option) => !(option as HTMLOptionElement).disabled).map((option) => option.textContent))).toEqual(['Away: stop', 'Away: ask a person'])
  await rules.getByText('Where they are asked').click()
  await expect(rules.getByRole('checkbox', { name: 'What goes out' })).toBeDisabled()
  await away.selectOption('stop')
  await rules.getByRole('checkbox', { name: 'What comes in' }).check()
  await save(page)
  await expect(rules).toContainText('Saved.')
  expect((await checksOf(page, bench, 'passage'))['export-control']).toEqual({ places: ['input', 'to_system'], away: 'stop' })
})

test('two windows, and an answer that is broken: whoever was slower is told, and what they chose stays', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada', { lighthouse: ['administrator'] })
  const rules = await open(page, bench, 'lighthouse')
  await one(rules, HTTP).check()
  await bench.tell('settings', { area: 'lighthouse', by: 'person-1', changes: [{ name: 'checks', value: { prices: { away: 'stop' } }, reason: 'For a test' }] })
  const dialog = await save(page)
  await expect(dialog).toContainText('Somebody else has changed this since.')
  await dialog.getByRole('button', { name: 'Go back' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(one(rules, HTTP)).toBeChecked()
  // an alert when it comes after the dialog has closed. What came behind the dialog is said by the voice of the page and stands here without a role (`ui/open-dialog.ts`)
  await expect(rules.getByText('Undo your changes to see what holds now.').filter({ visible: true })).toBeVisible()
  await rules.getByRole('button', { name: 'Undo my changes' }).click()
  await expect(one(rules, HTTP)).not.toBeChecked()
  await expect(one(rules, OPA)).toBeChecked()

  await one(rules, HTTP).check()
  let isBroken = true
  await page.route('**/settings/checks', (route) => (isBroken ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'x', requestId: 'r-9' } }) }) : route.fallback()))
  const again = await save(page)
  await expect(again.getByRole('alert')).toContainText('r-9')
  isBroken = false
  await again.getByRole('button', { name: 'Save' }).click()
  await expect(rules).toContainText('Saved.')
  // what somebody else has switched on stays
  expect(await checksOf(page, bench, 'lighthouse')).toMatchObject({ 'export-control': { away: 'stop' }, prices: { away: 'stop' } })
})

test.describe('a run with these checks', () => {
  // together in one worker: what is made ready for them can be made once in a Runtime
  test.describe.configure({ mode: 'default' })
  test.beforeAll(async ({ bench }) => {
    await bench.tell('bookings', { area: 'frontier', looks: true, sponsor: 'Sina' })
    await bench.tell('settings', { area: 'frontier', by: 'person-1', changes: [{ name: 'checks', value: { 'export-control': { away: 'stop' }, prices: { away: 'stop' } }, reason: 'For a test' }] })
  })

  test('the server says stop: nothing is booked, and the page says why in the words of the server, as text', async ({ page, context, bench }) => {
    await bench.signInAs(context, 'Olga', { frontier: ['operator'] })
    const { runId } = await bench.tell('book', { area: 'frontier', amount: '900.00' })
    await page.goto(`${bench.address}/areas/frontier/runs/${runId}`)
    const main = page.getByRole('main')
    await expect(main).toContainText('The check of the company “Export control” stopped it.')
    await picture(page, 'run-stopped')
    await expect(main).toContainText('We send nothing to <b>Atlantis</b>.')
    await expectAccessible(page)
  })

  test('the server asks for a person, who reads its reason before they decide; its yes is no approval', async ({ page, context, bench }) => {
    await bench.signInAs(context, 'Olga', { frontier: ['finance-lead'] })
    await bench.tell('book', { area: 'frontier', amount: '150.00', waits: true })
    await page.goto(`${bench.address}/areas/frontier/inbox`)
    await page.getByRole('link', { name: /150/ }).first().click({ timeout: 15_000 })
    const why = page.getByRole('region', { name: 'Why you are asked' })
    await expect(why).toContainText('A check of your company wants that a person decides.')
    await expect(why.getByRole('figure', { name: 'What “Export control” says' })).toContainText('A refund of 150 to Atlantis needs a look.')
    await expectAccessible(page)
    await picture(page, 'approval')
    await page.setViewportSize({ width: 390, height: 800 })
    await fits(page)
    await picture(page, 'approval-390')
  })

  test('its server is away: the operators read it among the problems', async ({ page, context, bench }) => {
    await bench.signInAs(context, 'Olga', { frontier: ['operator'] })
    await bench.tell('checkServer', { isAway: true })
    await bench.tell('book', { area: 'frontier', amount: '20.00', waits: true })
    await expect(async () => {
      await page.goto(`${bench.address}/areas/frontier/problems`)
      await expect(page.getByRole('main')).toContainText('A check of your company does not answer', { timeout: 1000 })
    }).toPass({ timeout: 20_000 })
    await picture(page, 'away')
    await bench.tell('checkServer', { isAway: false })
  })
})
