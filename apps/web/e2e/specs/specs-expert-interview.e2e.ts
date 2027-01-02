/**
 * RUL-5 in the web app on the local stack (a fresh organisation per test, SPC-16's `specsTeam`): questions to a person who
 * knows the work. What the agent writes (questions, the sentences it makes of answers) is written into the stack's database
 * by the test, because the agent runs in the platform's own tests (`expert-interviews.integration.ts`).
 *
 * - The editor asks from the page of the checks, by keyboard; without an AI connection that is refused in words. They
 *   change, order, remove and add questions, and send them: an empty one is shown, not sent. Stopped and gone on with.
 * - The person answers five questions at 320 px by keyboard: choosing, free text, "I do not know" with a name, one put
 *   off, "What did we not ask?"; in between they leave and come back days later on the same place, and change an answer.
 * - "Did we understand you?": yes, corrected and no. The editor sees what became of it: a suggestion, an open point where
 *   the code says something else, a question for somebody else, a sentence without a feature.
 * - Who sees which page; two editors at once; the switch off; axe.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { platformScript, setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { FakeGithubHelpers } from '../support/fixtures.ts'
import { en } from '../support/session-checks.ts'
import { editorContent, seedDocument, storedMarkdown } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { switchOffSystem } from './support/switched-off.ts'
import { waitsAtHome, wayFromHome } from './support/waits.ts'

const EDITOR = 'editor@acme.test'
const EXPERT = 'member@acme.test'
const OTHER = 'admin@acme.test'
const VIEWER = 'viewer@acme.test'
const KEY = 'EXP'
const w = (key: string, values?: Record<string, string | number>) => en(`specs.expertInterviews.${key}`, values)

const ORDERS = 'A customer orders up to 40 cakes a day.'
const FEATURE = ['# Orders', '', '## Requirements', '', `- REQ-ORD-001: ${ORDERS}`, '- REQ-ORD-002: An order is confirmed by phone.', ''].join('\n')
const CODE = 'src/orders/limit.ts'

const at = (team: SpecsTeam, path: string) => `${specsPaths.project(team.orgSlug, KEY)}${path}`
const interviewAt = (team: SpecsTeam, id: string) => at(team, `/checks/interviews/${id}`)
const card = (page: Page) => page.locator('[data-expert-question]')
const words = (page: Page) => card(page).getByRole('heading', { level: 2 })
const statement = (page: Page, what: string) => page.locator(`[data-expert-statement-what="${what}"]`)
const left = (page: Page, questions: number, statements = 0) => page.locator(`[data-expert-questions="${questions}"][data-expert-statements="${statements}"]`)
const pageState = (page: Page, state: string) => page.locator(`[data-interview-page-state="${state}"]`)
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
const nameOf = async (team: SpecsTeam, email: string) => (await clientOf(team).call('orgs.members.list', { params: { orgId: team.orgId }, query: {} })).items.find((m) => m.userId === team.people[email]!.userId)!.displayName!

/** Runs SQL with the stack's own database login (`infra/.env.local`, never printed); the rows are this test's own. */
const systemSql = (statements: string[]) =>
  platformScript(['-e', ['const sql = new Bun.SQL(process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL, { max: 1 })', `for (const q of ${JSON.stringify(statements)}) await sql.unsafe(q)`, 'await sql.close()'].join('\n')])
const text = (value: string | null) => (value === null ? 'null' : `'${value.replaceAll("'", "''")}'`)
const list = (values: readonly string[]) => `array[${values.map(text).join(',')}]::text[]`

interface Asked {
  id?: string
  kind?: string
  question: string
  context?: string
  example?: string
  options?: string[]
  documentId?: string | null
}

/** The questions as the agent leaves them for the editor. */
async function questionsWritten(team: SpecsTeam, projectId: string, by: string, expert: string, questions: readonly Asked[]): Promise<string> {
  const id = randomUUID()
  const all: Asked[] = [...questions, { kind: 'last', question: 'What did we not ask?' }]
  await systemSql([
    `insert into expert_interviews (id, org_id, project_id, expert_user_id, created_by, state, gaps, gaps_answered) values ('${id}', '${team.orgId}', '${projectId}', '${expert}', '${by}', 'draft', 9, 4)`,
    ...all.map((q, i) => `insert into expert_questions (id, org_id, project_id, interview_id, position, kind, question, context, example, options, document_id) values ('${q.id ?? randomUUID()}', '${team.orgId}', '${projectId}', '${id}', ${q.kind === 'last' ? 1_000_000 : (i + 1) * 1000}, '${q.kind ?? 'code'}', ${text(q.question)}, ${text(q.context ?? '')}, ${text(q.example ?? '')}, ${list(q.options ?? [])}, ${text(q.documentId ?? null)})`),
  ])
  return id
}

