/**
 * KB-3's knowledge notes in the Specs editor, on the local stack (a fresh organisation per test, SPC-16's `specsTeam`):
 *
 * - The owner writes an organisation note on **Settings → Knowledge** and opens it from the keyboard (**Open** is a
 *   link on its row). An organisation Admin opens the same note: both are in the editor at once, each sees the other's
 *   words, and the stored Markdown has both. The owner comments on a passage mentioning a member (the organisation's
 *   people, as everyone reads an organisation note) and names a version; the Admin sees both. A member (an
 *   organisation editor) reads the note, its comment and its history, read-only. The note is Ready again with the
 *   typed words and a project's knowledge search finds them. axe on the note page, and at 320 px with nothing wider
 *   than the screen.
 * - A project note written before KB-3 (`specs.knowledge_documents` off for the organisation): **Open** says the
 *   switch is off; on again, the project's Viewer double-clicks **Open**: one document, its stored text byte for byte
 *   (front matter, HTML, CRLF, emoji and other scripts), its history one **Imported** version, read-only for the
 *   Viewer. Back returns to the list, where **Open** is now a link; reload keeps the note page.
 * - With runner containers (`NEXGILE_DEV_RUNNERS=provider`): a chat on a requirements document asked about the note
 *   calls `search_knowledge`, then `read_knowledge_file` with the file the search found, and both answers hold the
 *   sentence typed into the note in the editor (the note is indexed from its document).
 *
 * Firefox and WebKit run the same steps; the chat test needs Docker's runner containers.
 */
