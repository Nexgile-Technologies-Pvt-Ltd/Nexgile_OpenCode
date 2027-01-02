/**
 * RUL-3 in the web app on the local stack (a fresh organisation per test, SPC-16's `specsTeam`): rules go to the people
 * who know them, who answer one after the other, and the sender sees how far they are.
 *
 * - Thirty rules by keyboard only, in one load of the page: right, a correction, "I do not know", "Not my area". The next
 *   rule is there at once; an answer is counted once the server has it, and one that was not stored comes back.
 * - The same person on a second device, 320 px wide: the same place in the queue, live.
 * - A correction is a suggestion in the person's name on the rule's line; accepted, it confirms the new wording.
 * - The code only on request, with its lines and file name. The sender's page counts while others answer.
 * - A person who left the project: what waits for them is listed, and passed on.
 * - Who sees which way to the pages; what a screen reader hears; axe; 320 px; the switch off.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signInAs } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { holds, steady } from '../support/waits.ts'
import { expectNoToolLink, openToolLink } from './support/feature-tools.ts'
import { seedDocument, storedMarkdown } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { switchOffSystem } from './support/switched-off.ts'
import { waitsAtHome, wayFromHome } from './support/waits.ts'
import { openPanel } from './support/side-panel.ts'

const EDITOR = 'editor@acme.test'
const EXPERT = 'member@acme.test'
const VIEWER = 'viewer@acme.test'
const KEY = 'ASK'

const LIMIT = 'A refund above 500 euros needs a second person.'
const HIGHER = 'A refund above 1000 euros needs a second person.'
const DAYS = 'A refund is possible for 14 days.'
const MAILS = 'A customer gets one mail for each refund.'
const REFUND = ['export function refund(cents: number, second: string | null) {', "  if (cents > 500_00 && !second) throw new Error('second_person_needed')", '  return { cents, second }', '}', ''].join('\n')

const at = (team: SpecsTeam, path: string) => `${specsPaths.project(team.orgSlug, KEY)}${path}`
const rule = (page: Page) => page.locator('[data-rule-check]')
const words = (page: Page) => page.locator('[data-rule-check-text]')
const last = (page: Page, state: string) => page.locator(`[data-rule-checks-last="${state}"]`)
const counts = (page: Page, waiting: number, answered: number) => page.locator(`[data-rule-checks-waiting="${waiting}"][data-rule-checks-answered="${answered}"]`)
const said = (page: Page) => page.locator('[data-rule-checks-said]')
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
const people = (count: number) => en(`specs.ruleChecks.send.people_${count === 1 ? 'one' : 'other'}`, { count })

/** The rule has been on the screen for the moment (`SETTLE_MS`) in which a press does nothing. */
const settled = (page: Page) => steady(() => words(page).textContent(), 320, { what: 'the rule on the screen' })

/** Presses a key about the rule with these words, as somebody who has read it: a key within the first moment does nothing. */
async function press(page: Page, text: string, key: string): Promise<void> {
  await expect(words(page)).toHaveText(text)
  await settled(page)
  await page.keyboard.press(key)
}

async function feature(team: SpecsTeam, projectId: string, name: string, title: string, prefix: string, rules: readonly string[]): Promise<string> {
  const doc = await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId }, body: { kind: 'feature', name, title } })
  await seedDocument(team, doc.id, [`# ${title}`, '', '## Requirements', '', ...rules.map((r, i) => `- REQ-${prefix}-${String(i + 1).padStart(3, '0')}: ${r}`), ''].join('\n'))
  return doc.id
}

