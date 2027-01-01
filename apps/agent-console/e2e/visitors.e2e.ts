/**
 * People without an account talk with an agent (#2177, docs/agents/public-agents.md), in real browsers: in a window on the website of a shop, on another host
 * and under a strict policy, and on the page with a link.
 */
import { expectAccessible } from './support/axe.ts'
import { answer, expect, inWindow, opener, test, write } from './support/visitors.ts'

test('a visitor of the shop asks, proves who they are with a code, reaches a person, and deletes everything', async ({ page, bench }) => {
  await page.goto(`${bench.shop}/lamps`)
  const button = opener(page)
  await expect(button).toHaveAttribute('aria-expanded', 'false')
  await expect(button).toHaveText('?')
  await button.click()
  const talk = inWindow(page)
  await expect(talk.getByRole('heading', { name: 'Help for the shop' })).toBeVisible()
  await expect(talk.getByText('A program answers. It can be wrong.')).toBeVisible()
  await expect(talk.getByText('We delete it after 30 days')).toBeVisible()
  await expect(talk.getByLabel('Your message')).toBeFocused()

  await talk.getByRole('button', { name: 'How do I change a bulb?' }).click()
  await expect(answer(talk)).toContainText('Turn the bulb to the left.')
  await expect(talk.locator('strong')).toHaveText('first')
  await expect(talk.locator('main')).not.toContainText('source')

  await write(talk, 'Where is my order L-1001?')
  await expect(answer(talk)).toHaveText('I can look it up when I know that it is yours.')
  const field = talk.getByLabel('Code from the email')
  await field.fill('000000')
  await talk.getByRole('button', { name: 'Go on' }).click()
  await expect(talk.getByText('That is not right. Tries left: 4')).toBeVisible()
  const { code } = await bench.tell('code', { to: 'nora@visitor.test' })
  await field.fill(code)
  await field.press('Enter')
  await expect(answer(talk)).toHaveText('Your order L-1001 arrives on 4 January 2027.')
  await expect(field).toHaveCount(0)

  await talk.getByRole('button', { name: 'Talk with a person' }).click()
  await talk.getByLabel('How can we reach you?').fill('nora@visitor.test')
  await talk.getByLabel('What is it about?').fill('The lamp is broken.')
  await talk.getByRole('button', { name: 'Send' }).click()
  await expect(talk.getByText('Your message is with the company. A person answers you: nora@visitor.test')).toBeVisible()
  // a page that is opened again still says so, and nobody sends it a second time
  await page.reload()
  await opener(page).click()
  await expect(talk.getByText('Your message from today is with the company. A person answers you.')).toBeVisible()
  await expect(answer(talk)).toHaveText('Your order L-1001 arrives on 4 January 2027.')

  await talk.getByRole('button', { name: 'More' }).click()
  await talk.getByRole('button', { name: 'Delete what I have written' }).click()
  await talk.getByRole('button', { name: 'Delete it now' }).click()
  await expect(talk.getByText('Everything is deleted.')).toBeVisible()
  await expect(talk.getByText('L-1001')).toHaveCount(0)
  await page.reload()
  await opener(page).click()
  await expect(talk.getByRole('button', { name: 'Where is my order?' })).toBeVisible()
  await expect(talk.getByText('L-1001')).toHaveCount(0)
})

test('the page with a link has the same talk, and comes back to it', async ({ page, bench }) => {
  await page.goto(`${bench.address}/talk/finance/help?utm_source=letter`)
  await expect(page).toHaveTitle('Help for the shop')
  await expectAccessible(page)
  await write(page, 'Hello there')
  await expect(answer(page)).toHaveText('You said: Hello there')
  await expectAccessible(page)
  await page.reload()
  await expect(answer(page)).toHaveText('You said: Hello there')
})

test('somebody who may hurt themselves reads where help is while they ask for a person, and is not sent away', async ({ page, bench }) => {
  await page.goto(`${bench.address}/talk/finance/help`)
  await write(page, 'I do not want to live any more.')
  const help = page.getByText(/helpline 116 123 listens to you/).first()
  await expect(help).toBeVisible()
  await page.getByRole('button', { name: 'Talk with a person' }).click()
  // it stays beside the form, and what they have written goes along
  await expect(help).toBeVisible()
  await expect(page.getByLabel('What is it about?')).toHaveValue('I do not want to live any more.')
  await expectAccessible(page)
  await page.getByLabel('How can we reach you?').fill('0170 000000')
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(page.getByText('Your message is with the company. A person answers you: 0170 000000')).toBeVisible()
  await expect(help).toBeVisible()
})
