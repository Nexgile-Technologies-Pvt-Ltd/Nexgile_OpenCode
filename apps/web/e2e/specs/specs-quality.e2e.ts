/**
 * SCP-5's quality targets on the local stack (a fresh organisation per test, SPC-16's `specsTeam`):
 *
 * - **Choose quality targets** in a spec's requirements: an Editor chooses the kind of system, sets three targets and
 *   calls one question not relevant. What is missing is said at its field, which gets the focus; what was typed is there
 *   after the dialog was closed; a double click adds the section once. The criteria have their ids, and a second visit
 *   says which question the document answers.
 * - The **Checks** tab lists the target without a proof and offers the matching question under a vague word; a test case
 *   for the criterion takes the target off the list. The **Approve** dialog names both, with the reason.
 * - In Suggesting the same button makes one suggestion; more targets wait for the decision on it.
 * - A Viewer and a Commenter have no button; the constraints document has it.
 * - The organisation's page: an Admin adds a question after the form said what is wrong with it, hides one, changes one
 *   that somebody else changed meanwhile, and deletes; an Editor only reads; the dialog asks what the page says.
 * - The kill switch, 320 px, the keyboard and axe.
 */
import type { Locator, Page } from '@playwright/test'
import { QUALITY_CATALOGUE } from '@nexgile/spec-model/quality-catalogue'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { chooseMode, expectNoDocumentAction, pressStep, runDocumentAction } from './support/document-actions.ts'
import { clientOf, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { editorContent, editorSpec, openDocument, seedDocument, storedMarkdown, untilStored } from './support/spec-editor.ts'
import { openPanel } from './support/side-panel.ts'

const ADAM = 'admin@acme.test'
const EDDIE = 'editor@acme.test'
const MIA = 'member@acme.test'
const VIC = 'viewer@acme.test'

const REQUIREMENTS = [
  '# Requirements Document',
  '',
  '## Introduction',
  '',
  'A shop for spare parts.',
  '',
  '### Requirement 1: Search',
  '',
  '**User Story:** As a mechanic, I want to search, so that I find a part.',
  '',
  '#### Acceptance Criteria',
  '',
  '1. WHEN a mechanic searches THEN THE shop SHALL show the parts fast',
  '',
].join('\n')

const questionsPath = (team: SpecsTeam) => `${specsPaths.home(team.orgSlug)}/quality-questions`
const dialog = (page: Page, name = 'quality-targets') => page.locator(`[data-settings-dialog="${name}"]`)
const ACTION = 'choose-quality-targets'
const openTargets = (page: Page) => runDocumentAction(page, ACTION)
const topic = (page: Page, name: string) => dialog(page).locator(`[data-quality-topic="${name}"]`)
const question = (page: Page, id: string) => dialog(page).locator(`[data-quality-entry="${id}"]`)
const finding = (page: Page) => page.locator('[data-checks-panel] [data-check-code="SPEC_QUALITY_NO_PROOF"]')
const row = (page: Page, id: string) => page.locator(`[data-entry-id="${id}"]`)

async function openTopic(page: Page, name: string): Promise<void> {
  const own = topic(page, name)
  if ((await own.getAttribute('open')) === null) await own.locator('summary').click()
  await expect(own).toHaveAttribute('open', '')
}

/** Fills each blank of a question with the example it shows. */
async function fillExamples(card: Locator): Promise<void> {
  for (const blank of await card.locator('[data-quality-blank]').all()) {
    const example = (await blank.getAttribute('placeholder'))!.replace(en('specs.quality.example', { example: '' }), '')
    await blank.fill(example)
  }
}

async function openChecks(page: Page): Promise<void> {
  await openPanel(page, 'checks')
  await expect(page.locator('[data-checks-panel]')).toHaveAttribute('data-checks-status', 'ready', { timeout: 15_000 })
}

/** Nothing of the page or of the open dialog scrolls sideways. */
async function expectNoOverflow(page: Page): Promise<void> {
  expect(await page.evaluate(() => {
    const wide = (el: Element | null) => (el ? el.scrollWidth - el.clientWidth : 0)
    return [wide(document.documentElement), wide(document.querySelector('dialog[open]')), ...[...document.querySelectorAll('dialog[open] *')].filter((el) => getComputedStyle(el).overflowX === 'auto').map(wide)].filter((n) => n > 1)
  })).toEqual([])
}

test('three targets and one “not relevant” in the requirements: said again, checked, and named to the approver', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  const { page: eddie } = team.people[EDDIE]!
  const target = await editorSpec(team, { [EDDIE]: 'editor', [MIA]: 'commenter', [VIC]: 'viewer' }, 'QLT')
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, REQUIREMENTS)

  await test.step('the kind of system first; its questions by topic, with a source or the words that there is none', async () => {
    await openDocument(eddie, team, target, 'requirements')
    await openTargets(eddie)
    await expect(dialog(eddie).locator('[data-quality-system]')).toHaveValue('')
    await expect(dialog(eddie).locator('[data-quality-topic]')).toHaveCount(0)
    await expect(dialog(eddie).locator('[data-quality-submit]')).toBeDisabled()
    await dialog(eddie).locator('[data-quality-system]').selectOption('web_shop')
    await expect(dialog(eddie).locator('[data-quality-called]')).toHaveValue('shop')
    await openTopic(eddie, 'answer_time')
    await expect(question(eddie, 'answer-time').locator('[data-quality-usual] a')).toHaveAttribute('href', /^https:\/\//)
    await openTopic(eddie, 'load')
    await expect(question(eddie, 'peak-load').getByText(en('specs.quality.noUsual'))).toBeVisible()
    await expectNoSeriousViolations(eddie, { include: '[data-settings-dialog="quality-targets"]' })
  })

  await test.step('what is missing is said at its field, which gets the focus; what was typed is there after Escape', async () => {
    const card = question(eddie, 'answer-time')
    await card.locator('[data-quality-set]').click()
    await fillExamples(card)
    await card.locator('[data-quality-blank="people"]').fill('many')
    await dialog(eddie).locator('[data-quality-submit]').click()
    await expect(card.locator('[data-quality-blank="people"]')).toBeFocused()
    await expect(card.locator('[data-quality-problem]')).toHaveText([en('specs.quality.problem.notANumber', { example: '99.5' })])
    // a vague word in a blank makes the sentence one nobody can test
    await card.locator('[data-quality-blank="people"]').fill('500')
    await card.locator('[data-quality-blank="requests"]').fill('fast searches')
    await expect(card.locator('[data-quality-problem="vague"]')).toContainText('fast')
    await card.locator('[data-quality-blank="requests"]').fill('searches')
    await expect(card.locator('[data-quality-problem]')).toHaveCount(0)
    await expect(card.locator('[data-quality-preview]')).toHaveText('WHEN 500 people search at the same time THEN THE shop SHALL answer 95 of 100 searches within 800 ms')
    await eddie.keyboard.press('Escape')
    await expect(dialog(eddie)).toHaveCount(0)
    await openTargets(eddie)
    await expect(dialog(eddie).locator('[data-quality-counts]')).toHaveAttribute('data-quality-counts', '1/0')
    await openTopic(eddie, 'answer_time')
    await expect(card.locator('[data-quality-blank="people"]')).toHaveValue('500')
  })

  await test.step('two more targets, one with its measurement, and one question that does not matter; a double click adds them once', async () => {
    await openTopic(eddie, 'load')
    await question(eddie, 'peak-load').locator('[data-quality-set]').click()
    await fillExamples(question(eddie, 'peak-load'))
    await question(eddie, 'peak-load').locator('[data-quality-measured]').fill('load test before each release')
    await openTopic(eddie, 'recovery')
    await question(eddie, 'data-loss').locator('[data-quality-set]').click()
    await fillExamples(question(eddie, 'data-loss'))
    await question(eddie, 'data-loss').locator('[data-quality-measured]').fill('restore drill 🧯')
    await openTopic(eddie, 'languages')
    await question(eddie, 'languages').locator('[data-quality-skip]').click()
    await dialog(eddie).locator('[data-quality-submit]').click()
    await expect(question(eddie, 'languages').locator('[data-quality-reason]')).toBeFocused()
    await question(eddie, 'languages').locator('[data-quality-reason]').fill('Every mechanic reads English.')
    await expect(dialog(eddie).locator('[data-quality-counts]')).toHaveText('3 targets, 1 not relevant')
    await dialog(eddie).locator('[data-quality-submit]').dblclick()
    await expect(dialog(eddie)).toHaveCount(0)
    // the new section is what the person sees next
    await expect(editorContent(eddie).getByRole('heading', { name: 'Quality targets' })).toBeInViewport()
    await expect(editorContent(eddie)).toBeFocused()
    const stored = await untilStored(team, documentId, (md) => md.includes('Not relevant'), 'the quality targets')
    expect(stored.match(/Quality target: /g)).toHaveLength(3)
    expect(stored).toContain('**Kind of system:** Web shop')
    expect(stored).toContain('_Quality target: Busiest hour. Measured by: load test before each release_')
    expect(stored).toContain('- **Languages:** Every mechanic reads English.')
    await expect(editorContent(eddie)).toContainText('Every mechanic reads English.')
  })

  await test.step('a second visit names the criteria that answer a question', async () => {
    await openTargets(eddie)
    await expect(dialog(eddie).locator('[data-quality-system]')).toHaveValue('web_shop')
    await expect(dialog(eddie).locator('[data-quality-counts]')).toHaveAttribute('data-quality-counts', '0/0')
    await openTopic(eddie, 'answer_time')
    await expect(question(eddie, 'answer-time').locator('[data-quality-said="target"]')).toHaveText(en('specs.quality.said.target_one', { ids: '2.1' }))
    await expect(question(eddie, 'answer-time').locator('[data-quality-skip]')).toBeDisabled()
    await openTopic(eddie, 'languages')
    await expect(question(eddie, 'languages').locator('[data-quality-said="not_relevant"]')).toContainText('Every mechanic reads English.')
    await eddie.keyboard.press('Escape')
  })

  await test.step('the Checks tab lists the one without a proof, and a vague word opens its question', async () => {
    await openChecks(eddie)
    await expect(finding(eddie)).toHaveCount(1, { timeout: 15_000 })
    await expect(finding(eddie)).toContainText(en('specs.quality.checks.noProof', { id: '2.1', name: 'Answer time' }))
    const set = eddie.locator('[data-check-set-target="answer_time"]').first()
    await expect(set).toHaveText(en('specs.quality.checks.setTarget', { topic: en('specs.quality.topic.answerTime') }))
    await set.focus()
    await eddie.keyboard.press('Enter')
    await expect(topic(eddie, 'answer_time')).toHaveAttribute('open', '')
    await expect(topic(eddie, 'answer_time').locator('summary')).toBeFocused()
    await eddie.keyboard.press('Escape')
    await expect(dialog(eddie)).toHaveCount(0)
  })

  await test.step('at 320 px the dialog fits', async () => {
    await eddie.setViewportSize({ width: 320, height: 720 })
    await openTargets(eddie)
    await openTopic(eddie, 'answer_time')
    await question(eddie, 'answer-time').locator('[data-quality-set]').click()
    await expect(question(eddie, 'answer-time').locator('[data-quality-blank]').first()).toBeVisible()
    await expectNoOverflow(eddie)
    await question(eddie, 'answer-time').locator('[data-quality-set]').click()
    await eddie.keyboard.press('Escape')
    await eddie.setViewportSize({ width: 1280, height: 800 })
  })

  await test.step('the approver reads which target has no proof and what is not relevant, with the reason', async () => {
    const { page: owner } = team.owner
    await openDocument(owner, team, target, 'requirements')
    await pressStep(owner, 'requirements', 'approve')
    const notice = dialog(owner, 'approve-phase').locator('[data-approve-quality="3"]')
    await expect(notice.locator('[data-approve-unproven="1"]')).toContainText('2.1 Answer time')
    await expect(notice.locator('[data-approve-not-relevant="1"]')).toContainText('Every mechanic reads English.')
    await expect(dialog(owner, 'approve-phase').locator('[data-approve-confirm]')).toBeEnabled()
    await expectNoSeriousViolations(owner, { include: '[data-settings-dialog="approve-phase"]' })
    await owner.keyboard.press('Escape')
  })

  await test.step('a test case for the criterion is a proof: the open page takes the target off its list', async () => {
    await clientOf(team).call('specs.testCases.create', {
      params: { orgId: team.orgId, projectId: target.project.id },
      body: { title: 'Search with 500 people', status: 'active', steps: [{ action: 'Run the load test', expected: '95 of 100 answers within 800 ms' }], criteria: [`${target.spec.slug}:2.1`] },
    })
    await expect(finding(eddie)).toHaveCount(0, { timeout: 45_000 })
  })

  await test.step('a Commenter and a Viewer have no button', async () => {
    for (const email of [MIA, VIC]) {
      const { page } = team.people[email]!
      await openDocument(page, team, target, 'requirements')
      await expect(editorContent(page)).toContainText('Every mechanic reads English.')
      await expectNoDocumentAction(page, ACTION)
    }
  })
})

