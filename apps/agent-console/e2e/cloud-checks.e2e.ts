/** The services of a cloud that look at texts (SAF-6): what everybody reads, what an administrator switches on and tries, and what a person reads before they decide. */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const card = (page: Page): Locator => page.getByRole('region', { name: /^(Check of your cloud|Prüfung Ihrer Cloud)$/ })
const ownCard = (page: Page): Locator => page.getByRole('region', { name: 'Checks of your own' })
const picture = async (page: Page, name: string, of: Page | Locator = page): Promise<void> => {
  if (process.env.PICTURES) await of.screenshot({ path: `${process.env.PICTURES}/clouds-${name}.png`, ...(of === page && { fullPage: true }) })
}
const open = async (page: Page, bench: Bench, area: string): Promise<Locator> => {
  await page.goto(`${bench.address}/areas/${area}/overview`)
  await expect(card(page)).toBeVisible()
  // a button takes no press in the first moment of a page (`settled`), and here a page can have none
  await page.waitForTimeout(800)
  return card(page)
}
const checksOf = async (page: Page, bench: Bench, area: string) =>
  Object.fromEntries((await (await page.request.get(`${bench.address}/api/v1/areas/${area}`)).json()).content.checks.filter(({ isAsked }: { isAsked: boolean }) => isAsked).map(({ id, places, away, found }: Record<string, any>) => [id, { places, away, found }]))
