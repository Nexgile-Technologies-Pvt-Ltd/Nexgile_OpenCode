/**
 * SSK-1's project skills on the local stack (a fresh organisation per test, SPC-16's `specsTeam`).
 *
 * - Create and edit (criteria 1 and 3): an Editor creates "Write API errors" in Design from the Skills tab; it opens
 *   in the editor under the Skills tab with its file `.nexgile/skills/write-api-errors/SKILL.md`; the Editor and the
 *   Owner type at once and both lines are stored; the Skill tab shows the category and writes a new description for
 *   both people (other front matter keys stay); the History tab names a version; a Commenter is in Suggesting, and
 *   their suggestion and comment are listed for the Owner. axe on the Skills tab, the New skill dialog and the panel.
 * - Upload (criterion 2): three `.md` files make three skills named after the files (a file's own category wins, its
 *   heading is the title); a `.pdf` and a file over 256 KB are refused with their sentence, before any request; a
 *   file whose name is taken says so, and Upload again sends only that one.
 * - Rights (criteria 4 and 5): a Commenter and a Viewer see the list without New skill, Upload, Rename or Delete and
 *   the API answers them 403; a Viewer reads the skill read-only. An Editor renames a skill (a taken name is said
 *   under the name), deletes one after the question, and a second delete of it from another tab counts as done; a
 *   Viewer who has the deleted skill open sees Page not found.
 * - Broken front matter (a file from a repository, or two people's offline changes of one line): the Skill tab and the
 *   Checks tab say so, typing into it is refused, and Replace with new front matter writes the three keys from what
 *   could be read, so the skill is fixed in the browser.
 * - SSK-2's writing rules: a new project lists its three writing-rules skills with their badge; an Editor renames one
 *   and edits its text, but no row of them has Delete and the API refuses one (409 `skill_protected`); a Viewer sees
 *   the badge without the Editor's sentence; the list at 320 px. The other tests count the team's own skills only.
 * - SSK-3.1's built-in skills, as shipped: each copy holds the shipped version and nothing newer is offered; **Add
 *   built-in skill**, opened by keyboard, says the project has every one and gives focus back on Escape; the API refuses a copy
 *   the project has (409 `skill_present`), a source it does not ship (404), and Update and Keep mine with nothing
 *   newer (409 `skill_up_to_date`); a Viewer has no Add built-in skill and gets 403. The notice, Update and Keep mine
 *   with a newer version run in `src/specs/__tests__/builtin-skills.integration.ts` (a test catalogue) and the
 *   Skills tab's unit tests.
 * - CAG-3's **Agent operating guide**: a new project lists it under Knowledge with the Built-in badge, and it opens; an
 *   Editor deletes it, **Add built-in skill** then offers it and adds it back (as `agent-operating-guide-2` while the
 *   deleted one's name is reserved); a Viewer opens it but has no Delete. The agent running it is tested in
 *   platform-api (test/agent-operating-guide.integration.ts).
 * - SSK-2.2's skill rules: a new writing-rules copy carries `rules: [<its kind>]`; one made before SSK-2.2 has no line
 *   and is tied to its own kind all the same (said on the Skills tab, and in the Skill tab "by default"); an Editor opens **Change writing rules** by keyboard, adds Designs and saves
 *   (`rules: [requirements.write, design.write]`), unties it (`rules: []`), and a Save with nothing changed writes
 *   nothing; a team skill is not tied until the Editor ties it to Test cases; a `rules` line naming an unknown word
 *   is said in the Skill tab, the Checks tab and the list, and Save writes the line again without it; a Viewer reads
 *   the section without the button; axe on the section and the dialog; the list at 320 px. The agent held to the rules
 *   is tested in platform-api (test/skill-rules.integration.ts, the turns and jobs integration tests).
 */
