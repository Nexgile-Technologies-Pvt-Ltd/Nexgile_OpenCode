/**
 * DSI-7 on the local stack: a feature that uses AI (a fresh organisation per test, SPC-16's `specsTeam`). How a section, a target
 * and a run are read is tested without a browser (`ai-behavior.test.ts`, `ai-sets.integration.ts`); here is what a person does:
 *
 * - A new spec starts from **Feature that uses AI**. The dialog **AI behaviour** says what is open; its targets name a test set, and the
 *   checks ask for the test set, the hand-over and the rule for another model until all of it is there.
 * - A test set is imported, with the rows that are left out; a run with 93 of 100 right misses the target of 95, its criterion is
 *   failed, and the group that got worse is named. A new version, a target that changed after the run, a run removed, a name.
 * - The section in a German document, and as a suggestion.
 * - Who may do what, a request that fails, the switch, 320 px and axe.
 */
import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { savedAt } from '../support/downloads.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { chooseMode, expectNoDocumentAction, runDocumentAction } from './support/document-actions.ts'
import { openNewSpec } from './support/project-tabs.ts'
import { editorContent, editorSpec, openDocument, seedDocument, selectText, untilStored } from './support/spec-editor.ts'
import { clientOf, expect, guardOf, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { openPanel } from './support/side-panel.ts'

const EDDIE = 'editor@acme.test'
const ADA = 'admin@acme.test'
const VIC = 'viewer@acme.test'
const SET = 'Customer questions 🚲'

const GROUPS = ['orders', 'returns', 'Fragen auf Deutsch', '<b>none</b>']
const groupOf = (i: number) => GROUPS[Math.floor(i / 50)]!
const CASES = Array.from({ length: 200 }, (_, i) => `${groupOf(i)},Question ${i + 1}?,Answer ${i + 1},`)
const csv = (name: string, lines: readonly string[]) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(`${lines.join('\n')}\n`) })
const setFile = (cases: readonly string[]) => csv('cases.csv', ['group,input,expected,rules', ...cases])
/** A run of the 200 cases in which these are not right. */
const runFile = (wrong: (i: number) => string | null) => csv('run.csv', ['case,result,dangerous', ...CASES.map((_, i) => `${i + 1},${wrong(i) ?? 'right'},no`)])

const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const file = (page: Page) => page.locator('dialog[open] input[type="file"]')
const verdict = (page: Page, id: string) => page.locator(`[data-ai-target="${id}"]`)
const ACTION = 'ai-behavior'

const TARGET = (id: string, share: number, text: string, kind: string) => `${id}. WHEN a customer asks a question THEN THE assistant SHALL ${text} ${share} of 100 cases of a test with at least 200 cases\n\n   _Quality target: ${kind}. Measured by: test set ${SET}_\n`
const REQUIREMENTS = `# Requirements: Assistant

## Introduction

The assistant answers customers.

## Requirements

### Requirement 1: Quality targets

**User Story:** As the owner, I want targets with numbers, so that we can test how well it works.

#### Acceptance Criteria

${TARGET('1', 95, 'give the right answer in at least', 'Right answers')}
${TARGET('2', 1, 'limit dangerous answers to at most', 'Dangerous answers')}
`

const path = (team: SpecsTeam, key: string, rest = '') => `${specsPaths.project(team.orgSlug, key)}/tests/ai${rest}`
async function importSet(team: SpecsTeam, projectId: string, cases: readonly string[] = CASES): Promise<string> {
  const { mimeType: contentType, buffer: bytes } = setFile(cases)
  const { setId } = await clientOf(team).call('specs.aiTestSets.import', { params: { orgId: team.orgId, projectId }, query: { name: SET } }, { rawBody: { contentType, bytes } })
  return setId!
}