interface Made {
  questionId: string
  what: 'new' | 'change' | 'same' | 'reason'
  text: string
  documentId?: string | null
  ruleId?: string | null
  added?: string[]
}
/** What the agent makes of the answers: every answer is read, and these sentences wait for the person. */
const answersRead = (team: SpecsTeam, projectId: string, interviewId: string, made: readonly Made[]) =>
  systemSql([
    `update expert_questions set read_at = now() where org_id = '${team.orgId}' and interview_id = '${interviewId}' and state <> 'waiting'`,
    `update expert_interviews set error_code = null where org_id = '${team.orgId}' and id = '${interviewId}'`,
    ...made.map((m, i) => `insert into expert_statements (id, org_id, project_id, interview_id, question_id, position, what, document_id, rule_id, section, text, added) values ('${randomUUID()}', '${team.orgId}', '${projectId}', '${interviewId}', '${m.questionId}', ${i}, '${m.what}', ${text(m.documentId ?? null)}, ${text(m.ruleId ?? null)}, 'requirements', ${text(m.text)}, ${list(m.added ?? [])})`),
  ])

async function bakery(team: SpecsTeam, github?: FakeGithubHelpers) {
  const { orgId } = team
  const project = await createProject(team, { name: 'Bakery', key: KEY, visibility: 'private' })
  for (const [email, role] of [[EDITOR, 'editor'], [EXPERT, 'commenter'], [OTHER, 'commenter'], [VIEWER, 'viewer']] as const) if (team.people[email]) await addProjectMember(team, project.id, email, role)
  const owner = clientOf(team)
  const feature = await owner.call('specs.projectDocs.create', { params: { orgId, projectId: project.id }, body: { kind: 'feature', name: 'orders', title: 'Orders' } })
  await seedDocument(team, feature.id, FEATURE)
  if (github) {
    const { repositories } = await github.installApp(team.org, { repositories: ['billing-demo'] })
    await owner.call('specs.repositories.connect', { params: { orgId, projectId: project.id }, body: { gitRepositoryId: repositories[0]!.id } })
    await github.pushCommit(repositories[0]!.fullName, { [CODE]: 'export const cakesADay = 40\n' }, 'The limit')
    await owner.call('specs.sources.create', { params: { orgId, documentId: feature.id }, body: { anchor: 'REQ-ORD-001', target: { kind: 'code', path: CODE, lineFrom: 1, lineTo: 1, part: 'the limit' } } }, { idempotencyKey: randomUUID() })
  }
  const rules = (await owner.call('specs.featureRules.list', { params: { orgId, documentId: feature.id } })).items
  return { projectId: project.id, documentId: feature.id, ruleOf: (ref: string) => rules.find((r) => r.ref === ref)!.id }
}

test('whom to ask cannot be read: the page of the questions says so, and Retry brings the people', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EXPERT, orgRole: 'editor' }])
  const { page } = team.owner
  const { projectId } = await bakery(team)
  const interview = await questionsWritten(team, projectId, team.owner.userId, team.people[EXPERT]!.userId, [{ question: 'How many cakes a day?' }])
  const areas = /\/rule-checks\/areas(\?|$)/
  team.owner.consoleGuard.allow(/status of 500/)
  await page.route(areas, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'x' } } }))
  const notice = page.locator('[data-specs-problem="specs.project.notRead.choices"]')
  const who = page.getByRole('combobox', { name: w('start.who') })
  await openShown(page, team, interviewAt(team, interview), notice)
  await expect(who).toHaveCount(0)
  await page.unroute(areas)
  await notice.getByRole('button', { name: en('specs.project.retry'), exact: true }).click()
  await expect(who).toBeVisible()
  await expect(notice).toHaveCount(0)
})

