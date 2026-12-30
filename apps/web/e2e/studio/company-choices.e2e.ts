/**
 * "Choose from Jira" (CNX-7, docs/agents/connect-studio.md, "The fields of the company"), on the local stack with the switch `studio.gaps.cnx`, a real
 * Runtime and the made-up systems of infra/dev/fake-apps:
 *
 * - The states of the project that stands beside them go into a start, a step and the values that an input may have.
 * - What something belongs to is chosen first: the board of a list, the database and the field of a value.
 * - What stands in the field and the system does not name stays, and what a step gives too.
 * - Without a Runtime, with an old one, and when the system refuses, the page says so in words, and the field is written by hand as before.
 * - In both themes, on a phone and with the keyboard only.
 */
import type { Locator, Page } from '@playwright/test'
import { join } from 'node:path'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { filesOf } from './support/code.ts'
import { example, makeProject, projectPath, type TextFile } from './support/projects.ts'
import { startConnected } from './support/runtime-program.ts'
import { closeServices, openServices } from './support/service.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await openServices(page.request, org)
})
test.afterEach(async ({ page, org }) => {
  await leaveStudio(page, org)
  await closeServices(page.request, org)
})
test.use({ actionTimeout: 20_000 })

/** Where the pictures of the pages go, for whoever wants to look at them: `FIELDS_PICTURES=<folder>`. */
const PICTURES = process.env.FIELDS_PICTURES
const picture = async (page: Page, name: string) => { if (PICTURES) await page.screenshot({ path: join(PICTURES, `choices-${name}.png`) }) }

const VALID = '{ from: 2027-01-01, until: null }'
const TICKETS = 'ontology/reads/find-tickets.yaml'
const ADD = 'ontology/actions/add-card.yaml'
/** It asks only for the title: the board and the list are always the same, and the package does not say them yet. */
const NOTE = 'ontology/actions/note-card.yaml'
const FLOW = 'workflows/follow-up.yaml'
/** The package "tasks", with a start and a read of Jira, an action of Trello and a read of Notion. */
function files(): TextFile[] {
  const tasks = example('tasks')
  const of = (path: string) => tasks.find((one) => one.path === path)!.content
  return [
    ...tasks.filter(({ path }) => path !== 'connections.yaml' && path !== FLOW),
    { path: 'connections.yaml', content: `${of('connections.yaml').trimEnd()}
  tickets: { kind: app, app: jira, title: Jira, access: itself }
  boards: { kind: app, app: trello, title: Trello, access: itself }
  notes: { kind: app, app: notion, title: Notion, access: itself }
` },
    { path: TICKETS, content: `id: find-tickets
title: Find tickets
connection: tickets
call: { action: find-issues, version: "1", limit: 20, values: { project: [PAY] } }
input:
  type: object
  properties:
    words: { type: string, title: Words, maxLength: 500 }
    state: { type: array, title: States, items: { type: string, maxLength: 100 }, maxItems: 20 }
output: { type: array, maxItems: 20, items: { type: object, properties: { issue: { type: string }, title: { type: string } }, required: [issue, title] } }
state: draft
source: { kind: service, ref: jira, place: find-issues }
owner: role:purchasing-lead
valid: ${VALID}
` },
    { path: ADD, content: `id: add-card
title: Add a card
connection: boards
call: { action: make-card, version: "1" }
input:
  type: object
  properties:
    board: { type: string, title: Board, maxLength: 500 }
    list: { type: string, title: List, maxLength: 300 }
    title: { type: string, title: Title, maxLength: 400 }
    labels: { type: array, title: Labels, items: { type: string, maxLength: 300 }, maxItems: 50 }
  required: [board, list, title]
key_sent_as: connection
state: draft
source: { kind: service, ref: trello, place: make-card }
owner: role:purchasing-lead
valid: ${VALID}
` },
    { path: NOTE, content: `id: note-card
title: Note a card
connection: boards
call: { action: make-card, version: "1" }
input:
  type: object
  properties:
    title: { type: string, title: Title, maxLength: 400 }
  required: [title]
key_sent_as: connection
state: draft
owner: role:purchasing-lead
valid: ${VALID}
` },
    { path: 'ontology/reads/find-rows.yaml', content: `id: find-rows
title: Find rows
connection: notes
call: { action: find-rows, version: "1" }
state: draft
owner: role:purchasing-lead
valid: ${VALID}
` },
    { path: FLOW, content: of(FLOW)
      .replace('  - { id: from-the-shop, kind: api }\n', () => '  - { id: from-the-shop, kind: api }\n  - { id: moved, kind: app, connection: tickets, start: issue-moved, version: "1", with: { project: PAY, state: Gone } }\n  - { id: row, kind: app, connection: notes, start: row-made, version: "1" }\n')
      .replace('steps:\n', () => 'steps:\n  - { id: tickets, title: Look for tickets, kind: read, read: find-tickets, with: { state: ["${input.order}"] } }\n  - { id: card, title: Make a card, kind: action, action: add-card, with: { board: Website, title: Order }, on_failure: stop }\n') },
  ]
}

