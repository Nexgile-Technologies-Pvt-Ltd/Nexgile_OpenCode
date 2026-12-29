/**
 * TRC-9 (#936) on the local stack: text that rests on a file which only one person of the project may read. The file is a contract
 * that the Editor keeps to themself (SCP-2), and the agent's turn reads and writes with the token that platform-api hands it.
 *
 * - What the turn writes waits under its chat: nobody else has it. **Cancel** drops a text, **Send anyway** writes it and marks the
 *   document for everybody without the file's name, **Leave out this source's content** has the chat write again without the file.
 * - **Suggest this change** on a card asks in a dialog: Escape changes nothing, the second time it goes through.
 * - With the mark, downloading the spec asks first, and so does an earlier version. The Admin takes the mark away with a reason.
 * - All texts of the person are on one page, linked from the project's home: decided here by keyboard alone at 320 px, and in a second
 *   tab that still shows them.
 * axe on each step.
 */
import { createHash, randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { runDocumentAction } from './support/document-actions.ts'
import { finishWith, shareConnection } from './support/chat-turns.ts'
import { editorSpec, openDocument, seedDocument, type EditorSpec } from './support/spec-editor.ts'
import { clientOf, expect, openShown, reloadShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'
import { downloadMenu, specDownload } from './support/spec-download.ts'
import { askedChat, callTool, turnClient, turnToken } from './support/turn-tools.ts'
import { openPanel, showTab } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const KEY = 'RST'
const FILE = 'Contract with Exampleville.md'
const CONTRACT = '# Contract\n\n## Payment\n\nInvoices are paid within 47 days of the order.\n'
const MAIL = 'The shop SHALL send an invoice by email.'
const PAPER = 'The shop SHALL send an invoice on paper.'
const KEPT = 'The shop SHALL keep each invoice for ten years.'
const REQUIREMENTS = `# Requirements Document\n\n## Introduction\n\nPaying.\n\n### Requirement 1: Invoices\n\n**User Story:** As a customer, I want an invoice, so that I can pay.\n\n#### Acceptance Criteria\n\n1. ${MAIL}\n2. ${PAPER}\n3. ${KEPT}\n`

const r = (key: string, values?: Record<string, string | number>) => en(`specs.restricted.${key}`, values)
const held = (page: Page) => page.locator('[data-held-text]')
const mark = (page: Page) => page.locator('[data-document-mark]')
const question = (page: Page) => page.locator('dialog[data-settings-dialog="restricted-sources"]')
const suggestions = (page: Page) => page.locator('[data-suggestions-panel] [data-suggestion-id]')
const cutOff = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

interface At {
  target: EditorSpec
  fileId: string
}
/** A project with a spec, and a contract that the Editor alone may read. */
async function setUp(team: SpecsTeam): Promise<At> {
  const target = await editorSpec(team, { [EDITOR]: 'editor', [VIEWER]: 'viewer' }, KEY)
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  const client = clientOf(team, team.people[EDITOR]!)
  const bytes = Buffer.from(CONTRACT, 'utf8')
  const params = { orgId: team.orgId, projectId: target.project.id }
  const files = [{ name: FILE, contentType: 'text/markdown', sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }]
  const to = (await client.call('specs.knowledge.project.upload', { params, body: { files } }, { idempotencyKey: randomUUID() })).uploads[0]!
  expect((await fetch(to.url, { method: 'PUT', headers: to.headers, body: bytes })).ok).toBe(true)
  await client.call('objects.complete', { params: { orgId: team.orgId, objectId: to.objectId } })
  await expect.poll(async () => (await client.call('specs.knowledge.get', { params: { orgId: team.orgId, fileId: to.fileId } })).file.status, { timeout: 60_000, intervals: [500] }).toBe('ready')
  await client.call('specs.demandLists.create', { params, body: { name: 'Contract', kind: 'contract', fileIds: [to.fileId], people: [] } }, { idempotencyKey: randomUUID() })
  return { target, fileId: to.fileId }
}

/** A chat of the Editor whose answer read the contract; `write` calls the tools that write, and the answer ends. */
async function answered(team: SpecsTeam, at: At, text: string, write: (call: (name: string, args: Record<string, unknown>) => Promise<string>) => Promise<void>, proposals?: Parameters<typeof finishWith>[2]['proposals']): Promise<string> {
  const turn = await askedChat(team, EDITOR, at.target.project.id, text)
  const mcp = await turnClient(await turnToken({ userId: userIdOf(team, EDITOR), orgId: team.orgId, projectId: at.target.project.id, ...turn }))
  try {
    expect((await callTool(mcp, 'read_knowledge_file', { fileId: at.fileId })).isError).toBeFalsy()
    // SSK-2.2: no write to requirements before their writing rules were read
    expect((await callTool(mcp, 'read_skill', { project: KEY, skill: 'requirements-writing-rules' })).isError).toBeFalsy()
    await write(async (name, args) => JSON.stringify(await callTool(mcp, name, args)))
  } finally {
    await mcp.close()
  }
  await finishWith(turn.chatId, 'I read the contract.', proposals ? { proposals } : {})
  return turn.chatId
}
const suggest = (document: string, exact: string, text: string) => ({ document, kind: 'replace', quote: { exact }, text, note: 'As the contract says' })
const chatPath = (team: SpecsTeam, chatId: string) => `${specsPaths.project(team.orgSlug, KEY)}/ask?chat=${chatId}`

test('what an agent wrote from a file that only its person may read waits for them; its document then says so, and leaves the project only after a yes', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(300_000)
  consoleGuard.allow(/status of (403|404|409)/)
  let release = () => {}
  const model = await scriptedModel(() => ({ content: 'ok', holdUntil: new Promise<void>((resolve) => (release = resolve)) }), { reply: 'ok' })
  try {
    const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
    // the question is a refusal of the first request
    for (const person of Object.values(team.people)) person!.consoleGuard.allow(/status of (403|404|409)/)
    await shareConnection(team, model)
    const at = await setUp(team)
    const { target } = at
    const documentId = target.documents.requirements!
    const editor = team.people[EDITOR]!.page
    const viewer = team.people[VIEWER]!.page
    const owner = team.owner.page
    const nobodyHasIt = async () => {
      const { items } = await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: {} })
      expect(items).toEqual([])
    }

    const chatId = await answered(team, at, 'What does the contract say about invoices?', async (call) => {
      for (const [exact, text] of [[MAIL, 'The shop SHALL send an invoice within 47 days.'], [PAPER, 'The shop SHALL never send paper.'], [KEPT, 'The shop SHALL keep each invoice for 47 days.']]) {
        expect(await call('suggest_spec_change', suggest(documentId, exact!, text!))).toContain('waits')
      }
    })

    await test.step('three texts wait under the chat, with their words and how many may read the file', async () => {
      await openShown(editor, team, chatPath(team, chatId), held(editor).first())
      await expect(held(editor)).toHaveCount(3)
      await expect(held(editor).first()).toContainText(r('says.project_one', { readers: 1, people: 3 }))
      await expect(held(editor).first()).toContainText('within 47 days')
      await expect(held(editor).first()).toContainText(r('waiting.files', { names: FILE }))
      await expectNoSeriousViolations(editor)
      await nobodyHasIt()
      await openDocument(viewer, team, target, 'requirements')
      await showTab(viewer, 'connections')
      await expect(mark(viewer)).toHaveCount(0)
    })

    await test.step('Cancel drops one; Send anyway writes one, and everybody sees the mark without the name of the file', async () => {
      await held(editor).filter({ hasText: 'never send paper' }).locator('[data-held-cancel]').click()
      await expect(held(editor)).toHaveCount(2)
      await expect(editor.locator('[data-held-outcome]')).toContainText(r('outcome.canceled_one'))
      await nobodyHasIt()
      await held(editor).filter({ hasText: 'an invoice within 47 days' }).locator('[data-held-send]').click()
      await expect(held(editor)).toHaveCount(1)
      await expect(editor.locator('[data-held-outcome]')).toContainText(r('outcome.sent_one'))
      await reloadShown(viewer, team, viewer.locator('[data-editor-ready="true"]'))
      await showTab(viewer, 'connections')
      await expect(mark(viewer)).toContainText(r('mark.title', { label: r('internal') }))
      await expect(mark(viewer)).toContainText(r('says.project_one', { readers: 1, people: 3 }))
      await expect(viewer.getByText(FILE)).toHaveCount(0)
      await expect(mark(viewer).locator('[data-document-mark-remove]')).toHaveCount(0)
      await openPanel(viewer, 'suggestions')
      await expect(suggestions(viewer)).toHaveCount(1)
      await expectNoSeriousViolations(viewer)
    })

    await test.step("Leave out this source's content has the chat write again", async () => {
      await held(editor).locator('[data-held-leave-out]').click()
      await expect(held(editor)).toHaveCount(0)
      await expect(editor.locator('[data-chat-message="person"]').last()).toContainText(r('writeAgain'))
      expect((await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: {} })).items).toHaveLength(1)
    })

    await test.step('a card asks in a dialog: Escape changes nothing, Send anyway makes it', async () => {
      const change = { id: 'p1', kind: 'suggestion' as const, documentId, documentTitle: null, summary: 'How long an invoice is kept', changes: [{ find: KEPT, replace: 'The shop SHALL keep each invoice for 47 days.' }], applied: null }
      const other = await answered(team, at, 'And how long are they kept?', async () => {}, [change])
      const apply = editor.locator('[data-proposal-apply="p1"]')
      await openShown(editor, team, chatPath(team, other), apply)
      await apply.press('Enter')
      await expect(question(editor)).toContainText(r('says.project_one', { readers: 1, people: 3 }))
      await expect(question(editor).getByRole('button')).toHaveText([r('cancel'), r('leaveOut_one'), r('go.text')])
      await expectNoSeriousViolations(editor)
      await editor.keyboard.press('Escape')
      await expect(question(editor)).toHaveCount(0)
      await expect(apply).toBeVisible()
      await expect(editor.getByRole('alert')).toHaveCount(0)
      await apply.press('Enter')
      await question(editor).locator('[data-restricted-send]').press('Enter')
      await expect(editor.locator('[data-proposal-applied]')).toBeVisible()
      expect((await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: {} })).items).toHaveLength(2)
    })

    await test.step('a download asks: Cancel gets no file, a yes gets it', async () => {
      const files: string[] = []
      viewer.on('download', (file) => files.push(file.suggestedFilename()))
      await reloadShown(viewer, team, downloadMenu(viewer))
      const link = await specDownload(viewer)
      await link.click()
      await expect(question(viewer)).toContainText(r('then.download'))
      await expect(question(viewer).locator('[data-restricted-leave-out]')).toHaveCount(0)
      await question(viewer).locator('[data-restricted-cancel]').click()
      await expect(question(viewer)).toHaveCount(0)
      // back where the person was: on the entry of the menu that is still open on the button of the menu
      await expect(link.or(viewer.locator('[data-page-bar-menu]')).and(viewer.locator(':focus'))).toHaveCount(1)
      await (await specDownload(viewer)).click()
      const download = viewer.waitForEvent('download')
      await question(viewer).locator('[data-restricted-send]').click()
      await download
      expect(files).toEqual([`${target.spec.slug}.zip`])
      // the button above the document
      await runDocumentAction(viewer, 'repo.download')
      await question(viewer).locator('[data-restricted-cancel]').click()
      expect(files).toHaveLength(1)
      const events = (await clientOf(team).call('audit.list', { params: { orgId: team.orgId }, query: { action: 'specs.restricted.accepted' } })).items
      expect(events.map((e) => e.details)).toEqual([expect.objectContaining({ way: 'download' })])
      expect(JSON.stringify(events)).not.toContain('Exampleville')
    })

    await test.step('who manages the project takes the mark away and has to say why', async () => {
      await openDocument(owner, team, target, 'requirements')
      // a card beside the text asks who can do something about it
      const card = owner.locator('[data-document-alert="restricted-sources"]')
      await expect(mark(owner).or(card)).toContainText(r('says.project_one', { readers: 1, people: 3 }))
      await mark(owner).locator('[data-document-mark-remove]').or(card.getByRole('button', { name: r('mark.remove') })).click()
      const dialog = owner.locator('dialog[data-settings-dialog="remove-document-mark"]')
      await dialog.getByRole('button', { name: r('mark.remove') }).click()
      await expect(dialog).toContainText(r('mark.reasonMissing'))
      await expectNoSeriousViolations(owner)
      await dialog.getByLabel(r('mark.reason')).fill('Agreed with <b>legal</b> 日本語')
      await dialog.getByRole('button', { name: r('mark.remove') }).click()
      await expect(dialog).toHaveCount(0)
      await showTab(owner, 'connections')
      await expect(owner.locator('[data-document-mark-removed]')).toContainText('Agreed with <b>legal</b> 日本語')
      await reloadShown(viewer, team, viewer.locator('[data-editor-ready="true"]'))
      await showTab(viewer, 'connections')
      await expect(mark(viewer)).toHaveCount(0)
      await expect(viewer.getByText('Agreed with')).toHaveCount(0)
    })
  } finally {
    release()
  }
})

