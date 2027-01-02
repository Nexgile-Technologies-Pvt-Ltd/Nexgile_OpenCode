/**
 * SCP-6 on the local stack: questions for each role, answered in their own time (a fresh organisation per test, SPC-16's
 * `specsTeam`; emails are read from Mailpit).
 *
 * - An Editor writes one set, copies it for another role, and sends both in one step. Two people answer differently:
 *   that makes one open point with both names by itself. What they agree on becomes a suggested requirement, and the
 *   document changes only once somebody accepts it.
 * - Answering works on a phone of 320 px with the keyboard alone, is stopped, and goes on where it was left.
 * - Somebody outside the organisation gets from the email to their questions, sees nothing of the project but the
 *   introduction, and finds nothing else there; the access ends when the set is closed.
 * - What goes wrong: two tabs, a double click, a set that was sent or closed meanwhile, faults at their fields.
 * - Who may do what, the ways there from an open point and from the page Topics, and the kill switch.
 */
import type { Locator, Page } from '@playwright/test'
import type { QuestionInput, QuestionSetBody } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { mailTo, NEEDS_LOCAL_STACK, localStack, waitForMail } from '../support/notifications.ts'
import { signInAs, signInNew } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { literal, systemSql } from './support/chat-turns.ts'
import { documentText, editorSpec, openDocument, seedDocument, storedMarkdown, untilStored, type EditorSpec } from './support/spec-editor.ts'
import { closeGuests, newAddress, newGuest, signedInNow } from './support/specs-guests.ts'
import { expectNoProjectTab, expectProjectTab } from './support/project-tabs.ts'
import { switchOffSystem } from './support/switched-off.ts'
import { addProjectMember, clientOf, expect, openShown, reloadShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'
import { waitsAtHome } from './support/waits.ts'
import { pressTool } from './support/own-bar.ts'

const ADAM = 'admin@acme.test'
const EDDIE = 'editor@acme.test'
const MIA = 'member@acme.test'
const VIC = 'viewer@acme.test'

const HOW_LONG = 'How long may an order be changed?'
const WHO = 'Who may cancel an order?'
const DAYS = 'After how many days is an order archived?'
const REQUIREMENTS = [
  '# Requirements Document',
  '',
  '## Introduction',
  '',
  'A shop for wine. Nobody outside reads this secret sentence.',
  '',
  '### Requirement 1: Order',
  '',
  '**User Story:** As a customer, I want to order, so that the wine is sent to me.',
  '',
  '#### Acceptance Criteria',
  '',
  '1. WHEN an order is paid THEN THE shop SHALL send the customer an email with its number',
  '',
].join('\n')

test.skip(!localStack(), NEEDS_LOCAL_STACK)
test.afterEach(closeGuests)

const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const setsPath = (team: SpecsTeam, target: EditorSpec, rest = '') => `${specsPaths.project(team.orgSlug, target.project.key)}/question-sets${rest}`
const answerPath = (team: SpecsTeam, setId: string) => `/answer/${team.orgSlug}/${setId}`
const sheet = (page: Page) => page.locator('[data-answer-sheet="ready"]')
const said = (page: Page) => page.locator('[data-set-said]')
const setField = (page: Page, name: string) => page.locator(`[data-set-field="${name}"]`)
const nthQuestion = (page: Page, n: number) => page.locator('[data-question]').nth(n - 1)
const questionField = (page: Page, n: number, name: string) => nthQuestion(page, n).locator(`[data-question-field="${name}"]`)
const day = (inDays: number) => new Date(Date.now() + inDays * 86_400_000).toISOString().slice(0, 10)
const answersOf = (page: Page, text: string) => page.locator('[data-answers-of]', { hasText: text })
const settle = (page: Page, text: string, what: string) => answersOf(page, text).locator(`[data-settle="${what}"]`)

/** Nothing of the page or of the open dialog scrolls sideways. */
async function expectNoOverflow(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => [document.documentElement, document.querySelector('dialog[open]')].map((el) => (el ? el.scrollWidth - el.clientWidth : 0)).filter((n) => n > 1))).toEqual([])
}

async function shop(team: SpecsTeam, key: string): Promise<EditorSpec> {
  const roles = { [EDDIE]: 'editor', [MIA]: 'commenter' } as const
  const target = await editorSpec(team, Object.fromEntries(Object.entries(roles).filter(([email]) => team.people[email])), key)
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  return target
}

/** By name: only Admins find somebody by their address. */
async function choosePerson(within: Page | Locator, name: string): Promise<void> {
  await within.locator('[data-person-input]').fill(name)
  await within.locator('[data-person-option]').first().click()
}

async function addMember(page: Page, name: string): Promise<void> {
  await choosePerson(page, name)
  await expect(page.locator('[data-set-person]', { hasText: name })).toBeVisible()
}

const question = (over: { [K in keyof QuestionInput]?: QuestionInput[K] | undefined } = {}): QuestionInput => ({ kind: 'choice', text: HOW_LONG, options: ['Until it is sent', 'For 24 hours'], ...over })

/** The rows of a part of the list. */
const rowsOf = (page: Page, part: 'unsent' | 'open') => page.locator(`[data-set-part="${part}"] [data-row]`)

/** A set that is written and sent through the API, for what comes after it. */
async function sentSet(team: SpecsTeam, target: EditorSpec, emails: readonly string[], over: Partial<QuestionSetBody> = {}): Promise<string> {
  const params = { orgId: team.orgId, projectId: target.project.id }
  const people = emails.map((email) => (email.endsWith('@acme.test') ? { userId: userIdOf(team, email) } : { email }))
  const set = await clientOf(team).call('specs.questionSets.create', { params, body: { title: 'Orders', questions: [question()], people, dueOn: day(7), ...over } })
  await clientOf(team).call('specs.questionSets.send', { params, body: { sets: [{ id: set.id, updatedAt: set.updatedAt }] } })
  return set.id
}