async function save(page: Page, of: Locator, reason = 'The company wants it'): Promise<Locator> {
  await of.getByRole('button', { name: 'Save' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox', { name: 'Why? It stands in the record.' }).fill(reason)
  await dialog.getByRole('button', { name: 'Save' }).click()
  return dialog
}
const one = (rules: Locator, name: string | RegExp): Locator => rules.getByRole('switch', { name })
const AZURE = /^Azure AI Content Safety$/
const AMAZON = /^Amazon Bedrock Guardrails$/
const GOOGLE = /^Google Model Armor not set up$/
/** All about one service, behind `MORE`. */
const azure = (rules: Locator): Locator => rules.getByRole('group', { name: 'Azure AI Content Safety', exact: true })
const MORE = 'Where they are asked, and a test'
const asAdministrator = async (context: BrowserContext, bench: Bench, area: string, name = 'Ada'): Promise<Page> => {
  await bench.signInAs(context, name, { [area]: ['administrator'] })
  return context.newPage()
}

const WORDS = {
  'en-GB': { asked: '“Azure AI Content Safety” is asked: what comes in and what people answer and what goes out. What it finds from “medium” on: Ask a person. Away: stop', off: 'off', rails: 'is asked: what a model reads. What it finds from “medium” on: Stop. Away: go on', notSetUp: 'not set up', locked: 'Only the settings file of this installation changes this.' },
  'de-DE': { asked: '„Azure AI Content Safety“ wird gefragt: was hereinkommt und was Personen antworten und was hinausgeht. Was er ab „mittel“ findet: Eine Person fragen. Ausfall: anhalten', off: 'aus', rails: 'wird gefragt: was ein Modell liest. Was er ab „mittel“ findet: Stoppen. Ausfall: weitermachen', notSetUp: 'nicht eingerichtet', locked: 'Das ändert nur die Einstellungsdatei dieser Installation.' },
} as const
for (const [locale, words] of Object.entries(WORDS)) {
  test(`whoever only reads sees which services are asked, where and what follows: ${locale}`, async ({ browser, bench }) => {
    for (const [role, colorScheme, width] of [['auditor', 'light', 1440], ['operator', 'dark', 390], ['administrator', 'light', 320]] as const) {
      const context = await browser.newContext({ locale, colorScheme, viewport: { width, height: 900 }, reducedMotion: 'reduce' })
      // the settings file alone says it here, so an administrator reads it too, and can still try whether a service answers
      await bench.signInAs(context, 'Ada', { moat: [role] })
      const page = await context.newPage()
      const rules = await open(page, bench, 'moat')
      await expect(rules.getByRole('definition')).toHaveText([words.asked, words.off, words.off, words.notSetUp, new RegExp(`${words.rails.replaceAll(/[.“”„]/g, '\\$&')}$`)])
      await expect(rules).toContainText('Google Model Armor')
      // a long name in two scripts
      await expect(rules).toContainText('مراجعة 🧾')
      await expect(rules).toContainText('NVIDIA NeMo Guardrails')
      await expect(rules.getByRole('switch')).toHaveCount(0)
      await expect(rules.locator('summary')).toHaveCount(role === 'administrator' ? 1 : 0)
      if (role === 'administrator') {
        await expect(rules).toContainText(words.locked)
        await rules.locator('summary').click()
        // four services to test, and two that find personal data to compare
        await expect(rules.getByRole('button')).toHaveCount(6)
        // there is nothing to choose but the language of the text that is compared
        await expect(rules.locator('select')).toHaveCount(2)
      }
      await fits(page)
      await expectAccessible(page)
      await picture(page, `read-${locale}-${width}`, rules)
      await context.close()
    }
  })
}

test('an administrator tries a service, switches it on, chooses what follows, and it holds at once', async ({ browser, bench }) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1100 }, reducedMotion: 'reduce' })
  const page = await asAdministrator(context, bench, 'levee')
  const rules = await open(page, bench, 'levee')
  await expect(one(rules, AZURE)).not.toBeChecked()
  await expect(one(rules, GOOGLE)).toBeDisabled()
  // it can be tried before anything relies on it
  await rules.getByText(MORE).click()
  await rules.getByRole('button', { name: 'Test “Azure AI Content Safety”' }).click()
  await expect(rules).toContainText(/It answered in \d+ ms\. In the harmless text: nothing\. In the harmful text: Violence \(medium\)\./)
  expect(await checksOf(page, bench, 'levee')).toEqual({})
  await one(rules, AZURE).check()
  await expect(rules.getByRole('group', { name: 'Where “Azure AI Content Safety” is asked' }).getByRole('checkbox', { checked: true })).toHaveCount(3)
  await expectAccessible(page)
  await picture(page, 'on', rules)
  // without a place nobody would ask it
  const places = rules.getByRole('group', { name: 'Where “Azure AI Content Safety” is asked' })
  for (const place of ['What comes in', 'Documents, systems', 'What goes out']) await places.getByRole('checkbox', { name: place }).uncheck()
  await rules.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(places).toContainText('Choose at least one place.')
  await expect(places.getByRole('checkbox').first()).toBeFocused()
  await places.getByRole('checkbox', { name: 'What comes in' }).check()
  await places.getByRole('checkbox', { name: 'What goes out' }).check()
  await azure(rules).getByRole('combobox', { name: 'What it finds from “medium” on' }).selectOption({ label: 'Stop' })
  await azure(rules).getByRole('combobox', { name: 'While it does not answer' }).selectOption({ label: 'Away: ask a person' })
  await rules.getByRole('button', { name: 'Save' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('listitem')).toHaveText(['“Azure AI Content Safety” is asked: what comes in and what people answer and what goes out. What it finds from “medium” on: Stop. Away: ask a person'])
  await expect(dialog).toContainText('It holds within five seconds, also for work that has begun.')
  await expectAccessible(page)
  await picture(page, 'save')
  await dialog.getByRole('textbox').fill('Ab heute 🧾 <b>x</b>')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(rules).toContainText('Saved. It holds within five seconds.')
  expect(await checksOf(page, bench, 'levee')).toEqual({ 'content-safety': { places: ['input', 'to_system'], away: 'ask', found: 'refuse' } })

  // work goes through it, and the page says how long it took
  await bench.tell('bookings', { area: 'levee', sponsor: 'Sina' })
  await bench.tell('clouds', { status: null, slowMs: 80 })
  await bench.tell('book', { area: 'levee' })
  await page.reload()
  await expect(one(rules, AZURE)).toBeChecked()
  await expect(rules).toContainText(/(8|9|1\d)\d ms/)
  await page.waitForTimeout(800)
  await picture(page, 'page')
  await context.close()
})

