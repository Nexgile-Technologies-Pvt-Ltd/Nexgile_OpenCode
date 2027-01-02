/**
 * SHL-3 (#1873): "Waits for you" on a project's home, on the local stack.
 *
 * - One of each kind: the button of the first line is pressed again and again. Each opens the place where the thing is
 *   done with one press, the thing is done there, and coming back its line is gone, without a reload, until nothing waits.
 * - In real documents: the open comment, the two sides of a difference, the suggestion and the approval stand in view, two of them in
 *   the same document.
 * - Somebody was faster: the place opens and a line says who and when. Not today: with its way back, in a second tab too.
 * - 0, 1, 5, 6 and 300 lines; one kind of them; a list, a part of it and a press that fail or take 3 seconds.
 * - A Viewer, a deputy, somebody of another organisation.
 * - From 320 to 1440 pixels, light and dark, by keyboard; the agent's box holds the question and nothing is sent.
 */
import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { PROJECT_WAIT_KINDS, type ProjectWaitKind } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signedInRequestContext } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { toastsHere } from '../support/toasts.ts'
import { shareConnection } from './support/chat-turns.ts'
import { basketDifference, basketShop, found, marksOn, QUESTION, REQUIREMENT } from './support/differences.ts'
import { alertCard, putAside } from './support/page-alerts.ts'
import { seedDocuments } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openShown, reloadShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'
import { uploadFile } from './support/meeting.ts'
import { makeWaits, type MakeWait } from './support/waits.ts'

const EDITOR = 'editor@acme.test'
const MIA = 'member@acme.test'
const VIEWER = 'viewer@acme.test'
const OUTSIDE = 'member@globex.test'
const soon = { timeout: 15_000 }

const w = (key: string, values?: Record<string, string | number>) => en(`specs.project.waits.${key}`, values)
const home = (team: SpecsTeam, key: string) => specsPaths.project(team.orgSlug, key)
const card = (page: Page) => page.locator('section[data-waits]')
const read = (page: Page, count?: number) => page.locator(count === undefined ? 'section[data-waits]:not([data-waits=""])' : `section[data-waits="${count}"]`)
const rows = (page: Page) => page.locator('[data-wait]')
const row = (page: Page, kind: ProjectWaitKind) => page.locator(`[data-wait-kind="${kind}"]`)
const kinds = (page: Page) => rows(page).evaluateAll((all) => all.map((li) => (li as HTMLElement).dataset.waitKind))
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
/** The page was not loaded again since `mark`. */
const mark = (page: Page) => page.evaluate(() => void ((window as unknown as { still: boolean }).still = true))
const isSamePage = (page: Page) => page.evaluate(() => (window as unknown as { still?: boolean }).still === true)

/** The team with a project of one Editor, for whom things wait, and the ids that a maker needs. */
async function shopOf(team: SpecsTeam, key: string, person = EDITOR) {
  const project = await createProject(team, { name: 'Web shop', key })
  await addProjectMember(team, project.id, person, 'editor')
  return { project, url: home(team, key), o: { orgId: team.orgId, projectId: project.id, person: userIdOf(team, person), other: team.owner.userId }, page: team.people[person]!.page }
}

/** Two documents of a spec; the passages that something is about stand far down. */
async function savedBasket(team: SpecsTeam, projectId: string, name = 'Saved basket') {
  const spec = await createSpec(team, projectId, { name, type: 'feature' })
  const documentOf = (kind: string) => spec.documents.find((d) => d.kind === kind)!.id
  const many = Array.from({ length: 24 }, (_, i) => `${i + 1}. WHEN basket number ${i + 1} is opened THE SYSTEM SHALL show what is in it`)
  await seedDocuments(team, [
    { document: documentOf('requirements'), markdown: ['# Requirements Document', '', '## Requirements', '', '### Requirement 1: The basket stays', '', '#### Acceptance Criteria', '', `1. ${REQUIREMENT}`, ...many.map((line, i) => line.replace(/^\d+/, String(i + 2))), ''].join('\n') },
    { document: documentOf('design'), markdown: ['# Design Document', '', '## Overview', '', ...many.map((line) => `${line.slice(line.indexOf('WHEN'))}.\n`), '## Clearing job', '', 'The job runs every night.', ''].join('\n') },
  ])
  return { spec, requirements: documentOf('requirements'), design: documentOf('design') }
}

/** Notes of a meeting, with the words that its decision rests on. */
const aMeetingFile = (team: SpecsTeam, projectId: string) => uploadFile({ team, params: { orgId: team.orgId, projectId } }, 'Weekly.md', Buffer.from('# Weekly\n\nWe take gift cards.\n'), 'text/markdown')

/** The Owner suggests other words at the end of the design. */
const suggestHourly = (team: SpecsTeam, design: string) =>
  clientOf(team).call('specs.suggestions.create', { params: { orgId: team.orgId, documentId: design }, body: { kind: 'replace', anchor: { quote: { exact: 'The job runs every night.' } }, text: 'The job runs every hour.' } })

/** Says that there is nothing to decide about the open point that is shown. */
async function dismiss(page: Page): Promise<void> {
  await page.locator('[data-point-action="dismiss"]').click()
  const dialog = page.getByRole('dialog', { name: en('specs.openPoints.dismiss.title', { key: (await page.locator('[data-open-point]').getAttribute('data-open-point'))! }) })
  await dialog.locator('textarea').fill('Both say the same.')
  await dialog.getByRole('button', { name: en('specs.openPoints.dismiss.submit') }).click()
  await expect(page.locator('[data-open-point-state="dismissed"]')).toBeVisible()
}

/** What each button opens, and how the thing is done there by hand. */
/** The question beside the document, with its **Approve** (PGE-2). */
const approveOf = (page: Page, kind: 'requirements') =>
  page.getByRole('group', { name: en('specs.frame.alert.approve.title', { file: en(`specs.approvals.document.${kind}`) }) }).getByRole('button', { name: en('specs.approvals.actions.approve'), exact: true })

