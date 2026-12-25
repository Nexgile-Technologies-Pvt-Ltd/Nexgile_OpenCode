/**
 * LNG-3: a project whose documents are in German, on the local stack (a fresh organisation per test, SPC-16's
 * `specsTeam`).
 *
 * - The setting: the owner chooses Deutsch under Language of documents in Project settings, Templates, by keyboard, and
 *   saves it; the built-in Requirements template on the same tab is German; a spec made before stays as it is; the
 *   Activity has one line. axe.
 * - What follows it: a new spec "Kasse" starts in German, its requirements with `language: de` at the top; Insert
 *   requirement adds "Anforderung 2"; Insert EARS criterion offers the German patterns and writes one; "Die Kasse
 *   sollte schnell sein" is a finding of the Checks tab, a criterion of the patterns is none.
 * - A document of its own language: the Checks tab says Deutsch; French chosen there writes `language: fr` for a
 *   colleague too, Ctrl+Z takes it back; a document in English in the German project is checked in English.
 * - Rights and corner cases: a project Viewer and Editor see the setting off and the API refuses them; a Viewer reads
 *   the document's language and cannot choose it; a save the network drops keeps the choice; 320 px with axe.
 * - Draft with agent (runner containers, `NEXGILE_DEV_RUNNERS=provider`): the scripted model is asked for German, its
 *   answer leaves the front matter out, and the accepted document is German with the front matter kept.
 */
import type { Page } from '@playwright/test'
import { buildStarterDocument } from '@nexgile/spec-model/starter-documents'
import { builtInTemplate } from '@nexgile/spec-model/templates'
import { lastUserText } from '../../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { OFFLINE_ERRORS } from '../support/guards.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { runDocumentAction } from './support/document-actions.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { caretAtEndOf, editorMarkdown, openDocument, seedDocument, storedMarkdown, untilStored, type EditorSpec } from './support/spec-editor.ts'

const VIEWER = 'viewer@acme.test'
const EDITOR = 'editor@acme.test'
const GERMAN = { requirementIds: 'numbered', terminology: false, behaviourRules: false, language: 'de' } as const

const section = (page: Page) => page.locator('[data-writing-standard]')
const choice = (page: Page, language: string) => page.locator(`[data-writing-standard-language-choice="${language}"]`)
const save = (page: Page) => page.locator('[data-writing-standard-save]')
const saved = (page: Page) => page.getByText(en('specs.project.writingStandard.saved'))
const templateText = (page: Page) => page.locator('[data-template-text]')
const checksTab = (page: Page) => page.locator('[data-side-panel-tab="checks"]')
const languageOf = (page: Page) => page.locator('[data-document-language]')
const languageSelect = (page: Page) => page.locator('[data-document-language-select]')
const findingAt = (page: Page, code: string) => page.locator(`[data-checks-panel] [data-check-code^="${code}"]`)

const openTemplates = (page: Page, team: SpecsTeam, key: string) => openShown(page, team, `${specsPaths.project(team.orgSlug, key)}/settings/templates`, section(page))

async function germanProject(team: SpecsTeam, key: string) {
  const project = await createProject(team, { name: 'Kasse', key })
  await clientOf(team).call('specs.writingStandard.put', { params: { orgId: team.orgId, projectId: project.id }, body: GERMAN })
  return project
}

async function specOf(team: SpecsTeam, projectId: string, name: string): Promise<EditorSpec> {
  const spec = await createSpec(team, projectId, { name, type: 'feature' })
  const project = await clientOf(team).call('specs.projects.get', { params: { orgId: team.orgId, projectId } })
  return { project, spec, documents: Object.fromEntries(spec.documents.map(d => [d.kind, d.id])) } as EditorSpec
}