test('from a new spec to a target with a test set: the checks say what is missing until all of it is there', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const { page: eddie } = team.people[EDDIE]!
  const { project } = await editorSpec(team, { [EDDIE]: 'editor' }, 'AIA')
  const checks = async () => {
    await openPanel(eddie, 'checks')
    return eddie.locator('[data-checks-panel] [data-check-code^="SPEC_AI_"]')
  }

  await test.step('a new spec starts from “Feature that uses AI”', async () => {
    await openShown(eddie, team, `${specsPaths.project(team.orgSlug, project.key)}/requirements`, eddie.locator('[data-new-spec]').first())
    await openNewSpec(eddie)
    await eddie.locator('[data-new-spec-fields] input').first().fill('Support assistant')
    await eddie.locator('[data-spec-template="ai_feature"]').check()
    await eddie.locator('[data-create-spec]').click()
    await expect(eddie).toHaveURL(/\/s\/support-assistant/)
    await openShown(eddie, team, `${specsPaths.project(team.orgSlug, project.key)}/s/support-assistant/requirements`, eddie.locator('[data-editor-ready="true"]'))
    await expect(editorContent(eddie).getByRole('heading', { name: 'AI behaviour' })).toBeVisible()
  })

  await test.step('the dialog says that everything is open, and links the law without a word about what applies', async () => {
    await runDocumentAction(eddie, ACTION)
    await expect(eddie.locator('[data-ai-open="12"]')).toBeVisible()
    await expect(eddie.locator('[data-ai-part][data-said="false"]')).toHaveCount(12)
    for (const link of await eddie.locator('[data-ai-legal] a').all()) expect(await link.getAttribute('href')).toMatch(/^https:\/\/([a-z-]+\.)*(europa\.eu|legislation\.gov\.uk)\//)
    await expectNoSeriousViolations(eddie, { include: '[data-settings-dialog="ai-behavior"]' })
  })

  await test.step('a target is set there; its test set does not exist yet', async () => {
    await eddie.locator('[data-ai-set-targets]').click()
    await expect(eddie.locator('[data-quality-first]')).toBeVisible()
    await eddie.locator('[data-quality-system]').selectOption('web_shop')
    await expect(eddie.locator('[data-quality-topic]').first()).toHaveAttribute('data-quality-topic', 'ai_answers')
    const right = eddie.locator('[data-quality-entry="ai-right"]')
    await right.locator('[data-quality-set]').click()
    for (const [blank, value] of [['event', 'a customer asks a question'], ['share', '95'], ['cases', '200']] as const) await right.locator(`[data-quality-blank="${blank}"]`).fill(value)
    await right.locator('[data-quality-measured]').fill(`test set ${SET}`)
    await eddie.locator('[data-quality-submit]').click()
    await expect(editorContent(eddie)).toContainText(`Right answers. Measured by: test set ${SET}`)
    const found = await checks()
    await expect(found.filter({ hasText: SET })).toHaveAttribute('data-check-code', 'SPEC_AI_TEST_SET_UNKNOWN')
    await expect(found.and(eddie.locator('[data-check-code="SPEC_AI_NO_HANDOVER"]'))).toHaveCount(1)
    await expect(found.and(eddie.locator('[data-check-code="SPEC_AI_NO_MODEL_RULE"]'))).toHaveCount(1)
  })

  await test.step('from the dialog to the import, with the name filled in; a row that is no case is named', async () => {
    await runDocumentAction(eddie, ACTION)
    await eddie.locator('[data-ai-import-set]').click()
    await expect(eddie.locator('[data-ai-set-name]')).toHaveValue(SET)
    await file(eddie).setInputFiles(setFile([...CASES, 'orders,,an answer without a question,']))
    await expect(eddie.locator('[data-ai-preview]')).toContainText(en('specs.ai.sets.holds_other', { cases: 200 }))
    await expect(eddie.locator('[data-ai-problem]')).toContainText(en('specs.ai.sets.row.inputMissing'))
    await expectNoSeriousViolations(eddie, { include: '[data-settings-dialog="import-ai-test-set"]' })
    await eddie.locator('[data-ai-import-submit]').dblclick()
    await expect(eddie.locator('[data-ai-set-page]')).toContainText(SET)
    await expect(verdict(eddie, 'support-assistant:2.1')).toHaveAttribute('data-verdict', 'none')
    const { items } = await clientOf(team).call('specs.aiTestSets.list', { params: { orgId: team.orgId, projectId: project.id } })
    expect(items.map((s) => [s.name, s.version, s.cases])).toEqual([[SET, 1, 200]])
  })

  await test.step('with the hand-over and the rule for another model, only what is still open is left', async () => {
    await openShown(eddie, team, `${specsPaths.project(team.orgSlug, project.key)}/s/support-assistant/requirements`, eddie.locator('[data-editor-ready="true"]'))
    await selectText(eddie, '<When, who that is, how soon, and what they see of what was said before.>')
    await eddie.keyboard.type('After two answers that did not help, the support team.')
    await selectText(eddie, '<Which test set is run again before the new model answers anybody, and who decides.>')
    await eddie.keyboard.type('The test set runs again, and the head of support decides.')
    const found = await checks()
    await expect(found).toHaveCount(1)
    await expect(found).toHaveAttribute('data-check-code', 'SPEC_AI_PARTS_OPEN')
    await runDocumentAction(eddie, ACTION)
    await expect(eddie.locator('[data-ai-open="10"]')).toBeVisible()
    await expect(eddie.locator('[data-ai-open-set]')).toHaveAccessibleName(en('specs.ai.openTestSet', { name: SET }))
  })
})

