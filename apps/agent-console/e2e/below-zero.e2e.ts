/** A credit note of -4,000 on the screen of a phone: its minus stays with its digits, and somebody can write one. */
import { devices, type Locator, type Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { settled } from './support/settled.ts'

const newRole = () => `lead-${Math.random().toString(36).slice(2, 10)}`
const main = (page: Page): Locator => page.getByRole('main')
const phone = { ...devices['iPhone 13'], defaultBrowserType: undefined } as object

/** Each place on the page where a line ends behind a minus and the next one begins with its amount, 4,000. */
const endsOnMinus = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const found: string[] = []
    const all = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let node = all.nextNode(); node; node = all.nextNode()) {
      for (const { index, 0: amount } of node.textContent!.matchAll(/[-−][^\s\d]{0,4}[ \u00a0]?4[.,]?000(?:[.,]00)?/g)) {
        const top = (at: number): number | undefined => {
          const range = document.createRange()
          range.setStart(node, at)
          range.setEnd(node, at + 1)
          return range.getClientRects()[0]?.top
        }
        const [minus, next] = [top(index), top(index + 1)]
        if (minus !== undefined && next !== undefined && Math.abs(minus - next) > 4) found.push(amount)
      }
    }
    return found
  })

for (const locale of ['en-GB', 'de-DE']) {
  test(`an approval of a credit note: at no width does a line end behind its minus (${locale})`, async ({ browser, bench }) => {
    const role = newRole()
    const { id } = await bench.tell('ask', {
      role, isOfRefund: true, input: { invoice_id: 'INV-1', amount: '-4000.00', currency: 'EUR' }, amount: { value: '-4000.00', currency: 'EUR' }, limits: [],
      reads: [{ tool: 'get-invoice', output: { invoice: 'INV-1', open: '-4000.00' } }],
    })
    const context = await browser.newContext({ ...phone, locale })
    await bench.signInAs(context, 'Mia', { finance: [role, 'approver'] })
    const page = await context.newPage()
    await page.goto(`${bench.address}/areas/finance/inbox/${id}`)
    const written = locale === 'en-GB' ? /EUR\s-4,000\.00/ : /-4\.000,00\sEUR/
    await expect(main(page).getByText(written).first()).toBeVisible()
    await settled(page)
    for (let width = 320; width <= 430; width += 5) {
      await page.setViewportSize({ width, height: 844 })
      expect([width, await endsOnMinus(page)]).toEqual([width, []])
    }
    await context.close()
  })
}

test('on an iPhone a field that can take a credit note has keys with a minus, and one that cannot has the keys for numbers', async ({ browser, bench }) => {
  const role = newRole()
  const form = {
    type: 'object',
    properties: {
      balance: { type: 'string', format: 'decimal', currency: 'EUR', title: 'What is the balance?' },
      price: { type: 'string', format: 'decimal', currency: 'EUR', minimum: '0', title: 'What is the price?' },
      count: { type: 'integer', minimum: 1, title: 'How many?' },
    },
    required: ['balance', 'price', 'count'],
  }
  const { id } = await bench.tell('question', { role, form })
  const context = await browser.newContext(phone)
  await bench.signInAs(context, 'Mia', { finance: [role, 'approver'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/finance/inbox/${id}`)
  const [balance, price, count] = ['What is the balance?', 'What is the price?', 'How many?'].map((name) => main(page).getByLabel(name)) as [Locator, Locator, Locator]
  await expect(balance).toHaveAttribute('inputmode', 'text')
  await expect(price).toHaveAttribute('inputmode', 'decimal')
  await expect(count).toHaveAttribute('inputmode', 'numeric')
  await expectAccessible(page)
  await settled(page)
  // as it is copied out of a PDF
  await balance.focus()
  await page.keyboard.insertText('−4000,00')
  await expect(balance).toHaveValue('-4000,00')
  await price.fill('-5')
  await count.fill('1')
  const sent = page.waitForRequest((request) => request.method() === 'POST' && request.url().includes(id))
  await main(page).getByRole('button', { name: 'Send the answer' }).click()
  expect((await sent).postDataJSON()).toMatchObject({ answer: { balance: '-4000.00', price: '-5', count: 1 } })
  // below the least that it takes, which the Runtime says
  await expect(price).toHaveAccessibleDescription(/The least here is 0/)
  await context.close()
})
