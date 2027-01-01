/**
 * SCP-10 on the local stack (a fresh organisation per test, SPC-16's `specsTeam`): one text for several countries, customers or
 * editions. What the marks mean is worked out by hand in packages/spec-model/src/__tests__/variants.test.ts; here is what
 * a person does with them.
 *
 * - The project's settings: the first list, wrong and double codes, a second person who changes it meanwhile, a removed variant.
 * - Four countries and 100 rules, 10 of them different: each country's text on the page and in the file, a common rule that
 *   changes for all four at once, a value that nobody gave, and the way back to the text.
 * - Variants and values: a number becomes a value, the value is edited, in Suggesting and in an approved document as a
 *   suggestion that is accepted; the stored Markdown has the two lines each time.
 * - Tests: a case for one country, a run for another, and a result for each.
 * - A line that is typed below a rule, a Commenter, a guest of one document and a guest of the whole project.
 * - A project without variants, who may do what, the switch, the keyboard, 320 px and axe.
 */
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { savedAt } from '../support/downloads.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signedInRequestContext, signInNew } from '../support/people.ts'
import { stack } from '../support/stack.ts'
import { en } from '../support/session-checks.ts'
import { chooseMode, expectNoDocumentAction, runDocumentAction } from './support/document-actions.ts'
import { caretAtEndOf, documentText, editorContent, editorSpec, lockDocument, openDocument, seedDocument, storedMarkdown, untilStored, type EditorSpec } from './support/spec-editor.ts'
import { clientOf, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { closeGuests, letIn, newAddress, newGuest, signedInNow } from './support/specs-guests.ts'

const EDDIE = 'editor@acme.test'
const MIA = 'member@acme.test'
const VIC = 'viewer@acme.test'

test.afterEach(closeGuests)

const COUNTRIES = [
  { code: 'DE', name: 'Deutschland & Süd 🍺' },
  { code: 'AT', name: 'Austria' },
  { code: 'FR', name: 'France' },
  { code: 'CH', name: 'Switzerland' },
]
const COUNTRY = { name: 'Country', variants: COUNTRIES }

/** 100 rules: 90 for all, 10 that differ. */
const DIFFERENT: Record<number, string[]> = {
  3: ['   _Variants: DE_'],
  12: ['   _Variants: not CH_'],
  25: ['   _Variants: AT, CH_'],
  38: ['   _Value: Days to return: 14; DE: 30; FR: 14 plus holidays_'],
  40: ['   _Variants: FR_'],
  51: ['   _Value: Tax: DE: 19 %; AT: 20 %; FR: 20 %; CH: 8.1 %_'],
  66: ['   _Variants: not DE, AT_'],
  77: ['   _Value: Phone: +43; DE: +49; CH: +41; FR: +33_'],
  88: ['   _Variants: CH_'],
  99: ['   _Value: Limit: 100 EUR; CH: 120 CHF_'],
}
const NAMES: Record<number, string> = { 38: 'Days to return', 51: 'Tax', 77: 'Phone', 99: 'Limit' }
const ruleText = (n: number) => `THE shop SHALL keep promise ${n}${NAMES[n] ? ` with {${NAMES[n]}}` : ''} for everybody`
const HUNDRED = [
  '# Requirements: The shop', '',
  ...Array.from({ length: 10 }, (_, r) => [
    `### Requirement ${r + 1}: Part ${r + 1}`, '', '**User Story:** As a customer, I want promises, so that I can trust the shop', '', '#### Acceptance Criteria', '',
    ...Array.from({ length: 10 }, (_, c) => r * 10 + c + 1).flatMap((n) => [`${((n - 1) % 10) + 1}. ${ruleText(n)}`, ...(DIFFERENT[n] ?? [])]),
    '',
  ]).flat(),
].join('\n')
/** What each country has of them, written down by hand. */
const EXPECTED: Record<string, { without: number[]; values: Record<number, string> }> = {
  DE: { without: [25, 40, 66, 88], values: { 38: '30', 51: '19 %', 77: '+49', 99: '100 EUR' } },
  AT: { without: [3, 40, 66, 88], values: { 38: '14', 51: '20 %', 77: '+43', 99: '100 EUR' } },
  FR: { without: [3, 25, 88], values: { 38: '14 plus holidays', 51: '20 %', 77: '+33', 99: '100 EUR' } },
  CH: { without: [3, 12, 40], values: { 38: '14', 51: '8.1 %', 77: '+41', 99: '120 CHF' } },
}
const rulesOf = (code: string) =>
  Array.from({ length: 100 }, (_, i) => i + 1)
    .filter((n) => !EXPECTED[code]!.without.includes(n))
    .map((n) => ruleText(n).replace(/\{[^}]+\}/, EXPECTED[code]!.values[n] ?? '?'))

