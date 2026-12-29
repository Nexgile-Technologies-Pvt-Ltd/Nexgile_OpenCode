/**
 * SCP-14's page **Goals** on the local stack (a fresh organisation per test, SPC-16's `specsTeam`). Which requirements a
 * change concerns is the server's word (`goals.integration.ts`, with the 23 requirements of the acceptance criterion);
 * here is what a person does with them.
 *
 * - From goals without IDs, where the project shows nothing of this, to requirements that serve goals, by hand.
 * - A goal is deleted in its document: the notice there, each of its requirements kept for another goal, marked to be
 *   changed or dropped, one by one and together, a decision taken back, the reason of the change, and the open work of
 *   what was dropped, which stays until somebody cancels it.
 * - What the agent proposed (put into the database as its tool writes it) is accepted and declined.
 * - A requirements document: the marks, the dialog **Goals** with several requirements in it, and a goal that got other
 *   words.
 * - Who may do what, two people at once, the switch, 320 px and axe.
 */
import type { Page } from '@playwright/test'
import type { SpecGoals } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signInAs } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { expectNoDocumentAction, runDocumentAction } from './support/document-actions.ts'
import { literal, shareConnection, systemSql } from './support/chat-turns.ts'
import { caretAtEndOf, editorSpec, openDocument, pasteHtml, seedDocument, selectText, untilStored, type EditorSpec } from './support/spec-editor.ts'
import { clientOf, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDDIE = 'editor@acme.test'
const MIA = 'member@acme.test'
const VIC = 'viewer@acme.test'

const TITLES = ['Take an order by phone', 'Know the caller', 'Repeat an order <b>now</b>', 'Print a label', 'Rückfrage 🩺 an die Praxis', 'Send an invoice']
const requirementsOf = (titles: readonly string[]) => `# Requirements Document\n\n## Introduction\n\nOrders of clinics.\n\n## Requirements\n\n${titles.map((title, i) => `### Requirement ${i + 1}: ${title.replace(/[<>]/g, (c) => `\\${c}`)}\n\n**User Story:** As a clinic, I want this.\n\n#### Acceptance Criteria\n\n1. WHEN a clinic asks THEN THE system SHALL answer.\n`).join('\n')}`
const REQUIREMENTS = requirementsOf(TITLES)
const TASKS = ['# Implementation Plan', '', ...TITLES.flatMap((_, i) => [`- [ ] ${i + 1}. Build number ${i + 1}`, `  - _Requirements: ${i + 1}.1_`]), ''].join('\n')

const PHONE = 'Clinics can order by phone'
const SAME_DAY = 'Orders arrive on the same day'
const NO_FAX = 'No order needs a fax'
const WITH_IDS = [`GOAL-1: ${PHONE}`, `GOAL-2: ${SAME_DAY}`, `GOAL-3: ${NO_FAX}`]

interface Clinic extends EditorSpec {
  problemId: string
}
const goalsPath = (team: SpecsTeam, target: EditorSpec, view = '') => `${specsPaths.project(team.orgSlug, target.project.key)}/goals${view && `?view=${view}`}`
const params = (team: SpecsTeam, target: EditorSpec) => ({ orgId: team.orgId, projectId: target.project.id })
const readGoals = (team: SpecsTeam, target: EditorSpec): Promise<SpecGoals> => clientOf(team).call('specs.goals.get', { params: params(team, target) })
const stateOf = async (team: SpecsTeam, target: EditorSpec, view: 'serves' | 'open' | 'change' | 'dropped' | 'proposed' | 'without') => (await clientOf(team).call('specs.goals.requirements', { params: params(team, target), query: { view } })).items.map((r) => r.anchor)

const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const place = (page: Page, anchor: string) => page.locator(`[data-goal-link-place="${anchor}"]`)
const act = (page: Page, anchor: string, name: string) => place(page, anchor).locator(`[data-goal-act="${name}"]`)
const all = (page: Page, name: string) => page.locator(`[data-goal-all="${name}"]`)
const said = (page: Page) => page.locator('[data-goals-said]')
const choice = (page: Page, number: number) => page.locator(`dialog[open] [data-goal-choice="${number}"] input`)
const save = (page: Page) => page.locator('dialog[open] [data-goal-save]')
const mark = (page: Page, anchor: string) => page.locator(`[data-goal-mark="${anchor}"]`)

const openGoals = (page: Page, team: SpecsTeam, target: EditorSpec, view = '', ready = '[data-goals-view]') => openShown(page, team, goalsPath(team, target, view), page.locator(ready).first())
const openProblem = (page: Page, team: SpecsTeam, target: EditorSpec) => openShown(page, team, `${specsPaths.project(team.orgSlug, target.project.key)}/product/problem`, page.locator('[data-editor-ready="true"]'))

/** A project for clinics whose product document has these goals. */
async function clinic(team: SpecsTeam, key: string, roles: Parameters<typeof editorSpec>[1], goals: readonly string[] = WITH_IDS, requirements = REQUIREMENTS): Promise<Clinic> {
  const target = await editorSpec(team, roles, key)
  await seedDocument(team, target.documents.requirements!, requirements)
  await seedDocument(team, target.documents.tasks!, TASKS)
  const { id } = await clientOf(team).call('specs.projectDocs.create', { params: params(team, target), body: { kind: 'product', name: 'problem', title: 'Problem and goals' } })
  // a goal is read from what the co-editing service stores, so the owner writes the goals in the editor, as people do
  const { page } = team.owner
  await openShown(page, team, `${specsPaths.project(team.orgSlug, target.project.key)}/product/problem`, page.locator('[data-editor-ready="true"]'))
  await caretAtEndOf(page, 'Problem and goals')
  await page.keyboard.press('Enter')
  await pasteHtml(page, `<h2>Problem</h2><p>Clinics order by fax.</p><h2>Goals</h2><ul>${goals.map((goal) => `<li>${goal}</li>`).join('')}</ul>`)
  await untilStored(team, id, (markdown) => goals.every((goal) => markdown.includes(`- ${goal}`)), 'the goals')
  return { ...target, problemId: id }
}

/** What the owner says about requirements, without the page. */
async function link(team: SpecsTeam, target: EditorSpec, number: number, anchors: readonly string[]): Promise<void> {
  const goal = (await readGoals(team, target)).goals.find((g) => g.number === number)!
  const done = await clientOf(team).call('specs.goals.decide', { params: params(team, target), body: { action: 'link', goalId: goal.id, words: goal.words, places: anchors.map((anchor) => ({ documentId: target.documents.requirements!, anchor })) } })
  expect(done).toEqual({ done: anchors.length, skipped: 0 })
}

/** The person deletes a line of the open document, or writes other words over it. */
async function overwrite(page: Page, team: SpecsTeam, documentId: string, words: string, now: string): Promise<void> {
  await selectText(page, words)
  if (now) await page.keyboard.type(now)
  else await page.keyboard.press('Backspace')
  await untilStored(team, documentId, (markdown) => (now ? markdown.includes(now) : !markdown.includes(words)), now || `"${words}" is gone`)
}
/** The owner, who has the product document open, writes other words over some of a goal. */
const ownerWrites = (team: SpecsTeam, target: Clinic, words: string, now: string) => overwrite(team.owner.page, team, target.problemId, words, now)

/** Nothing of the page or of the open dialog scrolls sideways. */
async function expectNoOverflow(page: Page): Promise<void> {
  expect(await page.evaluate(() => [document.documentElement, document.querySelector('dialog[open]')].map((el) => (el ? el.scrollWidth - el.clientWidth : 0)).filter((n) => n > 1))).toEqual([])
}

test('from goals without IDs to requirements that serve one, by hand and as the agent proposes', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const { page: eddie } = team.people[EDDIE]!
  const target = await clinic(team, 'GOA', { [EDDIE]: 'editor' }, [PHONE, SAME_DAY, NO_FAX])

  await test.step('a project without the ID of a goal sees nothing of this; the address says how to begin', async () => {
    await openShown(eddie, team, `${specsPaths.project(team.orgSlug, target.project.key)}/product`, eddie.getByText('Problem and goals').first())
    await expect(eddie.locator('[data-goals-link]')).toHaveCount(0)
    await openDocument(eddie, team, target, 'requirements')
    await expect(eddie.locator('[data-goal-mark]')).toHaveCount(0)
    await expectNoDocumentAction(eddie, 'goals.requirement')
    await openGoals(eddie, team, target, '', '[data-goals-empty]')
    await expect(eddie.locator('[data-goals-empty]')).toContainText(en('specs.goals.none.title'))
    await expect(eddie.locator('[data-goals-view]')).toHaveCount(0)
    await expectNoSeriousViolations(eddie)
  })

  await ownerWrites(team, target, PHONE, WITH_IDS[0]!)
  await ownerWrites(team, target, SAME_DAY, WITH_IDS[1]!)
  await ownerWrites(team, target, NO_FAX, WITH_IDS[2]!)

  await test.step('with IDs, the page Product leads to the goals and says how many requirements have none', async () => {
    await openShown(eddie, team, `${specsPaths.project(team.orgSlug, target.project.key)}/product`, eddie.locator('[data-goals-link="3"]'))
    await expect(eddie.locator('[data-goals-link]')).toContainText(en('specs.goals.link.without_other', { count: 6 }))
    await eddie.locator('[data-goals-link] a').click()
    await expect(eddie.locator('[data-goals="goals"] [data-goal]')).toHaveCount(3)
    await expect(eddie.locator('[data-goal="3"]')).toContainText(NO_FAX)
    await expectNoSeriousViolations(eddie)
    await eddie.locator('[data-goals-view="without"]').click()
    await expect(eddie.locator('[data-goal-without]')).toHaveCount(6)
    // the title of a requirement is only text
    await expect(eddie.locator('[data-goal-without="3"]')).toContainText('Repeat an order <b>now</b>')
  })

  await test.step('with the keyboard: two are ticked, the dialog wants a goal, and the focus goes to what was done', async () => {
    await eddie.locator('[data-goal-without="1"] [data-goal-tick]').focus()
    await eddie.keyboard.press('Space')
    await eddie.locator('[data-goal-without="2"] [data-goal-tick]').focus()
    await eddie.keyboard.press('Space')
    await expect(all(eddie, 'link')).toHaveAttribute('data-goal-count', '2')
    await all(eddie, 'link').focus()
    await eddie.keyboard.press('Enter')
    await expect(choice(eddie, 1)).toBeFocused()
    await save(eddie).click()
    await expect(dialog(eddie, 'choose-goal').getByRole('alert')).toHaveText(en('specs.goals.choose.missing'))
    await expect(choice(eddie, 1)).toBeFocused()
    await expectNoSeriousViolations(eddie, { include: '[data-settings-dialog="choose-goal"]' })
    await eddie.keyboard.press('Space')
    await eddie.keyboard.press('Enter')
    await expect(dialog(eddie, 'choose-goal')).toHaveCount(0)
    await expect(said(eddie)).toContainText(en('specs.goals.said.serves_other', { count: 2, goal: 'GOAL-1' }))
    await expect(eddie.locator('[data-goal-without]')).toHaveCount(4)
    expect(await eddie.evaluate(() => document.activeElement !== document.body)).toBe(true)
    expect(await stateOf(team, target, 'serves')).toEqual(['1', '2'])
  })

  await test.step('the agent is asked with its skill', async () => {
    await shareConnection(team, await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' }))
    await openGoals(eddie, team, target, 'without')
    await eddie.locator('[data-goals-agent="link"]').click()
    await expect(eddie.locator('[data-chat-question]')).toHaveValue(en('specs.goals.agent.link'), { timeout: 15_000 })
    await expect(eddie.locator('[data-chat-skill="link-to-goals"]')).toBeVisible()
  })

  await test.step('what it proposed waits, says why, and is accepted together and declined alone', async () => {
    const { goals } = await readGoals(team, target)
    const proposed = (anchor: string, number: number, reason: string) =>
      `insert into requirement_goals (id, org_id, project_id, document_id, anchor, anchor_text, goal_id, status, source, reason) values (gen_random_uuid(), ${literal(team.orgId)}, ${literal(target.project.id)}, ${literal(target.documents.requirements!)}, ${literal(anchor)}, ${literal(TITLES[Number(anchor) - 1]!)}, ${literal(goals.find((g) => g.number === number)!.id)}, 'proposed', 'agent', ${literal(reason)})`
    await systemSql([proposed('4', 2, 'Without a label no order leaves. <img src=x onerror=alert(1)>'), proposed('5', 2, 'A question takes the call away.'), proposed('6', 2, 'It says "order".')])
    await openGoals(eddie, team, target)
    // it comes up by itself while nothing else is to decide
    await expect(eddie.locator('[data-goals="proposed"] [data-goal-link-state="proposed"]')).toHaveCount(3)
    await expect(place(eddie, '4').locator('[data-goal-reason]')).toContainText('<img src=x onerror=alert(1)>')
    await expectNoSeriousViolations(eddie)
    await act(eddie, '6', 'decline').click()
    await expect(said(eddie)).toContainText(en('specs.goals.said.decline_one', { count: 1 }))
    await all(eddie, 'accept').dblclick()
    await expect(eddie.locator('[data-goals-none="proposed"]')).toBeVisible()
    await expect(said(eddie)).toContainText(en('specs.goals.said.accept_other', { count: 2 }))
    expect(await stateOf(team, target, 'serves')).toEqual(['1', '2', '4', '5'])
  })

  await test.step('a goal opens its requirements, and one of them moves to another goal', async () => {
    await eddie.locator('[data-goals-view="goals"]').click()
    await eddie.locator('[data-goal="2"] [data-goal-serves="2"]').click()
    await act(eddie, '5', 'keep').click()
    // the goal it serves already is not offered
    await expect(dialog(eddie, 'choose-goal').locator('[data-goal-choice]')).toHaveCount(2)
    await choice(eddie, 3).check()
    await save(eddie).click()
    await expect(said(eddie)).toContainText(en('specs.goals.said.serves_one', { count: 1, goal: 'GOAL-3' }))
    await expect(eddie.locator('[data-goal="2"] [data-goal-link-place]')).toHaveCount(1)
    await expect(eddie.locator('[data-goal="3"] [data-goal-serves="1"]')).toBeVisible()
  })
})

test('a goal is deleted: its requirements are kept, changed or dropped, one by one and together', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const { page: eddie, consoleGuard } = team.people[EDDIE]!
  // somebody else was first
  consoleGuard.allow(/status of 409/)
  const target = await clinic(team, 'GOB', { [EDDIE]: 'editor' })
  await link(team, target, 3, ['1', '2', '3', '4', '5'])
  await link(team, target, 1, ['5', '6'])
  await clientOf(team).call('specs.workItems.generate', { params: { orgId: team.orgId, specId: target.spec.id } })

  await test.step('the document says at once how many requirements the deleted goal had', async () => {
    await openProblem(eddie, team, target)
    // the new screens say it as a card at the top of the panel
    const changed = eddie.locator('[data-goals-changed="3"], [data-document-alert="goals"]')
    await expect(changed).toHaveCount(0)
    await overwrite(eddie, team, target.problemId, `GOAL-3: ${NO_FAX}`, '')
    await expect(changed).toContainText(en('specs.goals.notice.gone_other', { count: 5, goal: 'GOAL-3' }), { timeout: 20_000 })
    await expect(changed).toBeVisible()
    await expectNoSeriousViolations(eddie)
    await eddie.locator('[data-goals-decide]').click()
    await expect(eddie.locator('[data-goals="open"] [data-goal-link-state="open"]')).toHaveCount(5)
    await expect(eddie.locator('[data-goal="3"][data-goal-gone="true"]')).toContainText(NO_FAX)
    // the open work is named before anybody decides
    await expect(place(eddie, '1').locator('[data-goal-open-items="1"]')).toBeVisible()
    // and the goal that one of them serves besides
    await expect(place(eddie, '5').locator('[data-goal-also]')).toHaveText(en('specs.goals.alsoServes', { goals: 'GOAL-1' }))
    await expectNoSeriousViolations(eddie)
  })

  await test.step('why it went is written beside it', async () => {
    await eddie.locator('[data-goal-explain]').first().click()
    const text = dialog(eddie, 'goal-reason').locator('[data-goal-reason-text]')
    await expect(text).toBeFocused()
    await text.fill('Nobody has a fax any more 📠 <b>x</b>')
    await save(eddie).click()
    await expect(dialog(eddie, 'goal-reason')).toHaveCount(0)
    await expect(eddie.locator('[data-goal-change-reason]')).toContainText('Nobody has a fax any more 📠 <b>x</b>')
    expect((await readGoals(team, target)).goals.find((g) => g.number === 3)!.changes[0]).toMatchObject({ now: null, was: NO_FAX, reason: 'Nobody has a fax any more 📠 <b>x</b>' })
  })

  await test.step('keeping one asks for the goal it serves now', async () => {
    await act(eddie, '1', 'keep').click()
    await expect(dialog(eddie, 'choose-goal')).toContainText(en('specs.goals.choose.keepWhy_one', { goal: 'GOAL-3' }))
    await expect(dialog(eddie, 'choose-goal').locator('[data-goal-choice]')).toHaveCount(2)
    await choice(eddie, 1).check()
    // the words of that goal change under the open dialog: they are read before it is chosen
    await ownerWrites(team, target, PHONE, `${PHONE}, also on Sundays`)
    await save(eddie).click()
    await expect(dialog(eddie, 'choose-goal').getByRole('alert').first()).toBeVisible()
    await expect(dialog(eddie, 'choose-goal').locator('[data-goal-choice="1"]')).toContainText('also on Sundays', { timeout: 15_000 })
    await choice(eddie, 1).check()
    await save(eddie).dblclick()
    await expect(dialog(eddie, 'choose-goal')).toHaveCount(0)
    await expect(eddie.locator('[data-goal="3"] [data-goal-link-place]')).toHaveCount(4)
    // GOAL-1 has other words now: those that served it are asked about too
    await expect(eddie.locator('[data-goal="1"] [data-goal-link-place]')).toHaveCount(2)
  })

  await test.step('two are ticked and dropped together, which is taken back and done again', async () => {
    const gone = eddie.locator('[data-goal="3"]')
    for (const anchor of ['2', '3']) await gone.locator(`[data-goal-link-place="${anchor}"] [data-goal-tick]`).check()
    await gone.locator('[data-goal-all="drop"][data-goal-count="2"]').click()
    await expect(said(eddie)).toContainText(en('specs.goals.said.drop_other', { count: 2 }))
    await expect(gone.locator('[data-goal-link-place]')).toHaveCount(2)
    expect(await stateOf(team, target, 'dropped')).toEqual(['2', '3'])
    await eddie.locator('[data-goals-undo]').click()
    await expect(gone.locator('[data-goal-link-place]')).toHaveCount(4)
    expect(await stateOf(team, target, 'dropped')).toEqual([])
    for (const anchor of ['2', '3']) await gone.locator(`[data-goal-link-place="${anchor}"] [data-goal-tick]`).check()
    await gone.locator('[data-goal-all="drop"][data-goal-count="2"]').click()
    await expect(gone.locator('[data-goal-link-place]')).toHaveCount(2)
  })

  await test.step('the rest is to be changed, with one press', async () => {
    const gone = eddie.locator('[data-goal="3"]')
    await gone.locator('[data-goal-all="change"][data-goal-count="2"]').click()
    await expect(said(eddie)).toContainText(en('specs.goals.said.change_other', { count: 2 }))
    await expect(gone).toHaveCount(0)
    await eddie.locator('[data-goals-view="change"]').click()
    await expect(eddie.locator('[data-goal-link-state="change"]')).toHaveCount(2)
    await expectNoSeriousViolations(eddie)
  })

  await test.step('the open work of what was dropped is proposed for cancelling, and only that; nothing is cancelled yet', async () => {
    const canceled = async () => (await clientOf(team).call('specs.workItems.list', { params: params(team, target), query: { status: ['canceled'] } })).items.map((i) => i.title)
    expect(await canceled()).toEqual([])
    await eddie.locator('[data-goals-view="work"]').click()
    await expect(eddie.locator('[data-goal-work-item]')).toHaveCount(2)
    await expectNoSeriousViolations(eddie)
    const two = eddie.locator('[data-goal-work-item]', { hasText: 'Build number 2' })
    await two.locator('[data-goal-work-act="cancel"]').click()
    await eddie.keyboard.press('Escape')
    await expect(dialog(eddie, 'cancel-goal-work')).toHaveCount(0)
    expect(await canceled()).toEqual([])
    await two.locator('[data-goal-work-act="cancel"]').click()
    await expectNoSeriousViolations(eddie, { include: '[data-settings-dialog="cancel-goal-work"]' })
    await dialog(eddie, 'cancel-goal-work').getByRole('button', { name: en('specs.goals.work.confirm.button_one') }).click()
    await expect(said(eddie)).toContainText(en('specs.goals.work.said.cancel_one', { count: 1 }))
    await eddie.locator('[data-goal-work-act="keep"]').click()
    await expect(eddie.locator('[data-goals-none="work"]')).toBeVisible()
    expect(await canceled()).toEqual(['Build number 2'])
  })

  await test.step('a dropped one is “not now” on the Scope board, and is decided again', async () => {
    await openShown(eddie, team, `${specsPaths.project(team.orgSlug, target.project.key)}/scope`, eddie.locator('[data-scope-board]'))
    await expect(eddie.locator('[data-scope-column="not_now"] [data-scope-card]')).toHaveCount(2)
    await openGoals(eddie, team, target, 'dropped')
    await act(eddie, '3', 'reopen').click()
    await expect(eddie.locator('[data-goal-link-state="dropped"]')).toHaveCount(1)
    expect((await stateOf(team, target, 'open')).filter((a) => a === '3')).toHaveLength(1)
  })
})

