/**
 * SYNC-2.2: **Check design against requirements** in a design's toolbar, and the Recommended automation **Requirements
 * and design in step**, on the skill's own fixture project (`specs-projects/greenfield-reports`: the spec csv-export,
 * whose design disagrees with its requirements in three places), with a feature document and a system design document
 * added. The agent's answer is stored as a turn of the skill stores it (written with the stack's own database login, as
 * BRN-5's test does), so the test needs no runner and no model:
 *
 * - The button sits right after **Review with agent** on the spec's design and on a system design document; the
 *   requirements, the tasks and a feature document have none. By keyboard: the drawer opens on a new chat about the
 *   design with the request and the project's copy of Requirements and design in step chosen; nothing is sent; a
 *   double click fills the request once; Escape gives the focus back.
 * - An Editor, an Admin, the Owner and a Commenter see it (its findings are comments); a Viewer does not; a person of
 *   another organisation cannot open the design, and signed out its address goes to sign-in. With the chat's skills off
 *   for the organisation the button goes, and is back when they are on; the automation's own switch does not hide it.
 *   At 320 px nothing scrolls sideways; axe finds nothing serious in the drawer. The Commenter sends it and reads the
 *   answer after a reload. A project whose copy was deleted gets the request alone.
 * - The Automations page lists the entry after Detect code drift, with its trigger (requirements, bugfix, design and
 *   feature documents, 10 quiet minutes) and its skill; a Viewer reads it without Add; an Editor's double click on Add
 *   adds it once, off, as them; its page shows Feature document among the chosen kinds. With `specs.design_in_step` off
 *   the entry is not listed.
 * - With the new screens it is the line **Keep the design in step** at the top of that page (LRN-1): a Viewer reads it with a
 *   switch that does nothing, an Editor's two presses (the second one a double click) make the same automation, on; with
 *   `specs.design_in_step` off the line says that it is turned off.
 */
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { signInAs } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { documentAction, documentActions, expectDocumentAction, expectFocusAt, expectNoDocumentAction, focusDocumentAction, runDocumentAction } from './support/document-actions.ts'
import { literal, systemSql } from './support/chat-turns.ts'
import { connectModel } from './support/connect-model.ts'
import { buildSkillProject } from './support/skill-projects.ts'
import { addProjectMember, clientOf, expect, HAS_NEW_SCREENS, reloadShown, setNewScreens, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const ADMIN = 'admin@acme.test'
const COMMENTER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'
const OUTSIDER = 'owner@globex.test'

const ENTRY = 'requirements-and-design-in-step'
const NAME = 'Requirements and design in step'
const REQUEST = en('specs.agent.checkDesign.request')

const drawer = (page: Page) => page.locator('[data-agent-drawer]')
const box = (page: Page) => drawer(page).locator('[data-chat-question]')
const ACTION = 'agent.check-design'
/** With the new screens the agent is a tab of the panel beside the document, and the panel is closed. */
const closeAgent = (page: Page) => (HAS_NEW_SCREENS ? page.locator('[data-frame-close-panel]') : drawer(page).locator('[data-agent-drawer-close]')).click()
const automationsPath = (orgSlug: string, key: string) => `${specsPaths.project(orgSlug, key)}/automations`

const ANSWER = [
  '- **Contradicts criterion 1.2**, on "Export files are deleted 30 days after they were made."',
  '- **Not designed: requirement 3**, on the whole design.',
  '- **Goes beyond requirement 1**, on the weekly exports.',
  '',
  'Already raised in open threads: none. Two requirements are in step. Größe 📦',
].join('\n')

/** The organisation's shared AI connection: the drawer shows its question box only with one it can use. */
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

test('SYNC-2.2: Check design against requirements after Review with agent on a design, a system design and the design of a feature; who sees it; the kill switches; 320 px; sent and answered; no copy', async ({ browser, specsTeam, scriptedModel, fakeGithub }) => {
  test.setTimeout(420_000)
  const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: ADMIN, orgRole: 'admin' },
    { email: COMMENTER, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  await shareConnection(team, model)
  const built = await buildSkillProject(team, 'greenfield-reports', { editor: EDITOR, fakeGithub })
  await addProjectMember(team, built.projectId, COMMENTER, 'commenter')
  await addProjectMember(team, built.projectId, VIEWER, 'viewer')
  const params = { orgId: team.orgId, projectId: built.projectId }
  const client = clientOf(team)
  const exportsFeature = await client.call('specs.projectDocs.create', { params, body: { kind: 'feature', name: 'exports', title: 'Exports' } })
  await client.call('specs.projectDocs.create', { params, body: { kind: 'system_design', name: 'reports-api', title: 'Reports API', scope: 'module' } })
  // MAP-4: how the feature works inside
  await client.call('specs.projectDocs.create', { params, body: { kind: 'system_design', name: 'exports-inside', title: 'Exports', scope: 'feature', featureId: exportsFeature.id } })
  const at = (path: string) => `${specsPaths.project(team.orgSlug, built.key)}${path}`
  const design = at('/s/csv-export/design')
  expect(built.skills[ENTRY]?.source, 'a new project has its copy').toBe(`builtin/${ENTRY}`)

  const editor = team.people[EDITOR]!.page
  let sends = 0
  editor.on('request', (r) => {
    if (r.method() === 'POST' && /\/agent-chats(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname)) sends++
  })

  // the design: right after Review with agent
  await openAt(editor, design)
  await expectDocumentAction(editor, ACTION, en('specs.agent.checkDesign.action'))
  const ids = await documentActions(editor)
  expect(ids.indexOf('agent.check-design'), `the toolbar: ${ids.join(', ')}`).toBe(ids.indexOf('agent.review') + 1)
  expect(ids.indexOf('agent.review')).toBeGreaterThanOrEqual(0)

  // by keyboard: a new chat about the design, the request, the skill chosen; nothing sent
  await focusDocumentAction(editor, ACTION)
  await editor.keyboard.press('Enter')
  await expect(drawer(editor)).toBeVisible()
  await expect(box(editor)).toHaveValue(REQUEST)
  await expect(box(editor)).toBeFocused()
  await expect(drawer(editor).locator(`[data-chat-skill="${ENTRY}"]`)).toBeVisible()
  await expect(drawer(editor).locator('[data-agent-chip]')).toBeVisible()
  await expect(drawer(editor).locator('[data-chat-message]')).toHaveCount(0)
  await expectNoSeriousViolations(editor, { include: '[data-agent-drawer]' })
  // pressed again: the request once, what the person added after it; Escape closes the drawer and gives the focus back
  await box(editor).fill(`${REQUEST}\n\nसिर्फ़ निर्यात 📦`)
  await runDocumentAction(editor, ACTION)
  await expect(box(editor)).toHaveValue(`${REQUEST}\n\nसिर्फ़ निर्यात 📦`)
  await box(editor).focus()
  await editor.keyboard.press('Escape')
  await expect(drawer(editor)).toHaveCount(0)
  await expectFocusAt(editor, ACTION)

  // a system design document has it too; a double click fills the request once
  await openAt(editor, at('/design/reports-api'))
  await (await documentAction(editor, ACTION)).dblclick()
  await expect(drawer(editor)).toBeVisible()
  await expect(drawer(editor).locator(`[data-chat-skill="${ENTRY}"]`)).toBeVisible()
  await expect(box(editor)).toHaveValue(REQUEST)
  expect(sends, 'nothing was sent').toBe(0)
  await closeAgent(editor)
  // and so has the design of a feature, which the skill compares with that feature
  await openAt(editor, at('/design/exports-inside'))
  await runDocumentAction(editor, ACTION)
  await expect(drawer(editor).locator(`[data-chat-skill="${ENTRY}"]`)).toBeVisible()
  await expect(box(editor)).toHaveValue(REQUEST)
  await closeAgent(editor)
  // the requirements, the tasks and a feature document have none (Review with agent stays on them)
  for (const path of [at('/s/csv-export/requirements'), at('/s/csv-export/tasks'), at('/features/exports')]) {
    await openAt(editor, path)
    expect(await documentActions(editor), path).not.toContain('agent.check-design')
  }

  // the Owner, an Admin and a Commenter see it (its findings are comments); a Viewer does not
  for (const page of [team.owner.page, team.people[ADMIN]!.page, team.people[COMMENTER]!.page]) {
    await openAt(page, design)
    await expectDocumentAction(page, ACTION, en('specs.agent.checkDesign.action'))
  }
  const viewer = team.people[VIEWER]!.page
  await openAt(viewer, design)
  await expectNoDocumentAction(viewer, ACTION)

  // a person of another organisation cannot open the design at all; signed out, its address goes to sign-in
  const outsiderContext = await browser.newContext()
  try {
    const outsider = await outsiderContext.newPage()
    await outsider.goto(design)
    await expect(outsider).toHaveURL(/\/sign-in\?returnTo=/)
    await expect(outsider.locator('[data-document-toolbar]')).toHaveCount(0)
    await signInAs(outsider, OUTSIDER)
    await outsider.goto(design)
    await expect(outsider.locator('[data-document-toolbar]')).toHaveCount(0)
  } finally {
    await outsiderContext.close()
  }

  // the chat's skills off for the organisation: the button goes; on again, it is back
  const count = async () => {
    await openAt(editor, design)
    return (await documentActions(editor)).filter((id) => id === ACTION).length
  }
  await setFlag('specs.agent_chat_skills', '--deny-org', team.orgSlug)
  try {
    await expect.poll(count, { timeout: 90_000, intervals: [2_000] }).toBe(0)
  } finally {
    await setFlag('specs.agent_chat_skills', '--remove-deny-org', team.orgSlug)
  }
  await expect.poll(count, { timeout: 90_000, intervals: [2_000] }).toBe(1)
  // the automation's own switch leaves the button: once the API no longer lists the entry, it is still there
  await setFlag('specs.design_in_step', '--deny-org', team.orgSlug)
  try {
    const entries = async () => (await client.call('specs.automations.recommended', { params })).items.map((e: { id: string }) => e.id)
    await expect.poll(entries, { timeout: 90_000, intervals: [2_000] }).not.toContain(ENTRY)
    expect(await count()).toBe(1)
  } finally {
    await setFlag('specs.design_in_step', '--remove-deny-org', team.orgSlug)
  }

  // at 320 px: the toolbar wraps, the drawer covers the page, nothing scrolls sideways
  await editor.setViewportSize({ width: 320, height: 720 })
  await openAt(editor, design)
  await runDocumentAction(editor, ACTION)
  await expect(drawer(editor)).toBeVisible()
  await expect(box(editor)).toHaveValue(REQUEST)
  expect(await editor.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await closeAgent(editor)
  await editor.setViewportSize({ width: 1280, height: 800 })

  // the Commenter sends it; the answer the skill stores; a reload keeps it
  const commenter = team.people[COMMENTER]!.page
  await openAt(commenter, design)
  await runDocumentAction(commenter, ACTION)
  await expect(box(commenter)).toHaveValue(REQUEST)
  await drawer(commenter).locator('[data-chat-send]').click()
  await expect(drawer(commenter).locator('[data-chat-message="person"]')).toContainText(REQUEST)
  await expect(drawer(commenter).locator('[data-chat-message="person"]')).toContainText(NAME)
  const asked = await clientOf(team, team.people[COMMENTER]!).call('specs.agentChats.list', { params, query: {} as never })
  const chatId = asked.items[0]!.id
  await finish(chatId, ANSWER)
  await expect(drawer(commenter).locator('[data-chat-message="agent"]').last()).toContainText('Contradicts criterion 1.2', { timeout: 30_000 })
  await expectNoSeriousViolations(commenter, { include: '[data-agent-drawer]' })
  await commenter.goto(at('/ask'))
  await commenter.locator(`[data-chat-item="${chatId}"]`).click()
  await expect(commenter.locator('[data-chat-message="agent"]').last()).toContainText('Größe 📦', { timeout: 15_000 })

  // the project's copy deleted: the request alone, no skill chosen
  await client.call('specs.skills.delete', { params: { ...params, documentId: built.skills[ENTRY]!.id } })
  await openAt(editor, design)
  await runDocumentAction(editor, ACTION)
  await expect(box(editor)).toHaveValue(REQUEST)
  await expect(drawer(editor).locator('[data-chat-skill]')).toHaveCount(0)
})

test('SYNC-2.2: the Recommended automation Requirements and design in step: listed after Detect code drift with its trigger; a Viewer reads it; a double click on Add adds it once, off, with Feature document among its kinds; its kill switch hides it', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  // the page of before; what the new one has in its place is the next test
  await setNewScreens(team, false)
  const built = await buildSkillProject(team, 'greenfield-reports', { editor: EDITOR, fakeGithub })
  await addProjectMember(team, built.projectId, VIEWER, 'viewer')
  const params = { orgId: team.orgId, projectId: built.projectId }
  const path = automationsPath(team.orgSlug, built.key)
  const kinds = ['requirements', 'bugfix', 'design', 'feature'].map((k) => en(`specs.automations.documentKind.${k}`))

  // a Viewer reads it, without Add
  const viewer = team.people[VIEWER]!.page
  await viewer.goto(path)
  const viewerCard = viewer.locator(`[data-recommended-section] [data-recommended="${ENTRY}"]`)
  await expect(viewerCard).toBeVisible({ timeout: 30_000 })
  await expect(viewerCard.locator('[data-recommended-add]')).toHaveCount(0)

  // an Editor: after Detect code drift, its trigger and its skill
  const editor = team.people[EDITOR]!.page
  await editor.goto(path)
  const card = editor.locator(`[data-recommended="${ENTRY}"]`)
  await expect(card).toBeVisible({ timeout: 30_000 })
  const order = await editor.locator('[data-recommended-section] [data-recommended]').evaluateAll((els) => els.map((e) => e.getAttribute('data-recommended')))
  expect(order.indexOf(ENTRY), order.join(', ')).toBe(order.indexOf('detect-code-drift') + 1)
  await expect(card.locator('[data-recommended-name]')).toHaveText(NAME)
  const trigger = card.locator('[data-recommended-trigger]')
  for (const k of kinds) await expect(trigger).toContainText(k)
  await expect(trigger).toContainText('10 quiet minutes')
  await expect(trigger.locator('[data-recommended-skill]')).toHaveText(ENTRY)
  await expectNoSeriousViolations(editor, { include: '[data-recommended-section]' })

  // a double click on Add: one automation, off, as the Editor
  await card.locator('[data-recommended-add]').dblclick()
  await expect(editor.locator('[data-recommended-added-status]')).toContainText(en('specs.automations.recommended.addedOff', { name: NAME }), { timeout: 30_000 })
  await expect(card.locator('[data-recommended-added-automation]')).toHaveCount(1)
  await expect(card.locator('[data-recommended-add]')).toHaveCount(0)
  const listed = (await clientOf(team).call('specs.automations.list', { params })).items.filter((a) => a.name === NAME)
  expect(listed).toHaveLength(1)
  expect(listed[0]).toMatchObject({
    enabled: false,
    runAs: { userId: team.people[EDITOR]!.userId },
    trigger: { type: 'document_edited', kinds: ['requirements', 'bugfix', 'design', 'feature'], quietMinutes: 10 },
    action: { type: 'agent_prompt', skill: ENTRY, tools: { report_difference: 'allow', comment_on_document: 'allow', suggest_spec_change: 'deny', add_comment: 'deny' } },
  })
  // its page: the four kinds chosen, Feature document among them; tasks not
  await editor.goto(`${path}/${listed[0]!.id}`)
  const kindsField = editor.locator('[data-automation-field="kinds"]')
  await expect(kindsField).toBeVisible({ timeout: 30_000 })
  for (const k of kinds) await expect(kindsField.getByLabel(k, { exact: true })).toBeChecked()
  await expect(kindsField.getByLabel(en('specs.automations.documentKind.tasks'), { exact: true })).not.toBeChecked()

  // its kill switch off for the organisation: not listed; Detect code drift stays
  const listedNow = async () => {
    await editor.goto(path)
    await expect(editor.locator('[data-recommended="detect-code-drift"]')).toBeVisible({ timeout: 30_000 })
    return editor.locator(`[data-recommended="${ENTRY}"]`).count()
  }
  await setFlag('specs.design_in_step', '--deny-org', team.orgSlug)
  try {
    await expect.poll(listedNow, { timeout: 90_000, intervals: [2_000] }).toBe(0)
  } finally {
    await setFlag('specs.design_in_step', '--remove-deny-org', team.orgSlug)
  }
  await expect.poll(listedNow, { timeout: 90_000, intervals: [2_000] }).toBe(1)
})

test('SYNC-2.2: with the new screens it is the line Keep the design in step: a Viewer reads it; two presses make the same automation once, on; its kill switch turns the line off', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  await setNewScreens(team, true)
  await connectModel(team)
  const built = await buildSkillProject(team, 'greenfield-reports', { editor: EDITOR, fakeGithub })
  await addProjectMember(team, built.projectId, VIEWER, 'viewer')
  const params = { orgId: team.orgId, projectId: built.projectId }
  const path = automationsPath(team.orgSlug, built.key)
  const [editor, viewer] = [team.people[EDITOR]!.page, team.people[VIEWER]!.page]
  const lineOn = (page: Page) => page.locator('[data-automation-line="design"]')
  const LINE = en('specs.automations.lines.design.name')

  // a Viewer reads what it does and when, and its switch does nothing
  await viewer.goto(path)
  await expect(lineOn(viewer)).toContainText(LINE, { timeout: 30_000 })
  await expect(lineOn(viewer).locator('[data-line-when]')).toHaveText(en('specs.automations.lines.design.when'))
  await expect(lineOn(viewer).getByRole('switch', { name: LINE })).toBeDisabled()

  // an Editor: it stands in the lines, and is not recommended a second time below them
  await editor.goto(path)
  const button = lineOn(editor).getByRole('switch', { name: LINE })
  await expect(button).toBeEnabled({ timeout: 30_000 })
  await expect(editor.locator('[data-recommended-section] [data-recommended]').first()).toBeVisible()
  await expect(editor.locator(`[data-recommended="${ENTRY}"]`)).toHaveCount(0)

  // the first press asks for the limit of the month, the second one (a double click) makes one automation, on, as the Editor
  await button.click()
  const question = editor.locator('[data-line-ask="design"]')
  await expect(question).toContainText(en('specs.automations.lines.design.what'))
  await question.locator('[data-line-yes]').dblclick()
  await expect(button).toHaveAttribute('aria-checked', 'true', { timeout: 30_000 })
  const listed = (await clientOf(team).call('specs.automations.list', { params })).items.filter((a) => a.name === NAME)
  expect(listed).toHaveLength(1)
  expect(listed[0]).toMatchObject({
    enabled: true,
    runAs: { userId: team.people[EDITOR]!.userId },
    trigger: { type: 'document_edited', kinds: ['requirements', 'bugfix', 'design', 'feature'], quietMinutes: 10 },
    action: { type: 'agent_prompt', skill: ENTRY, tools: { report_difference: 'allow', comment_on_document: 'allow', suggest_spec_change: 'deny', add_comment: 'deny' } },
  })
  // the name of the line leads to its page, where the four kinds are chosen
  await lineOn(editor).getByRole('link', { name: LINE, exact: true }).click()
  const kindsField = editor.locator('[data-automation-field="kinds"]')
  await expect(kindsField).toBeVisible({ timeout: 30_000 })
  for (const k of ['requirements', 'bugfix', 'design', 'feature']) await expect(kindsField.getByLabel(en(`specs.automations.documentKind.${k}`), { exact: true })).toBeChecked()
  await expect(kindsField.getByLabel(en('specs.automations.documentKind.tasks'), { exact: true })).not.toBeChecked()

  // switched off again, with one press; then its kill switch off for the organisation: the line stays and says why it does nothing
  await editor.goto(path)
  await button.click()
  await expect(button).toHaveAttribute('aria-checked', 'false', { timeout: 30_000 })
  const missing = lineOn(editor).locator('[data-line-missing]')
  await expect(missing).toHaveCount(0)
  const says = async () => {
    await reloadShown(editor, team, lineOn(editor))
    return missing.allTextContents()
  }
  await setFlag('specs.design_in_step', '--deny-org', team.orgSlug)
  try {
    await expect.poll(says, { timeout: 90_000, intervals: [2_000] }).toEqual([expect.stringContaining(en('specs.automations.lines.missing.switchedOff'))])
    await expect(button).toBeDisabled()
  } finally {
    await setFlag('specs.design_in_step', '--remove-deny-org', team.orgSlug)
  }
  await expect.poll(says, { timeout: 90_000, intervals: [2_000] }).toEqual([])
  await expect(button).toBeEnabled()
})
