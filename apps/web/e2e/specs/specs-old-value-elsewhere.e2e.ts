/**
 * QAL-2 (#1955): a rule was changed, and other pages still say what it said. On the local stack; the code is a repository on
 * the fake GitHub, whose line a person named for the rule, as an agent does that reads an old system.
 *
 * - The card on the page of the rule says what it said, what it says now, and which places still say the old value: a rule beside it, a design and
 *   a rule of another feature, and not a rule that means other 14 days. It is gone when all of them follow, and back with the old words of one.
 * - One press asks the agent, with the places in the question; where the agent may write nothing it leads to the first place.
 * - **What is live today** shows the words that the code was read for, and beside them what the rule says now.
 * - A Viewer reads the card, has nothing to press but to tell somebody; the home of the project leads to the page. By keyboard, axe, 320 pixels.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { shareConnection } from './support/chat-turns.ts'
import { alertCard, ALERTS } from './support/page-alerts.ts'
import { openPanel, showTab } from './support/side-panel.ts'
import { editorArea, seedDocument, selectText, untilStored } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, testBefore as test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDDIE = 'editor@acme.test'
const VICTOR = 'viewer@acme.test'
const KEY = 'OLD'
const soon = { timeout: 15_000 }
const w = (key: string, values?: Record<string, string | number>) => en(`specs.alerts.valueElsewhere.${key}`, values)

const PROGRAM = '       MOVE WS-DUE TO WS-FIRST.\n       ADD 14 TO WS-FIRST.\n       PERFORM WRITE-LETTER.\n'
const FIRST = (days: number) => `The first reminder goes out ${days} days after the due date.`
const reminders = `# Premium reminders\n\n## Overview\n\nWhoever does not pay is reminded.\n\n## Requirements\n\n- REQ-PRL-002: ${FIRST(14)}\n- REQ-PRL-011: The reminder fee is added 14 days after the due date, with the first reminder.\n`
const letters = `# Letters\n\n## Requirements\n\n- REQ-LET-001: A letter goes to the policy holder 14 days after the due date.\n- REQ-LET-002: A letter is kept for 14 years.\n`
const inside = (days: number) => `# Reminders inside\n\n## Overview\n\nThe program REMIND adds ${days} days to the due date and writes the letter.\n`

interface Old {
  team: SpecsTeam
  documents: Readonly<Record<'reminders' | 'letters' | 'inside', string>>
  url(path: string): string
}

const card = (page: Page) => alertCard(page, 'value_elsewhere')
const answered = (page: Page) => page.waitForResponse((res) => ALERTS.test(res.url()) && res.request().method() === 'GET', { timeout: 60_000 })
async function open(page: Page, old: Old, path = '/features/premium-reminders'): Promise<void> {
  const alerts = answered(page)
  await openShown(page, old.team, old.url(path), editorArea(page))
  await alerts
  await showTab(page, 'agent')
}
/** The page is told of comments and of answers, and reads what the texts say when it is opened. */
async function again(page: Page, old: Old): Promise<void> {
  const alerts = answered(page)
  await reloadShown(page, old.team, editorArea(page))
  await alerts
  await showTab(page, 'agent')
}
/** Somebody writes other words over these in the page that is open, and they are stored. */
async function change(page: Page, old: Old, on: keyof Old['documents'], from: string, to: string): Promise<void> {
  await selectText(page, from)
  await page.keyboard.type(to)
  await untilStored(old.team, old.documents[on], (markdown) => markdown.includes(to), to)
}