test('in a requirements document: the marks say the goals, and the dialog changes those of several requirements', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  const { page: eddie } = team.people[EDDIE]!
  const target = await clinic(team, 'GOC', { [EDDIE]: 'editor', [VIC]: 'viewer' })
  await link(team, target, 1, ['1'])
  const form = dialog(eddie, 'requirement-goals')

  await test.step('from the toolbar, for two requirements at once', async () => {
    await openDocument(eddie, team, target, 'requirements')
    await expect(mark(eddie, '1')).toContainText('GOAL-1')
    await runDocumentAction(eddie, 'goals.requirement')
    await expect(form.locator('[data-goal-requirement]')).toBeFocused()
    await form.locator('[data-goal-requirement]').selectOption('1')
    await expect(choice(eddie, 1)).toBeChecked()
    await choice(eddie, 2).check()
    await form.locator('[data-goal-requirement]').selectOption('4')
    await expect(form.locator('[data-goal-choice] input:checked')).toHaveCount(0)
    await choice(eddie, 2).check()
    await expectNoSeriousViolations(eddie, { include: '[data-settings-dialog="requirement-goals"]' })
    await save(eddie).dblclick()
    await expect(form).toHaveCount(0)
    await expect(mark(eddie, '1')).toContainText('GOAL-1, GOAL-2')
    await expect(mark(eddie, '4')).toContainText('GOAL-2')
    expect(await stateOf(team, target, 'without')).toEqual(['2', '3', '5', '6'])
  })

  await test.step('a mark opens its own requirement, and takes a goal away', async () => {
    await mark(eddie, '1').click()
    await expect(form.locator('[data-goal-requirement]')).toHaveValue('1')
    await choice(eddie, 1).uncheck()
    await save(eddie).click()
    await expect(form).toHaveCount(0)
    await expect(mark(eddie, '1')).toHaveText('GOAL-2')
  })

  await test.step('a goal with other words is a sign at each requirement; ticking it says that it still serves it', async () => {
    await ownerWrites(team, target, SAME_DAY, 'Orders arrive within two days')
    await expect(mark(eddie, '1')).toHaveAttribute('data-to-check', '1', { timeout: 15_000 })
    await expect(mark(eddie, '1')).toHaveAttribute('aria-label', /GOAL-2 changed since/)
    await expectNoSeriousViolations(eddie)
    await mark(eddie, '1').click()
    await expect(form.locator('[data-goal-choice="2"]')).toContainText('Orders arrive within two days')
    await expect(form.locator('[data-goal-note="open"]')).toBeVisible()
    await expect(choice(eddie, 2)).not.toBeChecked()
    await choice(eddie, 2).check()
    await save(eddie).click()
    await expect(form).toHaveCount(0)
    await expect(mark(eddie, '1')).not.toHaveAttribute('data-to-check')
    await expect(mark(eddie, '4')).toHaveAttribute('data-to-check', '1')
  })

  await test.step('a Viewer reads the goals of a requirement, and has no button', async () => {
    const { page: vic } = team.people[VIC]!
    await openDocument(vic, team, target, 'requirements')
    await expectNoDocumentAction(vic, 'goals.requirement')
    await mark(vic, '1').click()
    await expect(dialog(vic, 'requirement-goals')).toContainText(en('specs.goals.document.introRead'))
    await expect(dialog(vic, 'requirement-goals').locator('[data-goal-save], input:enabled')).toHaveCount(0)
  })
})

