/**
 * SCP-12's page **Topics** on the local stack (a fresh organisation per test, SPC-16's `specsTeam`). What the agent found
 * is put into the database as its tool writes it: `mcp-topics.integration.ts` and the skill's harness have the run itself.
 *
 * - The table: what is missing first, a link to the passage of each covered topic, words that are gone from the document
 *   count as "to check again", and the kinds of system decide which topics are there.
 * - The next steps: "not relevant" with a reason and back, an open point with the topic's question, the agent's text.
 *   The keyboard's focus goes along; two people at one topic: nothing is overwritten without a word.
 * - Who may do what: a Commenter and a Viewer read; the approver reads what is missing; another organisation finds nothing.
 * - The organisation's own topics: an Admin adds, changes and deletes; an Editor reads; a project of that kind has them.
 * - The kill switch, 320 px and axe.
 */
import type { Page } from '@playwright/test'
import { PROJECT_TOPICS } from '@nexgile/spec-model/topic-catalogue'
import type { ProjectTopicList } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signInAs } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { pressStep } from './support/document-actions.ts'
import { literal, shareConnection, systemSql } from './support/chat-turns.ts'
import { editorContent, editorSpec, openDocument, seedDocument, type EditorSpec } from './support/spec-editor.ts'
import { clientOf, expect, openShown, reloadShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'

const ADAM = 'admin@acme.test'
const EDDIE = 'editor@acme.test'
const MIA = 'member@acme.test'
const VIC = 'viewer@acme.test'

const WRONG_INPUT = 'THE shop SHALL keep everything else that was entered'
const SEARCH = 'WHEN a customer types a word THEN THE shop SHALL list the wines whose name or grower has it'
const EMAIL = 'WHEN an order is paid THEN THE shop SHALL send the customer an email with its number'

const REQUIREMENTS = [
  '# Requirements Document',
  '',
  '## Introduction',
  '',
  'A shop for wine.',
  '',
  '### Requirement 1: Find a wine',
  '',
  '**User Story:** As a customer, I want to search, so that I find a wine.',
  '',
  '#### Acceptance Criteria',
  '',
  `1. ${SEARCH}`,
  '',
  '### Requirement 2: Order',
  '',
  '**User Story:** As a customer, I want to order, so that the wine is sent to me.',
  '',
  '#### Acceptance Criteria',
  '',
  `1. IF the address has no postcode THEN THE shop SHALL say so at that field`,
  `2. IF the address has no postcode THEN ${WRONG_INPUT}`,
  `3. ${EMAIL}`,
  '',
].join('\n')

const topicsPath = (team: SpecsTeam, target: EditorSpec) => `${specsPaths.project(team.orgSlug, target.project.key)}/topics`
const orgTopics = (team: SpecsTeam) => `${specsPaths.home(team.orgSlug)}/topics`
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const row = (page: Page, id: string) => page.locator(`[data-topic="${id}"]`)
const action = (page: Page, id: string, name: 'point' | 'ask' | 'exclude' | 'include') => row(page, id).locator(`[data-topic-action="${name}"]`)
const said = (page: Page) => page.locator('[data-topics-said]')
const ready = (page: Page) => page.locator('[data-topics="ready"] [data-topic]').first()

const openTopics = (page: Page, team: SpecsTeam, target: EditorSpec) => openShown(page, team, topicsPath(team, target), ready(page))
const readTopics = (team: SpecsTeam, target: EditorSpec): Promise<ProjectTopicList> => clientOf(team).call('specs.topics.get', { params: { orgId: team.orgId, projectId: target.project.id } })

/** A shop for wine whose requirements answer three questions of the catalogue. */
async function shop(team: SpecsTeam, key: string): Promise<EditorSpec> {
  const target = await editorSpec(team, Object.fromEntries(Object.entries({ [EDDIE]: 'editor', [MIA]: 'commenter', [VIC]: 'viewer' } as const).filter(([email]) => team.people[email])), key)
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  return target
}

type Found = { topic: string; finding: 'covered' | 'partly' | 'missing' | 'not_relevant'; note?: string; quotes?: string[] }

/** What a run of the skill leaves, for a web shop. */
async function checked(team: SpecsTeam, target: EditorSpec, email: string, found: readonly Found[]): Promise<void> {
  const by = literal(userIdOf(team, email))
  const [org, project] = [literal(team.orgId), literal(target.project.id)]
  await systemSql([
    `insert into project_topic_checks (org_id, project_id, systems, checked_by, checked_at) values (${org}, ${project}, '{web_shop}', ${by}, now())`,
    ...found.map(({ topic, finding, note, quotes = [] }) => {
      const places = literal(JSON.stringify(quotes.map((quote) => ({ documentId: target.documents.requirements, quote }))))
      return `insert into project_topics (org_id, project_id, topic, finding, note, places, checked_by, checked_at) values (${org}, ${project}, ${literal(topic)}, ${literal(finding)}, ${note ? literal(note) : 'null'}, ${places}::jsonb, ${by}, now())`
    }),
  ])
}

const FOUND: readonly Found[] = [
  { topic: 'wrong_input', finding: 'covered', quotes: [WRONG_INPUT] },
  { topic: 'search', finding: 'covered', quotes: [SEARCH] },
  { topic: 'notifications', finding: 'partly', note: 'Who hears about a refused payment is open.', quotes: [EMAIL] },
  { topic: 'undo', finding: 'missing', note: 'Looked for cancel and return. <img src=x onerror=alert(1)>' },
  { topic: 'export', finding: 'missing' },
  { topic: 'deletion_keeping', finding: 'missing' },
  { topic: 'printing', finding: 'not_relevant', note: 'Everything is sent by email.' },
  { topic: 'languages', finding: 'covered', quotes: ['THE shop SHALL speak German and French'] },
]

/** Nothing of the page or of the open dialog scrolls sideways. */
async function expectNoOverflow(page: Page): Promise<void> {
  expect(await page.evaluate(() => [document.documentElement, document.querySelector('dialog[open]')].map((el) => (el ? el.scrollWidth - el.clientWidth : 0)).filter((n) => n > 1))).toEqual([])
}

test('what is missing comes first, what is covered leads to its words, and each topic has its next step', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const { page: eddie, consoleGuard } = team.people[EDDIE]!
  // somebody else was first with a topic
  consoleGuard.allow(/status of 409/)
  const target = await shop(team, 'TOP')

  await test.step('before the first check every topic is there, with nothing to ask the agent for', async () => {
    await openTopics(eddie, team, target)
    await expect(eddie.locator('[data-topics]')).toContainText(en('specs.topics.neverChecked'))
    await expect(eddie.locator('[data-topic-state="unchecked"]')).toHaveCount(PROJECT_TOPICS.length)
    await expect(eddie.locator('[data-topic-action="ask"]')).toHaveCount(0)
    await expect(eddie.locator('[data-topics-check]')).toBeVisible()
    await expectNoSeriousViolations(eddie)
  })

  await checked(team, target, EDDIE, FOUND)

  await test.step('the table after a check', async () => {
    await reloadShown(eddie, team, ready(eddie))
    const shopTopics = PROJECT_TOPICS.filter((topic) => topic.systems.includes('web_shop'))
    await expect(eddie.locator('[data-topic]')).toHaveCount(shopTopics.length)
    await expect(eddie.locator('[data-topics] h3')).toHaveText(['missing', 'partly', 'outdated', 'toConfirm', 'unchecked', 'covered'].map((state) => en(`specs.topics.state.${state}`)))
    await expect(eddie.locator('[data-topic-state="missing"]')).toHaveCount(3)
    await expect(eddie.locator('[data-topic-counts]')).toContainText(en('specs.topics.count.missing_other', { count: 3 }))
    await expect(row(eddie, 'undo')).toContainText('Looked for cancel and return. <img src=x onerror=alert(1)>')
    // the words of the third covered topic are in no document
    await expect(row(eddie, 'languages')).toHaveAttribute('data-topic-state', 'outdated')
    await expect(row(eddie, 'languages')).toContainText(en('specs.topics.wordsGone'))
    await expect(row(eddie, 'printing')).toHaveAttribute('data-topic-state', 'to_confirm')
    await expect(eddie.locator('[data-topic-state="covered"] [data-topic-action]')).toHaveCount(0)
    await expectNoSeriousViolations(eddie)
  })

  await test.step('each covered topic leads to the passage', async () => {
    for (const { state } of [{ state: 'covered' }, { state: 'partly' }]) {
      for (const link of await eddie.locator(`[data-topic-state="${state}"]`).all()) await expect(link.locator('[data-topic-place-link]')).toHaveCount(1)
    }
    await row(eddie, 'wrong_input').locator('[data-topic-place-link]').click()
    await expect(eddie).toHaveURL(/\/requirements\?place=2\.2/)
    await expect(editorContent(eddie).getByText('keep everything else that was entered')).toBeInViewport({ timeout: 30_000 })
  })

  await test.step('“not relevant” needs a reason; it is written once, and nothing else is offered for the topic', async () => {
    await openTopics(eddie, team, target)
    await action(eddie, 'printing', 'exclude').focus()
    await eddie.keyboard.press('Enter')
    const form = dialog(eddie, 'topic-exclude')
    await expect(form.locator('[data-topic-reason]')).toBeFocused()
    // the agent's words are a start, which the person may take or write anew
    await expect(form.locator('[data-topic-reason]')).toHaveValue('Everything is sent by email.')
    await form.locator('[data-topic-reason]').fill('  \n ')
    await form.locator('[data-topic-exclude-save]').click()
    await expect(form.getByText(en('specs.topics.exclude.empty'))).toBeVisible()
    await expect(form.locator('[data-topic-reason]')).toBeFocused()
    await form.locator('[data-topic-reason]').fill('字'.repeat(501))
    await form.locator('[data-topic-exclude-save]').click()
    await expect(form.getByText(en('specs.topics.exclude.tooLong', { used: 501, max: 500 }))).toBeVisible()
    await expectNoSeriousViolations(eddie, { include: '[data-settings-dialog="topic-exclude"]' })
    await form.locator('[data-topic-reason]').fill('Nobody prints here 🍷 {{name}} <b>x</b>')
    await form.locator('[data-topic-exclude-save]').dblclick()
    await expect(form).toHaveCount(0)
    await expect(row(eddie, 'printing')).toHaveAttribute('data-topic-state', 'not_relevant')
    await expect(row(eddie, 'printing')).toBeFocused()
    await expect(row(eddie, 'printing')).toContainText('Nobody prints here 🍷 {{name}} <b>x</b>')
    await expect(row(eddie, 'printing').locator('[data-topic-action]')).toHaveCount(1)
    await expect(said(eddie)).toHaveText(en('specs.topics.said.excluded', { topic: 'Printing' }))
  })

  await test.step('somebody else is first: the page behind changes by itself, and nothing is overwritten', async () => {
    await action(eddie, 'export', 'exclude').click()
    const form = dialog(eddie, 'topic-exclude')
    await form.locator('[data-topic-reason]').fill('Mine')
    await clientOf(team).call('specs.topics.exclude', { params: { orgId: team.orgId, projectId: target.project.id, topic: 'export' }, body: { reason: 'The owner was first' } })
    await expect(row(eddie, 'export')).toHaveAttribute('data-topic-state', 'not_relevant', { timeout: 15_000 })
    await form.locator('[data-topic-exclude-save]').click()
    await expect(form.getByText(en('specs.topics.errors.stale'))).toBeVisible()
    await expect(form.locator('[data-topic-reason]')).toHaveValue('Mine')
    await eddie.keyboard.press('Escape')
    await expect(row(eddie, 'export')).toBeFocused()
    await expect(row(eddie, 'export')).toContainText('The owner was first')
  })

  await test.step('it matters after all: what the agent found is there again', async () => {
    await action(eddie, 'export', 'include').click()
    await expect(row(eddie, 'export')).toHaveAttribute('data-topic-state', 'missing')
    await expect(row(eddie, 'export')).toBeFocused()
  })

  await test.step('an open point starts with the topic’s question, and the topic shows it', async () => {
    await action(eddie, 'undo', 'point').click()
    const form = dialog(eddie, 'add-open-point')
    const undo = PROJECT_TOPICS.find((topic) => topic.id === 'undo')!
    await expect(form.locator('[data-point-title]')).toHaveValue(undo.question)
    await expect(form.locator('[data-point-note]')).toHaveValue(/Undo and cancel\nLooked for cancel and return/)
    await form.locator('[data-point-assumption-input="assumed"]').fill('Fourteen days, as in the old shop.')
    await form.locator('[data-point-submit]').dblclick()
    await expect(form).toHaveCount(0)
    await expect(row(eddie, 'undo').locator('[data-topic-point="1"]')).toBeVisible()
    await expect(action(eddie, 'undo', 'point')).toHaveCount(0)
    const topic = (await readTopics(team, target)).items.find((t) => t.id === 'undo')
    expect(topic?.point).toEqual({ number: 1, state: 'open' })
    await row(eddie, 'undo').locator('[data-topic-point]').click()
    await expect(eddie.getByText(undo.question).first()).toBeVisible()
  })

  await test.step('the agent is asked with the skill for a check, and without it for a text', async () => {
    await shareConnection(team, await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' }))
    await openTopics(eddie, team, target)
    await eddie.locator('[data-topics-check]').click()
    await expect(eddie.locator('[data-chat-question]')).toHaveValue(en('specs.topics.agent.check'), { timeout: 15_000 })
    await expect(eddie.locator('[data-chat-skill="missing-topics"]')).toBeVisible()
    await openTopics(eddie, team, target)
    await action(eddie, 'deletion_keeping', 'ask').click()
    const topic = PROJECT_TOPICS.find((t) => t.id === 'deletion_keeping')!
    await expect(eddie.locator('[data-chat-question]')).toHaveValue(en('specs.topics.agent.text', { topic: topic.name, question: topic.question }), { timeout: 15_000 })
    await expect(eddie.locator('[data-chat-skill="missing-topics"]')).toHaveCount(0)
  })

  await test.step('the kinds of system decide which topics are there; none is not a choice', async () => {
    await openTopics(eddie, team, target)
    await eddie.locator('[data-topic-systems-change]').click()
    const form = dialog(eddie, 'topic-systems')
    await expect(form.locator('[data-topic-system="web_shop"]')).toBeChecked()
    await form.locator('[data-topic-system="web_shop"]').uncheck()
    await expect(form.locator('[data-topic-systems-save]')).toBeDisabled()
    await form.locator('[data-topic-system="batch"]').check()
    await form.locator('[data-topic-systems-save]').click()
    await expect(form).toHaveCount(0)
    await expect(eddie.locator('[data-topic]')).toHaveCount(PROJECT_TOPICS.filter((topic) => topic.systems.includes('batch')).length)
    await expect(eddie.locator('[data-topic-systems]')).toContainText(en('specs.topics.systems.chosen', { systems: en('specs.quality.system.batch') }))
  })
})

test('a Commenter and a Viewer read, the approver is told, another organisation finds nothing, and the switch off stops changes', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  const { page: eddie } = team.people[EDDIE]!
  const target = await shop(team, 'TOR')
  await checked(team, target, EDDIE, FOUND)

  await test.step('they read the table, and have no button', async () => {
    for (const email of [MIA, VIC]) {
      const { page } = team.people[email]!
      await openTopics(page, team, target)
      await expect(page.locator('[data-topic-state="missing"]')).toHaveCount(3)
      await expect(page.locator('[data-topic-action], [data-topics-check], [data-topic-systems-change]')).toHaveCount(0)
      const refused = clientOf(team, team.people[email]!).call('specs.topics.exclude', { params: { orgId: team.orgId, projectId: target.project.id, topic: 'undo' }, body: { reason: 'No' } })
      await expect(refused).rejects.toMatchObject({ code: 'forbidden' })
    }
  })

  await test.step('the approver of the requirements reads which topics are missing, and may approve', async () => {
    const { page: owner } = team.owner
    await openDocument(owner, team, target, 'requirements')
    await pressStep(owner, 'requirements', 'approve')
    const notice = dialog(owner, 'approve-phase').locator('[data-approve-missing-topics="3"]')
    await expect(notice).toContainText('Undo and cancel')
    await expect(notice.locator('[data-approve-topics-link]')).toHaveAttribute('href', topicsPath(team, target))
    await expect(dialog(owner, 'approve-phase').locator('[data-approve-confirm]')).toBeEnabled()
    await expectNoSeriousViolations(owner, { include: '[data-settings-dialog="approve-phase"]' })
    await owner.keyboard.press('Escape')
  })

  await test.step('somebody of another organisation finds nothing', async () => {
    const context = await browser.newContext()
    const page = await context.newPage()
    await signInAs(page, 'owner@globex.test', '/unsubscribe')
    for (const path of [`spec-projects/${target.project.id}/topics`, 'spec-topics']) {
      expect((await page.request.get(`/api/v1/orgs/${team.orgId}/${path}`)).status()).toBe(404)
    }
    await page.goto(topicsPath(team, target))
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.locator('[data-topics]')).toHaveCount(0)
    await context.close()
  })

  await test.step('at 320 px the page and its dialogs fit', async () => {
    await eddie.setViewportSize({ width: 320, height: 720 })
    await openTopics(eddie, team, target)
    await expectNoOverflow(eddie)
    await action(eddie, 'undo', 'exclude').click()
    await expect(dialog(eddie, 'topic-exclude')).toBeVisible()
    await expectNoOverflow(eddie)
    await eddie.keyboard.press('Escape')
    await expect(action(eddie, 'undo', 'exclude')).toBeFocused()
    await eddie.setViewportSize({ width: 1280, height: 800 })
  })

  await test.step('with the switch off the tab is gone, and the address still shows what was found', async () => {
    await setFlag('specs.missing_topics', '--deny-org', team.orgSlug)
    await expect(async () => {
      await reloadShown(eddie, team, ready(eddie))
      await expect(eddie.getByText(en('specs.topics.off'))).toBeVisible({ timeout: 2_000 })
    }).toPass({ timeout: 60_000 })
    await expect(eddie.locator('[data-topic-state="missing"]')).toHaveCount(3)
    await expect(eddie.locator('[data-topic-action], [data-topics-check], [data-topic-systems-change]')).toHaveCount(0)
    await expect(eddie.getByRole('link', { name: en('specs.topics.title'), exact: true })).toHaveCount(0)
  })
})

