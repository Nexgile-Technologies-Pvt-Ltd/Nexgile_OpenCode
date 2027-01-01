/**
 * TST-1.3 in the browser: each acceptance criterion of a spec's requirements shows the count of the Active test cases
 * that check it ("1 test", a link to the project's test cases of that criterion), and "No test" when none does.
 *
 * - A Draft case linked to criterion 2.3 leaves it at "No test"; once Active it shows "1 test" without a reload (the
 *   project's event stream), a second Active case "2 tests", a deprecated or deleted one no longer counts.
 * - The link leads to `<project>/tests?criterion=<spec>:<id>` through the app's router, by mouse and by keyboard: TST-1.2's
 *   list with the criterion's chip and only the cases that check it.
 * - Typing a new criterion gives it "No test" within a few seconds; typing at the end of a counted one keeps its count
 *   after the new words. Then the criterion has other words than the test was linked to: "1 test, 1 to check", until
 *   somebody says on the case's page that it still fits. The Viewer sees the counts too; the design document has none. axe has no serious violation.
 * - The counts come after the text: no line of it moves then, also where the last one of a criterion is nearly full (#2500).
 * - With the kill switch `specs.tests` off for the organisation, no count shows; on again, they are back.
 */
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { caretAtEndOf, editorContent, editorSpec, openDocument, seedDocument, untilStored, type EditorSpec } from './support/spec-editor.ts'
import { clientOf, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'

const REQUIREMENTS = [
  '# Requirements Document',
  '',
  '## Introduction',
  '',
  'Sign-in without a password.',
  '',
  '### Requirement 1: Codes',
  '',
  '**User Story:** As a user, I want a code by email, so that I sign in without a password.',
  '',
  '#### Acceptance Criteria',
  '',
  '1. WHEN a person asks for a code THEN THE system SHALL send it within 10 seconds',
  '2. WHEN a code is wrong THEN THE system SHALL refuse it',
  '',
  '### Requirement 2: Lockout',
  '',
  '**User Story:** As an admin, I want repeated failures to lock the account, so that guessing stops.',
  '',
  '#### Acceptance Criteria',
  '',
  '1. WHEN five codes fail in a row THEN THE system SHALL lock the account for 15 minutes',
  '2. WHEN the account is locked THEN THE system SHALL say until when',
  '3. WHEN the lock ends THEN THE system SHALL send a notice 🔓 (通知)',
  '',
].join('\n')

const STEPS = [{ action: 'Fail five codes', expected: 'The account is locked' }]

const counts = (page: Page) => page.locator('[data-criterion-tests]')
/** "1 test", "2 tests" (en.json's plural forms). */
const nTests = (count: number) => en(count === 1 ? 'specs.tests.criterion.count_one' : 'specs.tests.criterion.count_other', { count })
const countOf = (page: Page, id: string) => page.locator(`[data-criterion-tests="${id}"]`)

async function setUp(team: SpecsTeam): Promise<EditorSpec> {
  const roles = Object.fromEntries(Object.keys(team.people).map(email => [email, email === VIEWER ? 'viewer' : 'editor'] as const))
  const target = await editorSpec(team, roles)
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  return target
}

/** The counts shown, criterion by criterion. */
async function shown(page: Page): Promise<string[]> {
  return counts(page).evaluateAll(els => els.map(el => `${el.getAttribute('data-criterion-tests')}=${el.getAttribute('data-count')}`))
}

test('a criterion shows "1 test" once a linked case is Active, live; "2 tests"; deprecated and deleted cases no longer count; the Viewer sees them; axe', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  const target = await setUp(team)
  const owner = team.owner.page
  const slug = target.spec.slug
  const asEditor = clientOf(team, team.people[EDITOR])
  const params = { orgId: team.orgId, projectId: target.project.id }

  await openDocument(owner, team, target, 'requirements')
  await expect.poll(() => shown(owner), { timeout: 15_000 }).toEqual(['1.1=0', '1.2=0', '2.1=0', '2.2=0', '2.3=0'])
  await expect(countOf(owner, '2.3')).toHaveText(en('specs.tests.criterion.none'))
  await expect(countOf(owner, '2.3')).toHaveAttribute('aria-label', en('specs.tests.criterion.noneLabel', { id: '2.3' }))

  // a Draft case linked to 2.3: still "No test"
  const draft = (await asEditor.call('specs.testCases.create', { params, body: { title: 'Lockout lifts', steps: STEPS, criteria: [`${slug}:2.3`] } })).testCase
  expect(draft.status).toBe('draft')
  // Active: "1 test" without a reload
  await asEditor.call('specs.testCases.update', { params: { orgId: team.orgId, caseId: draft.id }, body: { version: draft.version, status: 'active' } })
  await expect(countOf(owner, '2.3')).toHaveText(nTests(1), { timeout: 10_000 })
  const link = countOf(owner, '2.3')
  await expect(link).toHaveAttribute('href', `${specsPaths.project(team.orgSlug, target.project.key)}/tests?criterion=${encodeURIComponent(`${slug}:2.3`)}`)
  await expect(link).toHaveAttribute('aria-label', en('specs.tests.criterion.countLabel_one', { count: 1, id: '2.3' }))
  // a second Active case on 2.3 and 1.1
  const second = (await asEditor.call('specs.testCases.create', { params, body: { title: 'Lock and notice', steps: STEPS, status: 'active', criteria: [`${slug}:2.3`, `${slug}:1.1`] } })).testCase
  await expect.poll(() => shown(owner), { timeout: 10_000 }).toEqual(['1.1=1', '1.2=0', '2.1=0', '2.2=0', '2.3=2'])
  await expect(countOf(owner, '2.3')).toHaveText(nTests(2))
  await expectNoSeriousViolations(owner)

  // the Viewer sees the counts, and the design document has none
  const viewer = team.people[VIEWER]!.page
  await openDocument(viewer, team, target, 'requirements')
  await expect.poll(() => shown(viewer), { timeout: 15_000 }).toEqual(['1.1=1', '1.2=0', '2.1=0', '2.2=0', '2.3=2'])
  await openDocument(viewer, team, target, 'design')
  await expect(editorContent(viewer)).toBeVisible()
  await expect(counts(viewer)).toHaveCount(0)

  // deprecated: 2.3 down to one, 1.1 none; deleted (an Admin's or Owner's right): 2.3 none
  await asEditor.call('specs.testCases.update', { params: { orgId: team.orgId, caseId: second.id }, body: { version: second.version, status: 'deprecated' } })
  await expect.poll(() => shown(owner), { timeout: 10_000 }).toEqual(['1.1=0', '1.2=0', '2.1=0', '2.2=0', '2.3=1'])
  await clientOf(team).call('specs.testCases.delete', { params: { orgId: team.orgId, caseId: draft.id } })
  await expect.poll(() => shown(owner), { timeout: 10_000 }).toEqual(['1.1=0', '1.2=0', '2.1=0', '2.2=0', '2.3=0'])
})