const RETURNS = [
  '# Requirements: Returns', '', '### Requirement 1: Send back', '', '**User Story:** As a customer, I want to send goods back, so that I get my money', '', '#### Acceptance Criteria', '',
  '1. WHEN a customer sends goods back within 14 days THEN THE shop SHALL refund them', '2. WHEN the parcel is large THEN THE shop SHALL collect it', '3. THE shop SHALL send a receipt', '',
].join('\n')

const settingsPath = (team: SpecsTeam, target: EditorSpec) => `${specsPaths.settings(team.orgSlug, target.project.key)}/variants`
const openSettings = (page: Page, team: SpecsTeam, target: EditorSpec) => openShown(page, team, settingsPath(team, target), page.locator('[data-variants-settings="ready"]'))
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const bar = (page: Page) => page.locator('[data-variant-bar]')
const showFor = (page: Page, dimension = 0) => bar(page).locator(`[data-variant-select="${dimension}"]`)
const stage = (page: Page) => page.locator('[data-variant-stage="ready"]')
const shownText = (page: Page) => page.locator('[data-variant-text]').innerText()
const shownRules = async (page: Page) => (await shownText(page)).split('\n').map((l) => l.trim()).filter((l) => l.startsWith('THE shop'))
const ACTION = 'variants.rule'
const params = (team: SpecsTeam, target: EditorSpec) => ({ orgId: team.orgId, projectId: target.project.id })

/** The project's list, without the page. */
async function putList(team: SpecsTeam, target: EditorSpec, dimensions: Array<{ name: string; variants: Array<{ code: string; name: string }> }>): Promise<void> {
  const { version } = await clientOf(team).call('specs.variants.get', { params: params(team, target) })
  await clientOf(team).call('specs.variants.put', { params: params(team, target), body: { dimensions, version } })
}

async function shop(team: SpecsTeam, roles: Parameters<typeof editorSpec>[1], markdown: string, dimensions: Parameters<typeof putList>[2] = [COUNTRY]): Promise<EditorSpec> {
  const target = await editorSpec(team, roles, 'SHOP')
  await seedDocument(team, target.documents.requirements!, markdown)
  if (dimensions.length > 0) await putList(team, target, dimensions)
  return target
}

async function savedFile(page: Page, click: () => Promise<void>): Promise<{ name: string; text: string }> {
  const download = page.waitForEvent('download')
  await click()
  const done = await download
  return { name: done.suggestedFilename(), text: readFileSync(await savedAt(done), 'utf8') }
}

async function expectNoOverflow(page: Page): Promise<void> {
  expect(await page.evaluate(() => [document.documentElement, document.querySelector('dialog[open]')].map((el) => (el ? el.scrollWidth - el.clientWidth : 0)).filter((n) => n > 1))).toEqual([])
}

