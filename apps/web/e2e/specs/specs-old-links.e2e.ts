/**
 * SHL-6 (#1883): links and bookmarks that people saved before the screens of Specs were made new (27 December 2026): in the browser, in a
 * wiki, in a ticket. Each still opens the thing it meant, and what stood behind `?` and `#` still counts: a filter that is dropped shows the
 * whole list, and nobody notices.
 */
import type { Locator, Page } from '@playwright/test'
import { buildBigProject } from './support/big-project.ts'
import { clientOf, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

test('a link from before the new screens opens what it meant, with its filter, its folder and its place in the page', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const shop = await buildBigProject(browser, specsTeam, { isAlone: true })
  const { team, project } = shop
  const page: Page = team.owner.page
  const params = { orgId: team.orgId, projectId: project.id }
  const client = clientOf(team)
  const [{ folders }, comments, suggestions] = await Promise.all([
    client.call('specs.knowledge.project.folders.list', { params }),
    client.call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId: shop.documents.requirements! }, query: {} }),
    client.call('specs.suggestions.list', { params: { orgId: team.orgId, documentId: shop.documents.requirements! }, query: {} }),
  ])
  const [numbers, thread, suggestion] = [folders.find(({ name }) => name === 'Numbers')!, comments.items.find((one) => JSON.stringify(one).includes('cannot be tested'))!, suggestions.items[0]!]
  const spec = shop.specs[0]!
  const main = page.locator('#main')
  const chosen = (name: string | RegExp) => main.locator('[aria-current]:not([aria-current="false"]), [aria-pressed="true"], [aria-selected="true"]').filter({ hasText: name, visible: true })
  const heading = (name: string) => main.getByRole('heading', { name, exact: true }).filter({ visible: true })
  const text = (words: string) => main.getByText(words).filter({ visible: true })

  /** The address, what it shows, and what it leaves out. */
  const links: readonly (readonly [address: string, shows: Locator, hides?: Locator])[] = [
    [`/history?specId=${spec.id}`, chosen('Versions of the documents')],
    ['/features?view=az&q=basket', main.locator('[data-feature-row]').filter({ hasText: 'Saved basket' }), main.locator('[data-feature-row]').filter({ hasText: 'Checkout' })],
    ['/items?status=blocked', main.locator('.work-title'), main.locator('.work-title').nth(1)],
    ['/tests?status=draft', chosen('Test cases'), text('basket')],
    ['/feedback?status=new', text('Dark colours, please'), text('One letter wrong')],
    [`/feedback/themes/${shop.themes[0]}#case`, main.locator('h3:focus')],
    [`/knowledge?folder=${numbers.id}`, heading('Numbers')],
    ['/knowledge?q=price', heading('Search')],
    ['/open-points?state=decided', heading('Open points'), text('Who may see the basket of a customer?')],
    ['/changes?state=draft', chosen('Drafts'), chosen('All')],
    ['/questions?mine=1', chosen('For me')],
    [`/s/${spec.slug}/requirements?thread=${thread.id}`, main.locator(`[data-comment-thread-view="${thread.id}"]`)],
    [`/s/${spec.slug}/requirements?suggestion=${suggestion.id}`, main.locator('[data-change-card]')],
    // who keeps the agent closed, too: the link asks for it
    [`/s/${spec.slug}/requirements?panel=agent`, main.getByRole('tab', { name: 'Agent', selected: true })],
  ]
  for (const [address, shows, hides] of links)
    await test.step(address, async () => {
      await openShown(page, team, `${specsPaths.project(team.orgSlug, project.key)}${address}`, shows.first())
      if (hides) await expect(hides).toHaveCount(0)
      expect(new URL(page.url()).pathname + new URL(page.url()).search + new URL(page.url()).hash).toBe(`${specsPaths.project(team.orgSlug, project.key)}${address}`)
    })
})
