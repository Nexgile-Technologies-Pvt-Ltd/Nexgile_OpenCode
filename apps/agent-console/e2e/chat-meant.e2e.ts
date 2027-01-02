/** What a model writes without looking at the rules of Markdown, in the chat of employees: it is read as it was meant, also while it is being written. */
import type { Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { atWork, fits } from './support/work.ts'

const messages = (page: Page): Locator => page.getByRole('main').getByRole('list', { name: 'Messages' })
async function say(page: Page, text: string): Promise<void> {
  const field = page.getByRole('textbox', { name: /^Write to/ })
  await field.fill(text)
  await field.press('Enter')
}

const ANSWER = `## Offer 4711
The margin is $\\frac{p - c}{p} \\times 100$, so **12 %**.[^1] 2*3*4 is 24, and the room has 20 m<sup>2</sup>.

- [x] Price agreed
- [ ] Contract signed
  - [ ] by us

| Topic | What was said | Sum |
|:--|:--|--:|
| Dates | • Start: 3 May<br>• End: 9 June | 480.00 |
| CO~2~ | H<sub>2</sub>O &amp; more | 1,234.50 |

> [!NOTE]
> Mind this:
> - first
> - second

- النقطة الأولى
- 12 %

See [the rule][1] and [![a badge](https://acme.test/b.svg)](https://acme.test/build).

[1]: https://acme.test/terms
[^1]: Source: calculation of May.`

for (const width of [1280, 390]) {
  test(`formulas, boxes, lines in a table, notes and quotes are read as they were meant, at ${width} pixels`, async ({ bench, browser }) => {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB', ...(width < 600 && { hasTouch: true, isMobile: true }) })
    const { page } = await atWork(bench, context, { area: 'desk-one' })
    await say(page, `Say exactly: ${ANSWER}`)
    const answer = messages(page).getByRole('listitem').filter({ has: page.getByRole('table') }).last()
    await expect(answer.getByText('The margin is (p − c)/p × 100, so 12 %.¹ 2*3*4 is 24, and the room has 20 m².')).toBeVisible()
    await expect(answer.getByText('¹ Source: calculation of May.')).toBeVisible()
    await expect(answer.getByRole('cell')).toHaveText(['Dates', '• Start: 3 May\n• End: 9 June', '480.00', 'CO₂', 'H₂O & more', '1,234.50'], { useInnerText: true })
    await expect(answer.getByText('See the rule (https://acme.test/terms) and a badge (https://acme.test/build).')).toBeVisible()
    await expect(answer.locator('blockquote')).toHaveText(/^Note\s*Mind this:\s*first\s*second$/)

    const lefts = (words: string[]) => Promise.all(words.map(async (one) => Math.round((await answer.getByText(one, { exact: true }).boundingBox())!.x)))
    // what belongs to a box stands further in, under its words
    const [price, contract, ours] = await lefts(['☑ Price agreed', '☐ Contract signed', '☐ by us'])
    expect([price, ours! > contract! + 10]).toEqual([contract, true])
    // a sum stands under the end of its head, and the points of Arabic words at their right
    const ends = await answer.locator('tr > :last-child').evaluateAll((cells) => cells.map((cell) => Math.round(cell.querySelector('bdi')!.getBoundingClientRect().right)))
    expect(new Set(ends).size).toBe(1)
    const arabic = answer.locator('ul[dir=rtl]')
    await expect(arabic.getByRole('listitem')).toHaveText([/النقطة الأولى/, '12 %'])
    const sides = await arabic.locator('bdi').evaluateAll((words) => words.map((one) => Math.round(one.getBoundingClientRect().right)))
    expect(new Set(sides).size).toBe(1)

    await fits(page)
    await expectAccessible(page)
    if (process.env.PICTURES) await answer.screenshot({ path: `${process.env.PICTURES}/chat-meant-${width}.png` })
    await context.close()
  })
}

test('while it is being written, no sign of Markdown comes and goes, and no word goes back', async ({ bench, context }) => {
  const { page } = await atWork(bench, context, { area: 'desk-two' })
  await page.evaluate(() => {
    const seen: string[] = ((window as unknown as { seen: string[] }).seen = [])
    new MutationObserver(() => {
      const words = [...document.querySelectorAll<HTMLElement>('main article')].at(-1)?.innerText
      if (words !== undefined && words !== seen.at(-1)) seen.push(words)
    }).observe(document.body, { childList: true, subtree: true, characterData: true })
  })
  const quoted = messages(page).locator('blockquote')
  const shown = () => page.evaluate(() => (window as unknown as { seen: string[] }).seen)
  // a busy machine draws fewer steps of one answer: then it is written once more, until there are enough to look at
  for (let times = 1; times === 1 || ((await shown()).length <= 20 && times <= 4); times++) {
    await say(page, `Say exactly, slowly: ${ANSWER.slice(0, ANSWER.indexOf('- النقطة'))}`)
    await expect(quoted).toHaveCount(times, { timeout: 30_000 })
    await expect(quoted.last()).toContainText('second', { timeout: 30_000 })
    await expect(messages(page).getByRole('button', { name: 'Copy this answer' })).toHaveCount(times)
  }
  const seen = await shown()
  expect(seen.length).toBeGreaterThan(20)
  // the made-up model says a second question again with the time below it: "[Sent on Saturday, …"
  for (const words of seen) expect(words.replace('2*3*4', '').replace(/(?<=second)\s*\[[\s\S]*$/u, '')).not.toMatch(/\*|`|\$|\\|<|\||\[|^#/m)
})

test('when the part that draws an answer does not come, every word is there as it was written, and can be copied', async ({ bench, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await context.route(/\/assets\/AnswerText-[^/]*\.js$/, (route) => route.abort())
  const { page } = await atWork(bench, context, { area: 'desk-three' })
  await say(page, 'Say exactly: It is **so**.\n\n- one')
  const answer = page.getByRole('article').last()
  await expect(answer.getByText('It is **so**.')).toBeVisible()
  await expectAccessible(page)
  await answer.getByRole('button', { name: 'Copy' }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('It is **so**.\n\n- one')
})