test('the list: made, wrong codes named, changed by two people at once, and a removed variant asked for first', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  const [eddie, mia, vic] = [team.people[EDDIE]!.page, team.people[MIA]!.page, team.people[VIC]!.page]
  const target = await shop(team, { [EDDIE]: 'editor', [MIA]: 'editor', [VIC]: 'viewer' }, RETURNS, [])
  // the second of two people is told by a 409
  team.people[MIA]!.consoleGuard.allow(/\/variants$/)
  const save = (page: Page) => page.locator('[data-variants-save]')
  const code = (page: Page, i: number) => page.locator('[data-variants-code]').nth(i)
  const name = (page: Page, i: number) => page.locator('[data-variants-name]').nth(i)

  await test.step('a project without a list says so, and its documents have nothing of it', async () => {
    await openSettings(eddie, team, target)
    await expect(eddie.locator('[data-variants-none]')).toBeVisible()
    await expect(eddie.locator('[data-variants-state]')).toHaveCount(0)
    await expectNoSeriousViolations(eddie)
    await openDocument(vic, team, target, 'requirements')
    await expect(bar(vic)).toHaveCount(0)
  })

  await test.step('with the keyboard alone: a list, two variants, and what is wrong with them', async () => {
    await eddie.locator('[data-variants-dimension-add]').focus()
    await eddie.keyboard.press('Enter')
    await expect(eddie.locator('[data-variants-focus^="d"]:focus')).toHaveCount(1)
    await eddie.keyboard.type('Country')
    await eddie.locator('[data-variants-row-add]').focus()
    if ((await eddie.locator('[data-variants-row]').count()) === 0) await eddie.keyboard.press('Enter')
    await code(eddie, 0).fill('DE')
    await eddie.keyboard.press('Tab')
    await eddie.keyboard.type(COUNTRIES[0]!.name)
    await eddie.locator('[data-variants-row-add]').press('Enter')
    await expect(code(eddie, 1)).toBeFocused()
    await eddie.keyboard.type('de')
    await eddie.keyboard.press('Enter')
    // the same code twice, and no name: nothing is saved, and the first of them has the focus
    await expect(eddie.locator('[data-variants-fault]')).toHaveCount(2)
    await expect(code(eddie, 1)).toBeFocused()
    await code(eddie, 1).fill('nicht')
    await eddie.keyboard.press('Enter')
    await expect(eddie.locator('[data-variants-fault]').first()).toHaveText(en('specs.variants.form.codeWord', { code: 'nicht' }))
    await code(eddie, 1).fill('AT')
    await name(eddie, 1).fill('Austria')
    await save(eddie).dblclick()
    await expect(eddie.locator('[data-variants-saved="true"]')).toBeVisible()
    await reloadShown(eddie, team, eddie.locator('[data-variants-settings="ready"]'))
    await expect(code(eddie, 1)).toHaveValue('AT')
    await expect(name(eddie, 0)).toHaveValue(COUNTRIES[0]!.name)
    await expect(eddie.locator('[data-variants-state-of]')).toHaveCount(2)
    await expectNoSeriousViolations(eddie)
  })

  await test.step('two people at once: the second is told, and both changes are kept', async () => {
    await openSettings(mia, team, target)
    await mia.locator('[data-variants-row-add]').click()
    await code(mia, 2).fill('FR')
    await name(mia, 2).fill('France')
    await eddie.locator('[data-variants-row-add]').click()
    await code(eddie, 2).fill('CH')
    await name(eddie, 2).fill('Switzerland')
    await save(eddie).click()
    await expect(eddie.locator('[data-variants-saved="true"]')).toBeVisible()
    await save(mia).click()
    await expect(mia.locator('[data-variants-problem]')).toContainText(en('specs.variants.errors.stale'))
    await expect(mia.locator('[data-variants-code]')).toHaveCount(4)
    await save(mia).click()
    await expect(mia.locator('[data-variants-saved="true"]')).toBeVisible()
    const { dimensions } = await clientOf(team).call('specs.variants.get', { params: params(team, target) })
    expect(dimensions[0]!.variants.map((v) => v.code).sort()).toEqual(['AT', 'CH', 'DE', 'FR'])
  })

  await test.step('a removed variant is asked for first; the text stays', async () => {
    await reloadShown(mia, team, mia.locator('[data-variants-settings="ready"]'))
    const at = await mia.locator('[data-variants-code]').evaluateAll((all) => all.map((input) => (input as HTMLInputElement).value).indexOf('FR'))
    await mia.locator('[data-variants-row]').nth(at).getByRole('button').click()
    await save(mia).click()
    const ask = mia.locator('dialog[open]')
    await expect(ask).toContainText(en('specs.variants.gone.body'))
    await mia.keyboard.press('Escape')
    await expect(ask).toHaveCount(0)
    expect((await clientOf(team).call('specs.variants.get', { params: params(team, target) })).dimensions[0]!.variants).toHaveLength(4)
    await mia.locator('[data-variants-discard]').click()
    await expect(mia.locator('[data-variants-code]')).toHaveCount(4)
  })

  await test.step('a Viewer reads the list and has no field; somebody of another organisation finds nothing', async () => {
    await openSettings(vic, team, target)
    await expect(vic.locator('[data-variants-list]')).toContainText(COUNTRIES[0]!.name)
    await expect(vic.locator('[data-variants-settings] input')).toHaveCount(0)
    await expect(vic.locator('[data-variants-save]')).toHaveCount(0)
    await expect(vic.locator('[data-variants-copies]')).toHaveCount(0)
    const { request: outsider } = await signedInRequestContext('owner@globex.test')
    try {
      const at = `${stack.web}/api/v1/orgs/${team.orgId}/spec-projects/${target.project.id}/variants`
      for (const address of [at, `${at}/state`]) expect((await outsider.get(address)).status()).toBe(404)
    } finally {
      await outsider.dispose()
    }
  })

  await test.step('at 320 px everything fits', async () => {
    await mia.setViewportSize({ width: 320, height: 700 })
    await reloadShown(mia, team, mia.locator('[data-variants-settings="ready"]'))
    await expectNoOverflow(mia)
    await expectNoSeriousViolations(mia)
  })
})

