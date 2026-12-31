/**
 * The web among the ready connections (CNX-10): its card leads to the form, says how the connection stands, and is found by what people look for. How it is
 * tested, gets another key and is removed stands in `all-connections.e2e.ts`, and what an agent may reach in packages/agent-runtime.
 */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const main = (page: Page) => page.getByRole('main')
const card = (page: Page, name = 'Web search') => main(page).getByRole('list', { name: /^(Ready connections|Fertige Verbindungen)$/ }).getByRole('link', { name: new RegExp(`${name} `) })
const field = (page: Page, label: string) => main(page).getByLabel(label, { exact: true })
async function looksRight(page: Page): Promise<void> {
  const before = page.viewportSize()!
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 700 })
    await fits(page)
  }
  await page.setViewportSize(before)
}
async function catalogue(bench: Bench, context: BrowserContext, area: string, role = 'administrator') {
  await bench.signInAs(context, role === 'administrator' ? 'Adam Admin' : 'Olga Operator', { [area]: [role] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/connections?list=ready`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  return page
}

test('from the card to the form and back: allowed sites, a key, a browser, and the card says that it is connected', async ({ context, bench }) => {
  const page = await catalogue(bench, context, 'lamplight')
  const { web } = (await bench.tell('systems')) as { web: { url: string; key: string } }
  await expect(card(page)).toContainText('Allowed sites only')
  await expect(card(page)).toContainText('Not connected')
  // it is found by what people call it, and by no other task
  const search = page.getByRole('searchbox', { name: 'Find a system or a task' })
  for (const [text, count] of [['internet', 1], ['brow', 1], ['launch a rocket', 0]] as const) {
    await search.fill(text)
    await expect(card(page)).toHaveCount(count)
  }
  await search.fill('')
  await page.getByRole('button', { name: 'Tickets', exact: true }).click()
  await expect(card(page)).toHaveCount(0)
  await page.getByRole('button', { name: 'All', exact: true }).click()
  await looksRight(page)

  await card(page).click()
  await expect(page.getByRole('heading', { name: 'New connection: The web, on allowed sites' })).toBeVisible()
  await settled(page)
  // nothing is chosen for the person, except what never goes out
  await expect(field(page, 'Allowed sites')).toHaveValue('')
  for (const kind of ['Card numbers', 'Account numbers (IBAN)']) await expect(main(page).getByRole('checkbox', { name: kind, exact: true })).toBeChecked()
  await expect(main(page)).toContainText('Tried with a made-up service')
  await field(page, 'Name of the connection').fill('the-web')
  await field(page, 'Who searches').selectOption('Brave Search')
  await field(page, 'Allowed sites').fill('https://customs.example.test/hours')
  await field(page, 'Key, never shown again').fill(web.key)
  await main(page).getByText('More, which few need').click()
  await field(page, 'Another address of the search').fill(web.url)
  await looksRight(page)
  await main(page).getByRole('button', { name: 'Connect it' }).click()
  await page.getByRole('dialog').getByLabel('Reason, for the record').fill('The team asks about opening hours')
  await page.getByRole('dialog').getByRole('button', { name: 'Save now' }).click()
  await expect(main(page)).toContainText('Write only the name of the site: "customs.example.test"')
  if (await page.getByRole('dialog').count()) await page.getByRole('dialog').getByRole('button', { name: 'Go back' }).click()
  await field(page, 'Allowed sites').fill('customs.example.test')
  await main(page).getByRole('button', { name: 'Connect it' }).click()
  await page.getByRole('dialog').getByLabel('Reason, for the record').fill('The team asks about opening hours')
  await page.getByRole('dialog').getByRole('button', { name: 'Save now' }).click()
  await expect(page.getByRole('heading', { name: 'the-web', exact: true })).toBeVisible()

  await page.goto(`${bench.address}/areas/lamplight/connections?list=ready`)
  await expect(card(page)).toContainText('Not tested yet')
  await card(page).click()
  await expect(page.getByRole('heading', { name: 'the-web', exact: true })).toBeVisible()
  await settled(page)
  await main(page).getByRole('button', { name: 'Test now' }).click()
  await expect(main(page)).toContainText('“the-web” works.')
  await page.goto(`${bench.address}/areas/lamplight/connections?list=ready`)
  await expect(card(page)).toContainText('Connected')
  // what the area uses stands first
  await expect(main(page).getByRole('list', { name: 'Ready connections' }).getByRole('listitem').first()).toContainText('Web search')
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(card(page, 'Websuche')).toContainText('Nur erlaubte Websites')
  await expect(card(page, 'Websuche')).toContainText('Verbunden')
  await looksRight(page)
  expect(await page.content()).not.toContain(web.key)
})

test('Perplexity is chosen without naming a model, says that it answers questions, and is found by what it does', async ({ context, bench }) => {
  const page = await catalogue(bench, context, 'glazery')
  const search = page.getByRole('searchbox', { name: 'Find a system or a task' })
  for (const words of ['perplexity', 'news', 'question']) {
    await search.fill(words)
    await expect(card(page)).toHaveCount(1)
  }
  await card(page).click()
  await expect(page.getByRole('heading', { name: 'New connection: The web, on allowed sites' })).toBeVisible()
  await settled(page)
  await field(page, 'Name of the connection').fill('answers')
  // a search of a provider of models asks at once which one
  await field(page, 'Who searches').selectOption('Anthropic, with one of its models')
  await expect(field(page, 'Model that searches')).toBeVisible()
  await field(page, 'Who searches').selectOption('Perplexity, which answers questions too')
  await expect(field(page, 'Model that searches')).toBeHidden()
  await main(page).getByText('More, which few need').click()
  await expect(field(page, 'Model that searches')).toBeVisible()
  await expect(main(page)).toContainText('Perplexity takes its own for questions when nothing stands here.')
  await field(page, 'Allowed sites').fill('customs.example.test')
  await field(page, 'Key, never shown again').fill('a-made-up-key')
  await looksRight(page)
  await main(page).getByRole('button', { name: 'Connect it' }).click()
  await page.getByRole('dialog').getByLabel('Reason, for the record').fill('The team asks about customs')
  await page.getByRole('dialog').getByRole('button', { name: 'Save now' }).click()
  await expect(page.getByRole('heading', { name: 'answers', exact: true })).toBeVisible()
  await expect(main(page)).toContainText('Perplexity, which answers questions too')
})

test('the sign-in ends while the form is filled in: what was typed is still there afterwards, and nothing was saved', async ({ context, bench }) => {
  const page = await catalogue(bench, context, 'glasshouse')
  await card(page).click()
  await expect(page.getByRole('heading', { name: 'New connection: The web, on allowed sites' })).toBeVisible()
  await settled(page)
  await field(page, 'Name of the connection').fill('the-web')
  await field(page, 'Who searches').selectOption('Brave Search')
  await field(page, 'Allowed sites').fill('customs.example.test')
  await field(page, 'Key, never shown again').fill('typed-before-the-end')
  await main(page).getByRole('checkbox', { name: 'Phone numbers', exact: true }).check()
  const cookies = await context.cookies()
  await main(page).getByRole('button', { name: 'Connect it' }).click()
  await page.getByRole('dialog').getByLabel('Reason, for the record').fill('The team asks about opening hours')
  const save = page.getByRole('dialog').getByRole('button', { name: 'Save now' })
  await expect(save).toBeEnabled()
  await context.clearCookies()
  // a question of the page itself can hear of it a moment before the press, and then its window lies over the button
  await save.dispatchEvent('click')
  await expect(page.getByRole('dialog', { name: 'You are signed out' })).toBeVisible()
  // the same person signs in again in another tab
  await context.addCookies(cookies)
  await expect(page.getByRole('dialog', { name: 'You are signed out' })).toBeHidden({ timeout: 20_000 })
  await expect(page.getByRole('dialog').getByLabel('Reason, for the record')).toHaveValue('The team asks about opening hours')
  await expect(field(page, 'Name of the connection')).toHaveValue('the-web')
  await expect(field(page, 'Allowed sites')).toHaveValue('customs.example.test')
  await expect(field(page, 'Key, never shown again')).toHaveValue('typed-before-the-end')
  await expect(main(page).getByRole('checkbox', { name: 'Phone numbers', exact: true })).toBeChecked()
  await page.getByRole('dialog').getByRole('button', { name: 'Save now' }).click()
  await expect(page.getByRole('heading', { name: 'the-web', exact: true })).toBeVisible()
})

test('who may not connect it reads why, and an area without the web has no card', async ({ context, bench, browser }) => {
  await bench.asWritten('brewery')
  const page = await catalogue(bench, context, 'candlery', 'operator')
  await expect(card(page)).toContainText('Not connected')
  await card(page).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Add a connection')
  await expect(main(page).getByRole('textbox')).toHaveCount(0)
  await expect(main(page)).toContainText('administrator')

  const other = await browser.newContext()
  try {
    const without = await catalogue(bench, other, 'brewery')
    await expect(main(without).getByRole('list', { name: 'Ready connections' })).toBeVisible()
    await expect(card(without)).toHaveCount(0)
  } finally {
    await other.close()
  }
})