test('the count leads to the cases of its criterion, by mouse and by keyboard; typing keeps the counts on their criteria; a new criterion says "No test"', async ({ browser, browserName, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await setUp(team)
  const slug = target.spec.slug
  const { testCase: wrongCode } = await clientOf(team).call('specs.testCases.create', { params: { orgId: team.orgId, projectId: target.project.id }, body: { title: 'Wrong code', steps: STEPS, status: 'active', criteria: [`${slug}:1.2`] } })
  // a case of another criterion, which the list of 1.2's cases leaves out
  await clientOf(team).call('specs.testCases.create', { params: { orgId: team.orgId, projectId: target.project.id }, body: { title: 'Lockout', steps: STEPS, status: 'active', criteria: [`${slug}:2.1`] } })
  const editor = team.people[EDITOR]!.page
  await openDocument(editor, team, target, 'requirements')
  await expect(countOf(editor, '1.2')).toHaveText(nTests(1), { timeout: 15_000 })

  // typing at the end of 1.2: its count stays after the new words, and the document holds only the words
  await caretAtEndOf(editor, 'SHALL refuse it')
  await editor.keyboard.type(' at once')
  await expect(editor.locator('li', { has: countOf(editor, '1.2') })).toContainText(`SHALL refuse it at once${nTests(1)}`)
  // a new criterion after 2.3: "No test" once the checks have read it
  await caretAtEndOf(editor, 'send a notice 🔓 (通知)')
  await editor.keyboard.press('Enter')
  await editor.keyboard.type('WHEN a notice fails THEN THE system SHALL retry')
  await expect.poll(() => shown(editor), { timeout: 10_000 }).toEqual(['1.1=0', '1.2=1', '2.1=1', '2.2=0', '2.3=0', '2.4=0'])
  // the counts are not in the document: its Markdown holds the typed words only
  const stored = await untilStored(team, target.documents.requirements!, md => md.includes('SHALL retry'), 'the new criterion')
  expect(stored).toContain('2. WHEN a code is wrong THEN THE system SHALL refuse it at once\n')
  expect(stored).toContain('4. WHEN a notice fails THEN THE system SHALL retry')
  expect(stored).not.toMatch(/No test|1 test/)

  // the keyboard: the link takes the focus and Enter follows it through the router (no full reload). Firefox focuses
  // no link inside editable content (`focus()` leaves the editor focused, with or without a tabindex), so there the
  // link is followed by a click, and Enter only in Chromium and WebKit
  const marker = await editor.evaluate(() => ((window as unknown as { __edtMarker: number }).__edtMarker = Math.random()))
  const wanted = `${specsPaths.project(team.orgSlug, target.project.key)}/tests?criterion=${encodeURIComponent(`${slug}:1.2`)}`
  if (browserName === 'firefox') {
    await countOf(editor, '1.2').click()
  } else {
    await countOf(editor, '1.2').focus()
    await editor.keyboard.press('Enter')
  }
  await expect.poll(() => new URL(editor.url()).pathname + new URL(editor.url()).search).toBe(wanted)
  expect(await editor.evaluate(() => (window as unknown as { __edtMarker?: number }).__edtMarker)).toBe(marker)
  // TST-1.2's list, filtered to the criterion: its chip, and the one case that checks it
  await expect(editor.locator('[data-filter-chip="criterion"]')).toContainText(`${slug}:1.2`)
  await expect(editor.locator(`[data-case-row="${wrongCode.key}"]`)).toBeVisible({ timeout: 15_000 })
  await expect(editor.locator('[data-case-row]')).toHaveCount(1)
  // back: the document again, with its counts. The criterion has other words since the case was linked to it: one to check
  await editor.goBack()
  const toCheck = en('specs.tests.criterion.toCheck', { tests: nTests(1), n: 1 })
  await expect(countOf(editor, '1.2')).toHaveText(toCheck, { timeout: 15_000 })
  await countOf(editor, '1.2').click()
  await expect.poll(() => new URL(editor.url()).pathname + new URL(editor.url()).search).toBe(wanted)
  // the case says it too; once somebody says that it still fits, nothing is left to check
  await editor.locator(`[data-case-row="${wrongCode.key}"]`).getByRole('link', { name: wrongCode.key }).click()
  await expect(editor.locator('[data-case-criterion-changed]')).toContainText(en('specs.tests.page.criterionChanged'), { timeout: 15_000 })
  await editor.locator('[data-case-criterion-fits]').click()
  await expect(editor.locator('[data-case-criterion-changed]')).toHaveCount(0)
  await openDocument(editor, team, target, 'requirements')
  await expect(countOf(editor, '1.2')).toHaveText(nTests(1), { timeout: 15_000 })
})

test('with the kill switch specs.tests off no count shows; on again they are back', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await setUp(team)
  await clientOf(team).call('specs.testCases.create', { params: { orgId: team.orgId, projectId: target.project.id }, body: { title: 'Lockout', steps: STEPS, status: 'active', criteria: [`${target.spec.slug}:2.1`] } })
  const owner = team.owner.page
  await setFlag('specs.tests', '--deny-org', team.orgSlug)
  try {
    // what is switched off is not asked for: the page knows it, so nothing is refused, and it shows no count for a while after
    const asked: string[] = []
    owner.on('request', (request) => void (request.url().includes('/test-criteria?specId=') && asked.push(request.url())))
    await openDocument(owner, team, target, 'requirements')
    await holds(() => counts(owner).count(), 0, 3_000, 'the counts shown with specs.tests off')
    expect(asked).toEqual([])
  } finally {
    await setFlag('specs.tests', '--remove-deny-org', team.orgSlug)
  }
  await owner.reload()
  await expect(countOf(owner, '2.1')).toHaveText(nTests(1), { timeout: 15_000 })
})