const openList = (page: Page, team: SpecsTeam, target: EditorSpec, ready: Locator = page.locator('[data-question-sets] h2')) => openShown(page, team, setsPath(team, target), ready)
const openAnswers = (page: Page, team: SpecsTeam, target: EditorSpec, query = '') => openShown(page, team, setsPath(team, target, `/answers${query}`), page.locator('[data-answers] [data-answers-of]').first())

test('two sets go out in one step; what people differ on is an open point, what they agree on a suggested requirement', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  const target = await shop(team, 'QS')
  const eddie = team.people[EDDIE]!.page
  const mia = team.people[MIA]!.page
  const vic = team.people[VIC]!.page

  await test.step('the form says at each field what is missing, and the first of them has the focus', async () => {
    await openList(eddie, team, target, eddie.locator('[data-question-sets-empty]'))
    await eddie.locator('[data-set-new]').first().click()
    await expect(eddie.locator('[data-set-editor="new"]')).toBeVisible()
    if ((await eddie.locator('[data-question]').count()) === 0) await eddie.locator('[data-question-add]').click()
    await questionField(eddie, 1, 'kind').selectOption('choice')
    await questionField(eddie, 1, 'options').fill('Only one')
    await eddie.locator('[data-set-send-open]').click()
    await expect(eddie.locator('[data-set-faults]')).toBeVisible()
    await expect(setField(eddie, 'title')).toBeFocused()
    await expect(setField(eddie, 'title')).toHaveAttribute('aria-invalid', 'true')
    for (const field of ['text', 'options']) await expect(questionField(eddie, 1, field)).toHaveAttribute('aria-invalid', 'true')
    await expectNoSeriousViolations(eddie)
  })

  await test.step('an Editor writes three questions for dispatch', async () => {
    await setField(eddie, 'title').fill('Changing an order 🍷 東京')
    await setField(eddie, 'forRole').fill('Dispatch')
    await setField(eddie, 'intro').fill('We build the new shop.\nTwo minutes, please.')
    await questionField(eddie, 1, 'text').fill(HOW_LONG)
    await questionField(eddie, 1, 'kind').selectOption('choice')
    await questionField(eddie, 1, 'options').fill('Until it is sent\nFor 24 hours\n')
    await eddie.locator('[data-question-add]').click()
    await expect(questionField(eddie, 2, 'text')).toBeFocused()
    await questionField(eddie, 2, 'text').fill(DAYS)
    await questionField(eddie, 2, 'kind').selectOption('number')
    await questionField(eddie, 2, 'unit').fill('days')
    await nthQuestion(eddie, 2).locator('summary').click()
    await questionField(eddie, 2, 'becomes').fill('WHEN an order is older than {answer} THEN THE shop SHALL archive it')
    await questionField(eddie, 2, 'document').selectOption({ index: 1 })
    await eddie.locator('[data-question-add]').click()
    await questionField(eddie, 3, 'text').fill(WHO)
    await questionField(eddie, 3, 'kind').selectOption('text')
    // the last goes up one, and the focus goes along
    await nthQuestion(eddie, 3).locator('[data-question-up]').click()
    await expect(questionField(eddie, 2, 'text')).toHaveValue(WHO)
    await expect(nthQuestion(eddie, 2).locator('[data-question-up]')).toBeFocused()
    // an Editor of the project may not invite guests, and reads why
    await expect(eddie.locator('[data-set-outside="not_you"]')).toHaveText(en('specs.questionSets.people.notYou'))
    await addMember(eddie, 'Mia Member')
    await eddie.locator('[data-set-save]').click()
    await expect(said(eddie)).toHaveText(en('specs.questionSets.said.saved'))
    await expect(eddie).toHaveURL(/\/question-sets\/[0-9a-f-]{36}$/)
    await reloadShown(eddie, team, eddie.locator('[data-set-editor="draft"]'))
    await expect(setField(eddie, 'title')).toHaveValue('Changing an order 🍷 東京')
    await expect(eddie.locator('[data-question]')).toHaveCount(3)
  })

  await test.step('the same questions for another role, for a member without a role on the project', async () => {
    const id = /[0-9a-f-]{36}$/.exec(eddie.url())![0]
    await openShown(eddie, team, setsPath(team, target, `/new?copy=${id}`), eddie.locator('[data-set-editor="new"] [data-question]').first())
    await expect(eddie.locator('[data-question]')).toHaveCount(3)
    await expect(eddie.locator('[data-set-person]')).toHaveCount(0)
    await setField(eddie, 'title').fill('Changing an order, sales')
    await setField(eddie, 'forRole').fill('Sales')
    // Eddie asks nothing of himself about who may cancel: that question is Mia's alone
    await nthQuestion(eddie, 2).locator('[data-question-remove]').click()
    await expect(eddie.locator('[data-question]')).toHaveCount(2)
    // the focus goes to the question that is left; before that, it would leave the list of people again
    await expect(questionField(eddie, 2, 'text')).toBeFocused()
    await addMember(eddie, 'Victor Viewer')
    await eddie.locator('[data-set-save]').click()
    await expect(said(eddie)).toHaveText(en('specs.questionSets.said.saved'))
  })

  await test.step('both are sent in one step, pressed twice: one email each', async () => {
    await eddie.locator('[data-question-set] a').first().click()
    await expect(rowsOf(eddie, 'unsent')).toHaveCount(2)
    await eddie.locator('[data-set-choose-all]').click()
    await eddie.locator('[data-sets-send]').click()
    const send = dialog(eddie, 'send-question-sets')
    await expect(send).toContainText(en('specs.questionSets.send.intro_other', { count: 2 }))
    await send.locator('[data-set-day]').fill(day(5))
    await expectNoSeriousViolations(eddie)
    await send.locator('[data-set-send-confirm]').dblclick()
    await expect(send).toHaveCount(0)
    await expect(said(eddie)).toHaveText(en('specs.questionSets.said.sent_other', { count: 2 }))
    await expect(rowsOf(eddie, 'open')).toHaveCount(2)
  })

  await test.step('each sees only their own; Mia answers all, and says who may cancel', async () => {
    const { items } = await clientOf(team).call('specs.questionSets.list', { params: { orgId: team.orgId, projectId: target.project.id } })
    const [dispatch, sales] = [items.find((s) => s.forRole === 'Dispatch')!, items.find((s) => s.forRole === 'Sales')!]
    await openShown(mia, team, answerPath(team, dispatch.id), sheet(mia))
    await expect(mia.locator('[data-answer-intro]')).toHaveText('We build the new shop.\nTwo minutes, please.')
    await expect(mia.locator('body')).not.toContainText('Victor')
    // nothing is chosen: said at the question, nothing is sent
    await mia.locator('[data-answer-next]').click()
    await expect(mia.getByText(en('specs.questionSets.answer.choose'))).toBeVisible()
    await mia.locator('[data-answer-option="0"]').check()
    await mia.locator('[data-answer-next]').click()
    await expect(mia.locator('[data-answer-text]')).toHaveText(WHO)
    await expect(mia.locator('[data-answer-text]')).toBeFocused()
    await mia.locator('[data-answer-words]').fill('Dispatch, <b>until</b> it is packed')
    await mia.locator('[data-answer-next]').click()
    await mia.locator('[data-answer-number]').fill('ten')
    await mia.locator('[data-answer-next]').click()
    await expect(mia.getByText(en('specs.questionSets.answer.noNumber'))).toBeVisible()
    await mia.locator('[data-answer-number]').fill('30')
    await expect(mia.locator('[data-answer-next]')).toHaveText(en('specs.questionSets.mine.finish'))
    await mia.locator('[data-answer-next]').click()
    await expect(mia.getByText(en('specs.questionSets.mine.thanks'))).toBeVisible()

    // Mia's page of the other set does not exist for her
    team.people[MIA]!.consoleGuard.allow(/status of 404/)
    await mia.goto(answerPath(team, sales.id))
    await expect(mia.locator('[data-answer-gone]')).toBeVisible()

    await openShown(vic, team, answerPath(team, sales.id), sheet(vic))
    await vic.locator('[data-answer-option="1"]').check()
    await vic.locator('[data-answer-next]').click()
    await vic.locator('[data-answer-number]').fill('30.0')
    await vic.locator('[data-answer-next]').click()
    await expect(vic.getByText(en('specs.questionSets.mine.thanks'))).toBeVisible()
  })

  await test.step('the answers stand side by side, and what differs is one open point with both names', async () => {
    await openAnswers(eddie, team, target)
    const differ = answersOf(eddie, HOW_LONG)
    await expect(differ).toHaveAttribute('data-verdict', 'differ')
    await expect(differ.locator('[data-answer-group]')).toHaveCount(2)
    await expect(differ).toContainText('Mia Member')
    await expect(differ).toContainText('Victor Viewer')
    await expect(differ).toContainText(en('specs.questionSets.outcome.byItself'))
    await expect(answersOf(eddie, DAYS)).toHaveAttribute('data-verdict', 'same')
    await expect(answersOf(eddie, WHO)).toContainText('<b>until</b>')
    await expectNoSeriousViolations(eddie)
    await differ.locator('[data-answers-point]').click()
    await expect(eddie).toHaveURL(/\/open-points\/OP-\d+$/)
    const point = eddie.locator('main')
    await expect(point).toContainText(HOW_LONG)
    await expect(point).toContainText('Mia Member')
    await expect(point).toContainText('Victor Viewer')
    const points = await clientOf(team).call('specs.openPoints.list', { params: { orgId: team.orgId, projectId: target.project.id }, query: {} })
    expect(points.items).toHaveLength(1)
  })

  await test.step('what they agree on is a suggestion; the document changes once it is accepted', async () => {
    const before = await storedMarkdown(team, target.documents.requirements!)
    await openAnswers(eddie, team, target)
    await settle(eddie, DAYS, 'requirement').click()
    const make = dialog(eddie, 'answers-requirement')
    await expect(make.locator('[data-requirement-text]')).toHaveValue('WHEN an order is older than 30 days THEN THE shop SHALL archive it')
    await make.locator('[data-requirement-save]').click()
    await expect(make.getByText(en('specs.questionSets.requirement.noTitle'))).toBeVisible()
    await make.locator('[data-requirement-title]').fill('Archive old orders')
    await expectNoSeriousViolations(eddie)
    await make.locator('[data-requirement-save]').dblclick()
    await expect(make).toHaveCount(0)
    await expect(said(eddie)).toHaveText(en('specs.questionSets.said.requirement'))
    expect(await storedMarkdown(team, target.documents.requirements!)).toBe(before)

    await openDocument(eddie, team, target, 'requirements')
    await expect.poll(() => documentText(eddie)).toContain('WHEN an order is older than 30 days')
    const { items } = await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId: target.documents.requirements! }, query: {} })
    expect(items.filter((s) => s.status === 'pending')).toHaveLength(1)
    await clientOf(team).call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: items[0]!.id } })
    await untilStored(team, target.documents.requirements!, (markdown) => markdown.includes('WHEN an order is older than 30 days THEN THE shop SHALL archive it'), 'the accepted requirement')
  })

  await test.step('one answer is settled with a reason; then nothing is left to decide', async () => {
    // the list says that an answer waits, in plain sight, and leads there
    await openList(eddie, team, target)
    await eddie.locator('[data-sets-answers]').click()
    await expect(eddie).toHaveURL(/\/answers\?show=to_settle$/)
    await expect(eddie.locator('[data-answers] [data-answers-of]').first()).toBeVisible()
    await settle(eddie, WHO, 'settled').click()
    const nothing = dialog(eddie, 'answers-settled')
    await nothing.locator('[data-settled-save]').click()
    await expect(nothing.getByText(en('specs.questionSets.nothingMore.empty'))).toBeVisible()
    await nothing.locator('[data-settled-note]').fill('It is in the process of dispatch already')
    await nothing.locator('[data-settled-save]').click()
    await expect(nothing).toHaveCount(0)
    // what was just settled stays in sight, with the reason and the focus
    await expect(answersOf(eddie, WHO)).toContainText('It is in the process of dispatch already')
    await expect(answersOf(eddie, WHO).locator('h3')).toBeFocused()
    await reloadShown(eddie, team, eddie.getByText(en('specs.questionSets.answers.allSettled')))
    await openAnswers(eddie, team, target)
    await expect(answersOf(eddie, WHO)).toContainText('It is in the process of dispatch already')
    await expect(answersOf(eddie, DAYS).locator('[data-answers-suggestion]')).toBeVisible()
    // nothing waits: all the answers are one press away still
    await openList(eddie, team, target)
    await pressTool(eddie, '[data-sets-answers="0"]')
    await expect(eddie).toHaveURL(/\/question-sets\/answers/)
  })

  await test.step('#2544: once the system is switched off, the Editor reads all of it still and changes nothing; a Viewer reads none of it', async () => {
    await addProjectMember(team, target.project.id, VIC, 'viewer')
    const open = await switchOffSystem(team.orgId, target.project.id)
    await openList(eddie, team, target, eddie.locator('[data-set-rows]'))
    await expect(eddie.locator('[data-set-new], [data-sets-agent], [data-question-sets] input, [data-question-sets] [data-sets-send]')).toHaveCount(0)
    await expectNoSeriousViolations(eddie)
    await rowsOf(eddie, 'open').first().getByRole('link').first().click()
    await expect(eddie.locator('[data-sent-set]')).toBeVisible()
    await expect(eddie.locator('[data-asked-state="done"]').first()).toBeVisible()
    await expect(eddie.locator('[data-sent-set] button')).toHaveCount(0)
    await expect(eddie.locator('[data-set-copy]')).toHaveCount(0)
    await eddie.locator('[data-set-answers]').click()
    await expect(answersOf(eddie, WHO)).toContainText('It is in the process of dispatch already')
    await expect(eddie.locator('[data-settle]')).toHaveCount(0)
    await expectNoSeriousViolations(eddie)
    await eddie.setViewportSize({ width: 320, height: 640 })
    await expectNoOverflow(eddie)
    await eddie.setViewportSize({ width: 1280, height: 800 })
    // an old link to a new set: nobody opens it, and nobody is told to ask themselves
    await openShown(eddie, team, setsPath(team, target, '/new'), eddie.locator('[data-closed-to-role="nobody"]'))
    await openList(vic, team, target, vic.locator('[data-closed-to-role="editors"]'))
    await open()
    await openList(eddie, team, target, eddie.locator('[data-set-rows]'))
    await expect(eddie.locator('[data-set-new]').first()).toBeVisible()
  })
})