test('a service that finds personal data: which kinds, what it finds beside the Runtime, and no question about harm', async ({ browser, bench }) => {
  for (const [area, locale, colorScheme, width] of [['levee', 'en-GB', 'light', 1440], ['culvert', 'de-DE', 'dark', 390], ['culvert', 'en-GB', 'light', 320]] as const) {
    const isGerman = locale === 'de-DE'
    const context = await browser.newContext({ locale, colorScheme, viewport: { width, height: 1000 }, reducedMotion: 'reduce' })
    const page = await asAdministrator(context, bench, area)
    const rules = await open(page, bench, area)
    await one(rules, /^Azure AI Language$/).check()
    await rules.locator('summary').click()
    const language = rules.getByRole('group', { name: 'Azure AI Language', exact: true })
    await expect(language).toContainText(isGerman ? /finden kann: Namen von Personen.*Orte.*Organisationen/ : /can find: names of people.*towns.*organisations/)
    // what follows is the rule of each kind, and not a level of harm
    await expect(language.locator('select')).toHaveCount(2)
    await language.getByRole('button', { name: isGerman ? '„Azure AI Language“ testen' : 'Test “Azure AI Language”' }).click()
    await expect(language).toContainText(isGerman ? /Im Text ohne personenbezogene Daten: nichts\. Im Text mit personenbezogenen Daten: / : /In the text without personal data: nothing\. In the text with personal data: /)
    await language.getByRole('button', { name: isGerman ? '„Azure AI Language“ mit der Prüfung der Runtime vergleichen' : 'Compare “Azure AI Language” with the check of the Runtime' }).press('Enter')
    const table = language.getByRole('table')
    await expect(table.getByRole('row')).toHaveCount(12)
    const town = table.locator('[data-kind=town]')
    await expect(town).toContainText('Essen')
    await expect(town).toContainText(isGerman ? '0,52' : '0.52')
    await expect(town).toContainText(isGerman ? 'Geht durch' : 'Goes through')
    await expect(table.locator('[data-kind=iban]')).toContainText(isGerman ? 'Verborgen' : 'Hidden')
    await expect(table.locator('[data-kind=job]')).toContainText(isGerman ? 'nicht gefunden' : 'not found')
    // this machine has a key for it
    await expect(language.getByText('Region West Europe', { exact: true })).toBeVisible()
    await fits(page)
    await expectAccessible(page)
    await picture(page, `compared-${locale}-${width}`, language)
    // the other language of the text
    await language.locator('select').last().selectOption(isGerman ? 'en' : 'de')
    await language.getByRole('button', { name: /vergleichen$|^Compare/ }).click()
    await expect(language).toContainText(isGerman ? 'lives in Essen in Germany' : 'wohnt in Essen in Deutschland')
    await context.close()
  }
})

test('a comparison says why there is none', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada', { culvert: ['administrator'] })
  const rules = await open(page, bench, 'culvert')
  await rules.getByText(MORE).click()
  await bench.tell('clouds', { status: 403 })
  const press = () => rules.getByRole('button', { name: 'Compare “Azure AI Language” with the check of the Runtime' }).click()
  await press()
  await expect(rules.getByRole('alert')).toContainText('The two could not be compared')
  await expect(rules.getByRole('alert')).toContainText('It refused the request with 403')
  await expectAccessible(page)
  await page.route('**/checks/personal/compare', (route) => route.abort())
  await press()
  await expect(rules.getByRole('alert')).toContainText('No answer came back. Comparing changes nothing, so try it again.')
  await page.unroute('**/checks/personal/compare')
  await bench.tell('clouds', { status: null })
  await press()
  await expect(rules.getByRole('alert')).toHaveCount(0)
  await expect(rules.getByRole('table')).toBeVisible()
})

test('what somebody opens before the settings are there stays open when they come', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada', { levee: ['administrator'] })
  let goOn = (): void => {}
  const isTime = new Promise<void>((then) => (goOn = then))
  await page.route('**/areas/levee/settings', async (route) => {
    await isTime
    await route.fallback()
  })
  const rules = await open(page, bench, 'levee')
  await rules.getByText(MORE).click()
  const test = rules.getByRole('button', { name: 'Test “Azure AI Content Safety”' })
  await expect(test).toBeVisible()
  await expect(rules.getByRole('switch')).toHaveCount(0)
  goOn()
  await expect(one(rules, AZURE)).toBeVisible()
  await expect(test).toBeVisible()
  // and what somebody closes stays closed
  await rules.getByText(MORE).click()
  await expect(test).toBeHidden()
})

