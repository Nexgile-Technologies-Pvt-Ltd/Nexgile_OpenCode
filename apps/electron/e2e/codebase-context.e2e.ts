/**
 * `#codebase` context provider backed by the local codebase index (KR-51, issue #55).
 *
 * The user picks a project folder, types `#` in the composer and picks `codebase` from the same
 * Context section as `#code` (the row shows how many files the local index holds), sends a
 * question, and the model request carries a `<context provider="codebase">` block with the
 * relevant code from that folder. Then a file changes on disk: the index picks it up (file
 * watcher) and typing `#codebase computeShip` suggests the new symbol and adds its code.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'

const API_KEY = 'sk-e2e-test-key'
const MODEL = 'fake-model'
const REPLY = 'Here is what the code does.'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: REPLY, model: MODEL })
})

test.afterEach(async () => {
  await llm.close()
})

function writeProject(root: string) {
  const write = (rel: string, content: string) => {
    mkdirSync(join(root, rel, '..'), { recursive: true })
    writeFileSync(join(root, rel), content)
  }
  write('src/cart/discount.ts', [
    'export interface Cart { total: number; items: string[] }',
    '',
    '/** Applies a discount code to the cart total. */',
    'export function applyDiscountCode(cart: Cart, code: string): number {',
    "  const rate = code === 'WELCOME10' ? 0.1 : 0",
    '  return cart.total * (1 - rate)',
    '}',
    '',
  ].join('\n'))
  write('src/users/profile.ts', 'export function formatUserName(first: string, last: string) {\n  return `${first} ${last}`\n}\n')
  write('README.md', '# Shop\n\nA small shop.\n')
  // Ignored by .gitignore: must never reach the model
  write('.gitignore', 'build/\n')
  write('build/discount.js', 'function applyDiscountCode() { /* IGNORED_BUILD_OUTPUT */ }\n')
}

test('#codebase adds relevant code from the local index of the session folder, and stays current', async ({ launch, profile }) => {
  const projectDir = join(profile.home, 'shop')
  writeProject(projectDir)

  const running = await launch()
  const { app, window } = running

  // Onboarding against the fake OpenAI-compatible endpoint.
  await window.getByTestId('api-provider').click()
  await window.getByRole('menuitem', { name: 'Custom', exact: true }).click()
  await window.locator('#api-key').fill(API_KEY)
  await window.locator('#base-url').fill(llm.baseUrl)
  await window.getByRole('button', { name: 'OpenAI Compatible' }).click()
  await window.locator('#connection-default-model').fill(MODEL)
  await window.getByTestId('provider-finish').click()
  await expect(window.getByText("You're all set!")).toBeVisible()
  await window.getByRole('button', { name: 'Get Started' }).click()

  // The app opens on the new-session view; work in the project folder (the native folder
  // dialog answers with it).
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as typeof dialog.showOpenDialog
  }, projectDir)
  await window.getByRole('button', { name: 'Work in Folder' }).click()
  await window.getByRole('button', { name: 'Choose Folder...' }).click()
  await expect(window.getByRole('button', { name: 'shop' })).toBeVisible()

  // `#` lists the codebase provider in the same Context section as `#code` (editor selection);
  // opening the menu builds the index of the folder.
  const composer = window.locator('[contenteditable="true"]').first()
  await composer.click()
  await window.keyboard.type('#cod')
  const codebaseOption = window.getByRole('option', { name: /^#\s*codebase\b/ })
  await expect(codebaseOption).toBeVisible()
  await expect(window.getByRole('option', { name: /^#\s*code\b/ })).toBeVisible()
  await expect(codebaseOption).toContainText('3 files indexed')
  await window.keyboard.type('eb')
  await expect(window.getByRole('option', { name: /^#\s*code\b/ })).toHaveCount(0)
  await window.keyboard.press('Enter')

  // The token is in the composer; the question follows it and is what #codebase searches with.
  await expect(composer).toHaveText(/#codebase\s*$/)
  await window.keyboard.type('how is a discount code applied to the cart?')
  await window.getByRole('button', { name: 'Send message' }).click()

  // The model got the relevant code from the index, and nothing from ignored files.
  // (The chat's own request: the reaction prompt, sent beside it, quotes the message cut short, and on Windows it
  // can come first.)
  const streamed = (marker: string) => llm.requests.find(r => r.body?.stream === true && lastUserText(r.body).includes(marker) && !lastUserText(r.body).includes('Your reaction:'))
  await expect.poll(() => !!streamed('applyDiscountCode'), { timeout: 90_000 }).toBe(true)
  const firstText = lastUserText(streamed('applyDiscountCode')!.body)
  expect(firstText).toContain('#codebase how is a discount code applied to the cart?')
  expect(firstText).toMatch(/<context provider="codebase" path="[^"]*shop" language="markdown">/)
  expect(firstText).toContain('### src/cart/discount.ts:1-7 (line 1: Cart, line 4: applyDiscountCode)')
  expect(firstText).toContain("const rate = code === 'WELCOME10' ? 0.1 : 0")
  expect(firstText).not.toContain('IGNORED_BUILD_OUTPUT')
  expect(firstText).not.toContain('formatUserName')

  // The transcript shows a short chip instead of the raw block.
  await expect(window.getByText(REPLY).first()).toBeVisible({ timeout: 90_000 })
  await expect(window.getByText(/^codebase \(\d+ snippets?, 1 file\)$/).first()).toBeVisible()

  // A new file appears on disk: the watcher re-indexes it, and typing after `#codebase` suggests its symbol.
  writeFileSync(join(projectDir, 'src', 'cart', 'shipping.ts'), [
    'export function computeShippingRate(weightKg: number): number {',
    '  return 4.99 + weightKg * 1.25 // SHIPPING_FORMULA',
    '}',
    '',
  ].join('\n'))
  await composer.click()
  await window.keyboard.type('#codebase computeShip')
  const symbolOption = window.getByRole('option', { name: /computeShippingRate/ })
  await expect(symbolOption).toBeVisible({ timeout: 30_000 })
  await expect(symbolOption).toContainText('src/cart/shipping.ts:1')
  await symbolOption.click()
  await expect(composer).toHaveText(/#codebase computeShippingRate\s*$/)
  await window.keyboard.type('what does this cost?')
  await window.getByRole('button', { name: 'Send message' }).click()

  await expect.poll(() => !!streamed('SHIPPING_FORMULA'), { timeout: 90_000 }).toBe(true)
  expect(lastUserText(streamed('SHIPPING_FORMULA')!.body)).toMatch(/<context provider="codebase" path="[^"]*shop" query="computeShippingRate" language="markdown">/)
  await expect(window.getByText(/^codebase: computeShippingRate \(\d+ snippets?, \d+ files?\)$/).first()).toBeVisible({ timeout: 90_000 })

  expect(running.pageErrors).toEqual([])
})