test('on a phone, with the keyboard alone: answered in part, left, and gone on with where it was', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: VIC, orgRole: 'viewer' }])
  const target = await shop(team, 'QP')
  const long = `${'Donaudampfschifffahrtsgesellschaft'.repeat(4)}?`
  const setId = await sentSet(team, target, [VIC], {
    title: 'Fragen an die Disposition '.repeat(4).trim(),
    intro: 'Bitte in Ruhe lesen.',
    questions: [question({ kind: 'choices', text: 'Which of these happen?', options: ['Lost in the post', 'سؤال باللغة العربية', 'x'.repeat(180)], help: 'More than one can be right.' }), question({ kind: 'text', text: long, options: undefined }), question({ kind: 'number', text: DAYS, options: undefined, unit: 'days' })],
  })
  const vic = team.people[VIC]!.page
  await vic.setViewportSize({ width: 320, height: 640 })

  await test.step('the email leads to the first question, which fits the screen', async () => {
    const mail = await waitForMail(VIC, /has 3 questions for you/, 30_000, answerPath(team, setId))
    expect(`${mail.Subject}\n${mail.Text}`, 'no words of a question in an email').not.toContain('Which of these')
    await openShown(vic, team, answerPath(team, setId), sheet(vic))
    await expect(vic.locator('[data-answer-at]')).toHaveAttribute('data-answer-at', '1')
    await expectNoOverflow(vic)
    await expectNoSeriousViolations(vic)
  })

  await test.step('two are chosen with something else beside them, by keyboard', async () => {
    await vic.locator('[data-answer-option="0"]').focus()
    await vic.keyboard.press('Space')
    await vic.locator('[data-answer-option="other"]').focus()
    await vic.keyboard.press('Space')
    await vic.keyboard.press('Tab')
    await expect(vic.locator('[data-answer-other]')).toBeFocused()
    await vic.keyboard.type('Eaten 🐕')
    await vic.keyboard.press('Enter')
    await expect(vic.locator('[data-answer-text]')).toHaveText(long)
    await expectNoOverflow(vic)
  })

  await test.step('left with something typed, the browser asks; what was stored is there on return', async () => {
    await vic.locator('[data-answer-words]').fill('Not finished')
    expect(await vic.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))).toBe(true)
    await vic.locator('[data-answer-words]').fill('')
    await reloadShown(vic, team, sheet(vic))
    await expect(vic.locator('[data-answer-at]')).toHaveAttribute('data-answer-at', '2')
    await expect(vic.locator('[data-answer-sheet]')).toHaveAttribute('data-answered', '1')
  })

  await test.step('I do not know, with a note; back shows the answer that was given', async () => {
    await vic.locator('[data-answer-note-open]').click()
    await expect(vic.locator('[data-answer-note]')).toBeFocused()
    await vic.keyboard.type('Ask the office')
    await vic.locator('[data-answer-unknown]').click()
    await expect(vic.locator('[data-answer-text]')).toHaveText(DAYS)
    await vic.locator('[data-answer-back]').click()
    await expect(vic.getByText(en('specs.questionSets.mine.saidUnknown'))).toBeVisible()
    await vic.locator('[data-answer-back]').click()
    await expect(vic.locator('[data-answer-option="0"]')).toBeChecked()
    await expect(vic.locator('[data-answer-other]')).toHaveValue('Eaten 🐕')
  })

  await test.step('the overview has every answer, and each can be changed until the last day', async () => {
    await vic.locator('[data-answer-overview]').click()
    const overview = vic.locator('[data-answer-overview-of]')
    await expect(overview).toContainText('Eaten 🐕')
    await expect(overview).toContainText(en('specs.questionSets.mine.stillWaiting_one', { count: 1 }))
    await expectNoOverflow(vic)
    await expectNoSeriousViolations(vic)
    await vic.locator('[data-answer-go-on]').click()
    await vic.locator('[data-answer-number]').fill('1.5')
    await vic.keyboard.press('Enter')
    await expect(vic.getByText(en('specs.questionSets.mine.thanks'))).toBeVisible()
    await vic.locator('[data-answer-change="3"]').click()
    await vic.locator('[data-answer-number]').fill('2')
    await vic.keyboard.press('Enter')
    await expect(overview).toContainText('2 days')
    const mine = await clientOf(team, team.people[VIC]!).call('specs.questionSets.mine', { params: { orgId: team.orgId, setId } })
    expect(mine.items.map((q) => q.state)).toEqual(['answered', 'unknown', 'answered'])
  })

  await test.step('what was begun is there again after a look at another question, and the list says that it is not stored', async () => {
    const begun = vic.locator('[data-answer-begun]')
    await vic.locator('[data-answer-change="3"]').click()
    await vic.locator('[data-answer-number]').fill('2.75')
    await vic.locator('[data-answer-back]').click()
    await vic.locator('[data-answer-words]').fill('Only the tall ones, because')
    await vic.locator('[data-answer-overview]').click()
    await expect(begun).toHaveText([en('specs.questionSets.mine.begun'), en('specs.questionSets.mine.begun')])
    await expect(vic.locator('[data-answer-overview-of]')).toContainText('2 days')
    await expectNoOverflow(vic)
    expect(await vic.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))), 'the browser asks before the tab goes').toBe(true)
    await vic.locator('[data-answer-change="2"]').click()
    await expect(vic.locator('[data-answer-words]')).toHaveValue('Only the tall ones, because')
    await vic.locator('[data-answer-words]').fill('')
    await vic.locator('[data-answer-overview]').click()
    await vic.locator('[data-answer-change="3"]').click()
    await expect(vic.locator('[data-answer-number]')).toHaveValue('2.75')
    await vic.keyboard.press('Tab')
    await vic.locator('[data-answer-next]').click()
    await expect(vic.locator('[data-answer-overview-of]')).toContainText('2.75 days')
    await expect(begun).toHaveCount(0)
    expect(await vic.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))).toBe(false)
  })

  await test.step('closed meanwhile: the page says so and keeps what can be read', async () => {
    await vic.locator('[data-answer-change="3"]').click()
    await vic.locator('[data-answer-number]').fill('3')
    await clientOf(team).call('specs.questionSets.close', { params: { orgId: team.orgId, projectId: target.project.id, setId } })
    team.people[VIC]!.consoleGuard.allow(/status of 409/)
    await vic.keyboard.press('Enter')
    await expect(vic.locator('[data-answer-closed]')).toBeVisible()
    await expect(vic.locator('[data-answer-change]')).toHaveCount(0)
    await expect(vic.locator('[data-answer-overview-of]')).toContainText('2.75 days')
  })
})

