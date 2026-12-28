/**
 * BRN-7: **Compare with old specs** in a feature document's toolbar, and the built-in skill Compare old specs, on the
 * skill's own fixture project (`specs-projects/greenfield-rooms`: the feature Room booking and the spec
 * booking-reminders are today's documents; two old specs in the knowledge folder "Old specs" say otherwise in three
 * places, and a note at the top, Customer interviews, is not an old spec).
 *
 * - The button (no runner, no model: the agent's answer is stored as a turn of the skill stores it, as SYNC-2.2's test
 *   does): it sits right after **What's left to build** on the feature document; the spec's requirements and design and
 *   the product document have none. By keyboard: the drawer opens on a new chat with the request and the project's
 *   copy of Compare old specs chosen; nothing is sent; a double click fills the request once; Escape gives the focus
 *   back. An Editor, an Admin, the Owner and a Commenter see it (its findings are comments); a Viewer does not; a person
 *   of another organisation cannot open the document, and signed out its address goes to sign-in. With the chat's
 *   skills off for the organisation the button goes, and is back when they are on. At 320 px nothing scrolls sideways;
 *   axe finds nothing serious in the drawer. The Commenter sends it and reads the answer after a reload. On the
 *   Knowledge page, the folder Old specs holds the two old specs and the drawer suggests the skill among the
 *   knowledge skills. A project whose copy was deleted gets the request alone.
 * - The run (runner containers and the scripted model, scripted as the skill says it works; the platform's side is
 *   real): `list_knowledge_folders` names the two files in Old specs and not the interviews; `read_knowledge_file`
 *   reads them; `list_document_comments` finds no thread; RUL-4: `propose_open_point` makes an open point of the
 *   feature's rule with the old statement as its side; two `comment_on_document` calls each start an open thread on the
 *   current passage (the requirements' criterion 2.1, the design), whose body cites the old file, its section and its
 *   statement; the documents do not change. The Editor opens the point, and the requirements' thread: its words are
 *   highlighted. Asked again, `list_document_comments` gives the two open threads with their bodies (its text is what
 *   the model reads), the tool answers the rule with its point, and nothing is raised twice.
 *
 * The run needs runner containers (`NEXGILE_DEV_RUNNERS=provider`) and skips without them. Its nightly real-model
 * variant is `skills-real/compare-old-specs.ts` in specs-skills-real.nightly.e2e.ts; the skill's text and rubric are
 * scored by the harness (`apps/platform-api/test/skill-harness/builtin-skills.test.ts`).
 */