const PLACES: Readonly<Record<ProjectWaitKind, { opens(page: Page): Locator; does(page: Page): Promise<void> }>> = {
  urgent_fix: {
    opens: (page) => page.locator('[data-urgent-fix]'),
    async does(page) {
      await page.locator('[data-urgent-withdraw-open]').click()
      await page.locator('[data-urgent-withdraw-note]').fill('It was planned')
      await page.locator('[data-urgent-withdraw]').click()
      await expect(page.locator('[data-urgent-closed]')).toBeVisible()
    },
  },
  contract_clause: {
    opens: (page) => page.locator('[data-settings-dialog="demand"]'),
    async does(page) {
      const dialog = page.locator('[data-settings-dialog="demand"]')
      await dialog.locator('[data-demand-field="state"]').selectOption('refused')
      await dialog.locator('[data-demand-field="reason"]').fill('It is not part of the contract any more')
      await dialog.locator('[data-demand-save]').click()
      await expect(dialog).toHaveCount(0)
    },
  },
  restricted_text: {
    opens: (page) => page.locator('[data-held-text]'),
    async does(page) {
      await page.locator('[data-held-cancel]').click()
      await expect(page.locator('[data-held-text]')).toHaveCount(0)
    },
  },
  expert_question: {
    opens: (page) => page.locator('[data-expert-question]'),
    async does(page) {
      for (const left of [1, 0]) {
        await page.locator('[data-expert-text]').fill('Nothing, the shop sleeps.')
        await page.locator('[data-expert-send]').click()
        // after the last one an agent writes down what was said, which takes minutes where no runner answers
        await expect(left ? page.locator(`[data-expert-questions="${left}"]`) : page.locator('[data-expert-thanks], [data-expert-wait]')).toBeVisible()
      }
    },
  },
  rule_check: {
    // the rules come first here, whatever questions wait beside them
    opens: (page) => page.locator('[data-rule-check] [data-answer="right"]'),
    async does(page) {
      // a press in the first moment of a rule does nothing; one whose answer is on its way takes the button away
      await expect(async () => {
        const right = page.locator('[data-rule-check] [data-answer="right"]')
        if (await right.count() > 0) await right.click({ timeout: 1_000 })
        await expect(page.locator('[data-rule-checks-empty="done"]')).toBeVisible({ timeout: 1_000 })
      }).toPass(soon)
      // the sample waits still, so it thanks for the answer and names what is left
      await expect(page.locator('[data-rule-checks-empty="done"]')).toContainText(en('specs.ruleChecks.empty.thanks_one', { answered: 1 }))
      await expect(page.locator('[data-rule-checks-sample="3"]')).toBeVisible()
    },
  },
  rule_sample: {
    // on the page of the old system, the step with the experts open
    opens: (page) => page.locator('[data-grade-rule] [data-grade="right"]'),
    async does(page) {
      const rule = page.locator('[data-grade-rule]')
      for (let left = 3; left > 0; left--) {
        await expect(rule).toBeVisible()
        const id = (await rule.getAttribute('data-grade-rule'))!
        // a press in the first moment of a rule does nothing; one whose answer is on its way takes the rule away
        await expect(async () => {
          const right = page.locator(`[data-grade-rule="${id}"] [data-grade="right"]`)
          if (await right.count() > 0) await right.click({ timeout: 1_000 })
          await expect(page.locator(`[data-grade-rule="${id}"]`)).toHaveCount(0, { timeout: 1_000 })
        }).toPass(soon)
      }
      await expect(rule).toHaveCount(0)
    },
  },
  question_set: {
    opens: (page) => page.locator('[data-answer-sheet="ready"]'),
    async does(page) {
      await page.locator('[data-answer-words]').fill('The customer')
      await page.locator('[data-answer-next]').click()
      await expect(page.getByText(en('specs.questionSets.mine.thanks'))).toBeVisible()
    },
  },
  automation_call: {
    opens: (page) => page.locator('[data-run-call-approve]'),
    async does(page) {
      await page.locator('[data-run-call-reject]').click()
      await page.locator('[data-run-call-reject-confirm]').click()
      await expect(page.locator('[data-run-call-approve]')).toHaveCount(0)
    },
  },
  late_items: {
    // one alone opens itself; of several the list (below)
    opens: (page) => page.locator('[data-item-field="status"]'),
    async does(page) {
      await page.locator('[data-item-field="status"]').selectOption('done')
      await expect(page.locator('[data-item-field="status"]')).toHaveValue('done')
    },
  },
  blocked_item: {
    opens: (page) => page.locator('[data-item-field="status"]'),
    async does(page) {
      await page.locator('[data-item-field="status"]').selectOption('in_progress')
      await expect(page.getByText('The bank has not answered.')).toHaveCount(0)
    },
  },
  comment: {
    opens: (page) => page.locator('[data-comment-thread-view]').getByText('How long does the basket stay?'),
    async does(page) {
      const view = page.locator('[data-comment-thread-view]')
      await view.locator('[data-comment-input]').last().fill('For 90 days.')
      await view.locator('[data-comment-send]').last().click()
      await expect(view.locator('[data-comment-id]')).toHaveCount(2)
    },
  },
  approval: {
    opens: (page) => approveOf(page, 'requirements'),
    async does(page) {
      await approveOf(page, 'requirements').click()
      await page.locator('[data-approve-confirm]').click()
      await expect(page.locator('[data-approve-confirm]')).toHaveCount(0)
    },
  },
  open_point: {
    // REG-1: the page of the point
    opens: (page) => page.locator('[data-open-point] [data-point-heading]').filter({ hasText: 'Is a basket kept for 30 or for 90 days?' }),
    does: (page) => dismiss(page),
  },
  refused_feedback: {
    // BTN-3: the page Connect, with the address that somebody wanted to send from
    opens: (page) => page.locator('[data-connect-refused="https://shop.example"]'),
    async does(page) {
      await page.locator('[data-connect-allow]').click()
      await expect(page.locator('[data-connect-allowed="https://shop.example"]')).toBeVisible()
      await expect(page.locator('[data-connect-refused]')).toHaveCount(0)
    },
  },
  difference: {
    opens: (page) => page.locator('[data-difference-page] [data-difference-press="code_wrong"]'),
    async does(page) {
      await page.locator('[data-difference-press="code_wrong"]').first().click()
      await expect(page.locator('[data-difference-result]')).toBeVisible()
    },
  },
  wrong_code: {
    // the bug that a decision about the code made: its work item
    opens: (page) => page.locator('[data-item-field="status"]'),
    async does(page) {
      // nobody's: "Assign" has the choice of the person open, and the address says it no longer
      const person = page.locator('[data-item-field="assignee"]')
      if ((await person.inputValue()) === '') {
        await expect(person).toBeFocused()
        // seen also by who came with the mouse
        await expect(person).toHaveCSS('outline-style', 'solid')
        expect(new URL(page.url()).search).toBe('')
      }
      await page.locator('[data-item-field="status"]').selectOption('in_progress')
      await expect(page.locator('[data-item-field="status"]')).toHaveValue('in_progress')
    },
  },
  reworded_item: {
    // QAL-1: the item, with what its requirement said before and says now
    opens: (page) => page.locator('[data-item-changed]'),
    async does(page) {
      await page.locator('[data-item-still-fits]').click()
      await expect(page.locator('[data-item-changed]')).toHaveCount(0)
    },
  },
  sent_page: {
    // BIG-3: the pages of the agent that somebody sent, with their text and **Take over** on the same page
    opens: (page) => page.locator('[data-take-over-list] [data-page-to-take]').filter({ hasText: 'Basket 1' }),
    async does(page) {
      await page.locator('[data-page-to-take] [data-page-take]').first().click()
      await expect(page.locator('[data-page-taken]')).toHaveCount(1, { timeout: 20_000 })
      await expect(page.locator('[data-page-to-take]')).toHaveCount(0)
    },
  },
  long_run: {
    // WLK-1: the pages of a run that wrote the product and that nobody took over yet
    opens: (page) => page.locator('[data-take-over-list] [data-page-to-take]').filter({ hasText: 'Room 1' }),
    async does(page) {
      await page.locator('[data-page-to-take] [data-page-take]').first().click()
      await expect(page.locator('[data-page-taken]')).toHaveCount(1, { timeout: 20_000 })
      await expect(page.locator('[data-page-to-take]')).toHaveCount(0)
    },
  },
  past_work: {
    // PAS-2: the finished items that nobody took over yet
    opens: (page) => page.locator('[data-past-take-over="1"]'),
    async does(page) {
      await page.locator('[data-past-take-over]').click()
      await expect(page.locator('[data-past-take-over]')).toHaveCount(0, { timeout: 20_000 })
    },
  },
  written_page: {
    // BIG: the pages of the agent in a chat of theirs, all on one page
    opens: (page) => page.locator('[data-take-over-list] [data-page-to-take]').filter({ hasText: 'Shelf 1' }),
    async does(page) {
      await page.locator('[data-page-to-take] [data-page-take]').first().click()
      await expect(page.locator('[data-page-taken]')).toHaveCount(1, { timeout: 20_000 })
      await expect(page.locator('[data-page-to-take]')).toHaveCount(0)
    },
  },
  chat_question: {
    // GRN-2: the card of the chat, on the page of the agent; with the full depth it asks one question at a time (EAS-2)
    opens: (page) => page.locator('[data-project-ask] [data-questions-state="open"] [data-one-question]'),
    async does(page) {
      for (const at of [1, 2]) {
        await expect(page.locator(`[data-one-question-at="${at}"]`)).toBeVisible()
        // the next question takes the focus: words that are written before that stand nowhere
        if (at > 1) await expect(page.locator('[data-course-question]')).toBeFocused()
        await page.locator('[data-course-own]').fill('For 30 days.')
        // a press in the first third of a second is the second one on the question before (EAS-2)
        await holds(() => page.locator('[data-one-question]').getAttribute('data-one-question-at'), String(at), 400, 'the question that is asked')
        await page.locator('[data-course-take]').click()
      }
      await expect(page.locator('[data-one-question]')).toHaveCount(0)
    },
  },
  page_alert: {
    // PGE-6: the page with the card of what is not finished
    // while the agent works at the answer of a line before this one, one line stands for the cards (PGE-6)
    opens: (page) => alertCard(page, 'untested').or(page.locator('[data-document-alerts-folded]')),
    async does(page) {
      const folded = page.locator('[data-document-alerts-folded]')
      // the line unfolds by itself once the agent is through, also under the pointer
      await expect(async () => {
        if (await folded.isVisible()) await folded.click({ timeout: 1_000 })
        await expect(alertCard(page, 'untested')).toBeVisible({ timeout: 1_000 })
      }).toPass({ timeout: 45_000 })
      await putAside(page, 'untested', 'not_a_problem')
    },
  },
  old_system: {
    // OLD-1: the old system with the step that is next; what is no old system after all is taken away
    opens: (page) => page.locator('[data-old-step-work="read"]'),
    async does(page) {
      await page.locator('[data-page-bar-menu]').click()
      await page.locator('[data-bar-entry="delete"]').click()
      await page.locator('dialog[open]').getByRole('button', { name: en('specs.oldSystem.delete.save') }).click()
      await expect(page.locator('[data-old-system]')).toHaveCount(0)
    },
  },
  status_proposal: {
    opens: (page) => page.locator('[data-proposal-reject]'),
    async does(page) {
      await page.locator('[data-proposal-reject]').click()
      await expect(page.locator('[data-proposal-reject]')).toHaveCount(0)
    },
  },
  meeting: {
    opens: (page) => page.locator('[data-meeting-card]').getByText('A page for gift cards.'),
    async does(page) {
      await page.locator('[data-meeting-suggest="1"]').click()
      await expect(page.locator('[data-meeting-result="page"]')).toBeVisible()
    },
  },
  skill_proposal: {
    opens: (page) => page.locator('[data-side-sheet^="proposal"]').getByText('Name the case that it fails.'),
    async does(page) {
      const sheet = page.locator('[data-side-sheet^="proposal"]')
      await sheet.getByRole('button', { name: en('specs.automations.learned.reject.open') }).click()
      await sheet.getByRole('button', { name: en('specs.automations.learned.reject.do') }).click()
      await expect(sheet.locator('[data-proposal-decided]')).toBeVisible()
    },
  },
  proposed_point: {
    // REG-1.2: the page of the one that there is
    opens: (page) => page.locator('[data-open-point] [data-point-heading]').filter({ hasText: 'Who may empty a basket?' }),
    does: (page) => dismiss(page),
  },
  suggestion: {
    opens: (page) => page.locator('[data-suggestion-id]').getByText(/every hour|take gift cards/).first(),
    async does(page) {
      await page.locator('[data-suggestion-id] [data-suggestion-reject]').first().click()
      await expect(page.locator('[data-suggestion-reject]')).toHaveCount(0)
    },
  },
}