test('somebody outside the organisation reads their questions and the introduction, and nothing else', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: MIA, orgRole: 'editor' }])
  const target = await shop(team, 'QG')
  const owner = team.owner.page
  const email = newAddress('cora')

  await test.step('the project\'s Owner asks an address; an address that is none is refused at its field', async () => {
    await openShown(owner, team, setsPath(team, target, '/new'), owner.locator('[data-set-editor="new"]'))
    await setField(owner, 'title').fill('Your orders')
    await setField(owner, 'intro').fill('Thank you for your time.')
    if ((await owner.locator('[data-question]').count()) === 0) await owner.locator('[data-question-add]').click()
    await questionField(owner, 1, 'text').fill(HOW_LONG)
    await questionField(owner, 1, 'kind').selectOption('choice')
    await questionField(owner, 1, 'options').fill('Until it is sent\nFor 24 hours')
    await nthQuestion(owner, 1).locator('summary').click()
    await questionField(owner, 1, 'becomes').fill('THE shop SHALL keep the secret rule {answer}')
    await owner.locator('[data-question-add]').click()
    await questionField(owner, 2, 'text').fill(WHO)
    await questionField(owner, 2, 'kind').selectOption('text')
    await owner.locator('[data-set-email]').fill('cora at client')
    await owner.locator('[data-set-email-add]').click()
    await expect(owner.locator('[data-set-email]')).toHaveAttribute('aria-invalid', 'true')
    await owner.locator('[data-set-email]').fill(email)
    await owner.keyboard.press('Enter')
    await expect(owner.locator(`[data-set-people="1"]`)).toContainText(email)
    await setField(owner, 'dueOn').fill(day(6))
    await owner.locator('[data-set-send-open]').click()
    await dialog(owner, 'send-question-sets').locator('[data-set-send-confirm]').click()
    await expect(owner.locator('[data-sent-set="open"]')).toBeVisible()
    await expect(owner.locator('[data-sent-set] [data-set-heading]')).toBeFocused()
    await expect(owner.locator(`[data-asked="${email}"]`)).toHaveAttribute('data-asked-state', 'invited')
  })
  const setId = /[0-9a-f-]{36}$/.exec(owner.url())![0]

  const guest = await newGuest(browser, email, { width: 320 })
  guest.consoleGuard.allow(/status of 40[134]/)
  const page = guest.page
  await test.step('from the email to the first question', async () => {
    const mail = await waitForMail(email, /2 questions for you/)
    expect(await mailTo(email)).toHaveLength(1)
    expect(`${mail.Subject}\n${mail.Text}`).not.toContain('Your orders')
    const link = /https?:\/\/\S+\/guest-invite#token=[A-Za-z0-9_-]{43}/.exec(mail.Text)?.[0]
    await signInNew(page, email, '/account')
    signedInNow(guest)
    await page.goto(link!)
    await expect(page.getByText(en('web.guest.invite.questionsTitle')).first()).toBeVisible()
    await expectNoOverflow(page)
    await page.locator('[data-guest-open]').click()
    await expect(page).toHaveURL(new RegExp(`/shared/${team.orgSlug}/questions/${setId}$`))
    await expect(sheet(page)).toBeVisible()
    await expect(page.locator('[data-answer-text]')).toHaveText(HOW_LONG)
  })

  await test.step('nothing of the project is on the page, or in what the page was sent', async () => {
    const mine = await (await page.request.get(`/api/v1/orgs/${team.orgId}/guest/question-sets/${setId}`)).text()
    for (const secret of ['secret', target.project.name, target.project.id, target.documents.requirements!, 'Dark mode', 'becomes', 'openPoint']) {
      expect(mine, secret).not.toContain(secret)
      await expect(page.locator('body')).not.toContainText(secret)
    }
    await expectNoOverflow(page)
    await expectNoSeriousViolations(page)
    expect(guest.refused, 'the page asks for nothing that is refused').toEqual([])
    // the project, its questions and its documents do not exist for them
    for (const path of [`spec-projects/${target.project.id}`, `spec-projects/${target.project.id}/question-sets`, `spec-projects/${target.project.id}/question-answers`, `question-sets/${setId}/mine`, `guest/documents/${target.documents.requirements}`]) {
      expect((await page.request.get(`/api/v1/orgs/${team.orgId}/${path}`)).status(), path).toBeGreaterThanOrEqual(403)
    }
  })

  await test.step('the system is switched off while they answer: they read why nothing can be answered, and go on once it is opened', async () => {
    await page.locator('[data-answer-option="1"]').check()
    const open = await switchOffSystem(team.orgId, target.project.id)
    await page.locator('[data-answer-next]').click()
    await expect(page.locator('[data-answer-closed]')).toHaveText(en('specs.questionSets.mine.resting'))
    await expect(page.locator('[data-answer-overview-of]')).toContainText(HOW_LONG)
    await expect(page.locator('[data-answer-next], [data-answer-change], [data-answer-go-on]')).toHaveCount(0)
    await expectNoOverflow(page)
    await expectNoSeriousViolations(page)
    await page.goto(`/shared/${team.orgSlug}`)
    await expect(page.locator('[data-guest-list="guest-questions-resting"] [data-guest-questions-row]')).toHaveCount(1)
    await expect(page.locator('[data-guest-list="guest-questions"]')).toHaveCount(0)
    await expectNoOverflow(page)
    await open()
    await page.goto(`/shared/${team.orgSlug}/questions/${setId}`)
    await expect(page.locator('[data-answer-text]')).toHaveText(HOW_LONG)
    await expect(page.locator('[data-answer-option="1"]')).not.toBeChecked()
  })

  await test.step('they answer one, and name who knows the other: the Owner reads it and asks that person', async () => {
    await page.locator('[data-answer-option="1"]').check()
    await page.locator('[data-answer-next]').click()
    await expect(page.locator('[data-answer-text]')).toHaveText(WHO)
    await page.locator('[data-answer-pass]').click()
    // a guest does not see who is in the organisation: only a name can be written
    await expect(page.locator('[data-answer-pass-how], [data-person-input]')).toHaveCount(0)
    await page.locator('[data-answer-who]').fill('Omar from the warehouse')
    await page.locator('[data-answer-pass-send]').click()
    await expect(page.locator('[data-answer-overview-of]')).toContainText('Omar from the warehouse')

    await expect(owner.locator('[data-set-passed="1"]')).toContainText('Omar from the warehouse', { timeout: 30_000 })
    await expect(owner.locator('[data-asked-state="done"]')).toHaveCount(1)
    await owner.locator('[data-passed-ask]').click()
    const ask = dialog(owner, 'ask-somebody')
    await expect(ask.locator('[data-ask-question]:checked')).toHaveCount(1)
    await choosePerson(ask, 'Mia Member')
    await ask.locator('[data-ask-somebody-send]').click()
    await expect(ask).toHaveCount(0)
    await expect(owner.locator(`[data-asked="${userIdOf(team, MIA)}"]`)).toContainText(en('specs.questionSets.counts.of', { done: 0, all: 1 }))
  })

  await test.step('"Shared with you" lists the questions and nothing of the project', async () => {
    await page.goto(`/shared/${team.orgSlug}`)
    await expect(page.locator(`a[href="/shared/${team.orgSlug}/questions/${setId}"]`)).toBeVisible()
    await expect(page.locator('body')).not.toContainText(target.project.name)
    await expectNoOverflow(page)
    await expectNoSeriousViolations(page)
  })

  await test.step('closed, the link shows them nothing more', async () => {
    await owner.locator('[data-set-close]').click()
    await dialog(owner, 'close-question-set').getByRole('button', { name: en('specs.questionSets.close.open') }).click()
    await expect(owner.locator('[data-sent-set="closed"]')).toBeVisible()
    await page.goto(`/shared/${team.orgSlug}/questions/${setId}`)
    await expect(page.locator('[data-answer-sheet="ready"]')).toHaveCount(0)
    await expect(page.locator('body')).not.toContainText(HOW_LONG)
  })
})