test('the texts of all chats on one page, by keyboard at 320 px; a second tab that still shows them learns what became of them', async ({ browser, specsTeam, scriptedModel, consoleGuard }) => {
  test.setTimeout(240_000)
  consoleGuard.allow(/status of (403|404|409)/)
  let release = () => {}
  const model = await scriptedModel(() => ({ content: 'ok', holdUntil: new Promise<void>((resolve) => (release = resolve)) }), { reply: 'ok' })
  try {
    const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
    team.people[EDITOR]!.consoleGuard.allow(/status of (403|404|409)/)
    await shareConnection(team, model)
    const at = await setUp(team)
    const documentId = at.target.documents.requirements!
    const { page, context } = team.people[EDITOR]!
    await answered(team, at, 'What does the contract say about invoices?', async (call) => {
      await call('suggest_spec_change', suggest(documentId, MAIL, `The shop SHALL send an invoice within 47 days. ${'Verylongword'.repeat(12)}`))
      await call('suggest_spec_change', suggest(documentId, PAPER, 'The shop SHALL never send paper.'))
    })
    const waiting = `${specsPaths.project(team.orgSlug, KEY)}/waiting-texts`
    await page.setViewportSize({ width: 320, height: 720 })
    // the line's words lead there too, and only its button takes the keyboard
    const way = page.locator(`[data-wait-kind="restricted_text"] a[href$="${waiting}"]:not([tabindex="-1"])`)
    await openShown(page, team, specsPaths.project(team.orgSlug, KEY), way)
    await way.press('Enter')
    await expect(held(page)).toHaveCount(2)
    await expect(held(page).first().locator('[data-held-by]')).toHaveText(r('by.chat'))
    expect(await cutOff(page)).toBeLessThanOrEqual(0)
    await expectNoSeriousViolations(page)

    const second = await context.newPage()
    await second.goto(waiting)
    await expect(held(second)).toHaveCount(2)

    await page.locator('[data-held-all-send]').focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-held-outcome]')).toContainText(r('outcome.sent_other', { n: 2 }))
    await expect(page.locator('[data-held-outcome]')).toBeFocused()
    await expect(page.locator('[data-held-none]')).toHaveText(r('waiting.none'))
    expect((await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: {} })).items).toHaveLength(2)

    // the other tab still has the buttons: what is decided stays decided
    if (await second.locator('[data-held-all-cancel]').isVisible()) await second.locator('[data-held-all-cancel]').click()
    await expect(held(second)).toHaveCount(0)
    expect((await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: {} })).items).toHaveLength(2)

    // for everybody else the page has nothing of the Editor's
    const viewer = team.people[VIEWER]!.page
    await openShown(viewer, team, waiting, viewer.locator('[data-held-none]'))
  } finally {
    release()
  }
})