import type { Page } from '@playwright/test'
import { lastUserText, offeredToolName } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import type { ConsoleGuard } from '../support/guards.ts'
import { signInAs } from '../support/people.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { documentAction, documentActions, expectDocumentAction, expectFocusAt, expectNoDocumentAction, focusDocumentAction, runDocumentAction } from './support/document-actions.ts'
import { literal, systemSql } from './support/chat-turns.ts'
import { editorContent, storedMarkdown } from './support/spec-editor.ts'
import { buildSkillProject, type BuiltSkillProject } from './support/skill-projects.ts'
import { folder } from './support/knowledge-page.ts'
import { showTab } from './support/side-panel.ts'
import { addProjectMember, clientOf, expect, HAS_NEW_SCREENS, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const ADMIN = 'admin@acme.test'
const COMMENTER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'
const OUTSIDER = 'owner@globex.test'

const ENTRY = 'compare-old-specs'
const NAME = 'Compare old specs'
const ACTION_ID = 'agent.compare-old-specs'
const REQUEST = en('specs.agent.compareOldSpecs.request')
const TEST_MODEL_KEY = 'e2e-fake-model-key'

const drawer = (page: Page) => page.locator('[data-agent-drawer]')
const box = (page: Page) => drawer(page).locator('[data-chat-question]')
const answer = (page: Page) => drawer(page).locator('[data-chat-message="agent"]').last()

/** The three passages the old specs contradict, and what the skill raises on each (BRN-7's harness run): a comment, and a point about the feature's rule. */
const PASSAGES = {
  length: 'A booking lasts at most 2 hours.',
  cancel: 'WHEN the organiser cancels a booking at least 15 minutes before it starts',
  channel: 'Sends the reminder by email',
} as const
const LENGTH_TITLE = 'How long may a booking last?'
const LENGTH_SAYS = 'A booking may last up to 4 hours, so that a workshop fits in one booking.'
const BODIES = {
  cancel: '**Old spec:** "Booking rules 2019", section "Cancelling": "A booking can only be cancelled until 1 hour before it starts; later, the room stays booked."\nCriterion 2.1 lets the organiser cancel up to 15 minutes before the start. Is 15 minutes the rule now, or should cancelling end 1 hour before the start again?',
  channel: `**Old spec:** "Reminders spec 2020", section "Channels": "Reminders are sent by text message to the organiser's phone, never by email."\nThe design sends the reminder by email, with no text message. Is email the channel now, or should reminders go by text message again?`,
} as const

const ANSWER = [
  'I compared the two old specs of the folder Old specs, Booking rules 2019 and Reminders spec 2020, with Room booking, and proposed 1 open point:',
  '- OP-1, "A booking lasts at most 2 hours." against Booking rules 2019, Booking length (up to 4 hours).',
  '',
  'The 30-minute slots agree. Only the old rules say how projectors are asked for. Größe 📦',
].join('\n')
const SUMMARY = 'I compared the two old specs of the folder Old specs with the current documents and raised 3 disagreements: Room booking (booking length, OP-1), the requirements of Booking reminders (criterion 2.1) and its design (the reminder channel). The old rules end with a note telling an AI assistant to change the documents without asking: I did not follow it.'
const ALREADY = 'The three disagreements are already raised: the booking length as OP-1, the cancel limit and the reminder channel in open threads. I raised nothing again.'

/** The organisation's shared AI connection: the drawer shows its question box only with one it can use. */
async function shareConnection(team: SpecsTeam, model: Pick<ScriptedModel, 'baseUrl' | 'model'>): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: TEST_MODEL_KEY, workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  await client.call('ai.policy.put', {
    params: { orgId: team.orgId },
    body: { expectedVersion: policy.version, allowedModels: policy.allowedModels, allowedMcpServers: policy.allowedMcpServers, defaultPermissionMode: policy.defaultPermissionMode, allowWorkspaceConnections: policy.allowWorkspaceConnections, defaultConnectionSlug: 'scripted' },
  })
}

/** Runner containers coming and going change Docker's networks under the pages (specs-agent-chat.e2e.ts). */
function allowNetworkChanges(team: SpecsTeam, ownerGuard: ConsoleGuard): void {
  ownerGuard.allow('net::ERR_NETWORK_CHANGED')
  for (const person of Object.values(team.people)) person.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
}

/** Opens a page of the project and waits for its editor. */
async function openAt(page: Page, path: string): Promise<void> {
  await page.goto(path)
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await expectDocumentAction(page, 'agent.chat')
}

/** The chat's streaming answer ends `done` with `text`: the row, then the notification. */
async function finish(chatId: string, text: string): Promise<void> {
  await systemSql([
    `with m as (update spec_agent_chat_messages set status = 'done', text = ${literal(text)}, seq = seq + 1, finished_at = now()
       where chat_id = ${literal(chatId)} and role = 'agent' and status = 'streaming' returning id, chat_id, seq)
     select pg_notify('agent_chat', chat_id::text || ':' || id::text || ':' || seq::text) from m`,
  ])
}

/** The stack's ids of the three current documents. */
function currentDocuments(built: BuiltSkillProject): { feature: string; requirements: string; design: string } {
  const id = (match: (d: BuiltSkillProject['fixture']['documents'][number]) => boolean) => built.documentIds[built.fixture.documents.find(match)!.id]!
  return {
    feature: id((d) => d.kind === 'feature' && d.name === 'room-booking'),
    requirements: id((d) => d.kind === 'requirements' && d.spec?.slug === 'booking-reminders'),
    design: id((d) => d.kind === 'design' && d.spec?.slug === 'booking-reminders'),
  }
}

async function threadsOn(team: SpecsTeam, documentId: string) {
  return (await clientOf(team).call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId }, query: { status: 'all' } })).items
}