import type { Page } from '@playwright/test'
import { lastMessageRole, offeredToolName, toolResultTexts } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { caretAtEndOf, editorContent, editorSpec, openDocument, selectText, seedDocument, storedMarkdown, untilStored } from './support/spec-editor.ts'
import { expectStatus, openFile } from './support/knowledge-page.ts'
import { openPanel } from './support/side-panel.ts'
import { addProjectMember, clientOf, createProject, expect, HAS_NEW_SCREENS, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const ADMIN = 'admin@acme.test'
const MEMBER = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
/** A note is Ready within this after a change on the local stack (the 5 s indexing bucket, then the worker's poll). */
const READY_MS = 60_000

const orgKnowledge = (team: SpecsTeam) => `/o/${encodeURIComponent(team.orgSlug)}/settings/knowledge`
const projectKnowledge = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/knowledge`
const row = (page: Page, name: string) => page.locator('[data-knowledge-file]').filter({ has: page.locator('[data-knowledge-name]', { hasText: name }) })
const notePage = (page: Page) => page.locator('[data-knowledge-note-page]')
const documentIdOf = (page: Page) => new URL(page.url()).pathname.split('/').pop()!

async function newNote(page: Page, name: string, text: string): Promise<void> {
  await page.locator('[data-knowledge-note-toggle]').click()
  await page.locator('[data-knowledge-note-name]').fill(name)
  await page.locator('[data-knowledge-note-text]').fill(text)
  await page.locator('[data-knowledge-note-save]').click()
  await expect(row(page, name)).toBeVisible()
}

async function inEditor(page: Page, mode: 'editing' | 'viewing'): Promise<void> {
  await expect(notePage(page)).toBeVisible()
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', mode)
}

/** The note's file, by its document, as the owner reads it. */
async function noteFile(team: SpecsTeam, documentId: string) {
  return (await clientOf(team).call('specs.knowledge.note', { params: { orgId: team.orgId, documentId } })).file
}

/** The files a project's knowledge search finds for `q`. */
async function searchFinds(team: SpecsTeam, projectId: string, q: string): Promise<string[]> {
  const answer = await clientOf(team).call('specs.knowledge.search', { params: { orgId: team.orgId, projectId }, query: { q } })
  return answer.hits.map(h => h.fileId)
}

test('KB-3: two people write an organisation note together; a comment mentioning a member and a named version; a member reads; search finds the typed words; axe, keyboard and 320 px', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: ADMIN, orgRole: 'admin' }, { email: MEMBER, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Notes search', key: 'NS' })
  const admin = team.people[ADMIN]!.page
  const member = team.people[MEMBER]!.page

  // the owner writes the note, then opens it from the keyboard
  await page.goto(orgKnowledge(team))
  await newNote(page, 'handbook.md', '# Handbook\n\nThe release train leaves on Thursdays.\n')
  // a name that is taken or no name at all is said at the name, which gets the focus; the text is not marked
  consoleGuard.allow(/status of 409/)
  const name = page.locator('[data-knowledge-note-name]')
  await page.locator('[data-knowledge-note-toggle]').click()
  await page.locator('[data-knowledge-note-text]').fill('Another text')
  for (const [typed, refusal] of [['a/b.md', 'specs.knowledge.notes.nameInvalid'], ['handbook.md', 'specs.knowledge.errors.noteInEditor']] as const) {
    await name.fill(typed)
    await page.locator('[data-knowledge-note-save]').click()
    await expect(name).toHaveAccessibleDescription(en(refusal))
    await expect(name).toBeFocused()
    await expect(page.locator('[data-knowledge-note-text]')).not.toHaveAttribute('aria-invalid')
  }
  await page.locator('[data-knowledge-note-toggle]').click()
  const open = row(page, 'handbook.md').locator('[data-knowledge-open]')
  await expect(open).toHaveAccessibleName(en('specs.knowledge.openOf', { name: 'handbook.md' }))
  await expect(row(page, 'handbook.md').locator('[data-knowledge-versions-toggle]')).toHaveCount(0)
  await open.focus()
  await page.keyboard.press('Enter')
  await inEditor(page, 'editing')
  await expect(page.locator('[data-knowledge-note-title]')).toHaveText('handbook.md')
  await expect(page.locator('[data-knowledge-note-scope]')).toHaveAttribute('data-knowledge-note-scope', 'org')
  await expect(page.locator('[data-specs-search-bar]')).toHaveCount(1)
  await expect(notePage(page).locator('header [data-search-input]')).toBeVisible()
  await expect(notePage(page).locator('[data-knowledge-note-back]')).toHaveAttribute('href', orgKnowledge(team))
  const documentId = documentIdOf(page)
  const fileId = (await noteFile(team, documentId)).id

  // an Admin opens it too: both write at once and see each other's words
  await admin.goto(page.url())
  await inEditor(admin, 'editing')
  await expect(page.locator('[data-presence]')).toHaveAttribute('data-presence', '2')
  await caretAtEndOf(page, 'leaves on Thursdays.')
  await page.keyboard.type(' Amaranth from the owner.')
  await caretAtEndOf(admin, 'Handbook')
  await admin.keyboard.type(' cerulean')
  await expect(editorContent(admin)).toContainText('Amaranth from the owner.')
  await expect(editorContent(page)).toContainText('Handbook cerulean')
  await untilStored(team, documentId, md => md.includes('Amaranth from the owner.') && md.includes('Handbook cerulean'), 'both edits')

  // a comment on a passage, mentioning the member (an organisation editor: everyone reads an organisation note)
  const members = await clientOf(team).call('orgs.members.list', { params: { orgId: team.orgId }, query: { limit: 100 } })
  const memberName = members.items.find(m => m.email === MEMBER || m.userId === team.people[MEMBER]!.userId)!.displayName!
  await selectText(page, 'release train')
  await page.keyboard.press('Control+Alt+KeyM')
  const form = page.locator('[data-new-comment]')
  await expect(form.locator('[data-comment-input]')).toBeFocused()
  await page.keyboard.type(`Is this still true, @${memberName.split(' ')[0]}`)
  await expect(page.getByRole('option', { name: memberName })).toBeVisible()
  await page.keyboard.press('Enter')
  await page.keyboard.type('?')
  await form.locator('[data-comment-send]').click()
  await expect.poll(async () => {
    const threads = await clientOf(team).call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId }, query: { status: 'all' } })
    return threads.items.flatMap(t => t.comments.flatMap(c => c.mentions))
  }, { timeout: 10_000 }).toEqual([team.people[MEMBER]!.userId])
  await expect(admin.locator('[data-comment-marker]')).toHaveCount(1, { timeout: 10_000 })

  // a named version, seen by the Admin
  await openPanel(page, 'history')
  await page.locator('[data-history-panel] [data-name-current-version]').click()
  await page.locator('[data-version-name-input]').fill('Reviewed 📘')
  await page.locator('[data-version-name-input]').press('Enter')
  await openPanel(admin, 'history')
  await expect(admin.locator('[data-history-panel] [data-history-name]', { hasText: 'Reviewed 📘' })).toBeVisible({ timeout: 15_000 })
  await expectNoSeriousViolations(page)

  // a member reads it, with its comment and history, and cannot type
  await member.goto(page.url())
  await inEditor(member, 'viewing')
  await expect(member.locator('[data-editor-editable="true"]')).toHaveCount(0)
  await expect(editorContent(member)).toContainText('Amaranth from the owner.')
  await expect(member.locator('[data-comment-marker]')).toHaveCount(1)
  await openPanel(member, 'history')
  await expect(member.locator('[data-history-panel] [data-history-name]', { hasText: 'Reviewed 📘' })).toBeVisible()
  await expect(member.locator('[data-name-current-version]')).toHaveCount(0)
  await expectNoSeriousViolations(member)

  // indexed from the document: Ready, and a project's search finds the typed words
  await expect.poll(async () => (await noteFile(team, documentId)).status, { timeout: READY_MS, intervals: [1000] }).toBe('ready')
  await expect.poll(() => searchFinds(team, project.id, 'amaranth cerulean'), { timeout: READY_MS, intervals: [1000] }).toEqual([fileId])

  // 320 px: nothing wider than the screen, and still no serious violation
  await page.setViewportSize({ width: 320, height: 800 })
  await page.reload()
  await inEditor(page, 'editing')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await expectNoSeriousViolations(page)
})

test('KB-3: a note refused for a secret says to take it out of the text, and its open page says soon after that searches find it again', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  await page.goto(orgKnowledge(team))
  const key = ['AKIA', 'Z7QW3RTY', 'UIOP4ASD'].join('')
  await newNote(page, 'keys.md', `# Keys\n\nThe key is ${key}\n`)
  await row(page, 'keys.md').locator('[data-knowledge-open]').click()
  await inEditor(page, 'editing')
  const reason = page.locator('[data-knowledge-note-reason]')
  await expect(reason).toContainText('Take it out of the text', { timeout: READY_MS })
  await caretAtEndOf(page, key)
  await page.keyboard.press('Shift+Home')
  await page.keyboard.type('The key is in the vault.')
  // less than the minute after which any open note is read again
  await expect(reason).toHaveCount(0, { timeout: 30_000 })
  await expect(notePage(page)).toContainText(en('specs.knowledge.status.ready'))
})

