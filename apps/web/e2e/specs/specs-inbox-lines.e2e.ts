/**
 * QAL-1, what arrives in the inbox, in the web app on the local stack (a fresh organisation, SPC-16's `specsTeam`).
 *
 * - The Owner gives Eddie five items in one go: one line, which names the first by its title and says how many more, and which
 *   opens his own work. One more by itself: its line says the title that it has now.
 * - He opens that one from a link, not from the inbox: its notice is read. What comes while the page is on his screen is not.
 * - Somebody names him in a comment: with the document open the notice stays, with the thread open it is read.
 */
import { commentMention, type NotificationItem } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { holds } from '../support/waits.ts'
import { en } from '../support/session-checks.ts'
import { seedDocument } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openInbox, openShown, openSpec, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'

const EDDIE = 'editor@acme.test'
const KEY = 'BOX'
const TITLES = ['Keep the basket', 'Send the voucher', 'Print the label', 'Weigh the parcel', 'Refund the shipping']

const unread = async (team: SpecsTeam, type: string): Promise<NotificationItem[]> =>
  (await clientOf(team, team.people[EDDIE]!).call('me.notifications.list', { query: { orgId: team.orgId, limit: 50, unreadOnly: 'true' } })).items.filter((n: NotificationItem) => n.type === type)

test('QAL-1: one line for many items, by their names; a notice is read once its page was opened', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Box', key: KEY })
  await addProjectMember(team, project.id, EDDIE, 'editor')
  const [client, eddie] = [clientOf(team), team.people[EDDIE]!.page]
  const params = { orgId: team.orgId, projectId: project.id }
  const items: Array<{ key: string; version: number }> = []
  for (const title of TITLES) items.push(await client.call('specs.workItems.create', { params, body: { title } }))
  await client.call('specs.workItems.bulk', { params, body: { items: items.map(({ key, version }) => ({ key, version })), set: { assignee: userIdOf(team, EDDIE) } } })
  const alone = await client.call('specs.workItems.create', { params, body: { title: 'Open the crate', assigneeId: userIdOf(team, EDDIE) } })
  await client.call('specs.workItems.update', { params: { orgId: team.orgId, key: alone.key }, body: { version: alone.version, title: 'Open the crate by hand' } })

  await openInbox(eddie, team)
  const rows = eddie.locator('[data-inbox-item]')
  const line = (key: string) => rows.filter({ has: eddie.locator('[data-inbox-subject]').filter({ hasText: key }) })
  await expect(line(alone.key).locator('[data-inbox-subject]')).toHaveText(`${alone.key} · Open the crate by hand`)
  await expect(rows.filter({ hasText: en('web.notifications.inbox.many.assigned') })).toHaveCount(1)
  await expect(line(items[0]!.key).locator('[data-inbox-subject]')).toHaveText(en('web.notifications.inbox.andMore', { subject: `${items[0]!.key} · ${TITLES[0]}`, count: 4 }))
  await expectNoSeriousViolations(eddie)
  await line(items[0]!.key).locator('[data-inbox-link]').click()
  await expect(eddie).toHaveURL(new RegExp(`${specsPaths.project(team.orgSlug, KEY)}/items\\?`))
  for (const title of [...TITLES, 'Open the crate by hand']) await expect(eddie.getByRole('link', { name: title }).first()).toBeVisible()
  await expect.poll(async () => (await unread(team, 'specs.work_item.assigned')).map((n) => n.payload.itemKey)).toEqual([alone.key])

  // the item from a link that somebody sent
  await openShown(eddie, team, specsPaths.item(team.orgSlug, KEY, alone.key), eddie.locator(`[data-work-item="${alone.key}"]`))
  await expect.poll(async () => (await unread(team, 'specs.work_item.assigned')).length, { timeout: 15_000 }).toBe(0)
  // the page is in front of him, and he may have gone for a coffee
  const { version } = await client.call('specs.workItems.get', { params: { orgId: team.orgId, key: alone.key }, query: {} })
  await client.call('specs.workItems.update', { params: { orgId: team.orgId, key: alone.key }, body: { version, status: 'blocked', blockedReason: 'The crowbar is lent out' } })
  await expect.poll(async () => (await unread(team, 'specs.work_item.blocked')).length, { timeout: 15_000 }).toBe(1)
  await holds(async () => (await unread(team, 'specs.work_item.blocked')).length, 1, 4_000, 'the notice that came while its page was open')

  // a comment
  const spec = await createSpec(team, project.id, { name: 'Crates', type: 'feature' })
  const requirements = spec.documents.find((d) => d.kind === 'requirements')!.id
  await seedDocument(team, requirements, '# Requirements Document\n\n## Introduction\n\nA crate comes back within a month.\n')
  const thread = await client.call('specs.comments.createThread', { params: { orgId: team.orgId, documentId: requirements }, body: { anchor: { type: 'document' }, body: `How long is a month, ${commentMention(userIdOf(team, EDDIE), 'Eddie Editor')}?` } })
  await expect.poll(async () => (await unread(team, 'specs.comment.mentioned')).length, { timeout: 15_000 }).toBe(1)
  await openSpec(eddie, team, KEY, spec.slug, 'requirements')
  await expect(eddie.locator(`[data-comment-thread-item="${thread.id}"]`)).toBeVisible()
  await holds(async () => (await unread(team, 'specs.comment.mentioned')).length, 1, 3_000, 'the notice about a thread that nobody opened')
  await eddie.locator(`[data-comment-thread-item="${thread.id}"]`).getByRole('button').first().click()
  await expect(eddie.locator(`[data-comment-thread-view="${thread.id}"]`)).toBeVisible()
  await expect.poll(async () => (await unread(team, 'specs.comment.mentioned')).length, { timeout: 15_000 }).toBe(0)
})