/** A requirements document with these criteria, in German. */
const german = (...criteria: string[]) => [
  '---',
  'language: de',
  '---',
  '',
  '# Anforderungsdokument: Kasse',
  '',
  '## Anforderungen',
  '',
  '### Anforderung 1: Zahlen',
  '',
  '**User Story:** Als Kunde möchte ich zahlen, damit ich die Ware bekomme.',
  '',
  '#### Akzeptanzkriterien',
  '',
  ...criteria.map((criterion, i) => `${i + 1}. ${criterion}`),
  '',
].join('\n')

test('the setting: Deutsch saved by keyboard; a new spec, the inserts and the checks are German, and a spec made before stays as it is', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Kasse', key: 'KAS' })
  const before = await specOf(team, project.id, 'Sign in')
  const beforeText = await storedMarkdown(team, before.documents.requirements!)

  await openTemplates(page, team, 'KAS')
  await expect(choice(page, 'en')).toBeChecked()
  await expect(templateText(page)).toHaveValue(builtInTemplate('spec-requirements'))
  await choice(page, 'en').focus()
  await page.keyboard.press('ArrowDown')
  await expect(choice(page, 'de')).toBeChecked()
  await expect(section(page)).toContainText(en('specs.project.writingStandard.language.hint'))
  await expectNoSeriousViolations(page)
  // a double click saves once
  await save(page).dblclick()
  await expect(saved(page)).toBeVisible()
  await expect(templateText(page)).toHaveValue(builtInTemplate('spec-requirements', GERMAN))
  await reloadShown(page, team, section(page))
  await expect(choice(page, 'de')).toBeChecked()
  const activity = await clientOf(team).call('specs.activity.list', { params: { orgId: team.orgId, projectId: project.id }, query: {} })
  expect(activity.items.filter(e => e.verb === 'specs.writing_standard.updated')).toHaveLength(1)

  // new documents only
  expect(await storedMarkdown(team, before.documents.requirements!)).toBe(beforeText)
  const target = await specOf(team, project.id, 'Kasse')
  const first = await storedMarkdown(team, target.documents.requirements!)
  expect(first).toBe(buildStarterDocument('requirements', 'Kasse', undefined, 'feature', undefined, undefined, { standard: GERMAN }))
  expect(first).toContain('---\nlanguage: de\n---\n\n# Anforderungsdokument: Kasse\n')
  expect(await storedMarkdown(team, target.documents.design!)).toContain('# Designdokument: Kasse\n')

  // Insert requirement and Insert EARS criterion write German
  await openDocument(page, team, target, 'requirements')
  await runDocumentAction(page, 'insert-requirement')
  await page.keyboard.type('Gutschein einlösen')
  await expect.poll(() => editorMarkdown(page, 'requirements')).toContain('### Anforderung 2: Gutschein einlösen\n')
  await caretAtEndOf(page, 'Gutschein einlösen')
  await runDocumentAction(page, 'insert-ears')
  const dialog = page.locator('[data-insert-ears]')
  await expect(dialog).toHaveAttribute('data-insert-ears-language', 'de')
  await expect(dialog.locator('[data-ears-pattern]')).toHaveCount(6)
  await dialog.locator('[data-ears-pattern="event"]').click()
  await dialog.locator('[data-ears-field="trigger"]').fill('der Kunde einen Gutschein eingibt')
  await dialog.locator('[data-ears-field="system"]').fill('die Kasse')
  await dialog.locator('[data-ears-field="response"]').fill('den Wert vom Betrag abziehen')
  await expect(dialog.locator('[data-insert-ears-preview]')).toHaveText('2. WENN der Kunde einen Gutschein eingibt, MUSS die Kasse den Wert vom Betrag abziehen')
  await expectNoSeriousViolations(page, { include: '[data-insert-ears]' })
  await dialog.locator('[data-insert-ears-submit]').click()
  await expect(dialog).toHaveCount(0)
  const stored = await untilStored(team, target.documents.requirements!, md => md.includes('WENN der Kunde einen Gutschein eingibt, MUSS die Kasse den Wert vom Betrag abziehen\n'), 'the German criterion')
  expect(stored).toContain('---\nlanguage: de\n---\n')
})