test('who may do what, two people at once, 320 px, and the switch off', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  const { page: eddie } = team.people[EDDIE]!
  const target = await clinic(team, 'GOD', { [EDDIE]: 'editor', [MIA]: 'commenter', [VIC]: 'viewer' })
  await link(team, target, 3, ['1', '2', '3', '4'])
  await ownerWrites(team, target, WITH_IDS[2]!, '')

  await test.step('a Commenter and a Viewer read what waits, and have no button', async () => {
    const [first] = (await clientOf(team).call('specs.goals.requirements', { params: params(team, target), query: { view: 'open' } })).items
    for (const email of [MIA, VIC]) {
      const { page } = team.people[email]!
      await openGoals(page, team, target)
      await expect(page.locator('[data-goal-link-state="open"]')).toHaveCount(4)
      await expect(page.locator('[data-goal-act], [data-goal-all], [data-goal-tick], [data-goal-explain], [data-goals-agent]')).toHaveCount(0)
      // they are not told to keep or drop anything without hearing who does that (#1121)
      await expect(page.locator('[data-goals-read]')).toHaveText(en('specs.goals.intro.read'))
      await expect(clientOf(team, team.people[email]!).call('specs.goals.decide', { params: params(team, target), body: { action: 'drop', from: 'open', linkIds: [first!.links[0]!.id] } })).rejects.toMatchObject({ code: 'forbidden' })
    }
  })

  await test.step('what somebody else decided first is said, and not done twice', async () => {
    await openGoals(eddie, team, target, 'open')
    await expect(eddie.locator('[data-goals-read]')).toHaveCount(0)
    // the page does not hear of it: its next read comes with the answer
    await eddie.route('**/goals/requirements?**', (route) => route.abort())
    const { items } = await clientOf(team).call('specs.goals.requirements', { params: params(team, target), query: { view: 'open' } })
    await clientOf(team).call('specs.goals.decide', { params: params(team, target), body: { action: 'change', from: 'open', linkIds: [items[0]!.links[0]!.id] } })
    await eddie.unroute('**/goals/requirements?**')
    await all(eddie, 'drop').click()
    await expect(said(eddie)).toContainText(en('specs.goals.said.drop_other', { count: 3 }))
    await expect(eddie.locator('[data-goals-none="open"]')).toBeVisible()
    expect([await stateOf(team, target, 'change'), await stateOf(team, target, 'dropped')]).toEqual([['1'], ['2', '3', '4']])
    await clientOf(team).call('specs.goals.decide', { params: params(team, target), body: { action: 'reopen', from: 'dropped', linkIds: items.slice(1).map((r) => r.links[0]!.id) } })
  })

  await test.step('somebody of another organisation finds nothing', async () => {
    const context = await browser.newContext()
    const page = await context.newPage()
    await signInAs(page, 'owner@globex.test')
    for (const path of ['goals', 'goals/requirements?view=open', 'goals/work']) expect((await page.request.get(`/api/v1/orgs/${team.orgId}/spec-projects/${target.project.id}/${path}`)).status()).toBe(404)
    await page.goto(goalsPath(team, target))
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.locator('[data-goals]')).toHaveCount(0)
    await context.close()
  })

  await test.step('at 320 px the page and its dialogs fit', async () => {
    await eddie.setViewportSize({ width: 320, height: 720 })
    for (const view of ['goals', 'without', 'change', 'open']) {
      await openGoals(eddie, team, target, view)
      await expect(eddie.locator(`[data-goals="${view}"]`)).toBeVisible()
      await expectNoOverflow(eddie)
    }
    await act(eddie, '2', 'keep').click()
    await expect(dialog(eddie, 'choose-goal')).toBeVisible()
    await expectNoOverflow(eddie)
    await eddie.keyboard.press('Escape')
    await expect(act(eddie, '2', 'keep')).toBeFocused()
    await eddie.setViewportSize({ width: 1280, height: 800 })
  })

  await test.step('with the switch off the entries are gone, and the address still shows what was decided', async () => {
    await setFlag('specs.goals', '--deny-org', team.orgSlug)
    await expect(async () => {
      await reloadShown(eddie, team, eddie.locator('[data-goals-view]').first())
      await expect(eddie.getByText(en('specs.goals.off'))).toBeVisible({ timeout: 2_000 })
    }).toPass({ timeout: 60_000 })
    await expect(eddie.locator('[data-goal-link-state="open"]')).toHaveCount(3)
    await expect(eddie.locator('[data-goal-act], [data-goal-all], [data-goal-tick], [data-goal-explain], [data-goals-agent]')).toHaveCount(0)
    await openShown(eddie, team, `${specsPaths.project(team.orgSlug, target.project.key)}/product`, eddie.getByText('Problem and goals').first())
    await expect(eddie.locator('[data-goals-link]')).toHaveCount(0)
    await openDocument(eddie, team, target, 'requirements')
    await expect(eddie.locator('[data-goal-mark]')).toHaveCount(0)
    await expectNoDocumentAction(eddie, 'goals.requirement')
  })
})

