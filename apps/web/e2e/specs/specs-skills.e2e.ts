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
import { addProjectMember, clientOf, createProject, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { caretAtEndOf, editorContent, seedDocument, storedMarkdown, untilStored } from './support/spec-editor.ts'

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

const skillTab = (page: Page) => page.locator('[data-side-panel-tab="skill"]')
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
  await editor.locator('[data-project-tab="skills"]').click()
  await expect(editor).toHaveURL(/\/specs\/SK\/skills$/)
  await expect(editor.locator('[data-project-tab="skills"]')).toHaveAttribute('aria-current', 'page')
  await expect(editor.locator('[data-skill]')).toHaveCount(BUILTIN_SKILLS.length)
  await expect(editor.locator('[data-skill-protected]')).toHaveCount(WRITING_RULES.length)
  await expect(editor.locator('[data-skills-empty]')).toHaveCount(0)
  await expectNoSeriousViolations(editor)

  // New skill: the name follows the title; the category and description go into the front matter
  await editor.locator('[data-new-skill]').click()
  const dialog = editor.locator('[data-settings-dialog="new-skill"]')
  await expect(dialog).toBeVisible()
  await dialog.locator('[data-new-skill-title]').fill('Write API errors')
  await expect(dialog.locator('[data-new-skill-name]')).toHaveValue('write-api-errors')
  await dialog.locator('[data-skill-category]').selectOption('design')
  await dialog.locator('[data-new-skill-description]').fill('Use when an endpoint returns an error: the JSON error shape and its codes.')
  await expectNoSeriousViolations(editor, { include: '[data-settings-dialog="new-skill"]' })
  // a double click creates one skill
  await dialog.locator('[data-create-skill]').dblclick()
  await expect(editor).toHaveURL(/\/specs\/SK\/skills\/write-api-errors$/)
  await expect(editor.locator('[data-project-doc="write-api-errors"]')).toHaveAttribute('data-project-doc-kind', 'skill')
  await expect(editor.locator('[data-project-doc="write-api-errors"]')).toContainText('.nexgile/skills/write-api-errors/SKILL.md')
  await expect(editor.locator('[data-project-tab="skills"]')).toHaveAttribute('aria-current', 'page')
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
  await skillTab(owner).click()
  await expect(owner.locator('[data-skill-panel]')).toHaveAttribute('data-skill-panel-access', 'edit')
  await expect(skillField(owner, 'category')).toHaveValue('design')
  await skillField(owner, 'description').fill('Use when an endpoint answers 4xx or 5xx.')
  await skillField(owner, 'description').press('Tab')
  const described = await untilStored(team, documentId, (md) => md.includes('4xx or 5xx'), 'the description')
  expect(readSkillFrontMatter(described)).toMatchObject({ description: 'Use when an endpoint answers 4xx or 5xx.', category: 'design' })
  await skillField(owner, 'category').selectOption('tests')
  await untilStored(team, documentId, (md) => readSkillFrontMatter(md).category === 'tests', 'the category')
  await skillTab(editor).click()
  await expect(skillField(editor, 'description')).toHaveValue('Use when an endpoint answers 4xx or 5xx.')
  await expect(skillField(editor, 'category')).toHaveValue('tests')
  await expectNoSeriousViolations(owner, { include: '[data-side-panel]' })
  // an empty description is said in the panel
  await skillField(owner, 'description').fill('')
  await skillField(owner, 'description').press('Tab')
  await expect(owner.locator('[data-skill-issue="description_required"]')).toBeVisible()
  await expect.poll(async () => (await skills(team, project.id))[0]!.issues, { timeout: 15_000 }).toEqual(['description_required'])

  // a named version in the History tab
  await owner.locator('[data-side-panel-tab="history"]').click()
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
  await owner.locator('[data-side-panel-tab="suggestions"]').click()
  await expect(owner.locator('[data-suggestions-pending] > li')).toHaveCount(1, { timeout: 15_000 })
  await owner.locator('[data-side-panel-tab="comments"]').click()
  await expect(owner.locator('[data-side-panel]')).toContainText('Should this cover 429?', { timeout: 15_000 })
})

