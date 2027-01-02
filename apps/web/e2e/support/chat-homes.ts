/** A workstream that lives in a channel of Slack or Teams (AUT-8, docs/cloud/workstreams-in-chat.md): its place on the page Settings, Chat programs, and its summary. */
import type { Page } from '@playwright/test'
import type { ChatHome } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from './axe.ts'
import { expect, type TestOrg } from './fixtures.ts'
import { en } from './session-checks.ts'
import { asOwner } from './workspace.ts'

/** On the page Chat programs, the workstream gets its channel, whose name the bot has heard of by then; it shows commands and cost. */
export async function letLive(page: Page, org: TestOrg, { workspaceId, name, room, label = `# ${room}`, keep = async () => {} }: {
  workspaceId: string
  /** The workstream's. */
  name: string
  room: string
  /** As the page writes the channel. */
  label?: string
  keep?: (name: string, page: Page) => Promise<void>
}): Promise<void> {
  await expect(async () => {
    await page.goto(`/o/${org.slug}/settings/chat-programs`)
    await expect(page.getByRole('table', { name: en('web.chatPrograms.rooms.title') }).getByRole('row').filter({ hasText: room })).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 60_000 })
  // the channel shows commands, so what a thread asks before it runs one stands there
  await asOwner(org, async (client) => {
    const { items } = await client.call('chatPrograms.rooms', { params: { orgId: org.id }, query: { q: room } })
    await client.call('chatPrograms.updateRoom', { params: { orgId: org.id, roomId: items[0]!.id }, body: { shows: { reports: true, code: true, cost: true }, version: items[0]!.version } })
  })
  await page.locator('[data-chat-home-connect]').click()
  const form = page.locator('[data-settings-dialog="chat-home"]')
  const pick = (what: string) => form.locator(`[data-chat-home-pick="${what}"]`).getByRole('combobox')
  await expect(pick('workspace')).toHaveValue(workspaceId)
  await pick('workstream').selectOption({ label: name }, { timeout: 60_000 })
  await pick('room').selectOption({ label })
  await expectNoSeriousViolations(page)
  await keep('connect', page)
  await form.locator('[data-chat-home-save]').click()
  await expect(form).toBeHidden({ timeout: 60_000 })
  const home = page.locator(`[data-chat-home="${name}"]`)
  await expect(home.locator('[data-chat-home-line]')).toContainText('report on Mondays at 9:00')
  await expect(home).toHaveAttribute('data-held', '')
  await keep('connected', page)
}
export const homeOf = (org: TestOrg): Promise<ChatHome> => asOwner(org, async (client) => (await client.call('chatPrograms.homes', { params: { orgId: org.id } })).items[0]!)
/** Its summary comes in about a minute. */
export async function summaryIsNear(org: TestOrg): Promise<void> {
  const { id, version } = await homeOf(org)
  const at = new Date(Date.now() + 75_000).toISOString().slice(11, 16)
  await asOwner(org, (client) => client.call('chatPrograms.updateHome', { params: { orgId: org.id, homeId: id }, body: { every: 'day', at, timeZone: 'UTC', version } }))
}
