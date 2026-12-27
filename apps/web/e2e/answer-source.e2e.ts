/**
 * Where a statement of an answer comes from (docs/cloud/home.md, "Where an answer comes from"): an answer links its statements to the
 * words of the documents that were sent with the question, and a click shows them beside it, marked in the document itself.
 *
 * - A PDF opens at the page that has the words; a Word file and a text show the part around them.
 * - Words that the document does not have are said to be missing.
 * - Escape closes the document and gives the keyboard back to the statement; on a phone it lies over the chat.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { deleteWorkspaces, shareModel } from './support/workspace.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

const REPORT = join(import.meta.dirname, '../../../packages/server-core/src/services/__fixtures__/office/report.docx')

const clauses = (from: number, count: number) => Array.from({ length: count }, (_, i) => `<h3>${from + i}. Clause</h3><p>The parties agree on the terms of clause ${from + i} in good faith and in writing, and keep a copy of every notice.</p>`).join('')

/** A contract of three pages, its end on the second, in lines that end where the paper does. */
async function contract(page: Page): Promise<Buffer> {
  await page.setContent(`<style>body{font:16px/1.6 serif;width:420px}section{break-after:page}</style>
    <section><h2>Supply contract</h2>${clauses(1, 5)}</section>
    <section>${clauses(6, 3)}<h3>9. End and renewal</h3><p>This contract ends on 30 September 2027. It renews for two years, unless one party gives notice at least six months before the end.</p></section>
    <section>${clauses(10, 4)}</section>`)
  return page.pdf({ format: 'A5' })
}

const ANSWER = `**Brightpack ends first.**

| Supplier | Ends | Notice |
|---|---|---|
| Brightpack | [30 September 2027](<Brightpack.pdf#quote=ends on 30 September 2027 … unless one party gives notice at least six months before the end>) | [6 months](<Brightpack.pdf#quote=notice at least twelve months before the end>) |
| Harbour Foods | [31 December 2027](<harbour.txt#quote=runs until 31 December 2027>) | 3 months |

The report calls it [a good quarter](<report.docx#quote=Revenue grew … EU 42>).`

test.describe('the words behind a statement', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.afterEach(async ({ org }) => {
    await deleteWorkspaces(org)
  })

  test('are marked in the document, beside the answer or over it on a phone; invented ones are said to be missing', async ({ page, context, org, scriptedModel }) => {
    test.setTimeout(300_000)
    const model = await scriptedModel(() => ({ text: ANSWER }))
    await shareModel(org, model)
    const paper = await context.newPage()
    const brightpack = await contract(paper)
    await paper.close()

    await page.goto(`/o/${org.slug}/agents/open`)
    const chat = page.locator('[data-direct-chat]')
    await chat.getByRole('textbox').fill('Which of these contracts ends first?')
    await chat.locator('input[type=file]').setInputFiles([
      { name: 'Brightpack.pdf', mimeType: 'application/pdf', buffer: brightpack },
      { name: 'harbour.txt', mimeType: 'text/plain', buffer: Buffer.from(`Framework agreement\n\n11. Term\nThe contract runs until\n31 December 2027. Either party may end it on that date.\n`) },
      { name: 'report.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: readFileSync(REPORT) },
    ])
    await chat.getByRole('button', { name: en('cloud.cowork.direct.run'), exact: true }).click()
    await chat.getByRole('link', { name: en('cloud.cowork.direct.openTask') }).click({ timeout: 180_000 })
    const statement = (words: string) => page.locator('[data-passage]', { hasText: words })
    await expect(statement('30 September 2027')).toBeVisible({ timeout: 240_000 })
    await expect(page.getByText(en('chat.source.hint'))).toBeVisible()
    await expect(statement('30 September 2027')).toHaveAttribute('title', 'Brightpack.pdf')
    for (const words of ['30 September 2027', 'a good quarter']) await expect(statement(words)).toHaveCSS('text-decoration-line', 'underline')
    // This workspace has no repository: no notice about one to trust
    await expect(page.getByTestId('folder-trust-banner')).toHaveCount(0)

    // A PDF: the page that has the words, both of its places marked
    const panel = page.getByRole('complementary', { name: en('chat.source.title') })
    const marked = async (selector: string) => (await panel.locator(selector).allTextContents()).join(' ').replace(/\s+/g, ' ')
    await statement('30 September 2027').click()
    await expect(panel).toBeFocused()
    await expect(panel).toHaveAttribute('data-source-found', 'found', { timeout: 30_000 })
    await expect(panel.locator('[data-source-name]')).toHaveText(/Brightpack\.pdf$/)
    await expect(panel.locator('[data-pdf-page-label]')).toHaveText(en('chat.source.page', { page: 2, pages: 3 }))
    await expect.poll(() => marked('[data-pdf-mark]')).toBe('ends on 30 September 2027 unless one party gives notice at least six months before the end')
    await expect(panel.locator('[data-pdf-mark]').first()).toBeInViewport()
    await expect(panel.getByRole('status')).toHaveText(en('chat.source.markedOnPage', { page: 2 }))
    await expectNoSeriousViolations(page)
    await page.screenshot({ path: test.info().outputPath('answer-source-pdf.png') })

    // Another statement takes its place: words that the document does not have
    await statement('6 months').click()
    await expect(panel).toHaveAttribute('data-source-found', 'missing', { timeout: 30_000 })
    await expect(panel.getByRole('alert')).toContainText(en('chat.source.missing'))
    await expect(panel.getByRole('alert')).toContainText('notice at least twelve months before the end')
    await expect(panel.locator('[data-pdf-mark]')).toHaveCount(0)
    await page.screenshot({ path: test.info().outputPath('answer-source-missing.png') })

    // A text and a Word file: the part around the words
    await statement('31 December 2027').click()
    await expect(panel).toHaveAttribute('data-source-found', 'found', { timeout: 30_000 })
    await expect.poll(() => marked('mark')).toBe('runs until 31 December 2027')
    await statement('a good quarter').click()
    await expect.poll(() => marked('mark'), { timeout: 30_000 }).toBe('Revenue grew EU 42')
    await expectNoSeriousViolations(page)
    await page.screenshot({ path: test.info().outputPath('answer-source-word.png') })

    // The whole document opens over the app; Escape closes one after the other and gives the keyboard back
    await panel.getByRole('button', { name: en('chat.source.open') }).click()
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 30_000 })
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(panel).toBeVisible()
    await panel.focus()
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
    await expect(statement('a good quarter')).toBeFocused()

    // On a phone the document lies over the chat
    await page.setViewportSize({ width: 390, height: 844 })
    await statement('30 September 2027').click()
    await expect(panel).toHaveAttribute('data-source-found', 'found', { timeout: 30_000 })
    await expect(panel.locator('[data-pdf-mark]').first()).toBeInViewport()
    await expectNoSidewaysScroll(page, 'the document of a statement on a phone')
    await expectNoSeriousViolations(page)
    await page.screenshot({ path: test.info().outputPath('answer-source-phone.png') })
    await panel.getByRole('button', { name: en('common.close') }).click()
    await expect(panel).toHaveCount(0)
  })
})