test('RUL-3: thirty rules by keyboard without a reload; an answer counts once it is stored, and comes back when it is not; the same place on a second device; axe; 320 px', async ({ browser, specsTeam }) => {
  test.setTimeout(200_000)
  const team = await specsTeam(browser, [{ email: EXPERT, orgRole: 'editor' }])
  const { orgId } = team
  const project = await createProject(team, { name: 'Ask', key: KEY, visibility: 'private' })
  await addProjectMember(team, project.id, EXPERT, 'commenter')
  const RULES = Array.from({ length: 30 }, (_, i) => `An invoice of kind ${i + 1} is due after ${i + 10} days.`)
  const documentId = await feature(team, project.id, 'billing', 'Billing', 'BIL', RULES)
  const { page: expert, userId: expertId, consoleGuard } = team.people[EXPERT]!
  await clientOf(team).call('specs.ruleChecks.send', { params: { orgId, projectId: project.id }, body: { areas: [{ documentId, personIds: [expertId] }] } })

  // the project's home leads to the queue, also by keyboard
  await openShown(expert, team, specsPaths.project(team.orgSlug, KEY), waitsAtHome(expert, 'rule_check'))
  await expect(waitsAtHome(expert, 'rule_check')).toContainText(en('specs.project.attention.rulesWaiting_other', { count: 30 }))
  const entry = wayFromHome(expert, 'rule_check')
  await entry.focus()
  await expert.keyboard.press('Enter')
  await expect(counts(expert, 30, 0)).toBeVisible()
  await expect(rule(expert)).toBeVisible()
  await expectNoSeriousViolations(expert, { include: '[data-rule-checks]' })
  await expert.evaluate(() => Object.assign(window, { sameLoad: true }))

  // the second device: the same person, the same rule
  const context = await browser.newContext({ viewport: { width: 320, height: 640 } })
  try {
    const phone = await context.newPage()
    await signInAs(phone, EXPERT, at(team, '/checks'))
    await expect(words(phone)).toHaveText(RULES[0]!, { timeout: 20_000 })

    // the first answer is held on its way: the next rule is there, and nothing is counted yet
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    await expert.route('**/rule-checks/*/answer', async (route) => {
      await held
      await route.continue()
    })
    await press(expert, RULES[0]!, '1')
    await expect(words(expert)).toHaveText(RULES[1]!)
    await expect(words(expert)).toBeFocused()
    await expect(counts(expert, 30, 0)).toBeVisible()
    await expect(expert.locator('[data-rule-checks-sending="1"]')).toBeVisible()
    await expect(last(expert, 'confirmed')).toHaveCount(0)
    release()
    await expect(counts(expert, 29, 1)).toBeVisible()
    await expect(last(expert, 'confirmed')).toContainText(RULES[0]!)
    await expect(said(expert)).toHaveText(`${en('specs.ruleChecks.said', { answer: en('specs.ruleChecks.answers.right') })} ${en('specs.ruleChecks.left_other', { count: 29 })}`)
    await expert.unroute('**/rule-checks/*/answer')
    // the other device goes on where this one is, without a reload
    await expect(words(phone)).toHaveText(RULES[1]!, { timeout: 15_000 })
    await expect(counts(phone, 29, 1)).toBeVisible()

    // an answer that does not reach the server comes back, with what was written and why
    consoleGuard.allow(/ERR_(FAILED|INTERNET_DISCONNECTED)|Failed to load resource/)
    await expert.route('**/rule-checks/*/answer', (route) => route.abort())
    await press(expert, RULES[1]!, '2')
    await expect(expert.locator('[data-answer-right]')).toBeFocused()
    await expert.keyboard.press('ControlOrMeta+a')
    await expert.keyboard.type('An invoice of kind 2 is due after 12 days.')
    await expert.keyboard.press('Enter')
    await expect(expert.locator('[data-rule-check-returned]')).toBeVisible({ timeout: 20_000 })
    await expect(words(expert)).toHaveText(RULES[1]!)
    await expect(expert.locator('[data-answer-right]')).toHaveValue('An invoice of kind 2 is due after 12 days.')
    await expect(counts(expert, 29, 1)).toBeVisible()
    await expectNoSeriousViolations(expert, { include: '[data-rule-checks]' })
    // a look at what was answered takes nothing away that was begun
    await expert.locator('[data-answer-right]').fill('An invoice of kind 2 is due after 12 days, or')
    await expert.locator('[data-rule-checks-show="answered"]').click()
    await expect(expert.locator('[data-rule-answers]')).toBeVisible()
    await expert.locator('[data-rule-checks-show="waiting"]').click()
    await expect(words(expert)).toHaveText(RULES[1]!)
    await expect(expert.locator('[data-answer-right]')).toHaveValue('An invoice of kind 2 is due after 12 days, or')
    await expert.locator('[data-answer-right]').fill('An invoice of kind 2 is due after 12 days.')
    await expert.unroute('**/rule-checks/*/answer')
    await expert.locator('[data-answer-right]').focus()
    await expert.keyboard.press('Enter')
    await expect(last(expert, 'corrected')).toContainText('An invoice of kind 2 is due after 12 days.')

    // the rest, one key each; now and then another answer, each by keyboard
    for (let i = 2; i < 30; i++) {
      if (i === 4) {
        // somebody changed the words while the answer was on its way: it is not stored, and the rule is to be read again
        await expert.route('**/rule-checks/*/answer', (route) => route.continue({ postData: JSON.stringify({ answer: 'right', text: 'An invoice of kind 5 was due.' }) }))
        await press(expert, RULES[i]!, '1')
        await expect(expert.locator('[data-rule-check-returned]')).toContainText(en('specs.ruleChecks.errors.reworded'))
        await expert.unroute('**/rule-checks/*/answer')
        await press(expert, RULES[i]!, '1')
      } else if (i === 25) {
        // a key pressed twice is one answer: the second press is not about the rule that came
        await press(expert, RULES[i]!, '1')
        await expert.keyboard.press('1')
        await expect(words(expert)).toHaveText(RULES[i + 1]!)
      } else if (i === 9) {
        await press(expert, RULES[i]!, '3')
      } else if (i === 14) {
        // who knows is not known: Tab goes from the field to the buttons
        await press(expert, RULES[i]!, '4')
        await expect(expert.locator('[data-answer-form="not_mine"] input')).toBeFocused()
        await expert.keyboard.press('Tab')
        await expert.keyboard.press('Tab')
        await expect(expert.locator('[data-answer-nobody]')).toBeFocused()
        await expert.keyboard.press('Enter')
      } else if (i === 20) {
        // opened by mistake: Escape closes the form, the rule still waits
        await press(expert, RULES[i]!, '2')
        await expect(expert.locator('[data-answer-right]')).toBeFocused()
        await expert.keyboard.press('Escape')
        await expect(expert.locator('[data-answer="wrong"]')).toBeFocused()
        await press(expert, RULES[i]!, '1')
      } else await press(expert, RULES[i]!, '1')
    }
    await expect(counts(expert, 0, 30)).toBeVisible()
    await expect(expert.locator('[data-rule-checks-empty="done"] h2')).toBeFocused()
    expect(await expert.evaluate(() => (window as { sameLoad?: boolean }).sameLoad)).toBe(true)
    const mine = await clientOf(team, expert).call('specs.ruleChecks.mine', { params: { orgId, projectId: project.id }, query: { show: 'answered', limit: 100 } })
    expect(mine.counts).toEqual({ waiting: 0, answered: 30 })
    expect(mine.items.map((i) => i.answer!.state).sort()).toEqual([...Array.from({ length: 27 }, () => 'confirmed'), 'corrected', 'not_mine', 'unknown'].sort())

    // the phone is done too; there the person changes an answer, by touch
    await expect(phone.locator('[data-rule-checks-empty="done"]')).toBeVisible({ timeout: 15_000 })
    await phone.locator('[data-rule-checks-see-answers]').click()
    await expect(phone.locator('[data-rule-answers="30"]')).toBeVisible()
    expect(await sideways(phone)).toBeLessThanOrEqual(0)
    await phone.locator('[data-rule-answer-state="unknown"] [data-rule-answer-change]').click()
    await expect(words(phone)).toHaveText(RULES[9]!)
    await expect(phone.locator('[data-rule-check-earlier="unknown"]')).toBeVisible()
    expect(await sideways(phone)).toBeLessThanOrEqual(0)
    await expectNoSeriousViolations(phone, { include: '[data-rule-checks]' })
    await settled(phone)
    await phone.locator('[data-answer="right"]').click()
    await expect(last(phone, 'confirmed')).toContainText(RULES[9]!)
    await phone.locator('[data-rule-checks-show="answered"]').click()
    await expect(phone.locator('[data-rule-answer-state="unknown"]')).toHaveCount(0)
    await phone.reload()
    await expect(phone.locator('[data-rule-answers="30"]')).toBeVisible({ timeout: 20_000 })
    await phone.locator('[data-rule-answer-state="corrected"] [data-rule-answer-change]').click()
    await settled(phone)
    await phone.locator('[data-answer="wrong"]').click()
    await expect(phone.locator('[data-answer-form="wrong"]')).toBeVisible()
    expect(await sideways(phone)).toBeLessThanOrEqual(0)
    await phone.locator('[data-answer-cancel]').click()
    await phone.locator('[data-rule-check-keep]').click()
    await expect(phone.locator('[data-rule-checks-empty="done"]')).toBeVisible()
  } finally {
    await context.close()
  }
})

