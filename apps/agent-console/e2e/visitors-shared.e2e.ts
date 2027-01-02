/** The talk with a visitor at a computer that several people use, one after the other: one in a shop, a library or the hall of an office (docs/agents/public-agents.md). */
import type { Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { answer, expect, inWindow, opener, test, write } from './support/visitors.ts'

const kept = (page: Page) => page.evaluate(() => [Object.keys(localStorage), Object.keys(sessionStorage)])
const MINUTE = 60_000

test('the website says that its computer is shared: the talk goes on over its pages, and after five quiet minutes the next person sees nothing of it', async ({ page, context, bench }) => {
  await context.clock.install()
  await page.goto(`${bench.shop}/lamps?attributes=shared`)
  await opener(page).click()
  const talk = inWindow(page)
  await write(talk, 'I am Nora, and my lamp is broken')
  await expect(answer(talk)).toHaveText('You said: I am Nora, and my lamp is broken')
  // another page of the shop, in the same tab
  await page.goto(`${bench.shop}/lamps?attributes=shared&names=help`)
  await opener(page).click()
  await expect(answer(talk)).toHaveText('You said: I am Nora, and my lamp is broken')

  const asks = talk.getByText('Are you still there? Other people use this computer too. In a minute this talk goes from the screen.')
  await expect(asks).toHaveCount(0)
  await context.clock.runFor(4 * MINUTE + 10_000)
  await expect(asks).toBeVisible()
  await expectAccessible(page)
  await talk.getByRole('button', { name: 'I am still here' }).press('Enter')
  await expect(asks).toHaveCount(0)
  await expect(talk.getByLabel('Your message')).toBeFocused()
  await context.clock.runFor(4 * MINUTE)
  await expect(answer(talk)).toHaveText('You said: I am Nora, and my lamp is broken')

  await talk.getByLabel('Your message').fill('something that was not sent')
  await context.clock.runFor(6 * MINUTE)
  await expect(asks).toHaveCount(0)
  await expect(talk.locator('.turns > li')).toHaveCount(0)
  await expect(talk.getByLabel('Your message')).toHaveValue('')
  await expect(talk.getByText('Hello', { exact: false }).first()).toBeVisible()
  await page.reload()
  await opener(page).click()
  await expect(talk.getByLabel('Your message')).toBeVisible()
  await expect(talk.locator('.turns > li')).toHaveCount(0)
})

test('the page with a link, said to be for a shared computer: another tab and the next visit know nothing, and a new talk is the one of somebody else', async ({ page, context, bench }) => {
  const link = `${bench.address}/talk/finance/help?shared`
  await page.goto(link)
  await write(page, 'Where is my order L-1001?')
  await expect(answer(page)).toHaveText('I can look it up when I know that it is yours.')
  // the page forgets by itself what the sentence for other computers asks the visitor to delete
  await expect(page.getByLabel('Code from the email')).toBeVisible()
  await expect(page.getByText('Do other people use this computer?')).toHaveCount(0)
  expect((await kept(page))[0]).toEqual([])
  const other = await context.newPage()
  await other.goto(link)
  await expect(other.getByLabel('Your message')).toBeVisible()
  await expect(other.locator('.turns > li')).toHaveCount(0)

  await page.getByRole('button', { name: 'More' }).click()
  await page.getByRole('button', { name: 'Begin a new talk' }).click()
  await expect(page.locator('.turns > li')).toHaveCount(0)
  expect(await kept(page)).toEqual([[], []])
  await page.reload()
  await expect(page.locator('.turns > li')).toHaveCount(0)
})

test('on any other computer the visitor reads, before something about them comes, that they can delete the talk', async ({ page, bench }) => {
  await page.goto(`${bench.address}/talk/finance/help`)
  await write(page, 'Where is my order L-1001?')
  await expect(page.getByText('Do other people use this computer? Then delete this talk before you go. You find that under “More”.')).toBeVisible()
  await expectAccessible(page)
  await page.goto(`${bench.address}/talk/finance/help?language=de`)
  await expect(page.getByText('Benutzen auch andere diesen Computer?')).toBeVisible()
})
