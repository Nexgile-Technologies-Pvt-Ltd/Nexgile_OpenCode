/**
 * What somebody typed and did not send yet, in a browser that keeps nothing: the company allows no storage (reading it throws), or its room
 * is full (writing throws). Then the page itself keeps the words (`shell/steady-storage.ts`): they are there again after another tab beside the
 * text, another document, the settings. Every page opens, and no error comes.
 */
import { stack } from '../support/stack.ts'
import { en } from '../support/session-checks.ts'
import { openPanel, showTab } from './support/side-panel.ts'
import { openDocument, seedDocument } from './support/spec-editor.ts'
import { clientOf, createProject, createSpec, expect, openShown, test } from './support/specs-fixtures.ts'

const PRICE = 'The price in the basket is the price of the day.'
const IDEA = 'Customers should find their basket again on every device.'
const ANSWER = 'Only on the first day, I think.'

const NOTHING_KEPT = {
  'storage is not allowed': () => {
    const refuse = () => { throw new DOMException('Access is denied for this document.', 'SecurityError') }
    for (const name of ['localStorage', 'sessionStorage', 'indexedDB']) Object.defineProperty(window, name, { configurable: true, get: refuse })
  },
  'its room is full': () => {
    Storage.prototype.setItem = () => { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError') }
  },
}

for (const [how, takeAway] of Object.entries(NOTHING_KEPT)) {
  test(`words that were not sent come back while the page is open: ${how}`, async ({ page, browser, specsTeam }) => {
    test.setTimeout(120_000)
    const team = await specsTeam(browser, [])
    const project = await createProject(team, { name: 'The shop', key: 'SHOP' })
    const spec = await createSpec(team, project.id, { name: 'Keep the basket', type: 'feature' })
    const requirements = spec.documents.find(({ kind }) => kind === 'requirements')!.id
    await seedDocument(team, requirements, `# Requirements\n\n${PRICE}\n`)
    await clientOf(team).call('specs.comments.createThread', {
      params: { orgId: team.orgId, documentId: requirements }, body: { anchor: { type: 'document' }, body: 'Also after a week?' },
    })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.addInitScript(takeAway)

    await test.step('an answer to a comment: another tab beside the text, another page, and the text says that it is there', async () => {
      await openDocument(page, team, { project, spec }, 'requirements')
      await openPanel(page, 'comments')
      await page.locator('[data-comment-thread-item] button').first().click()
      const answer = page.locator('[data-comment-thread-view] [data-comment-input]')
      await answer.fill(ANSWER)
      await showTab(page, 'history')
      await expect(page.locator('[data-frame-tab="comments"] [data-tab-unsent]')).toBeVisible()
      const card = page.locator('[data-document-alert="unsent-comment"]')
      await card.getByRole('button', { name: en('specs.frame.alert.unsent.main') }).click()
      await expect(answer).toHaveValue(ANSWER)
    })

    await test.step('a new change: another page of the project and back', async () => {
      const field = page.locator('[data-change-form] textarea')
      await openShown(page, team, `${stack.web}/o/${team.orgSlug}/specs/SHOP/new`, field)
      await field.fill(IDEA)
      await page.getByRole('navigation', { name: en('specs.project.tabs.label'), exact: true }).locator('a[href$="/requirements"]').click()
      await expect(field).toHaveCount(0)
      await page.goBack()
      await expect(field).toHaveValue(IDEA)
    })

    expect(errors).toEqual([])
  })
}