test('upload: three .md files make three skills; a .pdf and a file over 256 KB are refused; a taken name is said and sent again alone', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(150_000)
  // the taken name's 409 is an answer this test asks for
  consoleGuard.allow(/status of 409 \(Conflict\)/)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Uploads', key: 'UP' })
  await newSkill(team, project.id, 'triage', 'Triage')

  await page.goto(skillsPage(team, 'UP'))
  await expect(page.locator('[data-skill="triage"]')).toBeVisible()
  await page.locator('[data-upload-skills-open]').click()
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
  await expect(page.locator('[data-skill-category-section="design"] [data-skill="api-errors"]')).toBeVisible()
  await expect(page.locator('[data-skill-category-section="tests"] [data-skill="review-checklist"]')).toBeVisible()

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
    await expect(reader.locator('[data-skill="write-api-errors"]')).toBeVisible()
    for (const marker of ['[data-new-skill]', '[data-upload-skills-open]', '[data-rename-skill]', '[data-delete-skill]']) await expect(reader.locator(marker)).toHaveCount(0)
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
  await skillTab(viewer).click()
  await expect(skillField(viewer, 'category')).toBeDisabled()
  await expect(skillField(viewer, 'description')).toBeDisabled()

  // an Editor renames: a taken name is said under the name, then a free one
  const editor = team.people[EDITOR]!.page
  await editor.goto(skillsPage(team, 'RI'))
  await editor.locator('[data-skill="triage"] [data-rename-skill]').click()
  const rename = editor.locator('[data-settings-dialog="rename-skill"]')
  await rename.locator('[data-rename-skill-name]').fill('write-api-errors')
  await rename.locator('[data-rename-skill-save]').click()
  await expect(rename.locator('[data-rename-skill-name-error]')).toHaveText(en('specs.skills.errors.nameTaken'))
  await rename.locator('[data-rename-skill-name]').fill('feedback-triage')
  await rename.locator('[data-rename-skill-title]').fill('Feedback triage')
  await expectNoSeriousViolations(editor, { include: '[data-settings-dialog="rename-skill"]' })
  await rename.locator('[data-rename-skill-save]').click()
  await expect(editor.locator('[data-skill="feedback-triage"]')).toContainText('Feedback triage')
  await expect(editor.locator('[data-skill="triage"]')).toHaveCount(0)
  // its text still names it triage: the Skill tab says so and writes the new name on request
  await openSkill(editor, team, 'RI', 'feedback-triage')
  await skillTab(editor).click()
  await expect(editor.locator('[data-skill-name-differs="triage"]')).toContainText(en('specs.skills.panel.nameDiffers', { written: 'triage', name: 'feedback-triage' }))
  await editor.locator('[data-skill-write-name]').click()
  const renamedId = (await skills(team, project.id)).find((s) => s.name === 'feedback-triage')!.id
  await untilStored(team, renamedId, (md) => readSkillFrontMatter(md).name === 'feedback-triage', 'the new name line')
  await expect(editor.locator('[data-skill-name-differs]')).toHaveCount(0)
  await editor.goto(skillsPage(team, 'RI'))

  // Delete asks first; Cancel keeps it
  await editor.locator('[data-skill="feedback-triage"] [data-delete-skill]').click()
  const remove = editor.locator('[data-settings-dialog="delete-skill"]')
  await expect(remove).toContainText(en('specs.skills.delete.question', { title: 'Feedback triage' }))
  await expectNoSeriousViolations(editor, { include: '[data-settings-dialog="delete-skill"]' })
  await remove.getByRole('button', { name: en('specs.project.cancel') }).click()
  await expect(editor.locator('[data-skill="feedback-triage"]')).toBeVisible()
  // deleted in another tab meanwhile: the second delete counts as done
  await editor.locator('[data-skill="feedback-triage"] [data-delete-skill]').click()
  const triage = (await skills(team, project.id)).find((s) => s.name === 'feedback-triage')!
  await clientOf(team).call('specs.skills.delete', { params: { orgId: team.orgId, projectId: project.id, documentId: triage.id } })
  await remove.locator('[data-delete-skill-confirm]').click()
  await expect(remove).toHaveCount(0)
  await expect(editor.locator('[data-skill="feedback-triage"]')).toHaveCount(0)
  // the Editor deletes the other one; its page is then not found; the writing rules stay
  await editor.locator('[data-skill="write-api-errors"] [data-delete-skill]').click()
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
  await skillTab(viewer).click()
  await expect(viewer.locator('[data-skill-front-matter-problem="invalid"]')).toContainText(en('specs.skills.panel.notEditable'))
  await expect(viewer.locator('[data-skill-replace]')).toHaveCount(0)

  await openSkill(page, team, 'BF', 'write-api-errors')
  await page.locator('[data-side-panel-tab="checks"]').click()
  await expect(page.locator('[data-checks-panel] [data-check-code="SKILL_FRONT_MATTER_INVALID"]')).toContainText(en('specs.skills.checks.frontMatterInvalid'))
  // typing into the front matter is refused with where to change it
  await editorContent(page).focus()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('x')
  await expect(page.locator('[data-edit-refused="specs.skills.usePanel"]')).toHaveText(en('specs.skills.usePanel'))
  expect(await storedMarkdown(team, made.id)).toContain('owner: [unclosed')
  await skillTab(page).click()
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
    const row = editor.locator(`[data-skill="${name}"]`)
    await expect(row.locator('[data-skill-protected]')).toHaveText(en('specs.skills.page.writingRules'))
    await expect(row.locator('[data-skill-protected-hint]')).toHaveText(en('specs.skills.page.protectedHint'))
    await expect(row.locator('[data-rename-skill]')).toBeVisible()
    await expect(row.locator('[data-delete-skill]')).toHaveCount(0)
  }
  await expectNoSeriousViolations(editor)
  // the API refuses the delete, for the Owner too, and says why
  const design = rules.find((s) => s.name === 'design-writing-rules')!
  await expect(clientOf(team).call('specs.skills.delete', { params: { orgId: team.orgId, projectId: project.id, documentId: design.id } })).rejects.toMatchObject({ status: 409, code: 'skill_protected' })
  await expect(clientOf(team).call('specs.projectDocs.delete', { params: { orgId: team.orgId, documentId: design.id } })).rejects.toMatchObject({ status: 409, code: 'skill_protected' })
  expect(await allSkills(team, project.id)).toHaveLength(BUILTIN_SKILLS.length)

  // renamed like any skill, and still protected
  await editor.locator('[data-skill="requirements-writing-rules"] [data-rename-skill]').click()
  const rename = editor.locator('[data-settings-dialog="rename-skill"]')
  await rename.locator('[data-rename-skill-name]').fill('our-requirement-rules')
  await rename.locator('[data-rename-skill-title]').fill('Our requirement rules')
  await rename.locator('[data-rename-skill-save]').click()
  const renamed = editor.locator('[data-skill="our-requirement-rules"]')
  await expect(renamed).toContainText('Our requirement rules')
  await expect(renamed.locator('[data-skill-protected]')).toBeVisible()
  await expect(renamed.locator('[data-delete-skill]')).toHaveCount(0)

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
  await expect(viewer.locator('[data-skill-protected]')).toHaveCount(WRITING_RULES.length)
  await expect(viewer.locator('[data-skill-protected-hint]')).toHaveCount(0)
  for (const marker of ['[data-rename-skill]', '[data-delete-skill]']) await expect(viewer.locator(marker)).toHaveCount(0)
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
  // each at the version this release ships (requirements rules at 3, design and work items at 2 since SSK-2.2, Draft test
  // cases at 3 since #815, the two Quick Q&A skills at 2 since GRN-3's nightly, Get started at 2 since GRN-1.3, Reverse engineering at 20 since CIX-10 and Compare old specs at 2 since RUL-4,
  // Detect code drift, Link design to code and What is left to build at 2 since RPO-1's links that name their repository, Wireframe this requirement at 3 since UX-3, UX-3's Design system, REG-1's Find contradictions and SYNC-4's Fix design from drift at 1), by category
  // (General before Knowledge before Requirements, Feedback (FB-3) before Tests, Tests last), then title
  const shipped = new Map(BUILTIN_SKILLS.map((s) => [s.source, s.version]))
  expect(copies.map((s) => [s.source, s.sourceVersion, s.newerVersion])).toEqual(copies.map((s) => [s.source, shipped.get(s.source ?? ''), null]))
  expect(copies.map((s) => s.source)).toEqual(['builtin/get-started', 'builtin/import-from-jira', 'builtin/plan', 'builtin/reverse-engineering', 'builtin/agent-operating-guide', 'builtin/compare-old-specs', 'builtin/decision-log', 'builtin/design-system', 'builtin/find-contradictions', 'builtin/meeting-notes', 'builtin/product-research', 'builtin/release-notes', 'builtin/requirements-done', 'builtin/demand-list', 'builtin/missing-topics', 'builtin/organise-features', 'builtin/parity', 'builtin/quality-targets', 'builtin/questions-for-roles', 'builtin/quick-requirements-qa', 'writing-rules/requirements', 'builtin/review-requirements', 'builtin/wireframe-requirement', 'builtin/check-design-references', 'builtin/data-migration-mapping', 'writing-rules/design', 'builtin/detect-code-drift', 'builtin/fix-design-from-drift', 'builtin/link-design-to-code', 'builtin/quick-design-qa', 'builtin/requirements-and-design-in-step', 'builtin/review-design', 'builtin/duplicate-check', 'builtin/extract-work-items', 'builtin/phase-planning', 'builtin/review-current-phase', 'builtin/what-is-left-to-build', 'writing-rules/work-items', 'builtin/groom-themes', 'builtin/theme-business-case', 'builtin/theme-work-item', 'builtin/triage-feedback', 'builtin/draft-test-cases', 'builtin/run-tests'])
  expect([shipped.get('builtin/get-started'), shipped.get('builtin/import-from-jira'), shipped.get('builtin/plan'), shipped.get('builtin/reverse-engineering'), shipped.get('builtin/agent-operating-guide'), shipped.get('builtin/compare-old-specs'), shipped.get('builtin/decision-log'), shipped.get('builtin/meeting-notes'), shipped.get('builtin/product-research'), shipped.get('builtin/release-notes'), shipped.get('builtin/organise-features'), shipped.get('builtin/quick-requirements-qa'), shipped.get('builtin/quick-design-qa'), shipped.get('builtin/requirements-and-design-in-step'), shipped.get('builtin/review-requirements'), shipped.get('builtin/review-design'), shipped.get('builtin/detect-code-drift'), shipped.get('builtin/link-design-to-code'), shipped.get('builtin/extract-work-items'), shipped.get('builtin/duplicate-check'), shipped.get('builtin/phase-planning'), shipped.get('builtin/review-current-phase'), shipped.get('builtin/what-is-left-to-build'), shipped.get('builtin/draft-test-cases'), shipped.get('builtin/run-tests'), shipped.get('builtin/wireframe-requirement'), shipped.get('builtin/design-system'), shipped.get('builtin/fix-design-from-drift'), shipped.get('builtin/requirements-done'), shipped.get('builtin/data-migration-mapping'), shipped.get('builtin/quality-targets'), shipped.get('builtin/demand-list'), shipped.get('builtin/missing-topics'), shipped.get('builtin/parity'), shipped.get('builtin/find-contradictions'), shipped.get('builtin/questions-for-roles')]).toEqual([4, 2, 1, 20, 1, 2, 1, 1, 1, 1, 1, 2, 2, 1, 3, 2, 3, 3, 1, 1, 1, 1, 3, 3, 1, 3, 1, 1, 2, 1, 1, 3, 1, 1, 1, 1])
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
  const open = editor.locator('[data-add-builtin-open]')
  await expect(open).toHaveText(en('specs.skills.page.addBuiltin'))
  await open.focus()
  await editor.keyboard.press('Enter')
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
  await expect(viewer.page.locator('[data-add-builtin-open]')).toHaveCount(0)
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
  const section = editor.locator('[data-skill-category-section="knowledge"]')
  const row = section.locator('[data-skill="agent-operating-guide"]')
  await expect(row).toContainText('Agent operating guide')
  await expect(row.locator('[data-skill-builtin]')).toHaveText(en('specs.skills.page.builtin'))
  await expect(row.locator('[data-skill-protected]')).toHaveCount(0)
  await expect(row.locator('[data-skill-description]')).toContainText('agent operating guide')
  await expect(row.locator('[data-delete-skill]')).toBeVisible()
  await expectNoSeriousViolations(editor)

  // it opens in the editor, with the interview and the guide's template
  await openSkill(editor, team, 'AG', 'agent-operating-guide')
  await expect(editorContent(editor)).toContainText('Interview the team')
  await expect(editorContent(editor)).toContainText('Branches and commits')
  await expect(editorContent(editor)).toContainText('Not decided yet')

  // deleted, Add built-in skill offers it and adds it back under another name while the old one is reserved
  await editor.goto(skillsPage(team, 'AG'))
  await editor.locator('[data-skill="agent-operating-guide"] [data-delete-skill]').click()
  await editor.locator('[data-delete-skill-confirm]').click()
  await expect(editor.locator('[data-skill="agent-operating-guide"]')).toHaveCount(0)
  expect((await clientOf(team).call('specs.skills.builtinList', { params })).items.map((i) => i.source)).toEqual(['builtin/agent-operating-guide'])
  await editor.locator('[data-add-builtin-open]').click()
  const dialog = editor.locator('[data-settings-dialog="add-builtin-skill"]')
  const offered = dialog.locator('[data-builtin-skill="builtin/agent-operating-guide"]')
  await expect(offered).toContainText('Agent operating guide')
  await offered.locator('[data-builtin-add]').click()
  await expect(dialog.locator('[data-builtin-added]')).toContainText('Agent operating guide')
  await expect(dialog.locator('[data-builtin-none]')).toHaveText(en('specs.skills.page.addBuiltinNone'))
  await editor.keyboard.press('Escape')
  await expect(editor.locator('[data-skill="agent-operating-guide-2"] [data-skill-builtin]')).toBeVisible()
  const back = (await allSkills(team, project.id)).find((s) => s.source === 'builtin/agent-operating-guide')!
  expect(back).toMatchObject({ name: 'agent-operating-guide-2', sourceVersion: 1, protected: false })
  await expect(clientOf(team).call('specs.skills.addBuiltin', { params, body: { source: 'builtin/agent-operating-guide' } })).rejects.toMatchObject({ status: 409, code: 'skill_present' })

  // a Viewer: the row and the page, no Rename, Delete or Add built-in skill
  const viewer = team.people[VIEWER]!.page
  await viewer.goto(skillsPage(team, 'AG'))
  const viewerRow = viewer.locator('[data-skill="agent-operating-guide-2"]')
  await expect(viewerRow.locator('[data-skill-builtin]')).toBeVisible()
  for (const marker of ['[data-rename-skill]', '[data-delete-skill]']) await expect(viewerRow.locator(marker)).toHaveCount(0)
  await expect(viewer.locator('[data-add-builtin-open]')).toHaveCount(0)
  await viewerRow.locator('[data-skill-link]').click()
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
  // test cases (TST-2.2), Get started (GRN-1.2), Reverse engineering (BRN-1.2), KB-4's four knowledge skills, Detect code
  // drift (SYNC-1.2), Link design to code (BRN-3.3), Extract work items (WI-1), What is left to build (BRN-5), Import
  // from Jira (BRN-6), Wireframe this requirement (UX-1), Design system (UX-3) and Are the requirements done? (GRN-8), chosen
  // rather than read before every change, and Run tests
  // (TST-4.3, the test agent's rules) to none
  const copies = await allSkills(team, project.id)
  expect(copies.map((s) => [s.name, s.rules, s.issues])).toEqual([
    ['get-started', [], []],
    ['import-from-jira', [], []],
    ['plan', [], []],
    ['reverse-engineering', [], []],
    ['agent-operating-guide', [], []],
    ['compare-old-specs', [], []],
    ['decision-log', [], []],
    ['design-system', [], []],
    ['find-contradictions', [], []],
    ['meeting-notes', [], []],
    ['product-research', [], []],
    ['release-notes', [], []],
    ['requirements-done', [], []],
    ['demand-list', [], []],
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
  const rowRules = (page: Page, name: string) => page.locator(`[data-skill="${name}"] [data-skill-rules]`)

  // the Skills tab says it on each row tied to a kind
  const editor = team.people[EDITOR]!.page
  await editor.goto(skillsPage(team, 'TR'))
  await expect(rowRules(editor, 'requirements-writing-rules')).toHaveText(en('specs.skills.page.rulesFor', { kinds: kinds('requirements')[0]! }))
  await expect(rowRules(editor, 'work-item-writing-rules')).toHaveText(en('specs.skills.page.rulesFor', { kinds: kinds('workItems')[0]! }))
  await expect(rowRules(editor, 'agent-operating-guide')).toHaveCount(0)

  // the Skill tab: tied by default; Change writing rules by keyboard, the first box has the focus
  await openSkill(editor, team, 'TR', 'requirements-writing-rules')
  await skillTab(editor).click()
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
  await expect(rowRules(editor, 'requirements-writing-rules')).toHaveCount(0)

  // a team skill is tied to nothing until the Editor ties it to Test cases
  const made = await newSkill(team, project.id, 'house-terms', 'House terms')
  await openSkill(editor, team, 'TR', 'house-terms')
  await skillTab(editor).click()
  await expect(section.locator('[data-skill-rules-text]')).toHaveText(en('specs.skills.rules.none'))
  await expect(section).not.toHaveAttribute('data-skill-rules-default', '')
  await change.click()
  await expect(dialog.locator('[data-skill-rule]:checked')).toHaveCount(0)
  await dialog.locator('[data-skill-rule="tests.write"]').check()
  await dialog.locator('[data-skill-rules-save]').click()
  await untilStored(team, made.id, (md) => readSkillFrontMatter(md).rules?.[0] === 'tests.write', 'rules: tests')
  await editor.goto(skillsPage(team, 'TR'))
  await expect(rowRules(editor, 'house-terms')).toHaveText(en('specs.skills.page.rulesFor', { kinds: kinds('tests')[0]! }))

  // a rules line from a repository with a word the app does not know: said in the Skill tab, the Checks tab and the
  // list; Save writes the line again without it
  const odd = await newSkill(team, project.id, 'odd-rules', 'Odd rules')
  await seedDocument(team, odd.id, '---\nname: odd-rules\ndescription: Use when a term is defined.\ncategory: general\nrules: [design.write, made.up]\n---\n\n# Odd rules\n\nBody.\n')
  const oddListed = async () => (await skills(team, project.id)).find((s) => s.id === odd.id)!
  await expect.poll(async () => (await oddListed()).issues).toEqual(['rules_unknown'])
  expect((await oddListed()).rules).toEqual(['design.write'])
  await editor.goto(skillsPage(team, 'TR'))
  const oddIssues = editor.locator('[data-skill="odd-rules"] [data-skill-issues]')
  await expect(oddIssues).toHaveAttribute('data-skill-issues', 'rules_unknown')
  await expect(oddIssues).toContainText(en('specs.skills.issues.rulesUnknown'))
  await openSkill(editor, team, 'TR', 'odd-rules')
  await editor.locator('[data-side-panel-tab="checks"]').click()
  await expect(editor.locator('[data-checks-panel] [data-check-code="SKILL_RULES_UNKNOWN"]')).toContainText(en('specs.skills.checks.rulesUnknown'))
  await skillTab(editor).click()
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
  await skillTab(viewer).click()
  const theirs = viewer.locator('[data-skill-panel] [data-skill-rules]')
  await expect(theirs).toHaveAttribute('data-skill-rules', 'design.write')
  await expect(theirs.locator('[data-skill-rules-text]')).toHaveText(en('specs.skills.rules.tied', { kinds: kinds('design')[0]! }))
  await expect(theirs.locator('[data-skill-rules-open]')).toHaveCount(0)
  await viewer.setViewportSize({ width: 320, height: 800 })
  await viewer.goto(skillsPage(team, 'TR'))
  await expect(rowRules(viewer, 'house-terms')).toBeVisible()
  await expect(rowRules(viewer, 'design-writing-rules')).toBeVisible()
  expect(await viewer.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await expectNoSeriousViolations(viewer)
})