const IN_ORDER = ['urgent_fix', 'late_items', 'contract_clause', 'restricted_text', 'expert_question', 'sent_page', 'rule_check', 'rule_sample', 'question_set', 'automation_call', 'blocked_item', 'comment', 'approval', 'open_point', 'refused_feedback', 'wrong_code', 'difference', 'reworded_item', 'long_run', 'chat_question', 'page_alert', 'old_system', 'status_proposal', 'meeting', 'skill_proposal', 'proposed_point', 'written_page', 'past_work', 'suggestion'] as const satisfies readonly ProjectWaitKind[]

test('one of each kind: the first button of the home opens the exact place, the thing is done there, and coming back the line is gone, until nothing waits', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  await shareConnection(team, await scriptedModel(() => undefined, { reply: 'ok' }))
  // pages that somebody sent are there with the full depth only (BIG-3)
  await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
  const { project, url, o, page } = await shopOf(team, 'EACH')
  const real = await savedBasket(team, project.id)
  const meeting = await aMeetingFile(team, project.id)
  await makeWaits(o, [['oneOfEach', { specId: real.spec.id, requirements: real.requirements, design: real.design, meeting }]])
  await suggestHourly(team, real.design)
  const { items } = await clientOf(team).call('specs.specs.list', { params: { orgId: team.orgId, projectId: project.id }, query: {} })
  const texts = await Promise.all(([['Pay by card', 'take a card'], ['Count the stock', 'count what is in stock']] as const).map(async ([title, does]) => {
    const { documents } = await clientOf(team).call('specs.specs.get', { params: { orgId: team.orgId, specId: items.find((s) => s.title === title)!.id } })
    return { document: documents.find((d) => d.kind === 'requirements')!.id, markdown: `# Requirements Document\n\n## Requirements\n\n### Requirement 1: ${title}\n\n#### Acceptance Criteria\n\n1. THE SYSTEM SHALL ${does}\n` }
  }))
  await seedDocuments(team, texts)
  // an agreed text without a test would wait as one more thing (PGE-6): this one has its test
  await clientOf(team).call('specs.testCases.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'A card is taken', status: 'active', steps: [{ action: 'Pay by card', expected: 'It is taken' }], criteria: [`${items.find((s) => s.title === 'Pay by card')!.slug}:1.1`] } })

  await openShown(page, team, url, read(page, IN_ORDER.length))
  await mark(page)
  const waiting: ProjectWaitKind[] = [...IN_ORDER]
  for (let at = 0; at < waiting.length; at++) {
    const kind = waiting[at]!
    const shown = waiting.slice(at, at + 5)
    // what the agent makes of the meeting are suggestions in the name of who asked for them: they wait in their turn
    if (kind === 'meeting') waiting.push('suggestion')
    // to say that the code is wrong makes a bug that nobody has, which waits for who runs the project
    if (kind === 'difference') waiting.splice(at + 1, 0, 'wrong_code')
    const after = waiting.slice(at + 1)
    await test.step(`${at + 1}: ${kind}`, async () => {
      await expect.poll(() => kinds(page), soon).toEqual(shown)
      // what it is about leads to the same place as the button
      await rows(page).first().locator(at % 2 === 0 ? '[data-wait-go]' : '[data-wait-title]').click()
      await expect(PLACES[kind].opens(page).first()).toBeInViewport({ timeout: 20_000 })
      await PLACES[kind].does(page)
      await page.goBack()
      await expect(read(page, after.length)).toBeVisible(soon)
      await expect(row(page, kind)).toHaveCount(after.filter((other) => other === kind).length)
      // one with a button waits for its turn behind those of other tests, and each of them stays some 15 seconds
      await expect(toastsHere(page)).toHaveCount(0, { timeout: 60_000 })
    })
  }
  await expect(card(page).locator('[data-waits-none]')).toContainText(w('none'))
  await expect(card(page).locator('[data-waits-last]')).toHaveCount(2)
  await expect(card(page).locator('[data-waits-walk]')).toHaveCount(0)
  expect(await isSamePage(page), 'no reload').toBe(true)
})