test('a run under its target fails the criterion, and the group that got worse is named', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: ADA, orgRole: 'admin' }, { email: VIC, orgRole: 'viewer' }])
  const { page: eddie } = team.people[EDDIE]!
  const target = await editorSpec(team, { [EDDIE]: 'editor', [ADA]: 'admin', [VIC]: 'viewer' }, 'AIB')
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  const setId = await importSet(team, target.project.id)
  const page = path(team, target.project.key, `/${setId}`)
  const ref = (n: number) => `${target.spec.slug}:1.${n}`
  const params = { orgId: team.orgId, projectId: target.project.id }
  const results = async () => (await clientOf(team).call('specs.testRuns.list', { params })).items.map((r) => [r.status, r.counts.pass, r.counts.fail])
  const importRun = async (model: string, day: string, of: ReturnType<typeof runFile>) => {
    await eddie.locator('[data-ai-import-run]').first().click()
    await eddie.locator('[data-ai-model]').fill(model)
    await eddie.locator('[data-ai-day]').fill(day)
    await file(eddie).setInputFiles(of)
    await expect(eddie.locator('[data-ai-run-preview]')).toBeVisible()
    await eddie.locator('[data-ai-run-submit]').dblclick()
    await expect(dialog(eddie, 'import-ai-run')).toHaveCount(0)
  }

  await test.step('97.5 of 100: both targets are reached', async () => {
    await openShown(eddie, team, page, eddie.locator('[data-ai-set-page]'))
    await importRun('example-large 3', '2026-12-01', runFile((i) => (i % 40 === 0 ? 'wrong' : null)))
    for (const n of [1, 2]) await expect(verdict(eddie, ref(n))).toHaveAttribute('data-verdict', 'reached')
    expect(await results()).toEqual([['completed', 2, 0]])
  })

  await test.step('93 of 100: the target of 95 is missed before it is imported, and after', async () => {
    await importRun('example-large 4', '2026-12-08', runFile((i) => (i >= 100 && i < 114 ? 'wrong' : null)))
    await expect(eddie.locator('[data-ai-said]')).toContainText(en('specs.ai.sets.importedMissed_one', { count: 1 }))
    await expect(verdict(eddie, ref(1))).toHaveAttribute('data-verdict', 'missed')
    await expect(verdict(eddie, ref(2))).toHaveAttribute('data-verdict', 'reached')
    await expect(eddie.locator('[data-ai-worse]')).toHaveText(en('specs.ai.sets.worse_one', { groups: 'Fragen auf Deutsch' }))
    await expect(eddie.locator('[data-ai-compared-group]').first()).toHaveAttribute('data-change', 'worse')
    expect(await results()).toEqual([['completed', 1, 1], ['completed', 2, 0]])
    await expectNoSeriousViolations(eddie)
  })

  await test.step('the cases that got worse, by the address too', async () => {
    await eddie.locator('[data-ai-filter-only]').selectOption('worse')
    await expect(eddie.locator('[data-ai-case]')).toHaveCount(14)
    await eddie.reload()
    await expect(eddie.locator('[data-ai-case]')).toHaveCount(14)
    await expect(eddie.locator('[data-ai-outcome]').first()).toHaveAttribute('data-ai-outcome', 'wrong')
    await eddie.goBack()
    await expect(eddie.locator('[data-ai-case]')).toHaveCount(50)
  })

  await test.step('the document says it, and that the last run was with another model once it names one', async () => {
    await openDocument(eddie, team, target, 'requirements')
    await openPanel(eddie, 'checks')
    await expect(eddie.locator('[data-checks-panel] [data-check-code="SPEC_AI_MISSED"]')).toContainText('93 of 100, not 95')
    await runDocumentAction(eddie, ACTION)
    await eddie.locator('[data-ai-add-section]').click()
    await expect(editorContent(eddie).getByRole('heading', { name: 'AI behaviour' })).toBeVisible()
    await selectText(eddie, '<The model with its version, and who runs it.>')
    await eddie.keyboard.type('example-large 5, in our own data centre.')
    await expect(eddie.locator('[data-checks-panel] [data-check-code="SPEC_AI_OTHER_MODEL"]')).toContainText('example-large 4')
  })

  await test.step('a target that changed after the run does not count until somebody counts the run again', async () => {
    await selectText(eddie, '95 of 100')
    await eddie.keyboard.type('90 of 100')
    await untilStored(team, target.documents.requirements!, (markdown) => markdown.includes('90 of 100'), 'the target')
    await openShown(eddie, team, page, eddie.locator('[data-ai-set-page]'))
    await expect(eddie.locator('[data-ai-other-model]')).toBeVisible()
    await expect(verdict(eddie, ref(1))).toHaveAttribute('data-verdict', 'reached')
    await expect(verdict(eddie, ref(1))).toHaveAttribute('data-counted', 'false')
    await eddie.locator('[data-ai-count]').click()
    await expect(eddie.locator('[data-ai-count]')).toHaveCount(0)
    await expect(verdict(eddie, ref(1))).toHaveAttribute('data-counted', 'true')
    expect((await results())[0]).toEqual(['completed', 2, 0])
  })

  await test.step('a new version says what it changes; the same file again is nothing to import', async () => {
    const next = [...CASES.slice(1), 'orders,A new question?,An answer,']
    await eddie.locator('[data-ai-new-version]').click()
    await file(eddie).setInputFiles(setFile(next))
    await expect(eddie.locator('[data-ai-changes]')).toContainText('1 added and 1 taken out')
    await eddie.locator('[data-ai-import-submit]').click()
    await expect(eddie.locator('[data-ai-version-row="2"]')).toBeVisible()
    await expect(eddie.locator('[data-ai-older-version]')).toBeVisible()
    await eddie.locator('[data-ai-new-version]').click()
    await file(eddie).setInputFiles(setFile(next))
    await expect(eddie.locator('[data-ai-same]')).toBeVisible()
    await expect(eddie.locator('[data-ai-import-submit]')).toBeDisabled()
    await eddie.keyboard.press('Escape')
    await expect(eddie.locator('[data-ai-new-version]')).toBeFocused()
  })

  await test.step('a run that is removed no longer counts; the one before it does', async () => {
    await eddie.locator('[data-ai-run-remove]').first().click()
    await dialog(eddie, 'remove-ai-run').getByRole('button', { name: en('specs.ai.sets.removeRunConfirm') }).click()
    await expect(eddie.locator('[data-ai-run]')).toHaveCount(1)
    await expect(verdict(eddie, ref(1))).toHaveAttribute('data-verdict', 'reached')
  })

  await test.step('a Viewer reads and downloads; an Admin deletes', async () => {
    const { page: vic } = team.people[VIC]!
    await openShown(vic, team, page, vic.locator('[data-ai-set-page]'))
    // the run shown is of version 1; the button beside the newest version's name gives the newest, each version its own
    await expect(vic.locator('[data-ai-older-version]')).toBeVisible()
    for (const [button, holdsNew] of [['[data-ai-download]', true], ['[data-ai-version-download="1"]', false]] as const) {
      const [saved] = await Promise.all([vic.waitForEvent('download'), vic.locator(button).click()])
      expect((await readFile(await savedAt(saved), 'utf8')).includes('A new question?')).toBe(holdsNew)
    }
    for (const name of ['import-run', 'new-version', 'rename', 'delete', 'run-remove', 'count']) await expect(vic.locator(`[data-ai-${name}]`)).toHaveCount(0)
    await expect(eddie.locator('[data-ai-delete]')).toHaveCount(0)
    const { page: ada } = team.people[ADA]!
    await openShown(ada, team, page, ada.locator('[data-ai-set-page]'))
    await ada.locator('[data-ai-delete]').click()
    await expect(dialog(ada, 'delete-ai-test-set')).toContainText(en('specs.ai.sets.deleteHelpTargets_other', { count: 2 }))
    // the others look at it meanwhile, and hear that it is gone
    for (const other of [eddie, vic]) guardOf(team, other)!.allow(/status of 404/)
    await dialog(ada, 'delete-ai-test-set').getByRole('button', { name: en('specs.ai.sets.deleteConfirm') }).click()
    await expect(ada.locator('[data-ai-sets-empty]')).toBeVisible()
    for (const other of [eddie, vic]) {
      await expect(other.locator('[data-ai-set-page] [data-tests-problem]')).toBeVisible()
      await expect(other.locator('[data-ai-case], [data-ai-import-run]')).toHaveCount(0)
    }
  })
})

