/**
 * Not at night (#2215, docs/agents/night-rest.md): an administrator says from when until when agents may make a telephone ring, and lets single actions out of it. What is ready
 * at another hour waits: whoever is asked reads when it goes out, the page of the run says it, and nothing is sent before.
 */
import type { Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { looksRight } from './support/looks-right.ts'
import { saidIn } from './support/said.ts'
import { settled } from './support/settled.ts'

const main = (page: Page) => page.getByRole('main')
const part = (page: Page, name = 'Not at night'): Locator => page.getByRole('region', { name, exact: true })
const language = (page: Page, now: string, to: string) => page.getByRole('combobox', { name: now }).selectOption(to)
async function save(page: Page, reason: string): Promise<Locator> {
  await part(page).getByRole('button', { name: 'Save', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox').fill(reason)
  return dialog
}
/** So often the service for text messages was told to send this. */
const sent = async (bench: Bench, area: string, text: string): Promise<number> => (await bench.tell('stock', { area })).asked.filter(({ body }: { body: string }) => body.includes(text)).length

test('an administrator says from when until when, on which days not, and what may go out at any hour', async ({ page, context, bench, browser }) => {
  test.setTimeout(90_000)
  const { id } = await bench.signInAs(context, 'Ada of the bells', { bellringer: ['administrator'] })
  await bench.tell('textsPeople', { area: 'bellringer', sponsor: id })
  await page.goto(`${bench.address}/areas/bellringer/access`)
  await expect(part(page)).toContainText('Everything goes out as soon as it is ready, also at three in the night.')
  await expect(part(page).getByLabel('From', { exact: true })).toHaveCount(0)
  await part(page).getByRole('switch', { name: 'Agents write to telephones and call only during the day' }).click()
  // the usual hours and days stand there, for whoever only says that it holds
  await expect(part(page).getByLabel('From', { exact: true })).toHaveValue('08:00')
  await expect(part(page).getByLabel('Until', { exact: true })).toHaveValue('20:00')
  for (const [day, isFree] of [['Saturday', false], ['Sunday', true], ['Public holidays', true]] as const) await expect(part(page).getByRole('checkbox', { name: day })).toBeChecked({ checked: isFree })
  await expect(part(page)).toContainText('by the clock of Tokyo')
  // nobody has to know how an action is called: what rings somewhere stands there, and what only keeps a number does not
  const always = part(page).getByRole('group', { name: 'Goes out at any hour' })
  await expect(always.getByRole('checkbox')).toHaveCount(2)
  await expect(always.getByRole('listitem').filter({ hasText: 'Send a text message about money' })).toContainText('telephone')
  await expect(always).not.toContainText('Save a customer')
  await looksRight(page)

  // what cannot be saved says why, and the first field of it has the focus
  await part(page).getByLabel('Until', { exact: true }).fill('07:00')
  for (const day of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']) await part(page).getByRole('checkbox', { name: day }).check()
  const numbers = part(page).getByLabel('Telephones that may ring at any hour')
  await numbers.fill('+49 170 1234567\n0170 7654321')
  await part(page).getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  for (const words of ['The end has to be later than the beginning, on the same day.', 'Leave at least one day on which something may go out.', '“0170 7654321” is no telephone number with its country.']) await expect(part(page)).toContainText(words)
  await expect(part(page).getByLabel('From', { exact: true })).toBeFocused()
  await expectAccessible(page)

  await part(page).getByLabel('Until', { exact: true }).fill('18:30')
  for (const day of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']) await part(page).getByRole('checkbox', { name: day }).uncheck()
  await numbers.fill('+49 170 1234567')
  await always.getByRole('checkbox', { name: 'Send a text message (' }).check()
  await part(page).getByLabel('Actions that reach a telephone without a number in them').selectOption({ index: 1 })
  await expect(always.getByRole('checkbox')).toHaveCount(3)
  const dialog = await save(page, 'Our customers sleep')
  for (const line of ['From when until when: 08:00 to 18:30, before at any hour', 'Nothing goes out on: Saturday, Sunday and public holidays.', 'Goes out at any hour: Send a text message (', 'Actions that reach a telephone without a number in them: Save a customer', 'Telephones that may ring at any hour: +49 170 1234567, before none'])
    await expect(dialog.getByRole('listitem').filter({ hasText: line })).toHaveCount(1)
  await expectAccessible(page)
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(part(page)).toContainText('Saved. It holds from now on.')
  await page.reload()
  await expect(part(page).getByLabel('Until', { exact: true })).toHaveValue('18:30')
  await expect(always.getByRole('checkbox', { name: 'Send a text message (' })).toBeChecked()
  await expect(part(page).getByRole('checkbox', { name: 'Saturday' })).toBeChecked()
  await language(page, 'Language', 'Deutsch')
  await expect(part(page, 'Nicht nachts')).toBeVisible()
  await looksRight(page)
  await language(page, 'Sprache', 'English')

  // whoever is no administrator reads it in sentences
  const others = await browser.newContext({ locale: 'en-GB' })
  const other = await others.newPage()
  await bench.signInAs(others, 'Victor of the bells', { bellringer: ['auditor'] })
  await other.goto(`${bench.address}/areas/bellringer/access`)
  for (const words of ['From 08:00 to 18:30, by the clock where the telephone is.', 'Nothing goes out on: Saturday, Sunday and public holidays.', 'Emails go out at any hour.', 'One telephone may ring at any hour.']) await expect(part(other)).toContainText(words)
  await expect(part(other).getByRole('switch')).toHaveCount(0)
  await expect(part(other)).not.toContainText('1234567')
  await looksRight(other)
  await others.close()
})

test('a message that is ready at night: whoever is asked reads when it goes out, the run waits for it, and somebody sends it at once', async ({ page, context, bench, browser }) => {
  test.setTimeout(120_000)
  const AREA = 'sandman'
  const text = 'Your invoice is open since Monday.'
  const admins = await browser.newContext({ locale: 'en-GB' })
  const admin = await admins.newPage()
  const { id: sponsor } = await bench.signInAs(admins, 'Ada of the sand', { [AREA]: ['administrator'] })
  const { hours } = await bench.tell('textsPeople', { area: AREA, sponsor })
  await admin.goto(`${bench.address}/areas/${AREA}/access`)
  const [from, until] = hours.split('-')
  await part(admin).getByRole('switch').first().click()
  await part(admin).getByLabel('From', { exact: true }).fill(from)
  await part(admin).getByLabel('Until', { exact: true }).fill(until)
  for (const day of ['Sunday', 'Public holidays']) await part(admin).getByRole('checkbox', { name: day }).uncheck()
  await (await save(admin, 'Nobody wants this at night')).getByRole('button', { name: 'Save', exact: true }).click()
  await expect(part(admin)).toContainText('Saved.')

  const { runId } = await bench.tell('speaks', { area: AREA, workflow: 'text-asked', input: { to: '+81 3 1234 5678', text } })
  await bench.signInAs(context, 'Olivia of the sand', { [AREA]: ['operator'] })
  let id = ''
  const find = async () => (await (await page.request.get(`${bench.address}/api/v1/areas/${AREA}/inbox?limit=100`)).json()).entries.find((one: { run: string }) => one.run === runId)?.id ?? ''
  await expect.poll(async () => (id = await find()), { timeout: 20_000 }).not.toBe('')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${id}`)
  await settled(page)
  const note = main(page).getByText(/^It goes out on .+/).first()
  await expect(note).toBeVisible()
  await expect(main(page)).toContainText(/(The day has not begun yet|It is too late for today) in Tokyo/)
  await expect(main(page)).toContainText('You can say yes now: it waits until then.')
  await looksRight(page)
  await main(page).getByRole('button', { name: 'Send a text message about money', exact: true }).click()
  await expect(saidIn(main(page)).filter({ hasText: 'You said yes to' })).toBeVisible()
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${id}`)
  await expect(main(page)).toContainText('It has its yes, and waits until then.')
  await looksRight(page)

  await page.goto(`${bench.address}/areas/${AREA}/runs/${runId}`)
  await expect(main(page)).toContainText(/Ready since .+\. It goes out on .+, so that it wakes nobody/)
  await expect(main(page)).toContainText(/in Tokyo/)
  await looksRight(page)
  await language(page, 'Language', 'Deutsch')
  await looksRight(page)
  await language(page, 'Sprache', 'English')
  expect(await sent(bench, AREA, text)).toBe(0)

  await admin.reload()
  await expect(part(admin)).toContainText('One message is ready and waits. It goes out on')

  // it cannot wait, and who says that says why
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${id}`)
  await main(page).getByRole('link', { name: 'It cannot wait? Send it from the page of the run' }).click()
  await main(page).getByRole('button', { name: 'Send it now', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('A telephone rings there in a moment. Only this one message goes out')
  await looksRight(page)
  await dialog.getByRole('button', { name: 'Send it at once' }).click()
  await expect(dialog).toBeVisible()
  expect(await sent(bench, AREA, text)).toBe(0)
  await dialog.getByRole('textbox').fill('The van stands at the door')
  await dialog.getByRole('button', { name: 'Send it at once' }).click()
  await expect(dialog).toHaveCount(0)
  await expect.poll(() => sent(bench, AREA, text), { timeout: 20_000 }).toBe(1)
  await expect(main(page)).toContainText('Olivia of the sand did not let “Send a text message about money” wait for the morning.')
  await expect(main(page)).toContainText('The van stands at the door')
  await expect(main(page)).not.toContainText('so that it wakes nobody')
  await expect(main(page).getByRole('button', { name: 'Send it now', exact: true })).toHaveCount(0)
  expect(await sent(bench, AREA, text)).toBe(1)

  // the next one goes out because an administrator lets this action out of the rule
  const second = 'Your second invoice is open too.'
  await bench.tell('speaks', { area: AREA, workflow: 'text-at-once', input: { to: '+81 3 1234 5678', text: second } })
  await expect.poll(async () => (await (await admin.request.get(`${bench.address}/api/v1/areas/${AREA}/night-rest`)).json()).waiting.count, { timeout: 20_000 }).toBe(1)
  await admin.reload()
  await part(admin).getByRole('group', { name: 'Goes out at any hour' }).getByRole('checkbox', { name: 'Send a text message (' }).check()
  await (await save(admin, 'This one cannot wait')).getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(() => sent(bench, AREA, second), { timeout: 20_000 }).toBe(1)
  await admins.close()
})
