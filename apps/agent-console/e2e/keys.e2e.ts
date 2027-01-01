/** The keys with which steps encrypt and sign (STP-1, #2169), on the page "Secrets": made in the Runtime or given, renewed, and what still opens after that. */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { allowClipboard, pasted } from './support/clipboard.ts'
import { fits } from './support/fits.ts'
import { flow } from './support/flows.ts'
import { looksRight } from './support/looks-right.ts'
import { settled } from './support/settled.ts'

const AREA = 'locksmith'
const REASON = 'Reason, for the record'
const main = (page: Page) => page.getByRole('main')
const dialog = (page: Page) => page.getByRole('dialog')
const region = (page: Page, name: string) => main(page).getByRole('region', { name, exact: true })
const keyCard = (page: Page, title: string) => region(page, `The key “${title}”`)
const unique = (start: string): string => `${start} ${crypto.randomUUID().slice(0, 8)}`
const nameOf = (title: string): string => title.toLowerCase().replaceAll(' ', '-')

async function open(bench: Bench, context: BrowserContext, { name = 'Adam Admin', roles = ['administrator'], path = 'secrets' }: { name?: string; roles?: string[]; path?: string } = {}) {
  await bench.signInAs(context, name, { [AREA]: roles })
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  await page.goto(`${bench.address}/areas/${AREA}/${path}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  /** Without the page, as another window would. */
  const must = async (method: string, of: string, data?: object): Promise<any> => {
    const answer = await context.request.fetch(`${bench.address}/api/v1/areas/${AREA}/${of}`, { method, headers: { origin: new URL(bench.address).origin }, ...(data && { data }) })
    const body = await answer.json().catch(() => null)
    expect(answer.status(), `${of}: ${JSON.stringify(body)}`).toBeLessThan(300)
    return body
  }
  return { page, must, make: (title: string, purposes: string[], newKey: object = { kind: 'secret' }) => must('POST', 'secrets', { title, purposes, place: 'stored', newKey, reason: 'For the test' }) }
}
/** Presses a button that opens a window, does what it asks for there, and presses the one that ends it. */
async function through(page: Page, press: Locator, now: string, more?: (box: Locator) => Promise<unknown>): Promise<void> {
  await settled(page)
  await press.click()
  await expect(dialog(page)).toBeVisible()
  await more?.(dialog(page))
  await settled(page)
  await dialog(page).getByRole('button', { name: now, exact: true }).click()
  await expect(dialog(page)).toHaveCount(0, { timeout: 30_000 })
}
/** Two steps that need a key: the page of the key names them. */
const wages = (key: string) => ({
  test: `input: { pay: "10.00" }\nexpect: { result: sent }\n`,
  rest: `input: { type: object, properties: { pay: { type: string, maxLength: 60 } }, required: [pay] }
steps:
  - { id: lock, title: Encrypt the wage, kind: protect, do: encrypt, way: aes-256-gcm, key: ${key}, value: "\${input.pay}" }
  - { id: over, title: Over, kind: end, result: sent }
`,
})

test('an administrator makes a key with the keyboard alone, renews it, and the old one still opens until somebody deletes it', async ({ context, bench }) => {
  const { page, must } = await open(bench, context)
  const title = unique('Office key')
  await settled(page)
  await main(page).getByRole('button', { name: '+ New secret' }).press('Enter')
  const box = dialog(page)
  await box.getByLabel('Name', { exact: true }).fill(title)
  // a place signs in with it, unless somebody says that it is a key
  await expect(box.getByRole('radio', { name: 'Make a new one here' })).toHaveCount(0)
  await box.getByLabel('What it is for').first().fill('Letters to the office')
  const use = box.getByRole('combobox').filter({ has: page.locator('option', { hasText: 'Key: steps encrypt and open with it' }) })
  await use.selectOption({ label: 'Key: steps encrypt and open with it' })
  await expect(box.getByLabel('The value')).toHaveCount(0)
  await expect(box).toContainText('A key never leaves the Runtime. No connection can use it, and it stays a key.')
  await expectAccessible(page)
  await box.getByLabel(REASON).fill('We begin with it')
  await box.getByRole('button', { name: 'Make the secret' }).press('Enter')
  await expect(box).toHaveCount(0)
  await expect(page).toHaveURL(new RegExp(`/secrets/${nameOf(title)}$`))

  const card = keyCard(page, title)
  await expect(card).toContainText('Random bytes (AES-256, HMAC)')
  await expect(card).toContainText('No step of an active release uses it.')
  await expect(card).toContainText('There is none. When you take a new key, the old one stands here')
  // a key of bytes has no half that anybody may see
  await expect(card.getByText('The public half, for partners')).toHaveCount(0)
  const first = (await must('GET', `secrets/${nameOf(title)}/key`)).key.id as string
  await expect(card).toContainText(`${nameOf(title)}.${first}`)
  await looksRight(page)

  // a new one beside it, and nothing has changed yet
  await through(page, card.getByRole('button', { name: 'New key', exact: true }), 'Make the key', async (one) => {
    await expect(one).toContainText('It waits beside the one that holds, until you take it.')
    // what it encrypts opens for good, so nobody is asked for how long
    await expect(one.getByLabel('Signatures of the old one count for another')).toHaveCount(0)
    await expectAccessible(page)
  })
  await expect(card).toContainText('The new key is there and waits.')
  await expect(card.getByRole('heading', { name: 'A new key waits' })).toBeVisible()
  expect((await must('GET', `secrets/${nameOf(title)}/key`)).key.id).toBe(first)

  await through(page, card.getByRole('button', { name: 'Take the new one' }), 'Take the new one', async (one) => {
    await expect(one).toContainText('What was encrypted with the old one still opens.')
    await expectAccessible(page)
  })
  await expect(card).toContainText('The new key holds now.')
  const old = card.getByRole('table', { name: 'Keys of before' })
  await expect(old.getByRole('row').filter({ hasText: first })).toContainText('Adam Admin')
  expect((await must('GET', `secrets/${nameOf(title)}/key`)).key.id).not.toBe(first)

  // one that another program had, and what is no key is refused where it stands
  const theirs = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64')
  const add = card.getByRole('button', { name: 'Add a key of before' })
  await settled(page)
  await add.click()
  await dialog(page).getByRole('button', { name: 'Keep the key' }).click()
  await expect(dialog(page)).toContainText('Give the key.')
  await dialog(page).getByLabel('The key').fill('summer')
  await dialog(page).getByRole('button', { name: 'Keep the key' }).click()
  await expect(dialog(page).getByRole('alert').first()).not.toBeEmpty()
  await dialog(page).getByLabel('The key').fill(theirs)
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Keep the key' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(card).toContainText('Steps open with this key too now.')
  await expect(old.getByRole('row')).toHaveCount(3)
  await looksRight(page)

  await through(page, old.getByRole('button', { name: `Delete: ${first}` }), 'Delete', async (one) => {
    await expect(one).toContainText('What was encrypted with it can never be opened again, by nobody.')
    await expectAccessible(page)
  })
  await expect(page.getByRole('status').first()).toContainText('The key is deleted.')
  await expect(old.getByRole('row').filter({ hasText: first })).toHaveCount(0)
  // no page and no answer has a key
  for (const text of [await page.content(), JSON.stringify(await must('GET', `secrets/${nameOf(title)}`)), JSON.stringify(await must('GET', `secrets/${nameOf(title)}/key`)), JSON.stringify(await must('GET', `secrets/${nameOf(title)}/history`))]) expect(text).not.toContain(theirs)
})

test('the half for a partner is copied and saved, the steps that use the key stand there, and a signature goes on for the time that somebody chooses', async ({ context, bench }) => {
  await allowClipboard(context)
  const { page, must, make } = await open(bench, context)
  const [pgp, sign, lock] = [unique('Payroll'), unique('Signature'), unique('Wages')]
  await make(lock, ['lock'])
  await bench.tell('flows', { area: AREA, name: 'wages', files: flow('pay', 'Pay the wages', wages(nameOf(lock))) })
  await page.goto(`${bench.address}/areas/${AREA}/secrets/${nameOf(lock)}`)
  const steps = keyCard(page, lock).getByRole('table', { name: 'Steps that use it' })
  await expect(steps.getByRole('row').filter({ hasText: 'Encrypt the wage' })).toContainText('Pay the wages')
  await expect(steps.getByRole('row').filter({ hasText: 'Encrypt the wage' })).toContainText('encrypt or open')
  await looksRight(page)

  // OpenPGP: whose key it is, and until when others encrypt for it
  await must('POST', 'secrets', { title: pgp, purposes: ['lock', 'sign'], place: 'stored', reason: 'For the test' })
  await page.goto(`${bench.address}/areas/${AREA}/secrets/${nameOf(pgp)}`)
  const card = keyCard(page, pgp)
  await expect(card).toContainText('There is no key yet, so steps that need it fail.')
  await through(page, card.getByRole('button', { name: 'Make or give the key' }), 'Make the key', async (box) => {
    await box.getByLabel('Kind').selectOption({ label: 'OpenPGP' })
    await box.getByRole('button', { name: 'Make the key' }).click()
    await expect(box).toContainText('Write whose key it is.')
    await expect(box.getByLabel('Whose key it is')).toBeFocused()
    await box.getByLabel('Whose key it is').fill('Payroll <payroll@acme.test>')
    await box.getByLabel('Encrypts until').fill('2020-01-01')
    await box.getByRole('button', { name: 'Make the key' }).click()
    await expect(box).toContainText('This day is over. Take a later one.')
    await box.getByLabel('Encrypts until').fill('2099-12-31')
    await expectAccessible(page)
  })
  await expect(card).toContainText('The key is there. Steps use it from now on.')
  await expect(card).toContainText('Payroll <payroll@acme.test>')
  const { key } = await must('GET', `secrets/${nameOf(pgp)}/key`)
  await expect(card).toContainText(key.fingerprint.toUpperCase().match(/.{4}/g).join(' '))
  await card.getByText('The public half, for partners').click()
  await fits(page)
  await expectAccessible(page)
  await settled(page)
  await card.getByRole('button', { name: 'Copy' }).click()
  await expect(card).toContainText('It is copied.')
  const copied = await pasted(page)
  expect([copied.startsWith('-----BEGIN PGP PUBLIC KEY BLOCK-----'), copied.includes('PRIVATE')]).toEqual([true, false])
  const [file] = await Promise.all([page.waitForEvent('download'), card.getByRole('button', { name: 'Save as a file' }).click()])
  expect(file.suggestedFilename()).toBe(`${nameOf(pgp)}.asc`)
  // on a phone too, where the page stands in another order
  const wide = page.viewportSize()!
  await page.setViewportSize({ width: 320, height: 700 })
  // the other order comes a moment after the width, and the half is closed then
  const copy = card.getByRole('button', { name: 'Copy' })
  await expect(async () => {
    if (!(await copy.isVisible())) await card.getByText('The public half, for partners').click()
    await page.waitForTimeout(200)
    await expect(copy).toBeVisible({ timeout: 500 })
  }).toPass({ timeout: 10_000 })
  await fits(page)
  await expectAccessible(page)
  await page.setViewportSize(wide)

  // a key that signs: the old one counts for a while, or not at all
  await make(sign, ['sign'], { kind: 'ed25519' })
  await page.goto(`${bench.address}/areas/${AREA}/secrets/${nameOf(sign)}`)
  const signs = keyCard(page, sign)
  await expect(signs).toContainText('Ed25519')
  // nothing was encrypted with it, so there are no keys of before
  await expect(signs.getByRole('heading', { name: 'Keys of before' })).toHaveCount(0)
  await through(page, signs.getByRole('button', { name: 'New key', exact: true }), 'Make the key', async (box) => {
    await box.getByLabel('Kind').selectOption({ label: 'Ed25519' })
    await box.getByLabel('Signatures of the old one count for another').selectOption({ index: 0 })
  })
  await expect(signs).toContainText('Give your partners its public half first, and take the key when they have it.')
  // and somebody thinks better of it
  await settled(page)
  await signs.getByRole('button', { name: 'Forget the new one' }).click()
  await expect(signs).toContainText('The new key is gone. The old one goes on.')
})

test('a key is offered to no place that signs in, who may not change it sees no button, and the page fits in German', async ({ context, browser, bench }) => {
  const { page, make } = await open(bench, context)
  const title = unique('Only for steps')
  await make(title, ['lock', 'sign'])
  await page.goto(`${bench.address}/areas/${AREA}/secrets/${nameOf(title)}`)
  // it is a key, so nothing renews it as a password, and nothing signs in with it
  await expect(region(page, `Renew “${title}”`)).toHaveCount(0)
  await expect(keyCard(page, title)).toBeVisible()

  for (const [name, role] of [['Ben Builder', 'builder'], ['Rita Auditor', 'auditor']] as const) {
    const other = await browser.newContext()
    const { page: theirs } = await open(bench, other, { name, roles: [role], path: `secrets/${nameOf(title)}` })
    const card = keyCard(theirs, title)
    await expect(card).toContainText('Random bytes (AES-256, HMAC)')
    await expect(card.getByRole('button')).toHaveCount(0)
    await expectAccessible(theirs)
    await other.close()
  }

  const german = await browser.newContext({ locale: 'de-DE' })
  const { page: deutsch } = await open(bench, german, { path: `secrets/${nameOf(title)}` })
  await expect(deutsch.locator('html')).toHaveAttribute('lang', 'de')
  await expect(main(deutsch).getByRole('region', { name: title }).filter({ hasText: 'AES-256' })).toBeVisible()
  await looksRight(deutsch)
  await german.close()
})