test('in real documents the open comment, the passage that differs, the suggestion and the approval stand in view with one press; two of them in the same document', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { project, url, page } = await shopOf(team, 'TEXT')
  const { spec, requirements, design } = await savedBasket(team, project.id)
  const at = { orgId: team.orgId, documentId: requirements }
  const quote = (exact: string) => ({ type: 'quote' as const, quote: { exact, prefix: '', suffix: '' } })
  const ask = `@[Eddie Editor](user:${userIdOf(team, EDITOR)})`
  await clientOf(team).call('specs.comments.createThread', { params: at, body: { anchor: quote('basket number 22 is opened'), body: `Which one is number 22, ${ask}?`, kind: 'unclear' } })
  await clientOf(team).call('specs.comments.createThread', { params: at, body: { anchor: quote('basket number 3 is opened'), body: `And number 3, ${ask}?` } })
  await suggestHourly(team, design)
  await clientOf(team).call('specs.approvals.updatePolicy', { params: { orgId: team.orgId, specId: spec.id }, body: { approvers: [userIdOf(team, EDITOR)] } })
  await clientOf(team).call('specs.phases.requestReview', { params: { orgId: team.orgId, specId: spec.id, phase: 'requirements' }, body: { userIds: [userIdOf(team, EDITOR)] } })
  const text = page.locator('[data-spec-editor-content]')
  const press = async (kind: ProjectWaitKind, words: string) => {
    await openShown(page, team, url, read(page))
    await row(page, kind).filter({ hasText: words }).locator('[data-wait-go]').click()
  }

  await openShown(page, team, url, read(page, 4))
  await expect(row(page, 'comment')).toHaveCount(2)
  // what is wrong with a passage has the chip that it has in its text
  await expect(row(page, 'comment').first()).toContainText(en('specs.pieces.kind.unclear'))
  await expect(row(page, 'comment').first().locator('[data-wait-go]')).toHaveAccessibleName(w('of', { action: w('action.answer'), name: await row(page, 'comment').first().locator('[data-wait-title]').innerText() }))
  await expect(rows(page).first()).toContainText('Olivia Owner')

  const view = page.locator('[data-comment-thread-view]')
  for (const [words, passage] of [['Which one is number 22', 'basket number 22 is opened'], ['And number 3', 'basket number 3 is opened']] as const) {
    await press('comment', words)
    await expect(view.getByText(words)).toBeInViewport({ timeout: 20_000 })
    await expect(text.getByText(passage).first()).toBeInViewport(soon)
  }

  await press('suggestion', 'Saved basket')
  await expect(page.locator('[data-suggestion-id]').first()).toBeInViewport({ timeout: 20_000 })
  await expect(text.getByText('The job runs every').first()).toBeInViewport(soon)
  // also where the slide to it ends on its way, as it does in Safari when something above the text comes late
  await page.addInitScript(() => {
    const scroll = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (how) {
      if (typeof how !== 'object' || how.behavior !== 'smooth') scroll.call(this, how)
    }
  })
  await press('suggestion', 'Saved basket')
  await expect(text.getByText('The job runs every').first()).toBeInViewport({ timeout: 20_000 })

  await press('approval', 'Saved basket')
  await expect(approveOf(page, 'requirements')).toBeInViewport({ timeout: 20_000 })

  await test.step('a difference with the code: its question, with what each side says', async () => {
    const shop = await basketShop(team, fakeGithub, { [EDITOR]: 'editor' })
    await found(shop, [basketDifference(shop)])
    await expect.poll(async () => (await marksOn(shop, shop.requirements)).length, soon).toBe(1)
    const responsible = (await clientOf(team).call('specs.differences.get', { params: { orgId: team.orgId, projectId: shop.project.id, number: 1 } })).responsible
    const who = responsible?.userId === userIdOf(team, EDITOR) ? page : team.owner.page
    await openShown(who, team, home(team, shop.project.key), read(who))
    await expect(row(who, 'difference')).toContainText(w('chip.codeDiffers'))
    await row(who, 'difference').locator('[data-wait-go]').click()
    await expect(who.locator('[data-difference-page]').getByText(QUESTION).first()).toBeInViewport({ timeout: 20_000 })
    await expect(who.locator('[data-difference-side="requirement"]')).toContainText('90 days')
    await expect(who.locator('[data-difference-side="code"]')).toContainText('60')
  })
})