test('#2500: the counts come after the text, and no line goes down for them, however full it is; on a computer and on a phone', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' })
  // each criterion is a short word longer than the one before: wherever a line ends, some of them leave no place for "No test"
  const criteria = Array.from({ length: 24 }, (_, i) => `${i + 1}. WHEN a person asks for a code THEN THE system SHALL send it${' once'.repeat(i)}`)
  await seedDocument(team, target.documents.requirements!, ['# Requirements Document', '', '### Requirement 1: Codes', '', '#### Acceptance Criteria', '', ...criteria, ''].join('\n'))
  const page = team.people[EDITOR]!.page
  /** Where each criterion stands in the text, and how high it is. */
  const lines = () => editorContent(page).locator('li').evaluateAll(all => all.map((li) => `${Math.round(li.getBoundingClientRect().top - li.closest('[data-spec-editor-content]')!.getBoundingClientRect().top)}+${Math.round(li.getBoundingClientRect().height)}`))

  for (const size of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size)
    let answer = () => {}
    const held = new Promise<void>(resolve => (answer = resolve))
    await page.route(/\/test-criteria\?/, async (route) => {
      await held
      await route.continue()
    })
    await openDocument(page, team, target, 'requirements')
    await expect(editorContent(page).locator('li.spec-numbered')).toHaveCount(criteria.length)
    // the checks have read the text, and the counts are still on their way
    await expect(editorContent(page)).toHaveAttribute('data-criterion-room', '')
    await expect(async () => holds(lines, await lines(), 400)).toPass({ timeout: 15_000 })
    const before = await lines()
    expect(await counts(page).count()).toBe(0)
    answer()
    await expect(counts(page)).toHaveCount(criteria.length)
    expect(await lines()).toEqual(before)
    await expect(editorContent(page)).not.toHaveAttribute('data-criterion-room')
    // there were lines that would have grown
    await page.addStyleTag({ content: '[data-criterion-tests] { display: none !important }' })
    expect(await lines()).not.toEqual(before)
    await page.unroute(/\/test-criteria\?/)
  }
})