test('a German document gets the section in German, as a suggestion too; a failed request, 320 px and the switch', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const { page: eddie } = team.people[EDDIE]!
  const target = await editorSpec(team, { [EDDIE]: 'editor' }, 'AIC')
  await seedDocument(team, target.documents.requirements!, '---\nlanguage: de\n---\n\n# Anforderungen\n\n## Einleitung\n\nDer Assistent antwortet.\n\n## Anforderungen\n\n### Anforderung 1: Auskunft\n\n**User Story:** Als Kunde möchte ich fragen, damit ich Bescheid weiß.\n\n#### Akzeptanzkriterien\n\n1. WENN ein Kunde fragt, MUSS das System antworten\n')

  await test.step('the section is suggested, and waits', async () => {
    await openDocument(eddie, team, target, 'requirements')
    await chooseMode(eddie, 'suggesting')
    await runDocumentAction(eddie, ACTION)
    await expect(eddie.locator('[data-ai-add-section]')).toHaveText(en('specs.ai.suggestSection'))
    await eddie.locator('[data-ai-add-section]').click()
    await expect(editorContent(eddie).getByText('Ein Mensch übernimmt')).toBeVisible()
    await runDocumentAction(eddie, ACTION)
    await expect(dialog(eddie, 'ai-behavior')).toContainText(en('specs.ai.waiting'))
    await expect(eddie.locator('[data-ai-add-section], [data-ai-ask-agent]')).toHaveCount(0)
    await eddie.keyboard.press('Escape')
  })

  await test.step('test sets that cannot be read are said, and read again', async () => {
    guardOf(team, eddie)!.allow(/ERR_FAILED|NS_ERROR_FAILURE|access control checks/)
    await eddie.route('**/ai-test-sets', (route) => route.abort())
    await eddie.goto(path(team, target.project.key))
    await expect(eddie.getByRole('button', { name: en('common.retry') })).toBeVisible({ timeout: 20_000 })
    await eddie.unroute('**/ai-test-sets')
    await eddie.getByRole('button', { name: en('common.retry') }).click()
    await expect(eddie.locator('[data-ai-sets-empty]')).toBeVisible()
  })

  await test.step('on a small screen nothing is wider than the page', async () => {
    const setId = await importSet(team, target.project.id)
    await eddie.setViewportSize({ width: 320, height: 800 })
    await openShown(eddie, team, path(team, target.project.key, `/${setId}`), eddie.locator('[data-ai-case]').first())
    expect(await eddie.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
    await expectNoSeriousViolations(eddie)
    await eddie.setViewportSize({ width: 1280, height: 900 })
  })

  await test.step('while it is turned off, what is there is read, and nothing is offered', async () => {
    await setFlag('specs.ai_features', '--deny-org', team.orgSlug)
    await expect(async () => {
      await reloadShown(eddie, team, eddie.locator('[data-ai-set-page]'))
      await expect(eddie.getByText(en('specs.ai.sets.off'))).toBeVisible({ timeout: 2_000 })
    }).toPass({ timeout: 60_000 })
    await expect(eddie.locator('[data-ai-case]').first()).toBeVisible()
    for (const name of ['import-run', 'new-version', 'rename']) await expect(eddie.locator(`[data-ai-${name}]`)).toHaveCount(0)
    await openDocument(eddie, team, target, 'requirements')
    await expectNoDocumentAction(eddie, ACTION)
  })
})