test('KB-3: a note written before the editor: Open says when the switch is off; on again, a double click makes one document with the text byte for byte, read-only for a Viewer; back and reload', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Old notes', key: 'ON' })
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const viewer = team.people[VIEWER]!.page
  // Open while the switch is off answers 403 feature_disabled, which the browser logs
  team.people[VIEWER]!.consoleGuard.allow(/\/knowledge\/[0-9a-f-]{36}\/document$/)
  const text = `---\ntitle: Ünïcødé 📘\n---\r\n# Ops 🚀\r\n\r\n<div onclick="steal()">raw <b>html</b></div>\r\n\r\n| a | b |\n|---|---|\n| 1 | 2 |\n\nمرحبا 你好 👩🏽‍💻 tail.\n`

  await setFlag('specs.knowledge_documents', '--deny-org', team.orgSlug)
  let fileId = ''
  try {
    // the switch reaches the API within its cache's life: a note made meanwhile still has a document, so try again
    const client = clientOf(team)
    await expect.poll(async () => {
      const made = await client.call('specs.knowledge.project.createNote', { params: { orgId: team.orgId, projectId: project.id }, body: { name: `legacy-${Date.now()}.md`, markdown: text } })
      if (made.file.documentId === null) fileId = made.file.id
      else await client.call('specs.knowledge.delete', { params: { orgId: team.orgId, fileId: made.file.id } })
      return made.file.documentId
    }, { timeout: 60_000, intervals: [2000] }).toBeNull()
    const name = (await client.call('specs.knowledge.get', { params: { orgId: team.orgId, fileId } })).file.name
    await viewer.goto(projectKnowledge(team, project.key))
    const legacy = await expectStatus(viewer, name, 'ready', READY_MS)
    if (!HAS_NEW_SCREENS) await legacy.locator('[data-knowledge-open]').click()
    await expect(viewer.locator('[data-specs-problem="specs.knowledge.errors.documentsDisabled"]')).toContainText(en('specs.knowledge.errors.documentsDisabled'))
    // it is read all the same
    if (HAS_NEW_SCREENS) await expect(viewer.locator('[data-knowledge-text]')).toContainText('Ops 🚀')
    else await expect(viewer).toHaveURL(/\/knowledge$/)
  } finally {
    await setFlag('specs.knowledge_documents', '--remove-deny-org', team.orgSlug)
  }

  // on again: a double click opens it once
  const name = (await clientOf(team).call('specs.knowledge.get', { params: { orgId: team.orgId, fileId } })).file.name
  // the switch is read through a short cache: press again until it opens
  await expect(async () => {
    await viewer.goto(projectKnowledge(team, project.key))
    if (HAS_NEW_SCREENS) await openFile(viewer, name)
    else await row(viewer, name).locator('[data-knowledge-open]').dblclick()
    await expect(notePage(viewer)).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 60_000, intervals: [1000, 3000] })
  await inEditor(viewer, 'viewing')
  const documentId = HAS_NEW_SCREENS ? (await notePage(viewer).getAttribute('data-knowledge-note-page'))! : documentIdOf(viewer)
  expect(await storedMarkdown(team, documentId)).toBe(text)
  const versions = (await clientOf(team).call('specs.versions.list', { params: { orgId: team.orgId, documentId }, query: { limit: 100 } })).items
  expect(versions.map(v => v.kind)).toEqual(['import'])
  for (const words of ['Ops 🚀', 'مرحبا 你好 👩🏽‍💻 tail.', 'raw <b>html</b>']) await expect(editorContent(viewer)).toContainText(words)
  expect(await viewer.evaluate(() => (window as unknown as { stolen?: boolean }).stolen ?? false)).toBe(false)
  if (!HAS_NEW_SCREENS) {
    await expect(viewer.locator('[data-knowledge-note-scope]')).toContainText('Old notes')
    await expect(notePage(viewer).locator('[data-knowledge-note-back]')).toHaveAttribute('href', projectKnowledge(team, project.key))
  }
  await expectNoSeriousViolations(viewer)

  // reload keeps the page; back returns to the list, where Open is now a link
  await viewer.reload()
  await inEditor(viewer, 'viewing')
  if (!HAS_NEW_SCREENS) {
    await viewer.goBack()
    await expect(row(viewer, name).locator('a[data-knowledge-open]')).toHaveAttribute('href', new RegExp(`/specs/knowledge/${documentId}$`))
  }
  expect((await clientOf(team).call('specs.knowledge.get', { params: { orgId: team.orgId, fileId } })).file.documentId).toBe(documentId)
})