test('in Suggesting the targets are one suggestion, and the constraints document takes them too', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const { page: eddie } = team.people[EDDIE]!
  const target = await editorSpec(team, { [EDDIE]: 'editor' }, 'QLS')
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, REQUIREMENTS)

  await test.step('one suggestion with the section; the words wait beside the text', async () => {
    await openDocument(eddie, team, target, 'requirements')
    await chooseMode(eddie, 'suggesting')
    await expect(eddie.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'suggesting')
    await openTargets(eddie)
    await dialog(eddie).locator('[data-quality-system]').selectOption('web_shop')
    await openTopic(eddie, 'recovery')
    await question(eddie, 'data-loss').locator('[data-quality-set]').click()
    await fillExamples(question(eddie, 'data-loss'))
    await expect(dialog(eddie).locator('[data-quality-submit]')).toHaveText(en('specs.quality.suggest'))
    await dialog(eddie).locator('[data-quality-submit]').click()
    await expect(dialog(eddie)).toHaveCount(0)
    await expect.poll(async () => (await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })).items.length, { timeout: 20_000 }).toBe(1)
    expect(await storedMarkdown(team, documentId)).not.toContain('Quality target: ')
  })

  await test.step('more targets would take the same numbers: the dialog says to decide first', async () => {
    await openTargets(eddie)
    await expect(dialog(eddie).getByText(en('specs.quality.errors.pending'))).toBeVisible()
    await eddie.keyboard.press('Escape')
  })

  await test.step('accepted, the section is in the document', async () => {
    await openPanel(eddie, 'suggestions')
    await eddie.locator('[data-suggestion-accept]').first().click()
    await untilStored(team, documentId, (md) => md.includes('_Quality target: ') && md.includes('**Kind of system:** Web shop'), 'the accepted targets')
  })

  await test.step('the constraints document has the button; a target there needs a named measurement', async () => {
    await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: target.project.id }, body: { kind: 'product', name: 'constraints', title: 'Constraints' } })
    await openShown(eddie, team, `${specsPaths.project(team.orgSlug, target.project.key)}/product/constraints`, eddie.locator('[data-editor-ready="true"]'))
    await openTargets(eddie)
    await dialog(eddie).locator('[data-quality-system]').selectOption('api')
    await openTopic(eddie, 'availability')
    await question(eddie, 'availability').locator('[data-quality-set]').click()
    await fillExamples(question(eddie, 'availability'))
    await dialog(eddie).locator('[data-quality-submit]').click()
    await expect(dialog(eddie)).toHaveCount(0)
    await openChecks(eddie)
    await expect(finding(eddie)).toContainText('name what measures it', { timeout: 15_000 })
    await expect(finding(eddie)).not.toContainText('test case')
  })
})