test('four countries, 100 rules, 10 different: each text is right, on the page and as a file, and a common rule changes for all at once', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  const [eddie, vic] = [team.people[EDDIE]!.page, team.people[VIC]!.page]
  const target = await shop(team, { [EDDIE]: 'editor', [VIC]: 'viewer' }, HUNDRED)
  const documentId = target.documents.requirements!

  await openDocument(vic, team, target, 'requirements')
  await expect(showFor(vic)).toHaveValue('')
  for (const { code, name } of COUNTRIES) {
    await test.step(code, async () => {
      await showFor(vic).selectOption(code)
      await expect(stage(vic)).toBeVisible()
      await expect(vic.locator('[data-variant-banner]')).toContainText(name)
      await expect(vic.locator('[data-variant-left]')).toHaveAttribute('data-variant-left', String(EXPECTED[code]!.without.length))
      await expect.poll(() => shownRules(vic)).toEqual(rulesOf(code))
      expect(await shownText(vic)).not.toMatch(/_?Variants:|Value:|\{/)
      const file = await savedFile(vic, () => vic.locator('[data-variant-download]').click())
      expect(file.name).toBe(`dark-mode-toggle-requirements-${code.toLowerCase()}.md`)
      expect([...file.text.matchAll(/^\d+[.)] (.*)$/gm)].map((m) => m[1])).toEqual(rulesOf(code))
    })
  }
  await expectNoSeriousViolations(vic)

  await test.step('the text looks as the whole one does: its headings, and the numbers of its criteria', async () => {
    const look = (area: string) =>
      vic.evaluate((selector) => {
        const style = (part: string) => getComputedStyle(document.querySelector(`${selector} ${part}`)!)
        return { heading: [style('h3').fontSize, style('h3').fontWeight], list: style('ol').listStyleType, box: getComputedStyle(document.querySelector(selector)!).padding }
      }, area)
    const shown = await look('[data-variant-text]')
    expect(shown).toEqual(await look('[data-spec-editor-content]'))
    expect(shown.list).toBe('decimal')
  })

  await test.step('the address keeps the choice: a reload, back to the whole text, and Back', async () => {
    await expect(vic).toHaveURL(/[?&]variant=CH/)
    await reloadShown(vic, team, stage(vic))
    await expect.poll(() => shownRules(vic)).toEqual(rulesOf('CH'))
    await vic.locator('[data-variant-back]').click()
    await expect(stage(vic)).toHaveCount(0)
    expect(await documentText(vic)).toContain('{Days to return}')
    await vic.goBack()
    await expect(stage(vic)).toBeVisible()
  })

  await test.step('somebody changes a common rule: it is in every text, the open one too', async () => {
    await openDocument(eddie, team, target, 'requirements')
    await caretAtEndOf(eddie, 'keep promise 7 for everybody')
    await eddie.keyboard.type(' and always')
    await expect.poll(() => shownRules(vic)).toContain('THE shop SHALL keep promise 7 for everybody and always')
    await untilStored(team, documentId, (md) => md.includes('promise 7 for everybody and always'), 'the changed rule')
    for (const { code } of COUNTRIES) {
      const answer = await team.owner.request.get(`${stack.web}/api/v1/orgs/${team.orgId}/documents/${documentId}/markdown?variant=${code}`)
      expect(await answer.text()).toContain('THE shop SHALL keep promise 7 for everybody and always')
    }
  })

  await test.step('a new country without a value: the text says it in its place, and the checks have it as an error', async () => {
    await putList(team, target, [{ name: 'Country', variants: [...COUNTRIES, { code: 'IT', name: 'Italy' }] }])
    await reloadShown(vic, team, stage(vic))
    await showFor(vic).selectOption('IT')
    await expect(vic.locator('[data-variant-missing]')).toHaveAttribute('data-variant-missing', '1')
    await expect.poll(() => shownText(vic)).toContain('[Tax: no value for IT]')
    await openSettings(eddie, team, target)
    await expect(eddie.locator('[data-variants-state-of="IT"] [data-state-missing]')).toHaveAttribute('data-state-missing', '1')
    await expect(eddie.locator('[data-variants-state-of="DE"] [data-state-missing]')).toHaveAttribute('data-state-missing', '0')
    await expect(eddie.locator('[data-variants-document]')).toHaveCount(1)
  })
})

