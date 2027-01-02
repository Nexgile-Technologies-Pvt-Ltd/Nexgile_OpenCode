/**
 * A coding agent changed the work items of a project without anybody's press, and the team wants yesterday back (#1865), on the local stack:
 * the agent is a client of the Specs MCP server with a person's token, as Claude Code is. Every field and every refusal is in
 * `platform-api/src/specs/work-items/__tests__/program-work.integration.ts`.
 *
 * - The agent changes four items and makes one; a colleague has changed one of them since. The page **What happened** has one button for all of
 *   it. The dialog names each item, what goes back and what stays and why; Escape changes nothing. One press by keyboard gives the texts, the
 *   titles, the priorities and the status back; the agent's own item is gone; the colleague's change stays. The page says so, after a reload too.
 * - What the agent does while the dialog is open stays and is offered on its own; a double click asks once; an answer that fails says so, and
 *   the next press works. The filter **Who did it** shows the coding agent alone.
 * - A Viewer sees the history without the button. axe with the dialog; 320 px without a sideways scroll.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { Page } from '@playwright/test'
import type { WorkItemDetail } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { stack } from '../support/stack.ts'
import { addProjectMember, apiTokenOf, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDDIE = 'eddie@program-work.test'
const MIA = 'mia@program-work.test'
const VICTOR = 'victor@program-work.test'
const TITLES = ['Sign in with a link', 'Show the basket', 'Pay by card', 'Send the receipt']

const button = (page: Page) => page.locator('[data-program-work-take]')
const dialog = (page: Page) => page.locator('dialog[data-settings-dialog="take-back-work"]')
const goes = (page: Page) => dialog(page).locator('[data-program-work="back"] li')
const stays = (page: Page) => dialog(page).locator('[data-program-work="stay"] li')
const confirm = (page: Page) => dialog(page).locator('[data-program-work-confirm]')
const said = (page: Page) => page.locator('[data-program-work-done]')
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

async function shop(team: SpecsTeam) {
  const project = await createProject(team, { name: 'Web shop', key: 'SHOP' })
  for (const [email, role] of [[EDDIE, 'editor'], [MIA, 'editor'], [VICTOR, 'viewer']] as const) if (team.people[email]) await addProjectMember(team, project.id, email, role)
  const client = clientOf(team)
  const org = { orgId: team.orgId }
  for (const title of TITLES) {
    await client.call('specs.workItems.create', { params: { ...org, projectId: project.id }, body: { title, status: 'ready', priority: 'low', description: { purpose: `Why: ${title}`, acceptance: ['It works on a phone.'] } } })
  }
  const get = (key: string): Promise<WorkItemDetail> => client.call('specs.workItems.get', { params: { ...org, key } })
  return {
    team, client, get,
    path: `${specsPaths.project(team.orgSlug, 'SHOP')}/history`,
    keys: async () => (await client.call('specs.workItems.list', { params: { ...org, projectId: project.id }, query: { limit: 100 } as never })).items.map((i) => i.key).sort(),
    change: async (who: string, key: string, body: Record<string, unknown>) =>
      clientOf(team, team.people[who]).call('specs.workItems.update', { params: { ...org, key }, body: { version: (await get(key)).version, ...body } }),
    /** What an item says, as far as the agent changes it. */
    facts: async (key: string) => {
      const { title, priority, status, description, labels, assigneeId } = await get(key)
      return { title, priority, status, purpose: description.purpose, acceptance: description.acceptance, labels: labels.map((l) => l.name), assigneeId }
    },
  }
}

/** The person's coding agent, signed in with their token. */
async function codingAgent(team: SpecsTeam, email: string) {
  const token = await apiTokenOf(team, email, ['specs:read', 'specs:write'])
  const agent = new Client({ name: 'claude-code', version: '2.1.0' })
  await agent.connect(new StreamableHTTPClientTransport(new URL('/mcp', stack.web), { requestInit: { headers: { authorization: `Bearer ${token}` } } }))
  return {
    close: () => agent.close(),
    call: async (name: string, args: Record<string, unknown>) => {
      const { isError, content } = (await agent.callTool({ name, arguments: { organisation: team.orgSlug, ...args } })) as { isError?: boolean; content: Array<{ text?: string }> }
      expect(isError ?? false, content.map((part) => part.text ?? '').join('\n')).toBe(false)
    },
  }
}