/** The home is told of changes at once, so its answer is held back while somebody else is faster. */
async function holdHome(page: Page, projectId: string): Promise<() => Promise<void>> {
  const answer = new RegExp(`/api/v1/orgs/[^/]+/spec-projects/${projectId}/(home|waits)(\\?|$)`)
  let open = () => {}
  const isOpen = new Promise<void>((done) => (open = done))
  await page.route(answer, async (route) => {
    await isOpen
    await route.continue().catch(() => {})
  })
  return async () => {
    open()
    await page.unroute(answer)
  }
}

test('somebody was faster a second ago: the button opens the place, and a line says who did it; a thing that is still there says nothing', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { project, url, o, page } = await shopOf(team, 'FAST')
  const { requirements, design } = await savedBasket(team, project.id)
  const [, item] = await makeWaits(o, [['aSuggestion', design], ['aBlockedItem', { title: 'Send the receipt' }], ['aComment', requirements, { body: 'How long does the basket stay?' }]])
  // a message of the inbox that arrives late is a toast, too
  const toast = page.locator('[data-sonner-toast]').filter({ hasText: w('done.by', { name: '', when: '' }).replace(/\.$/, '').trim() })

  await openShown(page, team, url, read(page, 3))
  const letGo = await holdHome(page, project.id)
  const { items } = await clientOf(team).call('specs.workItems.list', { params: { orgId: team.orgId, projectId: project.id }, query: {} })
  const blocked = items.find((i) => i.id === item)!
  await clientOf(team).call('specs.workItems.update', { params: { orgId: team.orgId, key: blocked.key }, body: { version: blocked.version, status: 'done' } })
  await row(page, 'blocked_item').locator('[data-wait-go]').click()
  await expect(page.locator('[data-item-field="status"]')).toHaveValue('done', { timeout: 20_000 })
  await expect(toast).toContainText('Olivia Owner')
  await expect(toast).toHaveCount(1)
  await letGo()
  await page.goBack()
  await expect(read(page, 2)).toBeVisible(soon)
  await expect(toast).toHaveCount(0, { timeout: 20_000 })

  // this one still waits
  await row(page, 'suggestion').locator('[data-wait-go]').click()
  await expect(page.locator('[data-suggestion-id]').first()).toBeVisible({ timeout: 20_000 })
  await holds(() => toast.count(), 0, 1_000, 'the lines that say who was faster')
})

