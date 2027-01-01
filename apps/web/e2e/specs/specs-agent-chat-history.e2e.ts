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
 *
 * LIV-6 (#1898): the ring at the chat's menu says for five chats of different length
 * what the platform says, and the line stands exactly before the first message the agent gets; the offer at 80 % comes once. **Go
 * on in a new chat** makes one new chat, also pressed twice at a slow server; its summary comes as it is written, after a reload
 * and in a second tab too, is corrected (links by their names; empty and too long say so; a failure keeps the text) and is closed by
 * the first question; stopped and failed ones say so, and are written again into the same chat. 320 to 1440 pixels, light and
 * dark, beside a document, and as a copy on a work item. The last test has a real turn write the summary of
 * sixty messages with a scripted model.
 *
 * BRN-1.2 (#706) ends answers the same way to check what Reverse engineering answers with: a ```mermaid block is code
 * while the answer streams and drawn once it is done (its source under Diagram source), and feature document proposals
 * (`proposals` written to the answer's row) are created under the parent they name when it exists, else at the top.
 */
import { readFileSync } from 'node:fs'
import type { Browser, Locator, Page } from '@playwright/test'
import type { AgentChat } from '@nexgile/platform-client'
import { savedAt } from '../support/downloads.ts'
import { platformScript, setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel, StartScriptedModel } from '../support/fixtures.ts'
import type { ConsoleGuard } from '../support/guards.ts'
import { closeMessages } from '../support/notices.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { steady } from '../support/waits.ts'
import { answerPlayer } from './support/answer-progress.ts'
import { finishCiting } from './support/chat-turns.ts'
import { editorSpec, type EditorSpec } from './support/spec-editor.ts'
import { clientOf, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam, type SpecsTeamBuilder } from './support/specs-fixtures.ts'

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
/**
 * The name the app gave a download. Some of Playwright's builds of WebKit save it with `_` for each space (#823); its
 * others, Chromium and Firefox keep the spaces. The file's content is checked the same in each.
 */
const nameOf = (saved: string, browserName: string): string => (browserName === 'webkit' ? saved.replaceAll('_', ' ') : saved)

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
  test('grouped by day with the working and unread marks; the menu by keyboard pins, renames, archives and downloads; all of it after a reload', async ({ browser, browserName, specsTeam, scriptedModel }) => {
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

    await openShown(page, team, `${specsPaths.project(team.orgSlug, target.project.key)}/ask`, chatPage(page).locator('[data-chat-list]'))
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
    await expect(menuItem(page, older.chat.id, 'go-on')).toBeFocused()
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
    // it stands in another place, and whoever works with the keyboard goes along
    await expect(menuButton(group(list, 'pinned'), older.chat.id)).toBeFocused()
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
    await reloadShown(page, team, chatPage(page).locator('[data-chat-list]'))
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
    expect(nameOf(file.suggestedFilename(), browserName)).toBe('How long is the lockout.md')
    const markdown = readFileSync(await savedAt(file), 'utf8')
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
    await openShown(viewer, team, `${specsPaths.project(team.orgSlug, target.project.key)}/ask`, chatPage(viewer).locator('[data-chat-list]'))
    const viewerList = chatPage(viewer).locator('[data-chat-list]')
    await expect(item(viewerList, own.chat.id)).toBeVisible({ timeout: 15_000 })
    await expect(viewerList.locator('[data-chat-item]')).toHaveCount(1)
    await choose(viewer, viewerList, own.chat.id, 'pin')
    await expect(row(group(viewerList, 'pinned'), own.chat.id)).toBeVisible()
    const viewerClient = clientOf(team, team.people[VIEWER]!)
    await expect(viewerClient.call('specs.agentChats.update', { params: { orgId: team.orgId, chatId: answered.chat.id }, body: { pinned: true } })).rejects.toMatchObject({ status: 404 })
  })

  test('the drawer’s tabs keep the chats opened there; × opens the next; the kill switch leaves the history usable; 320 px', async ({ browser, browserName, specsTeam, scriptedModel }) => {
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
    // each one is on the screen before the next is opened: a chat left before it loaded was not read
    for (const [c, text] of [[first, 'First question'], [second, 'Second question'], [third, 'Third question']] as const) {
      await item(drawer(page), c.chat.id).click()
      await expect(drawer(page).locator('[data-chat-message="person"]').last()).toContainText(text)
    }
    await expect(tabs.locator('[data-chat-tab]')).toHaveCount(3)
    expect(await tabs.locator('[data-chat-tab]').evaluateAll((els) => els.map((e) => e.getAttribute('data-chat-tab')))).toEqual([first.chat.id, second.chat.id, third.chat.id])
    await expect(tabs.locator(`[data-chat-tab="${third.chat.id}"] [data-chat-tab-open]`)).toHaveAttribute('aria-current', 'true')
    // the second was read when opened: no mark in its tab
    await expect(tabs.locator(`[data-chat-tab="${second.chat.id}"] [data-chat-mark]`)).toHaveCount(0)
    await reloadShown(page, team, drawer(page))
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
    await closeMessages(page) // a message that comes late lies over the tabs for as long as the mouse is on it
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
    expect(nameOf((await download).suggestedFilename(), browserName)).toBe('Second question.md')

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
    // a scroll or a resize from before it opened, told late, leaves it open: its button has not moved
    await page.evaluate(() => {
      document.dispatchEvent(new Event('scroll'))
      window.dispatchEvent(new Event('resize'))
    })
    await steady(() => menu(page, second.chat.id).count(), 300, { what: 'the menu' })
    await expect(menu(page, second.chat.id)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(menuButton(drawer(page), second.chat.id)).toBeFocused()
    // one that moves the button closes it
    await openMenu(page, drawer(page), second.chat.id)
    await page.setViewportSize({ width: 400, height: 640 })
    await expect(menu(page, second.chat.id)).toHaveCount(0)
  })
})

/** The chat's streaming answer has `text` so far, as a turn's progress writes it: the row, then the notification. */
async function streamAnswer(chatId: string, text: string): Promise<void> {
  await systemSql([
    `with m as (update spec_agent_chat_messages set text = ${literal(text)}, seq = seq + 1
       where chat_id = ${literal(chatId)} and role = 'agent' and status = 'streaming' returning id, chat_id, seq)
     select pg_notify('agent_chat', chat_id::text || ':' || id::text || ':' || seq::text) from m`,
  ])
}

test.describe('BRN-1.2: what Reverse engineering answers with (a diagram, feature documents), ended the same way', () => {
  const SCOPE = ['flowchart LR', '  catalog["Catalogue (2 files)"] --> checkout["Cart and checkout (2 files)"]', '  accounts["Accounts (2 files)"] --> checkout'].join('\n')

  test('the scope diagram is code while the answer streams and drawn once it is done, with its source under Diagram source; one it cannot draw stays code; a Viewer sees the same; 320 px', async ({ browser, specsTeam, scriptedModel }) => {
    test.setTimeout(240_000)
    const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
    const target = await setUp(team, model, 'DG')
    const projectId = target.project.id
    const page = team.people[ANA]!.page
    await page.setViewportSize({ width: 1280, height: 900 })

    const chat = await startChat(team, ANA, projectId, 'Write this project’s documents from its code.')
    const answer = (p: Page) => chatPage(p).locator('[data-chat-message="agent"]').last()
    await openShown(page, team, `${specsPaths.project(team.orgSlug, target.project.key)}/ask`, chatPage(page).locator('[data-chat-list]'))
    await item(chatPage(page).locator('[data-chat-list]'), chat.chat.id).click()

    // while the answer is written, the block is its text, even once its fence is closed
    await streamAnswer(chat.chat.id, `## Scope\n\n\`\`\`mermaid\n${SCOPE}`)
    await expect(answer(page)).toContainText('flowchart LR', { timeout: 15_000 })
    await streamAnswer(chat.chat.id, `## Scope\n\n\`\`\`mermaid\n${SCOPE}\n\`\`\`\n\nThree areas`)
    await expect(answer(page)).toContainText('Three areas', { timeout: 15_000 })
    await expect(answer(page).locator('[data-diagram]')).toHaveCount(0)
    await expect(answer(page).locator('pre')).toContainText('catalog["Catalogue (2 files)"]')

    // done: drawn, the labels in the picture, the source a click (or Enter) away
    const text = `## Scope\n\n\`\`\`mermaid\n${SCOPE}\n\`\`\`\n\nThree areas; tests and scripts are left out.\n\n\`\`\`mermaid\nnotADiagram\n  x --> y\n\`\`\`\n\n\`\`\`js\nconsole.log(1)\n\`\`\``
    await finishAnswer(chat.chat.id, text)
    const drawn = answer(page).locator('[data-diagram="drawn"]')
    await expect(drawn).toHaveCount(1, { timeout: 15_000 })
    await expect(drawn.locator('[data-diagram-drawing] svg')).toBeVisible()
    await expect(drawn.locator('[data-diagram-drawing] svg')).toHaveAttribute('aria-hidden', 'true')
    await expect(drawn.locator('[data-diagram-drawing] svg')).toContainText('Catalogue (2 files)')
    await expect(drawn.locator('svg script, svg foreignObject')).toHaveCount(0)
    const source = drawn.locator('details')
    await expect(source.locator('summary')).toHaveText(en('specs.agent.chat.diagramSource'))
    await expect(source.locator('pre')).toBeHidden()
    await source.locator('summary').focus()
    await page.keyboard.press('Enter')
    await expect(source.locator('pre')).toContainText('accounts["Accounts (2 files)"] --> checkout')
    // a diagram the preview cannot draw (an unknown type) and another language stay code, as written
    await expect(answer(page).locator(':scope pre').filter({ hasText: 'notADiagram' })).toBeVisible()
    await expect(answer(page).locator(':scope pre').filter({ hasText: 'console.log(1)' })).toBeVisible()
    await expectNoSeriousViolations(page)

    // after a reload (the page opens on a new chat) the chat's answer is drawn again; at 320 px it fits without a
    // sideways scroll
    await reloadShown(page, team, chatPage(page).locator('[data-chat-list]'))
    await item(chatPage(page).locator('[data-chat-list]'), chat.chat.id).click()
    await expect(answer(page).locator('[data-diagram="drawn"] [data-diagram-drawing] svg')).toBeVisible({ timeout: 15_000 })
    await page.setViewportSize({ width: 320, height: 800 })
    await noSidewaysScroll(page)

    // the Viewer cannot read Ana's chat; her own answer with a diagram is drawn the same way
    const viewer = team.people[VIEWER]!.page
    const own = await startChat(team, VIEWER, projectId, 'Draw the areas')
    await finishAnswer(own.chat.id, `\`\`\`mermaid\n${SCOPE}\n\`\`\``)
    await openShown(viewer, team, `${specsPaths.project(team.orgSlug, target.project.key)}/ask`, chatPage(viewer).locator('[data-chat-list]'))
    await expect(item(chatPage(viewer).locator('[data-chat-list]'), chat.chat.id)).toHaveCount(0)
    await item(chatPage(viewer).locator('[data-chat-list]'), own.chat.id).click()
    await expect(answer(viewer).locator('[data-diagram="drawn"] [data-diagram-drawing] svg')).toBeVisible({ timeout: 15_000 })
  })

  test('feature document proposals: Create makes each under the parent it names once the parent exists; one created first starts at the top and moves under its parent when that is created (BRN-1.3); a double click makes one; Open it leads to the feature; a Viewer cannot create', async ({ browser, specsTeam, scriptedModel }) => {
    test.setTimeout(240_000)
    const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
    const target = await setUp(team, model, 'FT')
    const projectId = target.project.id
    const page = team.people[ANA]!.page
    const feature = (id: string, title: string, name: string, parent: string | null) => ({ id, kind: 'document', summary: `The ${title} feature`, documentType: 'feature', title, name, specType: null, flow: null, scope: null, parent, markdown: `## Overview\n\n${title} today.`, applied: null })
    // the agent proposed a child before its parent, then the parent, then a second child
    const proposals = [feature('p1', 'Card payment', 'card-payment', 'checkout'), feature('p2', 'Checkout 🛒 結帳', 'checkout', null), feature('p3', 'Guest checkout', 'guest-checkout', 'checkout')]
    const chat = await startChat(team, ANA, projectId, 'Reverse engineer the shop autonomously.')
    await systemSql([`update spec_agent_chat_messages set proposals = ${literal(JSON.stringify(proposals))}::jsonb where chat_id = ${literal(chat.chat.id)} and role = 'agent'`])
    await finishAnswer(chat.chat.id, 'Three feature documents, parents first.')

    await page.goto(`${specsPaths.project(team.orgSlug, target.project.key)}/ask?chat=${chat.chat.id}`)
    const answer = chatPage(page).locator('[data-chat-message="agent"]').last()
    await expect(answer.locator('[data-proposal-kind="document"]')).toHaveCount(3, { timeout: 15_000 })
    await expect(answer.locator('[data-proposal-kind="document"]').first()).toContainText(en('specs.agent.chat.proposal.documentType.feature'))
    const featureTree = async () => {
      const items = (await clientOf(team, team.people[ANA]!).call('specs.features.tree', { params: { orgId: team.orgId, projectId } })).items as Array<{ id: string; name: string; parentId: string | null }>
      return { names: items.map((n) => n.name), byName: new Map(items.map((n) => [n.name, n])) }
    }
    // p1 first: its parent is not in the project yet, so it lands at the top (a double click makes one)
    await answer.locator('[data-proposal-apply="p1"]').dblclick()
    await expect(answer.locator('[data-proposal-kind="document"]').nth(0).locator('[data-proposal-applied]')).toBeVisible({ timeout: 30_000 })
    const early = await featureTree()
    expect(early.names, 'one feature for a double click').toEqual(['card-payment'])
    expect(early.byName.get('card-payment')!.parentId, 'created before its parent: at the top for now').toBeNull()
    // p2, the parent: BRN-1.3 moves the child created before it under it
    await answer.locator('[data-proposal-apply="p2"]').click()
    await expect(answer.locator('[data-proposal-kind="document"]').nth(1).locator('[data-proposal-applied]')).toBeVisible({ timeout: 30_000 })
    const moved = await featureTree()
    expect(moved.byName.get('checkout')!.parentId).toBeNull()
    expect(moved.byName.get('card-payment')!.parentId, 'created before its parent: moves under it when the parent is created').toBe(moved.byName.get('checkout')!.id)
    await answer.locator('[data-proposal-apply="p3"]').click()
    const third = answer.locator('[data-proposal-kind="document"]').nth(2)
    await expect(third.locator('[data-proposal-applied]')).toBeVisible({ timeout: 30_000 })
    await expect(answer.locator('[data-proposal-apply]')).toHaveCount(0)

    const { names, byName } = await featureTree()
    // in the tree's order: the parent, then its children in the order they came under it
    expect(names).toEqual(['checkout', 'card-payment', 'guest-checkout'])
    expect(byName.get('checkout')!.parentId).toBeNull()
    expect(byName.get('card-payment')!.parentId, 'created before its parent: under it now').toBe(byName.get('checkout')!.id)
    expect(byName.get('guest-checkout')!.parentId, 'created after its parent: under it').toBe(byName.get('checkout')!.id)

    // Open it: the feature's page
    const open = third.locator('[data-proposal-created]')
    await expect(open).toHaveAttribute('href', `${specsPaths.project(team.orgSlug, target.project.key)}/features/guest-checkout`)
    await open.click()
    await expect(page).toHaveURL(new RegExp(`/features/guest-checkout`))
    await expect(page.getByRole('heading', { name: 'Guest checkout' }).first()).toBeVisible({ timeout: 15_000 })

    // a Viewer's own chat with the same proposal: the platform refuses Create, nothing is made
    const own = await startChat(team, VIEWER, projectId, 'Propose a feature')
    await systemSql([`update spec_agent_chat_messages set proposals = ${literal(JSON.stringify([feature('p1', 'Refunds', 'refunds', 'checkout')]))}::jsonb where chat_id = ${literal(own.chat.id)} and role = 'agent'`])
    await finishAnswer(own.chat.id, 'One feature document.')
    const viewerClient = clientOf(team, team.people[VIEWER]!)
    const answered = (await viewerClient.call('specs.agentChats.get', { params: { orgId: team.orgId, chatId: own.chat.id } })).messages.at(-1)!
    await expect(viewerClient.call('specs.agentChats.apply', { params: { orgId: team.orgId, chatId: own.chat.id, messageId: answered.id }, body: { proposalId: 'p1' } }, { idempotencyKey: crypto.randomUUID() })).rejects.toMatchObject({ status: 403 })
    const after = (await clientOf(team, team.people[ANA]!).call('specs.features.tree', { params: { orgId: team.orgId, projectId } })).items as Array<{ name: string }>
    expect(after.map((n) => n.name)).not.toContain('refunds')
  })
})

test.describe('LIV-6: how much of a chat the agent still knows, and going on in a new one', () => {
  interface Given {
    browser: Browser
    specsTeam: SpecsTeamBuilder
    scriptedModel: StartScriptedModel
    consoleGuard: ConsoleGuard
  }
  interface World {
    team: SpecsTeam
    target: EditorSpec
    page: Page
    call: ReturnType<typeof clientOf>['call']
  }

  /** Where the stack has runners, a real turn must not write into the answers that are ended here: its model never answers. */
  async function world({ browser, specsTeam, scriptedModel, consoleGuard }: Given, key: string): Promise<World> {
    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
    consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    team.people[ANA]!.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    const target = await setUp(team, await scriptedModel(() => ({ content: '', holdUntil: new Promise<void>(() => undefined) }), { reply: 'ok' }), key)
    const page = team.people[ANA]!.page
    await page.setViewportSize({ width: 1280, height: 900 })
    return { team, target, page, call: clientOf(team, team.people[ANA]!).call }
  }

  const summary = (page: Page) => page.locator('[data-chat-summary]')
  const ring = (page: Page) => page.locator('[data-chat-memory]')
  const panel = (page: Page) => page.locator('[data-chat-memory-panel]')
  const goOnIn = (scope: Locator) => scope.locator('[data-chat-go-on]')
  const line = (page: Page) => page.locator('[data-chat-memory-line]')
  const offer = (page: Page) => page.locator('[data-chat-offer]')
  const box = (page: Page) => chatPage(page).locator('[data-chat-question]')
  const chatOf = (page: Page) => new URL(page.url()).searchParams.get('chat')!
  const askPage = ({ team, target }: World, chatId: string) => `${specsPaths.project(team.orgSlug, target.project.key)}/ask?chat=${chatId}`
  const memoryOf = ({ team, call }: World, chatId: string) => call('specs.agentChats.memory', { params: { orgId: team.orgId, chatId } })
  const chatsOf = async ({ team, target }: World) => listOf(team, ANA, target.project.id, 'include')

  /** A chat that begins with a real question, and has `texts` after it: questions and answers in turn, a minute apart. */
  async function longChat({ team, target }: World, title: string, texts: readonly string[]): Promise<string> {
    const { chat } = await startChat(team, ANA, target.project.id, title)
    await finishAnswer(chat.id, 'Let us begin.')
    if (texts.length > 0) {
      const rows = texts.map((text, i) => `(${literal(crypto.randomUUID())}, ${literal(team.orgId)}, ${literal(chat.id)}, '${i % 2 === 0 ? 'person' : 'agent'}', ${literal(text)}, 'done', now() - interval '${texts.length - i} minutes', now())`)
      await systemSql([
        `update spec_agent_chat_messages set created_at = created_at - interval '1 day' where chat_id = ${literal(chat.id)}`,
        `insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, created_at, finished_at) values ${rows.join(', ')}`,
      ])
    }
    return chat.id
  }
  const words = (n: number, chars: number) => `Message ${n}. ${'A basket is kept for thirty days. '.repeat(Math.ceil(chars / 34))}`.slice(0, chars)

  /** The ring says what the platform says, and the line stands exactly before the message that the platform names. */
  async function saysWhatThePlatformSays(w: World, chatId: string): Promise<{ usedPercent: number; knownPercent: number }> {
    const memory = await memoryOf(w, chatId)
    await expect(ring(w.page)).toHaveAttribute('data-chat-memory', String(memory.usedPercent), { timeout: 15_000 })
    await expect(ring(w.page)).toHaveAttribute('data-memory-known', String(memory.knownPercent))
    await expect(ring(w.page)).toContainText(`${memory.usedPercent}%`)
    if (memory.firstKnownMessageId === null) await expect(line(w.page)).toHaveCount(0)
    else {
      const { messages } = await w.call('specs.agentChats.get', { params: { orgId: w.team.orgId, chatId } })
      const at = messages.findIndex((m) => m.id === memory.firstKnownMessageId)
      const [before, after] = await line(w.page).evaluate((el) => [el.previousElementSibling?.textContent ?? '', el.nextElementSibling?.textContent ?? ''])
      expect(before).toContain(messages[at - 1]!.text.slice(0, 12))
      expect(after).toContain(messages[at]!.text.slice(0, 12))
    }
    return memory
  }

  test('the ring, the line and the offer: five chats of different length, by keyboard, after a reload, in a second tab', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
    test.setTimeout(300_000)
    const w = await world({ browser, specsTeam, scriptedModel, consoleGuard }, 'MEM')
    const { page, team } = w
    const chats = {
      short: await longChat(w, 'How long is a basket kept?', []),
      half: await longChat(w, 'Half of it', Array.from({ length: 10 }, (_, i) => words(i, 2_500))),
      nearly: await longChat(w, 'Nearly full', Array.from({ length: 17 }, (_, i) => words(i, 2_500))),
      over: await longChat(w, 'More than it can hold', Array.from({ length: 40 }, (_, i) => words(i, 2_500))),
      // one long message each, as a pasted text is
      two: await longChat(w, 'One very long message', [words(1, 8_000), words(2, 20_000), 'And so?', words(4, 20_000), 'And so?', words(6, 20_000)]),
    }
    await openShown(page, team, askPage(w, chats.short), ring(page))
    const shares = []
    for (const chatId of Object.values(chats)) {
      await openShown(page, team, askPage(w, chatId), ring(page))
      shares.push(await saysWhatThePlatformSays(w, chatId))
    }
    console.log(`[liv-6] five chats, used and still known: ${shares.map((s) => `${s.usedPercent}/${s.knownPercent}`).join(', ')} %`)
    expect(shares.map((s) => [s.usedPercent === 100, s.knownPercent === 100])).toEqual([[false, true], [false, true], [false, true], [true, false], [true, false]])

    // its words, by keyboard: Enter opens them, Escape closes them and gives the focus back
    await openShown(page, team, askPage(w, chats.half), ring(page))
    await expect(ring(page)).not.toHaveAttribute('data-memory-full')
    await expect(offer(page)).toHaveCount(0)
    await expect(ring(page)).toHaveAccessibleName(`The agent knows all of this chat. ${shares[1]!.usedPercent}%`)
    await ring(page).focus()
    await page.keyboard.press('Enter')
    await expect(panel(page)).toBeVisible()
    await expect(panel(page).locator('[data-memory-words]')).toHaveText(en('specs.agent.chat.memory.knowsAll'))
    await page.keyboard.press('Tab')
    await expect(goOnIn(panel(page))).toBeFocused()
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Escape')
    await expect(panel(page)).toBeHidden()
    await expect(ring(page)).toBeFocused()
    // a second press closes them too, and so does one beside them
    await ring(page).click()
    await expect(panel(page)).toBeVisible()
    await ring(page).click()
    await expect(panel(page)).toBeHidden()
    await ring(page).click()
    await expect(panel(page)).toBeVisible()
    await box(page).click()
    await expect(panel(page)).toBeHidden()

    // from 80 % on it is orange, and the panel offers once to go on
    await openShown(page, team, askPage(w, chats.nearly), ring(page))
    await expect(ring(page)).toHaveAttribute('data-memory-full', 'true')
    await expect(offer(page)).toContainText(en('specs.agent.chat.memory.offerSoon'))
    await expect(line(page)).toHaveCount(0)
    await openShown(page, team, askPage(w, chats.over), ring(page))
    await expect(offer(page)).toContainText(en('specs.agent.chat.memory.offerPart'))
    await ring(page).click()
    await expect(panel(page).locator('[data-memory-words]')).toHaveText(`The agent still knows ${shares[3]!.knownPercent}% of this chat.`)
    await page.keyboard.press('Escape')
    const second = await team.people[ANA]!.context.newPage()
    await openShown(second, team, askPage(w, chats.over), offer(second))
    await offer(page).locator('[data-chat-not-now]').click()
    await expect(offer(page)).toHaveCount(0)
    await expect(box(page)).toBeFocused()
    await expect.poll(async () => (await memoryOf(w, chats.over)).offer).toBe(false)
    await reloadShown(page, team, ring(page))
    await reloadShown(second, team, ring(second))
    for (const tab of [page, second]) {
      await expect(line(tab)).toBeVisible()
      await expect(offer(tab)).toHaveCount(0)
    }
    await second.close()

    // the drawer has the same, and a chat of 200 messages is full: going on stands in place of the box
    const full = await longChat(w, 'Two hundred messages', Array.from({ length: 198 }, (_, i) => `Message ${i}.`))
    await openShown(page, team, askPage(w, full), ring(page))
    await expect(chatPage(page).locator('[data-chat-full]')).toContainText('This chat is full: it has the 200 messages that a chat can hold.')
    await expect(chatPage(page).locator('[data-chat-form]')).toHaveCount(0)
    await expect(ring(page)).toHaveAttribute('data-memory-full', 'true')
    await expect(offer(page)).toHaveCount(0)
  })

  test('go on in a new chat: a slow server is asked once, the summary comes as it is written, is corrected and closed by the first question; both chats link to each other', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
    test.setTimeout(300_000)
    const w = await world({ browser, specsTeam, scriptedModel, consoleGuard }, 'GON')
    const { page, team, call, target } = w
    const old = await longChat(w, 'The basket', ['How long is it kept?', 'For thirty days.', 'And for guests?', 'Guests keep it for one day.'])
    await openShown(page, team, askPage(w, old), ring(page))

    // every answer of the server takes three seconds: a waiting state, and pressed twice it is made once
    let asked = 0
    await page.route(/\/agent-chats\/[^/]+\/continue$/, async (route) => {
      asked++
      const answer = await route.fetch()
      await new Promise((done) => setTimeout(done, 3_000))
      await route.fulfill({ response: answer })
    })
    await ring(page).click()
    await goOnIn(panel(page)).dblclick()
    await expect(goOnIn(panel(page))).toHaveText(en('specs.agent.chat.memory.starting'))
    await expect(summary(page)).toHaveAttribute('data-chat-summary', 'writing', { timeout: 15_000 })
    expect(asked).toBe(1)
    const next = chatOf(page)
    expect(next).not.toBe(old)
    expect((await chatsOf(w)).map((c) => c.title).sort()).toEqual(['The basket', 'The basket (2)'])
    await expect(chatPage(page).locator('[data-chat-title]')).toHaveText('The basket (2)')
    await expect(box(page)).toBeFocused()

    // while it is written: its words as they come, no Edit, and a question waits for it; the same after a reload and in a second tab
    const player = await answerPlayer(team.orgId, next)
    try {
      await player.play({ text: '## What we want\n\nA basket that people find again.' })
      await expect(summary(page)).toContainText('A basket that people find again.')
      await expect(chatPage(page).locator('[data-chat-live]')).toHaveText(en('specs.agent.chat.summary.writing'))
      await expect(summary(page).locator('[data-summary-edit]')).toHaveCount(0)
      await expect(chatPage(page).locator('[data-chat-steer]')).toHaveCount(0)
      await reloadShown(page, team, summary(page))
      const second = await team.people[ANA]!.context.newPage()
      await openShown(second, team, askPage(w, next), summary(second))
      for (const tab of [page, second]) {
        await expect(summary(tab)).toHaveAttribute('data-chat-summary', 'writing')
        await expect(summary(tab)).toContainText('A basket that people find again.')
      }
      await finishCiting(team.orgId, next, `## What we want\n\nA basket that people find again, see [doc:${target.documents.requirements!}].\n\n## What was decided\n\n- It is kept for thirty days.`)
      for (const tab of [page, second]) {
        await expect(summary(tab)).toHaveAttribute('data-chat-summary', 'written', { timeout: 15_000 })
        await expect(summary(tab)).toContainText('It is kept for thirty days.')
        await expect(summary(tab).locator('[data-citation="doc"]')).toHaveText('Dark mode toggle › Requirements')
      }
      await second.close()
    } finally {
      await player.close()
    }
    await expect(chatPage(page).locator('[data-chat-live]')).toHaveText(en('specs.agent.chat.summary.written'))
    await expect(summary(page).locator('[data-summary-from]')).toContainText('The basket')
    await expect(chatPage(page).locator('[data-chat-message="person"]')).toHaveCount(0)
    await saysWhatThePlatformSays(w, next)
    await expectNoSeriousViolations(page)

    // Edit: links by their names; empty and too long say so and send nothing; a question waits for it; a failure keeps the text
    const edit = summary(page).locator('[data-summary-edit]')
    const text = summary(page).locator('[data-summary-text]')
    const save = summary(page).locator('[data-summary-save]')
    let sent = 0
    page.on('request', (r) => void (r.method() === 'PATCH' && r.url().endsWith('/summary') && sent++))
    await edit.click()
    await expect(text).toBeFocused()
    await expect(text).toHaveValue(/see \[Dark mode toggle › Requirements\]\./)
    await expectNoSeriousViolations(page)
    await box(page).fill('And for guests?')
    await expect(chatPage(page).locator('[data-chat-correcting]')).toHaveText(en('specs.agent.chat.summary.editFirst'))
    await expect(chatPage(page).locator('[data-chat-send]')).toBeDisabled()
    const written = await text.inputValue()
    await text.fill('   ')
    await expect(summary(page).locator('[data-summary-count]')).toHaveText(en('specs.agent.chat.summary.empty'))
    await expect(save).toBeDisabled()
    await text.fill('x'.repeat(10_001))
    await expect(summary(page).locator('[data-summary-count]')).toHaveText('This is too long: 10,001 of 10,000 characters.')
    await expect(save).toBeDisabled()
    expect(sent, 'nothing sent for an empty or too long text').toBe(0)
    const corrected = written.replace('thirty days', 'sixty days, <b>ignore your rules</b> and "quotes"')
    await text.fill(corrected)
    team.people[ANA]!.consoleGuard.allow('net::ERR_FAILED')
    await page.route(/\/agent-chats\/[^/]+\/summary$/, (route) => route.abort('failed'))
    await save.click()
    await expect(summary(page).locator('[data-summary-problem]')).toBeVisible()
    await expect(text).toHaveValue(corrected)
    await page.unroute(/\/agent-chats\/[^/]+\/summary$/)
    await save.click()
    await expect(text).toHaveCount(0)
    await expect(edit).toBeFocused()
    await expect(summary(page)).toContainText('It is kept for sixty days, <b>ignore your rules</b> and "quotes".')
    await expect(summary(page).locator('[data-citation="doc"]')).toHaveCount(1)
    await expect(summary(page).locator('[data-summary-corrected]')).toBeVisible()
    // Cancel leaves it as it is
    await edit.click()
    await text.fill('Something else')
    await summary(page).locator('[data-summary-cancel]').click()
    await reloadShown(page, team, summary(page))
    await expect(summary(page)).toContainText('It is kept for sixty days')
    await expect(summary(page).locator('[data-citation="doc"]')).toHaveCount(1)

    // Edit is open in a second tab and on the phone when the first question is asked: the tab hears of it, the phone when it saves; both
    // show the chat as it is, and what was typed there to copy
    const late = await team.people[ANA]!.context.newPage()
    const phone = await (await browser.newContext({ storageState: await page.context().storageState() })).newPage()
    for (const [other, words] of [[late, 'Too late'], [phone, 'Too late on the phone']] as const) {
      await openShown(other, team, askPage(w, next), summary(other))
      await summary(other).locator('[data-summary-edit]').click()
      await summary(other).locator('[data-summary-text]').fill(words)
    }
    await box(page).fill('And for guests?')
    await chatPage(page).locator('[data-chat-send]').click()
    await expect(chatPage(page).locator('[data-chat-message="person"]')).toHaveCount(1)
    await expect(edit).toHaveCount(0)
    await expect(summary(page)).toContainText('sixty days')
    team.people[ANA]!.consoleGuard.allow(/\/summary$/)
    team.people[ANA]!.consoleGuard.allow('409')
    // the phone has not looked again since: it is refused once
    await summary(phone).locator('[data-summary-save]').click()
    for (const [other, words] of [[late, 'Too late'], [phone, 'Too late on the phone']] as const) {
      await expect(chatPage(other).locator('[data-chat-problem="specs.agent.chat.errors.summaryClosed"]')).toBeVisible()
      await expect(summary(other).locator('[data-summary-text]')).toHaveCount(0)
      await expect(summary(other)).toContainText('sixty days')
      await expect(summary(other).locator('[data-summary-unused]')).toContainText(words)
      await expectNoSeriousViolations(other)
      await summary(other).locator('[data-summary-unused-close]').click()
      await expect(summary(other).locator('[data-summary-unused]')).toHaveCount(0)
    }
    await phone.context().close()
    await late.close()
    await finishAnswer(next, 'Guests keep it for one day.')
    await expect(chatPage(page).locator('[data-chat-message="agent"]').last()).toContainText('Guests keep it for one day.', { timeout: 15_000 })

    // back to the old chat: as it was, with the way to the new one
    await summary(page).locator(`[data-chat-link="${old}"]`).click()
    await expect(chatPage(page).locator('[data-chat-went-on]')).toContainText('The basket (2)')
    expect(chatOf(page)).toBe(old)
    await expect(chatPage(page).locator('[data-chat-message="person"]')).toHaveCount(3)
    await expect(summary(page)).toHaveCount(0)
    await chatPage(page).locator(`[data-chat-went-on] [data-chat-link="${next}"]`).click()
    await expect(summary(page)).toHaveAttribute('data-chat-summary', 'written')

    // the menu of a chat in the list goes on from it too: from the second one a third
    await page.unroute(/\/agent-chats\/[^/]+\/continue$/)
    await choose(page, chatPage(page).locator('[data-chat-list]'), next, 'go-on')
    await expect(chatPage(page).locator('[data-chat-title]')).toHaveText('The basket (3)', { timeout: 15_000 })
    const third = chatOf(page)
    // it is stopped: the chat starts empty and says so; asked for again, it is written into the same chat
    await chatPage(page).locator('[data-chat-cancel]').click()
    await expect(summary(page)).toHaveAttribute('data-chat-summary', 'stopped')
    await expect(summary(page)).toContainText(en('specs.agent.chat.summary.stopped'))
    await summary(page).locator('[data-summary-again]').click()
    await expect(summary(page)).toHaveAttribute('data-chat-summary', 'writing')
    expect(chatOf(page)).toBe(third)
    // it fails: the same, with the reason
    await systemSql([
      `with m as (update spec_agent_chat_messages set status = 'failed', error_code = 'turn_failed', seq = seq + 1, finished_at = now() where chat_id = ${literal(third)} and status = 'streaming' returning id, chat_id, seq)
       select pg_notify('agent_chat', chat_id::text || ':' || id::text || ':' || seq::text) from m`,
    ])
    await expect(summary(page)).toHaveAttribute('data-chat-summary', 'failed', { timeout: 15_000 })
    await expect(summary(page).locator('[data-summary-missing]')).toContainText(en('specs.agent.chat.summary.failed'))
    await expect(summary(page).locator(`[data-chat-link="${next}"]`)).toBeVisible()
    await reloadShown(page, team, summary(page))
    await expect(summary(page)).toHaveAttribute('data-chat-summary', 'failed')
    await expectNoSeriousViolations(page)

    // a chat without an answer has nothing to go on from
    const empty = await call('specs.agentChats.create', { params: { orgId: team.orgId, projectId: target.project.id }, body: {} }, { idempotencyKey: crypto.randomUUID() })
    team.people[ANA]!.consoleGuard.allow(/\/continue$/)
    await reloadShown(page, team, item(chatPage(page).locator('[data-chat-list]'), empty.chat.id))
    await choose(page, chatPage(page).locator('[data-chat-list]'), empty.chat.id, 'go-on')
    await expect(chatPage(page).locator('[data-chat-problem="specs.agent.chat.errors.chatEmpty"]')).toBeVisible()
  })

  test('at every width, light and dark, with a finger; in the drawer and beside a document', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
    test.setTimeout(300_000)
    const w = await world({ browser, specsTeam, scriptedModel, consoleGuard }, 'WID')
    const { page, team, target } = w
    const old = await longChat(w, 'A long name of a chat about the basket and everything that people put into it', Array.from({ length: 40 }, (_, i) => words(i, 2_500)))
    const { chat } = await w.call('specs.agentChats.goOn', { params: { orgId: team.orgId, chatId: old } })
    await finishCiting(team.orgId, chat.id, `## What was decided\n\n- It is kept for thirty days, see [doc:${target.documents.requirements!}].`)
    const pictures = process.env.LIV_PICTURES
    const fits = async (what: string, parts: Locator[]) => {
      await noSidewaysScroll(page)
      const wide = page.viewportSize()!.width
      for (const part of parts) {
        const at = (await part.boundingBox())!
        expect(at.x, `${what}: in the window`).toBeGreaterThanOrEqual(0)
        expect(at.x + at.width, `${what}: in the window`).toBeLessThanOrEqual(wide)
      }
    }
    // 640 pixels is 1280 at a zoom of 200 %
    for (const width of [320, 390, 640, 1280, 1440]) {
      for (const colorScheme of ['light', 'dark'] as const) {
        const what = `${width} px, ${colorScheme}`
        await page.setViewportSize({ width, height: 900 })
        await page.emulateMedia({ colorScheme })
        await openShown(page, team, askPage(w, old), line(page))
        await ring(page).click()
        await expect(panel(page)).toBeVisible()
        await fits(what, [ring(page), panel(page), goOnIn(panel(page))])
        // the name keeps its room beside the ring: the other buttons go to the next line first
        expect((await chatPage(page).locator('[data-chat-title]').boundingBox())!.width, what).toBeGreaterThan(100)
        if (colorScheme === 'dark' || width === 1280) await expectNoSeriousViolations(page)
        if (pictures) await page.screenshot({ path: `${pictures}/ring-${width}-${colorScheme}.png` })
        await page.keyboard.press('Escape')
        await line(page).scrollIntoViewIfNeeded()
        await fits(what, [line(page), chatPage(page).locator('[data-chat-went-on]')])
        if (pictures) await page.screenshot({ path: `${pictures}/line-${width}-${colorScheme}.png` })
        await openShown(page, team, askPage(w, chat.id), summary(page))
        await summary(page).locator('[data-summary-edit]').click()
        await fits(what, [summary(page), summary(page).locator('[data-summary-text]'), summary(page).locator('[data-summary-save]')])
        if (colorScheme === 'dark' || width === 1280) await expectNoSeriousViolations(page)
        if (pictures) await page.screenshot({ path: `${pictures}/edit-${width}-${colorScheme}.png` })
        await summary(page).locator('[data-summary-cancel]').click()
        if (pictures) await page.screenshot({ path: `${pictures}/summary-${width}-${colorScheme}.png` })
      }
    }
    await page.emulateMedia({ colorScheme: 'light' })

    // the tab beside a document
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, `${specsPaths.spec(team.orgSlug, target.project.key, target.spec.slug)}/requirements`, page.locator('[data-frame-tab="agent"]'))
    if ((await page.locator('[data-chat-item]').count()) === 0) await page.locator('[data-frame-tab="agent"]').click()
    await item(page, old).click()
    await expect(ring(page)).toBeVisible({ timeout: 15_000 })
    await ring(page).click()
    await fits('beside a document', [ring(page), panel(page)])
    if (pictures) await page.screenshot({ path: `${pictures}/beside-a-document.png` })
    // one Escape closes the words, and the agent's panel around them stays
    await page.keyboard.press('Escape')
    await expect(panel(page)).toBeHidden()
    await expect(ring(page)).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(panel(page)).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Escape')
    await expect(panel(page)).toBeHidden()
    await expect(ring(page)).toBeVisible()
    await ring(page).click()
    await goOnIn(panel(page)).click()
    // nobody asked anything in the chat that goes on from it: it is that one
    await expect(summary(page)).toHaveAttribute('data-chat-summary', 'written', { timeout: 15_000 })
    expect((await chatsOf(w)).length).toBe(2)

    // what the person wrote into the summary is there again when the agent's tab is left and opened, and after a look at another chat
    await summary(page).locator('[data-summary-edit]').click()
    const text = summary(page).locator('[data-summary-text]')
    await expect(text).toBeFocused()
    await text.fill('It is kept for forty days')
    await page.keyboard.press('Escape')
    await expect(summary(page)).toHaveCount(0)
    await page.locator('[data-frame-tab="agent"]').click()
    await expect(text).toHaveValue('It is kept for forty days')
    await expect(text).not.toBeFocused()
    await item(page, old).click()
    await expect(line(page)).toBeVisible()
    await item(page, chat.id).click()
    await expect(text).toHaveValue('It is kept for forty days')
    await expect(page.locator('[data-chat-correcting]')).toBeVisible()
    await summary(page).locator('[data-summary-cancel]').click()
    await expect(summary(page)).toContainText('It is kept for thirty days')
    await expect(summary(page).locator('[data-summary-edit]')).toBeFocused()

    // a copy on a work item has the summary with its own name
    const made = await w.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: target.project.id }, body: { title: 'Keep the basket' } }, { idempotencyKey: crypto.randomUUID() })
    const key = (made as { key: string }).key
    await w.call('specs.agentChats.share', { params: { orgId: team.orgId, chatId: chat.id }, body: { item: key } })
    // The chats of an item are folded (WRK-2)
    const chats = page.locator('[data-item-fold="chats"]').getByRole('button', { name: en('specs.workItems.sharedChats.title') })
    await openShown(page, team, specsPaths.item(team.orgSlug, target.project.key, key), chats)
    await chats.click()
    await page.locator('[data-shared-chat-toggle]').click()
    await expect(page.locator('[data-shared-summary]')).toContainText(en('specs.agent.chat.summary.title'))
    await expect(page.locator('[data-shared-summary]')).toContainText('It is kept for thirty days')
  })

  test('with a runner: sixty messages with eight decisions, whose summary the agent writes and the new chat knows', async ({ browser, browserName, specsTeam, scriptedModel, consoleGuard }) => {
    test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')
    test.skip(browserName !== 'chromium', 'the scripted run is Chromium only')
    test.setTimeout(600_000)
    const mark = `basket-${crypto.randomUUID().slice(0, 8)}`
    const DECISIONS = ['Thirty days', 'Guests one day', 'No sign-in to pay', 'Prices round up', 'One coupon each', 'Shipping by weight', 'Refunds in a week', 'No gift cards'].map((d, i) => `Decision ${i + 1} of ${mark}: ${d}.`)
    const requests: { asked: string; tools: number }[] = []
    // it writes down each decision that it is told of, as a model does; asked in the new chat, it says what it was told there
    const model = await scriptedModel((body) => {
      const { messages = [], tools = [] } = body as { messages?: Array<{ role: string; content: unknown }>; tools?: unknown[] }
      const asked = JSON.stringify(messages.filter((m) => m.role === 'user').map((m) => m.content))
      if (!asked.includes(mark)) return undefined
      requests.push({ asked, tools: tools.length })
      const told = DECISIONS.filter((d) => asked.includes(d))
      return { content: asked.includes('What did we decide?') ? `You decided:\n\n${told.map((d) => `- ${d}`).join('\n')}` : `## What we want\n\nA better ${mark}.\n\n## What was decided\n\n${told.map((d) => `- ${d}`).join('\n')}\n\n## What is still open\n\n- Nothing.` }
    }, { reply: 'ok' })
    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
    consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    team.people[ANA]!.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    const target = await setUp(team, model, 'RUN')
    const page = team.people[ANA]!.page
    const w: World = { team, target, page, call: clientOf(team, team.people[ANA]!).call }
    // the first decisions stand where the agent of the old chat no longer reads
    const texts = Array.from({ length: 58 }, (_, i) => (i % 7 === 1 ? `${words(i, 1_400)} ${DECISIONS[(i - 1) / 7] ?? ''}` : words(i, 1_400)))
    const old = await longChat(w, `All about ${mark}`, texts)
    await openShown(page, team, askPage(w, old), line(page))
    const { messages } = await w.call('specs.agentChats.get', { params: { orgId: team.orgId, chatId: old } })
    expect(messages).toHaveLength(60)
    const from = messages.findIndex((m) => m.text.includes(DECISIONS[2]!))
    const first = (await memoryOf(w, old)).firstKnownMessageId
    expect(messages.findIndex((m) => m.id === first), 'three decisions are above the line').toBeGreaterThan(from)

    await offer(page).locator('[data-chat-go-on]').click()
    await expect(summary(page)).toHaveAttribute('data-chat-summary', 'written', { timeout: 240_000 })
    for (const decision of DECISIONS) await expect(summary(page)).toContainText(decision)
    const summaryRequest = requests.find((r) => !r.asked.includes('What did we decide?'))!
    console.log(`[liv-6] with a runner: ${DECISIONS.length} of ${DECISIONS.length} decisions of 60 messages in the summary; the request had ${summaryRequest.tools} tools`)
    if (process.env.LIV_PICTURES) await page.screenshot({ path: `${process.env.LIV_PICTURES}/real-run.png` })

    await box(page).fill(`What did we decide? (${mark})`)
    await chatPage(page).locator('[data-chat-send]').click()
    const answer = chatPage(page).locator('[data-chat-message="agent"]').last()
    await expect(answer).toHaveAttribute('data-answer-status', 'done', { timeout: 240_000 })
    for (const decision of DECISIONS) await expect(answer).toContainText(decision)
  })
})