test('the checks: a vague German sentence is a finding and a German pattern is none; the language of a document is chosen in the Checks tab, for a colleague too, and undone', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  const project = await germanProject(team, 'KAS')
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const target = await specOf(team, project.id, 'Kasse')
  const id = target.documents.requirements!
  await seedDocument(team, id, german('Die Kasse sollte schnell sein', 'WENN der Kunde zahlt, MUSS die Kasse die Bestellnummer anzeigen'))

  await openDocument(page, team, target, 'requirements')
  await checksTab(page).click()
  await expect(languageOf(page)).toHaveAttribute('data-document-language', 'de')
  await expect(languageSelect(page)).toHaveValue('de')
  await expect(findingAt(page, 'EARS').first()).toBeVisible()
  const lines = await page.locator('[data-checks-panel] [data-check-file="requirements"]').evaluateAll(items => items.map(item => item.getAttribute('data-check-line')))
  // the first criterion (line 15) has findings, the second (line 16) none
  expect(lines).toContain('15')
  expect(lines).not.toContain('16')
  await expectNoSeriousViolations(page)

  // an Editor and a Viewer with the document open: the Viewer reads the language and cannot choose it
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page
  for (const other of [editor, viewer]) {
    await openDocument(other, team, target, 'requirements')
    await checksTab(other).click()
    await expect(languageOf(other)).toHaveAttribute('data-document-language', 'de')
  }
  await expect(languageSelect(viewer)).toHaveCount(0)
  await expect(languageOf(viewer)).toContainText(en('specs.productDocs.checks.language.shown', { language: 'Deutsch' }))

  // French chosen: the front matter says it, for everyone, and nothing of the text is translated
  await languageSelect(editor).selectOption('fr')
  await untilStored(team, id, md => md.startsWith('---\nlanguage: fr\n---\n'), 'language: fr')
  for (const other of [page, editor, viewer]) await expect(languageOf(other)).toHaveAttribute('data-document-language', 'fr')
  expect(await editorMarkdown(page, 'requirements')).toContain('# Anforderungsdokument: Kasse')
  await caretAtEndOf(editor, 'Die Kasse sollte schnell sein')
  await editor.keyboard.press('ControlOrMeta+z')
  await untilStored(team, id, md => md.startsWith('---\nlanguage: de\n---\n'), 'undone: language: de')
  for (const other of [page, editor, viewer]) await expect(languageOf(other)).toHaveAttribute('data-document-language', 'de')

  // a document in English in the same project is checked in English, and says so
  const english = await specOf(team, project.id, 'Refunds')
  await seedDocument(team, english.documents.requirements!, '# Requirements Document: Refunds\n\n## Requirements\n\n### Requirement 1: Refund\n\n#### Acceptance Criteria\n\n1. WHEN a refund is asked for THEN THE shop SHALL show its number\n')
  await openDocument(page, team, english, 'requirements')
  await checksTab(page).click()
  await expect(languageOf(page)).toHaveAttribute('data-document-language', 'en')
  await expect(findingAt(page, 'EARS')).toHaveCount(0)
  await caretAtEndOf(page, 'WHEN a refund is asked for')
  await runDocumentAction(page, 'insert-ears')
  await expect(page.locator('[data-insert-ears]')).toHaveAttribute('data-insert-ears-language', 'en')
  await page.keyboard.press('Escape')

  // 320 px: the tab with the language fits, and axe passes
  await page.setViewportSize({ width: 320, height: 800 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await expectNoSeriousViolations(page)
})

test('rights and corner cases: a Viewer and an Editor read the setting and cannot change it; a dropped save keeps the choice; 320 px', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [
    { email: VIEWER, orgRole: 'viewer' },
    { email: EDITOR, orgRole: 'editor' },
  ])
  const project = await germanProject(team, 'KAS')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const stored = () => clientOf(team).call('specs.writingStandard.get', { params: { orgId: team.orgId, projectId: project.id } })

  for (const email of [VIEWER, EDITOR]) {
    const other = team.people[email]!.page
    await openTemplates(other, team, 'KAS')
    await expect(choice(other, 'de')).toBeChecked()
    for (const language of ['en', 'de', 'fr']) await expect(choice(other, language)).toBeDisabled()
    await expect(save(other)).toHaveCount(0)
    const refused = await clientOf(team, team.people[email]!)
      .call('specs.writingStandard.put', { params: { orgId: team.orgId, projectId: project.id }, body: { ...GERMAN, language: 'fr' } })
      .then(() => 200, (err: { status?: number }) => err.status)
    expect(refused).toBe(403)
  }
  expect(await stored()).toEqual(GERMAN)

  await openTemplates(page, team, 'KAS')
  consoleGuard.allow(OFFLINE_ERRORS)
  await page.route('**/writing-standard', route => (route.request().method() === 'PUT' ? route.abort('internetdisconnected') : route.fallback()))
  await choice(page, 'fr').check()
  await save(page).click()
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: en('specs.project.errors.offline') })).toBeVisible()
  await expect(choice(page, 'fr')).toBeChecked()
  await page.unroute('**/writing-standard')
  expect(await stored()).toEqual(GERMAN)
  await save(page).click()
  await expect(saved(page)).toBeVisible()
  expect(await stored()).toEqual({ ...GERMAN, language: 'fr' })

  await page.setViewportSize({ width: 320, height: 800 })
  await reloadShown(page, team, section(page))
  await expect(choice(page, 'fr')).toBeChecked()
  expect(await section(page).evaluate(el => el.scrollWidth > el.clientWidth + 1)).toBe(false)
  await expectNoSeriousViolations(page)
})

