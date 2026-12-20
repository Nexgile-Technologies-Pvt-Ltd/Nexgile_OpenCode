/**
 * WI-2: the planning skills' work item changes, applied from the list the person reviews in the chat. The answer is
 * stored as a turn of Phase planning or Duplicate check stores it (written with the stack's own database login, as the
 * WI-1 test ends an answer), so the test needs no runner and no model:
 *
 * - The answer holds a `work_item_changes` proposal: "Changes 5 work items", one row per item with its key (a link to
 *   it), its title, what happens to it (goes in a phase, leaves its phase, canceled, merged into the item kept) and the
 *   agent's reason, then the note on what Apply changes does. Nothing changes before Apply.
 * - A double click on **Apply changes** applies the plan once: the phases are set, the duplicate and the other item are
 *   canceled, and the merge left one note in each discussion, by Ana. The card says what changed, and still does after
 *   a reload.
 * - A second chat's plan names an item someone edited after the proposal: Apply says that item changed, and nothing of
 *   the plan is applied (the other item keeps its phase). A person whose role became Viewer presses Apply: refused with
 *   why, nothing changed.
 * - By keyboard, a key link and the button are reached with Tab; axe finds nothing serious; at 320 px the list fits.
 */
import type { Page } from '@playwright/test'
import type { AgentChatProposal, WorkItemDetail } from '@nexgile/platform-client'
import { platformScript } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { en } from '../support/session-checks.ts'
import { editorSpec, type EditorSpec } from './support/spec-editor.ts'
import { addProjectMember, clientOf, expect, openShown, reloadShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'

const ANA = 'editor@acme.test'
const VIC = 'member@acme.test'

const chat = (page: Page) => page.locator('[data-agent-chat]')
const lastAnswer = (page: Page) => chat(page).locator('[data-chat-message="agent"]').last()
const proposal = (page: Page) => lastAnswer(page).locator('[data-proposal-kind="work_item_changes"]')

/** Runs SQL with the stack's own database login (`infra/.env.local`, never printed); the ids and texts are this test's own. */
async function systemSql(statements: string[]): Promise<string> {
  const code = [
    'const sql = new Bun.SQL(process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL, { max: 1 })',
    'const out = []',
    `for (const q of ${JSON.stringify(statements)}) out.push(await sql.unsafe(q))`,
    'await sql.close()',
    'console.log(JSON.stringify(out))',
  ].join('\n')
  return platformScript(['-e', code])
}

const literal = (s: string) => `'${s.replace(/'/g, "''")}'`

/** The chat's streaming answer ends `done` with `text` and the proposals the turn stored: the row, then the notification. */
async function finish(chatId: string, text: string, proposals: readonly AgentChatProposal[]): Promise<void> {
  await systemSql([
    `with m as (update spec_agent_chat_messages set status = 'done', text = ${literal(text)}, seq = seq + 1, finished_at = now(), proposals = ${literal(JSON.stringify(proposals))}::jsonb
       where chat_id = ${literal(chatId)} and role = 'agent' and status = 'streaming' returning id, chat_id, seq)
     select pg_notify('agent_chat', chat_id::text || ':' || id::text || ':' || seq::text) from m`,
  ])
}

/** The organisation's shared AI connection, which a question needs (the answers here never reach a model). */
async function shareConnection(team: SpecsTeam, model: Pick<ScriptedModel, 'baseUrl' | 'model'>): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  await client.call('ai.policy.put', {
    params: { orgId: team.orgId },
    body: { expectedVersion: policy.version, allowedModels: policy.allowedModels, allowedMcpServers: policy.allowedMcpServers, defaultPermissionMode: policy.defaultPermissionMode, allowWorkspaceConnections: policy.allowWorkspaceConnections, defaultConnectionSlug: 'scripted' },
  })
}