test('a number becomes a value, the value is changed, and in Suggesting it is a suggestion', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  const [eddie, vic] = [team.people[EDDIE]!.page, team.people[VIC]!.page]
  const target = await shop(team, { [EDDIE]: 'editor', [VIC]: 'viewer' }, RETURNS)
  const documentId = target.documents.requirements!
  const rule = dialog(eddie, 'rule-variants')
  const stored = (check: string[], what: string) => untilStored(team, documentId, (md) => check.every((line) => md.includes(line)), what)

  await openDocument(eddie, team, target, 'requirements')
  await test.step('14 becomes "Days to return" with another value for Germany', async () => {
    await caretAtEndOf(eddie, 'within 14 days')
    await runDocumentAction(eddie, ACTION)
    await expect(rule.locator('[data-variant-rule]')).toContainText('1.1')
    await expectNoSeriousViolations(eddie)
    await rule.locator('[data-variant-place="14"]').click()
    await expect(rule.locator('[data-variant-name]')).toBeFocused()
    // nothing said yet: the name is asked for, and the focus is there
    await rule.locator('[data-variant-rule-save]').click()
    await expect(rule.locator('[data-variant-fault]').first()).toBeVisible()
    await expect(rule.locator('[data-variant-name]')).toBeFocused()
    await rule.locator('[data-variant-name]').fill('Days to return')
    await expect(rule.locator('[data-variant-base]')).toHaveValue('14')
    if ((await rule.locator('[data-variant-row]').count()) === 0) await rule.locator('[data-variant-row-add]').click()
    await rule.locator('[data-variant-row] select').first().selectOption('DE')
    await rule.locator('[data-variant-row-value]').first().fill('30')
    await rule.locator('[data-variant-rule-save]').click()
    await expect(rule).toHaveCount(0)
    await stored(['within {Days to return} days THEN THE shop SHALL refund them', '_Value: Days to return: 14; DE: 30_'], 'the value')
  })

  await test.step('the value is edited, and the rule is for all but Switzerland', async () => {
    await caretAtEndOf(eddie, 'goods back within')
    await runDocumentAction(eddie, ACTION)
    await expect(rule.locator('[data-variant-value="Days to return"]')).toBeVisible()
    await rule.locator('[data-variant-row-value]').first().fill('60')
    await rule.locator('[data-variant-kind="not"]').check()
    // "not for some" and nobody ticked
    await rule.locator('[data-variant-rule-save]').click()
    await expect(rule.locator('[data-variant-mark-empty]')).toBeVisible()
    await rule.locator('[data-variant-box="CH"]').check()
    await rule.locator('[data-variant-rule-save]').click()
    await expect(rule).toHaveCount(0)
    await stored(['_Value: Days to return: 14; DE: 60_', '_Variants: not CH_'], 'the changed value')
    await showFor(eddie).selectOption('DE')
    await expect.poll(() => shownText(eddie)).toContain('within 60 days')
    await showFor(eddie).selectOption('CH')
    await expect.poll(() => shownText(eddie)).not.toContain('refund them')
    // to change something, it is the whole text again
    await eddie.locator('[data-variant-back]').click()
    await expect(editorContent(eddie)).toBeVisible()
  })

  await test.step('typed below a rule with Shift and Enter, it counts as well, and the dialog has it', async () => {
    await caretAtEndOf(eddie, 'SHALL send a receipt')
    await eddie.keyboard.press('Shift+Enter')
    await eddie.keyboard.press('ControlOrMeta+i')
    await eddie.keyboard.type('Variants: FR')
    await stored(['_Variants: FR_'], 'the typed line')
    await showFor(eddie).selectOption('DE')
    await expect.poll(() => shownText(eddie)).not.toContain('SHALL send a receipt')
    await showFor(eddie).selectOption('FR')
    await expect.poll(() => shownText(eddie)).toMatch(/SHALL send a receipt\s*$/)
    await eddie.locator('[data-variant-back]').click()
    await caretAtEndOf(eddie, 'SHALL send a receipt')
    await runDocumentAction(eddie, ACTION)
    await expect(rule.locator('[data-variant-box="FR"]')).toBeChecked()
    await rule.locator('[data-variant-kind="all"]').check()
    await rule.locator('[data-variant-rule-save]').click()
    await expect(rule).toHaveCount(0)
    await untilStored(team, documentId, (md) => md.includes('SHALL send a receipt') && !md.includes('FR_'), 'the typed line is gone')
  })

  await test.step('in Suggesting: nothing changes until it is accepted', async () => {
    const before = await storedMarkdown(team, documentId)
    await eddie.locator('[data-editor-mode]').click()
    await chooseMode(eddie, 'suggesting')
    await expect(eddie.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'suggesting')
    await caretAtEndOf(eddie, 'the parcel is large')
    await runDocumentAction(eddie, ACTION)
    await rule.locator('[data-variant-kind="only"]').check()
    await rule.locator('[data-variant-box="DE"]').check()
    await rule.locator('[data-variant-box="AT"]').check()
    await expect(rule.locator('[data-variant-rule-save]')).toHaveText(en('specs.variants.rule.suggest'))
    await rule.locator('[data-variant-rule-save]').click()
    await expect(rule).toHaveCount(0)
    const list = () => clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })
    await expect.poll(async () => (await list()).items.length).toBe(1)
    expect(await storedMarkdown(team, documentId)).toBe(before)
    // the same rule again: it has a suggestion that waits
    await caretAtEndOf(eddie, 'the parcel is large')
    await runDocumentAction(eddie, ACTION)
    await expect(rule.locator('[data-variant-rule-state="waiting"]')).toBeVisible()
    await eddie.keyboard.press('Escape')
    await expect(rule).toHaveCount(0)
    const [suggestion] = (await list()).items
    await clientOf(team).call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: suggestion!.id } })
    await stored(['THE shop SHALL collect it\n', '_Variants: DE, AT_'], 'the accepted suggestion')
  })

  await test.step('in an approved document it is a suggestion too', async () => {
    await lockDocument(team, documentId, 'approved')
    await openDocument(eddie, team, target, 'requirements')
    await expect(eddie.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'suggesting')
    const before = await storedMarkdown(team, documentId)
    await caretAtEndOf(eddie, 'SHALL send a receipt')
    await runDocumentAction(eddie, ACTION)
    await rule.locator('[data-variant-kind="not"]').check()
    await rule.locator('[data-variant-box="CH"]').check()
    await rule.locator('[data-variant-rule-save]').click()
    await expect(rule).toHaveCount(0)
    // its marks came back from the server
    await expect(editorContent(eddie).locator('li', { hasText: 'SHALL send a receipt' }).getByText('Variants: not CH')).toBeVisible()
    expect(await storedMarkdown(team, documentId)).toBe(before)
    const { items } = await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })
    expect(items.map((s) => [s.source, s.afterText.trim()])).toEqual([['person', 'Variants: not CH']])
    await lockDocument(team, documentId, 'none')
    await clientOf(team).call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: items[0]!.id } })
    await stored(['THE shop SHALL send a receipt', '_Variants: not CH_'], 'the accepted suggestion of the approved document')
  })

  await test.step('a list whose rules have marks begins where every other list does', async () => {
    await seedDocument(team, target.documents.design!, '# Design: Returns\n\n## Rules\n\n- The shop refunds goods\n- The shop sends a receipt\n\nOnly here:\n\n- The shop collects large parcels\n  _Variants: DE_\n')
    await openDocument(eddie, team, target, 'design')
    const startOf = (words: string) =>
      editorContent(eddie).getByText(words).evaluate((el) => {
        const range = document.createRange()
        range.selectNodeContents(el)
        return range.getBoundingClientRect().left
      })
    expect(Math.abs((await startOf('The shop collects large parcels')) - (await startOf('The shop refunds goods')))).toBeLessThan(2)
  })

  await test.step('a Viewer has no button; at 320 px the dialog fits', async () => {
    await openDocument(vic, team, target, 'requirements')
    await expect(bar(vic)).toBeVisible()
    await expectNoDocumentAction(vic, ACTION)
    await eddie.setViewportSize({ width: 320, height: 700 })
    await openDocument(eddie, team, target, 'requirements')
    await caretAtEndOf(eddie, 'goods back within')
    await runDocumentAction(eddie, ACTION)
    await expect(rule.locator('[data-variant-value="Days to return"]')).toBeVisible()
    await expectNoOverflow(eddie)
    await expectNoSeriousViolations(eddie)
    await eddie.keyboard.press('Escape')
    await showFor(eddie).selectOption('DE')
    await expect(stage(eddie)).toBeVisible()
    await expectNoOverflow(eddie)
  })
})

