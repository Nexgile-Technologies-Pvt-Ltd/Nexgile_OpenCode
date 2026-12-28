/**
 * What a person hears who does a whole small change without seeing it (SHL-6, #1883), on the new screens: from the home of a project to the
 * document that waits, a comment on a sentence of it, the approval, and back to a home where nothing waits. With the keyboard alone, and Orca.
 *
 * The keys of Playwright go past Orca. So it does not know which key moved the caret in the text, and reads no line then; what is selected it reads.
 */
import type { Browser, Locator, Page } from '@playwright/test'
import { said, saidSince } from '../../../agent-console/e2e/by-ear/said.ts'
import { en } from '../support/session-checks.ts'
import { editorContent, seedDocuments } from '../specs/support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, setNewScreens, specsPaths, test, userIdOf, type SpecsTeamBuilder } from '../specs/support/specs-fixtures.ts'
import { open } from './support.ts'

const EDDIE = 'editor@acme.test'
const RULE = 'WHEN a customer comes back THE SYSTEM SHALL show the saved basket'
const TEXT = `# Requirements Document

## Introduction

Whoever comes back to the shop finds the basket as it was.

## Requirements

### Requirement 1: The basket stays

**User Story:** As a customer, I want to find my basket again, so that I do not search twice.

#### Acceptance Criteria

1. ${RULE}
2. IF the basket is empty THEN THE SYSTEM SHALL say so`

const file = en('specs.approvals.document.requirements')
const alert = (page: Page) => page.locator('[data-document-alert="approve-requirements"]')

/** The home of a project in which the requirements of a spec wait for Eddie. */
async function home(browser: Browser, specsTeam: SpecsTeamBuilder): Promise<Page> {
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Web shop', key: 'SHOP' })
  await addProjectMember(team, project.id, EDDIE, 'editor')
  await setNewScreens(team, true)
  const spec = await createSpec(team, project.id, { name: 'Saved basket', type: 'feature' })
  await seedDocuments(team, [{ document: spec.documents.find((one) => one.kind === 'requirements')!.id, markdown: TEXT }])
  const params = { orgId: team.orgId, specId: spec.id }
  await clientOf(team).call('specs.approvals.updatePolicy', { params, body: { approvers: [userIdOf(team, EDDIE)] } })
  await clientOf(team).call('specs.phases.requestReview', { params: { ...params, phase: 'requirements' }, body: { userIds: [userIdOf(team, EDDIE)] } })
  const page = await open(team.people[EDDIE]!.page, specsPaths.project(team.orgSlug, project.key))
  await expect(waits(page)).toBeVisible()
  return page
}
const waits = (page: Page) => page.locator('[data-wait-kind="approval"] [data-wait-go]')

/** Does it, and Orca says all of `words`, in this order. */
async function hears(words: readonly (string | RegExp)[], act: () => Promise<unknown>): Promise<void> {
  await saidSince(0)
  const from = said().length
  await act()
  const missing = () => {
    let at = from
    const all = said()
    return words.filter((word) => {
      const found = all.findIndex((sentence, i) => i >= at && (typeof word === 'string' ? sentence.includes(word) : word.test(sentence)))
      if (found >= 0) at = found + 1
      return found < 0
    })
  }
  await expect.poll(missing, { timeout: 10_000 }).toEqual([]).catch(() => {})
  const all = await saidSince(from)
  console.log(`${words.join(', ')}: ${all.join(' | ')}`)
  expect(missing(), `Orca says it: ${all.join(' | ')}`).toEqual([])
}

/** With Tab, or with Shift+Tab to what stands before: behind the last place of the page come the buttons of the browser. */
async function tabTo(page: Page, control: Locator): Promise<void> {
  await expect(control).toBeVisible()
  const isHere = () => control.evaluate((el) => el.contains(document.activeElement))
  const isBefore = await control.evaluate((el) => document.activeElement !== document.body && ((document.activeElement?.compareDocumentPosition(el) ?? 0) & Node.DOCUMENT_POSITION_PRECEDING) !== 0)
  for (let presses = 0; presses < 120 && !(await isHere()); presses++) await page.keyboard.press(isBefore ? 'Shift+Tab' : 'Tab')
  expect(await isHere(), `the keyboard reaches ${String(control)}`).toBe(true)
}

/** From home to the document that waits. */
async function goThere(page: Page): Promise<void> {
  await hears([`region ${en('specs.project.waits.heading')}`, 'Review: Requirements: Saved basket link.'], () => tabTo(page, waits(page)))
  await hears(['Saved basket heading level 1'], () => page.keyboard.press('Enter'))
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible()
}

test('a comment on a sentence of the document that waits', async ({ browser, specsTeam }) => {
  const page = await home(browser, specsTeam)
  await goThere(page)
  await hears(['Requirements, document text entry.'], () => tabTo(page, editorContent(page)))
  await page.keyboard.press('Control+Home')
  const isAtRule = () => page.evaluate((rule) => document.getSelection()?.anchorNode?.textContent?.startsWith(rule), RULE)
  for (let line = 0; line < 20 && !(await isAtRule()); line++) await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Home')
  await hears([RULE, 'selected'], () => page.keyboard.press('Shift+End'))
  await hears([`region ${en('specs.comments.new.heading')}`, `${en('specs.comments.new.label')} entry.`], () => page.keyboard.press('Control+Alt+KeyM'))
  await page.keyboard.type('Say when.')
  await hears([en('specs.comments.said.posted')], () => page.keyboard.press('Control+Enter'))
})

test('the approval, and then nothing waits', async ({ browser, browserName, specsTeam }) => {
  const page = await home(browser, specsTeam)
  await goThere(page)
  await hears([en('specs.frame.alert.approve.title', { file }), 'Approve push button.'], () => tabTo(page, alert(page).getByRole('button').first()))
  // In Firefox the button that had the focus is gone for Orca as soon as the dialog is open. It says only the field then, and no name of what the field is in
  await hears([...(browserName === 'firefox' ? [] : ['Approve Requirements dialog']), `${en('specs.approvals.approve.note')} entry.`], () => page.keyboard.press('Enter'))
  await hears(['Approve push button.'], () => tabTo(page, page.locator('[data-approve-confirm]')))
  await hears([en('specs.approvals.said.approved', { file })], () => page.keyboard.press('Enter'))
  await expect(alert(page)).toHaveCount(0)
  // Firefox says of a link where the person has been
  await hears([/^Home (visited )?link\.$/], () => tabTo(page, page.locator('nav[data-project-menu] a').filter({ hasText: 'Home' }).first()))
  await hears(['Home heading level 1'], () => page.keyboard.press('Enter'))
  await expect(page.locator('[data-wait-kind]')).toHaveCount(0)
})