test('both cards change one setting: what is chosen in one stays while the other one is saved', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada', { weir: ['administrator'] })
  const rules = await open(page, bench, 'weir')
  const own = ownCard(page)
  await one(rules, AMAZON).check()
  await one(own, /^Export control HTTP$/).check()
  // what holds since then comes late, and whoever saves the other card before that is not told about somebody else
  let areLate = false
  await page.route('**/areas/weir/settings', async (route) => {
    if (areLate) await new Promise((then) => setTimeout(then, 2_000))
    await route.fallback()
  })
  await page.route('**/areas/weir/settings/checks', async (route) => {
    areLate = true
    await route.fallback()
  }, { times: 1 })
  await save(page, own)
  await expect(own).toContainText('Saved.')
  // the draft of the other card is still there, and nobody else was faster
  await expect(one(rules, AMAZON)).toBeChecked()
  await expect(rules.getByRole('alert')).toHaveCount(0)
  await save(page, rules)
  await expect(rules).toContainText('Saved.')
  areLate = false
  expect(await checksOf(page, bench, 'weir')).toEqual({ 'export-control': { places: ['to_system'], away: 'stop', found: null }, guardrail: { places: ['input', 'from_outside', 'to_system'], away: 'stop', found: 'ask' } })
  // somebody else changes this one meanwhile
  await one(rules, AZURE).check()
  await bench.tell('settings', { area: 'weir', by: 'person-1', changes: [{ name: 'checks', value: { 'export-control': { places: ['to_system'], away: 'stop' }, guardrail: { places: ['input', 'from_outside', 'to_system'], away: 'stop', found: 'refuse' } }, reason: 'For a test' }] })
  await expect(await save(page, rules)).toContainText('Somebody else has changed this since.')
  await page.getByRole('dialog').getByRole('button', { name: 'Go back' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  // an alert when it comes after the dialog has closed. What came behind the dialog is said by the voice of the page and stands here without a role (`ui/open-dialog.ts`)
  await expect(rules.getByText('Undo your changes to see what holds now.').filter({ visible: true })).toBeVisible()
  await expect(one(rules, AZURE)).toBeChecked()
  await rules.getByRole('button', { name: 'Undo my changes' }).click()
  await expect(one(rules, AZURE)).not.toBeChecked()
})

test('to look at less needs a second administrator, on a telephone and with the keyboard', async ({ browser, bench }) => {
  await bench.tell('settings', { area: 'sluice', by: 'person-1', changes: [{ name: 'checks', value: { 'content-safety': { places: ['input', 'to_system'], away: 'stop', found: 'refuse' } }, reason: 'For a test' }] })
  const [first, second] = [await browser.newContext({ reducedMotion: 'reduce' }), await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 390, height: 800 } })]
  const [page, theirs] = [await asAdministrator(first, bench, 'sluice'), await asAdministrator(second, bench, 'sluice', 'Max')]
  const rules = await open(page, bench, 'sluice')
  await rules.getByText(MORE).focus()
  await page.keyboard.press('Enter')
  await azure(rules).getByRole('combobox', { name: 'What it finds from “medium” on' }).selectOption({ label: 'Note' })
  await rules.getByRole('button', { name: 'Save' }).press('Enter')
  await expect(page.getByRole('dialog')).toContainText('More goes through than before. So another administrator has to agree first.')
  await page.getByRole('dialog').getByRole('textbox').fill('It stops too much')
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).press('Enter')
  await expect(rules).toContainText('A change waits for another administrator')
  await expect(rules.getByRole('switch')).toHaveCount(0)
  await expect(rules.getByRole('button', { name: 'Agree' })).toHaveCount(0)
  // the other card says only that something waits: nothing in it would change
  await expect(ownCard(page)).not.toContainText('It stops too much')
  expect((await checksOf(page, bench, 'sluice'))['content-safety'].found).toBe('refuse')

  const other = await open(theirs, bench, 'sluice')
  await expect(other).toContainText('It stops too much')
  await expect(other).toContainText('What it finds from “medium” on: Note.')
  await fits(theirs)
  await expectAccessible(theirs)
  await picture(theirs, 'agree-390', other)
  await other.getByRole('button', { name: 'Agree' }).click()
  await theirs.getByRole('dialog').getByRole('button', { name: 'Agree' }).click()
  await expect(one(other, AZURE)).toBeEnabled()
  expect((await checksOf(page, bench, 'sluice'))['content-safety'].found).toBe('note')
  await first.close()
  await second.close()
})