test('a test case for one country, a run for another, and a result for each', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const { page: eddie } = team.people[EDDIE]!
  const target = await shop(team, { [EDDIE]: 'editor' }, RETURNS)
  const tests = `${specsPaths.project(team.orgSlug, target.project.key)}/tests`
  const steps = [{ action: 'Open the shop', expected: 'It opens' }]
  for (const title of ['Money back', 'Only in Germany']) await clientOf(team).call('specs.testCases.create', { params: params(team, target), body: { title, steps, status: 'active' } })
  const results = () => eddie.locator('[data-case-variant]').evaluateAll((all) => Object.fromEntries(all.map((el) => [el.getAttribute('data-case-variant'), el.getAttribute('data-case-variant-result')])))

  await test.step('the second case is only for Germany', async () => {
    await openShown(eddie, team, `${tests}/cases/2`, eddie.locator('[data-case-variants="all"]'))
    await eddie.locator('[data-case-edit="variants"]').click()
    await eddie.locator('[data-variant-kind="only"]').check()
    await eddie.locator('[data-case-save="variants"]').click()
    await expect(eddie.locator('[data-variant-mark-empty]')).toBeVisible()
    await eddie.locator('[data-variant-box="DE"]').check()
    await eddie.locator('[data-case-save="variants"]').click()
    await expect(eddie.locator('[data-case-variants="only"]')).toBeVisible()
    await expect(eddie.locator('[data-case-variants-for]')).toContainText(COUNTRIES[0]!.name)
    expect(Object.keys(await results())).toEqual(['DE'])
    await expectNoSeriousViolations(eddie)
  })

  await test.step('the list has a filter for a country', async () => {
    await openShown(eddie, team, `${tests}?variant=AT`, eddie.locator('[data-case-row]').first())
    await expect(eddie.locator('[data-case-row]')).toHaveCount(1)
    await expect(eddie.locator('[data-case-row]')).toContainText('Money back')
  })

  await test.step('another country in the dialog takes back what was ticked for the one before', async () => {
    await openShown(eddie, team, `${tests}/runs`, eddie.locator('[data-new-run-open]'))
    await eddie.locator('[data-new-run-open]').click()
    const form = dialog(eddie, 'new-test-run')
    const country = form.locator('[data-run-variant-choice] select')
    await country.selectOption('AT')
    await expect(form.locator('[data-picker-case]')).toHaveCount(1)
    await form.locator('[data-picker-select-all]').click()
    await expect(form.locator('[data-picker-note]')).toBeVisible()
    await expect(form.locator('[data-picker-selected]')).toHaveAttribute('data-picker-selected', '1')
    await country.selectOption('DE')
    await expect(form.locator('[data-picker-case]')).toHaveCount(2)
    await expect(form.locator('[data-picker-selected]')).toHaveAttribute('data-picker-selected', '0')
    await expect(form.locator('[data-picker-note]')).toHaveCount(0)

    // while **Select all** still reads the cases of one country, no other can be chosen
    let answer = () => {}
    const held = new Promise<void>((resolve) => { answer = resolve })
    const readsAll = (url: URL) => url.pathname.endsWith('/test-cases') && url.searchParams.get('status') === 'active'
    await eddie.route(readsAll, async (route) => {
      await held
      await route.continue()
    })
    await form.locator('[data-picker-select-all]').click()
    await expect(country).toBeDisabled()
    answer()
    await expect(form.locator('[data-picker-selected]')).toHaveAttribute('data-picker-selected', '2')
    await eddie.unroute(readsAll)
    await country.selectOption('AT')
    await expect(form.locator('[data-picker-case]')).toHaveCount(1)
    await expect(form.locator('[data-picker-selected]')).toHaveAttribute('data-picker-selected', '0')
    await expect(form.locator('[data-picker-note]')).toHaveCount(0)
    await eddie.keyboard.press('Escape')
  })

  const run = async (code: string, result: 'pass' | 'fail', count: number) => {
    await openShown(eddie, team, `${tests}/runs`, eddie.locator('[data-new-run-open]'))
    await eddie.locator('[data-new-run-open]').click()
    const form = dialog(eddie, 'new-test-run')
    await form.locator('[data-run-name-input]').fill(`Release for ${code}`)
    await form.locator('[data-run-variant-choice] select').selectOption(code)
    await expect(form.locator('[data-picker-case]')).toHaveCount(count)
    await form.locator('[data-picker-select-all]').click()
    await form.locator('[data-create-run]').dblclick()
    await expect(eddie.locator(`[data-run-variant="${code}"]`)).toBeVisible()
    await expect(eddie.locator('[data-execution-row]')).toHaveCount(count)
    const runId = /\/runs\/([0-9a-f-]+)/.exec(eddie.url())![1]!
    await clientOf(team).call('specs.testRuns.start', { params: { orgId: team.orgId, runId } })
    const { items } = await clientOf(team).call('specs.testRuns.executions', { params: { orgId: team.orgId, runId }, query: {} })
    for (const e of items) await clientOf(team).call('specs.testExecutions.update', { params: { orgId: team.orgId, executionId: e.id }, body: { version: e.version, result, ...(result === 'fail' ? { comment: 'No refund.' } : {}) } })
  }

  await test.step('a run for Austria has one case and one for Germany two; each has its own result', async () => {
    await run('AT', 'fail', 1)
    await run('DE', 'pass', 2)
    await openShown(eddie, team, `${tests}/cases/1`, eddie.locator('[data-case-variant]').first())
    expect(await results()).toEqual({ DE: 'pass', AT: 'fail', FR: 'untested', CH: 'untested' })
    await openSettings(eddie, team, target)
    await expect(eddie.locator('[data-variants-state-of="DE"] [data-state-tests]')).toHaveAttribute('data-state-tests', '2/2')
    await expect(eddie.locator('[data-variants-state-of="AT"] [data-state-tests]')).toHaveAttribute('data-state-tests', '0/1')
  })
})