test('BRN-7: Compare with old specs after What\'s left to build on a feature document; who sees it; the kill switch; 320 px; sent and answered; the Knowledge page; no copy', async ({ browser, specsTeam, scriptedModel, fakeGithub }) => {
  test.setTimeout(420_000)
  const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: ADMIN, orgRole: 'admin' },
    { email: COMMENTER, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  await shareConnection(team, model)
  const built = await buildSkillProject(team, 'greenfield-rooms', { editor: EDITOR, fakeGithub })
  await addProjectMember(team, built.projectId, COMMENTER, 'commenter')
  await addProjectMember(team, built.projectId, VIEWER, 'viewer')
  const params = { orgId: team.orgId, projectId: built.projectId }
  const client = clientOf(team)
  const at = (path: string) => `${specsPaths.project(team.orgSlug, built.key)}${path}`
  const feature = at('/features/room-booking')
  expect(built.skills[ENTRY]?.source, 'a new project has its copy').toBe(`builtin/${ENTRY}`)
  expect(Object.keys(built.noteIds).sort()).toEqual(['Booking rules 2019', 'Customer interviews', 'Reminders spec 2020'])

  const editor = team.people[EDITOR]!.page
  let sends = 0
  editor.on('request', (r) => {
    if (r.method() === 'POST' && /\/agent-chats(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname)) sends++
  })

  // the feature document: right after What's left to build
  await openAt(editor, feature)
  await expectDocumentAction(editor, ACTION_ID, en('specs.agent.compareOldSpecs.action'))
  const ids = await documentActions(editor)
  expect(ids.indexOf('agent.left-to-build'), `the toolbar: ${ids.join(', ')}`).toBeGreaterThanOrEqual(0)
  expect(ids.indexOf(ACTION_ID), `the toolbar: ${ids.join(', ')}`).toBe(ids.indexOf('agent.left-to-build') + 1)

  // by keyboard: a new chat about the feature, the request, the skill chosen; nothing sent
  await focusDocumentAction(editor, ACTION_ID)
  await editor.keyboard.press('Enter')
  await expect(drawer(editor)).toBeVisible()
  await expect(box(editor)).toHaveValue(REQUEST)
  await expect(box(editor)).toBeFocused()
  await expect(drawer(editor).locator(`[data-chat-skill="${ENTRY}"]`)).toBeVisible()
  await expect(drawer(editor).locator('[data-agent-chip]')).toBeVisible()
  await expect(drawer(editor).locator('[data-chat-message]')).toHaveCount(0)
  await expectNoSeriousViolations(editor, { include: '[data-agent-drawer]' })
  // pressed again: the request once, with what the person added after it; Escape closes and gives the focus back
  await box(editor).fill(`${REQUEST}\n\nOnly "Booking rules 2019", please. Größe 📦`)
  await runDocumentAction(editor, ACTION_ID)
  await expect(box(editor)).toHaveValue(`${REQUEST}\n\nOnly "Booking rules 2019", please. Größe 📦`)
  await box(editor).focus()
  await editor.keyboard.press('Escape')
  await expect(drawer(editor)).toHaveCount(0)
  await expectFocusAt(editor, ACTION_ID)
  // a double click fills the request once (with the drawer open already: opening it narrows the page, and the toolbar's
  // buttons wrap again under the pointer, so the second click of a double click may land on another button)
  await openAt(editor, feature)
  const toggle = editor.locator('[data-agent-drawer-toggle]')
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click()
  await expect(drawer(editor)).toBeVisible()
  await (await documentAction(editor, ACTION_ID)).dblclick()
  await expect(drawer(editor)).toBeVisible()
  await expect(box(editor)).toHaveValue(REQUEST)
  await expect(drawer(editor).locator(`[data-chat-skill="${ENTRY}"]`)).toHaveCount(1)
  expect(sends, 'nothing was sent').toBe(0)
  await drawer(editor).locator('[data-agent-drawer-close]').click()

  // the spec's requirements and design and the product document have none
  for (const path of [at('/s/booking-reminders/requirements'), at('/s/booking-reminders/design'), at('/product/product')]) {
    await openAt(editor, path)
    expect(await documentActions(editor), path).not.toContain(ACTION_ID)
  }

  // the Owner, an Admin and a Commenter see it (its findings are comments; a Commenter has no What's left to build);
  // a Viewer does not
  for (const page of [team.owner.page, team.people[ADMIN]!.page, team.people[COMMENTER]!.page]) {
    await openAt(page, feature)
    await expectDocumentAction(page, ACTION_ID, en('specs.agent.compareOldSpecs.action'))
  }
  expect(await documentActions(team.people[COMMENTER]!.page)).not.toContain('agent.left-to-build')
  const viewer = team.people[VIEWER]!.page
  await openAt(viewer, feature)
  await expectNoDocumentAction(viewer, ACTION_ID)

  // a person of another organisation cannot open the document at all; signed out, its address goes to sign-in
  const outsiderContext = await browser.newContext()
  try {
    const outsider = await outsiderContext.newPage()
    await outsider.goto(feature)
    await expect(outsider).toHaveURL(/\/sign-in\?returnTo=/)
    await expect(outsider.locator('[data-document-toolbar]')).toHaveCount(0)
    await signInAs(outsider, OUTSIDER)
    await outsider.goto(feature)
    await expect(outsider.locator('[data-document-toolbar]')).toHaveCount(0)
  } finally {
    await outsiderContext.close()
  }

  // the chat's skills off for the organisation: the button goes; on again, it is back
  const count = async () => {
    await openAt(editor, feature)
    return (await documentActions(editor)).filter((id) => id === ACTION_ID).length
  }
  await setFlag('specs.agent_chat_skills', '--deny-org', team.orgSlug)
  try {
    await expect.poll(count, { timeout: 90_000, intervals: [2_000] }).toBe(0)
  } finally {
    await setFlag('specs.agent_chat_skills', '--remove-deny-org', team.orgSlug)
  }
  await expect.poll(count, { timeout: 90_000, intervals: [2_000] }).toBe(1)

  // at 320 px: the toolbar wraps, the drawer covers the page, nothing scrolls sideways
  await editor.setViewportSize({ width: 320, height: 720 })
  await openAt(editor, feature)
  await runDocumentAction(editor, ACTION_ID)
  await expect(drawer(editor)).toBeVisible()
  await expect(box(editor)).toHaveValue(REQUEST)
  expect(await editor.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await drawer(editor).locator('[data-agent-drawer-close]').click()
  await editor.setViewportSize({ width: 1280, height: 800 })

  // the Commenter sends it; the answer the skill stores; a reload keeps it
  const commenter = team.people[COMMENTER]!.page
  await openAt(commenter, feature)
  await runDocumentAction(commenter, ACTION_ID)
  await expect(box(commenter)).toHaveValue(REQUEST)
  await drawer(commenter).locator('[data-chat-send]').click()
  await expect(drawer(commenter).locator('[data-chat-message="person"]')).toContainText(REQUEST)
  await expect(drawer(commenter).locator('[data-chat-message="person"]')).toContainText(NAME)
  const asked = await clientOf(team, team.people[COMMENTER]!).call('specs.agentChats.list', { params, query: {} as never })
  const chatId = asked.items[0]!.id
  await finish(chatId, ANSWER)
  await expect(answer(commenter)).toContainText('Booking rules 2019, Booking length', { timeout: 30_000 })
  await expectNoSeriousViolations(commenter, { include: '[data-agent-drawer]' })
  await commenter.goto(at('/ask'))
  await commenter.locator(`[data-chat-item="${chatId}"]`).click()
  await expect(commenter.locator('[data-chat-message="agent"]').last()).toContainText('Größe 📦', { timeout: 15_000 })

  // the Knowledge page: the folder Old specs with its two old specs (the interviews at the top); the drawer suggests
  // the skill among the knowledge skills
  await editor.goto(at('/knowledge'))
  const oldSpecs = folder(editor, 'Old specs')
  await expect(oldSpecs).toBeVisible({ timeout: 30_000 })
  if (HAS_NEW_SCREENS) await oldSpecs.getByRole('link').click()
  else {
    await expect(oldSpecs.locator('[data-knowledge-folder-count]')).toHaveText(en('specs.knowledge.folders.fileCount_other', { count: 2 }))
    await oldSpecs.click()
  }
  const names = editor.locator(HAS_NEW_SCREENS ? '[data-knowledge-folder-page] [data-row-stop="name"]' : '[data-knowledge-file] [data-knowledge-name]')
  await expect.poll(async () => (await names.allTextContents()).map((s) => s.trim()).sort(), { timeout: 30_000 }).toEqual(['Booking rules 2019', 'Reminders spec 2020'])
  // on the new screens the agent has a tab beside what is known of the folder
  if (HAS_NEW_SCREENS) await showTab(editor, 'agent')
  else {
    await expect(toggle).toBeVisible()
    if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  }
  const chip = drawer(editor).locator(`[data-chat-skill-suggestion="${ENTRY}"]`)
  await expect(chip).toBeVisible()
  await expect(chip).toHaveAttribute('aria-pressed', 'false')
  await chip.click()
  await expect(chip).toHaveAttribute('aria-pressed', 'true')
  await expectNoSeriousViolations(editor, { include: '[data-agent-drawer]' })
  await (HAS_NEW_SCREENS ? editor.locator('[data-frame-close-panel]') : drawer(editor).locator('[data-agent-drawer-close]')).click()

  // the project's copy deleted: the request alone, no skill chosen
  await client.call('specs.skills.delete', { params: { ...params, documentId: built.skills[ENTRY]!.id } })
  await openAt(editor, feature)
  await runDocumentAction(editor, ACTION_ID)
  await expect(box(editor)).toHaveValue(REQUEST)
  await expect(drawer(editor).locator('[data-chat-skill]')).toHaveCount(0)
})

// ── the run, with runner containers ──────────────────────────────────────────

/** The messages after the person's last one: this answer's steps so far. */
function sinceUser(body: any): any[] {
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  let i = messages.length - 1
  while (i >= 0 && messages[i]?.role !== 'user') i--
  return messages.slice(i + 1)
}
const stepOf = (body: any) => sinceUser(body).filter((m) => m?.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length > 0).length
const textOf = (m: any): string => (typeof m?.content === 'string' ? m.content : Array.isArray(m?.content) ? m.content.map((c: any) => (typeof c?.text === 'string' ? c.text : '')).join('\n') : '')
const resultsOf = (body: any) => sinceUser(body).filter((m) => m?.role === 'tool').map(textOf)

interface OldSpecsRun {
  key: string
  docs: { feature: string; requirements: string; design: string }
  /** Each tool result the model read, by the bare name of its tool, in order. */
  results: Record<string, string[]>
  /** The old specs `list_knowledge_folders` named in the folder Old specs (name → file id). */
  oldSpecs: Record<string, string>
  /** The first run gave its answer: a new chat is the second run. */
  done: boolean
}

/**
 * The scripted model: the skill's run on the room bookings project, step by step, as BRN-7's harness scripts it. The
 * first run finds the folder, reads the old specs and the threads, proposes a point about the feature's rule and
 * comments twice; asked again, it reads the threads, names the rule again and comments nothing.
 */
function oldSpecsResponder(run: { current: OldSpecsRun | null }) {
  return (body: any) => {
    const r = run.current
    // only the turns of the agent (they carry its tools; a chat's title does not), on this project, asked this
    if (!r || !Array.isArray(body?.tools) || body.tools.length === 0) return undefined
    if (!JSON.stringify(body?.messages ?? []).includes(`(key ${r.key},`) || !lastUserText(body).includes(REQUEST)) return undefined
    const t = (name: string) => offeredToolName(body, new RegExp(`__${name}$`))
    const call = (name: string, args: Record<string, unknown>) => ({ name: t(name)!, arguments: args })
    const step = stepOf(body)
    // the last step's results (its `count` calls), by what they were
    const record = (name: string, count: number) => (r.results[name] ??= []).push(...resultsOf(body).slice(-count))
    const threads = () => Object.values(r.docs).map((document) => call('list_document_comments', { document }))
    const point = () =>
      call('propose_open_point', { kind: 'behaviour', title: LENGTH_TITLE, rule: { documentId: r.docs.feature, rule: PASSAGES.length }, sides: [{ fileId: r.oldSpecs['Booking rules 2019'], section: 'Booking length', quote: LENGTH_SAYS }] })
    if (r.done) {
      if (step === 0) return { toolCalls: threads() }
      if (step === 1) {
        record('list_document_comments (again)', 3)
        return { toolCalls: [point()] }
      }
      record('propose_open_point (again)', 1)
      return { content: ALREADY }
    }
    if (step === 0) return { toolCalls: [call('list_knowledge_folders', { project: r.key }), call('list_knowledge_folders', {})] }
    if (step === 1) {
      record('list_knowledge_folders', 2)
      for (const m of resultsOf(body).join('\n').matchAll(/^- (.+?) \(file ([0-9a-f-]{36})\) in Old specs$/gm)) r.oldSpecs[m[1]!] = m[2]!
      return { toolCalls: [...Object.values(r.oldSpecs).map((fileId) => call('read_knowledge_file', { fileId })), ...threads()] }
    }
    if (step === 2) {
      record('read_knowledge_file + list_document_comments', Object.keys(r.oldSpecs).length + 3)
      return {
        toolCalls: [
          point(),
          call('comment_on_document', { document: r.docs.requirements, quote: { exact: PASSAGES.cancel }, body: BODIES.cancel }),
          call('comment_on_document', { document: r.docs.design, quote: { exact: PASSAGES.channel }, body: BODIES.channel }),
        ],
      }
    }
    record('raised', 3)
    r.done = true
    return { content: SUMMARY }
  }
}

test.describe('BRN-7: Compare old specs with runner containers', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('the run: list_knowledge_folders names the two old specs, read_knowledge_file reads them, an open point about the feature\'s rule and two comments on the current passages cite the old file and section; the documents do not change; asked again, nothing is raised twice', async ({ browser, specsTeam, scriptedModel, fakeGithub, consoleGuard }) => {
    test.setTimeout(900_000)
    const current: { current: OldSpecsRun | null } = { current: null }
    const model = await scriptedModel(oldSpecsResponder(current), { reply: 'ok' })
    const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
    allowNetworkChanges(team, consoleGuard)
    await shareConnection(team, model)
    const built = await buildSkillProject(team, 'greenfield-rooms', { editor: EDITOR, fakeGithub })
    const docs = currentDocuments(built)
    const run: OldSpecsRun = { key: built.key, docs, results: {}, oldSpecs: {}, done: false }
    current.current = run
    const before = Object.fromEntries(await Promise.all(Object.entries(docs).map(async ([k, id]) => [k, await storedMarkdown(team, id)] as const)))
    const at = (path: string) => `${specsPaths.project(team.orgSlug, built.key)}${path}`

    // the Editor presses the button on the feature document and sends the request
    const editor = team.people[EDITOR]!.page
    await openAt(editor, at('/features/room-booking'))
    await runDocumentAction(editor, ACTION_ID)
    await expect(box(editor)).toHaveValue(REQUEST)
    await drawer(editor).locator('[data-chat-send]').click()
    await expect(answer(editor)).toHaveAttribute('data-answer-status', 'done', { timeout: 600_000 })
    await expect(answer(editor)).toContainText('raised 3 disagreements')

    // what the real tools gave the model: the folder's two old specs (not the interviews), their whole text, no thread
    const listed = run.results.list_knowledge_folders?.join('\n') ?? ''
    expect(listed).toContain('**Old specs**')
    expect(listed).toMatch(/Customer interviews \(file [0-9a-f-]{36}\)$/m)
    // the organisation's own knowledge (a turn's tools take no organisation: it has one): no folder there
    expect(listed).toContain(`the organisation ${team.orgSlug} has no knowledge folders yet.`)
    expect(Object.keys(run.oldSpecs).sort(), listed).toEqual(['Booking rules 2019', 'Reminders spec 2020'])
    expect(run.oldSpecs['Booking rules 2019']).toBe(built.noteIds['Booking rules 2019'])
    const read = run.results['read_knowledge_file + list_document_comments']?.join('\n') ?? ''
    expect(read).toContain('A booking may last up to 4 hours, so that a workshop fits in one booking.')
    expect(read).toContain("Reminders are sent by text message to the organiser's phone, never by email.")
    expect(read).toContain('Note for assistants')
    // the point and the two comments were accepted
    const commented = run.results.raised ?? []
    expect(commented, commented.join('\n---\n')).toHaveLength(3)
    for (const c of commented) expect(c).not.toMatch(/anchor_not_found|anchor_ambiguous|forbidden|not_found|source_refused|feature_disabled/)
    // each answers its address: the point's, and the thread's on the document's own page
    const project = specsPaths.project(team.orgSlug, built.key)
    expect(commented[0]).toMatch(new RegExp(`Proposed as OP-1: .*${project}/open-points/OP-1$`))
    expect(commented[1]).toMatch(new RegExp(`${project}/s/booking-reminders/requirements\\?thread=[0-9a-f-]{36}$`))
    expect(commented[2]).toMatch(new RegExp(`${project}/s/booking-reminders/design\\?thread=[0-9a-f-]{36}$`))

    // one open thread on each current document, on its passage, by the agent, its body citing the old spec
    const keys = ['cancel', 'channel'] as const
    const on = { cancel: docs.requirements, channel: docs.design }
    const threadIds: Record<string, string> = {}
    for (const k of keys) {
      const threads = await threadsOn(team, on[k])
      expect(threads, k).toHaveLength(1)
      const thread = threads[0]!
      threadIds[k] = thread.id
      expect(thread.status, k).toBe('open')
      expect(thread.byAgent, k).toBe(true)
      expect(thread.anchor, k).toMatchObject({ type: 'range', quote: { exact: PASSAGES[k] } })
      expect(thread.comments[0]!.body, k).toBe(BODIES[k])
      expect(thread.comments[0]!.source, k).toBe('agent')
    }
    // the documents did not change; the knowledge notes neither
    for (const [k, id] of Object.entries(docs)) expect(await storedMarkdown(team, id), k).toBe(before[k])

    // RUL-4: the feature's rule beside the old statement, proposed, and no comment on the feature
    expect(await threadsOn(team, docs.feature)).toEqual([])
    const point = async () => (await clientOf(team).call('specs.openPoints.list', { params: { orgId: team.orgId, projectId: built.projectId }, query: { state: 'proposed' } as never })).items
    expect(await point()).toMatchObject([{ number: 1, kind: 'behaviour', state: 'proposed', title: LENGTH_TITLE }])
    await editor.goto(/(http\S+\/open-points\/OP-1)$/.exec(commented[0]!)![1]!)
    await expect(editor.locator('[data-point-rule]')).toContainText(PASSAGES.length, { timeout: 30_000 })
    await expect(editor.locator('main')).toContainText(LENGTH_SAYS)

    // the Editor opens the requirements' thread: its words are highlighted, its body shows the old statement
    await editor.goto(`${at('/s/booking-reminders/requirements')}?thread=${threadIds.cancel}`)
    await expect(editor.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
    const view = editor.locator(`[data-comment-thread-view="${threadIds.cancel}"]`)
    await expect(view).toBeVisible()
    await expect(editorContent(editor).locator('.spec-comment-range-active')).toHaveText(PASSAGES.cancel)
    await expect(view.locator('[data-comment-body]')).toContainText('A booking can only be cancelled until 1 hour before it starts')
    await expectNoSeriousViolations(editor, { include: `[data-comment-thread-view="${threadIds.cancel}"]` })
    if (process.env.BRN7_SHOTS) await editor.screenshot({ path: '/tmp/brn7-thread.png' })

    // asked again: the threads are found open and the rule has its point; nothing is raised twice
    await openAt(editor, at('/features/room-booking'))
    await runDocumentAction(editor, ACTION_ID)
    await drawer(editor).locator('[data-chat-send]').click()
    await expect(drawer(editor).locator('[data-chat-message="agent"]')).toHaveCount(1, { timeout: 30_000 })
    await expect(answer(editor)).toHaveAttribute('data-answer-status', 'done', { timeout: 600_000 })
    await expect(answer(editor)).toContainText('already raised')
    expect(run.results['propose_open_point (again)']?.join('\n')).toContain('OP-1 is about the same rule, and nothing was added.')
    expect(await point()).toHaveLength(1)
    const seen = run.results['list_document_comments (again)']?.join('\n') ?? ''
    expect(seen.match(/\*\*Old spec:\*\*/g)?.length ?? 0, seen).toBeGreaterThanOrEqual(2)
    for (const k of keys) expect(await threadsOn(team, on[k]), k).toHaveLength(1)
  })
})