// with `specs.full_depth` the list of the places of a value stands there in place of this card (specs-value-changes.e2e.ts)
test('a rule that was changed: which places still say the old value, the agent is asked for them in one press, and the card goes with the last one', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: VICTOR, orgRole: 'viewer' }])
  const { orgId } = team
  const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['billing-demo'] })
  const repo = repositories[0]!
  const project = await createProject(team, { name: 'Policies', key: KEY })
  await addProjectMember(team, project.id, EDDIE, 'editor')
  await addProjectMember(team, project.id, VICTOR, 'viewer')
  const at = { orgId, projectId: project.id }
  await clientOf(team).call('specs.repositories.connect', { params: at, body: { gitRepositoryId: repo.id } })
  await fakeGithub.pushCommit(repo.fullName, { 'cobol/REMIND.cbl': PROGRAM }, 'The reminders')
  const editor = team.people[EDDIE]!.page
  const viewer = team.people[VICTOR]!.page
  const api = clientOf(team, editor)
  const feature = (name: string, title: string) => api.call('specs.projectDocs.create', { params: at, body: { kind: 'feature', name, title } })
  const [one, two] = [await feature('premium-reminders', 'Premium reminders'), await feature('letters', 'Letters')]
  const design = await api.call('specs.projectDocs.create', { params: at, body: { kind: 'system_design', name: 'reminders-inside', title: 'Reminders inside', scope: 'feature', featureId: one.id } })
  const old: Old = { team, documents: { reminders: one.id, letters: two.id, inside: design.id }, url: (path) => `${specsPaths.project(team.orgSlug, KEY)}${path}` }
  await seedDocument(team, one.id, reminders)
  await seedDocument(team, two.id, letters)
  await seedDocument(team, design.id, inside(14))
  // a text that is written past the editor: its rules are read when somebody asks for them
  expect((await api.call('specs.featureRules.list', { params: { orgId, documentId: two.id } })).items).toHaveLength(2)
  // the letter rests on the line beside: that is how the two rules are known to be about the same thing
  for (const [documentId, anchor, line] of [[one.id, 'REQ-PRL-002', 2], [two.id, 'REQ-LET-001', 3], [two.id, 'REQ-LET-002', 3]] as const) {
    await api.call('specs.sources.create', { params: { orgId, documentId }, body: { anchor, target: { kind: 'code', path: 'cobol/REMIND.cbl', lineFrom: line, lineTo: line } } }, { idempotencyKey: randomUUID() })
  }

  await test.step('everything says 14 days: no card', async () => {
    await open(editor, old)
    await expect(card(editor)).toHaveCount(0)
  })

  await test.step('where the agent may write nothing, the button leads to the first place', async () => {
    await setFlag('specs.agent_writes', '--deny-org', team.orgSlug)
    await change(editor, old, 'reminders', 'goes out 14 days', 'goes out 21 days')
    await again(editor, old)
    await expect(card(editor)).toContainText(w('title_other', { count: 3, was: '14 days' }), soon)
    await expect(card(editor)).toContainText(w('changed', { rule: 'REQ-PRL-002', now: '21 days' }))
    await expect(card(editor)).toContainText('Not so yet: REQ-PRL-011, the design “Reminders inside”')
    await expect(card(editor)).toContainText('REQ-LET-001')
    // what is kept for 14 years is something else
    await expect(card(editor)).not.toContainText('REQ-LET-002')
    await expect(card(editor).locator('[data-alert-read]')).toHaveText(w('read'))
    await expect(card(editor).locator('[data-alert-read]')).toHaveAttribute('href', /\/features\/premium-reminders$/)
    await expect(card(editor).locator('[data-alert-change-places]')).toHaveCount(0)
    await setFlag('specs.agent_writes', '--remove-deny-org', team.orgSlug)
  })

  await test.step('what is live today is what the code was read for, with the words of now beside it', async () => {
    await openPanel(editor, 'feature-rules')
    await editor.locator('[data-rules-filter-field]').selectOption('today')
    const rule = editor.locator('[data-rules] li').filter({ hasText: 'reminder goes out' })
    await expect(rule.locator('[data-rule-text]')).toHaveText(FIRST(14))
    await expect(rule.locator('[data-rule-says-now]')).toContainText(en('specs.rules.rule.changedSince'))
    await expect(rule.locator('[data-rule-says-now]')).toContainText(FIRST(21))
    // the rule beside it was not changed: nothing is said about it
    await expect(editor.locator('[data-rules] li').filter({ hasText: 'The reminder fee' }).locator('[data-rule-says-now]')).toHaveCount(0)
    await expectNoSeriousViolations(editor, { include: '[data-rules]' })
  })

  await test.step('a Viewer reads the card and has nothing to press but to tell somebody', async () => {
    await open(viewer, old)
    await expect(card(viewer)).toContainText(w('title_other', { count: 3, was: '14 days' }), soon)
    await expect(card(viewer).locator('[data-piece-action="main"][data-alert-read], [data-alert-change-places]')).toHaveCount(0)
    await expect(card(viewer).locator('[data-alert-tell]')).toBeVisible()
  })

  await test.step('it waits on the home of the project, which leads to the page', async () => {
    const waits = editor.locator('[data-wait-kind="page_alert"]').filter({ hasText: en('specs.project.waits.valueElsewhere_other', { count: 3 }) })
    await openShown(editor, team, old.url(''), waits)
    await waits.locator('[data-wait-go]').click()
    await expect(editor).toHaveURL(/\/features\/premium-reminders/, soon)
    await expect(card(editor)).toBeInViewport(soon)
  })

  await test.step('at 320 pixels it is all there, and nothing goes sideways', async () => {
    await editor.setViewportSize({ width: 320, height: 720 })
    await showTab(editor, 'agent')
    await expect(card(editor)).toContainText('REQ-LET-001', soon)
    expect(await sideways(editor)).toEqual([])
    await editor.setViewportSize({ width: 1440, height: 900 })
  })

  await test.step('with a connection one press asks the agent, by keyboard, and the question names the places', async () => {
    await shareConnection(team, { baseUrl: 'https://models.example.com/v1', model: 'never-asked' })
    await again(editor, old)
    const press = card(editor).locator('[data-alert-change-places]')
    await expect(press).toHaveText(w('change_other'), soon)
    await expectNoSeriousViolations(editor, { include: '[data-document-alert="page-value_elsewhere"]' })
    await press.focus()
    await editor.keyboard.press('Enter')
    const question = editor.locator('[data-chat-message="person"]')
    await expect(question).toHaveCount(1, { timeout: 30_000 })
    await expect(question).toContainText('REQ-PRL-002 said “14 days” and says “21 days” now.')
    await expect(question).toContainText('REQ-PRL-011, Reminders inside, REQ-LET-001')
    // while the agent works the cards are one line; nobody answers here
    await editor.locator('[data-chat-cancel]').filter({ visible: true }).click()
    await expect(card(editor)).toBeVisible(soon)
  })

  await test.step('place by place it gets less, and with the last one the card is gone', async () => {
    await change(editor, old, 'reminders', 'is added 14 days', 'is added 21 days')
    await seedDocument(team, design.id, inside(21))
    await again(editor, old)
    await expect(card(editor)).toContainText(w('title_one', { count: 1, was: '14 days' }), soon)
    await expect(card(editor)).toContainText('REQ-LET-001')
    await open(editor, old, '/features/letters')
    // it is said where the value changed, and not on each page that still has the old one
    await expect(card(editor)).toHaveCount(0)
    await change(editor, old, 'letters', 'policy holder 14 days', 'policy holder 21 days')
    await open(editor, old)
    await expect(card(editor)).toHaveCount(0)
    // somebody takes it back in one place
    await open(editor, old, '/features/letters')
    await change(editor, old, 'letters', 'policy holder 21 days', 'policy holder 14 days')
    await open(editor, old)
    await expect(card(editor)).toContainText('REQ-LET-001', soon)
  })
})