test('RUL-3: sent by feature; the code on request; a correction is a suggestion that confirms the new wording; "not my area" goes on; the sender’s page counts meanwhile; axe; 320 px', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(200_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: EXPERT, orgRole: 'editor' }])
  const { orgId } = team
  const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['billing-demo'] })
  const repo = repositories[0]!
  await fakeGithub.pushCommit(repo.fullName, { 'src/refunds/refund.ts': REFUND }, 'Refunds')
  const project = await createProject(team, { name: 'Ask', key: KEY, visibility: 'private' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, EXPERT, 'commenter')
  await clientOf(team).call('specs.repositories.connect', { params: { orgId, projectId: project.id }, body: { gitRepositoryId: repo.id } })
  const refunds = await feature(team, project.id, 'refunds', 'Refunds', 'REF', [LIMIT, DAYS, MAILS])
  await feature(team, project.id, 'billing', 'Billing', 'BIL', ['An invoice is due after 30 days.', 'An invoice has a number.'])
  await clientOf(team).call('specs.sources.create', { params: { orgId, documentId: refunds }, body: { anchor: 'REQ-REF-001', target: { kind: 'code', path: 'src/refunds/refund.ts', lineFrom: 2, lineTo: 2, quote: REFUND.split('\n')[1]!, part: 'the limit' } } }, { idempotencyKey: randomUUID() })
  const { page: editor, userId: editorId } = team.people[EDITOR]!
  const { page: expert, userId: expertId } = team.people[EXPERT]!

  // the Editor sends every rule: the refunds to the expert, the rest to themselves
  await openShown(editor, team, at(team, '/checks/progress'), editor.locator('[data-check-progress-empty]'))
  await editor.locator('[data-send-checks]').click()
  await expect(editor.locator('[data-send-areas="2"]')).toBeVisible()
  await expect(editor.locator('[data-send-submit]')).toBeDisabled()
  await editor.locator('[data-send-state="read"]').check()
  await editor.locator('[data-send-area=""] select').selectOption(editorId)
  await editor.locator(`[data-send-area="${refunds}"] select`).selectOption(expertId)
  await expectNoSeriousViolations(editor, { include: '[data-settings-dialog]' })
  // two must agree: a second person is missing for both, and nothing is sent
  await editor.locator('[data-send-needed]').check()
  await editor.locator('[data-send-submit]').click()
  await expect(editor.locator('[data-send-short]')).toHaveText(en('specs.ruleChecks.send.short', { features: 'Refunds, Billing' }))
  await editor.locator('[data-send-needed]').uncheck()
  await expect(editor.locator('[data-send-short]')).toHaveCount(0)
  await expect(editor.locator('[data-send-submit]')).toHaveText(en('specs.ruleChecks.send.submit_other', { rules: '5', people: people(2) }))
  await editor.locator('[data-send-submit]').click()
  await expect(editor.locator('[data-checks-sent="5"]')).toHaveText(en('specs.ruleChecks.sent.rules_other', { count: 5, people: people(2) }))
  await editor.keyboard.press('Escape')
  await expect(editor.locator('[data-check-progress="5"][data-check-progress-confirmed="0"][data-check-progress-waiting="5"]')).toBeVisible()

  // the expert: only theirs, and the code when they ask for it
  await openShown(expert, team, at(team, '/checks'), rule(expert))
  await expect(counts(expert, 3, 0)).toBeVisible()
  await expect(expert.locator('[data-rule-code-place]')).toHaveCount(0)
  await expect(expert.getByText('second_person_needed')).toHaveCount(0)
  await expert.locator('[data-rule-code-toggle]').click()
  const place = expert.locator('[data-rule-code-place="src/refunds/refund.ts"]')
  await expect(place).toContainText('src/refunds/refund.ts')
  await expect(place).toContainText("if (cents > 500_00 && !second) throw new Error('second_person_needed')")
  await expect(place).toContainText('line 2')
  await expectNoSeriousViolations(expert, { include: '[data-rule-checks]' })
  // somebody changes the line while it is open: the page says so and shows the new one, without a reload, and the old one once it is back
  const pushed = async (text: string, message: string) => {
    await fakeGithub.pushCommit(repo.fullName, { 'src/refunds/refund.ts': text }, message)
    expect((await fakeGithub.sendWebhook('push', undefined, { repo: repo.fullName })).status).toBeLessThan(300)
  }
  await pushed(REFUND.replace('500_00', '700_00'), 'More without a second person')
  await expect(place).toContainText('if (cents > 700_00 && !second)', { timeout: 30_000 })
  await expect(expert.locator('[data-rule-check-changed]')).toHaveText(en('specs.ruleChecks.card.changedCode'))
  await pushed(REFUND, 'Revert "More without a second person"')
  await expect(expert.locator('[data-rule-check-changed]')).toHaveCount(0, { timeout: 30_000 })
  await expect(place).not.toContainText('700_00')

  // what is right, and the software does it wrong too: the document says what it does today, so nothing is suggested
  await press(expert, LIMIT, '2')
  await expert.keyboard.press('Enter')
  await expect(expert.locator('[data-answer-problem="same"]')).toBeVisible()
  await expert.locator('[data-answer-right]').fill(HIGHER)
  await expert.locator('[data-answer-today="rule"]').check()
  await expert.locator('[data-answer-send]').click()
  await expect(last(expert, 'corrected')).toContainText(en('specs.ruleChecks.last.codeWrong'))
  await expect(last(expert, 'corrected').getByRole('link', { name: en('specs.ruleChecks.last.codePoint') })).toHaveAttribute('href', at(team, '/open-points/OP-1'))
  // the sender's page counts it, without a reload
  await expect(editor.locator('[data-check-progress-waiting="4"]')).toBeVisible({ timeout: 15_000 })
  await expect(editor.locator(`[data-progress-person="${expertId}"] [data-progress-answered="1"]`)).toBeVisible()
  await expect(editor.locator('[data-checked-rule="REQ-REF-001"]')).toContainText(HIGHER)
  await expect(editor.locator('[data-checked-rule="REQ-REF-001"] [data-checked-code-wrong]')).toBeVisible()
  await expect(editor.locator('[data-checked-rule="REQ-REF-001"] [data-checked-rule-point="1"]')).toHaveText(en('specs.ruleChecks.rules.codePoint'))
  expect((await clientOf(team).call('specs.suggestions.list', { params: { orgId, documentId: refunds }, query: { status: 'pending' } })).items).toEqual([])

  // on second thoughts only the text is wrong: a change of the words
  await expert.locator('[data-rule-checks-change]').click()
  await expect(expert.locator('[data-rule-check-earlier="corrected"]')).toBeVisible()
  await press(expert, LIMIT, '2')
  await expert.locator('[data-answer-right]').fill(HIGHER)
  await expert.locator('[data-answer-today="right"]').check()
  await expert.locator('[data-answer-send]').click()
  await expect(last(expert, 'corrected')).toContainText(en('specs.ruleChecks.last.suggested'))
  await expect(last(expert, 'corrected').getByRole('link')).toHaveCount(0)
  await expect(editor.locator('[data-checked-rule="REQ-REF-001"] [data-checked-code-wrong]')).toHaveCount(0, { timeout: 15_000 })

  // the suggestion is the expert's, on the rule's own line; accepted, the new wording is confirmed
  const owner = clientOf(team)
  const pending = (await owner.call('specs.suggestions.list', { params: { orgId, documentId: refunds }, query: { status: 'pending' } })).items
  expect(pending).toHaveLength(1)
  expect(pending[0]).toMatchObject({ authorUserId: expertId, beforeText: '500', afterText: '1000' })
  await owner.call('specs.suggestions.accept', { params: { orgId, suggestionId: pending[0]!.id }, body: {} })
  await expect.poll(() => storedMarkdown(team, refunds), { timeout: 20_000 }).toContain(`- REQ-REF-001: ${HIGHER}\n`)
  await expect(editor.locator('[data-check-progress-confirmed="1"]')).toBeVisible({ timeout: 15_000 })
  await expect(editor.locator('[data-checked-rule="REQ-REF-001"]')).toHaveAttribute('data-checked-rule-confirmed', 'true')
  await expect.poll(async () => (await owner.call('specs.featureRules.list', { params: { orgId, documentId: refunds } })).items.find((r) => r.ref === 'REQ-REF-001')?.certainty, { timeout: 15_000 }).toMatchObject({ state: 'confirmed', confirmation: { byName: 'Mia Member', current: true } })

  // somebody else knows: found by name, all by keyboard
  await press(expert, DAYS, '4')
  await expect(expert.locator('[data-answer-form="not_mine"] input')).toBeFocused()
  await expert.keyboard.type('eddie')
  await expect(expert.getByRole('option', { name: /Eddie Editor/ })).toBeVisible()
  await expert.keyboard.press('Enter')
  await expert.keyboard.press('Enter')
  await expect(last(expert, 'not_mine')).toContainText(en('specs.ruleChecks.last.passedTo', { name: 'Eddie Editor' }))
  await expect(editor.locator(`[data-progress-person="${editorId}"] [data-progress-waiting="3"]`)).toBeVisible({ timeout: 15_000 })

  await press(expert, MAILS, '3')
  await expect(expert.locator('[data-rule-checks-empty="done"]')).toBeVisible()
  await expect(editor.locator('[data-progress-attention="nobody"]')).toHaveText(en('specs.ruleChecks.overview.nobody_one', { count: 1 }), { timeout: 15_000 })
  await editor.locator('[data-progress-attention="nobody"]').click()
  await expect(editor).toHaveURL(/\?show=nobody$/)
  await expect(editor.locator('[data-checked-rules-heading]')).toBeFocused()
  await expect(editor.locator('[data-checked-rule]')).toHaveCount(1)
  await expect(editor.locator('[data-checked-rule="REQ-REF-003"]')).toBeVisible()
  await expectNoSeriousViolations(editor, { include: '[data-check-progress-page]' })
  await editor.setViewportSize({ width: 320, height: 640 })
  await expect.poll(() => sideways(editor)).toBeLessThanOrEqual(0)
  await editor.locator('[data-send-checks]').click()
  await expect(editor.locator('[data-send-areas]')).toBeVisible()
  expect(await sideways(editor)).toBeLessThanOrEqual(0)
  await editor.keyboard.press('Escape')
  await editor.setViewportSize({ width: 1280, height: 800 })

  // the Editor's own queue has it, in the order of the features, and names who passed it on
  await editor.locator('[data-progress-own]').click()
  await expect(counts(editor, 3, 0)).toBeVisible()
  await expect(words(editor)).toHaveText(DAYS)
  await expect(editor.locator('[data-rule-check-passed]')).toHaveText(en('specs.ruleChecks.card.passedBy', { name: 'Mia Member' }))

  // #2544: once the system is switched off the Editor reads who said what of every rule still, and sends and passes on nothing
  await switchOffSystem(orgId, project.id)
  await openShown(editor, team, at(team, '/checks/progress'), editor.locator('[data-checked-rule]').first())
  await expect(editor.locator('[data-checked-rule]')).toHaveCount(5)
  await expect(editor.locator('[data-checked-right]')).not.toHaveCount(0)
  await expect(editor.locator('[data-send-checks], [data-progress-pass-on], [data-progress-gone], [data-progress-own]')).toHaveCount(0)
  await expectNoSeriousViolations(editor, { include: '[data-check-progress-page]' })
  await editor.setViewportSize({ width: 320, height: 640 })
  await expect.poll(() => sideways(editor)).toBeLessThanOrEqual(0)
  await openShown(expert, team, at(team, '/checks/progress'), expert.locator('[data-closed-to-role="editors"]'))
  // a rule that waits for them is no matter of their role any more, and nobody is asked to say something of it
  await openShown(editor, team, at(team, '/checks'), editor.locator('[data-rule-check-read-only]'))
  await expect(editor.locator('[data-rule-check-read-only]')).toHaveText(en('specs.closing.note.onlyRead'))
  await expect(editor.getByText(en('specs.ruleChecks.intro'))).toHaveCount(0)
})