test('the organisation’s questions: add, hide, change, delete; an Editor reads; what the page says is what is asked', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }, { email: EDDIE, orgRole: 'editor' }])
  const { page: adam, consoleGuard } = team.people[ADAM]!
  const { page: eddie } = team.people[EDDIE]!
  // a question somebody else changed meanwhile
  consoleGuard.allow(/status of 409/)
  const target = await editorSpec(team, { [EDDIE]: 'editor' }, 'QLO')
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  const said = adam.locator('[data-entries-said]')

  await test.step('from the Specs home; every question of the product is there', async () => {
    await openShown(adam, team, specsPaths.home(team.orgSlug), adam.locator('[data-quality-questions-link]'))
    await adam.locator('[data-quality-questions-link]').click()
    await expect(row(adam, 'answer-time')).toBeVisible()
    await expect(adam).toHaveTitle(new RegExp(en('specs.quality.entries.title')))
    await expectNoSeriousViolations(adam)
  })

  await test.step('the form says what is wrong, takes a vague word for what it is, and saves once', async () => {
    await adam.locator('[data-entries-add]').click()
    const form = dialog(adam, 'quality-entry')
    await expect(form.locator('[data-entry-save]')).toBeDisabled()
    await form.locator('[data-entry-question]').fill('How many baskets does the shop hold at once?')
    await form.locator('[data-entry-save]').click()
    await expect(form.locator('[data-entry-problems]')).toBeFocused()
    await expect(form.locator('[data-entry-problems]')).toContainText(en('specs.quality.entry.problem.noSystems'))
    await form.locator('[data-entry-topic]').selectOption('load')
    await form.locator('[data-entry-system="web_shop"]').check()
    await form.locator('[data-entry-name="en"]').fill('Open baskets 🧺')
    await form.locator('[data-entry-sentence="en"]').fill('WHILE {count} baskets are open THE {system} SHALL quickly save each change of a basket')
    await form.locator('[data-entry-blank="count"] [data-entry-blank-label]').fill('Baskets open at once')
    await form.locator('[data-entry-blank="count"] [data-entry-blank-example="en"]').fill('300')
    await form.locator('[data-entry-proof]').fill('A load test with this many baskets.')
    await expect(form.locator('[data-entry-problems]')).toContainText('quickly')
    await form.locator('[data-entry-sentence="en"]').fill('WHILE {count} baskets are open THE {system} SHALL save each change of a basket within 1 second')
    await expect(form.locator('[data-entry-problems]')).toHaveCount(0)
    await expect(form.locator('[data-entry-preview="en"]')).toHaveText('WHILE 300 baskets are open THE shop SHALL save each change of a basket within 1 second')
    // a usual value needs the address of its source
    await form.locator('[data-entry-usual-add]').click()
    await form.locator('[data-entry-usual-text]').fill('250 on a normal day')
    await form.locator('[data-entry-save]').click()
    await expect(form.locator('[data-entry-problems]')).toHaveText(new RegExp(en('specs.quality.entry.problem.usualWithoutSource')))
    await form.locator('[data-entry-usual-title]').fill('Our numbers of 2026')
    await form.locator('[data-entry-usual-url]').fill('https://numbers.example.test/2026')
    await expectNoSeriousViolations(adam, { include: '[data-settings-dialog="quality-entry"]' })
    await form.locator('[data-entry-save]').dblclick()
    await expect(form).toHaveCount(0)
    await expect(said).toHaveText(en('specs.quality.entries.saved'))
    await expect(adam.locator('[data-entry-origin="own"]')).toHaveCount(1)
    expect((await clientOf(team).call('specs.quality.list', { params: { orgId: team.orgId } })).items).toHaveLength(1)
  })

  await test.step('one is hidden; one that somebody changed meanwhile is not overwritten', async () => {
    const { id: _id, ...limit } = QUALITY_CATALOGUE.find((e) => e.id === 'call-limit')!
    await row(adam, 'peak-load').locator('[data-entry-hide]').click()
    await expect(row(adam, 'peak-load')).toHaveAttribute('data-entry-hidden', 'true')
    await clientOf(team).call('specs.quality.put', { params: { orgId: team.orgId, entryId: 'call-limit' }, body: { revision: 0, hidden: false, entry: { ...limit, question: 'How many calls may one garage send?' } as never } })
    await row(adam, 'call-limit').locator('[data-entry-hide]').click()
    // said where the button is, however far down the page
    await expect(row(adam, 'call-limit').locator('[data-specs-problem="specs.quality.entries.errors.stale"]')).toBeInViewport()
    await expect(row(adam, 'call-limit')).toContainText('How many calls may one garage send?')
    await expect(row(adam, 'call-limit')).toHaveAttribute('data-entry-hidden', 'false')
    // the question as it is now can be hidden
    await row(adam, 'call-limit').locator('[data-entry-hide]').click()
    await expect(row(adam, 'call-limit')).toHaveAttribute('data-entry-hidden', 'true')
    await expect(row(adam, 'call-limit')).toContainText('How many calls may one garage send?')
  })

  await test.step('the product’s words changed, and taken back', async () => {
    await row(adam, 'answer-time').locator('[data-entry-change]').click()
    const form = dialog(adam, 'quality-entry')
    await form.locator('[data-entry-question]').fill('How long may a mechanic wait?')
    // the owner hides it while the form is open: the form says so and keeps what was typed
    await clientOf(team).call('specs.quality.put', { params: { orgId: team.orgId, entryId: 'answer-time' }, body: { revision: 0, hidden: true, entry: null } })
    await form.locator('[data-entry-save]').click()
    await expect(form.locator('[data-specs-problem="specs.meanwhile.changed"]')).toBeVisible()
    await expect(form.locator('[data-entry-question]')).toHaveValue('How long may a mechanic wait?')
    // saved by somebody who knows: with the new words, and hidden as the owner made it
    await expect(row(adam, 'answer-time')).toHaveAttribute('data-entry-hidden', 'true')
    await form.locator('[data-entry-save]').click()
    await expect(form).toHaveCount(0)
    await expect(row(adam, 'answer-time')).toHaveAttribute('data-entry-hidden', 'true')
    await expect(row(adam, 'answer-time')).toContainText('How long may a mechanic wait?')
    await row(adam, 'answer-time').locator('[data-entry-hide]').click()
    await expect(row(adam, 'answer-time')).toHaveAttribute('data-entry-hidden', 'false')
    await row(adam, 'answer-time').locator('[data-entry-change]').click()
    await form.locator('[data-entry-question]').fill('How long may a mechanic wait for the answer?')
    await form.locator('[data-entry-save]').click()
    await expect(form).toHaveCount(0)
    await expect(row(adam, 'answer-time')).toHaveAttribute('data-entry-origin', 'changed')
    await reloadShown(adam, team, row(adam, 'answer-time'))
    await expect(row(adam, 'answer-time')).toContainText('How long may a mechanic wait for the answer?')
  })

  await test.step('an Editor reads the list, and is asked what it says', async () => {
    await openShown(eddie, team, questionsPath(team), row(eddie, 'answer-time'))
    await expect(eddie.locator('[data-entries-add], [data-entry-change], [data-entry-hide], [data-entry-reset]')).toHaveCount(0)
    await openDocument(eddie, team, target, 'requirements')
    await openTargets(eddie)
    await dialog(eddie).locator('[data-quality-system]').selectOption('web_shop')
    await openTopic(eddie, 'answer_time')
    await expect(question(eddie, 'answer-time')).toContainText('How long may a mechanic wait for the answer?')
    await openTopic(eddie, 'load')
    await expect(topic(eddie, 'load')).toContainText('Open baskets 🧺')
    await expect(question(eddie, 'peak-load')).toHaveCount(0)
    await expect(dialog(eddie).locator('[data-quality-entries-link]')).toHaveAttribute('href', questionsPath(team))
    await eddie.keyboard.press('Escape')
  })

  await test.step('changes taken back, the own question deleted', async () => {
    await row(adam, 'answer-time').locator('[data-entry-reset]').click()
    await dialog(adam, 'quality-entry-reset').getByRole('button', { name: en('specs.quality.entries.reset') }).click()
    await expect(row(adam, 'answer-time')).toHaveAttribute('data-entry-origin', 'product')
    await adam.locator('[data-entry-origin="own"] [data-entry-reset]').click()
    const confirm = dialog(adam, 'quality-entry-reset')
    await adam.keyboard.press('Escape')
    await expect(confirm).toHaveCount(0)
    await expect(adam.locator('[data-entry-origin="own"]')).toHaveCount(1)
    await adam.locator('[data-entry-origin="own"] [data-entry-reset]').click()
    await confirm.getByRole('button', { name: en('specs.quality.entries.delete') }).click()
    await expect(adam.locator('[data-entry-origin="own"]')).toHaveCount(0)
    await expect(said).toHaveText(en('specs.quality.entries.deleted'))
  })

  await test.step('320 px, and the kill switch', async () => {
    await adam.setViewportSize({ width: 320, height: 720 })
    await expectNoOverflow(adam)
    await adam.locator('[data-entries-add]').click()
    await expect(dialog(adam, 'quality-entry')).toBeVisible()
    await expectNoOverflow(adam)
    await adam.keyboard.press('Escape')
    await setFlag('specs.quality_targets', '--deny-org', team.orgSlug)
    await expect(async () => {
      await reloadShown(adam, team, row(adam, 'answer-time'))
      await expect(adam.getByText(en('specs.quality.entries.off'))).toBeVisible({ timeout: 2_000 })
    }).toPass({ timeout: 60_000 })
    await expect(adam.locator('[data-entries-add]')).toHaveCount(0)
    await expect(async () => {
      await openDocument(eddie, team, target, 'requirements')
      await expectNoDocumentAction(eddie, ACTION)
    }).toPass({ timeout: 60_000 })
  })
})