test('RUL-5: the editor asks for questions by keyboard, changes them and sends them; refused without an AI connection; two editors at once; stopped and gone on with; who sees the page; the switch off; axe; 320 px', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: EXPERT, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const { projectId } = await bakery(team)
  const { page: editor, userId: editorId, consoleGuard } = team.people[EDITOR]!
  const { page: expert, userId: expertId } = team.people[EXPERT]!
  const viewer = team.people[VIEWER]!.page
  const EXPERT_NAME = await nameOf(team, EXPERT)

  await openShown(editor, team, at(team, '/checks/progress'), editor.locator('[data-interviews="0"]'))
  await expect(editor.locator('[data-interviews-none]')).toHaveText(w('list.none'))
  await editor.locator('[data-ask-expert]').focus()
  await editor.keyboard.press('Enter')
  const dialog = editor.locator('[data-settings-dialog="start-interview"]')
  await expect(dialog.locator('[data-expert-person]')).toBeVisible()
  await expect(dialog.locator('[data-expert-start]')).toBeDisabled()
  await dialog.locator('[data-expert-person]').selectOption(expertId)
  await dialog.locator('[data-expert-every="false"]').check()
  await expect(dialog.locator('[data-expert-start]')).toBeDisabled()
  await dialog.locator('[data-expert-feature]').check()
  await expectNoSeriousViolations(editor, { include: '[data-settings-dialog="start-interview"]' })
  consoleGuard.allow(/409/)
  await dialog.locator('[data-expert-start]').focus()
  await editor.keyboard.press('Enter')
  await expect(dialog.getByText(en('specs.agent.errors.agentNotReady'))).toBeVisible()
  await editor.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(editor.locator('[data-interviews="0"]')).toBeVisible()

  // the agent wrote three questions: the list has the interview at once, and nobody else hears of it
  const id = await questionsWritten(team, projectId, editorId, expertId, [
    { question: 'Why are there at most 40 cakes a day?', context: 'The number stands in the code without a reason.', example: 'A baker works eight hours.' },
    { question: 'Who switches the summer cakes on?', options: ['The shop manager', 'Purchasing'] },
    { question: 'What happens to a cake that nobody fetches?' },
  ])
  await editor.reload()
  await expect(editor.locator('[data-interview-state="draft"]')).toContainText(w('states.draft'))
  await editor.locator(`[data-interview="${id}"]`).getByRole('link', { name: EXPERT_NAME }).focus()
  await editor.keyboard.press('Enter')
  await expect(editor).toHaveURL(new RegExp(`${interviewAt(team, id)}$`))
  await expect(pageState(editor, 'draft')).toContainText(w('page.gaps_other', { found: 9, answered: 4 }))
  const draft = editor.locator('[data-draft-question]')
  await expect(draft).toHaveCount(3)
  await expect(editor.locator('[data-draft-last]')).toContainText(w('last'))
  await expectNoSeriousViolations(editor, { include: '[data-interview-page]' })
  await openShown(expert, team, at(team, '/checks'), expert.locator('[data-rule-checks]'))
  await expect(card(expert)).toHaveCount(0)

  // the second becomes the first, and the focus goes with it; the last is removed; one of one's own
  await draft.nth(1).locator('[data-draft="up"]').focus()
  await editor.keyboard.press('Enter')
  await expect(draft.nth(0).locator('[data-draft="question"]')).toHaveValue('Who switches the summer cakes on?')
  await expect(draft.nth(0).locator('[data-draft="down"]')).toBeFocused()
  await draft.nth(2).locator('[data-draft="remove"]').click()
  await expect(draft).toHaveCount(2)
  await expect(draft.nth(1).locator('[data-draft="question"]')).toBeFocused()
  await editor.locator('[data-draft-add]').click()
  await expect(draft.nth(2).locator('[data-draft="question"]')).toBeFocused()
  await editor.locator('[data-interview-send]').click()
  await expect(editor.locator('[data-draft-problem="empty"]')).toHaveText(w('draft.empty'))
  await expect(draft.nth(2).locator('[data-draft="question"]')).toBeFocused()
  await expect(pageState(editor, 'draft')).toBeVisible()
  await editor.keyboard.type('Who orders the flour?')
  await draft.nth(2).locator('[data-draft="options"]').fill('The baker')
  await expect(editor.locator('[data-draft-problem="oneOption"]')).toHaveText(w('draft.oneOption'))
  await draft.nth(2).locator('[data-draft="options"]').fill('The baker\nThe office')

  // somebody else changed them meanwhile: refused in words, and nothing typed is lost
  const owner = clientOf(team)
  const params = { orgId: team.orgId, projectId, interviewId: id }
  const now = await owner.call('specs.expertInterviews.get', { params })
  await owner.call('specs.expertInterviews.write', { params, body: { updatedAt: now.updatedAt, expertId, questions: now.questions.filter((q) => q.kind !== 'last').map((q) => ({ id: q.id, question: q.question, context: q.context, example: q.example, options: q.options })) } })
  await editor.locator('[data-interview-save]').click()
  await expect(editor.getByText(w('errors.changed'))).toBeVisible()
  await expect(draft.nth(2).locator('[data-draft="question"]')).toHaveValue('Who orders the flour?')
  await editor.setViewportSize({ width: 320, height: 720 })
  await expect.poll(() => sideways(editor)).toBeLessThanOrEqual(0)
  await editor.setViewportSize({ width: 1280, height: 800 })
  editor.once('dialog', (d) => void d.accept())
  await editor.reload()
  await expect(draft).toHaveCount(3)
  await draft.nth(0).locator('[data-draft="question"]').fill('Why are there at most 40 cakes a day, also in December?')
  await editor.locator('[data-interview-send]').click()
  await expect(pageState(editor, 'sent')).toContainText(w('states.sent'))
  await expect(editor.locator('[data-interview-said]')).toHaveText(w('page.wasSent'))
  await expect(draft).toHaveCount(0)

  // the person has them on the open page, their first page names them, and only the editor has the page about them
  await expect(words(expert)).toHaveText('Why are there at most 40 cakes a day, also in December?')
  await expect(expert.locator('[data-expert-example]')).toContainText('A baker works eight hours.')
  await openShown(expert, team, specsPaths.project(team.orgSlug, KEY), waitsAtHome(expert, 'expert_question'))
  await expect(waitsAtHome(expert, 'expert_question')).toContainText(en('specs.project.attention.expertQuestionsWaiting_other', { count: 4 }))
  for (const page of [expert, viewer]) await openShown(page, team, interviewAt(team, id), page.locator('[data-closed-to-role="editors"]'))
  await openShown(viewer, team, at(team, '/checks'), viewer.locator('[data-rule-checks]'))
  await expect(card(viewer)).toHaveCount(0)

  // stopped, the person is asked nothing; gone on with, they are at the same question
  await openShown(expert, team, at(team, '/checks'), card(expert))
  await expert.locator('[data-expert-text]').fill('Only two bakers')
  await editor.locator('[data-interview-stop]').click()
  await expect(pageState(editor, 'stopped')).toBeVisible()
  await expect(card(expert)).toHaveCount(0)
  await editor.locator('[data-interview-go-on]').click()
  await expect(pageState(editor, 'sent')).toBeVisible()
  await expect(expert.locator('[data-expert-text]')).toHaveValue('Only two bakers')

  await setFlag('specs.expert_interviews', '--deny-org', team.orgSlug)
  try {
    await openShown(expert, team, at(team, '/checks'), expert.locator('[data-rule-checks]'))
    await expect(card(expert)).toHaveCount(0)
    await openShown(editor, team, at(team, '/checks/progress'), editor.locator('[data-check-progress-page="ready"]'))
    await expect(editor.locator('[data-interviews]')).toHaveCount(0)
  } finally {
    await setFlag('specs.expert_interviews', '--remove-deny-org', team.orgSlug)
  }
})

