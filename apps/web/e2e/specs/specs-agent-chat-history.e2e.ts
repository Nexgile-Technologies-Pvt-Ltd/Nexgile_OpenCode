/**
 * AGT-5 (#653): a person's Ask the agent history, on the local stack. No runner container is needed: the questions are
 * sent through the platform, and an answer is ended here the way a finished turn ends it (its row, then the
 * `agent_chat` notification the event streams listen to, through the stack's own database login), or canceled, or
 * left to stream.
 *
 * - The project's Agent page groups Ana's chats: Today, Yesterday and an earlier day (dates moved back in the stack's
 *   database), with the unread mark on the chat whose answer finished. Opening it reads it, and a reload says so too.
 *   An answer that is being written carries the working mark; when it finishes while she reads another chat, its row
 *   turns unread within seconds (the list is read again while another chat's answer is written).
 * - The chat menu by keyboard (Enter opens it on its first item, the arrows move, Escape gives the focus back). Pin
 *   moves the chat to Pinned (a request that fails says so, changes nothing, and the next action takes its sentence
 *   away); Rename… refuses an empty name and one over 200 characters, and saves one with emoji and
 *   CJK; Archive hides the chat until Show archived, where it says Archived and Unarchive brings it back. All of it
 *   stays after a reload.
 * - Download saves `<title>.md` with every message in order.
 * - The drawer's tabs: the chats opened there are tabs, with their marks, kept after a reload; × closes one and opens
 *   the one beside it.
 * - The Viewer never sees Ana's chats, and pins her own. With the kill switch (`specs.agent_chat` off for the
 *   organisation), the history still works (rename, pin, archive, download) and only asking is refused.
 * - axe on the list with a menu open and on the Rename dialog; at 320 px the list and its menu fit without a sideways
 *   scroll.
 */
