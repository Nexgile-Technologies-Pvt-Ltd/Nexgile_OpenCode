/**
 * #2520: a search that shows only the first of what fits says so, with more files, pages and tests than each list shows: the files by
 * their name, the file that replaces another one, the place a page is moved to, the test that is linked to a line, and the tree beside a
 * document. What is found with one word more is all that there is, and nothing is said of others.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { openFile, panel, searchFor } from './support/knowledge-page.ts'
import { dialogOf, knowledgeShop, rowAction } from './support/knowledge-shop.ts'
import { editorSpec, openDocument } from './support/spec-editor.ts'
import { clientOf, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

const FIRST = (count: number) => `The first ${count} are shown. Type more words to find others.`
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
/** So many at six at a time. */
async function make(count: number, one: (n: number) => Promise<unknown>): Promise<void> {
  const left = Array.from({ length: count }, (_, i) => i + 1)
  while (left.length > 0) await Promise.all(left.splice(0, 6).map(one))
}

test('the files of Knowledge: found by their name, replaced by one of them, and the place to move one to', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  page.setDefaultTimeout(20_000)
  const team = await specsTeam(browser, [])
  const shop = await knowledgeShop(team)
  const client = clientOf(team)
  await make(54, (n) => client.call('specs.knowledge.project.createNote', { params: shop.params, body: { name: `Basket page ${n}`, markdown: `# Basket page ${n}\n\nA basket is kept for ${n} days.\n` } }, { idempotencyKey: randomUUID() }))
  await page.setViewportSize({ width: 1280, height: 860 })
  await openShown(page, team, shop.path, panel(page))

  await test.step('the search names eight, and says that there are others', async () => {
    await searchFor(page, 'basket page')
    await expect(page.locator('[data-knowledge-named-file]')).toHaveCount(8)
    await expect(page.locator('[data-knowledge-named]')).toContainText(FIRST(8))
    await expectNoSeriousViolations(page)
    await searchFor(page, 'basket page 54')
    await expect(page.locator('[data-knowledge-named-file]')).toHaveCount(1)
    await expect(page.locator('[data-found-more]')).toHaveCount(0)
  })

  await test.step('the one that counts now can be one that is not listed yet', async () => {
    await openShown(page, team, shop.path, panel(page))
    // only a file that was read can take the place of another
    await expect.poll(async () => (await client.call('specs.knowledge.project.list', { params: shop.params, query: { query: 'basket page', limit: 100 } })).items.filter((f) => f.status !== 'ready').length, { timeout: 30_000 }).toBe(0)
    const state = (await openFile(page, 'Basket page 3')).locator('[data-knowledge-file-state]')
    await state.locator('[data-knowledge-state-change]').click()
    await state.locator('[data-knowledge-state-choice="replaced"]').check()
    const words = state.locator('[data-knowledge-state-by-query]')
    await words.fill('basket page')
    await expect(state.locator('form').getByRole('status')).toHaveText(FIRST(8))
    await expectNoSeriousViolations(page)
    await words.fill('basket page 54')
    await expect(state.locator('form').getByRole('status')).toHaveText('1 file found. Choose it from the list.')
    await state.getByRole('button', { name: 'Basket page 54', exact: true }).click()
    await expect(state.locator('[data-knowledge-state-by-chosen]')).toHaveText('Replaced by Basket page 54')
  })

  await test.step('the page it is moved below', async () => {
    await openShown(page, team, shop.path, panel(page))
    await rowAction(page, 'Basket page 2', 'Move…')
    const move = dialogOf(page, 'knowledge-move')
    await move.getByRole('searchbox').fill('basket')
    // the page itself is one of the fifty
    await expect(move.getByText(FIRST(49))).toBeVisible()
    await expect(move.getByRole('radio')).toHaveCount(49)
    await expectNoSeriousViolations(page)
    await move.getByRole('searchbox').fill('basket page 54')
    await expect(move.getByRole('radio')).toHaveCount(1)
    await expect(move.locator('[data-found-more]')).toHaveCount(0)
  })
})

test('the test of a line, and the documents in the tree that have a word', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  page.setDefaultTimeout(20_000)
  const team = await specsTeam(browser, [])
  const shop = await editorSpec(team, {}, 'SHOP')
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: shop.project.id }
  await make(33, (n) => client.call('specs.testCases.create', { params, body: { title: `Basket rule ${n}`, status: 'active', steps: [{ action: 'Sign in', expected: 'One basket' }] } }, { idempotencyKey: randomUUID() }))
  const item = await client.call('specs.workItems.create', { params, body: { title: 'Merge', description: { acceptance: ['No basket is lost'] } } })

  await test.step('twenty are read; the one that is linked leaves the list, and its number', async () => {
    await page.setViewportSize({ width: 1280, height: 860 })
    await openShown(page, team, specsPaths.item(team.orgSlug, 'SHOP', item.key), page.locator('[data-line-tests]').first())
    await page.locator('[data-item-line="1"] .item-chip').click()
    await page.locator('[data-line-link]').click()
    const linking = page.locator('[data-line-linking]')
    await expect(linking.getByRole('status')).toHaveText(FIRST(20))
    await linking.locator('[data-line-link-test]').first().click()
    await expect(linking.getByRole('status')).toHaveText(FIRST(19))
    await expectNoSeriousViolations(page)
    await page.setViewportSize({ width: 320, height: 700 })
    expect(await sideways(page)).toBeLessThanOrEqual(1)
    await linking.getByRole('searchbox').fill('basket rule 33')
    await expect(linking.locator('[data-line-link-test]')).toHaveCount(1)
    await expect(linking.getByText('Type more words')).toHaveCount(0)
  })

  await test.step('the service reads the texts of 200 documents and counts the others', async () => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.route(/\/tree\/search\?/, async (route) => {
      const answer = await route.fetch()
      const found = await answer.json() as { documents: unknown[] }
      await route.fulfill({ response: answer, json: { ...found, documents: [{ id: shop.documents.requirements!, parts: [] }], more: 1_200 } })
    })
    await openDocument(page, team, shop, 'requirements')
    await page.locator('[data-tree-filter-button]').click()
    await page.locator('[data-tree-search]').fill('basket')
    await expect(page.getByText('The first 1 is shown. Type more words to find others.')).toBeVisible()
  })
})
