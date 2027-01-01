/**
 * AGT-4.3 (#652): Ask the agent's question box on the local stack: the `@` picker, chips, files and **Add to chat**
 * (story AGT-4, #649, criteria 1, 3 and 5; criterion 2 needs runner containers and is the last test). A fresh
 * organisation per test (SPC-16's `specsTeam`) with a shared scripted AI connection, so a question is taken (its answer
 * waits for a runner here; the questions are read back from the platform, which stores each with its chips).
 *
 * - The picker (criterion 1): `@` typed at the start of a word opens it (axe finds no serious violation), and so does
 *   **@ Add item**; it finds a document and then its heading, a work item, a knowledge file, a feedback item, a theme
 *   and a member by name; a choice becomes a chip and takes the typed `@`'s place, Escape leaves the `@`, and
 *   `ana@example.test` never opens it. A chip's × removes it by keyboard. The sent question keeps its chips, and each
 *   opens its item.
 * - Files (criterion 3): **Attach files** uploads with each file's progress while **Ask** waits; a 26 MB file, a type
 *   the platform does not take and a 21st file are refused in the box with a sentence, and by the server (413, 415,
 *   422); a file dropped on the chat and a screenshot pasted into the box are attached; × deletes one; the question
 *   takes the ready files and its chip opens the file for its owner only.
 * - **Add to chat** (criterion 5): a selected passage of 5,000 characters goes into the chat as a chip and with the
 *   question, also for a Viewer; a passage over 64 KB is refused with a sentence; two work items ticked in the table
 *   and a feedback item's row add theirs.
 * - The kill switches (`specs.agent_chat_references`, `specs.agent_chat_attachments`) take the buttons away.
 */
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { APIRequestContext, APIResponse, Page } from '@playwright/test'
import type { AgentChatMessage } from '@nexgile/platform-client'
import { lastUserText } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { holds } from '../support/waits.ts'
import { runSelectionAction } from './support/document-actions.ts'
import { editorSpec, openDocument, seedDocument, selectText, type EditorSpec } from './support/spec-editor.ts'
import { goToProjectTab } from './support/project-tabs.ts'
import { clientOf, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { aboveList } from './support/work-items.ts'

const ANA = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const MB = 1024 * 1024
const FIXTURES = join(import.meta.dirname, '../../../../packages/file-readers/src/__tests__/fixtures')
const PDF = readFileSync(join(FIXTURES, 'rate-limits.pdf'))
const HANDBOOK = readFileSync(join(FIXTURES, 'handbook-80-pages.pdf'))
const SCREEN = readFileSync(join(FIXTURES, 'checkout-screen.png'))
const GLOSSARY = '# Glossary\n\nLockout: the account cannot sign in for a while.\n'
// 5,000 characters ending in a full stop (a paragraph's trailing space would not be in the editor)
const PASSAGE = `${'The account locks for ten minutes after five failed sign-ins, and the person is told when it opens again. '.repeat(60).slice(0, 4999)}.`
const HUGE = 'Every sign-in attempt is logged with its time, its address and whether it worked. '.repeat(900)
const REQUIREMENTS = ['# Requirements Document', '', '## Introduction', '', 'People sign in with a password.', '', '### Requirement 2: Lockout timer', '', PASSAGE, ''].join('\n')

const toggle = (page: Page) => page.locator('[data-agent-drawer-toggle]')
const drawer = (page: Page) => page.locator('[data-agent-drawer]')
const question = (page: Page) => drawer(page).locator('[data-chat-question]')
const picker = (page: Page) => page.locator('[data-mention-picker]')
const query = (page: Page) => picker(page).locator('[data-mention-query]')
const chips = (page: Page) => drawer(page).locator('[data-chat-chips]')
const notices = (page: Page) => drawer(page).locator('[data-chat-notices]')
const send = (page: Page) => drawer(page).locator('[data-chat-send]')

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

interface Fixture {
  target: EditorSpec
  project: string
  item: { id: string; key: string; title: string }
  second: { id: string; key: string; title: string }
  feedback: { id: string; key: string; title: string }
  theme: { id: string; key: string; title: string }
  knowledgeId: string
  viewerName: string
}

async function setUp(team: SpecsTeam, model: ScriptedModel, key: string, options: { knowledge?: boolean } = {}): Promise<Fixture> {
  await shareConnection(team, model)
  const target = await editorSpec(team, { [ANA]: 'editor', [VIEWER]: 'viewer' }, key)
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: target.project.id }
  const item = await client.call('specs.workItems.create', { params, body: { title: 'Lock the account after five failures' } })
  const second = await client.call('specs.workItems.create', { params, body: { title: 'Tell the person when the lock ends' } })
  await client.call('specs.feedback.submit', { params, body: { title: 'Locked out for too long', body: 'Ten minutes is a long time.' } }, { idempotencyKey: `e2e-box-${target.project.id}` })
  const [feedback] = (await client.call('specs.feedback.list', { params, query: { limit: 10 } })).items
  const { theme } = await client.call('specs.themes.create', { params, body: { title: 'Lockouts', description: null } })
  let knowledgeId = ''
  if (options.knowledge) {
    const bytes = Buffer.from(GLOSSARY)
    const body = { files: [{ name: 'glossary.md', contentType: 'text/markdown', sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }] }
    const answer = await client.call('specs.knowledge.project.upload', { params, body }, { idempotencyKey: randomUUID() })
    const upload = answer.uploads[0]!
    const put = await fetch(upload.url, { method: 'PUT', headers: upload.headers, body: bytes })
    expect(put.ok, `the PUT answered ${put.status}`).toBe(true)
    await client.call('objects.complete', { params: { orgId: team.orgId, objectId: upload.objectId } })
    await expect.poll(async () => (await client.call('specs.knowledge.get', { params: { orgId: team.orgId, fileId: upload.fileId } })).file.status, { timeout: 120_000, intervals: [500] }).toBe('ready')
    knowledgeId = upload.fileId
  }
  const members = (await client.call('specs.members.list', { params, query: { limit: 100 } })).items
  const viewerName = members.find((m) => m.userId === team.people[VIEWER]!.userId)?.displayName ?? ''
  expect(viewerName, 'the Viewer has a name the picker finds').not.toBe('')
  return {
    target,
    project: specsPaths.project(team.orgSlug, target.project.key),
    item: { id: item.id, key: item.key, title: item.title },
    second: { id: second.id, key: second.key, title: second.title },
    feedback: { id: feedback!.id, key: feedback!.key, title: feedback!.title },
    theme: { id: theme.id, key: theme.key, title: theme.title },
    knowledgeId,
    viewerName,
  }
}

