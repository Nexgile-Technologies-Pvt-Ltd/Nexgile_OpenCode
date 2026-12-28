/**
 * SYNC-3: the Recommended automation **Check design references** (#743) on a project's Automations page:
 *
 * - It is listed right after Requirements and design in step (with the new screens that one is a line above, "Keep the design in
 *   step", LRN-1, and this one stays under Recommended), with its trigger (Design and System design documents,
 *   10 quiet minutes) and its skill, `check-design-references`. A Viewer reads it without Add; a person of another
 *   organisation sees no card of the project, and signed out the page goes to sign-in.
 * - An Editor's double click on Add adds it once, off, as them, with comment_on_document allowed and both ways of
 *   changing a document denied; its page shows Design and System design chosen and Requirements not. After a reload
 *   the card still says it was added and offers no second Add.
 * - At 320 px the Recommended section does not scroll sideways; axe finds nothing serious in it.
 * - With `specs.design_references` off for the organisation the entry is not listed (Requirements and design in step
 *   stays), and on again it is back.
 *
 * What the skill does on a run (the comments on the dependants) is tested with the harness's scripted model in
 * `apps/platform-api/test/skill-harness/builtin-skills.test.ts`, and its two read tools against a database in
 * `apps/platform-api/test/mcp-design-references.integration.ts`.
 */
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signInAs } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, clientOf, createProject, expect, HAS_NEW_SCREENS, specsPaths, test } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const OUTSIDER = 'owner@globex.test'

const ENTRY = 'check-design-references'
const NAME = 'Check design references'
const BEFORE = 'requirements-and-design-in-step'
/** Where Requirements and design in step stands on the page. */
const BEFORE_AT = HAS_NEW_SCREENS ? '[data-automation-line="design"]' : `[data-recommended="${BEFORE}"]`

test('SYNC-3: the Recommended automation Check design references: listed after Requirements and design in step with its trigger; a Viewer reads it; an outsider and signed out see nothing; a double click on Add adds it once, off; 320 px; its kill switch hides it', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  const project = await createProject(team, { name: 'Design references 設計 📐', key: 'DRE', visibility: 'organisation' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const params = { orgId: team.orgId, projectId: project.id }
  const path = `${specsPaths.project(team.orgSlug, project.key)}/automations`
  const kinds = ['design', 'systemDesign'].map((k) => en(`specs.automations.documentKind.${k}`))

  // a Viewer reads it, without Add
  const viewer = team.people[VIEWER]!.page
  await viewer.goto(path)
  const viewerCard = viewer.locator(`[data-recommended-section] [data-recommended="${ENTRY}"]`)
  await expect(viewerCard).toBeVisible({ timeout: 30_000 })
  await expect(viewerCard.locator('[data-recommended-name]')).toHaveText(NAME)
  await expect(viewerCard.locator('[data-recommended-add]')).toHaveCount(0)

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

  // an Editor: right after Requirements and design in step, its trigger and its skill
  const editor = team.people[EDITOR]!.page
  await editor.goto(path)
  const card = editor.locator(`[data-recommended="${ENTRY}"]`)
  await expect(card).toBeVisible({ timeout: 30_000 })
  const order = await editor.locator('[data-recommended-section] [data-recommended]').evaluateAll((els) => els.map((e) => e.getAttribute('data-recommended')))
  if (HAS_NEW_SCREENS) {
    expect(order).toContain(ENTRY)
    expect(order, 'a line of the page is not recommended a second time').not.toContain(BEFORE)
  } else expect(order.indexOf(ENTRY), order.join(', ')).toBe(order.indexOf(BEFORE) + 1)
  await expect(card.locator('[data-recommended-name]')).toHaveText(NAME)
  const trigger = card.locator('[data-recommended-trigger]')
  for (const k of kinds) await expect(trigger).toContainText(k)
  await expect(trigger).not.toContainText(en('specs.automations.documentKind.requirements'))
  await expect(trigger).toContainText('10 quiet minutes')
  await expect(trigger.locator('[data-recommended-skill]')).toHaveText(ENTRY)
  await expectNoSeriousViolations(editor, { include: '[data-recommended-section]' })

  // at 320 px the section wraps: nothing scrolls sideways
  await editor.setViewportSize({ width: 320, height: 720 })
  await expect(card).toBeVisible()
  expect(await editor.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await editor.setViewportSize({ width: 1280, height: 800 })

  // a double click on Add: one automation, off, as the Editor, allowed only to comment
  await card.locator('[data-recommended-add]').dblclick()
  await expect(editor.locator('[data-recommended-added-status]')).toContainText(en('specs.automations.recommended.addedOff', { name: NAME }), { timeout: 30_000 })
  await expect(card.locator('[data-recommended-added-automation]')).toHaveCount(1)
  await expect(card.locator('[data-recommended-add]')).toHaveCount(0)
  const listed = (await clientOf(team).call('specs.automations.list', { params })).items.filter((a) => a.name === NAME)
  expect(listed).toHaveLength(1)
  expect(listed[0]).toMatchObject({
    enabled: false,
    runAs: { userId: team.people[EDITOR]!.userId },
    trigger: { type: 'document_edited', kinds: ['design', 'system_design'], quietMinutes: 10 },
    action: { type: 'agent_prompt', skill: ENTRY, tools: { comment_on_document: 'allow', suggest_spec_change: 'deny', add_comment: 'deny' } },
  })

  // after a reload the card still says it was added, with no second Add
  await editor.reload()
  await expect(card.locator('[data-recommended-added-automation]')).toHaveCount(1, { timeout: 30_000 })
  await expect(card.locator('[data-recommended-add]')).toHaveCount(0)

  // its page: Design and System design chosen; Requirements not
  await editor.goto(`${path}/${listed[0]!.id}`)
  const kindsField = editor.locator('[data-automation-field="kinds"]')
  await expect(kindsField).toBeVisible({ timeout: 30_000 })
  for (const k of kinds) await expect(kindsField.getByLabel(k, { exact: true })).toBeChecked()
  await expect(kindsField.getByLabel(en('specs.automations.documentKind.requirements'), { exact: true })).not.toBeChecked()

  // its kill switch off for the organisation: not listed; Requirements and design in step stays
  const listedNow = async () => {
    await editor.goto(path)
    await expect(editor.locator(BEFORE_AT)).toBeVisible({ timeout: 30_000 })
    return editor.locator(`[data-recommended="${ENTRY}"]`).count()
  }
  await setFlag('specs.design_references', '--deny-org', team.orgSlug)
  try {
    await expect.poll(listedNow, { timeout: 90_000, intervals: [2_000] }).toBe(0)
  } finally {
    await setFlag('specs.design_references', '--remove-deny-org', team.orgSlug)
  }
  await expect.poll(listedNow, { timeout: 90_000, intervals: [2_000] }).toBe(1)
})
