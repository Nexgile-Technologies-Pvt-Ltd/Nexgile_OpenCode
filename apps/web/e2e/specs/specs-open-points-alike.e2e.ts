/**
 * Several open points about one sentence of a handbook, on the local stack (a fresh organisation per test, `specsTeam`): beside two rules of
 * a feature, and beside a criterion of a spec.
 *
 * - The list and the page name the others; **Keep the rule** decides those that are chosen too, one is taken out by keyboard; its page says
 *   on a second person's screen what was decided, and **Decide as in OP-1** gives the same answer with the reason to read. A Viewer reads it.
 * - **Fix the code** for both rules is one bug. Somebody changes one of them at the last moment: nothing is decided, the dialog says so, keeps
 *   the words, and the next press decides. A third answer offers no rule. axe on the page and the dialogs, and 320 px.
 */
import { createHash, randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { OpenPoint } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { editorSpec, seedDocument, type EditorSpec } from './support/spec-editor.ts'
import { clientOf, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'

const SENTENCE = 'A loan ends after three weeks.'
const RULES = ['A loan ends after two weeks.', 'A reminder goes out when a loan is over.'] as const
const CRITERION = 'WHEN two weeks are over THE SYSTEM SHALL end the loan.'
const REQUIREMENTS = ['# Requirements Document', '', '## Introduction', '', 'Loans.', '', '### Requirement 1: Loans', '', '#### Acceptance Criteria', '', `1. ${CRITERION}`, ''].join('\n')
const REASON = 'The new terms of the library say so.'

const pointsPath = (team: SpecsTeam, target: EditorSpec, rest = '') => `${specsPaths.project(team.orgSlug, target.project.key)}/open-points${rest}`
const view = (page: Page, n: number) => page.locator(`[data-open-point="OP-${n}"]`)
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const action = (page: Page, name: string) => page.locator(`[data-point-action="${name}"]`)
const alike = (page: Page, n: number) => page.locator(`[data-point-alike-of="OP-${n}"]`)
const choice = (page: Page, n: number) => page.locator(`[data-point-also-choice="OP-${n}"]`)
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)

/** OP-1 and OP-2 are about the two rules, OP-3 is about the criterion: each beside the sentence of the handbook. */
async function setUp(team: SpecsTeam, roles: Parameters<typeof editorSpec>[1]) {
  const target = await editorSpec(team, roles, 'LOAN')
  const { orgId } = team
  const projectId = target.project.id
  const owner = clientOf(team)
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  const feature = await owner.call('specs.projectDocs.create', { params: { orgId, projectId }, body: { kind: 'feature', name: 'loans', title: 'Loans' } })
  await seedDocument(team, feature.id, ['# Loans', '', '## Requirements', '', ...RULES.map((r, i) => `- REQ-LOA-00${i + 1}: ${r}`), ''].join('\n'))
  const bytes = Buffer.from(`# Handbook\n\n## Loans\n\n${SENTENCE}\n`)
  const file = { name: 'Handbook 2009.md', contentType: 'text/markdown', sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }
  const upload = (await owner.call('specs.knowledge.project.upload', { params: { orgId, projectId }, body: { files: [file] } }, { idempotencyKey: randomUUID() })).uploads[0]!
  expect((await fetch(upload.url, { method: 'PUT', headers: upload.headers, body: bytes })).ok).toBe(true)
  await owner.call('objects.complete', { params: { orgId, objectId: upload.objectId } })
  await expect.poll(async () => (await owner.call('specs.knowledge.get', { params: { orgId, fileId: upload.fileId } })).file.status, { timeout: 60_000, intervals: [500] }).toBe('ready')
  const said = { target: { kind: 'knowledge' as const, fileId: upload.fileId, quote: SENTENCE } }
  const rules = (await owner.call('specs.featureRules.list', { params: { orgId, documentId: feature.id } })).items
  const add = async (body: Parameters<typeof owner.call<'specs.openPoints.create'>>[1]['body']) => (await owner.call('specs.openPoints.create', { params: { orgId, projectId }, body }, { idempotencyKey: randomUUID() })).point
  for (const [i, text] of RULES.entries()) await add({ kind: 'behaviour', title: `Is rule ${i + 1} right?`, ruleId: rules.find((r) => r.text === text)!.id, sides: [said] })
  await add({ kind: 'contradiction', title: 'Two or three weeks?', sides: [said, { target: { kind: 'document', documentId: target.documents.requirements!, quote: CRITERION } }] })
  const point = async (number: number): Promise<OpenPoint> => (await owner.call('specs.openPoints.get', { params: { orgId, projectId, number } })).point
  const rename = async (number: number, title: string) => owner.call('specs.openPoints.update', { params: { orgId, projectId, number }, body: { title, updatedAt: (await point(number)).updatedAt } })
  return { target, point, rename }
}

test('one press keeps the rule and decides the chosen others; the one that was taken out gets the same answer from its own page', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const { target, point } = await setUp(team, { [EDITOR]: 'editor', [VIEWER]: 'viewer' })
  const [editor, viewer] = [team.people[EDITOR]!.page, team.people[VIEWER]!.page]

  await test.step('the list and the page name the others', async () => {
    // the newest stands for all three; the others are below it, closed, and nothing is said twice
    const row = page.locator('[data-point-row="OP-3"]')
    await openShown(page, team, pointsPath(team, target), row)
    await expect(page.locator('[data-point-row]')).toHaveCount(1)
    await expect(row.locator('[data-point-same-sentence], [data-point-answered-before]')).toHaveCount(0)
    const below = row.locator('[data-points-below="2"]')
    await expect(below.locator('summary')).toHaveText(en('specs.openPoints.alike.below_other', { count: 2 }))
    await expect(below.locator('[data-point-below="OP-1"]')).toBeHidden()
    await below.locator('summary').press('Enter')
    await expect(below.locator('[data-point-below="OP-1"]')).toContainText(`REQ-LOA-001 ${RULES[0]}`)
    await expectNoSeriousViolations(page)
    await page.setViewportSize({ width: 320, height: 700 })
    await noSideScroll(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    await below.locator('[data-point-below="OP-1"] a').click()
    await expect(page.locator('[data-point-alike="2"]')).toBeVisible()
    await expect(alike(page, 2)).toContainText(`REQ-LOA-002 ${RULES[1]}`)
    await expect(alike(page, 3)).toContainText(CRITERION)
    await expect(page.locator('[data-point-same]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
    await openShown(viewer, team, pointsPath(team, target, '/OP-3'), view(viewer, 3))
    await expect(viewer.locator('[data-point-alike="2"]')).toBeVisible()
    await openShown(editor, team, pointsPath(team, target, '/OP-3'), view(editor, 3))
    await expect(editor.locator('[data-point-alike-known]')).toHaveCount(0)
  })

  await test.step('Keep the rule: the others are listed with what becomes of them; one is taken out by keyboard', async () => {
    await action(page, 'keep').click()
    const form = dialog(page, 'keep-rule')
    await expect(form.locator('[data-point-also="2"]')).toBeVisible()
    await expect(form.locator('[data-point-also-then]')).toHaveText([en('specs.openPoints.alike.then.keep'), en('specs.openPoints.alike.then.today', { text: CRITERION })])
    await expect(form).toContainText(en('specs.openPoints.alike.chosen_other', { count: 2 }))
    const press = form.locator('[data-point-confirm="keep-rule"]')
    await expect(press).toHaveText('Keep the rule for 3 points')
    await choice(page, 3).focus()
    await page.keyboard.press('Space')
    await expect(form).toContainText(en('specs.openPoints.alike.chosen_one', { count: 1 }))
    await page.keyboard.press('Space')
    await page.keyboard.press('Space')
    await expect(choice(page, 3)).not.toBeChecked()
    await expect(press).toHaveText('Keep the rule for 2 points')
    await expectNoSeriousViolations(page, { include: '[data-settings-dialog="keep-rule"]' })
    await page.setViewportSize({ width: 320, height: 700 })
    await noSideScroll(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    await form.locator('textarea').first().fill(REASON)
    await press.dblclick()
    await expect(form).toHaveCount(0)
    await expect(view(page, 1)).toHaveAttribute('data-open-point-state', 'decided')
    await expect(alike(page, 2).locator('[data-point-alike-said="stays"]')).toContainText(REASON)
    expect((await Promise.all([1, 2, 3].map(point))).map((p) => [p.state, p.verdict, p.decision?.reason ?? null])).toEqual([['decided', 'keep', REASON], ['decided', 'keep', REASON], ['open', null, null]])
  })

  await test.step('the list says of the third that somebody has decided about its sentence', async () => {
    await openShown(viewer, team, pointsPath(team, target), viewer.locator('[data-point-row="OP-3"]'))
    await expect(viewer.locator('[data-point-answered-before="2"] a')).toHaveText(['OP-1', 'OP-2'])
    await expect(viewer.locator('[data-points-below], [data-point-same-sentence]')).toHaveCount(0)
    await openShown(viewer, team, pointsPath(team, target, '/OP-3'), view(viewer, 3))
  })

  await test.step('the page of the third, open since before, says so; Decide as in OP-1 gives the same answer', async () => {
    const known = editor.locator('[data-point-alike-known]')
    await expect(known).toContainText('Is rule', { timeout: 15_000 })
    await expect(viewer.locator('[data-point-alike-known]')).toBeVisible({ timeout: 15_000 })
    await expect(viewer.locator('[data-point-same]')).toHaveCount(0)
    await expect(alike(editor, 1)).toContainText(en('specs.openPoints.alike.said.stays'))
    await editor.setViewportSize({ width: 320, height: 700 })
    await noSideScroll(editor)
    await expectNoSeriousViolations(editor)
    await editor.locator('[data-point-same="OP-1"]').press('Enter')
    const form = dialog(editor, 'decide-open-point')
    await expect(form.locator('[data-decide-side="2"]')).toBeChecked()
    await expect(form.locator('textarea')).toHaveText([CRITERION, en('specs.openPoints.alike.reasonAs', { key: 'OP-1', reason: REASON })])
    // nobody waits any more: there is nothing to choose
    await expect(form.locator('[data-point-also]')).toHaveCount(0)
    await form.locator('[data-point-confirm]').press('Enter')
    await expect(form).toHaveCount(0)
    await expect(view(editor, 3)).toHaveAttribute('data-open-point-state', 'decided')
    await expect(editor.locator('[data-point-decision]')).toHaveText(CRITERION)
    await expect(editor.locator('[data-point-same]')).toHaveCount(0)
    await expect(view(viewer, 3)).toHaveAttribute('data-open-point-state', 'decided', { timeout: 15_000 })
  })
})

test('to be fixed is one bug for both rules; somebody changes one at the last moment: nothing is decided, and the next press does it', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  // the decision that comes too late
  consoleGuard.allow(/status of 409/)
  const team = await specsTeam(browser, [])
  const { target, point, rename } = await setUp(team, {})
  await openShown(page, team, pointsPath(team, target, '/OP-3'), view(page, 3))

  await test.step('a third answer is for no rule; the sentence of the handbook is', async () => {
    await action(page, 'decide').click()
    const form = dialog(page, 'decide-open-point')
    await expect(form.locator('[data-point-also]')).toHaveCount(0)
    await form.locator('[data-decide-side="other"]').check()
    await expect(form.locator('[data-point-also]')).toHaveCount(0)
    await form.locator('[data-decide-side="1"]').check()
    await expect(form.locator('[data-point-also="2"] [data-point-also-then]')).toHaveText(Array(2).fill(en('specs.openPoints.alike.then.sameBug')))
    // the words of a rule that says it already
    await form.locator('textarea').first().fill(RULES[1])
    await expect(form.locator('[data-point-also-then]')).toHaveText([en('specs.openPoints.alike.then.sameBug'), en('specs.openPoints.alike.then.right')])
    await form.locator('textarea').first().fill(SENTENCE)
    await form.locator('textarea').nth(1).fill(REASON)
  })

  await test.step('changed at the last moment', async () => {
    const form = dialog(page, 'decide-open-point')
    let late = true
    await page.route('**/open-points/3/decisions', async (route) => {
      if (late) await rename(2, 'Does a reminder go out?')
      late = false
      await route.continue()
    })
    await form.locator('[data-point-confirm]').click()
    await expect(form.getByText(en('specs.openPoints.errors.alikeChanged'))).toBeVisible()
    await expect(form).toContainText('Does a reminder go out?')
    await expect(form.locator('textarea').nth(1)).toHaveValue(REASON)
    expect((await Promise.all([1, 2, 3].map(point))).map((p) => p.state)).toEqual(['open', 'open', 'open'])
    await form.locator('[data-point-confirm]').click()
    await expect(form).toHaveCount(0)
    const points = await Promise.all([1, 2, 3].map(point))
    expect(points.map((p) => [p.state, p.verdict, p.decision?.decision, p.fix?.bug?.key ?? null])).toEqual([['decided', 'fix', SENTENCE, 'BUG-1'], ['decided', 'fix', SENTENCE, 'BUG-1'], ['decided', null, SENTENCE, null]])
    await expect(alike(page, 1).locator('[data-point-alike-said="right"]')).toBeVisible()
  })
})
