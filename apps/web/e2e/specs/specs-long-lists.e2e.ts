/**
 * A list that is longer than one answer of the server (QAL, #1865): a choice in a form offers all of it. The server gives a list in pages
 * of 100 at most, and the forms read the first one: in a project with 121 repositories nobody could choose the 121st, and nothing said why.
 */
import { randomUUID } from 'node:crypto'
import { literal, systemSql } from './support/chat-turns.ts'
import { openNewSpec } from './support/new-spec.ts'
import { clientOf, createProject, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

const KEY = 'LONG'
const SIZE = 121

test('a project with 121 repositories: a new spec and a new design document can be about the last one', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const { page } = team.owner
  const project = await createProject(team, { name: 'Many shops', key: KEY })
  const run = randomUUID().slice(0, 8)
  const [org, person, at] = [literal(team.orgId), literal(team.owner.userId), literal(project.id)]
  await systemSql([
    `with i as (insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
       values (gen_random_uuid(), ${org}, 'github', 'long-${run}', 'long-${run}', 'organization', 'selected', '{}'::jsonb, ${person}, now(), now()) returning id),
     r as (insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
       select gen_random_uuid(), ${org}, i.id, 'github', 'long-${run}-' || n, 'long/shop-' || lpad(n::text, 3, '0'), 'main', true, 'https://github.test/long/shop-' || n, 'https://github.test/long/shop-' || n || '.git', now()
       from i, generate_series(1, ${SIZE}) n returning id, full_name)
     insert into spec_project_repositories (id, org_id, project_id, git_repository_id, specs_root, steering_root, created_by, created_at, updated_at)
       select gen_random_uuid(), ${org}, ${at}, r.id, '.nexgile/specs', '.nexgile/steering', ${person}, now() + right(r.full_name, 3)::int * interval '1 millisecond', now() from r`,
  ])
  const last = `long/shop-${SIZE}`
  const client = clientOf(team)

  await test.step('New spec', async () => {
    const dialog = await openNewSpec(page, team, KEY)
    const choice = dialog.getByLabel('Repository', { exact: false }).and(page.locator('select'))
    // all of them, and "none"
    await expect(choice.locator('option')).toHaveCount(SIZE + 1)
    await choice.selectOption({ label: last })
    await dialog.locator('input[type="text"], input:not([type])').first().fill('Pay later')
    await dialog.getByRole('button', { name: /^Create/ }).click()
    await expect(page).toHaveURL(/\/pay-later/)
    const params = { orgId: team.orgId, projectId: project.id }
    const { items: [spec] } = await client.call('specs.specs.list', { params, query: {} })
    const { nextCursor } = await client.call('specs.repositories.list', { params, query: { limit: 100 } })
    const second = await client.call('specs.repositories.list', { params, query: { limit: 100, cursor: nextCursor! } })
    expect(second.items.find((one) => one.id === spec!.repositoryId)?.fullName).toBe(last)
  })

  await test.step('New design document', async () => {
    const begin = page.locator('[data-new-design-doc]').first()
    await openShown(page, team, `${specsPaths.project(team.orgSlug, KEY)}/design?view=text`, begin)
    await begin.click()
    const choice = page.locator('[data-new-design-doc-field="repository"]')
    await expect(choice.locator('option')).toHaveCount(SIZE)
    await choice.selectOption({ label: last })
    await expect(choice.locator('option:checked')).toHaveText(last)
  })
})