import type { Page } from '@playwright/test'
import type { ProjectDocumentSummary } from '@nexgile/platform-client'
import { readSkillFrontMatter } from '@nexgile/spec-model/skills'
import { BUILTIN_SKILLS } from '@nexgile/spec-model/skills/builtin'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { expectFile } from './support/facts.ts'
import { expectOpenTab, goToProjectTab } from './support/project-tabs.ts'
import { addProjectMember, clientOf, createProject, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { canAdd, doWithSkill, openAdd, openSkillOf, saysRules, skillDeeds, skillRow } from './support/skills-page.ts'
import { caretAtEndOf, editorContent, seedDocument, storedMarkdown, untilStored } from './support/spec-editor.ts'
import { openPanel, SIDE_PANEL } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const COMMENTER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'

const skillsPage = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/skills`

/** The team's own skills, without the copies of built-in skills every project has (SSK-2's writing rules, SSK-3). */
async function skills(team: SpecsTeam, projectId: string) {
  return (await allSkills(team, projectId)).filter((s) => s.source === null)
}

async function allSkills(team: SpecsTeam, projectId: string) {
  return (await clientOf(team).call('specs.skills.list', { params: { orgId: team.orgId, projectId } })).items
}

const WRITING_RULES = ['requirements-writing-rules', 'design-writing-rules', 'work-item-writing-rules']

async function newSkill(team: SpecsTeam, projectId: string, name: string, title: string, category: 'general' | 'design' | 'tests' = 'general'): Promise<ProjectDocumentSummary> {
  return clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId }, body: { kind: 'skill', name, title, category, description: `Use when ${title}.` } })
}

async function openSkill(page: Page, team: SpecsTeam, key: string, name: string): Promise<void> {
  await page.goto(`${skillsPage(team, key)}/${name}`)
  await expect(page.locator(`[data-project-doc="${name}"]`)).toBeVisible()
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
}

const skillField = (page: Page, name: 'category' | 'description') => page.locator(`[data-skill-field="${name}"]`)

test('an Editor creates "Write API errors" in Design; it opens in the editor; two people edit it; the Skill tab, a named version, a suggestion and a comment', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: COMMENTER, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Skills', key: 'SK' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, COMMENTER, 'commenter')
  const owner = team.owner.page
  const editor = team.people[EDITOR]!.page

  // the Skills tab from the project's tabs: a new project's built-in skills (SSK-2's three writing rules, CAG-3's
  // guide), nothing of the team's yet
  await editor.goto(specsPaths.project(team.orgSlug, 'SK'))
  await goToProjectTab(editor, 'skills')
  await expect(editor).toHaveURL(/\/specs\/SK\/skills$/)
  await expectOpenTab(editor, 'skills')
  await expect(editor.locator('[data-skill]')).toHaveCount(BUILTIN_SKILLS.length)
  await expectNoSeriousViolations(editor)

  // New skill: the name follows the title; the category and description go into the front matter
  await editor.locator('[data-new-skill]').click()
  const dialog = editor.locator('[data-settings-dialog="new-skill"]')
  await expect(dialog).toBeVisible()
  // pressed with nothing in it: the field that is missing is where one goes on
  await dialog.locator('[data-create-skill]').click()
  await expect(dialog.locator('[data-new-skill-title]')).toBeFocused()
  await dialog.locator('[data-new-skill-title]').fill('Write API errors')
  await expect(dialog.locator('[data-new-skill-name]')).toHaveValue('write-api-errors')
  await dialog.locator('[data-skill-category]').selectOption('design')
  await dialog.locator('[data-new-skill-description]').fill('Use when an endpoint returns an error: the JSON error shape and its codes.')
  await expectNoSeriousViolations(editor, { include: '[data-settings-dialog="new-skill"]' })
  // a double click creates one skill
  await dialog.locator('[data-create-skill]').dblclick()
  await expect(editor).toHaveURL(/\/specs\/SK\/skills\/write-api-errors$/)
  await expect(editor.locator('[data-project-doc="write-api-errors"]')).toHaveAttribute('data-project-doc-kind', 'skill')
  await expectFile(editor, 'write-api-errors', '.nexgile/skills/write-api-errors/SKILL.md')
  await expectOpenTab(editor, 'skills')
  await expect(editor.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  const listed = await skills(team, project.id)
  expect(listed.map((s) => ({ name: s.name, title: s.title, category: s.category, issues: s.issues }))).toEqual([{ name: 'write-api-errors', title: 'Write API errors', category: 'design', issues: [] }])
  const documentId = listed[0]!.id

  // two people type at once
  await openSkill(owner, team, 'SK', 'write-api-errors')
  await caretAtEndOf(editor, 'Write API errors')
  await caretAtEndOf(owner, 'to decide when to use it.')
  await Promise.all([editor.keyboard.type(' (editor)'), owner.keyboard.type(' [owner]')])
  const both = await untilStored(team, documentId, (md) => md.includes('(editor)') && md.includes('[owner]'), 'both people\'s typing')
  expect(readSkillFrontMatter(both)).toMatchObject({ name: 'write-api-errors', category: 'design', problem: null })
  await expect(editorContent(editor)).toContainText('[owner]')
  await expect(editorContent(owner)).toContainText('(editor)')

  // the Skill tab: the category, and a description written for both
  await openPanel(owner, 'skill')
  await expect(owner.locator('[data-skill-panel]')).toHaveAttribute('data-skill-panel-access', 'edit')
  await expect(skillField(owner, 'category')).toHaveValue('design')
  await skillField(owner, 'description').fill('Use when an endpoint answers 4xx or 5xx.')
  await skillField(owner, 'description').press('Tab')
  const described = await untilStored(team, documentId, (md) => md.includes('4xx or 5xx'), 'the description')
  expect(readSkillFrontMatter(described)).toMatchObject({ description: 'Use when an endpoint answers 4xx or 5xx.', category: 'design' })
  await skillField(owner, 'category').selectOption('tests')
  await untilStored(team, documentId, (md) => readSkillFrontMatter(md).category === 'tests', 'the category')
  await openPanel(editor, 'skill')
  await expect(skillField(editor, 'description')).toHaveValue('Use when an endpoint answers 4xx or 5xx.')
  await expect(skillField(editor, 'category')).toHaveValue('tests')
  await expectNoSeriousViolations(owner, { include: SIDE_PANEL })
  // an empty description is said in the panel
  await skillField(owner, 'description').fill('')
  await skillField(owner, 'description').press('Tab')
  await expect(owner.locator('[data-skill-issue="description_required"]')).toBeVisible()
  await expect.poll(async () => (await skills(team, project.id))[0]!.issues, { timeout: 15_000 }).toEqual(['description_required'])

  // a named version in the History tab
  await openPanel(owner, 'history')
  await owner.locator('[data-history-panel] [data-name-current-version]').click()
  await owner.locator('[data-version-name-input]').fill('First draft')
  await owner.locator('[data-version-name-input]').press('Enter')
  await expect.poll(async () => (await clientOf(team).call('specs.versions.list', { params: { orgId: team.orgId, documentId }, query: { limit: 100 } })).items.map((v) => v.name)).toContain('First draft')

  // a Commenter is in Suggesting; their suggestion and comment are the Owner's to see
  const commenter = team.people[COMMENTER]!.page
  await openSkill(commenter, team, 'SK', 'write-api-errors')
  await expect(commenter.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'suggesting')
  const asCommenter = clientOf(team, team.people[COMMENTER])
  await asCommenter.call('specs.suggestions.create', { params: { orgId: team.orgId, documentId }, body: { kind: 'insert', anchor: { quote: { exact: 'Write API errors' } }, text: ' for every route' } })
  await asCommenter.call('specs.comments.createThread', { params: { orgId: team.orgId, documentId }, body: { anchor: { type: 'document' }, body: 'Should this cover 429?' } })
  await openPanel(owner, 'suggestions')
  await expect(owner.locator('[data-suggestions-pending] > li')).toHaveCount(1, { timeout: 15_000 })
  await openPanel(owner, 'comments')
  await expect(owner.locator(SIDE_PANEL)).toContainText('Should this cover 429?', { timeout: 15_000 })
})

test('upload: three .md files make three skills; a .pdf and a file over 256 KB are refused; a taken name is said and sent again alone', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(150_000)
  // the taken name's 409 is an answer this test asks for
  consoleGuard.allow(/status of 409 \(Conflict\)/)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Uploads', key: 'UP' })
  await newSkill(team, project.id, 'triage', 'Triage')

  await page.goto(skillsPage(team, 'UP'))
  await expect(skillRow(page, 'triage')).toBeVisible()
  await openAdd(page, 'upload')
  const dialog = page.locator('[data-settings-dialog="upload-skills"]')
  await expect(dialog).toBeVisible()
  await dialog.locator('[data-skill-category]').selectOption('tests')
  await dialog.locator('[data-upload-input]').setInputFiles([
    { name: 'review-checklist.md', mimeType: 'text/markdown', buffer: Buffer.from('# Review checklist\n\nCheck the tests first.\n') },
    { name: 'API errors.md', mimeType: 'text/markdown', buffer: Buffer.from('---\nname: whatever\ndescription: Use for API errors.\ncategory: design\nlicense: MIT\n---\n\n# API errors\n\nUse the one error shape.\n') },
    { name: 'naming_rules.md', mimeType: 'text/markdown', buffer: Buffer.from('Names are nouns. ✅ 日本語\n') },
    { name: 'triage.md', mimeType: 'text/markdown', buffer: Buffer.from('# Triage again\n') },
    { name: 'diagram.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') },
    { name: 'huge.md', mimeType: 'text/markdown', buffer: Buffer.alloc(256 * 1024 + 1, 'a') },
  ])
  await expect(dialog.locator('[data-upload-file="diagram.pdf"]')).toHaveAttribute('data-upload-state', 'refused')
  await expect(dialog.locator('[data-upload-file="diagram.pdf"]')).toContainText(en('specs.skills.upload.wrongType'))
  await expect(dialog.locator('[data-upload-file="huge.md"]')).toContainText(en('specs.skills.upload.tooLarge', { max: 256 }))
  // before anything was sent, nothing is said to be created
  await expect(dialog.locator('[data-upload-summary]')).toHaveText(en('specs.skills.upload.failedCount_other', { count: 2 }))
  await expectNoSeriousViolations(page, { include: '[data-settings-dialog="upload-skills"]' })
  await dialog.locator('[data-upload-skills]').click()
  await expect(dialog.locator('[data-upload-file="review-checklist.md"]')).toHaveAttribute('data-upload-state', 'created', { timeout: 30_000 })
  await expect(dialog.locator('[data-upload-file="API errors.md"]')).toHaveAttribute('data-upload-state', 'created')
  await expect(dialog.locator('[data-upload-file="naming_rules.md"]')).toHaveAttribute('data-upload-state', 'created')
  await expect(dialog.locator('[data-upload-file="triage.md"]')).toHaveAttribute('data-upload-state', 'failed')
  await expect(dialog.locator('[data-upload-file="triage.md"]')).toContainText(en('specs.skills.errors.nameTaken'))
  await expect(dialog.locator('[data-upload-summary]')).toContainText(en('specs.skills.upload.createdCount_other', { count: 3 }))

  const byName = Object.fromEntries((await skills(team, project.id)).map((s) => [s.name, s]))
  expect(Object.keys(byName).sort()).toEqual(['api-errors', 'naming-rules', 'review-checklist', 'triage'])
  expect(byName['review-checklist']).toMatchObject({ title: 'Review checklist', category: 'tests', issues: ['description_required'] })
  // the file's own category and description win, and its name line follows the skill's name
  expect(byName['api-errors']).toMatchObject({ title: 'API errors', category: 'design', description: 'Use for API errors.', issues: [] })
  const stored = await storedMarkdown(team, byName['api-errors']!.id)
  expect(readSkillFrontMatter(stored).name).toBe('api-errors')
  expect(stored).toContain('license: MIT')
  expect(byName['naming-rules']).toMatchObject({ title: 'Naming rules', category: 'tests' })
  expect(await storedMarkdown(team, byName['naming-rules']!.id)).toContain('✅ 日本語')
  // the list shows them by category
  await expect(skillRow(page, 'api-errors', 'design')).toBeVisible()
  await expect(skillRow(page, 'review-checklist', 'tests')).toBeVisible()

  // Upload again sends only the failed file (still taken)
  await dialog.locator('[data-upload-skills]').click()
  await expect(dialog.locator('[data-upload-file="triage.md"]')).toHaveAttribute('data-upload-state', 'failed')
  await expect(dialog.locator('[data-upload-file="review-checklist.md"]')).toHaveAttribute('data-upload-state', 'created')
  expect(await skills(team, project.id)).toHaveLength(4)
  // a created skill's link opens it
  await dialog.locator('[data-upload-file="api-errors.md"], [data-upload-file="API errors.md"]').locator('[data-upload-created-link]').click()
  await expect(page).toHaveURL(/\/skills\/api-errors$/)
  await expect(page.locator('[data-project-doc="api-errors"]')).toBeVisible()
})

test('upload: files that were saved twice, by Notepad or below an empty line have the name and the description that they had', async ({ page, browser, specsTeam, consoleGuard }) => {
  consoleGuard.allow(/status of 409 \(Conflict\)/)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Uploads again', key: 'UPA' })
  await page.goto(skillsPage(team, 'UPA'))
  await expect(skillRow(page, 'requirements-writing-rules')).toBeVisible()
  await openAdd(page, 'upload')
  const dialog = page.locator('[data-settings-dialog="upload-skills"]')
  const skill = (name: string) => `---\nname: ${name}\ndescription: Use for ${name}.\ncategory: design\n---\n\nSay it in cents.\n`
  const files: Record<string, [text: string, name: string]> = {
    'SKILL (1).md': [skill('price-check'), 'price-check'],
    'money-rules.md.txt': [`\uFEFF\n${skill('money-rules')}`.replaceAll('\n', '\r\n'), 'money-rules'],
    'delivery-notes - Copy.md': [skill('delivery-notes').replaceAll('---', '—'), 'delivery-notes'],
    'step 2.md': [skill('step-2'), 'step-2'],
  }
  await dialog.locator('[data-upload-input]').setInputFiles(Object.entries(files).map(([name, [text]]) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) })))
  const rowOf = (file: string) => dialog.locator(`[data-upload-file="${file}"]`)
  for (const [file, [, name]] of Object.entries(files)) await expect(rowOf(file), 'before anything is sent').toContainText(en('specs.skills.upload.becomes', { file: `.nexgile/skills/${name}/SKILL.md` }))
  await dialog.locator('[data-upload-skills]').click()
  for (const file of Object.keys(files)) await expect(rowOf(file)).toHaveAttribute('data-upload-state', 'created', { timeout: 30_000 })
  const all = await skills(team, project.id)
  for (const [, name] of Object.values(files)) {
    const one = all.find((s) => s.name === name)
    expect(one).toMatchObject({ description: `Use for ${name}.`, category: 'design', issues: [] })
    expect((await storedMarkdown(team, one!.id)).replaceAll('\r', '')).toMatch(/^---\nname: [^—]*\n---\n\nSay it in cents\.\n$/)
  }
  // the second copy of a skill that is here is told, and is no second skill beside it
  await dialog.locator('[data-upload-input]').setInputFiles([{ name: 'price-check (2).md', mimeType: 'text/markdown', buffer: Buffer.from(skill('price-check')) }])
  await dialog.locator('[data-upload-skills]').click()
  await expect(rowOf('price-check (2).md')).toContainText(en('specs.skills.errors.nameTaken'))
  expect(await skills(team, project.id)).toHaveLength(all.length)
})

test('rights: a Commenter and a Viewer read only (403 from the API); an Editor renames and deletes; a taken name; a skill deleted meanwhile', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: COMMENTER, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  // the taken name's 409 and the second delete's 404 are answers this test asks for
  team.people[EDITOR]!.consoleGuard.allow(/status of 409 \(Conflict\)|status of 404 \(Not Found\)/)
  const project = await createProject(team, { name: 'Rights', key: 'RI' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, COMMENTER, 'commenter')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const errors = await newSkill(team, project.id, 'write-api-errors', 'Write API errors', 'design')
  await newSkill(team, project.id, 'triage', 'Triage')

  for (const email of [COMMENTER, VIEWER]) {
    const reader = team.people[email]!.page
    await reader.goto(skillsPage(team, 'RI'))
    expect(await skillDeeds(skillRow(reader, 'write-api-errors'))).toEqual([])
    await expect(reader.locator('[data-new-skill]')).toHaveCount(0)
    expect(await canAdd(reader, 'upload')).toBe(false)
    const as = clientOf(team, team.people[email])
    await expect(as.call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { kind: 'skill', name: 'mine', title: 'Mine' } })).rejects.toMatchObject({ status: 403 })
    await expect(as.call('specs.projectDocs.update', { params: { orgId: team.orgId, documentId: errors.id }, body: { name: 'renamed' } })).rejects.toMatchObject({ status: 403 })
    await expect(as.call('specs.skills.delete', { params: { orgId: team.orgId, projectId: project.id, documentId: errors.id } })).rejects.toMatchObject({ status: 403 })
  }
  // a Viewer reads the skill: the editor and the Skill tab read only. The page stays open while the Editor deletes the
  // skill at the end, so its reads of the deleted document (its mentions) answer 404
  team.people[VIEWER]!.consoleGuard.allow(/status of 404 \(Not Found\)/)
  const viewer = team.people[VIEWER]!.page
  await openSkill(viewer, team, 'RI', 'write-api-errors')
  await expect(viewer.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'viewing')
  await openPanel(viewer, 'skill')
  await expect(skillField(viewer, 'category')).toBeDisabled()
  await expect(skillField(viewer, 'description')).toBeDisabled()

  // an Editor renames: a taken name is said under the name, then a free one
  const editor = team.people[EDITOR]!.page
  await editor.goto(skillsPage(team, 'RI'))
  await doWithSkill(skillRow(editor, 'triage'), 'rename')
  const rename = editor.locator('[data-settings-dialog="rename-skill"]')
  await rename.locator('[data-rename-skill-name]').fill('write-api-errors')
  await rename.locator('[data-rename-skill-save]').click()
  await expect(rename.locator('[data-rename-skill-name-error]')).toHaveText(en('specs.skills.errors.nameTaken'))
  await rename.locator('[data-rename-skill-name]').fill('feedback-triage')
  await rename.locator('[data-rename-skill-title]').fill('Feedback triage')
  await expectNoSeriousViolations(editor, { include: '[data-settings-dialog="rename-skill"]' })
  await rename.locator('[data-rename-skill-save]').click()
  await expect(skillRow(editor, 'feedback-triage')).toContainText('Feedback triage')
  await expect(editor.locator('[data-skill="triage"]')).toHaveCount(0)
  // its text still names it triage: the Skill tab says so and writes the new name on request
  await openSkill(editor, team, 'RI', 'feedback-triage')
  await openPanel(editor, 'skill')
  await expect(editor.locator('[data-skill-name-differs="triage"]')).toContainText(en('specs.skills.panel.nameDiffers', { written: 'triage', name: 'feedback-triage' }))
  await editor.locator('[data-skill-write-name]').click()
  const renamedId = (await skills(team, project.id)).find((s) => s.name === 'feedback-triage')!.id
  await untilStored(team, renamedId, (md) => readSkillFrontMatter(md).name === 'feedback-triage', 'the new name line')
  await expect(editor.locator('[data-skill-name-differs]')).toHaveCount(0)
  await editor.goto(skillsPage(team, 'RI'))

  // Delete asks first; Cancel keeps it
  await doWithSkill(skillRow(editor, 'feedback-triage'), 'delete')
  const remove = editor.locator('[data-settings-dialog="delete-skill"]')
  await expect(remove).toContainText(en('specs.skills.delete.question', { title: 'Feedback triage' }))
  await expectNoSeriousViolations(editor, { include: '[data-settings-dialog="delete-skill"]' })
  await remove.getByRole('button', { name: en('specs.project.cancel') }).click()
  await expect(editor.locator('[data-skill="feedback-triage"]')).toBeVisible()
  // deleted in another tab meanwhile: the second delete counts as done
  await doWithSkill(skillRow(editor, 'feedback-triage'), 'delete')
  const triage = (await skills(team, project.id)).find((s) => s.name === 'feedback-triage')!
  await clientOf(team).call('specs.skills.delete', { params: { orgId: team.orgId, projectId: project.id, documentId: triage.id } })
  await remove.locator('[data-delete-skill-confirm]').click()
  await expect(remove).toHaveCount(0)
  await expect(editor.locator('[data-skill="feedback-triage"]')).toHaveCount(0)
  // the Editor deletes the other one; its page is then not found; the writing rules stay
  await doWithSkill(skillRow(editor, 'write-api-errors'), 'delete')
  await remove.locator('[data-delete-skill-confirm]').click()
  await expect(editor.locator('[data-skill="write-api-errors"]')).toHaveCount(0)
  await expect(editor.locator('[data-skill]')).toHaveCount(BUILTIN_SKILLS.length)
  expect(await skills(team, project.id)).toEqual([])
  // the Viewer, who still had it open, is told it is gone (Page not found) without a reload
  await expect(viewer.locator('[data-project-doc]')).toHaveCount(0)
  await page.goto(`${skillsPage(team, 'RI')}/write-api-errors`)
  await expect(page.locator('[data-project-doc]')).toHaveCount(0)
})

test('broken front matter: said in the Skill tab and the Checks tab; Replace with new front matter fixes it in the browser', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Broken', key: 'BF' })
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const made = await newSkill(team, project.id, 'write-api-errors', 'Write API errors', 'design')
  await seedDocument(team, made.id, '---\nname: write-api-errors\ndescription: Use when a route answers 4xx.\ncategory: design\nowner: [unclosed\n---\n\n# Write API errors\n\nBody.\n')
  expect((await skills(team, project.id))[0]!.issues).toEqual(['front_matter_invalid'])

  // a Viewer is told, without the button
  const viewer = team.people[VIEWER]!.page
  await openSkill(viewer, team, 'BF', 'write-api-errors')
  await openPanel(viewer, 'skill')
  await expect(viewer.locator('[data-skill-front-matter-problem="invalid"]')).toContainText(en('specs.skills.panel.notEditable'))
  await expect(viewer.locator('[data-skill-replace]')).toHaveCount(0)

  await openSkill(page, team, 'BF', 'write-api-errors')
  await openPanel(page, 'checks')
  await expect(page.locator('[data-checks-panel] [data-check-code="SKILL_FRONT_MATTER_INVALID"]')).toContainText(en('specs.skills.checks.frontMatterInvalid'))
  // taking the front matter away with Backspace at the start of the text is refused with where to change it
  await editorContent(page).focus()
  await page.keyboard.press('ControlOrMeta+Home')
  await page.keyboard.press('Backspace')
  await expect(page.locator('[data-edit-refused="specs.skills.usePanel"]')).toHaveText(en('specs.skills.usePanel'))
  expect(await storedMarkdown(team, made.id)).toContain('owner: [unclosed')
  await openPanel(page, 'skill')
  await expect(page.locator('[data-skill-front-matter-problem="invalid"]')).toContainText(en('specs.skills.panel.replaceHint'))
  // what could be read leniently is shown, read only
  await expect(skillField(page, 'description')).toHaveValue('Use when a route answers 4xx.')
  await expect(skillField(page, 'description')).toBeDisabled()
  await expectNoSeriousViolations(page, { include: '[data-skill-panel]' })
  await page.locator('[data-skill-replace]').click()
  await expect(page.locator('[data-skill-front-matter-problem]')).toHaveCount(0)
  const fixed = await untilStored(team, made.id, (md) => readSkillFrontMatter(md).problem === null, 'the new front matter')
  expect(readSkillFrontMatter(fixed)).toMatchObject({ name: 'write-api-errors', description: 'Use when a route answers 4xx.', category: 'design' })
  expect(fixed).not.toContain('owner:')
  expect(fixed).toContain('# Write API errors\n\nBody.')
  // the fields work again, and the Viewer's tab follows
  await skillField(page, 'category').selectOption('tests')
  await untilStored(team, made.id, (md) => readSkillFrontMatter(md).category === 'tests', 'category tests')
  await expect(viewer.locator('[data-skill-front-matter-problem]')).toHaveCount(0)
  await expect(skillField(viewer, 'category')).toHaveValue('tests')
  expect((await skills(team, project.id))[0]!.issues).toEqual([])
})

test('the writing rules: every new project has them; an Editor renames one and edits it; nobody deletes one; a Viewer sees the badge', async ({ browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Rules', key: 'WR' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const rules = (await allSkills(team, project.id)).filter((s) => s.protected)
  expect(rules.map((s) => [s.name, s.category, s.source, s.protected, s.issues])).toEqual([
    ['requirements-writing-rules', 'requirements', 'writing-rules/requirements', true, []],
    ['design-writing-rules', 'design', 'writing-rules/design', true, []],
    ['work-item-writing-rules', 'work_items', 'writing-rules/work-items', true, []],
  ])

  // an Editor: each row has the badge and the sentence, Rename, and no Delete
  const editor = team.people[EDITOR]!.page
  await editor.goto(skillsPage(team, 'WR'))
  for (const name of WRITING_RULES) {
    const row = skillRow(editor, name)
    const deeds = await skillDeeds(row)
    expect(deeds).toContain('rename')
    expect(deeds).not.toContain('delete')
  }
  await expectNoSeriousViolations(editor)
  // the API refuses the delete, for the Owner too, and says why
  const design = rules.find((s) => s.name === 'design-writing-rules')!
  await expect(clientOf(team).call('specs.skills.delete', { params: { orgId: team.orgId, projectId: project.id, documentId: design.id } })).rejects.toMatchObject({ status: 409, code: 'skill_protected' })
  await expect(clientOf(team).call('specs.projectDocs.delete', { params: { orgId: team.orgId, documentId: design.id } })).rejects.toMatchObject({ status: 409, code: 'skill_protected' })
  expect(await allSkills(team, project.id)).toHaveLength(BUILTIN_SKILLS.length)

  // renamed like any skill, and still protected
  await doWithSkill(skillRow(editor, 'requirements-writing-rules'), 'rename')
  const rename = editor.locator('[data-settings-dialog="rename-skill"]')
  await rename.locator('[data-rename-skill-name]').fill('our-requirement-rules')
  await rename.locator('[data-rename-skill-title]').fill('Our requirement rules')
  await rename.locator('[data-rename-skill-save]').click()
  const renamed = skillRow(editor, 'our-requirement-rules')
  await expect(renamed).toContainText('Our requirement rules')
  expect(await skillDeeds(renamed)).not.toContain('delete')

  // edited like any skill: a house rule added at the end
  const requirementsId = rules.find((s) => s.name === 'requirements-writing-rules')!.id
  await openSkill(editor, team, 'WR', 'our-requirement-rules')
  await expect(editor.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'editing')
  await caretAtEndOf(editor, 'and each title says what a person can do.')
  await editor.keyboard.press('Enter')
  await editor.keyboard.type('Every requirements document has a Terminology section.')
  const edited = await untilStored(team, requirementsId, (md) => md.includes('a Terminology section.'), 'the house rule')
  expect(readSkillFrontMatter(edited)).toMatchObject({ category: 'requirements', problem: null })
  expect((await allSkills(team, project.id)).find((s) => s.id === requirementsId)).toMatchObject({ name: 'our-requirement-rules', protected: true })

  // a Viewer sees the badge, without the Editor's sentence, Rename or Delete; the list fits 320 px
  const viewer = team.people[VIEWER]!.page
  await viewer.setViewportSize({ width: 320, height: 800 })
  await viewer.goto(skillsPage(team, 'WR'))
  expect(await skillDeeds(skillRow(viewer, 'our-requirement-rules'))).toEqual([])
  expect(await viewer.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await expectNoSeriousViolations(viewer)
})

test('SSK-3.1 built-in skills as shipped: copies at the shipped version, nothing newer; Add built-in skill says every one is here; the API refuses the rest', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Built-in', key: 'BI' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const copies = await allSkills(team, project.id)
  // each at the version this release ships, by category (General before Knowledge before Requirements, Feedback (FB-3)
  // before Tests, Tests last), then title
  const shipped = new Map(BUILTIN_SKILLS.map((s) => [s.source, s.version]))
  expect(copies.map((s) => [s.source, s.sourceVersion, s.newerVersion])).toEqual(copies.map((s) => [s.source, shipped.get(s.source ?? ''), null]))
  expect(copies.map((s) => s.source)).toEqual(['builtin/get-started', 'builtin/import-from-jira', 'builtin/executive-summary', 'builtin/plan', 'builtin/prototype-to-product', 'builtin/reverse-engineering', 'builtin/agent-operating-guide', 'builtin/compare-old-specs', 'builtin/compare-releases', 'builtin/decision-log', 'builtin/design-system', 'builtin/find-contradictions', 'builtin/find-oddities', 'builtin/meeting-notes', 'builtin/product-research', 'builtin/release-notes', 'builtin/requirements-done', 'builtin/bring-copies-together', 'builtin/clickable-design', 'builtin/demand-list', 'builtin/describe-ai-behavior', 'builtin/link-to-goals', 'builtin/missing-topics', 'builtin/organise-features', 'builtin/parity', 'builtin/quality-targets', 'builtin/questions-for-roles', 'builtin/quick-requirements-qa', 'writing-rules/requirements', 'builtin/review-requirements', 'builtin/wireframe-requirement', 'builtin/check-design-references', 'builtin/data-migration-mapping', 'writing-rules/design', 'builtin/detect-code-drift', 'builtin/fix-design-from-drift', 'builtin/link-design-to-code', 'builtin/quick-design-qa', 'builtin/requirements-and-design-in-step', 'builtin/review-design', 'builtin/duplicate-check', 'builtin/extract-work-items', 'builtin/phase-planning', 'builtin/review-current-phase', 'builtin/what-is-left-to-build', 'writing-rules/work-items', 'builtin/groom-themes', 'builtin/theme-business-case', 'builtin/theme-work-item', 'builtin/triage-feedback', 'builtin/draft-test-cases', 'builtin/run-tests'])
  const params = { orgId: team.orgId, projectId: project.id }
  const owner = clientOf(team)
  expect((await owner.call('specs.skills.builtinList', { params })).items).toEqual([])
  await expect(owner.call('specs.skills.addBuiltin', { params, body: { source: 'writing-rules/design' } })).rejects.toMatchObject({ status: 409, code: 'skill_present' })
  await expect(owner.call('specs.skills.addBuiltin', { params, body: { source: 'builtin/no-such-skill' } })).rejects.toMatchObject({ status: 404 })
  const design = copies.find((s) => s.source === 'writing-rules/design')!
  const onDesign = { ...params, documentId: design.id }
  await expect(owner.call('specs.skills.updateBuiltin', { params: onDesign, body: { revision: design.revision } })).rejects.toMatchObject({ status: 409, code: 'skill_up_to_date' })
  await expect(owner.call('specs.skills.keepBuiltin', { params: onDesign, body: { version: 2 } })).rejects.toMatchObject({ status: 409, code: 'skill_up_to_date' })

  // an Editor opens Add built-in skill by keyboard: every built-in skill is here; Escape closes it, focus comes back
  const editor = team.people[EDITOR]!.page
  await editor.goto(skillsPage(team, 'BI'))
  await expect(editor.locator('[data-skill="design-writing-rules"]')).toBeVisible()
  await expect(editor.locator('[data-skill-newer]')).toHaveCount(0)
  const open = await openAdd(editor, 'builtin')
  const dialog = editor.locator('[data-settings-dialog="add-builtin-skill"]')
  await expect(dialog.locator('[data-builtin-none]')).toHaveText(en('specs.skills.page.addBuiltinNone'))
  await expectNoSeriousViolations(editor)
  await editor.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(open).toBeFocused()

  // a Viewer: no Add built-in skill, and the API refuses each write
  const viewer = team.people[VIEWER]!
  await viewer.page.goto(skillsPage(team, 'BI'))
  await expect(viewer.page.locator('[data-skill="design-writing-rules"]')).toBeVisible()
  expect(await canAdd(viewer.page, 'builtin')).toBe(false)
  const asViewer = clientOf(team, viewer)
  expect((await asViewer.call('specs.skills.builtinList', { params })).items).toEqual([])
  await expect(asViewer.call('specs.skills.addBuiltin', { params, body: { source: 'writing-rules/design' } })).rejects.toMatchObject({ status: 403 })
  await expect(asViewer.call('specs.skills.updateBuiltin', { params: onDesign, body: { revision: design.revision } })).rejects.toMatchObject({ status: 403 })
  await expect(asViewer.call('specs.skills.keepBuiltin', { params: onDesign, body: { version: 2 } })).rejects.toMatchObject({ status: 403 })
})

test('CAG-3 Agent operating guide: every new project has it, Built-in, under Knowledge; deleted, Add built-in skill brings it back; a Viewer reads it', async ({ browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Guide', key: 'AG' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const params = { orgId: team.orgId, projectId: project.id }
  const guide = (await allSkills(team, project.id)).find((s) => s.source === 'builtin/agent-operating-guide')!
  expect(guide).toMatchObject({ name: 'agent-operating-guide', title: 'Agent operating guide', category: 'knowledge', protected: false, sourceVersion: 1, newerVersion: null, issues: [] })

  // an Editor: the row under Knowledge, with the Built-in badge (not the writing rules'), Rename and Delete
  const editor = team.people[EDITOR]!.page
  await editor.goto(skillsPage(team, 'AG'))
  const row = skillRow(editor, 'agent-operating-guide', 'coding_agents')
  await expect(row).toContainText('Agent operating guide')
  await expect(row.locator('[data-row-second]')).toContainText('agent operating guide')
  expect(await skillDeeds(row)).toEqual(expect.arrayContaining(['rename', 'delete']))
  await expectNoSeriousViolations(editor)

  // it opens in the editor, with the interview and the guide's template
  await openSkill(editor, team, 'AG', 'agent-operating-guide')
  await expect(editorContent(editor)).toContainText('Interview the team')
  await expect(editorContent(editor)).toContainText('Branches and commits')
  await expect(editorContent(editor)).toContainText('Not decided yet')

  // deleted, Add built-in skill offers it and adds it back under another name while the old one is reserved
  await editor.goto(skillsPage(team, 'AG'))
  await doWithSkill(skillRow(editor, 'agent-operating-guide'), 'delete')
  await editor.locator('[data-delete-skill-confirm]').click()
  await expect(editor.locator('[data-skill="agent-operating-guide"]')).toHaveCount(0)
  expect((await clientOf(team).call('specs.skills.builtinList', { params })).items.map((i) => i.source)).toEqual(['builtin/agent-operating-guide'])
  await openAdd(editor, 'builtin')
  const dialog = editor.locator('[data-settings-dialog="add-builtin-skill"]')
  const offered = dialog.locator('[data-builtin-skill="builtin/agent-operating-guide"]')
  await expect(offered).toContainText('Agent operating guide')
  await offered.locator('[data-builtin-add]').click()
  await expect(dialog.locator('[data-builtin-added]')).toContainText('Agent operating guide')
  await expect(dialog.locator('[data-builtin-none]')).toHaveText(en('specs.skills.page.addBuiltinNone'))
  await editor.keyboard.press('Escape')
  await expect(skillRow(editor, 'agent-operating-guide-2')).toBeVisible()
  const back = (await allSkills(team, project.id)).find((s) => s.source === 'builtin/agent-operating-guide')!
  expect(back).toMatchObject({ name: 'agent-operating-guide-2', sourceVersion: 1, protected: false })
  await expect(clientOf(team).call('specs.skills.addBuiltin', { params, body: { source: 'builtin/agent-operating-guide' } })).rejects.toMatchObject({ status: 409, code: 'skill_present' })

  // a Viewer: the row and the page, no Rename, Delete or Add built-in skill
  const viewer = team.people[VIEWER]!.page
  await viewer.goto(skillsPage(team, 'AG'))
  const viewerRow = skillRow(viewer, 'agent-operating-guide-2')
  expect(await skillDeeds(viewerRow)).toEqual([])
  expect(await canAdd(viewer, 'builtin')).toBe(false)
  await openSkillOf(viewerRow)
  await expect(viewer.locator('[data-project-doc="agent-operating-guide-2"]')).toBeVisible()
  await expect(editorContent(viewer)).toContainText('Interview the team', { timeout: 30_000 })
})

test('SSK-2.2 skill rules: the Skill tab says what a skill is tied to; an Editor ties and unties one; an unknown word is said and dropped; a Viewer reads it', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Tied rules', key: 'TR' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  // a new project's copies: each writing-rules skill is tied to its own kind without a rules line; Plan, the guide,
  // the two Quick Q&A skills (GRN-3), the two review skills (GRN-4), Requirements and design in step (SYNC-2.1), Check
  // design references (SYNC-3), Draft
  // test cases (TST-2.2), Get started (GRN-1.2), Reverse engineering (BRN-1.2), Prototype to product (SCP-13), KB-4's four knowledge skills, Detect code
  // drift (SYNC-1.2), Link design to code (BRN-3.3), Extract work items (WI-1), What is left to build (BRN-5), Import
  // from Jira (BRN-6), Wireframe this requirement (UX-1), Design system (UX-3) and Are the requirements done? (GRN-8), chosen
  // rather than read before every change, and Run tests
  // (TST-4.3, the test agent's rules) to none
  const copies = await allSkills(team, project.id)
  expect(copies.map((s) => [s.name, s.rules, s.issues])).toEqual([
    ['get-started', [], []],
    ['import-from-jira', [], []],
    ['executive-summary', [], []],
    ['plan', [], []],
    ['prototype-to-product', [], []],
    ['reverse-engineering', [], []],
    ['agent-operating-guide', [], []],
    ['compare-old-specs', [], []],
    ['compare-releases', [], []],
    ['decision-log', [], []],
    ['design-system', [], []],
    ['find-contradictions', [], []],
    ['find-oddities', [], []],
    ['meeting-notes', [], []],
    ['product-research', [], []],
    ['release-notes', [], []],
    ['requirements-done', [], []],
    ['bring-copies-together', [], []],
    ['clickable-design', [], []],
    ['demand-list', [], []],
    ['describe-ai-behavior', [], []],
    ['link-to-goals', [], []],
    ['missing-topics', [], []],
    ['organise-features', [], []],
    ['parity', [], []],
    ['quality-targets', [], []],
    ['questions-for-roles', [], []],
    ['quick-requirements-qa', [], []],
    ['requirements-writing-rules', ['requirements.write'], []],
    ['review-requirements', [], []],
    ['wireframe-requirement', [], []],
    ['check-design-references', [], []],
    ['data-migration-mapping', [], []],
    ['design-writing-rules', ['design.write'], []],
    ['detect-code-drift', [], []],
    ['fix-design-from-drift', [], []],
    ['link-design-to-code', [], []],
    ['quick-design-qa', [], []],
    ['requirements-and-design-in-step', [], []],
    ['review-design', [], []],
    ['duplicate-check', [], []],
    ['extract-work-items', [], []],
    ['phase-planning', [], []],
    ['review-current-phase', [], []],
    ['what-is-left-to-build', [], []],
    ['work-item-writing-rules', ['work_items.write'], []],
    ['groom-themes', [], []],
    ['theme-business-case', [], []],
    ['theme-work-item', [], []],
    ['triage-feedback', [], []],
    ['draft-test-cases', [], []],
    ['run-tests', [], []],
  ])
  const requirementsId = copies.find((s) => s.name === 'requirements-writing-rules')!.id
  // a new copy carries its line; one made before SSK-2.2 has none and is tied to its own kind all the same
  const shipped = await storedMarkdown(team, requirementsId)
  expect(shipped).toMatch(/^rules: \[requirements\.write\]$/m)
  await seedDocument(team, requirementsId, shipped.replace(/^rules: .*\n/m, ''))
  expect(readSkillFrontMatter(await storedMarkdown(team, requirementsId)).rules).toBeNull()
  expect((await allSkills(team, project.id)).find((s) => s.id === requirementsId)).toMatchObject({ rules: ['requirements.write'], issues: [] })
  const kinds = (...keys: string[]) => keys.map((k) => en(`specs.skills.rules.action.${k}`))

  // the Skills tab says it on each row tied to a kind
  const editor = team.people[EDITOR]!.page
  await editor.goto(skillsPage(team, 'TR'))
  await saysRules(skillRow(editor, 'requirements-writing-rules'), kinds('requirements')[0]!)
  await saysRules(skillRow(editor, 'work-item-writing-rules'), kinds('workItems')[0]!)
  await saysRules(skillRow(editor, 'agent-operating-guide'), null)

  // the Skill tab: tied by default; Change writing rules by keyboard, the first box has the focus
  await openSkill(editor, team, 'TR', 'requirements-writing-rules')
  await openPanel(editor, 'skill')
  const section = editor.locator('[data-skill-panel] [data-skill-rules]')
  await expect(section).toHaveAttribute('data-skill-rules', 'requirements.write')
  await expect(section).toHaveAttribute('data-skill-rules-default', '')
  await expect(section.locator('[data-skill-rules-text]')).toHaveText(en('specs.skills.rules.byDefault', { kinds: kinds('requirements')[0]! }))
  await expectNoSeriousViolations(editor, { include: '[data-skill-panel]' })
  const change = section.locator('[data-skill-rules-open]')
  await change.focus()
  await editor.keyboard.press('Enter')
  const dialog = editor.locator('[data-settings-dialog="skill-rules"]')
  await expect(dialog.locator('[data-skill-rule]')).toHaveCount(6)
  await expect(dialog.locator('[data-skill-rule="requirements.write"]')).toBeFocused()
  await expect(dialog.locator('[data-skill-rule="requirements.write"]')).toBeChecked()
  await expect(dialog.locator('[data-skill-rule="design.write"]')).not.toBeChecked()
  await expectNoSeriousViolations(editor, { include: '[data-settings-dialog="skill-rules"]' })
  // Escape closes it with nothing written, and the focus goes back to the button
  await editor.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(change).toBeFocused()
  // Designs added by keyboard (Tab to the next box, Space), then Save
  await editor.keyboard.press('Enter')
  await expect(dialog.locator('[data-skill-rule="requirements.write"]')).toBeFocused()
  await editor.keyboard.press('Tab')
  await expect(dialog.locator('[data-skill-rule="design.write"]')).toBeFocused()
  await editor.keyboard.press('Space')
  await dialog.locator('[data-skill-rules-save]').click()
  await expect(dialog).toHaveCount(0)
  const tied = await untilStored(team, requirementsId, (md) => readSkillFrontMatter(md).rules?.length === 2, 'rules: requirements and design')
  expect(readSkillFrontMatter(tied).rules).toEqual(['requirements.write', 'design.write'])
  expect(tied).toMatch(/^rules: \[ ?requirements\.write, design\.write ?\]$/m)
  await expect(section).toHaveAttribute('data-skill-rules', 'requirements.write design.write')
  await expect(section).not.toHaveAttribute('data-skill-rules-default', '')
  await expect(section.locator('[data-skill-rules-text]')).toHaveText(en('specs.skills.rules.tied', { kinds: kinds('requirements', 'design').join(' and ') }))
  await expect.poll(async () => (await allSkills(team, project.id)).find((s) => s.id === requirementsId)!.rules).toEqual(['requirements.write', 'design.write'])

  // a Save with nothing changed writes nothing
  const before = await storedMarkdown(team, requirementsId)
  await change.click()
  await dialog.locator('[data-skill-rules-save]').click()
  await expect(dialog).toHaveCount(0)
  // the text is stored 2 s after the last change: it stays as it was past that
  await holds(() => storedMarkdown(team, requirementsId), before, 3_000, 'the stored text after a Save with nothing changed')

  // untied: both boxes cleared, `rules: []`; the row says nothing
  await change.click()
  await dialog.locator('[data-skill-rule="requirements.write"]').uncheck()
  await dialog.locator('[data-skill-rule="design.write"]').uncheck()
  await dialog.locator('[data-skill-rules-save]').click()
  const untied = await untilStored(team, requirementsId, (md) => readSkillFrontMatter(md).rules?.length === 0, 'rules: []')
  expect(untied).toMatch(/^rules: \[\]$/m)
  await expect(section.locator('[data-skill-rules-text]')).toHaveText(en('specs.skills.rules.none'))
  await expect.poll(async () => (await allSkills(team, project.id)).find((s) => s.id === requirementsId)!.rules).toEqual([])
  await editor.goto(skillsPage(team, 'TR'))
  await expect(editor.locator('[data-skill="requirements-writing-rules"]')).toBeVisible()
  await saysRules(skillRow(editor, 'requirements-writing-rules'), null)

  // a team skill is tied to nothing until the Editor ties it to Test cases
  const made = await newSkill(team, project.id, 'house-terms', 'House terms')
  await openSkill(editor, team, 'TR', 'house-terms')
  await openPanel(editor, 'skill')
  await expect(section.locator('[data-skill-rules-text]')).toHaveText(en('specs.skills.rules.none'))
  await expect(section).not.toHaveAttribute('data-skill-rules-default', '')
  await change.click()
  await expect(dialog.locator('[data-skill-rule]:checked')).toHaveCount(0)
  await dialog.locator('[data-skill-rule="tests.write"]').check()
  await dialog.locator('[data-skill-rules-save]').click()
  await untilStored(team, made.id, (md) => readSkillFrontMatter(md).rules?.[0] === 'tests.write', 'rules: tests')
  await editor.goto(skillsPage(team, 'TR'))
  await saysRules(skillRow(editor, 'house-terms'), kinds('tests')[0]!)

  // a rules line from a repository with a word the app does not know: said in the Skill tab, the Checks tab and the
  // list; Save writes the line again without it
  const odd = await newSkill(team, project.id, 'odd-rules', 'Odd rules')
  await seedDocument(team, odd.id, '---\nname: odd-rules\ndescription: Use when a term is defined.\ncategory: general\nrules: [design.write, made.up]\n---\n\n# Odd rules\n\nBody.\n')
  const oddListed = async () => (await skills(team, project.id)).find((s) => s.id === odd.id)!
  await expect.poll(async () => (await oddListed()).issues).toEqual(['rules_unknown'])
  expect((await oddListed()).rules).toEqual(['design.write'])
  await editor.goto(skillsPage(team, 'TR'))
  const oddRow = skillRow(editor, 'odd-rules')
  await expect(oddRow.locator('[data-skill-issues]')).toHaveAttribute('data-skill-issues', 'rules_unknown')
  await expect(oddRow).toContainText(en('specs.skills.issues.rulesUnknown'))
  await openSkill(editor, team, 'TR', 'odd-rules')
  await openPanel(editor, 'checks')
  await expect(editor.locator('[data-checks-panel] [data-check-code="SKILL_RULES_UNKNOWN"]')).toContainText(en('specs.skills.checks.rulesUnknown'))
  await openPanel(editor, 'skill')
  await expect(section.locator('[data-skill-issue="rules_unknown"]')).toHaveText(en('specs.skills.rules.unknown', { values: 'made.up' }))
  await expectNoSeriousViolations(editor, { include: '[data-skill-panel]' })
  await change.click()
  await expect(dialog.locator('[data-skill-rule="design.write"]')).toBeChecked()
  // Save with the same boxes: the line is written again, without the unknown word
  await dialog.locator('[data-skill-rules-save]').click()
  await expect(dialog).toHaveCount(0)
  const cleaned = await untilStored(team, odd.id, (md) => !md.includes('made.up'), 'the rules without the unknown word')
  expect(readSkillFrontMatter(cleaned)).toMatchObject({ rules: ['design.write'], description: 'Use when a term is defined.', category: 'general', problem: null })
  expect(cleaned).toContain('# Odd rules\n\nBody.')
  await expect(section.locator('[data-skill-issue="rules_unknown"]')).toHaveCount(0)
  await expect.poll(async () => (await oddListed()).issues).toEqual([])

  // a Viewer reads the section without the button; the list fits 320 px
  const viewer = team.people[VIEWER]!.page
  await openSkill(viewer, team, 'TR', 'odd-rules')
  await openPanel(viewer, 'skill')
  const theirs = viewer.locator('[data-skill-panel] [data-skill-rules]')
  await expect(theirs).toHaveAttribute('data-skill-rules', 'design.write')
  await expect(theirs.locator('[data-skill-rules-text]')).toHaveText(en('specs.skills.rules.tied', { kinds: kinds('design')[0]! }))
  await expect(theirs.locator('[data-skill-rules-open]')).toHaveCount(0)
  await viewer.setViewportSize({ width: 320, height: 800 })
  await viewer.goto(skillsPage(team, 'TR'))
  await saysRules(skillRow(viewer, 'house-terms'), kinds('tests')[0]!)
  await saysRules(skillRow(viewer, 'design-writing-rules'), kinds('design')[0]!)
  expect(await viewer.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await expectNoSeriousViolations(viewer)
})