/** A chat of `email` in the project with one question sent: its answer streams until `finish` ends it. */
async function askedChat(team: SpecsTeam, email: string, target: EditorSpec, text: string): Promise<string> {
  const client = clientOf(team, team.people[email]!)
  const { chat: made } = await client.call('specs.agentChats.create', { params: { orgId: team.orgId, projectId: target.project.id }, body: {} }, { idempotencyKey: crypto.randomUUID() })
  await client.call('specs.agentChats.send', { params: { orgId: team.orgId, chatId: made.id }, body: { text } }, { idempotencyKey: crypto.randomUUID() })
  return made.id
}

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)

type Phase = { id: string; name: string }
type Change = Extract<AgentChatProposal, { kind: 'work_item_changes' }>['changes'][number]

test('WI-2: the list names each change with its reason; a double click applies the plan once with the merge notes; a stale item and a viewer change nothing; keyboard, 320 px', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(240_000)
  const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: VIC, orgRole: 'editor' }])
  await shareConnection(team, model)
  const target = await editorSpec(team, { [ANA]: 'editor', [VIC]: 'editor' }, 'WP')
  const client = clientOf(team)
  const ana = team.people[ANA]!.page
  const askPage = `${specsPaths.project(team.orgSlug, target.project.key)}/ask`

  const phase = async (name: string, startDate: string, targetDate: string): Promise<Phase> => {
    const made = await client.call('specs.phases.create', { params: { orgId: team.orgId, projectId: target.project.id }, body: { name, startDate, targetDate } }, { idempotencyKey: crypto.randomUUID() })
    return { id: made.id, name: made.name }
  }
  const found = await phase('Foundations', day(-5), day(5))
  const core = await phase('Core reading 📚', day(10), day(25))
  const item = async (title: string, phaseId?: string): Promise<WorkItemDetail> =>
    client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: target.project.id }, body: { title, ...(phaseId ? { phaseId } : {}) } }, { idempotencyKey: crypto.randomUUID() })
  const get = (key: string) => client.call('specs.workItems.get', { params: { orgId: team.orgId, key }, query: {} as never })
  const notes = async (key: string) => (await client.call('specs.workItems.comments', { params: { orgId: team.orgId, key }, query: {} as never })).items.map((c) => ({ body: c.body, by: c.authorUserId }))

  const schema = await item('Store the book list', found.id)
  const reader = await item('Read a chapter', core.id)
  await client.call('specs.workItems.addDependency', { params: { orgId: team.orgId, key: reader.key }, body: { waitsFor: schema.key } })
  const streaks = await item('Reading streaks')
  const old = await item('Old idea', core.id)
  const dup = await item('Sign in with email')
  const kept = await item('Email sign-in')
  const extra = await item('Dark mode 🌙')

  const change = async (it: WorkItemDetail, what: Partial<Change>, reason: string): Promise<Change> => ({ item: { id: it.id, key: it.key, title: it.title }, version: (await get(it.key)).version, ...what, reason })
  const plan = (id: string, changes: Change[], summary: string): AgentChatProposal => ({ id, kind: 'work_item_changes', summary, changes, applied: null })

  // the plan: a phase after what it waits for, out of a phase, a merge, a cancel
  const first = await askedChat(team, ANA, target, 'Plan the phases and check for duplicates.')
  await finish(first, 'Here is the plan. Press Apply changes to make it.', [
    plan(
      'p1',
      [
        await change(streaks, { phase: core }, `It waits for ${reader.key}, which is in Core reading.`),
        await change(old, { phase: null }, 'Nobody plans to build it yet.'),
        await change(dup, { cancel: true, duplicateOf: { id: kept.id, key: kept.key, title: kept.title } }, `The same sign-in as ${kept.key} <b>twice</b>.`),
        await change(extra, { cancel: true }, 'Out of scope for this release.'),
      ],
      'Plan the unphased items and merge a duplicate',
    ),
  ])
  // a page load that a runner's network change cut short loads again (openShown, as in CI's run 50561286415)
  await openShown(ana, team, askPage, ana.locator(`[data-chat-item="${first}"]`))
  await ana.locator(`[data-chat-item="${first}"]`).click()
  await expect(proposal(ana)).toBeVisible({ timeout: 30_000 })
  await expect(proposal(ana)).toContainText('Plan the unphased items and merge a duplicate')
  await expect(proposal(ana)).toContainText(en('specs.agent.chat.proposal.itemChanges_other', { count: 4 }))
  const rows = proposal(ana).locator('[data-proposal-change]')
  await expect(rows).toHaveCount(4)
  await expect(rows.nth(0)).toContainText(`${streaks.key} Reading streaks ${en('specs.agent.chat.proposal.itemChangePhase', { phase: 'Core reading 📚' })}`)
  await expect(rows.nth(0).locator('[data-proposal-change-reason]')).toHaveText(`It waits for ${reader.key}, which is in Core reading.`)
  await expect(rows.nth(1).locator('[data-proposal-change-what]')).toHaveText(en('specs.agent.chat.proposal.itemChangeNoPhase'))
  await expect(rows.nth(2).locator('[data-proposal-change-what]')).toHaveText(en('specs.agent.chat.proposal.itemChangeMerge', { key: kept.key, title: kept.title }))
  await expect(rows.nth(3).locator('[data-proposal-change-what]')).toHaveText(en('specs.agent.chat.proposal.itemChangeCancel'))
  // the agent's text is text, never markup
  await expect(rows.nth(2).locator('[data-proposal-change-reason]')).toHaveText(`The same sign-in as ${kept.key} <b>twice</b>.`)
  await expect(proposal(ana).locator('[data-proposal-note]')).toHaveText(
    ['itemChangesNoteBoth', 'itemChangesNoteMerge', 'itemChangesNoteRestore'].map((k) => en(`specs.agent.chat.proposal.${k}`)).join(' '),
  )
  // each key opens its item
  await expect(rows.nth(0).locator('a')).toHaveAttribute('href', `${specsPaths.project(team.orgSlug, target.project.key)}/items/${streaks.key}`)
  // nothing changed before Apply
  expect([(await get(streaks.key)).phaseId, (await get(old.key)).phaseId, (await get(dup.key)).status]).toEqual([null, core.id, 'backlog'])
  await expectNoSeriousViolations(ana)

  // by keyboard: from the last key link, Tab reaches Apply changes
  await rows.nth(3).locator('a').focus()
  await ana.keyboard.press('Tab')
  await expect(proposal(ana).locator('[data-proposal-apply]')).toBeFocused()
  await expect(proposal(ana).locator('[data-proposal-apply]')).toHaveText(en('specs.agent.chat.proposal.applyChanges'))

  // at 320 px the list fits the width, nothing scrolls sideways
  const wide = ana.viewportSize()!
  await ana.setViewportSize({ width: 320, height: 720 })
  // the page lays out at the new width a frame or more later: read until it has (once read at the old width, 1,127 px)
  await expect.poll(async () => {
    const box = await proposal(ana).boundingBox()
    return box ? box.x + box.width : Number.POSITIVE_INFINITY
  }, { message: 'the proposal fits 320 px' }).toBeLessThanOrEqual(320)
  await expect.poll(() => ana.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), { message: 'no sideways scroll' }).toBeLessThanOrEqual(1)
  await expectNoSeriousViolations(ana)
  await ana.setViewportSize(wide)

  // a double click applies the plan once
  await proposal(ana).locator('[data-proposal-apply]').dblclick()
  await expect(proposal(ana).locator('[data-proposal-applied]')).toHaveText(en('specs.agent.chat.proposal.itemsChanged', { keys: [streaks, old, dup, extra].map((i) => i.key).join(', ') }), { timeout: 30_000 })
  await expect(proposal(ana).locator('[data-proposal-apply]')).toHaveCount(0)
  await expect(proposal(ana).locator('[data-proposal-note]')).toHaveCount(0)
  expect((await get(streaks.key)).phaseId).toBe(core.id)
  expect((await get(old.key)).phaseId).toBeNull()
  expect([(await get(dup.key)).status, (await get(extra.key)).status, (await get(kept.key)).status]).toEqual(['canceled', 'canceled', 'backlog'])
  const anaId = userIdOf(team, ANA)
  expect(await notes(dup.key)).toEqual([{ body: `Canceled as a duplicate of ${kept.key}: the work goes on there.`, by: anaId }])
  expect(await notes(kept.key)).toEqual([{ body: `${dup.key} was canceled as a duplicate of this item.`, by: anaId }])
  expect(await notes(extra.key)).toEqual([])
  // a reload keeps what changed
  await reloadShown(ana, team, ana.locator(`[data-chat-item="${first}"]`))
  await ana.locator(`[data-chat-item="${first}"]`).click()
  await expect(proposal(ana).locator('[data-proposal-applied]')).toHaveText(en('specs.agent.chat.proposal.itemsChanged', { keys: [streaks, old, dup, extra].map((i) => i.key).join(', ') }), { timeout: 15_000 })

  // a second plan names an item someone edited after the proposal: nothing of it is applied
  const badges = await item('Reading badges')
  const later = await item('Share a quote')
  const second = await askedChat(team, ANA, target, 'Plan the new items.')
  await finish(second, 'Two more.', [plan('p1', [await change(badges, { phase: core }, 'After streaks.'), await change(later, { phase: found }, 'Small and early.')], 'Plan the new items')])
  await client.call('specs.workItems.update', { params: { orgId: team.orgId, key: later.key }, body: { version: (await get(later.key)).version, priority: 'high' } })
  team.people[ANA]!.consoleGuard.allow(new RegExp(`/agent-chats/${second}/messages/[^/]+/apply`))
  await reloadShown(ana, team, ana.locator(`[data-chat-item="${second}"]`))
  await ana.locator(`[data-chat-item="${second}"]`).click()
  // a plan of phases only says only that
  await expect(proposal(ana).locator('[data-proposal-note]')).toHaveText(en('specs.agent.chat.proposal.itemChangesNotePhases'))
  await proposal(ana).locator('[data-proposal-apply]').click()
  await expect(chat(ana).locator('[data-chat-problem="specs.agent.chat.errors.itemChanged"]')).toHaveText(en('specs.agent.chat.errors.itemChanged', { key: later.key }), { timeout: 15_000 })
  await expect(proposal(ana).locator('[data-proposal-applied]')).toHaveCount(0)
  expect([(await get(badges.key)).phaseId, (await get(later.key)).phaseId]).toEqual([null, null])
  await expectNoSeriousViolations(ana)

  // Vic's role became Viewer after the agent proposed: Apply is refused with why and changes nothing
  const vicChat = await askedChat(team, VIC, target, 'Cancel the duplicate.')
  await finish(vicChat, 'Here it is.', [plan('p1', [await change(badges, { cancel: true }, 'Not for viewers.')], 'Cancel it')])
  await addProjectMember(team, target.project.id, VIC, 'viewer')
  const vic = team.people[VIC]!.page
  team.people[VIC]!.consoleGuard.allow(new RegExp(`/agent-chats/${vicChat}/messages/[^/]+/apply`))
  await openShown(vic, team, askPage, vic.locator(`[data-chat-item="${vicChat}"]`))
  await vic.locator(`[data-chat-item="${vicChat}"]`).click()
  await expect(proposal(vic).locator('[data-proposal-apply]')).toBeVisible({ timeout: 15_000 })
  await proposal(vic).locator('[data-proposal-apply]').click()
  await expect(chat(vic).locator('[data-chat-problem="specs.agent.chat.errors.applyForbidden"]')).toHaveText(en('specs.agent.chat.errors.applyForbidden'), { timeout: 15_000 })
  await expect(proposal(vic).locator('[data-proposal-applied]')).toHaveCount(0)
  expect((await get(badges.key)).status).toBe('backlog')
})