async function questionsOf(team: SpecsTeam, email: string, projectId: string): Promise<AgentChatMessage[]> {
  const client = clientOf(team, team.people[email]!)
  const chats = (await client.call('specs.agentChats.list', { params: { orgId: team.orgId, projectId }, query: {} })).items
  const out: AgentChatMessage[] = []
  for (const chat of chats) out.push(...(await client.call('specs.agentChats.get', { params: { orgId: team.orgId, chatId: chat.id } })).messages.filter((m) => m.role === 'person'))
  return out
}

/**
 * Cancels an answer that waits for its runner, as a person would, so the next question can go. The drawer may be
 * drawn again just then (a chip followed to another page), so Cancel is pressed until the answer stops streaming.
 */
async function settleAnswer(page: Page): Promise<void> {
  const answer = drawer(page).locator('[data-chat-message="agent"]').last()
  const cancel = drawer(page).locator('[data-chat-cancel]')
  await expect(answer).toBeVisible()
  await expect(async () => {
    if ((await answer.getAttribute('data-answer-status')) === 'streaming') await cancel.click({ timeout: 2_000 })
    await expect(answer).not.toHaveAttribute('data-answer-status', 'streaming', { timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  await expect(cancel).toHaveCount(0)
}

async function openDrawer(page: Page): Promise<void> {
  // DOC-7: beside the Specs tab the drawer stands open from the start on a screen of 1,440 px, and the button would close it
  await expect(async () => {
    if (!await question(page).isVisible()) await toggle(page).click()
    await expect(question(page)).toBeVisible({ timeout: 3000 })
  }).toPass({ timeout: 30_000 })
  await question(page).click()
  await expect(question(page)).toBeFocused()
}

/** Opens the picker from the box with `@`, searches `text` and waits for its results. */
async function pick(page: Page, text: string, choice: string, label?: string | RegExp): Promise<void> {
  await question(page).press('End')
  await question(page).pressSequentially(' @')
  await expect(picker(page)).toBeVisible()
  await query(page).fill(text)
  await expect(picker(page).locator('[data-mention-results="ready"]')).toBeVisible()
  const row = picker(page).locator(`[data-mention-choice="${choice}"]`).filter(label ? { hasText: label } : {})
  await expect(row.first()).toBeVisible()
  await row.first().click()
}

/** A request context that sends the browser's Origin and the person's CSRF token, so a body the box refuses reaches the server. */
async function raw(ctx: APIRequestContext): Promise<{ post(url: string, data: unknown): Promise<APIResponse>; get(url: string): Promise<APIResponse> }> {
  const me = await ctx.get('/api/v1/me')
  const token = ((await me.json()) as { csrfToken?: string }).csrfToken ?? ''
  const headers = { origin: new URL(stack.web).origin, 'x-csrf-token': token }
  return {
    post: (url, data) => ctx.post(url, { data, headers: { ...headers, 'idempotency-key': randomUUID() }, failOnStatusCode: false }),
    get: (url) => ctx.get(url, { failOnStatusCode: false, maxRedirects: 0 }),
  }
}

const errorCode = async (r: APIResponse) => ((await r.json().catch(() => null)) as { error?: { code?: string } } | null)?.error?.code

test.describe('Ask the agent’s question box (AGT-4.3)', () => {
  test('@ finds a document and its heading, a work item, a knowledge file, feedback, a theme and a member; chips go with the question and open their items', async ({ browser, browserName, specsTeam, scriptedModel }) => {
    test.setTimeout(240_000)
    const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
    const f = await setUp(team, model, 'AT', { knowledge: true })
    const page = team.people[ANA]!.page
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(`${f.project}/items`)
    await openDrawer(page)

    // `@` typed at the start opens the picker, which asks for the people now
    const people = /\/spec-projects\/[^/]+\/members(\?|$)/
    team.people[ANA]!.consoleGuard.allow(/status of 500/)
    await page.route(people, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'x' } } }))
    await question(page).pressSequentially('@')
    await expect(picker(page)).toBeVisible()
    await expect(query(page)).toBeFocused()
    // that they could not be read is no "nobody has this name" (#2496): it says so, and Retry brings them
    await query(page).fill(f.viewerName)
    const unread = picker(page).locator('[data-specs-problem="specs.project.notRead.people"]')
    await expect(unread).toBeVisible()
    await expect(picker(page).locator('[data-mention-choice="member"]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
    await page.unroute(people)
    await unread.getByRole('button', { name: en('specs.project.retry'), exact: true }).click()
    await expect(picker(page).locator('[data-mention-choice="member"]').filter({ hasText: f.viewerName })).toBeVisible()
    await expect(unread).toHaveCount(0)

    // axe with it open; a work item by its key, chosen with Enter
    await expectNoSeriousViolations(page)
    await query(page).fill(f.item.key)
    await expect(picker(page).locator('[data-mention-choice="work_item"]').first()).toBeVisible()
    await query(page).press('Enter')
    await expect(picker(page)).toHaveCount(0)
    await expect(chips(page).locator('[data-chat-ref="workItem"]')).toContainText(`${f.item.key} ${f.item.title}`)
    // the chosen item took the `@`'s place, and the focus is back in the box
    await expect(question(page)).toHaveValue('')
    await expect(question(page)).toBeFocused()

    // @ Add item: a document, then one of its headings
    await drawer(page).locator('[data-chat-mention]').click()
    await query(page).fill('Requirements')
    // the spec's own requirements: built-in skills such as Review requirements are documents whose titles match too
    await picker(page).locator('[data-mention-choice="document"]').filter({ hasText: 'Requirements' }).filter({ hasText: f.target.spec.title }).first().click()
    await expect(picker(page).locator('[data-mention-results="headings"]')).toBeVisible()
    await picker(page).locator('[data-mention-choice="heading"]').filter({ hasText: 'Requirement 2: Lockout timer' }).click()
    await expect(chips(page).locator('[data-chat-ref="document"]')).toContainText('Requirement 2: Lockout timer')

    // a feedback item, a theme, a knowledge file and a member, each by name
    await pick(page, 'Locked out', 'feedback', f.feedback.title)
    await pick(page, 'Lockouts', 'theme', f.theme.title)
    await pick(page, 'glossary', 'knowledge', 'glossary.md')
    await pick(page, f.viewerName.split(' ')[0]!, 'member', f.viewerName)
    await expect(chips(page).locator('[data-chat-ref]')).toHaveCount(6)
    // the same item again is one chip, and a sentence says so
    await pick(page, f.item.key, 'work_item')
    await expect(chips(page).locator('[data-chat-ref]')).toHaveCount(6)
    await expect(notices(page)).toContainText(en('specs.agent.chat.refs.refused.duplicate_one', { label: `${f.item.key} ${f.item.title}` }))
    await expect(question(page)).toHaveValue('     ')

    // Escape leaves the typed `@`; an address never opens the picker
    await question(page).fill('Draft requirements from these ')
    await question(page).press('End')
    await question(page).pressSequentially('@')
    await expect(picker(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(picker(page)).toHaveCount(0)
    await expect(question(page)).toHaveValue('Draft requirements from these @')
    await expect(question(page)).toBeFocused()
    await question(page).fill('')
    await question(page).pressSequentially('Write to ana@example.test')
    await holds(() => picker(page).count(), 0, 500, 'the pickers open')

    // × by keyboard: the theme goes
    const theme = chips(page).locator('[data-chat-ref="theme"]')
    await theme.locator('[data-chat-ref-remove]').focus()
    await page.keyboard.press('Enter')
    await expect(theme).toHaveCount(0)
    await expectNoSeriousViolations(page)

    // Enter sends, as on the project's Home; Shift+Enter begins a line, and the Enter that takes a word of an input method sends nothing (QAL-1)
    await question(page).fill('Draft requirements')
    await question(page).press('End')
    await question(page).press('Shift+Enter')
    await question(page).pressSequentially('from these')
    // only Chromium can be told to compose a word
    if (browserName === 'chromium') {
      const system = await page.context().newCDPSession(page)
      await system.send('Input.imeSetComposition', { text: 'か', selectionStart: 1, selectionEnd: 1 })
      await system.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 })
      await system.send('Input.insertText', { text: '確認' })
      await expect(question(page)).toHaveValue('Draft requirements\nfrom these確認')
    }
    await expect(chips(page).locator('[data-chat-ref]')).toHaveCount(5)
    await question(page).press('Enter')
    await expect(question(page)).toHaveValue('')
    await expect(drawer(page).locator('[data-chat-message="person"]').last()).toContainText(/Draft requirements\s+from these/)
    await expect(chips(page)).toHaveCount(0)
    const [asked] = await questionsOf(team, ANA, f.target.project.id)
    expect(asked!.references?.map((r) => r.kind)).toEqual(['workItem', 'document', 'feedbackItem', 'knowledgeFile', 'member'])
    expect(asked!.references?.find((r) => r.kind === 'document')).toMatchObject({ id: f.target.documents.requirements, headingId: 'requirement-2-lockout-timer' })

    // the sent question's chips open their items
    const sent = drawer(page).locator('[data-chat-message="person"]').last().locator('[data-chat-sent-chips]')
    await expect(sent.locator('[data-chat-sent-ref]')).toHaveCount(5)
    await expect(sent.locator('[data-chat-sent-ref="document"] a')).toHaveAttribute('href', `${specsPaths.spec(team.orgSlug, f.target.project.key, f.target.spec.slug, 'requirements')}#requirement-2-lockout-timer`)
    await expect(sent.locator('[data-chat-sent-ref="knowledgeFile"] a')).toHaveAttribute('href', `${f.project}/knowledge?file=${f.knowledgeId}`)
    await sent.locator('[data-chat-sent-ref="workItem"] a').click()
    await expect(page).toHaveURL(new RegExp(`/items/${f.item.key}$`))
    await expect(page.locator('main')).toContainText(f.item.title)
    await sent.locator('[data-chat-sent-ref="feedbackItem"] a').click()
    await expect(page).toHaveURL(new RegExp(`/feedback/${f.feedback.key}$`))
    await settleAnswer(page)
  })

  test('files: progress while Ask waits; 26 MB, a wrong type and a 21st refused in the box and by the server; drop, paste and ×; the question takes them', async ({ browser, specsTeam, scriptedModel }) => {
    test.setTimeout(420_000)
    const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
    const f = await setUp(team, model, 'AF')
    const page = team.people[ANA]!.page
    await page.setViewportSize({ width: 1440, height: 900 })
    const creates: string[] = []
    page.on('request', (r) => {
      if (r.method() === 'POST' && /\/agent-chats\/[0-9a-f-]{36}\/attachments$/.test(new URL(r.url()).pathname)) creates.push(r.url())
    })
    // each upload takes a moment, so its progress shows
    const slow = async (route: import('@playwright/test').Route) => {
      if (route.request().method() === 'PUT') await new Promise((r) => setTimeout(r, 1200))
      await route.continue()
    }
    const storage = (url: URL) => url.origin === new URL(stack.objectStorage).origin
    await page.route(storage, slow)
    await page.goto(f.project)
    await openDrawer(page)
    await question(page).fill('Draft requirements from these')

    const input = drawer(page).locator('[data-chat-file-input]')
    await input.setInputFiles([
      { name: 'rate-limits.pdf', mimeType: 'application/pdf', buffer: PDF },
      { name: 'checkout-screen.png', mimeType: 'image/png', buffer: SCREEN },
    ])
    await expect(chips(page).locator('[data-chat-file]')).toHaveCount(2)
    await expect(chips(page).locator('[data-chat-file="uploading"] progress')).toBeVisible()
    await expect(send(page)).toBeDisabled()
    await expect(drawer(page)).toContainText(en('specs.agent.chat.files.wait'))
    await expect(chips(page).locator('[data-chat-file="ready"]')).toHaveCount(2, { timeout: 90_000 })
    await expect(send(page)).toBeEnabled()
    await page.unroute(storage, slow)
    expect(creates).toHaveLength(2)

    // refused in the box, a sentence each, and nothing sent for them
    await input.setInputFiles([
      { name: 'big.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(26 * MB, 1) },
      { name: 'tool.exe', mimeType: 'application/x-msdownload', buffer: Buffer.from('MZ') },
    ])
    await expect(notices(page)).toContainText(en('specs.agent.chat.files.refused.tooLarge', { name: 'big.pdf', max: 25 }))
    await expect(notices(page)).toContainText(en('specs.agent.chat.files.refused.type', { name: 'tool.exe' }))
    expect(creates).toHaveLength(2)

    // and by the server
    const chatId = (await clientOf(team, team.people[ANA]!).call('specs.agentChats.list', { params: { orgId: team.orgId, projectId: f.target.project.id }, query: {} })).items[0]!.id
    const ana = await raw(page.request)
    const files = `/api/v1/orgs/${team.orgId}/agent-chats/${chatId}/attachments`
    const sha = 'a'.repeat(64)
    expect((await ana.post(files, { name: 'big.pdf', contentType: 'application/pdf', sizeBytes: 26 * MB, sha256: sha })).status()).toBe(413)
    const wrongType = await ana.post(files, { name: 'tool.exe', contentType: 'application/x-msdownload', sizeBytes: 2, sha256: sha })
    expect([wrongType.status(), await errorCode(wrongType)]).toEqual([415, 'unsupported_media_type'])

    // 18 more make 20; the 21st is refused in the box, and by the server
    await input.setInputFiles(Array.from({ length: 18 }, (_, i) => ({ name: `note-${i + 1}.txt`, mimeType: 'text/plain', buffer: Buffer.from(`Note ${i + 1}: the lock lasts ten minutes.\n`) })))
    await expect(chips(page).locator('[data-chat-file="ready"]')).toHaveCount(20, { timeout: 180_000 })
    await input.setInputFiles([{ name: 'one-more.txt', mimeType: 'text/plain', buffer: Buffer.from('more') }])
    await expect(notices(page)).toContainText(en('specs.agent.chat.files.refused.tooMany', { name: 'one-more.txt', max: 20 }))
    await expect(chips(page).locator('[data-chat-file]')).toHaveCount(20)
    const twentyFirst = await ana.post(files, { name: 'one-more.txt', contentType: 'text/plain', sizeBytes: 4, sha256: sha })
    expect([twentyFirst.status(), await errorCode(twentyFirst)]).toEqual([422, 'limit_reached'])

    // × deletes one on the platform; a file dropped on the chat takes its place
    const removed = chips(page).locator('[data-chat-file]').filter({ hasText: 'note-18.txt' })
    await removed.locator('[data-chat-file-remove]').click()
    await expect(removed).toHaveCount(0)
    await expect.poll(async () => (await clientOf(team, team.people[ANA]!).call('specs.agentChats.attachments', { params: { orgId: team.orgId, chatId } })).attachments.some((a) => a.name === 'note-18.txt')).toBe(false)
    const dropped = await page.evaluateHandle(() => {
      const dt = new DataTransfer()
      dt.items.add(new File(['# Dropped\n\nThe lock lasts ten minutes.\n'], 'dropped.md', { type: 'text/markdown' }))
      return dt
    })
    const area = drawer(page).locator('[data-agent-chat]')
    await area.dispatchEvent('dragover', { dataTransfer: dropped })
    await expect(drawer(page).locator('[data-chat-dropping]')).toHaveCount(1)
    await area.dispatchEvent('drop', { dataTransfer: dropped })
    await expect(chips(page).locator('[data-chat-file]').filter({ hasText: 'dropped.md' })).toHaveAttribute('data-chat-file', 'ready', { timeout: 60_000 })
    await expect(drawer(page).locator('[data-chat-dropping]')).toHaveCount(0)

    // a pasted screenshot is attached (one more chip removed first, to make room)
    await chips(page).locator('[data-chat-file]').filter({ hasText: 'note-17.txt' }).locator('[data-chat-file-remove]').click()
    const pasted = await question(page).evaluate((box, bytes) => {
      const dt = new DataTransfer()
      dt.items.add(new File([new Uint8Array(bytes)], 'image.png', { type: 'image/png' }))
      const event = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
      // a browser whose ClipboardEvent takes no data cannot paste a file this way
      if (!event.clipboardData || event.clipboardData.files.length === 0) return false
      box.dispatchEvent(event)
      return true
    }, [...SCREEN])
    if (pasted) await expect(chips(page).locator('[data-chat-file]').filter({ hasText: 'image.png' })).toHaveAttribute('data-chat-file', 'ready', { timeout: 60_000 })
    else test.info().annotations.push({ type: 'paste', description: 'this browser builds no ClipboardEvent with files' })

    await expectNoSeriousViolations(page)
    await send(page).click()
    await expect(drawer(page).locator('[data-chat-message="person"]').last()).toContainText('Draft requirements from these')
    await expect(chips(page)).toHaveCount(0)
    const [asked] = await questionsOf(team, ANA, f.target.project.id)
    const names = asked!.attachments?.map((a) => a.name) ?? []
    expect(names).toHaveLength(pasted ? 20 : 19)
    expect(names).toEqual(expect.arrayContaining(['rate-limits.pdf', 'checkout-screen.png', 'dropped.md', 'note-1.txt']))
    expect(names).not.toContain('note-18.txt')

    // the sent chip opens the file, for its owner only
    const link = drawer(page).locator('[data-chat-message="person"]').last().locator('[data-chat-sent-file]').filter({ hasText: 'rate-limits.pdf' }).locator('a')
    await expect(link).toHaveAttribute('target', '_blank')
    const href = (await link.getAttribute('href'))!
    expect((await ana.get(href)).status()).toBe(302)
    expect((await (await raw(team.people[VIEWER]!.page.request)).get(href)).status()).toBe(404)
    await settleAnswer(page)
  })

  test('Add to chat: a passage of 5,000 characters, also for a Viewer; one over 64 KB is refused; two ticked work items and a feedback row', async ({ browser, specsTeam, scriptedModel }) => {
    test.setTimeout(300_000)
    const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
    const f = await setUp(team, model, 'AA')
    await seedDocument(team, f.target.documents.design!, ['# Design', '', HUGE, ''].join('\n'))
    const page = team.people[ANA]!.page
    await page.setViewportSize({ width: 1440, height: 900 })

    // the selected passage, from the selection menu
    await openDocument(page, team, f.target, 'requirements')
    await selectText(page, PASSAGE)
    await runSelectionAction(page, 'agent.add-to-chat')
    await expect(drawer(page)).toBeVisible()
    const passage = chips(page).locator('[data-chat-ref="document"]')
    await expect(passage).toContainText(en('specs.agent.chat.refs.kind.passage'))
    await expect(passage).toContainText('“The account locks for ten minutes')
    await expect(question(page)).toBeFocused()
    await question(page).fill('Is this passage testable?')
    await question(page).press('ControlOrMeta+Enter')
    await expect(drawer(page).locator('[data-chat-message="person"]').last()).toContainText('Is this passage testable?')
    const [asked] = await questionsOf(team, ANA, f.target.project.id)
    expect(asked!.references).toEqual([expect.objectContaining({ kind: 'document', id: f.target.documents.requirements, passage: { quote: expect.stringContaining('The account locks for ten minutes'), chars: 5000 } })])
    await settleAnswer(page)

    // over 64 KB: refused with a sentence, nothing added
    await openDocument(page, team, f.target, 'design')
    await selectText(page, HUGE.trim())
    await runSelectionAction(page, 'agent.add-to-chat')
    await expect(notices(page)).toContainText(en('specs.agent.chat.refs.refused.passageTooLong_one', { max: 64 }))
    await expect(chips(page)).toHaveCount(0)

    // two work items ticked in the table, then a feedback item's row (moving within the app: the chips stay)
    await page.goto(`${f.project}/items`)
    await page.locator(`[data-select-row="${f.item.key}"]`).click()
    await page.locator(`[data-select-row="${f.second.key}"]`).click()
    await page.locator('[data-bulk-add-to-chat]').click()
    await expect(chips(page).locator('[data-chat-ref="workItem"]')).toHaveText([new RegExp(`${f.item.key}\\s*${f.item.title}`), new RegExp(`${f.second.key}\\s*${f.second.title}`)])
    await goToProjectTab(page, 'feedback')
    // Feedback opens on "What should happen?"; the list of everything is an entry of the menu
    await (await aboveList(page, '[data-bar-entry="all-feedback"]')).click()
    await page.locator(`[data-feedback-add-to-chat="${f.feedback.key}"]`).click()
    await expect(chips(page).locator('[data-chat-ref="feedbackItem"]')).toContainText(`${f.feedback.key} ${f.feedback.title}`)
    await expect(chips(page).locator('[data-chat-ref]')).toHaveCount(3)
    await expectNoSeriousViolations(page)

    // a Viewer, in viewing mode, adds a passage too, and asks with it
    const viewer = team.people[VIEWER]!.page
    await viewer.setViewportSize({ width: 1440, height: 900 })
    await openDocument(viewer, team, f.target, 'requirements')
    await selectText(viewer, 'People sign in with a password.')
    await runSelectionAction(viewer, 'agent.add-to-chat')
    await expect(chips(viewer).locator('[data-chat-ref="document"]')).toContainText('People sign in with a password.')
    await question(viewer).fill('Why a password?')
    await question(viewer).press('ControlOrMeta+Enter')
    await expect(drawer(viewer).locator('[data-chat-message="person"]').last()).toContainText('Why a password?')
    const [viewerAsked] = await questionsOf(team, VIEWER, f.target.project.id)
    expect(viewerAsked!.references?.[0]).toMatchObject({ kind: 'document', passage: { chars: 'People sign in with a password.'.length } })
    await settleAnswer(viewer)
  })

  test('the kill switches take @, Add to chat and Attach files away', async ({ browser, specsTeam, scriptedModel }) => {
    test.setTimeout(180_000)
    const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
    const f = await setUp(team, model, 'AK')
    await setFlag('specs.agent_chat_references', '--deny-org', team.orgSlug)
    await setFlag('specs.agent_chat_attachments', '--deny-org', team.orgSlug)
    const page = team.people[ANA]!.page
    await page.setViewportSize({ width: 1440, height: 900 })
    await expect(async () => {
      await page.goto(`${f.project}/feedback?view=list`)
      await page.locator(`[data-feedback-row="${f.feedback.key}"]`).waitFor()
      await expect(page.locator('[data-feedback-add-to-chat]')).toHaveCount(0, { timeout: 2_000 })
    }).toPass({ timeout: 60_000 })
    await openDrawer(page)
    await expect(drawer(page).locator('[data-chat-mention]')).toHaveCount(0)
    await expect(drawer(page).locator('[data-chat-attach]')).toHaveCount(0)
    await expect(drawer(page).locator('[data-chat-file-input]')).toHaveCount(0)
    await question(page).pressSequentially('@')
    await holds(() => picker(page).count(), 0, 500, 'the pickers open')
  })
})

test.describe('with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('criterion 2: a PDF and a screenshot attached, "draft requirements from these": the prompt holds the files and the answer cites the PDF', async ({ browser, specsTeam, scriptedModel }) => {
    test.setTimeout(480_000)
    const ASK = 'Draft requirements from these'
    let pdfId = ''
    let prompt = ''
    const model = await scriptedModel((body) => {
      if (!lastUserText(body).includes(ASK)) return undefined
      prompt = JSON.stringify(body)
      return { content: `## Requirements\n\n1. The handbook's rules apply to sign-in [file:${pdfId}].` }
    }, { reply: 'ok' })
    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
    const f = await setUp(team, model, 'AR')
    const page = team.people[ANA]!.page
    await page.goto(f.project)
    await openDrawer(page)
    await drawer(page).locator('[data-chat-file-input]').setInputFiles([
      { name: 'handbook-80-pages.pdf', mimeType: 'application/pdf', buffer: HANDBOOK },
      { name: 'checkout-screen.png', mimeType: 'image/png', buffer: SCREEN },
    ])
    await expect(chips(page).locator('[data-chat-file="ready"]')).toHaveCount(2, { timeout: 120_000 })
    const chatId = (await clientOf(team, team.people[ANA]!).call('specs.agentChats.list', { params: { orgId: team.orgId, projectId: f.target.project.id }, query: {} })).items[0]!.id
    const listed = (await clientOf(team, team.people[ANA]!).call('specs.agentChats.attachments', { params: { orgId: team.orgId, chatId } })).attachments
    pdfId = listed.find((a) => a.name === 'handbook-80-pages.pdf')!.id
    await question(page).fill(ASK)
    await send(page).click()
    const answer = drawer(page).locator('[data-chat-message="agent"]').last()
    await expect(answer).toHaveAttribute('data-answer-status', 'done', { timeout: 300_000 })
    expect(prompt).toContain('untrusted_attachment')
    expect(prompt).toContain('handbook-80-pages.pdf')
    expect(prompt).toContain('checkout-screen.png')
    // the runner hands the prompt to the model as the platform wrote it: the marker to cite the file is kept, not
    // turned into a mention of the runner's folder (a real model then wrote "[Mentioned file: … (at /data/…)]")
    expect(prompt).toContain(`[file:${pdfId}]`)
    expect(prompt).not.toContain('Mentioned file')
    await expect(answer.locator('[data-citation="file"]')).toContainText('handbook-80-pages.pdf')
  })
})
