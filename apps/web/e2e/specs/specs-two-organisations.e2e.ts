/**
 * One person in two organisations, with a project of the same key and an item of the same number in both, and a tab open on each (the
 * second walk of QAL). The server knows one current organisation for the person, the one that was opened last: a tab goes on with its own.
 */
import type { PlatformClient } from '@nexgile/platform-client'
import { deleteOrg } from '../support/fixtures.ts'
import { recordOrg } from '../support/people.ts'
import { addProjectMember, clientOf, createProject, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'

/** The project SHOP with the item SHOP-1, which a colleague gives to the owner: the bell of that organisation has a notice of it. */
async function shopIn(team: SpecsTeam, colleague: PlatformClient, title: string): Promise<string> {
  const project = await createProject(team, { name: 'Shop', key: 'SHOP' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await colleague.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title, assigneeId: team.owner.userId } }, { idempotencyKey: crypto.randomUUID() })
  return `${specsPaths.project(team.orgSlug, 'SHOP')}/items/SHOP-1`
}

test('two tabs of two organisations: back in the first one its words, its bell and its links are its own', async ({ browser, page, specsTeam, addMember }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const colleague = clientOf(team, team.people[EDITOR])
  const hex = crypto.randomUUID().slice(0, 8)
  const { org } = await clientOf(team).call('orgs.create', { body: { name: `E2E second ${hex}`, slug: `e2e-second-${hex}` } })
  const second = { ...team.org, id: org.id, slug: org.slug, name: org.name }
  recordOrg(second)
  try {
    await addMember(second, EDITOR, 'editor')
    const here = await shopIn(team, colleague, 'Save the basket')
    const there = await shopIn({ ...team, org: second, orgId: org.id, orgSlug: org.slug }, colleague, 'Print the invoice')

    await page.clock.install()
    await page.goto(here)
    await expect(page.locator('#main')).toContainText('Save the basket')
    const comment = page.getByRole('textbox', { name: 'Add a comment' })
    await comment.fill('Not sent yet')

    const other = await page.context().newPage()
    await other.goto(there)
    await expect(other.locator('#main')).toContainText('Print the invoice')

    // back in the first tab after a while: the session is read again, and names the organisation that was opened last
    // (an earlier read can still be on its way: the owner's pages also read it when another test deletes an organisation of theirs; and
    // that other test may have opened its own organisation last, which is just as little the one of this tab)
    const read = page.waitForResponse(async (answer) => new URL(answer.url()).pathname === '/api/v1/me' && ((await answer.json()) as { currentOrgId: string }).currentOrgId !== team.orgId)
    await page.clock.fastForward('06:00')
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await read

    const bell = page.locator('[data-notification-bell]')
    await bell.click()
    const menu = page.getByRole('menu')
    await expect(menu).toContainText('Work item assigned to you')
    await menu.getByText('SHOP-1').first().click()
    await expect(page).toHaveURL(new RegExp(`${here}$`))
    await expect(comment).toHaveValue('Not sent yet')
    await other.close()
  } finally {
    await deleteOrg(second)
  }
})