test('RUL-5: five questions answered by keyboard at 320 px, with days in between and an answer changed; "Did we understand you?"; a suggestion, an open point, somebody else asked, a sentence without a feature; axe', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: EXPERT, orgRole: 'editor' }, { email: OTHER, orgRole: 'editor' }])
  const { projectId, documentId, ruleOf } = await bakery(team, fakeGithub)
  const { page: editor, userId: editorId } = team.people[EDITOR]!
  const { page: expert, userId: expertId } = team.people[EXPERT]!
  const { page: other, userId: otherId } = team.people[OTHER]!
  const [EXPERT_NAME, OTHER_NAME] = [await nameOf(team, EXPERT), await nameOf(team, OTHER)]
  const q = { why: randomUUID(), summer: randomUUID(), fetch: randomUUID(), flour: randomUUID() }
  const id = await questionsWritten(team, projectId, editorId, expertId, [
    { id: q.why, question: 'Why are there at most 40 cakes a day?', context: 'The number stands in the code without a reason.', example: 'A baker works eight hours.', documentId },
    { id: q.summer, question: 'Who switches the summer cakes on?', options: ['The shop manager', 'Purchasing'] },
    { id: q.fetch, question: 'What happens to a cake that nobody fetches?' },
    { id: q.flour, question: 'Who orders the flour?' },
  ])
  await clientOf(team).call('specs.expertInterviews.state', { params: { orgId: team.orgId, projectId, interviewId: id }, body: { to: 'sent' } })

  await expert.setViewportSize({ width: 320, height: 640 })
  await openShown(expert, team, at(team, '/checks'), card(expert))
  await expect(left(expert, 5)).toBeVisible()
  await expect(words(expert)).toHaveText('Why are there at most 40 cakes a day?')
  await expect(card(expert)).toContainText('Orders')
  await expect(expert.getByRole('heading', { level: 1 })).toHaveText(w('title'))
  await expectNoSeriousViolations(expert, { include: '[data-expert-questions]' })
  expect(await sideways(expert)).toBeLessThanOrEqual(0)

  // nothing written: said, and the field has the focus
  await expert.locator('[data-expert-send]').focus()
  await expert.keyboard.press('Enter')
  await expect(expert.locator('[data-expert-missing]')).toHaveText(w('card.missing'))
  await expect(expert.locator('[data-expert-text]')).toBeFocused()
  await expert.keyboard.type('It is 60 since we have a second oven.')
  await expert.keyboard.press('Tab')
  await expect(expert.locator('[data-expert-send]')).toBeFocused()
  await expert.keyboard.press('Enter')
  await expect(words(expert)).toHaveText('Who switches the summer cakes on?')
  await expect(words(expert)).toBeFocused()
  await expect(expert.locator('[data-expert-said]')).toHaveText(`${w('stored')} ${w('left_other', { count: 4 })}`)

  // an answer to choose, with a word more
  await expert.locator('[data-expert-option="Purchasing"]').focus()
  await expert.keyboard.press('Space')
  await expert.locator('[data-expert-text]').fill('On the first of May.')
  expect(await sideways(expert)).toBeLessThanOrEqual(0)
  await expert.locator('[data-expert-send]').click()

  // one is put off, and what was typed about it stays
  await expect(words(expert)).toHaveText('What happens to a cake that nobody fetches?')
  await expert.locator('[data-expert-text]').fill('We give')
  await expert.locator('[data-expert-later]').click()
  await expect(words(expert)).toHaveText('Who orders the flour?')
  await expert.locator('[data-expert-unknown]').focus()
  await expert.keyboard.press('Enter')
  await expect(expert.locator('[data-expert-who]')).toBeFocused()
  await expert.keyboard.type(`Ask ${OTHER_NAME}`)
  await expert.keyboard.press('Enter')
  await expect(left(expert, 2)).toBeVisible()

  // another day: the same place, and what was said can be changed
  await openShown(expert, team, specsPaths.project(team.orgSlug, KEY), waitsAtHome(expert, 'expert_question'))
  await wayFromHome(expert, 'expert_question').click()
  await expect(left(expert, 2)).toBeVisible()
  await expert.locator('[data-expert-earlier] summary').click()
  await expert.locator(`[data-expert-answer="${q.why}"] [data-expert-change]`).click()
  await expect(expert.locator('[data-expert-text]')).toHaveValue('It is 60 since we have a second oven.')
  await expert.locator('[data-expert-text]').fill('It is 60 a day since we have a second oven.')
  await expert.locator('[data-expert-send]').click()
  await expect(words(expert)).toHaveText('What happens to a cake that nobody fetches?')
  await expert.locator('[data-expert-text]').fill('We give it to the shelter after two days.')
  await expert.locator('[data-expert-send]').click()
  await expect(words(expert)).toHaveText(w('last'))
  await expect(expert.locator('[data-expert-later]')).toHaveCount(0)
  await expert.locator('[data-expert-text]').fill('A birthday cake is paid when it is ordered.')
  await expert.locator('[data-expert-send]').click()
  await expect(expert.locator('[data-expert-thanks]')).toBeVisible()
  await expect(expert.locator('[data-expert-thanks] h2')).toBeFocused()

  await expert.locator('[data-rule-checks-show="answered"]').click()
  await expect(expert.locator('[data-expert-answers="5"]')).toContainText('A birthday cake is paid when it is ordered.')

  // the agent could not read four of them without an AI connection ("I do not know" needs no reading): the editor is told
  await openShown(editor, team, interviewAt(team, id), pageState(editor, 'sent'))
  await expect(editor.locator('[data-interview-unread="4"]')).toBeVisible()
  await expect(editor.locator(`[data-interview-question="${q.summer}"] [data-interview-answer]`)).toContainText('Purchasing')

  const last = (await clientOf(team).call('specs.expertInterviews.get', { params: { orgId: team.orgId, projectId, interviewId: id } })).questions.at(-1)!.id
  await answersRead(team, projectId, id, [
    { questionId: q.why, what: 'change', text: 'A customer orders up to 60 cakes a day.', documentId, ruleId: ruleOf('REQ-ORD-001') },
    { questionId: q.fetch, what: 'new', text: 'A cake that nobody fetches goes to the shelter after two days.', documentId },
    { questionId: q.summer, what: 'new', text: 'Purchasing switches the summer cakes on.', documentId: null },
    { questionId: last, what: 'new', text: 'A birthday cake is paid online when it is ordered.', documentId, added: ['online'] },
  ])
  await openShown(expert, team, at(team, '/checks'), left(expert, 0, 4))
  await expect(statement(expert, 'change')).toContainText(ORDERS)
  await expect(expert.locator('[data-statement-note="code"]')).toHaveText(w('statement.code'))
  await expectNoSeriousViolations(expert, { include: '[data-expert-statements]' })
  expect(await sideways(expert)).toBeLessThanOrEqual(0)
  await expert.locator('[data-statement-yes]').focus()
  await expert.keyboard.press('Enter')
  await expect(left(expert, 0, 3)).toBeVisible()
  await expect(expert.locator('[data-expert-statement-text]')).toBeFocused()

  // corrected in one's own words
  await expect(expert.locator('[data-expert-statement-text]')).toHaveText('A cake that nobody fetches goes to the shelter after two days.')
  await expert.locator('[data-statement-correct]').click()
  await expect(expert.locator('[data-statement-right]')).toBeFocused()
  await expert.locator('[data-statement-right]').fill('A cake that nobody fetches goes to the shelter after two working days.')
  await expert.locator('[data-statement-yes]').click()
  await expect(left(expert, 0, 2)).toBeVisible()
  await expert.locator('[data-statement-yes]').click()
  await expect(left(expert, 0, 1)).toBeVisible()
  await expect(expert.locator('[data-statement-note="added"]')).toContainText('online')
  await expert.locator('[data-statement-no]').click()
  await expect(expert.locator('[data-expert-thanks]')).toBeVisible()

  // what became of each, on the open page of the editor
  await expect(pageState(editor, 'done')).toBeVisible()
  await expect(editor.locator('[data-statement-outcome="point"]')).toContainText('A customer orders up to 60 cakes a day.')
  await expect(editor.locator('[data-statement-outcome="pending"]')).toContainText('after two working days.')
  await expect(editor.locator('[data-statement-state="refused"]')).toContainText(w('outcome.wrong'))
  const lost = editor.locator('[data-statement-outcome="no_feature"]')
  await expect(lost).toContainText(w('outcome.noFeature'))
  await expectNoSeriousViolations(editor, { include: '[data-interview-page]' })
  await lost.locator('[data-place-feature]').selectOption(documentId)
  await lost.locator('[data-place-again]').click()
  await expect(editor.locator('[data-statement-outcome="pending"]')).toHaveCount(2)

  // "I do not know, ask ...": they are the first choice, and have the question at once
  const pass = editor.locator(`[data-pass-question="${q.flour}"]`)
  await expect(pass.locator('[data-expert-person]')).toHaveValue(otherId)
  await pass.locator('[data-pass-submit]').click()
  await expect(editor.locator(`[data-interview-passed="${otherId}"]`)).toHaveText(w('pass.passed', { name: OTHER_NAME }))
  await openShown(other, team, at(team, '/checks'), card(other))
  await expect(words(other)).toHaveText('Who orders the flour?')

  // the open point has both sides, and the suggestion stands in the document in the person's name
  await editor.locator('[data-statement-point]').click()
  await expect(editor.locator('[data-open-point="OP-1"]')).toContainText('A customer orders up to 60 cakes a day.')
  expect(await storedMarkdown(team, documentId)).toBe(FEATURE)
  await openShown(editor, team, at(team, '/features/orders'), editor.locator('[data-editor-ready="true"]'))
  await expect(editorContent(editor)).toContainText('after two working days.')
  const { items } = await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: {} })
  expect(items.map((s) => s.authorName).sort()).toEqual([EXPERT_NAME, await nameOf(team, EDITOR)].sort())

  // #2544: once the system is switched off the Editor reads the questions and answers still, and nothing of it can be changed
  await switchOffSystem(team.orgId, projectId)
  await openShown(other, team, at(team, '/checks'), other.locator('[data-expert-read-only]'))
  await expect(other.locator('[data-expert-read-only]')).toHaveText(en('specs.closing.note.onlyRead'))
  await openShown(editor, team, at(team, '/checks/progress'), editor.locator(`[data-interview="${id}"]`))
  await expect(editor.locator('[data-ask-expert]')).toHaveCount(0)
  await editor.locator(`[data-interview="${id}"]`).getByRole('link').click()
  await expect(pageState(editor, 'done')).toBeVisible()
  await expect(editor.locator('[data-statement-outcome="point"]')).toContainText('A customer orders up to 60 cakes a day.')
  await expect(editor.locator('[data-interview-answer]')).not.toHaveCount(0)
  await expect(editor.locator('[data-interview-page] button, [data-interview-page] select')).toHaveCount(0)
  await expectNoSeriousViolations(editor, { include: '[data-interview-page]' })
  await editor.setViewportSize({ width: 320, height: 640 })
  await expect.poll(() => sideways(editor)).toBeLessThanOrEqual(0)
})