test('Not today: the line goes, in a second tab too, and comes back with Undo, from the page of what was put off, and never twice', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { url, project, o, page } = await shopOf(team, 'LATER')
  const { requirements } = await savedBasket(team, project.id)
  await makeWaits(o, [['aBlockedItem', { title: 'Send the receipt' }], ['aBlockedItem', { title: 'Print the label' }], ['aComment', requirements, {}]])
  const put = (within: Page, title: string) => rows(within).filter({ hasText: title }).locator('[data-wait-put]')
  await openShown(page, team, url, read(page, 3))
  const second = await page.context().newPage()
  await openShown(second, team, url, read(second, 3))

  let asked = 0
  page.on('request', (request) => {
    if (request.method() === 'PUT' && request.url().includes('/put-off')) asked++
  })
  await put(page, 'Send the receipt').dblclick()
  await expect(read(page, 2)).toBeVisible()
  await expect(page.locator('[data-waits-said]')).toContainText('Send the receipt')
  await expect(page.locator('[data-waits-put-off]')).toHaveText(w('putOff_one', { count: 1 }))
  expect(asked, 'two presses ask once').toBe(1)
  await reloadShown(second, team, read(second, 2))
  await expect(put(second, 'Send the receipt')).toHaveCount(0)

  await page.locator('[data-waits-undo]').click()
  await expect(read(page, 3)).toBeVisible()
  await expect(page.locator('[data-waits-said] p')).toHaveCount(0)
  await expect(page.locator('[data-waits-put-off]')).toHaveCount(0)

  // put off again, and brought back where all of them stand
  await put(page, 'Print the label').press('Enter')
  await expect(read(page, 2)).toBeVisible()
  // the keyboard goes on at the line that took its place
  await expect(rows(page).nth(1).locator('[data-wait-put]')).toBeFocused()
  await page.locator('[data-waits-put-off]').click()
  await expect(page.locator('[data-waits-page]')).toBeVisible()
  await expect(rows(page)).toHaveCount(1)
  await expect(page.locator('[data-waits-only="put_off"]')).toHaveAttribute('aria-current', 'page')
  await rows(page).locator('[data-wait-put="back"]').click()
  await expect(rows(page)).toHaveCount(0)
  await expect(page.locator('[data-waits-none]')).toHaveText(w('nonePutOff'))
  await page.goBack()
  await expect(read(page, 3)).toBeVisible(soon)

  // everything put off, one after the other, while each answer takes its time: none of them shows up again
  const answers = `**/api/v1/orgs/${team.orgId}/spec-projects/${project.id}/home**`
  await page.route(answers, async (route) => {
    await new Promise((done) => setTimeout(done, 700))
    await route.continue().catch(() => {})
  })
  for (const [title, left] of [['Send the receipt', 2], ['Print the label', 1]] as const) {
    await put(page, title).click()
    await expect(read(page, left)).toBeVisible()
  }
  await holds(() => rows(page).count(), 1, 2_000, 'the lines that wait')
  await rows(page).locator('[data-wait-put]').click()
  await expect(read(page, 0)).toBeVisible()
  await page.unroute(answers)
  await expect(page.locator('[data-waits-none]')).toContainText(w('noneToday'))
  await second.close()
})

test('work whose last day is over is one line: of one the item itself, of several the list of just these, and what is blocked says it itself', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { url, o, page } = await shopOf(team, 'LATE')
  const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
  // no day here is one of those that are another day in another time zone
  await makeWaits(o, [['aLateItem', { title: 'Print the receipt', dueOn: day(-4) }], ['aLateItem', { title: 'Next month', dueOn: day(30) }], ['aLateItem', { title: 'Long done', dueOn: day(-9), status: 'done' }]])
  await openShown(page, team, url, read(page, 1))
  const late = row(page, 'late_items')
  await expect(late.locator('[data-wait-title]')).toContainText('Print the receipt')
  await expect(late.locator('[data-wait-go]')).toHaveText(w('action.finish'))
  await late.locator('[data-wait-go]').click()
  await expect(page.locator('[data-item-field="status"]')).toHaveValue('in_progress', { timeout: 20_000 })

  await makeWaits(o, [['aLateItem', { title: 'Send the label', dueOn: day(-6), status: 'backlog' }], ['aBlockedItem', { title: 'Ask the bank', dueOn: day(-3) }]])
  await openShown(page, team, url, read(page, 2))
  await expect(late.locator('[data-wait-title]')).toHaveText(w('lateItems_other', { count: 2 }))
  await expectNoSeriousViolations(page)
  await late.locator('[data-wait-go]').click()
  await expect(page).toHaveURL(/\/items\?view=mine&/)
  const listed = page.locator('[data-work-item-row]')
  await expect(listed).toHaveCount(2, { timeout: 20_000 })
  for (const title of ['Print the receipt', 'Send the label']) await expect(page.getByText(title)).toBeVisible()
  await expect(page.getByText('Ask the bank')).toHaveCount(0)
})

