/**
 * SYNC-5: the Recommended automation **Architecture standards** (#745) on a project's Automations page:
 *
 * - It is listed right after Check design references, with its trigger (Design and System design documents, 10 quiet
 *   minutes) and its skill, `review-design`. A Viewer reads it without Add or a file picker; a person of another
 *   organisation sees no card of the project, and signed out the page goes to sign-in.
 * - While the project has no ready knowledge file, an Editor sees why it cannot be added and a link to Knowledge, and
 *   no Add. Once a note is ready, the card asks for the file it checks against: Add without one is refused on the page
 *   (nothing is made) and the focus goes to the picker.
 * - With the file chosen, a double click on Add adds it once, off, as the Editor, naming the file, with
 *   comment_on_document allowed and both ways of changing a document denied. After a reload the card still says it
 *   was added. Its page shows the file chosen; once the note is deleted, the page says the file is no longer in the
 *   project's knowledge instead of showing another.
 * - At 320 px the Recommended section does not scroll sideways; axe finds nothing serious in it.
 * - With `specs.architecture_standards` off for the organisation the entry is not listed (Check design references
 *   stays), and on again it is back.
 *
 * What a run does (the agent reads the file and leaves one Conflict comment for each passage that breaks a rule,
 * quoting the rule) is tested against a database in
 * `apps/platform-api/src/automations/__tests__/agent-prompt.integration.ts`.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signInAs } from '../support/people.ts'
import { pickWithArrow } from '../support/select.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, clientOf, createProject, expect, specsPaths, test } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const OUTSIDER = 'owner@globex.test'

const ENTRY = 'architecture-standards'
const NAME = 'Architecture standards'
const BEFORE = 'check-design-references'
const STANDARDS = readFileSync(join(import.meta.dirname, '../../../../infra/dev/fixtures/specs-projects/greenfield-standards/knowledge/Architecture standards.md'), 'utf8')

test('SYNC-5: the Recommended automation Architecture standards: listed after Check design references; no Add until the project has a knowledge file; Add asks for the file, adds it once, off, naming it; its page shows the file and says when it is gone; a Viewer reads it; an outsider and signed out see nothing; 320 px; its kill switch hides it', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  const project = await createProject(team, { name: 'Standards 標準 🏛️', key: 'AST', visibility: 'organisation' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const params = { orgId: team.orgId, projectId: project.id }
  const path = `${specsPaths.project(team.orgSlug, project.key)}/automations`
  const kinds = ['design', 'systemDesign'].map((k) => en(`specs.automations.documentKind.${k}`))

  // a Viewer reads it, without Add, picker or the notice that is for people who may add it
  const viewer = team.people[VIEWER]!.page
  await viewer.goto(path)
  const viewerCard = viewer.locator(`[data-recommended-section] [data-recommended="${ENTRY}"]`)
  await expect(viewerCard).toBeVisible({ timeout: 30_000 })
  await expect(viewerCard.locator('[data-recommended-name]')).toHaveText(NAME)
  await expect(viewerCard.locator('[data-recommended-add]')).toHaveCount(0)
  await expect(viewerCard.locator('[data-recommended-knowledge-file]')).toHaveCount(0)
  await expect(viewerCard.locator('[data-recommended-no-knowledge-file]')).toHaveCount(0)

  // signed out the page goes to sign-in; a person of another organisation sees no card of the project
  const outsiderContext = await browser.newContext()
  try {
    const outsider = await outsiderContext.newPage()
    await outsider.goto(path)
    await expect(outsider).toHaveURL(/\/sign-in\?returnTo=/)
    await signInAs(outsider, OUTSIDER)
    await outsider.goto(path)
    await expect(outsider.locator('[data-recommended-section]')).toHaveCount(0, { timeout: 30_000 })
    await expect(outsider.locator(`[data-recommended="${ENTRY}"]`)).toHaveCount(0)
  } finally {
    await outsiderContext.close()
  }

  // an Editor: right after Check design references, its trigger and its skill
  const editor = team.people[EDITOR]!.page
  await editor.goto(path)
  const card = editor.locator(`[data-recommended="${ENTRY}"]`)
  await expect(card).toBeVisible({ timeout: 30_000 })
  const order = await editor.locator('[data-recommended-section] [data-recommended]').evaluateAll((els) => els.map((e) => e.getAttribute('data-recommended')))
  expect(order.indexOf(ENTRY), order.join(', ')).toBe(order.indexOf(BEFORE) + 1)
  await expect(card.locator('[data-recommended-name]')).toHaveText(NAME)
  const trigger = card.locator('[data-recommended-trigger]')
  for (const k of kinds) await expect(trigger).toContainText(k)
  await expect(trigger).not.toContainText(en('specs.automations.documentKind.requirements'))
  await expect(trigger).toContainText('10 quiet minutes')
  await expect(trigger.locator('[data-recommended-skill]')).toHaveText('review-design')

  // no knowledge file yet: why, a link to Knowledge, and no Add
  const notice = card.locator('[data-recommended-no-knowledge-file]')
  await expect(notice).toContainText(en('specs.automations.recommended.noKnowledgeFile'))
  await expect(notice.locator('[data-recommended-knowledge-link]')).toHaveAttribute('href', `${specsPaths.project(team.orgSlug, project.key)}/knowledge`)
  await expect(card.locator('[data-recommended-add]')).toHaveCount(0)
  await expect(card.locator('[data-recommended-knowledge-file]')).toHaveCount(0)

  // the project's standards, as a note; the picker lists it once it is ready
  const made = await clientOf(team).call('specs.knowledge.project.createNote', { params, body: { name: NAME, markdown: STANDARDS } })
  const fileId = made.file.id
  await expect.poll(async () => (await clientOf(team).call('specs.knowledge.get', { params: { orgId: team.orgId, fileId } })).file.status, { timeout: 120_000, intervals: [500] }).toBe('ready')
  await editor.reload()
  const picker = card.locator('[data-recommended-knowledge-file]')
  await expect(picker).toBeVisible({ timeout: 30_000 })
  await expect(card.locator('[data-recommended-no-knowledge-file]')).toHaveCount(0)
  await expect(picker).toHaveValue('')
  await expect(picker.locator('option')).toHaveText([en('specs.automations.recommended.knowledgeFileChoose'), NAME])
  await expect(card.getByLabel(en('specs.automations.recommended.knowledgeFile'))).toBeVisible()
  await expectNoSeriousViolations(editor, { include: '[data-recommended-section]' })

  // Add without a file: refused on the page, the focus on the picker, nothing made
  await card.locator('[data-recommended-add]').click()
  await expect(card.locator('[data-recommended-problem="specs.automations.recommended.errors.knowledgeFile"]')).toContainText(en('specs.automations.recommended.errors.knowledgeFile'))
  await expect(picker).toBeFocused()
  await expect(picker).toHaveAttribute('aria-invalid', 'true')
  expect((await clientOf(team).call('specs.automations.list', { params })).items.filter((a) => a.name === NAME)).toHaveLength(0)

  // at 320 px the section wraps, the picker too: nothing scrolls sideways
  await editor.setViewportSize({ width: 320, height: 720 })
  await expect(picker).toBeVisible()
  expect(await editor.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await editor.setViewportSize({ width: 1280, height: 800 })

  // chosen by keyboard, then a double click on Add: one automation, off, as the Editor, naming the file
  await pickWithArrow(picker, 'ArrowDown')
  await expect(picker).toHaveValue(fileId)
  await card.locator('[data-recommended-add]').dblclick()
  await expect(editor.locator('[data-recommended-added-status]')).toContainText(en('specs.automations.recommended.addedOff', { name: NAME }), { timeout: 30_000 })
  await expect(card.locator('[data-recommended-added-automation]')).toHaveCount(1)
  await expect(card.locator('[data-recommended-add]')).toHaveCount(0)
  await expect(card.locator('[data-recommended-knowledge-file]')).toHaveCount(0)
  const listed = (await clientOf(team).call('specs.automations.list', { params })).items.filter((a) => a.name === NAME)
  expect(listed).toHaveLength(1)
  expect(listed[0]).toMatchObject({
    enabled: false,
    runAs: { userId: team.people[EDITOR]!.userId },
    trigger: { type: 'document_edited', kinds: ['design', 'system_design'], quietMinutes: 10 },
    action: { type: 'agent_prompt', skill: 'review-design', knowledgeFileId: fileId, tools: { comment_on_document: 'allow', suggest_spec_change: 'deny', add_comment: 'deny' } },
  })

  // after a reload the card still says it was added, with no second Add
  await editor.reload()
  await expect(card.locator('[data-recommended-added-automation]')).toHaveCount(1, { timeout: 30_000 })
  await expect(card.locator('[data-recommended-add]')).toHaveCount(0)

  // its page: Design and System design chosen, and the file it checks against
  const automationPath = `${path}/${listed[0]!.id}`
  await editor.goto(automationPath)
  const kindsField = editor.locator('[data-automation-field="kinds"]')
  await expect(kindsField).toBeVisible({ timeout: 30_000 })
  for (const k of kinds) await expect(kindsField.getByLabel(k, { exact: true })).toBeChecked()
  const fileField = editor.locator('[data-automation-field="agentKnowledgeFile"]')
  await expect(fileField).toHaveValue(fileId)
  await expect(fileField.locator('option:checked')).toHaveText(NAME)
  await expect(editor.getByLabel(en('specs.automations.editor.agentKnowledgeFile'), { exact: true })).toHaveValue(fileId)

  // the note deleted meanwhile: the page says the file is gone, and never shows another in its place
  await clientOf(team).call('specs.knowledge.delete', { params: { orgId: team.orgId, fileId } })
  await editor.reload()
  await expect(fileField).toBeVisible({ timeout: 30_000 })
  await expect(fileField).toHaveValue(fileId)
  await expect(fileField.locator('option:checked')).toHaveText(en('specs.automations.editor.agentKnowledgeFileMissing'))
  await expect(fileField.locator('option')).toHaveText([en('specs.automations.editor.agentKnowledgeFileNone'), en('specs.automations.editor.agentKnowledgeFileMissing')])

  // its kill switch off for the organisation: not listed; Check design references stays
  const listedNow = async () => {
    await editor.goto(path)
    await expect(editor.locator(`[data-recommended="${BEFORE}"]`)).toBeVisible({ timeout: 30_000 })
    return editor.locator(`[data-recommended="${ENTRY}"]`).count()
  }
  await setFlag('specs.architecture_standards', '--deny-org', team.orgSlug)
  try {
    await expect.poll(listedNow, { timeout: 90_000, intervals: [2_000] }).toBe(0)
  } finally {
    await setFlag('specs.architecture_standards', '--remove-deny-org', team.orgSlug)
  }
  await expect.poll(listedNow, { timeout: 90_000, intervals: [2_000] }).toBe(1)
})