test('what a coding agent changed on five items goes back with one press; what a colleague changed since stays and is named', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }, { email: VICTOR, orgRole: 'viewer' }])
  const all = await shop(team)
  const before = await Promise.all([1, 2, 3, 4].map((n) => all.facts(`SHOP-${n}`)))
  const agent = await codingAgent(team, EDDIE)
  try {
    for (const n of [1, 2, 3, 4]) await agent.call('update_work_item', { item: `SHOP-${n}`, title: `Reworded ${n}`, priority: 'urgent', purpose: 'All of it is payments.', acceptance: ['Everything works.'], labels: ['agent'] })
    await agent.call('update_work_item_status', { item: 'SHOP-1', status: 'in_progress' })
    await agent.call('create_work_item', { project: 'SHOP', title: 'Rewrite the shop' })
  } finally {
    await agent.close()
  }
  expect(await all.keys()).toEqual(['SHOP-1', 'SHOP-2', 'SHOP-3', 'SHOP-4', 'SHOP-5'])
  await all.change(MIA, 'SHOP-2', { priority: 'high' })

  // Who may only read has the lines and no button
  const victor = team.people[VICTOR]!.page
  await openShown(victor, team, all.path, victor.locator('[data-history-entry]').first())
  await expect(button(victor)).toHaveCount(0)

  const page = team.people[EDDIE]!.page
  await openShown(page, team, all.path, button(page))
  await expect(button(page)).toHaveCount(1)
  await button(page).focus()
  await page.keyboard.press('Enter')
  await expect(goes(page)).toHaveCount(5)
  await expect(stays(page)).toHaveCount(0)
  await expect(dialog(page)).toContainText('A coding agent worked for')
  await expect(goes(page).nth(0)).toContainText('SHOP-1 Reworded 1')
  await expect(goes(page).nth(0)).toContainText('Again as before: Title, Priority, Assignee, Labels, Purpose, Acceptance, and Status')
  await expect(goes(page).nth(1)).toContainText('Stays: Priority. Somebody has changed it since.')
  await expect(goes(page).nth(4)).toContainText('The program made it: it is deleted.')
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 320, height: 640 })
  await expect.poll(() => sideways(page)).toBeLessThanOrEqual(0)
  await expect(confirm(page)).toBeInViewport()
  await page.setViewportSize({ width: 1440, height: 900 })

  // Looking changes nothing, and the keyboard is back where it was
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(button(page)).toBeFocused()
  expect((await all.facts('SHOP-3')).title).toBe('Reworded 3')

  await page.keyboard.press('Enter')
  await expect(confirm(page)).toBeEnabled()
  await confirm(page).focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(said(page)).toHaveText('5 work items are as they were before. Some fields stay as they are.')
  await expect(page.locator('[data-program-work-taken]')).toHaveCount(1)
  await expect(button(page)).toHaveCount(0)
  await expect(page.locator('[data-activity-verb="specs.work_items.taken_back"]')).toHaveCount(1)
  expect(await Promise.all([1, 2, 3, 4].map((n) => all.facts(`SHOP-${n}`)))).toEqual(before.map((facts, i) => (i === 1 ? { ...facts, priority: 'high' } : facts)))
  expect(await all.keys()).toEqual(['SHOP-1', 'SHOP-2', 'SHOP-3', 'SHOP-4'])

  await reloadShown(page, team, page.locator('[data-program-work-taken]'))
  await expect(button(page)).toHaveCount(0)
  await expect(said(page)).toHaveText('')
  // everybody else's page says it without a reload, and brings the line with a press
  await victor.locator('[data-history-new]').click()
  await expect(victor.locator('[data-activity-verb="specs.work_items.taken_back"]')).toHaveCount(1)
})

test('what the agent does while somebody reads stays and is offered on its own; an answer that fails is said, and pressing again works', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const all = await shop(team)
  const page = team.people[EDDIE]!.page
  team.people[EDDIE]!.consoleGuard.allow(/status of 503/)
  const agent = await codingAgent(team, EDDIE)
  try {
    await agent.call('update_work_item', { item: 'SHOP-1', priority: 'urgent' })
    await agent.call('update_work_item', { item: 'SHOP-2', priority: 'urgent' })
    await openShown(page, team, `${all.path}?by=mcp`, button(page))
    await expect(page.locator('[data-history-filter="by"]')).toHaveValue('mcp')
    // the coding agent's lines alone: the four items were made by a person
    await expect(page.locator('[data-history-entry]')).toHaveCount(2)
    await button(page).click()
    await expect(goes(page)).toHaveCount(2)
    await agent.call('update_work_item', { item: 'SHOP-3', priority: 'urgent' })
    await agent.call('update_work_item', { item: 'SHOP-2', title: 'Later' })

    let asked = 0
    await page.route('**/program-work/*/take-back', async (route) => {
      asked++
      if (asked === 1) return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'Not now.', requestId: 'x' } }) })
      return route.continue()
    })
    await confirm(page).click()
    await expect(dialog(page).getByRole('alert')).toBeVisible()
    expect((await all.facts('SHOP-1')).priority).toBe('urgent')
    await confirm(page).dblclick()
    await expect(dialog(page)).toHaveCount(0)
    await expect(said(page)).toHaveText('2 work items are as they were before.')
    expect(asked).toBe(2)
    expect([await all.facts('SHOP-1'), await all.facts('SHOP-2'), await all.facts('SHOP-3')].map((f) => [f.priority, f.title])).toEqual([['low', TITLES[0]], ['low', 'Later'], ['urgent', TITLES[2]]])
  } finally {
    await agent.close()
  }
  // what came later has its own button, and what is as before is not named again
  await expect(button(page)).toHaveCount(1)
  await button(page).click()
  await expect(said(page)).toHaveText('')
  await expect(goes(page)).toHaveText([/^SHOP-2 Later/, /^SHOP-3 Pay by card/])
  await confirm(page).click()
  await expect(said(page)).toHaveText('2 work items are as they were before.')
  expect(await all.facts('SHOP-2')).toMatchObject({ title: TITLES[1], priority: 'low' })
  await expect(page.locator('[data-program-work-take], [data-program-work-taken]')).toHaveCount(1)
})