test('the organisation’s own topics: added, changed and deleted by an Admin, read by an Editor, and part of the projects', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }, { email: EDDIE, orgRole: 'editor' }])
  const { page: adam, consoleGuard } = team.people[ADAM]!
  const { page: eddie } = team.people[EDDIE]!
  // a topic somebody else changed meanwhile
  consoleGuard.allow(/status of 409/)
  const target = await shop(team, 'TOW')
  await checked(team, target, EDDIE, FOUND)
  const own = adam.locator('[data-org-topics="own"] [data-org-topic]')
  const field = (name: string) => dialog(adam, 'own-topic').locator(`[data-own-topic-field="${name}"]`)
  const save = dialog(adam, 'own-topic').locator('[data-own-topic-save]')

  await test.step('from the Specs home; every topic of the product is there', async () => {
    await openShown(adam, team, specsPaths.home(team.orgSlug), adam.locator('[data-org-topics-link]'))
    await adam.locator('[data-org-topics-link]').click()
    await expect(adam).toHaveURL(new RegExp(`${orgTopics(team)}$`))
    await expect(adam.locator('[data-org-topics="product"] [data-org-topic]')).toHaveCount(PROJECT_TOPICS.length)
    await expectNoSeriousViolations(adam)
  })

  await test.step('the form says what is missing at its field, and saves once', async () => {
    await adam.locator('[data-org-topic-add]').click()
    await expect(field('name')).toBeFocused()
    await save.click()
    await expect(dialog(adam, 'own-topic').getByText(en('specs.topics.own.required'))).toHaveCount(4)
    await expect(dialog(adam, 'own-topic').getByText(en('specs.topics.own.noSystem'))).toBeVisible()
    await expectNoSeriousViolations(adam, { include: '[data-settings-dialog="own-topic"]' })
    await field('name').fill('Sealed cellars 東京 🍷')
    await field('question').fill('Who may open a sealed cellar,\nand who is told?')
    await field('example0').fill('Only the cellar master opens it.')
    await field('example1').fill('The owner gets an email.')
    await field('words').fill('seal, Seal\ncellar')
    await dialog(adam, 'own-topic').locator('[data-topic-system="web_shop"]').check()
    await save.dblclick()
    await expect(dialog(adam, 'own-topic')).toHaveCount(0)
    await expect(own).toHaveCount(1)
    await expect(own).toContainText('Who may open a sealed cellar, and who is told?')
    await expect(own).toContainText(en('specs.topics.own.wordsAre', { words: 'seal, cellar' }))
  })

  await test.step('a project of that kind has it, not checked yet; an Editor only reads the list', async () => {
    await openTopics(eddie, team, target)
    const topic = eddie.locator('[data-topic]', { hasText: 'Sealed cellars 東京 🍷' })
    await expect(topic).toHaveAttribute('data-topic-state', 'unchecked')
    await expect(topic.locator('[data-topic-own]')).toHaveText(en('specs.topics.own.badge'))
    await openShown(eddie, team, orgTopics(team), eddie.locator('[data-org-topics="own"] [data-org-topic]'))
    await expect(eddie.locator('[data-org-topic-add], [data-org-topic-change], [data-org-topic-delete]')).toHaveCount(0)
  })

  await test.step('one that somebody changed meanwhile is not overwritten', async () => {
    await own.locator('[data-org-topic-change]').click()
    await field('name').fill('Sealed')
    const { own: [topic] } = await clientOf(team).call('specs.ownTopics.list', { params: { orgId: team.orgId } })
    await clientOf(team).call('specs.ownTopics.put', { params: { orgId: team.orgId, topicId: topic!.id }, body: { revision: topic!.revision, topic: { ...topic!.topic, name: 'Closed cellars' } } })
    await save.click()
    await expect(dialog(adam, 'own-topic').getByText(en('specs.meanwhile.changed'))).toBeVisible()
    await expect(dialog(adam, 'own-topic').locator('[data-saved-meanwhile]')).toContainText('Closed cellars')
    await expect(field('name')).toHaveValue('Sealed')
    await adam.keyboard.press('Escape')
    await expect(own).toContainText('Closed cellars')
    await own.locator('[data-org-topic-change]').click()
    await expect(save).toBeDisabled()
    await field('name').fill('Cellars that are sealed')
    await save.click()
    await expect(own).toContainText('Cellars that are sealed')
  })

  await test.step('the list for one kind of system, and 320 px', async () => {
    await adam.locator('[data-org-topics-system]').selectOption('mobile_app')
    await expect(own).toHaveCount(0)
    await expect(adam.locator('[data-org-topics-none]')).toHaveText(en('specs.topics.own.noneForSystem'))
    await expect(adam.locator('[data-org-topics="product"] [data-org-topic]')).toHaveCount(PROJECT_TOPICS.filter((topic) => topic.systems.includes('mobile_app')).length)
    await adam.locator('[data-org-topics-system]').selectOption('')
    await adam.setViewportSize({ width: 320, height: 720 })
    await expectNoOverflow(adam)
    await own.locator('[data-org-topic-change]').click()
    await expectNoOverflow(adam)
    await adam.keyboard.press('Escape')
    await adam.setViewportSize({ width: 1280, height: 800 })
  })

  await test.step('deleted, it is gone from the project too', async () => {
    await own.locator('[data-org-topic-delete]').click()
    const confirm = dialog(adam, 'own-topic-delete')
    await adam.keyboard.press('Escape')
    await expect(confirm).toHaveCount(0)
    await expect(own).toHaveCount(1)
    await own.locator('[data-org-topic-delete]').click()
    await confirm.getByRole('button', { name: en('specs.quality.entries.delete') }).click()
    await expect(own).toHaveCount(0)
    await expect(adam.locator('[data-org-topics-said]')).toHaveText(en('specs.topics.own.deleted'))
    await expect(adam.locator('#own-topics-title')).toBeFocused()
    expect((await readTopics(team, target)).items.some((topic) => topic.isOwn)).toBe(false)
  })
})