test('0, 1, 5, 6 and 300 lines, one kind of them, two for the same document, and an address that asks for a kind that is none', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { project, url, o, page } = await shopOf(team, 'MANY')
  const { requirements } = await savedBasket(team, project.id)
  await openShown(page, team, url, read(page, 0))
  await expect(page.locator('[data-waits-none]')).toContainText(w('noneYet'))
  await expect(page.locator('[data-waits-all], [data-waits-walk], [data-waits-missing]')).toHaveCount(0)

  const items = (count: number) => Array.from({ length: count }, (_, i): MakeWait => ['aBlockedItem', { title: `Send receipt ${i + 1}` }])
  await makeWaits(o, [['aComment', requirements, {}]])
  await reloadShown(page, team, read(page, 1))
  await expect(page.locator('[data-waits-walk="1"]')).toHaveText(w('walk.one'))
  await expect(page.locator('[data-waits-all]')).toHaveCount(0)

  // a second one for the same document
  await makeWaits(o, [['aComment', requirements, { body: 'And who may empty it?' }], ...items(3)])
  await reloadShown(page, team, read(page, 5))
  await expect(rows(page)).toHaveCount(5)
  await expect(row(page, 'comment')).toHaveCount(2)
  await expect(page.locator('[data-waits-walk="5"]')).toHaveText(w('walk.five'))
  await expect(page.locator('[data-waits-all]')).toHaveCount(0)

  await makeWaits(o, [['aBlockedItem', { title: 'Send receipt 4' }]])
  await reloadShown(page, team, read(page, 6))
  await expect(rows(page)).toHaveCount(5)
  await expect(page.locator('[data-waits-all]')).toHaveText(w('showAll', { n: 6 }))
  await page.locator('[data-waits-all]').click()
  await expect(page.locator('[data-waits-page]')).toBeVisible()
  await expect(rows(page)).toHaveCount(6)
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()

  await makeWaits(o, items(294))
  await reloadShown(page, team, rows(page).first())
  await expect(page.locator('[data-waits-only="all"] [data-waits-count]')).toHaveAttribute('data-waits-count', '300')
  await expect(rows(page)).toHaveCount(50)
  for (let shown = 100; shown <= 300; shown += 50) {
    await page.locator('[data-waits-more]').click()
    await expect(rows(page)).toHaveCount(shown)
  }
  await expect(page.locator('[data-waits-more]')).toHaveCount(0)
  const ids = await rows(page).evaluateAll((all) => all.map((li) => (li as HTMLElement).dataset.wait))
  expect(new Set(ids).size, 'none twice').toBe(300)

  await page.locator('[data-waits-only="comment"]').click()
  await expect(rows(page)).toHaveCount(2)
  await expect(page).toHaveURL(/\?kind=comment$/)
  await reloadShown(page, team, rows(page).first())
  await expect(rows(page)).toHaveCount(2)
  await openShown(page, team, `${url}/waits?kind=everything%3Cb%3E`, rows(page).first())
  await expect(page.locator('[data-waits-only="all"]')).toHaveAttribute('aria-current', 'page')
  await openShown(page, team, url, read(page, 300))
  await expect(rows(page)).toHaveCount(5)
  await expect(page.locator('[data-waits-all]')).toHaveText(w('showAll', { n: 300 }))
})

test('a part that could not be read is named, and the rest is there; nothing comes at all; three seconds for each answer; a press that fails', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { project, url, o, page } = await shopOf(team, 'DOWN')
  await makeWaits(o, [['aBlockedItem', { title: 'Send the receipt' }], ['aBlockedItem', { title: 'Print the label' }]])
  const homeAnswer = `**/api/v1/orgs/${team.orgId}/spec-projects/${project.id}/home**`
  const down = { status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'down', requestId: randomUUID() } }) }
  team.people[EDITOR]!.consoleGuard.allow(/status of 500/)

  let isBroken = true
  await page.route(homeAnswer, async (route) => {
    const response = await route.fetch()
    const body = (await response.json()) as { waits: { missing: string[] } }
    if (isBroken) body.waits.missing = ['difference', 'suggestion']
    await route.fulfill({ response, json: body })
  })
  await openShown(page, team, url, read(page, 2))
  const missing = page.locator('[data-waits-missing]')
  await expect(missing).toContainText(w('kind.difference'))
  await expect(missing).toContainText(w('kind.suggestion'))
  await expect(rows(page)).toHaveCount(2)
  isBroken = false
  await missing.getByRole('button', { name: w('tryAgain') }).click()
  await expect(missing).toHaveCount(0)
  await page.unroute(homeAnswer)

  // three seconds: a waiting state with the heading, and then the lines
  await page.route(homeAnswer, async (route) => {
    await new Promise((done) => setTimeout(done, 3_000))
    await route.continue()
  })
  await page.reload()
  await expect(card(page)).toHaveAttribute('aria-busy', 'true')
  await expect(card(page).getByRole('heading', { name: w('heading') })).toBeVisible()
  await expect(card(page).locator('[data-waits-none]')).toHaveCount(0)
  await expect(read(page, 2)).toBeVisible({ timeout: 15_000 })
  await page.unroute(homeAnswer)

  // Not today: slow, pressed twice, asked once; then one that fails says so and keeps the line
  const putOff = '**/put-off'
  let asked = 0
  await page.route(putOff, async (route) => {
    asked++
    await new Promise((done) => setTimeout(done, 3_000))
    await route.continue()
  })
  const line = rows(page).filter({ hasText: 'Send the receipt' })
  await line.locator('[data-wait-put]').dblclick()
  await expect(line.locator('[data-wait-put]')).toBeDisabled()
  await expect(line.locator('[data-wait-put]')).toHaveText(w('putting'))
  await expect(read(page, 1)).toBeVisible(soon)
  expect(asked).toBe(1)
  await page.unroute(putOff)
  await page.route(putOff, (route) => route.fulfill(down))
  await rows(page).first().locator('[data-wait-put]').click()
  await expect(page.locator('.web-request-error')).toBeVisible()
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page).locator('[data-wait-put]')).toBeEnabled()
  await page.unroute(putOff)

  // the page of the whole list
  const list = `**/api/v1/orgs/${team.orgId}/spec-projects/${project.id}/waits**`
  await page.route(list, (route) => route.fulfill(down))
  await openShown(page, team, `${url}/waits`, page.locator('[data-waits-page] [data-specs-problem]'))
  await page.unroute(list)
  await page.locator('[data-waits-page] [data-specs-problem]').getByRole('button').click()
  await expect(rows(page)).toHaveCount(1)
})