test('a Commenter reads each text and the list; guests read the common text, and nothing they ask for is refused', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: MIA, orgRole: 'editor' }])
  const mia = team.people[MIA]!.page
  const target = await shop(team, { [MIA]: 'commenter' }, RETURNS.replace('SHALL collect it\n', 'SHALL collect it\n   _Variants: DE_\n'))
  const documentId = target.documents.requirements!

  await test.step('the Commenter chooses a variant and reads the list, and changes neither', async () => {
    await openDocument(mia, team, target, 'requirements')
    await expect(mia.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'suggesting')
    await expectNoDocumentAction(mia, ACTION)
    await showFor(mia).selectOption('FR')
    await expect.poll(() => shownText(mia)).not.toContain('SHALL collect it')
    await openSettings(mia, team, target)
    await expect(mia.locator('[data-variants-state-of="DE"]')).toBeVisible()
    await expect(mia.locator('[data-variants-settings] input')).toHaveCount(0)
    await expect(mia.locator('[data-variants-save]')).toHaveCount(0)
  })

  /** The document as a guest has it: the whole text with its lines, and no choice of a variant. */
  const common = async (page: Page) => {
    await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
    await expect(editorContent(page)).toContainText('SHALL collect it')
    expect(await documentText(page)).toMatch(/Variants:? ?DE/)
    await expect(bar(page)).toHaveCount(0)
    await expectNoDocumentAction(page, ACTION)
  }

  await test.step('a guest of one document', async () => {
    const guest = await letIn(browser, team.owner.page, team.org, target.project.id, documentId, { role: 'commenter' })
    await common(guest.page)
    await guest.page.goto(`${guest.page.url()}?variant=DE`)
    await common(guest.page)
    expect(guest.refused).toEqual([])
  })

  await test.step('a guest Editor of the whole project', async () => {
    const email = newAddress('ada')
    const endsOn = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10)
    const invited = await clientOf(team).call('specs.guests.invite', { params: params(team, target), body: { email, wholeProject: true, role: 'editor', endsOn } })
    if (invited.result !== 'invited') throw new Error(`${email} was a guest already`)
    const guest = await newGuest(browser, email)
    await signInNew(guest.page, email, '/account')
    await guest.page.goto(invited.acceptUrl)
    signedInNow(guest)
    await guest.page.locator('[data-guest-open]').click()
    await expect(guest.page.locator('[data-guest-open]')).toHaveCount(0)
    await guest.page.goto(`${specsPaths.spec(team.orgSlug, target.project.key, target.spec.slug, 'requirements')}?variant=DE`)
    await common(guest.page)
    await guest.page.goto(`${specsPaths.project(team.orgSlug, target.project.key)}/tests`)
    await expect(guest.page.locator('main h1').first()).toBeVisible()
    await expect(guest.page.locator('main [role="status"]').filter({ hasText: /^Loading/ })).toHaveCount(0, { timeout: 30_000 })
    expect(guest.refused).toEqual([])
  })
})