test.describe('with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('Draft with agent asks for German and suggests it; the accepted document is German and keeps its front matter', async ({ page, browser, specsTeam, scriptedModel }) => {
    // a cold agent workspace starts its runner container first
    test.setTimeout(480_000)
    const drafted = german('WENN der Kunde zahlt, MUSS die Kasse die Bestellnummer anzeigen').replace('---\nlanguage: de\n---\n\n', '')
    let prompt = ''
    const model = await scriptedModel(body => {
      const text = lastUserText(body)
      if (!text.includes('# Specs agent job')) return undefined
      prompt = text
      return { content: `Hier ist das Dokument.\n\n\`\`\`\`markdown\n${drafted}\`\`\`\`\n` }
    }, { reply: 'ok' })
    const team = await specsTeam(browser, [])
    await shareConnection(team, model)
    const project = await germanProject(team, 'KAS')
    const target = await specOf(team, project.id, 'Kasse')
    const id = target.documents.requirements!
    await seedDocument(team, id, '---\nlanguage: de\n---\n\n# Anforderungsdokument: Kasse\n')

    await openDocument(page, team, target, 'requirements')
    const { job } = await clientOf(team).call('specs.agentJobs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { kind: 'draft', target: 'requirements', specId: target.spec.id } })
    await expect
      .poll(async () => (await clientOf(team).call('specs.agentJobs.get', { params: { orgId: team.orgId, jobId: job.id } })).job.status, { timeout: 360_000, intervals: [1000] })
      .toBe('succeeded')
    for (const words of ['German (Deutsch)', 'Akzeptanzkriterien', 'WENN', 'MUSS']) expect(prompt).toContain(words)
    await clientOf(team).call('specs.suggestions.decide', { params: { orgId: team.orgId, documentId: id }, body: { decision: 'accept', source: 'agent' } })
    expect(await untilStored(team, id, md => md.includes('Bestellnummer'), 'the German draft')).toBe(`---\nlanguage: de\n---\n\n${drafted}`)
  })
})

/** The organisation's shared AI connection to the scripted model, the default of every workspace (specs-agent-draft). */
async function shareConnection(team: SpecsTeam, model: Pick<ScriptedModel, 'baseUrl' | 'model'>): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    // a key the scripted model accepts; nothing secret about it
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