test('a Viewer sees what a Viewer may do, a deputy what waits for the person they stand in for, another organisation nothing', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const { project, url, o, page } = await shopOf(team, 'ROLE')
  await addProjectMember(team, project.id, MIA, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const real = await savedBasket(team, project.id)
  await makeWaits(o, [['anApproval', { title: 'Pay by card' }], ['aSuggestion', real.design], ['aBlockedItem', {}]])
  await makeWaits({ ...o, person: userIdOf(team, VIEWER) }, [['aComment', real.requirements, { body: 'Victor, is this right?' }], ['anApproval', { title: 'Pay later' }]])
  await openShown(page, team, url, read(page, 3))

  const viewer = team.people[VIEWER]!.page
  await openShown(viewer, team, url, read(viewer))
  await expect(rows(viewer)).toHaveCount(1)
  await expect(row(viewer, 'comment')).toContainText('Victor, is this right?')
  await expect(viewer.locator('main')).not.toContainText('Pay by card')

  const mia = team.people[MIA]!.page
  await openShown(mia, team, url, read(mia))
  await expect(row(mia, 'approval')).toHaveCount(0)
  const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
  await clientOf(team, team.people[EDITOR]).call('specs.deputies.set', { params: { orgId: team.orgId }, body: { deputyUserId: userIdOf(team, MIA), from: day(0), until: day(6), timeZone: 'UTC', projectIds: null } }, { idempotencyKey: randomUUID() })
  await reloadShown(mia, team, row(mia, 'approval'))
  await expect(row(mia, 'approval')).toContainText('Pay by card')

  const outside = await signedInRequestContext(OUTSIDE)
  for (const path of ['waits', 'home', `waits/blocked_item/${randomUUID()}`]) {
    const answer = await outside.request.get(`/api/v1/orgs/${team.orgId}/spec-projects/${project.id}/${path}`)
    expect([path, answer.status()]).toEqual([path, 404])
    expect(await answer.text()).not.toContain('Web shop')
  }
  await outside.request.dispose()
})

/** What is cut or stands outside the box, and what is too small for a thumb. */
const wrongIn = (root: Locator, isPhone: boolean) =>
  root.evaluate((element, thumb) => {
    const wrong: string[] = []
    if (document.documentElement.scrollWidth > window.innerWidth) wrong.push('the page scrolls sideways')
    const box = element.getBoundingClientRect()
    for (const part of element.querySelectorAll<HTMLElement>('a, button, span, h2, p')) {
      const p = part.getBoundingClientRect()
      if (p.width === 0 || getComputedStyle(part).position === 'absolute') continue
      const words = (part.textContent ?? '').slice(0, 40)
      if (p.left < box.left - 1 || p.right > box.right + 1) wrong.push(`"${words}" stands outside`)
      if (thumb && part.matches('a[data-wait-go], button, a[data-waits-all], a[data-waits-put-off]') && p.height < 44) wrong.push(`"${words}" is ${Math.round(p.height)} high`)
    }
    // no two parts of a line lie over each other
    for (const line of element.querySelectorAll('[data-wait]')) {
      const parts = [...line.children].map((c) => c.getBoundingClientRect())
      parts.forEach((a, i) => parts.slice(i + 1).forEach((b) => a.right > b.left + 1 && b.right > a.left + 1 && a.bottom > b.top + 1 && b.bottom > a.top + 1 && wrong.push('two parts of a line overlap')))
    }
    return wrong
  }, isPhone)

test('from 320 to 1440 pixels and with zoom, light and dark, long names, by keyboard; the agent gets the question, and nothing is sent until the person sends it', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  await shareConnection(team, await scriptedModel(() => undefined, { reply: 'ok' }))
  // the pages of the agent wait with the full depth only (BIG-3)
  await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
  const { project, url, o, page } = await shopOf(team, 'SIZE')
  const real = await savedBasket(team, project.id, 'Basket')
  const long = 'Rechnungszustellungsbestätigungsschreiben'
  await makeWaits(o, [
    ['oneOfEach', { specId: real.spec.id, requirements: real.requirements, design: real.design, meeting: await aMeetingFile(team, project.id) }],
    ['aBlockedItem', { title: `${long}${long}${long}`, reason: `${long} ${long} أهلا بالعالم`, dueOn: '2026-01-05', priority: 'urgent' }],
  ])
  await suggestHourly(team, real.design)
  // one of each kind, and the work item
  const all = PROJECT_WAIT_KINDS.length + 1
  for (const [width, height] of [[1440, 900], [1280, 800], [720, 450], [640, 400], [390, 844], [320, 700]] as const) {
    await page.setViewportSize({ width, height })
    await openShown(page, team, url, read(page, all))
    expect(await wrongIn(card(page), width < 640), `the home at ${width} pixels`).toEqual([])
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page, { include: 'section[data-waits]' })
    }
    await openShown(page, team, `${url}/waits`, rows(page).nth(all - 1))
    expect(await wrongIn(page.locator('[data-waits-page]'), false), `the list at ${width} pixels`).toEqual([])
    expect(await sideways(page)).toBeLessThanOrEqual(0)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page, { include: '[data-waits-page]' })
    }
    await page.emulateMedia({ colorScheme: 'light' })
  }
  expect(new Set(await kinds(page)), 'every kind is on it').toEqual(new Set(PROJECT_WAIT_KINDS))

  await page.setViewportSize({ width: 1280, height: 800 })
  await openShown(page, team, url, read(page, all))
  // by keyboard: the two buttons of each line, in their order
  await rows(page).first().locator('[data-wait-put]').focus()
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('Tab')
    await expect(rows(page).nth(i).locator('[data-wait-go]')).toBeFocused()
    await page.keyboard.press('Tab')
    if (i < 4) await expect(rows(page).nth(i + 1).locator('[data-wait-put]')).toBeFocused()
  }
  // the way to the list of differences (DFT-6), then the agent
  await expect(card(page).locator('[data-differences-link]')).toBeFocused()
  await page.keyboard.press('Tab')
  const walk = page.locator('[data-waits-walk="5"]')
  await expect(walk).toBeFocused()
  const chats = async () => (await clientOf(team, page).call('specs.agentChats.list', { params: { orgId: team.orgId, projectId: project.id }, query: {} })).items
  const before = (await chats()).length
  await page.keyboard.press('Enter')
  const box = page.locator('[data-agent-drawer] [data-chat-question]')
  await expect(box).toHaveValue(w('walk.prompt_other', { count: 5 }))
  await expect(box).toBeFocused()
  await holds(async () => (await chats()).length, before, 1_000, 'the chats with the agent')
  await page.keyboard.press('Control+Enter')
  await expect.poll(async () => (await chats()).length, soon).toBe(before + 1)
  await expect(page.locator('[data-agent-drawer]')).toContainText(w('walk.prompt_other', { count: 5 }))
  // the list is there beside it, as it was: the agent decides nothing
  await expect(read(page, all)).toBeVisible()
})