test('two people at one set, and a question that somebody hands on inside the organisation', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  const target = await shop(team, 'QT')
  const params = { orgId: team.orgId, projectId: target.project.id }
  const eddie = team.people[EDDIE]!.page
  const owner = team.owner.page
  const draft = await clientOf(team).call('specs.questionSets.create', { params, body: { title: 'Two at once', questions: [question()], people: [{ userId: userIdOf(team, MIA) }], dueOn: day(7) } })

  await test.step('a form somebody else was faster with is not stored over theirs', async () => {
    team.people[EDDIE]!.consoleGuard.allow(/status of 409/)
    await openShown(eddie, team, setsPath(team, target, `/${draft.id}`), eddie.locator('[data-set-editor="draft"]'))
    await setField(eddie, 'title').fill('What Eddie typed')
    await openShown(owner, team, setsPath(team, target, `/${draft.id}`), owner.locator('[data-set-editor="draft"]'))
    await setField(owner, 'title').fill('What the Owner stored')
    await owner.locator('[data-set-save]').click()
    await expect(said(owner)).toHaveText(en('specs.questionSets.said.saved'))
    await eddie.locator('[data-set-save]').click()
    await expect(eddie.getByText(en('specs.questionSets.errors.changed'))).toBeVisible()
    await expect(setField(eddie, 'title')).toHaveValue('What Eddie typed')
    await eddie.locator('[data-set-again]').click()
    await expect(setField(eddie, 'title')).toHaveValue('What the Owner stored')
  })

  await test.step('sent by one, the other\'s form cannot send or change it again', async () => {
    await setField(eddie, 'title').fill('Too late')
    await owner.locator('[data-set-send-open]').click()
    await dialog(owner, 'send-question-sets').locator('[data-set-send-confirm]').click()
    await expect(owner.locator('[data-sent-set="open"]')).toBeVisible()
    await eddie.locator('[data-set-save]').click()
    await expect(eddie.getByText(en('specs.questionSets.errors.alreadySent'))).toBeVisible()
    await reloadShown(eddie, team, eddie.locator('[data-sent-set="open"]'))
  })

  await test.step('Mia hands it to Victor, who gets it at once and answers', async () => {
    const mia = team.people[MIA]!.page
    await openShown(mia, team, answerPath(team, draft.id), sheet(mia))
    await mia.locator('[data-answer-pass]').click()
    await choosePerson(mia, 'Victor Viewer')
    await expectNoSeriousViolations(mia)
    await mia.locator('[data-answer-pass-send]').click()
    await expect(mia.locator('[data-answer-overview-of]')).toContainText('Victor Viewer')
    await waitForMail(VIC, /question for you/)
    const vic = team.people[VIC]!.page
    await openShown(vic, team, answerPath(team, draft.id), sheet(vic))
    await vic.locator('[data-answer-option="other"]').check()
    await vic.locator('[data-answer-next]').click()
    await expect(vic.getByText(en('specs.questionSets.answer.otherMissing'))).toBeVisible()
    await vic.locator('[data-answer-other]').fill('Until it is packed')
    await vic.locator('[data-answer-next]').click()
    await expect(vic.getByText(en('specs.questionSets.mine.thanks'))).toBeVisible()
    await expect(eddie.locator(`[data-asked="${userIdOf(team, VIC)}"]`)).toHaveAttribute('data-asked-state', 'done', { timeout: 30_000 })
    await expect(eddie.locator(`[data-asked="${userIdOf(team, VIC)}"]`)).toContainText(en('specs.questionSets.passedBy', { name: 'Mia Member' }))
    // Victor was asked: there is nothing left for the sender to do about it
    await expect(eddie.locator('[data-set-passed]')).toHaveCount(0)
  })

  await test.step('an answer that comes while somebody decides is seen first', async () => {
    await openAnswers(eddie, team, target)
    await settle(eddie, HOW_LONG, 'settled').click()
    await dialog(eddie, 'answers-settled').locator('[data-settled-note]').fill('Clear enough')
    // the page hears of the answer only after the decision, as on a slow line: a dialog that has it by then shows it and takes the decision
    let decided = () => {}
    const refused = new Promise<void>(resolve => (decided = resolve))
    const answers = /\/question-answers(\?.*)?$/
    await eddie.route(answers, async (route) => {
      await refused
      await route.continue()
    })
    const asVic = clientOf(team, team.people[VIC]!)
    const { items: [mine] } = await asVic.call('specs.questionSets.mine', { params: { orgId: team.orgId, setId: draft.id } })
    await asVic.call('specs.questionSets.answer', { params: { orgId: team.orgId, askId: mine!.askId }, body: { answer: 'given', chosen: [1] } })
    const decision = eddie.waitForResponse(r => /\/question-answers\/outcomes$/.test(r.url()))
    await dialog(eddie, 'answers-settled').locator('[data-settled-save]').click()
    expect((await decision).status()).toBe(409)
    decided()
    await expect(eddie.getByText(en('specs.questionSets.errors.newAnswers')).first()).toBeVisible()
    await eddie.unroute(answers)
    await eddie.keyboard.press('Escape')
    await expect(answersOf(eddie, HOW_LONG)).toContainText('For 24 hours')
    await expect(answersOf(eddie, HOW_LONG)).not.toContainText('Clear enough')

    // what was typed stays, and the new answer stands in the dialog
    await settle(eddie, HOW_LONG, 'requirement').click()
    const make = dialog(eddie, 'answers-requirement')
    await make.locator('[data-requirement-document]').selectOption({ index: 0 })
    await make.locator('[data-requirement-title]').fill('Changing an order')
    await make.locator('[data-requirement-text]').fill('WHEN an order is packed THEN THE shop SHALL refuse a change')
    await asVic.call('specs.questionSets.answer', { params: { orgId: team.orgId, askId: mine!.askId }, body: { answer: 'given', other: 'Until the parcel has a label' } })
    await expect(make.locator('[data-new-answers]')).toContainText('Until the parcel has a label', { timeout: 30_000 })
    await expect(make.locator('[data-requirement-title]')).toHaveValue('Changing an order')
    await expect(make.locator('[data-requirement-text]')).toHaveValue('WHEN an order is packed THEN THE shop SHALL refuse a change')
    await make.locator('[data-requirement-save]').click()
    await expect(said(eddie)).toHaveText(en('specs.questionSets.said.requirement'))
  })

  await test.step('320 px: the list, the form, the sent set and the answers', async () => {
    await eddie.setViewportSize({ width: 320, height: 720 })
    await openList(eddie, team, target)
    await expectNoOverflow(eddie)
    await openShown(eddie, team, setsPath(team, target, `/${draft.id}`), eddie.locator('[data-sent-set="open"]'))
    await expectNoOverflow(eddie)
    await expectNoSeriousViolations(eddie)
    await eddie.locator('[data-ask-somebody]').click()
    await expectNoOverflow(eddie)
    await eddie.keyboard.press('Escape')
    await openAnswers(eddie, team, target)
    await expectNoOverflow(eddie)
    await openShown(eddie, team, setsPath(team, target, `/new?copy=${draft.id}`), eddie.locator('[data-set-editor="new"] [data-question]').first())
    await expectNoOverflow(eddie)
  })
})