const dialog = (page: Page) => page.getByRole('dialog')
const field = (within: Page | Locator, path: string) => within.locator(`[data-field="${path}"]`)
/** A field that is not in the package yet: the button that brings it. */
const bring = async (page: Page, path: string) => {
  const [group, name] = [path.slice(0, path.lastIndexOf('.')), path.slice(path.lastIndexOf('.') + 1)]
  await page.locator(`:is([data-field="${group}"], [data-entry="${group}"]) [data-more-field="${name}"]`).click()
  await expect(field(page, path)).toBeVisible()
}
const choose = (page: Page, path: string) => field(page, path).locator('[data-choose-from]').first()
const row = (page: Page, value: string) => page.locator(`[data-choice="${value}"]`)
const box = (page: Page, value: string) => row(page, value).locator('input')
const takeIn = (page: Page) => page.locator('[data-choose-take]')
const values = (page: Page) => page.locator('[data-choice]').evaluateAll((all) => all.map((one) => one.getAttribute('data-choice')))
const isSaved = (page: Page) => expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')
const systems = (page: Page, org: StudioOrg) => startConnected(page.request, org, 'systems-runtime-program.ts', 'Berlin')
const newProject = (page: Page, org: StudioOrg) => makeProject(page.request, org, 'Choose from the systems', files())
const fileOf = async (page: Page, org: StudioOrg, project: Parameters<typeof filesOf>[2], file: string) => (await filesOf(page, org, project)).files.get(file) ?? ''
const open = async (page: Page, org: StudioOrg, project: { id: string }, query: Record<string, string>) => { await page.goto(projectPath(org, project, { workflow: 'follow-up', ...query })) }

