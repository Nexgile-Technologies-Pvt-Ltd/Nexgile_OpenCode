/**
 * What somebody pastes into the Console as it comes out of an email, a chat, a file of settings or a mail program (#2215): what belongs to it
 * is taken, what came along is left out, and the Runtime keeps what the person meant.
 */
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './support/bench.ts'
import { settled } from './support/settled.ts'

const main = (page: Page): Locator => page.getByRole('main')
const dialog = (page: Page): Locator => page.getByRole('dialog')
const unique = (words: string): string => `${words} ${crypto.randomUUID().slice(0, 6)}`
const REASON = 'Reason, for the record'

async function paste(field: Locator, text: string): Promise<void> {
  await field.focus()
  await field.evaluate((element, text) => {
    const data = new DataTransfer()
    data.setData('text/plain', text)
    // Firefox's event drops what it is given, so it is put there afterwards
    const event = Object.defineProperty(new ClipboardEvent('paste', { bubbles: true, cancelable: true }), 'clipboardData', { value: data })
    if (element.dispatchEvent(event)) document.execCommand('insertText', false, text)
  }, text)
}

test('a name with signs that nobody sees, and a key out of a file of settings', async ({ bench, context }) => {
  await bench.signInAs(context, 'Adam Admin', { locksmith: ['administrator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/locksmith/secrets`)
  await main(page).getByRole('button', { name: '+ New secret' }).click()
  const box = dialog(page)
  const title = unique('Key of the supplier')
  const name = box.getByLabel('Name', { exact: true })
  await paste(name, `\u{FEFF}${title.replace('supplier', 'sup\u{AD}pli\u{200B}er')}\u{200E}\r\n`)
  await expect(name).toHaveValue(title)
  await box.getByLabel('Looked after by').selectOption('Administrator')
  await box.getByLabel(REASON).fill('The supplier has given it')
  const value = box.getByLabel('The value')
  await paste(value, 'SUPPLIER_KEY="made-up-key-0042"\n')
  await expect(value).toHaveValue('made-up-key-0042')
  const left = page.getByText('Left out of what you pasted:')
  await expect(left).toContainText('SUPPLIER_KEY=')
  await expect(left).not.toContainText('0042')
  // a blank in the middle stays: the page cannot know which half is the key
  await value.fill('')
  await expect(left).toHaveCount(0)
  await paste(value, ' made-up-key-0042')
  await expect(value).toHaveValue('made-up-key-0042')
  await expect(left).toContainText('a space before or after it')
  await box.getByRole('button', { name: 'Make the secret' }).click()
  await expect(box).toHaveCount(0)
  await expect(page.getByRole('heading', { name: new RegExp(title) }).first()).toBeVisible()
  const kept = (await (await page.request.get(`${bench.address}/api/v1/areas/locksmith/secrets`)).json()).secrets as Array<{ title: string }>
  expect(kept.map((one) => one.title)).toContain(title)
})

test('the address of a server out of a sentence', async ({ bench, context }) => {
  await bench.signInAs(context, 'Adam Admin', { ropery: ['administrator'] })
  const urls = (await bench.tell('mcpServers')) as Record<string, string>
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/ropery/connections/new-mcp`)
  const address = main(page).getByLabel(/^(Or an address|The address of the server)$/)
  await paste(address, `(${urls.handbook}).`)
  await expect(address).toHaveValue(urls.handbook!)
  await main(page).getByRole('button', { name: 'Look at it', exact: true }).click()
  await expect(main(page).getByRole('region', { name: /^Tools/ })).toBeVisible()
})

test('colleagues as a mail program copies them, for an alert', async ({ bench, context }) => {
  await bench.signInAs(context, 'Adam Admin', { tuppence: ['administrator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/tuppence/alerts?new=yes`)
  const form = main(page).getByRole('region', { name: 'New alert', exact: true })
  await form.getByLabel('When', { exact: true }).selectOption({ label: 'Many runs wait for their turn' })
  await form.getByLabel('More runs than').fill('7')
  const people = form.getByLabel('And these people')
  if (!(await people.isVisible())) await form.getByRole('switch', { name: 'Email' }).click()
  await paste(people, 'Fischer, Lena <lena@acme.test>; "Adler, Mara" <mara@acme.test>; mailto:mia@acme.test')
  await settled(page)
  await form.getByRole('button', { name: 'Keep', exact: true }).click()
  await dialog(page).getByLabel(REASON).fill('We want to know')
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Keep it now' }).click()
  await expect(dialog(page)).toHaveCount(0)
  const { alerts } = await (await page.request.get(`${bench.address}/api/v1/areas/tuppence/alerts`)).json()
  expect(JSON.stringify(alerts)).toContain(JSON.stringify(['lena@acme.test', 'mara@acme.test', 'mia@acme.test']))
})