test('who may do what, the ways there, and the kill switch', async ({ browser, page, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }, { email: EDDIE, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }])
  const target = await shop(team, 'QR')
  const params = { orgId: team.orgId, projectId: target.project.id }
  const eddie = team.people[EDDIE]!.page
  const mia = team.people[MIA]!.page
  const setId = await sentSet(team, target, [MIA])

  await test.step('a Commenter has no tab and no page, and still answers what they were asked', async () => {
    await openShown(mia, team, specsPaths.project(team.orgSlug, target.project.key), mia.locator('[data-project-page]'))
    await expectNoProjectTab(mia, 'questionSets')
    await expect(mia.locator('a[href$="/question-sets"]')).toHaveCount(0)
    team.people[MIA]!.consoleGuard.allow(/status of 40[34]/)
    await mia.goto(setsPath(team, target))
    await expect(mia.locator('[data-question-sets]')).toHaveCount(0)
    await openShown(mia, team, answerPath(team, setId), sheet(mia))
  })

  await test.step('the project\'s home names the questions that wait for whoever looks at it', async () => {
    await openShown(mia, team, specsPaths.project(team.orgSlug, target.project.key), waitsAtHome(mia, 'question_set').first())
    await waitsAtHome(mia, 'question_set').filter({ hasText: 'Orders' }).locator('[data-wait-go]').click()
    await expect(sheet(mia)).toBeVisible()
    await openShown(eddie, team, specsPaths.project(team.orgSlug, target.project.key), eddie.locator('[data-project-page]'))
    await expectProjectTab(eddie, 'questionSets')
    await expect(waitsAtHome(eddie, 'question_set')).toHaveCount(0)
  })

  await test.step('from an open point: its question is in the form, and the point is named', async () => {
    const { point } = await clientOf(team).call('specs.openPoints.create', { params, body: { kind: 'assumption', title: WHO, sides: [] } })
    await openShown(eddie, team, `${specsPaths.project(team.orgSlug, target.project.key)}/open-points/OP-${point.number}`, eddie.locator('[data-point-action="people"]'))
    await eddie.locator('[data-point-action="people"]').click()
    await expect(eddie.locator(`[data-question-point="${point.number}"]`)).toBeVisible()
    await expect(questionField(eddie, 1, 'text')).toHaveValue(WHO)
  })

  await test.step('from the page Topics: every topic that is missing is a question', async () => {
    const by = literal(userIdOf(team, EDDIE))
    const [org, project] = [literal(team.orgId), literal(target.project.id)]
    await systemSql([
      `insert into project_topic_checks (org_id, project_id, systems, checked_by, checked_at) values (${org}, ${project}, '{web_shop}', ${by}, now())`,
      ...['undo', 'export'].map((topic) => `insert into project_topics (org_id, project_id, topic, finding, note, places, checked_by, checked_at) values (${org}, ${project}, ${literal(topic)}, 'missing', null, '[]'::jsonb, ${by}, now())`),
    ])
    await openShown(eddie, team, `${specsPaths.project(team.orgSlug, target.project.key)}/topics`, eddie.locator('[data-topics-people]'))
    await eddie.locator('[data-topics-people]').click()
    await expect(eddie.locator('[data-set-editor="new"] [data-question]')).toHaveCount(2)
    await expect(eddie.locator('[data-set-changed="false"]')).toBeVisible()
  })

  await test.step('a person of another organisation finds nothing', async () => {
    await page.context().clearCookies()
    await signInAs(page, 'owner@globex.test', '/unsubscribe')
    for (const path of [setsPath(team, target), answerPath(team, setId), `/shared/${team.orgSlug}/questions/${setId}`]) {
      await page.goto(path)
      await expect(page.locator('body')).not.toContainText(HOW_LONG)
      await expect(page.locator('[data-answer-sheet="ready"], [data-question-sets]')).toHaveCount(0)
    }
    expect((await page.request.get(`/api/v1/orgs/${team.orgId}/question-sets/${setId}/mine`)).status()).toBe(404)
  })

  await test.step('switched off, the tab and the buttons are gone and the page of whoever is asked says so', async () => {
    await setFlag('specs.question_sets', '--deny-org', team.orgSlug)
    team.people[MIA]!.consoleGuard.allow(/status of 403/)
    // the server knows it a moment later; the page is opened after that, and has the time that a slow browser needs for it
    await expect.poll(async () => (await clientOf(team, team.people[EDDIE]).call('flags.org', { params: { orgId: team.orgId } })).flags['specs.question_sets'], { timeout: 60_000 }).toBe(false)
    await mia.goto(answerPath(team, setId))
    await expect(mia.getByText(en('specs.questionSets.errors.off'))).toBeVisible()
    await openShown(eddie, team, specsPaths.project(team.orgSlug, target.project.key), eddie.locator('[data-project-page]'))
    await expect(eddie.locator('a[href$="/question-sets"]')).toHaveCount(0)
    await openShown(mia, team, specsPaths.project(team.orgSlug, target.project.key), mia.locator('[data-project-page]'))
    await expect(waitsAtHome(mia, 'question_set')).toHaveCount(0)
  })
})
