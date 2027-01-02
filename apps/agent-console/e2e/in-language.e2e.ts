/**
 * Whoever has to say yes, or to answer, reads the texts in their own language (END-5, #2215; docs/agents/approvals.md, "In another language"). The model is the scripted one of
 * `bun run agents:dev` (infra/dev/translated-texts.ts), which gets one amount wrong on purpose; what it is told and what the Runtime compares is tested in `apps/agent-runtime`.
 */
import { type BrowserContext, devices, type Locator, type Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { fits, THUMB } from './support/fits.ts'
import { settled } from './support/settled.ts'

const main = (page: Page): Locator => page.getByRole('main')
const PARAGRAPHS = [
  'Dzień dobry,', 'dziękujemy za wiadomość. Przyjęliśmy zwrot zamówienia 4711, a ekspres nie był uszkodzony.', 'Zwrócimy 1.500,00 EUR na Pani konto do 03/04/2027.',
  'Za brak pudełka potrącimy 45,00 EUR.', 'Z poważaniem,\nDział zwrotów',
]
const LETTER = { to: 'ola@example.test', subject: 'Zwrot zamówienia 4711', letter: PARAGRAPHS.join('\n\n') }
const MAIL = 'Pudełko wysłałam dopiero dzisiaj. Czy to w porządku?'

/** An answer in Polish waits for a yes: the agent has read an email, and wants to send this one. */
const waits = (bench: Bench, area: string, more: object = {}): Promise<{ id: string; run: string }> =>
  bench.tell('ask', {
    area, actionId: 'send-letter', title: 'Send the answer to the customer', input: LETTER, amount: null, limits: [], askedBy: 'action:send-letter', because: null,
    reads: [{ tool: 'read-mail', output: { text: MAIL } }], ...more,
  })
async function open(bench: Bench, context: BrowserContext, area: string, path: string, roles = ['approver', 'operator'], name = 'Mia'): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  await settled(page)
  return page
}
const translations = (page: Page): Locator => main(page).locator('[data-translated]')
const translate = async (page: Page, button = 'Translate'): Promise<void> => main(page).getByRole('button', { name: button, exact: true }).click()