import { readFileSync } from 'node:fs'
import type { Locator, Page } from '@playwright/test'
import type { AgentChat } from '@nexgile/platform-client'
import { platformScript, setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { en } from '../support/session-checks.ts'
import { editorSpec, type EditorSpec } from './support/spec-editor.ts'
import { clientOf, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const ANA = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'

const chatPage = (page: Page) => page.locator('[data-agent-chat]')
const row = (scope: Page | Locator, id: string) => scope.locator(`[data-chat-row="${id}"]`)
const item = (scope: Page | Locator, id: string) => scope.locator(`[data-chat-item="${id}"]`)
const group = (scope: Page | Locator, key: string) => scope.locator(`[data-chat-group="${key}"]`)
const menuButton = (scope: Page | Locator, id: string) => row(scope, id).locator(`[data-chat-menu-button="${id}"]`)
const menu = (page: Page, id: string) => page.locator(`[data-chat-menu="${id}"]`)
const menuItem = (page: Page, id: string, key: string) => menu(page, id).locator(`[data-chat-menu-item="${key}"]`)
const drawer = (page: Page) => page.locator('[data-agent-drawer]')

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

/** The chat's streaming answer ends `done` with `text`, as `finishTurn` ends it: the row, then the notification. */
async function finishAnswer(chatId: string, text: string): Promise<void> {
  await systemSql([
    `with m as (update spec_agent_chat_messages set status = 'done', text = ${literal(text)}, seq = seq + 1, finished_at = now()
       where chat_id = ${literal(chatId)} and role = 'agent' and status = 'streaming' returning id, chat_id, seq)
     select pg_notify('agent_chat', chat_id::text || ':' || id::text || ':' || seq::text) from m`,
  ])
}

/** Moves the chat and its messages `days` back (the list groups by the chat's last change). */
async function moveBack(chatId: string, days: number): Promise<void> {
  await systemSql([
    `update spec_agent_chat_messages set created_at = created_at - interval '${days} days', finished_at = finished_at - interval '${days} days' where chat_id = ${literal(chatId)}`,
    `update spec_agent_chats set created_at = created_at - interval '${days} days', updated_at = updated_at - interval '${days} days', last_read_at = last_read_at - interval '${days} days' where id = ${literal(chatId)}`,
  ])
}

interface Started {
  chat: AgentChat
  answerId: string
}

/** A chat of `email` with one question (its answer streams until it is ended). */
async function startChat(team: SpecsTeam, email: string, projectId: string, question: string): Promise<Started> {
  const client = clientOf(team, team.people[email]!)
  const { chat } = await client.call('specs.agentChats.create', { params: { orgId: team.orgId, projectId }, body: {} }, { idempotencyKey: crypto.randomUUID() })
  const sent = await client.call('specs.agentChats.send', { params: { orgId: team.orgId, chatId: chat.id }, body: { text: question } }, { idempotencyKey: crypto.randomUUID() })
  return { chat: { ...chat, title: question }, answerId: sent.answer.id }
}

async function cancelAnswer(team: SpecsTeam, email: string, chatId: string): Promise<void> {
  await clientOf(team, team.people[email]!).call('specs.agentChats.cancel', { params: { orgId: team.orgId, chatId } })
}

async function listOf(team: SpecsTeam, email: string, projectId: string, archived: 'exclude' | 'include' = 'exclude'): Promise<AgentChat[]> {
  return (await clientOf(team, team.people[email]!).call('specs.agentChats.list', { params: { orgId: team.orgId, projectId }, query: { archived } })).items
}

/** Opens the chat's menu by keyboard: the focus lands on its first item. */
async function openMenu(page: Page, scope: Page | Locator, id: string): Promise<void> {
  await menuButton(scope, id).focus()
  await page.keyboard.press('Enter')
  await expect(menu(page, id)).toBeVisible()
  await expect(menuItem(page, id, 'rename')).toBeFocused()
}

/** Chooses `key` in the chat's menu by keyboard (arrows from the first item, then Enter). */
async function choose(page: Page, scope: Page | Locator, id: string, key: string): Promise<void> {
  await openMenu(page, scope, id)
  const keys = await menu(page, id).locator('[data-chat-menu-item]').evaluateAll((els) => els.map((e) => e.getAttribute('data-chat-menu-item')))
  const at = keys.indexOf(key)
  expect(at, `${key} in the menu (${keys.join(', ')})`).toBeGreaterThanOrEqual(0)
  for (let i = 0; i < at; i++) await page.keyboard.press('ArrowDown')
  await expect(menuItem(page, id, key)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(menu(page, id)).toHaveCount(0)
}

async function noSidewaysScroll(page: Page): Promise<void> {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(wide, 'no sideways scroll').toBeLessThanOrEqual(1)
}

/** A key the scripted model accepts; nothing secret about it. */
const TEST_MODEL_KEY = 'e2e-fake-model-key'

/** The organisation's shared AI connection, which a question needs (the answers here never reach it). */
async function shareConnection(team: SpecsTeam, model: Pick<ScriptedModel, 'baseUrl' | 'model'>): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: TEST_MODEL_KEY, workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  await client.call('ai.policy.put', {
    params: { orgId: team.orgId },
    body: {
      expectedVersion: policy.version,
      allowedModels: policy.allowedModels,
      allowedMcpServers: policy.allowedMcpServers,
      defaultPermissionMode: policy.defaultPermissionMode,
      allowWorkspaceConnections: policy.allowWorkspaceConnections,
      defaultConnectionSlug: 'scripted',
    },
  })
}

async function setUp(team: SpecsTeam, model: ScriptedModel, key: string): Promise<EditorSpec> {
  await shareConnection(team, model)
  return editorSpec(team, Object.fromEntries(Object.keys(team.people).map((email) => [email, email === VIEWER ? 'viewer' : 'editor'])), key)
}

test.describe('a person’s chat history (AGT-5)', () => {
  test('grouped by day with the working and unread marks; the menu by keyboard pins, renames, archives and downloads; all of it after a reload', async ({ browser, specsTeam, scriptedModel }) => {
    test.setTimeout(240_000)
    const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
    const target = await setUp(team, model, 'CH')
    const projectId = target.project.id
    const page = team.people[ANA]!.page
    await page.setViewportSize({ width: 1280, height: 900 })

    // four chats: one answered today (unread), one canceled yesterday, one canceled four days ago, one still streaming
    const answered = await startChat(team, ANA, projectId, 'How long is the lockout?')
    await finishAnswer(answered.chat.id, 'Ten minutes after five failed sign-ins.')
    const yesterday = await startChat(team, ANA, projectId, 'Who owns sign-in?')
    await cancelAnswer(team, ANA, yesterday.chat.id)
    await moveBack(yesterday.chat.id, 1)
    const older = await startChat(team, ANA, projectId, 'What did the review say?')
    await cancelAnswer(team, ANA, older.chat.id)
    await moveBack(older.chat.id, 4)
    const working = await startChat(team, ANA, projectId, 'Draft the release notes')

    await page.goto(`${specsPaths.project(team.orgSlug, target.project.key)}/ask`)
    const list = chatPage(page).locator('[data-chat-list]')
    await expect(item(list, answered.chat.id)).toBeVisible({ timeout: 15_000 })
    // Today holds the two of today (the latest first), then Yesterday, then the day four days ago
    await expect(list.locator('[data-chat-group]')).toHaveCount(3)
    expect(await list.locator('[data-chat-group]').evaluateAll((els) => els.map((e) => e.getAttribute('data-chat-group')))).toEqual(['today', 'yesterday', 'day'])
    await expect(group(list, 'today').locator('h3')).toHaveText(en('specs.agent.chat.history.today'))
    await expect(group(list, 'yesterday').locator('h3')).toHaveText(en('specs.agent.chat.history.yesterday'))
    await expect(group(list, 'today').locator('[data-chat-item]')).toHaveCount(2)
    await expect(row(group(list, 'yesterday'), yesterday.chat.id)).toBeVisible()
    await expect(row(group(list, 'day'), older.chat.id)).toBeVisible()
    // the marks: unread on the answered one (bold, with its words for screen readers), working on the streaming one
    await expect(item(list, answered.chat.id).locator('[data-chat-unread]')).toHaveText(en('specs.agent.chat.marks.unread'))
    await expect(item(list, working.chat.id).locator('[data-chat-working]')).toHaveText(en('specs.agent.chat.marks.working'))
    await expect(item(list, yesterday.chat.id).locator('[data-chat-mark]')).toHaveCount(0)

    // opening the unread chat reads it; a reload says so too (the platform's mark)
    await item(list, answered.chat.id).click()
    await expect(chatPage(page).locator('[data-chat-message="agent"]').last()).toContainText('Ten minutes after five failed sign-ins.')
    await expect(item(list, answered.chat.id).locator('[data-chat-mark]')).toHaveCount(0)
    await expect.poll(async () => (await listOf(team, ANA, projectId)).find((c) => c.id === answered.chat.id)?.unread).toBe(false)

    // the working chat's answer finishes while Ana reads another chat: unread at once
    await finishAnswer(working.chat.id, 'Here are the notes.')
    await expect(item(list, working.chat.id).locator('[data-chat-unread]')).toBeVisible({ timeout: 15_000 })

    // the menu by keyboard: Enter opens it on Rename…, ArrowDown and End move, Escape closes it and gives the focus back
    await openMenu(page, list, older.chat.id)
    await page.keyboard.press('End')
    await expect(menuItem(page, older.chat.id, 'download')).toBeFocused()
    await page.keyboard.press('Home')
    await expect(menuItem(page, older.chat.id, 'rename')).toBeFocused()
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Escape')
    await expect(menu(page, older.chat.id)).toHaveCount(0)
    await expect(menuButton(list, older.chat.id)).toBeFocused()
    await expect(chatPage(page)).toBeVisible()

    // Pin: the chat moves to Pinned, first
    await choose(page, list, older.chat.id, 'pin')
    await expect(row(group(list, 'pinned'), older.chat.id)).toBeVisible()
    expect(await list.locator('[data-chat-group]').first().getAttribute('data-chat-group')).toBe('pinned')
    await expect(page.locator('[data-chat-history-said]')).toHaveText(en('specs.agent.chat.history.said.pinned', { title: 'What did the review say?' }))
    await expect(group(list, 'day')).toHaveCount(0)

    // a request that fails says so and changes nothing; the next action that works takes the sentence away
    team.people[ANA]!.consoleGuard.allow(new RegExp(`/agent-chats/${yesterday.chat.id}$`))
    team.people[ANA]!.consoleGuard.allow('net::ERR_FAILED')
    const problem = chatPage(page).locator('[data-chat-problem]')
    await page.route(`**/agent-chats/${yesterday.chat.id}`, (route) => (route.request().method() === 'PATCH' ? route.abort('failed') : route.continue()))
    await choose(page, list, yesterday.chat.id, 'pin')
    await expect(problem).toBeVisible()
    await expect(row(group(list, 'pinned'), yesterday.chat.id)).toHaveCount(0)
    await page.unroute(`**/agent-chats/${yesterday.chat.id}`)
    await choose(page, list, yesterday.chat.id, 'pin')
    await expect(row(group(list, 'pinned'), yesterday.chat.id)).toBeVisible()
    await expect(problem).toHaveCount(0)
    await choose(page, list, yesterday.chat.id, 'unpin')
    await expect(row(group(list, 'yesterday'), yesterday.chat.id)).toBeVisible()

    // Rename…: empty and 201 characters are refused (nothing sent); emoji and CJK are kept
    let renames = 0
    page.on('request', (r) => {
      if (r.method() === 'PATCH' && r.url().includes(`/agent-chats/${older.chat.id}`)) renames++
    })
    await choose(page, list, older.chat.id, 'rename')
    const dialog = page.locator('[data-settings-dialog="rename-chat"]')
    const input = dialog.locator('[data-rename-chat-input]')
    await expect(input).toBeFocused()
    await expect(input).toHaveValue('What did the review say?')
    await expectNoSeriousViolations(page)
    await input.fill('   ')
    await dialog.locator('[data-rename-chat-save]').click()
    await expect(dialog.locator('[data-rename-chat-hint]')).toHaveText(en('specs.agent.chat.history.titleEmpty'))
    await input.fill('x'.repeat(201))
    await dialog.locator('[data-rename-chat-save]').click()
    await expect(dialog.locator('[data-rename-chat-hint]')).toHaveText(en('specs.agent.chat.history.titleTooLong', { max: 200 }))
    expect(renames, 'nothing sent for an empty or over-long name').toBe(0)
    const title = 'Review 🔒 サインイン notes'
    await input.fill(title)
    await input.press('Enter')
    await expect(dialog).toHaveCount(0)
    await expect(item(list, older.chat.id)).toContainText(title)
    await expect(page.locator('[data-chat-history-said]')).toHaveText(en('specs.agent.chat.history.said.renamed', { title }))
    expect(renames).toBe(1)
    // a name of exactly 200 characters is saved whole
    await choose(page, list, older.chat.id, 'rename')
    await input.fill('y'.repeat(200))
    await input.press('Enter')
    await expect(dialog).toHaveCount(0)
    await expect.poll(async () => (await listOf(team, ANA, projectId)).find((c) => c.id === older.chat.id)?.title).toBe('y'.repeat(200))
    await choose(page, list, older.chat.id, 'rename')
    await input.fill(title)
    await input.press('Enter')
    await expect(dialog).toHaveCount(0)

    // Archive: the chat leaves the list; Show archived shows it with Archived; Unarchive brings it back
    await choose(page, list, yesterday.chat.id, 'archive')
    await expect(item(list, yesterday.chat.id)).toHaveCount(0)
    await expect(page.locator('[data-chat-new]').first()).toBeFocused()
    await page.reload()
    await expect(item(list, answered.chat.id)).toBeVisible({ timeout: 15_000 })
    await expect(item(list, yesterday.chat.id)).toHaveCount(0)
    await expect(row(group(list, 'pinned'), older.chat.id)).toBeVisible()
    await expect(item(list, older.chat.id)).toContainText(title)
    await expect(item(list, answered.chat.id).locator('[data-chat-mark]')).toHaveCount(0)
    await expect(item(list, working.chat.id).locator('[data-chat-unread]')).toBeVisible()
    await list.locator('[data-chat-show-archived]').check()
    await expect(item(list, yesterday.chat.id).locator('[data-chat-archived]')).toHaveText(en('specs.agent.chat.history.archived'))
    await choose(page, list, yesterday.chat.id, 'unarchive')
    await expect(item(list, yesterday.chat.id).locator('[data-chat-archived]')).toHaveCount(0)
    await list.locator('[data-chat-show-archived]').uncheck()
    await expect(item(list, yesterday.chat.id)).toBeVisible()

    // Download: `<title>.md`, every message in order
    const download = page.waitForEvent('download')
    await choose(page, list, answered.chat.id, 'download')
    const file = await download
    expect(file.suggestedFilename()).toBe('How long is the lockout.md')
    const markdown = readFileSync(await file.path(), 'utf8')
    expect(markdown.startsWith('# How long is the lockout?\n')).toBe(true)
    const you = markdown.indexOf('## You · ')
    const agent = markdown.indexOf('## Agent · ')
    expect(you).toBeGreaterThan(0)
    expect(agent).toBeGreaterThan(you)
    expect(markdown.slice(you, agent)).toContain('How long is the lockout?')
    expect(markdown.slice(agent)).toContain('Ten minutes after five failed sign-ins.')
    await expect(page.locator('[data-chat-history-said]')).toHaveText(en('specs.agent.chat.history.said.downloaded', { title: 'How long is the lockout?' }))

    // the Viewer sees none of Ana's chats, and her own pin works with her role
    const viewer = team.people[VIEWER]!.page
    const own = await startChat(team, VIEWER, projectId, 'What is in this project?')
    await cancelAnswer(team, VIEWER, own.chat.id)
    await viewer.goto(`${specsPaths.project(team.orgSlug, target.project.key)}/ask`)
    const viewerList = chatPage(viewer).locator('[data-chat-list]')
    await expect(item(viewerList, own.chat.id)).toBeVisible({ timeout: 15_000 })
    await expect(viewerList.locator('[data-chat-item]')).toHaveCount(1)
    await choose(viewer, viewerList, own.chat.id, 'pin')
    await expect(row(group(viewerList, 'pinned'), own.chat.id)).toBeVisible()
    const viewerClient = clientOf(team, team.people[VIEWER]!)
    await expect(viewerClient.call('specs.agentChats.update', { params: { orgId: team.orgId, chatId: answered.chat.id }, body: { pinned: true } })).rejects.toMatchObject({ status: 404 })
  })

  test('the drawer’s tabs keep the chats opened there; × opens the next; the kill switch leaves the history usable; 320 px', async ({ browser, specsTeam, scriptedModel }) => {
    test.setTimeout(240_000)
    const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
    const target = await setUp(team, model, 'CT')
    const projectId = target.project.id
    const page = team.people[ANA]!.page
    await page.setViewportSize({ width: 1440, height: 900 })
    const first = await startChat(team, ANA, projectId, 'First question')
    await cancelAnswer(team, ANA, first.chat.id)
    const second = await startChat(team, ANA, projectId, 'Second question')
    await finishAnswer(second.chat.id, 'The second answer.')
    const third = await startChat(team, ANA, projectId, 'Third question')
    await cancelAnswer(team, ANA, third.chat.id)
    const streaming = await startChat(team, ANA, projectId, 'Fourth question')

    await page.goto(`${specsPaths.project(team.orgSlug, target.project.key)}/items`)
    await page.locator('[data-agent-drawer-toggle]').click()
    await expect(drawer(page)).toBeVisible()
    const tabs = drawer(page).locator('[data-chat-tabs]')
    for (const c of [first, second, third]) await item(drawer(page), c.chat.id).click()
    await expect(tabs.locator('[data-chat-tab]')).toHaveCount(3)
    expect(await tabs.locator('[data-chat-tab]').evaluateAll((els) => els.map((e) => e.getAttribute('data-chat-tab')))).toEqual([first.chat.id, second.chat.id, third.chat.id])
    await expect(tabs.locator(`[data-chat-tab="${third.chat.id}"] [data-chat-tab-open]`)).toHaveAttribute('aria-current', 'true')
    // the second was read when opened: no mark in its tab
    await expect(tabs.locator(`[data-chat-tab="${second.chat.id}"] [data-chat-mark]`)).toHaveCount(0)
    await page.reload()
    await expect(drawer(page)).toBeVisible({ timeout: 15_000 })
    await expect(tabs.locator('[data-chat-tab]')).toHaveCount(3)
    // a tab opens its chat
    await tabs.locator(`[data-chat-tab="${third.chat.id}"] [data-chat-tab-open]`).click()
    await expect(tabs.locator(`[data-chat-tab="${third.chat.id}"] [data-chat-tab-open]`)).toHaveAttribute('aria-current', 'true')
    await expect(drawer(page).locator('[data-chat-message="person"]').last()).toContainText('Third question')
    // × on another tab closes that tab only; the open chat stays open
    await tabs.locator(`[data-chat-tab="${first.chat.id}"] [data-chat-tab-close]`).click()
    await expect(tabs.locator('[data-chat-tab]')).toHaveCount(2)
    await expect(tabs.locator(`[data-chat-tab="${third.chat.id}"] [data-chat-tab-open]`)).toHaveAttribute('aria-current', 'true')
    // × on the open tab closes it and opens the one beside it; the chats stay in the list
    await tabs.locator(`[data-chat-tab="${third.chat.id}"] [data-chat-tab-close]`).click()
    await expect(tabs.locator('[data-chat-tab]')).toHaveCount(1)
    await expect(tabs.locator(`[data-chat-tab="${second.chat.id}"] [data-chat-tab-open]`)).toHaveAttribute('aria-current', 'true')
    await expect(drawer(page).locator('[data-chat-message="agent"]').last()).toContainText('The second answer.')
    await expect(item(drawer(page), third.chat.id)).toBeVisible()
    await expect(item(drawer(page), first.chat.id)).toBeVisible()
    // a chat whose answer is being written carries the working mark in its tab; when the answer finishes while
    // another chat is open, the unread mark, until it is opened
    await item(drawer(page), streaming.chat.id).click()
    await expect(tabs.locator(`[data-chat-tab="${streaming.chat.id}"] [data-chat-working]`)).toBeVisible()
    await tabs.locator(`[data-chat-tab="${second.chat.id}"] [data-chat-tab-open]`).click()
    await expect(tabs.locator(`[data-chat-tab="${second.chat.id}"] [data-chat-tab-open]`)).toHaveAttribute('aria-current', 'true')
    await finishAnswer(streaming.chat.id, 'The fourth answer.')
    await expect(tabs.locator(`[data-chat-tab="${streaming.chat.id}"] [data-chat-unread]`)).toBeVisible({ timeout: 15_000 })
    await tabs.locator(`[data-chat-tab="${streaming.chat.id}"] [data-chat-tab-open]`).click()
    await expect(tabs.locator(`[data-chat-tab="${streaming.chat.id}"] [data-chat-mark]`)).toHaveCount(0)
    await expect(drawer(page).locator('[data-chat-message="agent"]').last()).toContainText('The fourth answer.')
    await expectNoSeriousViolations(page)

    // the kill switch: asking is refused, the history still works
    await setFlag('specs.agent_chat', '--deny-org', team.orgSlug)
    const client = clientOf(team, team.people[ANA]!)
    await expect
      .poll(
        async () =>
          client
            .call('specs.agentChats.send', { params: { orgId: team.orgId, chatId: first.chat.id }, body: { text: 'Still there?' } }, { idempotencyKey: crypto.randomUUID() })
            .then(
              () => 'sent',
              (e: { code?: string }) => e.code,
            ),
        { timeout: 30_000 },
      )
      .toBe('feature_disabled')
    await choose(page, drawer(page), first.chat.id, 'pin')
    await expect(row(group(drawer(page), 'pinned'), first.chat.id)).toBeVisible()
    await choose(page, drawer(page), third.chat.id, 'archive')
    await expect(item(drawer(page), third.chat.id)).toHaveCount(0)
    const download = page.waitForEvent('download')
    await choose(page, drawer(page), second.chat.id, 'download')
    expect((await download).suggestedFilename()).toBe('Second question.md')

    // 320 px: the drawer fills the screen; the list, a menu and the tabs fit without a sideways scroll
    await page.setViewportSize({ width: 320, height: 640 })
    await expect(drawer(page)).toBeVisible()
    await noSidewaysScroll(page)
    await openMenu(page, drawer(page), second.chat.id)
    const box = await menu(page, second.chat.id).boundingBox()
    expect(box, 'the menu has a box').not.toBeNull()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(320)
    await noSidewaysScroll(page)
    await page.keyboard.press('Escape')
    await expect(menuButton(drawer(page), second.chat.id)).toBeFocused()
  })
})
