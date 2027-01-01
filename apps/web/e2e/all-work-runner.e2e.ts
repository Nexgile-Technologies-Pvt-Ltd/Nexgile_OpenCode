/**
 * The list of all work (CLI-8, docs/cloud/all-work.md) with two real workspace containers (`NEXGILE_DEV_RUNNERS=provider`; skipped without them). The
 * page in all its states is `all-work.e2e.ts`.
 *
 * - A thread in one workspace asks something, a chat in the other one wants to run a command. Both are on the page a moment later, and nobody
 *   opened a workspace. One key goes from the one to the other, and both are answered there.
 * - The workspace of the thread sleeps by then: looking at the list does not wake it, the answer does, and the thread goes on with its words.
 * - The command runs once, although it was approved twice, and its workspace never heard of the page.
 */
import type { Page } from '@playwright/test'
import { offeredToolName } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { onlyOf } from './support/all-work.ts'
import { bash, inContainer, ownersDoor, plays, report, turnDoors } from './support/door.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { freshOwner } from './support/notifications.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, hasTools } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { asOwner, createAndOpen, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const LONG = 120_000
const row = (page: Page, title: string) => page.getByTestId('all-work-row').filter({ hasText: title })
const card = (page: Page) => page.getByTestId('all-work-card').filter({ visible: true })
const words = (page: Page) => page.locator('[contenteditable="true"], textarea').filter({ visible: true }).last()
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
/** What the command of the chat wrote, in the workspace's own checkout. */
const renamed = (workspaceId: string) => inContainer(workspaceId, 'find /data -name renamed-by-the-chat.txt -type f -exec cat {} + 2>/dev/null; true')
const stateOf = (org: TestOrg, workspaceId: string) => asOwner(org, async client => (await client.call('workspaces.get', { params: { orgId: org.id, workspaceId } })).workspace.state)

// the list has the work of every organisation of a person: with the shared owner, also that of the tests beside this one
test.use({ orgOwner: freshOwner('all-work') })

test.describe('the list of all work with real workspaces', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.afterEach(async ({ org }) => {
    await deleteWorkspaces(org)
    await setFlag('cloud.handoff', '--remove-allow-org', org.slug)
  })

  test('a thread asks here and a chat there: both are answered from the list, and only the answer wakes a workspace @slow', async ({ page, org, fakeGithub, scriptedModel }) => {
    await onlyOf(page, org)
    test.setTimeout(600_000)
    const thread = plays((body, done, text) => {
      if (done === 0) {
        const question = { text: 'Shall the old exports be made again?', suggestions: ['No, only new ones', 'Yes'] }
        return { toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: { outcome: 'blocked', summary: 'The new exports have the right zone.', did: 'Repaired the zone.', waits_on: 'What happens to the old ones.', question } }] }
      }
      return report(body, text.includes('Only those of this year') ? 'Made those of this year again.' : 'Did not hear the answer.')
    })
    const model = await scriptedModel((body) => {
      // Auto's reviewer does not decide, so the command goes to the person
      if (askedBy(body) === 'reviewer') return { content: 'I cannot tell.' }
      if (askedBy(body) !== 'chat' || !hasTools(body)) return thread(body)
      return JSON.stringify(body).includes('"role":"tool"') ? { content: 'The fields have their new names.' } : bash(body, 'echo renamed >> renamed-by-the-chat.txt')
    }, { reply: 'Ready.' })
    await setFlag('cloud.handoff', '--allow-org', org.slug)
    const { workspace: shop, installed } = await createReadyWorkspace(page, org, { fakeGithub, model }, { name: 'shop-demo' })
    const { workspace: till } = await createAndOpen(page, org, { model }, { name: 'till', repositoryIds: installed.repositories.map(({ id }) => id) })

    // The chat, in the workspace that stays awake
    await page.goto(`/o/${org.slug}/agents/w/${till.id}?route=allSessions`)
    await page.getByRole('button', { name: /^New/ }).filter({ visible: true }).first().click()
    await words(page).fill('Rename the invoice fields.')
    await words(page).press('Enter')
    await expect(page.getByText('echo renamed').filter({ visible: true }).first()).toBeVisible({ timeout: LONG })

    // The thread, started from outside, so that no page of its workspace is open
    await turnDoors(org, true)
    const started = await ownersDoor(org).start({ key: 'all-work', repository: installed.repositories[0]!.fullName, workspaceId: shop.id, title: 'Export in the zone of the shop', task: 'Repair the zone of the export.' })
    await page.goto(`/o/${org.slug}/agents/work`)
    await expect(row(page, 'Export in the zone of the shop')).toContainText('Shall the old exports be made again?', { timeout: LONG })
    const chat = page.locator(`[data-work-row^="cloud/${till.id}/chat/"]`)
    await expect(chat).toContainText('May it run echo renamed >> renamed-by-the-chat.txt?')
    await expect(page.getByTestId('all-work-chip-waits')).toHaveText(/2$/)

    // The workspace of the thread goes to sleep. Its question stays, and the page does not wake it
    await asOwner(org, client => client.call('workspaces.stop', { params: { orgId: org.id, workspaceId: shop.id } }))
    await expect.poll(() => stateOf(org, shop.id), { timeout: LONG }).toBe('stopped')
    await page.reload()
    await expect(row(page, 'Export in the zone of the shop')).toBeVisible()
    await row(page, 'Export in the zone of the shop').click()
    await expect(card(page)).toContainText('The new exports have the right zone.')
    await expect(card(page)).toContainText(en('allWork.ask.asleep'))
    await page.getByTestId('all-work-find').fill('zone')
    await expect(page.getByTestId('all-work-row')).toHaveCount(1)
    await page.getByTestId('all-work-find').fill('')
    await shot(page, 'real')
    expect(await stateOf(org, shop.id)).toBe('stopped')

    // One key, twice
    for (const _ of [1, 2]) {
      await page.keyboard.press('Control+j')
      await expect(card(page).locator('[data-first-answer]')).toBeFocused()
      if (await card(page).getByTestId('all-work-approve').count()) await page.keyboard.press('Enter')
      else {
        await card(page).getByTestId('all-work-words').fill('Only those of this year')
        await card(page).getByTestId('all-work-send').press('Enter')
      }
      await expect(card(page).getByTestId('all-work-answered')).toHaveText(new RegExp(`^(${en('allWork.answered.taken')}|${en('allWork.answered.got')})$`), { timeout: LONG })
    }
    await expect(page.getByTestId('all-work-chip-waits')).toHaveText(/0$/)
    await expect(chat).toHaveAttribute('data-state', 'finished', { timeout: LONG })
    await expect(row(page, 'Export in the zone of the shop')).toHaveAttribute('data-state', 'finished', { timeout: LONG })
    await row(page, 'Export in the zone of the shop').click()
    await expect(card(page)).toContainText('Made those of this year again.')
    expect(await stateOf(org, shop.id)).toBe('running')
    expect(renamed(till.id)).toBe('renamed\n')

    // The same answer once more, as from a second tab that did not hear of it: it is over, and nothing runs again
    const key = (await chat.getAttribute('data-work-row'))!.split('/')
    const again = await platformClient(page.request).call('allWork.answer', { params: { orgId: org.id, workspaceId: till.id }, body: { kind: 'chat', id: key[3]!, askId: 'long-gone', answer: { isAllowed: true } } })
    expect(again.result).toBe('over')
    expect(renamed(till.id)).toBe('renamed\n')

    // The chat opens in its workspace
    await chat.press('Enter')
    await expect(page.getByText('The fields have their new names.').filter({ visible: true }).first()).toBeVisible({ timeout: LONG })
    expect(started.workspace.id).toBe(shop.id)
  })
})
