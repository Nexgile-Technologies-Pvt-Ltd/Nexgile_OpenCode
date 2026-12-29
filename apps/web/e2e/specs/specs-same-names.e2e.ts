/**
 * QAL: two of the same name, on the local stack (a fresh organisation). Two colleagues are called Anna Berg, two features Basket and two
 * projects Storefront. Whoever chooses one sees which is which, in the tree as narrow as it is, behind an `@`, in a list and at 320 pixels; an address
 * stands nowhere; and what is chosen is what was meant.
 */
import { randomUUID } from 'node:crypto'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { openThemeMore } from './support/feedback-page.ts'
import { systemSql } from './support/shared-chats.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, test } from './support/specs-fixtures.ts'
import { newAddress } from './support/specs-guests.ts'

test('two people, two features and two projects of one name: each list says which is which, and the right one is chosen', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  // narrower, the tree beside a document is folded
  await page.setViewportSize({ width: 1440, height: 900 })
  const [first, second] = [newAddress('anna-one'), newAddress('anna-two')]
  const team = await specsTeam(browser, [{ email: first, orgRole: 'editor' }, { email: second, orgRole: 'editor' }])
  for (const email of [first, second]) await clientOf(team, team.people[email]!).call('me.update', { body: { displayName: 'Anna Berg' } })
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Storefront', key: 'SHOP' })
  const other = await createProject(team, { name: 'storefront', key: 'SHOPB' })
  await addProjectMember(team, project.id, first, 'editor')
  await addProjectMember(team, project.id, second, 'commenter')
  const params = { orgId: team.orgId, projectId: project.id }
  for (const [name, title] of [['basket', 'Basket'], ['basket-2', 'Basket'], ['checkout', 'Checkout']] as const) await client.call('specs.projectDocs.create', { params, body: { kind: 'feature', name, title } })
  const base = `/o/${team.orgSlug}/specs/SHOP`
  const row = (name: string) => page.getByRole('treeitem', { name, exact: true })

  await test.step('the tree beside a document: the row shows what differs, its hint and a screen reader have the whole short name', async () => {
    await openShown(page, team, `${base}/features/basket-2`, page.locator('[data-editor-ready="true"]'))
    await expect(row('Basket (basket)')).toHaveText('Basket')
    await expect(row('Basket (basket-2)')).toHaveText('Basket (…-2)')
    await expect(row('Basket (basket-2)')).toHaveAttribute('aria-current', 'page')
    await expect(row('Basket (basket-2)')).toHaveAttribute('title', 'Basket (basket-2)')
    await expect(row('Checkout')).toHaveText('Checkout')
    // what tells them apart is in sight, however narrow the row is
    const end = row('Basket (basket-2)').locator('.tree-name-parts > span').last()
    expect(await end.evaluate((span) => span.scrollWidth <= span.clientWidth + 1 && span.getBoundingClientRect().right <= span.closest('li')!.getBoundingClientRect().right)).toBe(true)
    await row('Basket (basket)').click()
    await expect(page).toHaveURL(`${base}/features/basket`)
  })

  await test.step('`@` in a document: each with its short name, and the link leads to the one that was chosen', async () => {
    await openShown(page, team, `${base}/features/checkout`, page.locator('[data-editor-ready="true"]'))
    await page.locator('[data-editor-ready="true"] p, [data-editor-ready="true"] ~ * p, .ProseMirror p').last().click()
    await page.keyboard.press('End')
    await page.keyboard.type(' @')
    await page.locator('[data-mention-query]').fill('basket')
    const choices = page.locator('[data-mention-choice="document"]')
    await expect(choices.filter({ hasText: 'basket-2' })).toContainText('Basket')
    await expect(choices.filter({ hasText: 'Basket' })).toHaveCount(2)
    await expectNoSeriousViolations(page, { include: '[data-mention-picker]' })
    await choices.filter({ hasText: 'basket-2' }).click()
    await expect(page.getByRole('dialog').getByRole('heading')).toContainText('Basket (basket-2)')
    await page.locator('[data-mention-choice="heading"]').first().click()
    // the link itself, not the button beside it that opens it
    await expect(page.locator('.ProseMirror a[href*="basket-2"]').first()).toHaveText('Basket')
  })

  await test.step('who answers an open point: the two are told apart by their role and the day, and the one that was chosen has it', async () => {
    await openShown(page, team, `${base}/open-points`, page.locator('[data-point-add]').first())
    await page.locator('[data-point-add]').filter({ visible: true }).first().click()
    const owner = page.locator('[data-point-owner-select]')
    const annas = owner.locator('option', { hasText: 'Anna Berg' })
    const role = (name: 'editor' | 'commenter') => new RegExp(`^Anna Berg \\(${en(`specs.members.role.${name}`)}, since [^@]+\\)$`)
    await expect(annas).toHaveText([role('editor'), role('commenter')])
    await owner.selectOption(team.people[second]!.userId)
    await expect(owner.locator('option:checked')).toHaveText(role('commenter'))
    await expectNoSeriousViolations(page, { include: 'dialog[open]' })
    expect(await page.getByRole('dialog').innerText()).not.toContain('@')
    await page.setViewportSize({ width: 320, height: 720 })
    expect(await sideways(page)).toEqual([])
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.keyboard.press('Escape')
  })

  await test.step('a feature for a theme: each by its short name, and that one is kept', async () => {
    const { theme } = await client.call('specs.themes.create', { params, body: { title: 'More in the basket', description: null } })
    await openShown(page, team, `${base}/feedback/themes/${theme.key}`, page.locator('[data-desk-more]'))
    await openThemeMore(page)
    const feature = page.locator('[data-theme-set="feature"]').first()
    await expect(feature.locator('option', { hasText: 'Basket' })).toHaveText(['Basket (basket)', 'Basket (basket-2)'])
    await feature.selectOption({ label: 'Basket (basket-2)' })
    await expect.poll(async () => (await client.call('specs.themes.get', { params: { orgId: team.orgId, themeId: theme.id } })).theme.feature?.name).toBe('basket-2')
  })

  await test.step("the agent's card for new work: which of the two takes it, before and after Create", async () => {
    const [chatId, anna] = [randomUUID(), { id: team.people[first]!.userId, name: 'Anna Berg' }]
    const proposals = [{ id: 'p1', kind: 'work_items', summary: 'Two pieces', specId: null, items: [{ title: 'Keep the basket', assignee: anna }, { title: 'Empty the basket' }], applied: null }]
    await systemSql([
      `insert into spec_agent_chats (id, org_id, project_id, user_id, title) values ('${chatId}', '${team.orgId}', '${project.id}', '${team.owner.userId}', 'Basket')`,
      `insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, seq, proposals, finished_at) values ('${randomUUID()}', '${team.orgId}', '${chatId}', 'agent', 'Two things.', 'done', 1, '${JSON.stringify(proposals)}'::jsonb, now())`,
    ])
    const card = page.locator('[data-chat-proposal="p1"]')
    await openShown(page, team, `${base}/ask?chat=${chatId}`, card)
    const takes = card.locator(`[data-proposal-assignee="${anna.id}"]`)
    const told = new RegExp(`^\\s*\\(for Anna Berg \\(${en('specs.members.role.editor')}, since [^@]+\\)\\)$`)
    await expect(takes).toHaveText(told)
    await card.locator('[data-proposal-apply]').click()
    await expect(card.locator('[data-proposal-apply]')).toHaveCount(0)
    await expect(takes).toHaveText(told)
    const { items } = await client.call('specs.workItems.list', { params, query: { limit: 50 } })
    expect(items.map((i) => [i.title, i.assigneeId]).sort()).toEqual([['Empty the basket', null], ['Keep the basket', anna.id]])
  })

  await test.step('a project to start in: each by its key', async () => {
    await openShown(page, team, `/o/${team.orgSlug}/specs/start`, page.locator('[data-spec-start-project]'))
    const choice = page.locator('[data-spec-start-project]')
    await expect(choice.locator('option', { hasText: /storefront/i })).toHaveText(['Storefront (SHOP)', 'storefront (SHOPB)'], { useInnerText: true })
    await choice.selectOption(other.id)
    await expect(choice.locator('option:checked')).toHaveText('storefront (SHOPB)')
  })
})