test('beside the settings file it can only be stricter', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada', { dyke: ['administrator'] })
  const rules = await open(page, bench, 'dyke')
  await expect(one(rules, AZURE)).toBeChecked()
  await expect(one(rules, AZURE)).toBeDisabled()
  await expect(rules).toContainText('What the settings file says stays the least that holds.')
  await rules.getByText(MORE).click()
  const chosen = (name: string) => azure(rules).getByRole('combobox', { name }).getByRole('option').evaluateAll((all) => all.filter((option) => !(option as HTMLOptionElement).disabled).map((option) => option.textContent))
  expect(await chosen('What it finds from “medium” on')).toEqual(['Stop', 'Ask a person', 'Note'])
  expect(await chosen('While it does not answer')).toEqual(['Away: stop', 'Away: ask a person'])
  await expect(rules.getByRole('checkbox', { name: 'What comes in' })).toBeDisabled()
  await rules.getByRole('checkbox', { name: 'What goes out' }).check()
  await save(page, rules)
  await expect(rules).toContainText('Saved.')
  expect(await checksOf(page, bench, 'dyke')).toEqual({ 'content-safety': { places: ['input', 'to_system'], away: 'ask', found: 'note' } })
})

test.afterEach(({ bench }) => bench.tell('clouds', { status: null }))

test('a test says why a service does not answer, and never what the service wrote', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada', { culvert: ['administrator'] })
  const rules = await open(page, bench, 'culvert')
  await rules.getByText(MORE).click()
  await bench.tell('clouds', { status: 401 })
  const press = () => rules.getByRole('button', { name: 'Test “Amazon Bedrock Guardrails”' }).click()
  await press()
  await expect(rules.getByRole('alert')).toContainText('The service cannot be asked')
  await expectAccessible(page)
  await picture(page, 'test-refused', rules)
  // the answer gets lost on its way to the page, and the page of a Runtime that has a problem itself
  await page.route('**/checks/guardrail/test', (route) => route.abort())
  await press()
  await expect(rules.getByRole('alert')).toContainText('No answer came back. A test changes nothing, so try it again.')
  await page.unroute('**/checks/guardrail/test')
  await page.route('**/checks/guardrail/test', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'x', requestId: 'r-9' } }) }))
  await press()
  await expect(rules.getByRole('alert')).toContainText('r-9')
  await page.unroute('**/checks/guardrail/test')
  await bench.tell('clouds', { status: null })
  await press()
  await expect(rules).toContainText(/In the harmful text: .+\./)
  await expect(rules.getByRole('alert')).toHaveCount(0)
})

test('a run in which a service finds something: a person decides first, and reads what it is', async ({ page, context, bench }) => {
  await bench.tell('bookings', { area: 'spillway', looks: true, sponsor: 'Sina' })
  await bench.tell('settings', { area: 'spillway', by: 'person-1', changes: [{ name: 'checks', value: { 'content-safety': { places: ['input'], away: 'stop', found: 'ask' } }, reason: 'For a test' }] })
  await bench.signInAs(context, 'Olga', { spillway: ['operator'] })
  const { runId } = await bench.tell('book', { area: 'spillway', invoiceId: 'INV-7 <threats medium>', waits: true })
  await expect(async () => {
    await page.goto(`${bench.address}/areas/spillway/inbox`)
    await expect(page.getByRole('main').getByRole('link').first()).toBeVisible({ timeout: 1000 })
  }).toPass({ timeout: 20_000 })
  await picture(page, 'inbox')
  await page.goto(`${bench.address}/areas/spillway/runs/${runId}`)
  await expect(page.getByRole('main')).toContainText('Violence (medium)')
  await expectAccessible(page)
  await picture(page, 'run')
})