test('RUL-5: once every sentence is read, the next one waits behind the questions and does not take the place of the one that is asked', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: EXPERT, orgRole: 'editor' }])
  const { projectId, documentId } = await bakery(team)
  const { page: expert, userId: expertId } = team.people[EXPERT]!
  const [bake, fetch] = [randomUUID(), randomUUID()]
  const id = await questionsWritten(team, projectId, team.people[EDITOR]!.userId, expertId, [{ id: bake, question: 'When do you bake?' }, { id: fetch, question: 'What happens to a cake that nobody fetches?' }])
  await clientOf(team).call('specs.expertInterviews.state', { params: { orgId: team.orgId, projectId, interviewId: id }, body: { to: 'sent' } })
  await openShown(expert, team, at(team, '/checks'), card(expert))
  await expert.locator('[data-expert-text]').fill('At night.')
  await expert.locator('[data-expert-send]').click()
  await expect(left(expert, 2)).toBeVisible()
  await answersRead(team, projectId, id, [{ questionId: bake, what: 'new', text: 'Cakes are baked at night.', documentId }])
  await reloadShown(expert, team, expert.locator('[data-expert-switch="statements"]'))
  await expert.locator('[data-expert-switch="statements"]').click()
  await expert.locator('[data-statement-yes]').click()
  await expect(words(expert)).toHaveText('What happens to a cake that nobody fetches?')

  // a sentence comes while the person is at the questions again: the next question is asked, and the sentence is one click away
  await answersRead(team, projectId, id, [{ questionId: bake, what: 'new', text: 'Nobody bakes by day.', documentId }])
  await expert.locator('[data-expert-text]').fill('We give it to the shelter.')
  await expert.locator('[data-expert-send]').click()
  await expect(left(expert, 1, 1)).toBeVisible()
  await expect(words(expert)).toHaveText(w('last'))
  await expert.locator('[data-expert-switch="statements"]').click()
  await expect(expert.locator('[data-expert-statement-text]')).toHaveText('Nobody bakes by day.')
})