test.describe('in German', () => {
  test.use({ locale: 'de-DE' })
  test('an answer in Polish stands in German beside each paragraph, a wrong amount is named, and the yes is about the Polish text', async ({ bench, context }) => {
    const { id, run } = await waits(bench, 'babel')
    const page = await open(bench, context, 'babel', `inbox/${id}`)
    await expect(main(page)).toContainText('potrącimy 45,00 EUR')
    await expect(translations(page)).toHaveCount(0)
    await expect(main(page).getByLabel('Lesen auf')).toHaveValue('de')
    await translate(page, 'Übersetzen')

    const letter = translations(page).filter({ hasText: 'Kaffeemaschine' })
    await expect(letter).toContainText('Wir überweisen 1.500,00 EUR bis 03/04/2027 auf Ihr Konto.')
    await expect(letter).toContainText('Ihre Abteilung für Rücksendungen')
    // what it says stands with the language that it is in, so that a screen reader reads it in that one
    await expect(letter.locator('p[lang="de"]')).toHaveCount(PARAGRAPHS.length)
    await expect(letter.locator('p[lang="pl"]').first()).toHaveText('Dzień dobry,')
    // the two digits that have changed places
    await expect(letter.getByRole('note')).toContainText(/Nur im Text: 45,00.*Nur in der Übersetzung: 54,00/s)
    await expect(main(page)).toContainText('1 Übersetzung sagt nicht dasselbe wie ihr Text')
    // the title, the subject, the letter and the email that the agent has read; nobody translates an address
    await expect(main(page)).toContainText('Die Antwort an die Kundin senden')
    await expect(translations(page).getByText('Die Rücksendung der Bestellung 4711', { exact: true })).toHaveCount(1)
    await expect(main(page)).toContainText('Die Schachtel habe ich erst heute abgeschickt. Ist das in Ordnung?')
    await expect(translations(page)).toHaveCount(4)
    await expectAccessible(page)
    await page.emulateMedia({ colorScheme: 'dark' })
    await expectAccessible(page)
    await page.emulateMedia({ colorScheme: 'light' })

    // one button takes them away and brings them back, and the keyboard stays on it
    await translate(page, 'Übersetzungen ausblenden')
    await expect(translations(page)).toHaveCount(0)
    await expect(main(page).getByRole('button', { name: 'Übersetzungen zeigen' })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(translations(page)).toHaveCount(4)
    // and whoever opens the page again needs no model for them
    await bench.tell('askedRuns', { area: 'babel', status: 500 })
    await page.reload()
    await expect(translations(page)).toHaveCount(0)
    await translate(page, 'Übersetzen')
    await expect(translations(page)).toHaveCount(4)
    await bench.tell('askedRuns', { area: 'babel' })

    await settled(page)
    await main(page).getByRole('button', { name: 'Send the answer to the customer', exact: true }).click()
    await expect(main(page)).toContainText('zugestimmt')
    const said = await (await page.request.get(`${bench.address}/api/v1/areas/babel/approvals/${id}`)).json()
    expect(said).toMatchObject({ state: 'given', input: LETTER })
    // the record says who has read it in which language, once
    const { events } = await (await page.request.get(`${bench.address}/api/v1/areas/babel/runs/${run}/events?limit=200`)).json()
    expect(events.filter(({ event }: { event: { type: string } }) => event.type === 'text.translated').map(({ event }: { event: object }) => event)).toMatchObject([{ language: 'de', approvalId: id, model: 'asked-runs/babel' }])
    await page.goto(`${bench.address}/areas/babel/runs/${run}`)
    await expect(main(page)).toContainText('las auf Deutsch, was auf ein Ja wartet')
  })
})

test('on a phone the translation stands below its paragraphs, and the page remembers the language', async ({ bench, browser }) => {
  const context = await browser.newContext({ ...devices['iPhone 13'], viewport: { width: 320, height: 700 }, defaultBrowserType: undefined } as object)
  const [one, two] = [await waits(bench, 'babel'), await waits(bench, 'babel')]
  const page = await open(bench, context, 'babel', `inbox/${one.id}`)
  const choice = main(page).getByLabel('Read it in')
  await expect(choice).toHaveValue('en')
  await translate(page)
  await expect(translations(page).filter({ hasText: 'coffee machine' })).toBeVisible()
  // the title is in English already
  await expect(translations(page)).toHaveCount(3)
  await expect(translations(page).filter({ hasText: 'coffee machine' }).locator('p[lang="pl"]').first()).toBeHidden()
  await fits(page)
  expect((await main(page).getByRole('button', { name: 'Hide the translations' }).boundingBox())!.height).toBeGreaterThanOrEqual(THUMB)
  await expectAccessible(page)

  await choice.selectOption('de')
  await translate(page)
  await expect(translations(page).filter({ hasText: 'Kaffeemaschine' })).toBeVisible()
  await page.goto(`${bench.address}/areas/babel/inbox/${two.id}`)
  await expect(choice).toHaveValue('de')
  await expect(translations(page)).toHaveCount(0)
  await context.close()
})

test('a question, with what its form asks for, in the language of whoever answers', async ({ bench, context }) => {
  const form = { type: 'object', properties: { back: { type: 'string', title: 'Has the box come back?' } }, required: ['back'] }
  const { id } = await bench.tell('question', { area: 'babel', title: 'Has the box come back?', text: 'The customer writes that the box was sent later. Please look in the warehouse.', form, reads: [{ tool: 'read-mail', output: { text: MAIL } }] })
  const page = await open(bench, context, 'babel', `inbox/${id}`)
  await main(page).getByLabel('Read it in').selectOption('de')
  await translate(page)
  await expect(translations(page).filter({ hasText: 'Bitte sehen Sie im Lager nach.' })).toBeVisible()
  const field = main(page).getByRole('textbox', { name: /Has the box come back\?.*Ist die Schachtel zurückgekommen\?/s })
  await field.fill('Yes, this morning.')
  await expectAccessible(page)
  await main(page).getByRole('button', { name: 'Send the answer' }).click()
  await expect(main(page)).toContainText(/Your answer to .* is in\./)
})

test('without a model, and when the answer gets lost, the page says so, and the text itself can be decided', async ({ bench, context }) => {
  const { id } = await waits(bench, 'mumble')
  const page = await open(bench, context, 'mumble', `inbox/${id}`)
  await bench.tell('askedRuns', { area: 'mumble', status: 500 })
  await translate(page)
  await expect(main(page).getByRole('alert')).toContainText('The model does not answer now. Try it again in some minutes.')
  await expectAccessible(page)
  await bench.tell('askedRuns', { area: 'mumble' })
  const path = '**/approvals/*/translate'
  await page.route(path, (route) => route.abort())
  await translate(page)
  await expect(main(page).getByRole('alert')).toContainText('No answer came. Press the button again: that does no harm.')
  await page.unroute(path)
  await translate(page)
  await expect(translations(page)).toHaveCount(3)
  await expect(main(page).getByRole('alert')).toHaveCount(0)
  await expect(main(page).getByRole('button', { name: 'Send the answer to the customer', exact: true })).toBeEnabled()
})

test('where the part is off nobody is offered a translation', async ({ bench, context }) => {
  await bench.asWritten('monoglot')
  const { id } = await waits(bench, 'monoglot')
  const page = await open(bench, context, 'monoglot', `inbox/${id}`, ['approver', 'administrator'])
  await expect(main(page)).toContainText('potrącimy 45,00 EUR')
  await expect(main(page).getByRole('button', { name: 'Translate', exact: true })).toHaveCount(0)
  await page.goto(`${bench.address}/areas/monoglot/models`)
  await expect(main(page).getByRole('heading', { name: 'quick' })).toBeVisible()
  await expect(main(page).getByRole('region', { name: 'Reading in your own language' })).toHaveCount(0)
})

test('an administrator chooses the model and the money for a day on the page "Models"', async ({ bench, context }) => {
  const page = await open(bench, context, 'rosetta', 'models', ['administrator', 'approver'], 'Ada')
  const card = (one: Page): Locator => main(one).getByRole('region', { name: 'Reading in your own language' })
  await expect(card(page)).toContainText(/quick · rosetta.*USD\s2\.00/s)
  await expectAccessible(page)
  const second = await context.newPage()
  await second.goto(page.url())
  const change = async (one: Page, role: string, money: string): Promise<Locator> => {
    await card(one).getByRole('button', { name: 'Model and money' }).click()
    const dialog = one.getByRole('dialog', { name: 'Reading in your own language: model and money' })
    await dialog.getByLabel('Model').selectOption(role)
    await dialog.getByLabel('US dollars for a day').fill(money)
    await dialog.getByLabel('Reason, for the record').fill(`From now on ${money}`)
    return dialog
  }
  const [first, other] = [await change(page, 'quick', '0.00001'), await change(second, 'main', '')]
  await other.getByRole('button', { name: 'Save' }).click()
  await expect(other.getByLabel('US dollars for a day')).toHaveAttribute('aria-invalid', 'true')
  await first.getByRole('button', { name: 'Save' }).click()
  await expect(card(page)).toContainText(/quick · rosetta.*USD\s0\.00001/s)
  // somebody else was faster, and the second one sees what holds now before their values take its place
  await other.getByLabel('US dollars for a day').fill('5')
  await other.getByRole('button', { name: 'Save' }).click()
  await expect(other).toContainText(/Now it is quick with USD\s0\.00001 for a day\./)

  const { id } = await waits(bench, 'rosetta')
  await page.goto(`${bench.address}/areas/rosetta/inbox/${id}`)
  await translate(page)
  await expect(main(page).getByRole('alert')).toContainText('The money for the translations of today is used up.')
})