test.describe('a chat reads a note (KB-3) with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  const QUESTION = 'What does our deploy runbook say about saffron builds?'
  const TYPED = 'A saffron build is deployed only after two green runs.'

  test('the chat finds the note with search_knowledge and reads it whole with read_knowledge_file, with the text typed in the editor', async ({ page, browser, specsTeam, scriptedModel, consoleGuard }) => {
    test.setTimeout(480_000)
    const calls: Array<{ tool: string; args: Record<string, unknown> }> = []
    let results: string[] = []
    // the project the chat's prompt names (set once the team is made); a chat's tools ask for no organisation
    const where = { project: '' }
    const model = await scriptedModel(body => {
      if (!JSON.stringify(body?.messages ?? []).includes(QUESTION)) return undefined
      const search = offeredToolName(body, /search_knowledge$/)
      const read = offeredToolName(body, /read_knowledge_file$/)
      results = toolResultTexts(body)
      if (lastMessageRole(body) === 'user' && search) {
        const args = { ...where, query: 'saffron runbook' }
        calls.push({ tool: 'search_knowledge', args })
        return { toolCalls: [{ name: search, arguments: args }] }
      }
      if (lastMessageRole(body) === 'tool' && results.length === 1 && read) {
        const found = /\(file ([0-9a-f-]{36})\)/.exec(results[0]!)?.[1]
        if (found) {
          const args = { fileId: found }
          calls.push({ tool: 'read_knowledge_file', args })
          return { toolCalls: [{ name: read, arguments: args }] }
        }
      }
      if (lastMessageRole(body) === 'tool') return { content: 'The runbook says a saffron build is deployed only after two green runs.' }
      return undefined
    }, { reply: 'ok' })

    const team = await specsTeam(browser, [])
    consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    await shareConnection(team, model)
    const target = await editorSpec(team, {}, 'KC')
    where.project = target.project.key
    await seedDocument(team, target.documents.requirements!, '# Requirements Document\n\n## Introduction\n\nDeploys.\n')

    // the note, then a sentence typed into it in the editor
    const client = clientOf(team)
    const made = await client.call('specs.knowledge.project.createNote', { params: { orgId: team.orgId, projectId: target.project.id }, body: { name: 'deploy runbook.md', markdown: '# Deploy runbook\n\nDeploys happen on weekdays.\n' } })
    const documentId = made.file.documentId!
    await page.goto(`${specsPaths.home(team.orgSlug)}/knowledge/${documentId}`)
    await inEditor(page, 'editing')
    await caretAtEndOf(page, 'Deploys happen on weekdays.')
    await page.keyboard.press('Enter')
    await page.keyboard.type(TYPED)
    await untilStored(team, documentId, md => md.includes(TYPED), 'the typed sentence')
    await expect.poll(async () => searchFinds(team, target.project.id, 'saffron green runs'), { timeout: READY_MS, intervals: [1000] }).toEqual([made.file.id])

    // the chat
    await openDocument(page, team, target, 'requirements')
    await openPanel(page, 'agent-chat')
    const chat = page.locator('[data-agent-chat]')
    await chat.locator('[data-chat-question]').fill(QUESTION)
    await chat.locator('[data-chat-send]').click()
    const answer = chat.locator('[data-chat-message="agent"]').last()
    await expect(answer).toHaveAttribute('data-answer-status', 'done', { timeout: 300_000 })
    await expect(answer).toContainText('two green runs')

    expect(calls, `the tools' answers: ${JSON.stringify(results).slice(0, 2000)}`).toEqual([
      { tool: 'search_knowledge', args: { project: target.project.key, query: 'saffron runbook' } },
      { tool: 'read_knowledge_file', args: { fileId: made.file.id } },
    ])
    expect(results).toHaveLength(2)
    expect(results[0]).toContain('deploy runbook.md')
    expect(results[0]).toContain(`(file ${made.file.id})`)
    expect(results[1]).toContain('Deploys happen on weekdays.')
    expect(results[1]).toContain(TYPED)
    console.log(`[kb-3] chat: ${calls.map(c => c.tool).join(', ')}; read ${results[1]!.length} characters`)
  })
})

/** The organisation's shared AI connection to the scripted model (as SAG-09's chat tests make it). */
async function shareConnection(team: SpecsTeam, model: Pick<ScriptedModel, 'baseUrl' | 'model'>): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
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