test('60 requirements without a goal: the button for the ticked ones and what came of it are in sight far down in the list', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const { page } = team.people[EDDIE]!
  const target = await clinic(team, 'GOD', { [EDDIE]: 'editor' }, WITH_IDS, requirementsOf(Array.from({ length: 60 }, (_, i) => `Order number ${i + 1}`)))
  await openGoals(page, team, target, 'without', '[data-goal-without="1"]')
  const row = (n: number) => page.locator(`[data-goal-without="${n}"]`)
  const topOf = () => row(50).evaluate((e) => Math.round(e.getBoundingClientRect().top))
  await row(50).scrollIntoViewIfNeeded()
  await row(50).locator('[data-goal-tick]').click()
  await expect(all(page, 'link')).toBeInViewport({ ratio: 1 })
  const top = await topOf()
  await row(49).locator('[data-goal-tick]').click()
  expect(await topOf()).toBe(top)
  await expectNoSeriousViolations(page)

  // in a low window, back over the rows with the keyboard: the one with the focus is not behind the bar
  await page.setViewportSize({ width: 910, height: 512 })
  await row(40).locator('[data-goal-act="link"]').focus()
  for (const n of [40, 39, 38, 37, 36, 35]) {
    for (let i = 0; i < 4 && (await row(n).locator('[data-goal-tick]:focus').count()) === 0; i += 1) await page.keyboard.press('Shift+Tab')
    await expect(row(n).locator('[data-goal-tick]')).toBeFocused()
    expect(await row(n).locator('[data-goal-tick]').evaluate((e) => {
      const { left, top: y, width, height } = e.getBoundingClientRect()
      return document.elementFromPoint(left + width / 2, y + height / 2) === e
    }), `the box of requirement ${n}`).toBe(true)
  }

  await all(page, 'link').click()
  await choice(page, 1).check()
  await save(page).click()
  await expect(said(page)).toContainText(en('specs.goals.said.serves_other', { count: 2, goal: 'GOAL-1' }))
  await expect(said(page)).toBeInViewport({ ratio: 1 })
  await expect(row(36)).toBeInViewport()
  await said(page).locator('[data-said-dismiss]').click()
  await expect(page.locator('[data-goals-said] [data-said-dismiss]')).toHaveCount(0)
})