test.describe('with a Runtime', () => {
  test.slow()

  test('the states of the project beside them go into a step, and the board says which lists there are', async ({ page, org }) => {
    const project = await newProject(page, org)
    const runtime = await systems(page, org)
    try {
      // A list of a step: what another step gives stays in it
      await open(page, org, project, { step: 'tickets' })
      await choose(page, 'with.state').click()
      await expect(dialog(page)).toContainText(en('studio.ready.choose.title', { what: 'State', system: 'Jira' }))
      await expect(page.locator('[data-choose-within="project"]')).toContainText('PAY')
      // nobody has to press anything more, and the keyboard is where the answer is
      await expect(page.locator('[data-choose-find]')).toBeFocused()
      expect(await values(page)).toEqual(['To Do', 'In Progress', 'Done', 'Waiting for customer'])
      await picture(page, '1-states')
      await page.keyboard.type('PROGRESS')
      await expect(page.locator('[data-choose-found]')).toHaveAttribute('data-choose-found', '1')
      // Enter in the search takes nothing
      await page.keyboard.press('Enter')
      await expect(dialog(page)).toBeVisible()
      await box(page, 'In Progress').check()
      await page.locator('[data-choose-find]').fill('')
      await box(page, 'Done').check()
      await expect(page.locator('[data-choose-found]')).toContainText(en('studio.ready.own.chosen_other', { number: '2' }))
      await takeIn(page).click()
      await expect(dialog(page)).toHaveCount(0)
      await expect(choose(page, 'with.state')).toBeFocused()
      await isSaved(page)
      expect(await fileOf(page, org, project, FLOW)).toMatch(/with:\s*\{?\s*state:\s*\[\s*"?\$\{input\.order\}"?, In Progress, Done\s*\]/)

      // One value: the lists of the board in the field beside it
      await open(page, org, project, { step: 'card' })
      await choose(page, 'with.list').click()
      await expect(page.locator('[data-choose-within="board"]')).toContainText('Website')
      await expect(box(page, 'Doing')).toHaveAttribute('type', 'radio')
      await box(page, 'Doing').check()
      await takeIn(page).click()
      await expect(field(page, 'with.list').locator('input').first()).toHaveValue('Doing')
      // the same question for the labels, and nothing is sent when nothing was changed
      await choose(page, 'with.board').click()
      await expect(box(page, 'Website')).toBeChecked()
      await takeIn(page).click()
      await expect(dialog(page)).toHaveCount(0)
      await isSaved(page)
      expect(await fileOf(page, org, project, FLOW)).toMatch(/board: Website[\s\S]{0,40}list: Doing|list: Doing/)
      await page.locator('[data-undo]').click()
      await expect.poll(() => fileOf(page, org, project, FLOW)).not.toContain('list: Doing')
    } finally {
      await runtime.close()
    }
  })

  test('what an input may be is chosen too, and a board that the package does not name is asked for first', async ({ page, org }) => {
    const project = await newProject(page, org)
    const runtime = await systems(page, org)
    try {
      await open(page, org, project, { thing: 'actions/note-card' })
      // the call itself: a value that is always the same
      await choose(page, 'call.values.board').click()
      await expect(page.locator('[data-choose-list]')).toBeVisible()
      await box(page, 'Office move').check()
      await takeIn(page).click()
      await isSaved(page)
      await expect.poll(() => fileOf(page, org, project, NOTE)).toMatch(/values:\s*\{?\s*board: Office move/)
      await page.locator('[data-undo]').click()
      await expect.poll(() => fileOf(page, org, project, NOTE)).not.toContain('Office move')

      await choose(page, 'call.values.list').click()
      const first = page.locator('[data-choose-first="board"]')
      await expect(first).toBeFocused()
      await expect(page.locator('[data-choose-list]')).toHaveCount(0)
      await expect(takeIn(page)).toBeDisabled()
      await first.selectOption('Website')
      await expect(row(page, 'Doing')).toBeVisible()
      expect(await values(page)).toEqual(['To do', 'Doing', 'Done'])
      await picture(page, '2-board-first')
      // Another board has other lists, and the way back asks nobody again
      await first.selectOption('Office move')
      await expect(row(page, 'Doing')).toHaveCount(0)
      await first.selectOption('Website')
      await expect(row(page, 'Doing')).toBeVisible()
      await box(page, 'Doing').check()
      await takeIn(page).click()
      await isSaved(page)
      const made = await fileOf(page, org, project, NOTE)
      expect(made).toContain('list: Doing')
      expect(made).not.toContain('Website')

      // The values that an input may have: several of them
      await open(page, org, project, { thing: 'actions/add-card' })
      await page.locator('[data-entry="input.properties.board"] > div:first-child > button').first().click()
      await bring(page, 'input.properties.board.enum')
      await choose(page, 'input.properties.board.enum').click()
      await box(page, 'Website').check()
      await box(page, 'Office move').check()
      await takeIn(page).click()
      await isSaved(page)
      await expect.poll(() => fileOf(page, org, project, ADD)).toMatch(/enum: \[\s*(Website, Office move|Office move, Website)\s*\]/)
    } finally {
      await runtime.close()
    }
  })

  test('a start takes the states, the database and its field, and says what a number stands for', async ({ page, org }) => {
    const project = await newProject(page, org)
    const runtime = await systems(page, org)
    try {
      await open(page, org, project, { thing: 'workflows/follow-up' })
      const entry = (path: string) => page.locator(`[data-entry="${path}"] > div:first-child > button`).first()
      await entry('triggers.2').click()
      await choose(page, 'triggers.2.with.state').click()
      // the package names one that Jira does not know any more: it stays until somebody takes it out
      await expect(row(page, 'Gone')).toContainText(en('studio.ready.choose.notNamed', { system: 'Jira' }))
      await expect(box(page, 'Gone')).toBeChecked()
      await picture(page, '3-not-named')
      await box(page, 'Done').check()
      await takeIn(page).click()
      await isSaved(page)
      await expect.poll(() => fileOf(page, org, project, FLOW)).toMatch(/project: PAY, state: Done/)

      await entry('triggers.3').click()
      await choose(page, 'triggers.3.with.database').click()
      await row(page, '16db09a8-0f45-4f51-af30-5a6561f0dd92').locator('input').check()
      await takeIn(page).click()
      await expect(field(page, 'triggers.3.with.database').locator('[data-choose-titles]')).toHaveText('Tasks')
      await choose(page, 'triggers.3.with.value').click()
      await expect(page.locator('[data-choose-within="database"]')).toBeVisible()
      await page.locator('[data-choose-first="field"]').selectOption('Status')
      await expect(row(page, 'Not started')).toBeVisible()
      await box(page, 'Not started').check()
      await takeIn(page).click()
      await isSaved(page)
      await expect.poll(() => fileOf(page, org, project, FLOW)).toMatch(/value: Not started/)
    } finally {
      await runtime.close()
    }
  })

  test('what goes wrong is said, can be stopped, and works at the next press', async ({ page, org }) => {
    const project = await newProject(page, org)
    const runtime = await systems(page, org)
    let isClosed = false
    try {
      await runtime.tell('fault trello token_ended')
      await open(page, org, project, { step: 'card' })
      await choose(page, 'with.board').click()
      await expect(page.locator('[data-own-failed]')).toContainText(en('studio.map.questions.work.failed'))
      await picture(page, '4-failed')
      await runtime.tell('mend')
      await page.locator('[data-choose-again]').click()
      await expect(row(page, 'Website')).toBeVisible()
      await expect(page.locator('[data-own-failed]')).toHaveCount(0)
      // Somebody archives a list over there: the next question knows it
      await page.keyboard.press('Escape')
      await choose(page, 'with.list').click()
      await expect(row(page, 'Doing')).toBeVisible()
      await runtime.tell('archive Website Doing')
      await page.locator('[data-choose-again]').click()
      await expect(row(page, 'Doing')).toHaveCount(0)
      await page.keyboard.press('Escape')
      await choose(page, 'with.board').click()

      await runtime.close()
      isClosed = true
      // It was here a moment ago, so Studio waits for it
      await page.locator('[data-choose-again]').click()
      await expect(page.locator('[data-own-work]').getByText(en('studio.map.questions.work.waiting', { runtime: 'Berlin' }))).toBeVisible()
      await page.locator('[data-own-stop]').click()
      // the focus has it: on its way to the heading it would cut the sentence off
      await expect(page.locator('[data-own-work]').getByText(en('studio.map.questions.work.stopped'))).toBeFocused()
      // What came before is still there, and Escape takes nothing
      await box(page, 'Office move').check()
      await page.keyboard.press('Escape')
      await expect(dialog(page)).toHaveCount(0)
      await expect(field(page, 'with.board').locator('input').first()).toHaveValue('Website')
    } finally {
      if (!isClosed) await runtime.close()
    }
  })

  test('in both themes, on a phone and with the keyboard only', async ({ page, org }) => {
    const project = await newProject(page, org)
    const runtime = await systems(page, org)
    try {
      const tabTo = async (target: Locator) => {
        for (let presses = 0; presses < 80; presses++) {
          if (await target.first().evaluate((one) => one === document.activeElement).catch(() => false)) return
          await page.keyboard.press('Tab')
        }
        throw new Error(`Tab never reached ${target}`)
      }
      await open(page, org, project, { thing: 'actions/note-card' })
      await choose(page, 'call.values.list').focus()
      await page.keyboard.press('Enter')
      const first = page.locator('[data-choose-first="board"]')
      await expect(first).toBeFocused()
      // each entry on the way is asked for, and the field keeps the focus and can go on at once
      await page.keyboard.type('Office')
      await expect(first).toHaveValue('Office move')
      // the browser takes letters after a second for a new word
      await holds(() => first.inputValue(), 'Office move', 1_100, 'the chosen board')
      await expect(first).toBeFocused()
      await page.keyboard.type('Website')
      await expect(first).toHaveValue('Website')
      await expect(row(page, 'Doing')).toBeVisible()
      await expect(first).toBeFocused()
      await tabTo(page.locator('[data-choice] input'))
      await page.keyboard.press('ArrowDown')
      await expect(box(page, 'Doing')).toBeChecked()
      for (const [width, height] of [[1280, 800], [390, 844], [320, 640]] as const) {
        await page.setViewportSize({ width, height })
        await expectNoSidewaysScroll(page, `the lists, ${width} pixels wide`)
        await picture(page, `5-lists-${width}`)
      }
      await page.setViewportSize({ width: 1280, height: 800 })
      for (const colorScheme of ['dark', 'light'] as const) {
        await page.emulateMedia({ colorScheme })
        await expectNoSeriousViolations(page)
        await picture(page, `6-${colorScheme}`)
      }
      await tabTo(takeIn(page))
      await page.keyboard.press('Enter')
      await expect(dialog(page)).toHaveCount(0)
      await expect(choose(page, 'call.values.list')).toBeFocused()
      await isSaved(page)
      expect(await fileOf(page, org, project, NOTE)).toContain('list: Doing')
    } finally {
      await runtime.close()
    }
  })
})

test('without a Runtime, the page says what is missing, and the name is written as before', async ({ page, org }) => {
  const project = await newProject(page, org)
  await open(page, org, project, { step: 'card' })
  await choose(page, 'with.list').click()
  await expect(page.locator('[data-own-no-system="0"]')).toContainText(en('studio.ready.choose.none', { system: 'Trello' }))
  await expect(page.locator('[data-choose-again], [data-choose-take]')).toHaveCount(0)
  await picture(page, '7-nobody')
  await page.keyboard.press('Escape')
  await field(page, 'with.list').locator('input').first().fill('To do')
  await field(page, 'with.list').locator('input').first().blur()
  await isSaved(page)
  expect(await fileOf(page, org, project, FLOW)).toContain('list: To do')
  // a field that names nothing of the system has no such button
  await expect(field(page, 'with.title').locator('[data-choose-from]')).toHaveCount(0)

  // While the switch is off, everything stays as it is and nobody is offered this
  await closeServices(page.request, org)
  await open(page, org, project, { step: 'card' })
  await expect(field(page, 'with.list')).toBeVisible()
  await expect(page.locator('[data-choose-from]')).toHaveCount(0)
})