test('a project without variants, and one while the switch is off, look as before', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const { page: eddie } = team.people[EDDIE]!
  const marked = RETURNS.replace('SHALL collect it\n', 'SHALL collect it\n   _Variants: DE_\n')
  const target = await shop(team, { [EDDIE]: 'editor' }, marked, [])
  const documentId = target.documents.requirements!
  const nothing = async () => {
    await openDocument(eddie, team, target, 'requirements')
    await expect(bar(eddie)).toHaveCount(0)
    await expectNoDocumentAction(eddie, ACTION)
    // the marks are text, and the file is what was written, byte for byte
    expect(await documentText(eddie)).toMatch(/Variants:? ?DE/)
    expect(await storedMarkdown(team, documentId)).toBe(marked)
    // an address with a variant is an address without one
    await openDocument(eddie, team, target, 'requirements', '?variant=DE')
    await expect(stage(eddie)).toHaveCount(0)
    await expect(editorContent(eddie)).toBeVisible()
  }

  await test.step('no list', nothing)
  await test.step('the switch is off', async () => {
    await putList(team, target, [COUNTRY])
    await openDocument(eddie, team, target, 'requirements')
    await expect(bar(eddie)).toBeVisible()
    await setFlag('specs.variants', '--deny-org', team.orgSlug)
    try {
      await expect.poll(async () => (await clientOf(team).call('specs.variants.get', { params: params(team, target) })).enabled, { timeout: 40_000 }).toBe(false)
      await nothing()
      const refused = await team.owner.request.get(`${stack.web}/api/v1/orgs/${team.orgId}/documents/${documentId}/markdown?variant=DE`)
      expect(refused.status()).toBe(403)
      await openShown(eddie, team, `${specsPaths.settings(team.orgSlug, target.project.key)}/terms`, eddie.locator('[data-settings-tab="terms"]'))
      await expect(eddie.locator('[data-settings-tab="variants"]')).toHaveCount(0)
    } finally {
      await setFlag('specs.variants', '--allow-org', team.orgSlug)
    }
    // the list is as it was
    await expect.poll(async () => (await clientOf(team).call('specs.variants.get', { params: params(team, target) })).dimensions[0]?.variants.length).toBe(4)
  })
})