test('RUL-3: single rules from the Rules tab; who left is listed and their rules passed on; a Viewer reads and does not answer; the switch off', async ({ browser, specsTeam }) => {
  test.setTimeout(200_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: EXPERT, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const { orgId } = team
  const project = await createProject(team, { name: 'Ask', key: KEY, visibility: 'private' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, EXPERT, 'commenter')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const refunds = await feature(team, project.id, 'refunds', 'Refunds', 'REF', [LIMIT, DAYS, MAILS])
  const { page: editor, userId: editorId } = team.people[EDITOR]!
  const { page: expert, userId: expertId } = team.people[EXPERT]!
  const viewer = team.people[VIEWER]!.page

  // two of the three, from the feature's own page
  await openShown(editor, team, at(team, '/features/refunds'), editor.locator('[data-editor-ready="true"]'))
  await openPanel(editor, 'feature-rules')
  await editor.locator('[data-send-rules-open]').click()
  await editor.locator('[data-send-single] summary').click()
  await editor.locator('[data-send-single] label').filter({ hasText: DAYS }).locator('input').uncheck()
  await editor.locator(`[data-send-area="${refunds}"] select`).selectOption(expertId)
  await expect(editor.locator('[data-send-submit]')).toHaveText(en('specs.ruleChecks.send.submit_other', { rules: '2', people: people(1) }))
  await editor.locator('[data-send-submit]').click()
  await expect(editor.locator('[data-checks-sent="2"]')).toBeVisible()
  await editor.keyboard.press('Escape')
  await expect(editor.locator('[data-settings-dialog]')).toHaveCount(0)

  // the expert's notification leads to the queue
  await openShown(expert, team, at(team, '/checks'), rule(expert))
  await expect(counts(expert, 2, 0)).toBeVisible()
  // the keys can be turned off, and stay off
  await expert.locator('[data-rule-checks-keys]').uncheck()
  await settled(expert)
  await expert.keyboard.press('1')
  await holds(() => counts(expert, 2, 0).count(), 1, 500, 'the rules that wait, with the keys off')
  await openShown(expert, team, at(team, '/checks'), rule(expert))
  await expect(expert.locator('[data-rule-checks-keys]')).not.toBeChecked()
  await expect(counts(expert, 2, 0)).toBeVisible()
  await expect(expert.locator('[data-answer="right"]')).not.toHaveAttribute('aria-keyshortcuts', '1')

  // a Viewer has no rules, no way to the sender's page, and no button that sends
  await openShown(viewer, team, at(team, '/checks'), viewer.locator('[data-rule-checks-empty="none"]'))
  await expect(viewer.locator('[data-rule-checks-progress-link]')).toHaveCount(0)
  await openShown(viewer, team, at(team, '/checks/progress'), viewer.locator('[data-closed-to-role="editors"]'))
  await openShown(viewer, team, at(team, '/features/refunds'), viewer.locator('[data-editor-ready="true"]'))
  await openPanel(viewer, 'feature-rules')
  await expect(viewer.locator('[data-rules="3"]')).toBeVisible()
  await expect(viewer.locator('[data-send-rules]')).toHaveCount(0)

  // the expert leaves the project: the next answer on the page that is still open says that there is nothing here any more
  team.people[EXPERT]!.consoleGuard.allow(/404/)
  await clientOf(team).call('specs.members.remove', { params: { orgId, projectId: project.id, userId: expertId } })
  await expert.locator('[data-answer="right"]').click()
  await expect(expert.locator('[data-rule-checks="error"] [data-specs-problem]')).toBeVisible({ timeout: 15_000 })
  await expect(rule(expert)).toHaveCount(0)

  // ...and the sender passes their rules on
  await openShown(editor, team, at(team, '/checks/progress'), editor.locator('[data-check-progress]'))
  const gone = editor.locator(`[data-progress-gone="${expertId}"]`)
  await expect(gone).toContainText(en('specs.ruleChecks.overview.gone_other', { count: 2, name: 'Mia Member' }))
  await gone.locator('[data-progress-pass-on]').click()
  await expect(editor.locator('[data-settings-dialog="pass-on-checks"]')).toContainText(en('specs.ruleChecks.passOn.title_other', { count: 2 }))
  await expectNoSeriousViolations(editor, { include: '[data-settings-dialog]' })
  await expect(editor.locator('[data-pass-on-checks]')).toBeDisabled()
  await editor.locator('[data-pass-on-to]').selectOption(editorId)
  await editor.locator('[data-pass-on-checks]').click()
  await expect(editor.locator('[data-progress-said]')).toHaveText(en('specs.ruleChecks.passOn.passed_other', { count: 2 }))
  await expect(gone).toHaveCount(0)
  await expect(editor.locator(`[data-progress-person="${editorId}"] [data-progress-waiting="2"]`)).toBeVisible()

  // the switch off: no way to the pages, and a page that is open says so and loses nothing
  team.people[EDITOR]!.consoleGuard.allow(/40[39]/)
  await openShown(editor, team, at(team, '/checks'), rule(editor))
  await setFlag('specs.rule_checks', '--deny-org', team.orgSlug)
  try {
    await press(editor, LIMIT, '1')
    await expect(editor.locator('[data-rule-check-returned]')).toContainText(en('specs.ruleChecks.errors.off'), { timeout: 20_000 })
    await expect(words(editor)).toHaveText(LIMIT)
    await expectNoToolLink(editor, team, KEY, 'ruleChecks', 'ruleCheckProgress')
  } finally {
    await setFlag('specs.rule_checks', '--remove-deny-org', team.orgSlug)
  }
  await (await openToolLink(editor, team, KEY, 'ruleChecks')).click()
  await expect(counts(editor, 2, 0)).toBeVisible()
  await press(editor, LIMIT, '1')
  await expect(last(editor, 'confirmed')).toContainText(LIMIT)
})
