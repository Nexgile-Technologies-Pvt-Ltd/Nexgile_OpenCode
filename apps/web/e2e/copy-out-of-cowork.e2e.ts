/**
 * LST (epic #2305 of #2293): what somebody takes out of Cowork, and what they put into it. A browser copies the looks of a page along, so an answer marked in
 * the dark theme arrived in a mail as black bars, and its table as black letters on black. The Copy button gave stars and lines that a letter shows as they
 * are. The numbers of a list were lost. And a message with pasted code lost its indentation, `2*3*4` its stars.
 */
import type { Page } from '@playwright/test'
import type { FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { copyElsewhere, pasteElsewhere, pasteIntoSheet } from './support/clipboard.ts'
import { expect, test } from './support/fixtures.ts'
import { hasLoaded } from './support/layout.ts'
import { freshOwner } from './support/notifications.ts'
import { en } from './support/session-checks.ts'
import { allowFakeGithubFavicon, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const ANSWER = `## Orders of the week

The **billing service** had *two* faults, see [the guide](https://example.test/guide).

| Article | Number | Sold |
|---|---|---:|
| Screws, 5 mm | 007 | 1,234 |
| Nuts | 1/2 | 12 |

3. First the order
   - with a line below
4. Then the bill

- [x] tests written
- [ ] guide written

\`\`\`ts
if (a < b) {
  run()
}
\`\`\`

\`\`\`mermaid
graph LR
  Order --> Bill
\`\`\`

\`\`\`datatable
{"title":"Stock","columns":[{"key":"no","label":"Number","type":"text"},{"key":"count","label":"Count","type":"number"}],"rows":[{"no":"0042","count":7},{"no":"1/2","count":1200}]}
\`\`\``

const CODE = 'def total(lines):\n    for line in lines:\n        yield line\nWhat is 2*3*4, and why does __init__ not see src/**/*.ts?'

test.use({ orgOwner: freshOwner('copied'), colorScheme: 'dark' })
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank')
  await deleteWorkspaces(org)
})

/** Marks all of the last answer, as a person does with the mouse from its first word to its last one. */
async function markAnswer(page: Page): Promise<void> {
  await page.locator('.markdown-content').last().evaluate((answer) => {
    const range = document.createRange()
    range.selectNodeContents(answer)
    getSelection()!.removeAllRanges()
    getSelection()!.addRange(range)
  })
}

/** Colours of our own theme, which are black bars on the white page of a letter. */
const LOOKS = /(?<![-\w])(?:background(?:-color)?|color)\s*:|class=|<svg|<button/
/** What a table says to a spreadsheet, without the lines around its cells. */
const cellsOf = (html: string): string[] => Array.from(html.matchAll(/<t[hd]((?: [^>]*)?)>(.*?)<\/t[hd]>/gs), ([, said, words]) => `${/x:str/.test(said!) ? 'text' : /x:num/.test(said!) ? 'number' : 'free'} ${words!.replace(/<[^>]+>/g, '')}`)

test('an answer that is marked, and one that is copied with its button, arrive in a mail and a spreadsheet as what they are, and a pasted message stays as it was typed', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
  test.setTimeout(300_000)
  allowFakeGithubFavicon(consoleGuard)
  const model = await scriptedModel((): FakeTurn => ({ content: ANSWER }))
  await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard })
  const box = page.getByTestId('project-chat-input')
  await copyElsewhere(page, CODE)
  await box.press('ControlOrMeta+v')
  await box.press('Enter')
  const answer = page.locator('.markdown-content').filter({ hasText: 'Orders of the week' }).last()
  await expect(answer.getByText('Stock')).toBeVisible({ timeout: 90_000 })
  await hasLoaded(page)

  await test.step('a message with code is shown as it was typed', async () => {
    const own = page.locator('.markdown-content').filter({ hasText: 'def total' }).first()
    expect((await own.innerText()).replaceAll('\u00a0', ' ').trim()).toBe(CODE)
  })

  await test.step('a marked answer has headings, numbers and lines, and no colour of ours', async () => {
    await expect(async () => {
      await markAnswer(page)
      await page.keyboard.press('ControlOrMeta+c')
      const { text, html } = await pasteIntoSheet(page)
      expect(html).not.toMatch(LOOKS)
      expect(html).toContain('<h2>Orders of the week</h2>')
      expect(html).toContain('The <strong>billing service</strong> had <em>two</em> faults, see <a href="https://example.test/guide">the guide</a>.')
      expect(html).toContain('<ol start="3"><li>First the order')
      expect(html).toContain('☑ tests written')
      expect(html).toContain('<pre><code>if (a &lt; b) {\n  run()\n}</code></pre>')
      expect(html).toContain('graph LR\n  Order --&gt; Bill')
      expect(cellsOf(html).slice(0, 9)).toEqual(['text Article', 'text Number', 'text Sold', 'text Screws, 5 mm', 'text 007', 'number 1,234', 'text Nuts', 'text 1/2', 'number 12'])
      // numbers below each other, as the answer has them
      expect(html).toMatch(/<td[^>]*text-align:right[^>]*>1,234<\/td>/)
      expect(text).toContain('Orders of the week\n\nThe billing service had two faults, see the guide.\n\nArticle\tNumber\tSold\nScrews, 5 mm\t007\t1,234\nNuts\t1/2\t12\n\n3. First the order\n   - with a line below\n4. Then the bill\n\n- [x] tests written\n- [ ] guide written\n\nif (a < b) {\n  run()\n}\n\ngraph LR\n  Order --> Bill')
    }).toPass({ timeout: 30_000 })
    await page.evaluate(() => getSelection()!.removeAllRanges())
  })

  await test.step('the button gives an editor what was written, and a mail what is drawn', async () => {
    await answer.hover()
    await page.getByRole('button', { name: en('common.copy'), exact: true }).last().click()
    await expect(page.getByRole('button', { name: en('common.copied'), exact: true })).toBeVisible()
    const { text, html } = await pasteIntoSheet(page)
    expect(text.replaceAll('\r\n', '\n').trim()).toBe(ANSWER)
    expect(html).toContain('<h2>Orders of the week</h2>')
    expect(html).not.toMatch(LOOKS)
  })

  await test.step('a table of its own goes into the cells of a spreadsheet', async () => {
    // the diagram above it has a button of the same name
    await answer.getByRole('button', { name: en('common.viewFullscreen'), exact: true }).last().click()
    await page.getByRole('button', { name: en('table.exportTable') }).click()
    await page.getByRole('menuitem', { name: en('table.copy'), exact: true }).click()
    await expect(async () => {
      const { text, html } = await pasteIntoSheet(page)
      expect(text).toBe('Number\tCount\n0042\t7\n1/2\t1200')
      expect(cellsOf(html)).toEqual(['text Number', 'text Count', 'text 0042', 'number 7', 'text 1/2', 'number 1200'])
    }).toPass({ timeout: 10_000 })
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: en('table.exportTable') })).toBeHidden()
  })

  await test.step('an editor of this page gets the words without looks too', async () => {
    await markAnswer(page)
    await page.keyboard.press('ControlOrMeta+c')
    expect(await pasteElsewhere(page)).toContain('3. First the order')
  })
})
