/**
 * BLD-3 (#2202): the list of all agents with more filters and with notes of one's own.
 *
 * An Owner says which notes every agent has and what they take, notes are written one by one and for several agents, they come out of a file with
 * wrong rows named, the list is taken apart by them, gets columns of its own and is kept, and whoever answers for an agent sees what is missing.
 * Then what each role may do, two people at once, the keyboard, light, dark and small windows, and the part turned off meanwhile.
 */
import { readFileSync } from 'node:fs'
import type { APIRequestContext, Locator, Page } from '@playwright/test'
import type { StudioField } from '@nexgile/platform-client'
import { savedAt } from '../support/downloads.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, signInEnds, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { makeProject } from './support/projects.ts'
import { agentFile, dialog, filterBy, isReady, names, note, openFilter, openRegistry, registryOf, rowOf, rows } from './support/registry.ts'
import { as, EDITOR } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'lib', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'lib', false)
  await leaveStudio(page, org)
})

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
const send = (box: Locator) => box.locator('button[type="submit"]').click()
const cards = (page: Page) => page.locator('[data-registry-cards]')
const notes = (page: Page) => page.locator('[data-agent-part="notes"]')
const noted = (page: Page, name: string) => notes(page).locator(`[data-note-name="${name}"]`)
const shop = [
  agentFile('refunds', 'Refunds', { mode: 'act', tools: ['action:book-refund'], chat: { open_to: ['role:employee'], keep: '90d', max_turns: 50, budget: { money: { amount: '2.00', currency: 'EUR' } } } }),
  agentFile('turnover', 'Turnover', { calculate: true }),
  agentFile('receipt', 'Reads one receipt', { input: { type: 'object', properties: { file: { type: 'string', format: 'file' } } } }),
]
const [SAP, CHECK] = ['SAP module', 'Data protection check']

type NewField = Partial<Pick<StudioField, 'kind' | 'choices' | 'several' | 'isRequired' | 'changedBy'>>
/** Notes that every agent has, without a page. */
async function fix(request: APIRequestContext, org: StudioOrg, named: Record<string, NewField>): Promise<Record<string, string>> {
  const ids: Record<string, string> = {}
  for (const [name, more] of Object.entries(named)) ids[name] = (await platformClient(request).call('studio.registry.makeField', { params: { orgId: org.id }, body: { name, kind: 'text', ...more } })).id
  return ids
}
/** What stands at one agent, without a page. */
async function write(request: APIRequestContext, org: StudioOrg, agent: string, values: Record<string, string[]>): Promise<void> {
  const [item] = (await registryOf(request, org, { search: agent })).filter((one) => one.kind === 'own' && one.agent.title === agent)
  if (item?.kind !== 'own') throw new Error(`no agent ${agent}`)
  const of = { projectId: item.agent.project.id, agent: item.agent.id }
  const now = (await platformClient(request).call('studio.registry.agentNotes', { params: { orgId: org.id, ...of } })).notes
  await platformClient(request).call('studio.registry.setValues', {
    params: { orgId: org.id },
    body: { changes: Object.entries(values).map(([name, all]) => ({ of, note: name, values: all, revision: now.find((one) => one.field === name || one.name === name)?.revision ?? 0 })) },
  })
}
const csvFile = (name: string, ...lines: string[]) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(`${lines.join('\r\n')}\r\n`) })

test('an Owner fixes three notes, writes them, and the list is taken apart by them, gets their columns and is kept', async ({ page, org, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/409 \(Conflict\)/)
  await makeProject(page.request, org, 'Shop', shop)
  await openRegistry(page, org)
  await expect(rows(page)).toHaveCount(3)

  // The three notes of the drawing: several choices, a day that must be there, a person
  const field = dialog(page, 'registry-field')
  const add = cards(page).locator('[data-add-field]')
  await add.click()
  await send(field)
  await expect(field.locator('[data-field-name]')).toBeFocused()
  await field.locator('[data-field-name]').fill(SAP)
  await field.locator('[data-field-kind]').selectOption('choice')
  await send(field)
  await expect(field.getByText(en('studio.registry.fields.noChoices'))).toBeVisible()
  await field.locator('[data-field-choices]').fill('FI\nCO\n\n fi \nHR')
  await field.locator('[data-field-several]').check()
  await expectAccessible(page)
  await shot(page, 'field')
  await send(field)
  await expect(field).toHaveCount(0)
  await add.click()
  await field.locator('[data-field-name]').fill(CHECK)
  await field.locator('[data-field-kind]').selectOption('day')
  await field.locator('[data-field-required]').check()
  await field.getByLabel(en('studio.registry.fieldBy.manages')).check()
  await send(field)
  await expect(field).toHaveCount(0)
  await add.click()
  await field.locator('[data-field-name]').fill('head who AGREED')
  await field.locator('[data-field-kind]').selectOption('person')
  await send(field)
  await expect(field).toHaveCount(0)
  await add.click()
  await field.locator('[data-field-name]').fill('Head who agreed')
  await send(field)
  await expect(field).toContainText('head who AGREED')
  await page.keyboard.press('Escape')
  const fields = cards(page).locator('[data-registry-fields="3"]')
  await expect(fields.locator(`[data-field="${SAP}"]`)).toContainText(en('studio.registry.fields.severalOf_other').replace('{{number}}', '3'))
  await expect(fields.locator(`[data-field="${CHECK}"]`)).toContainText(en('studio.registry.fieldBy.manages'))
  await expect(page.locator('[data-registry-named] li').filter({ has: page.locator('[data-named="incomplete"]') })).toContainText('3')

  // One agent
  await rowOf(page, 'Refunds').locator('[data-choose-agent]').check()
  await expect(notes(page)).toHaveAttribute('data-notes-of', 'Refunds')
  await expect(noted(page, CHECK).locator('[data-note-empty="required"]')).toBeVisible()
  const value = dialog(page, 'registry-value')
  await noted(page, SAP).locator('[data-change-note]').click()
  await value.locator('[data-value-choice="FI"]').check()
  await send(value)
  await expect(value).toHaveCount(0)
  await expect(noted(page, SAP)).toContainText('FI')
  await noted(page, CHECK).locator('[data-change-note]').click()
  await value.locator('[data-value-input]').fill('2026-05-12')
  await send(value)
  await expect(noted(page, CHECK)).toContainText('May 12, 2026')
  await expect(noted(page, CHECK)).toContainText('Olivia Owner')
  await noted(page, 'head who AGREED').locator('[data-change-note]').click()
  await value.locator('[data-person-input]').fill('olivia')
  await value.locator('[data-person-option]').first().click()
  await send(value)
  await expect(noted(page, 'head who AGREED').locator('[data-note-value]')).toContainText('Olivia Owner')
  // one of its own, and never two with one name
  await notes(page).locator('[data-add-note]').click()
  await value.locator('[data-value-name]').fill('sap MODULE')
  await value.locator('[data-value-input]').fill('x')
  await send(value)
  await expect(value).toContainText(en('studio.registry.value.nameThere').replace('{{name}}', SAP))
  await value.locator('[data-value-name]').fill('Asks before')
  await value.locator('[data-value-input]').fill('500 EUR')
  await expectAccessible(page)
  await send(value)
  await expect(noted(page, 'Asks before')).toContainText('500 EUR')
  await expect(notes(page).locator('[data-notes-history]')).toBeVisible()
  await expectAccessible(page)
  await shot(page, 'notes')

  // Two agents at once
  await rowOf(page, 'Refunds').locator('[data-choose-agent]').uncheck()
  for (const name of ['Turnover', 'Reads one receipt']) await rowOf(page, name).locator('[data-choose-agent]').check()
  await page.locator('[data-note="value"]').click()
  await value.locator('[data-value-which]').selectOption({ label: SAP })
  await value.locator('[data-value-choice="HR"]').check()
  await send(value)
  await expect(value).toHaveCount(0)
  await expect(page.locator('[data-note-done]')).toContainText('2')

  // The list by two filters, with the notes as columns
  await filterBy(page, 'starts', 'chat', 'schedule')
  await expect(names(page)).toHaveText(['Refunds'])
  const bySap = await openFilter(page, `note:${(await registryOf(page.request, org))[0]!.notes.find(({ name }) => name === SAP)!.field}`)
  await bySap.locator('[data-choice]').filter({ hasText: 'FI' }).click()
  await page.keyboard.press('Escape')
  await expect(bySap.locator('[data-filter-open]')).toHaveText(`${SAP}: FI`)
  await expect(page.locator('[data-registry-filters="2"]')).toBeVisible()
  await page.locator('[data-registry-columns]').click()
  const columns = dialog(page, 'registry-columns')
  for (const column of ['state', 'used']) await columns.locator(`[data-column="${column}"] [data-column-take]`).click()
  for (const name of [SAP, CHECK]) await columns.locator('[data-add-column]').filter({ hasText: name }).click()
  await columns.locator('[data-column="owner"] [data-column-up]').click()
  await expectAccessible(page)
  await columns.locator('[data-columns-set]').click()
  const heads = page.locator('[data-registry-rows] thead th')
  await expect(heads).toHaveText([/.*/, ...['agent', 'does', 'starts', 'owner', 'version', 'cost'].map((name) => en(`studio.registry.column.${name}`)), SAP, CHECK])
  await expect(rowOf(page, 'Refunds')).toContainText('May 12, 2026')
  await shot(page, 'list')
  await expectAccessible(page)
  await page.locator('[data-registry-keep]').click()
  await dialog(page, 'registry-keep').locator('[data-view-name]').fill('Checked, in FI')
  await send(dialog(page, 'registry-keep'))
  await page.locator('[data-registry-clear]').click()
  await expect(rows(page)).toHaveCount(3)
  // the columns stay, and a filter goes with one press
  await expect(heads).toHaveCount(9)
  await page.locator('[data-registry-view]').click()
  await expect(names(page)).toHaveText(['Refunds'])
  await page.locator('[data-registry-filter="starts"] [data-filter-take]').click()
  await expect(page.locator('[data-registry-filters="1"]')).toBeVisible()
  await page.reload()
  await isReady(page)
  await expect(heads).toHaveCount(9)

  // All of it in the file
  await page.locator('[data-registry-clear]').click()
  await expect(rows(page)).toHaveCount(3)
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-registry-csv]').click()])
  const csv = readFileSync(await savedAt(download), 'utf8')
  for (const what of [SAP, CHECK, 'head who AGREED', 'Asks before', '500 EUR', '2026-05-12']) expect(csv).toContain(what)
  expect(csv.trim().split(/\r?\n/)).toHaveLength(4)
})

test('a file: what is right and wrong is seen first, wrong rows are left out, and what was there goes into the history', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/400 \(Bad Request\)|409 \(Conflict\)/)
  await makeProject(page.request, org, 'Shop', shop)
  const ids = await fix(page.request, org, { [SAP]: { kind: 'choice', choices: ['FI', 'HR'], several: true }, [CHECK]: { kind: 'day', isRequired: true } })
  await write(page.request, org, 'Refunds', { [ids[SAP]!]: ['HR'] })
  await openRegistry(page, org)
  await page.locator('[data-registry-take-in]').click()
  const file = dialog(page, 'registry-file')
  await expect(file.locator('[data-take-in]')).toBeDisabled()
  const input = file.locator('[data-file-input]')
  await input.setInputFiles(csvFile('empty.csv', 'Agent;SAP module'))
  await expect(file.locator('[data-file-refused]')).toHaveText(en('studio.registry.file.why.no_rows'))
  await input.setInputFiles({ name: 'picture.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from([1, 2, 3, 0, 255]) })
  await expect(file.locator('[data-file-refused]')).toHaveText(en('studio.registry.file.why.unreadable'))
  await expectAccessible(page)
  await input.setInputFiles(csvFile('notes.csv', 'Agent;SAP module;Data protection check;Cost centre', 'Refunds;FI, HR;12.5.2026;4711', 'Turnover;FI;soon;4712', 'Nobody knows it;FI;;', 'Reads one receipt;XX;;'))
  await expect(file.locator('[data-file-rows="4"][data-file-right="1"][data-file-wrong="3"][data-file-changes="2"]')).toBeVisible()
  await expect(file.locator('[data-wrong-row]')).toHaveCount(3)
  await expect(file.locator('[data-wrong-row="3"]')).toContainText(en('studio.registry.misfit.no_day'))
  await expect(file.locator('[data-wrong-row="4"]')).toContainText(en('studio.registry.file.row.no_agent'))
  await expect(file.locator('[data-wrong-row="5"]')).toContainText(en('studio.registry.misfit.no_choice'))
  // a new name is a wish of its own
  await expect(file.locator('[data-file-new]')).toBeVisible()
  await file.locator('[data-file-column="Cost centre"]').check()
  await expect(file.locator('[data-file-changes="3"]')).toBeVisible()
  await shot(page, 'file')
  await expectAccessible(page)
  await file.locator('[data-take-in]').click()
  await expect(file).toHaveCount(0)
  await expect(page.locator('[data-file-done]')).toContainText('3')
  await rowOf(page, 'Refunds').locator('[data-choose-agent]').check()
  await expect(noted(page, SAP)).toContainText('FI, HR')
  await expect(noted(page, 'Cost centre')).toContainText('4711')
  await notes(page).locator('[data-notes-history] summary').click()
  await expect(notes(page).locator(`[data-note-past="${SAP}"]`).last()).toContainText('HR')
  // the same file once more changes nothing
  await page.locator('[data-registry-take-in]').click()
  await input.setInputFiles(csvFile('notes.csv', 'Agent;SAP module', 'Refunds;FI, HR'))
  await expect(file).toContainText(en('studio.registry.file.nothing'))
  await expect(file.locator('[data-take-in]')).toBeDisabled()

  // Somebody writes while the file is looked at: nothing of theirs is lost
  await input.setInputFiles(csvFile('again.csv', 'Agent;SAP module', 'Refunds;FI'))
  await expect(file.locator('[data-file-changes="1"]')).toBeVisible()
  await write(page.request, org, 'Refunds', { [ids[SAP]!]: [] })
  await file.locator('[data-take-in]').click()
  await expect(file).toContainText(en('studio.registry.refused.otherValues'))
  await file.locator('[data-look-again]').click()
  await expect(file.locator('[data-file-changes="1"]')).toBeVisible()
  await file.locator('[data-take-in]').click()
  await expect(file).toHaveCount(0)
  await expect(noted(page, SAP).locator('[data-note-value]')).toHaveText('FI')
})

test('who may do what: whoever answers fills in what is missing, a reader only reads, and another organisation sees nothing', async ({ page, org, addMember, browser, consoleGuard }) => {
  consoleGuard.allow(/40[349]/)
  const project = await makeProject(page.request, org, 'Shop', shop)
  const ids = await fix(page.request, org, { [CHECK]: { kind: 'day', isRequired: true, changedBy: 'answers' }, 'Head who agreed': { isRequired: true, changedBy: 'manages' } })
  await addMember(org, EDITOR, 'editor')
  await addMember(org, 'viewer@acme.test', 'viewer')
  const editor = await as(EDITOR, async (request) => (await platformClient(request).call('me.get', {})).user.id)
  await note(page.request, org, ['Turnover'], { owner: { kind: 'person', id: editor } })

  const open = async (email: string) => {
    const context = await browser.newContext()
    const one = await context.newPage()
    await signInAs(one, email)
    await openRegistry(one, org)
    return { context, one }
  }
  const eddie = await open(EDITOR)
  const todo = eddie.one.locator('[data-registry-todo="1"] [data-todo-agent="Turnover"]')
  await expect(todo).toContainText(CHECK)
  await expect(todo.locator('[data-todo-others]')).toContainText('Head who agreed')
  await expect(eddie.one.locator('[data-add-field], [data-change-field], [data-delete-field]')).toHaveCount(0)
  await eddie.one.locator('[data-named="todo"]').click()
  await expect(eddie.one.getByRole('heading', { name: en('studio.registry.todo.title').replace('{{name}}', 'Eddie Editor') })).toBeFocused()
  await todo.locator('[data-fill-in]').click()
  const value = dialog(eddie.one, 'registry-value')
  await expect(value.locator('[data-value-field]')).toHaveCount(1)
  await value.locator('[data-value-input]').fill('2026-11-03')
  await send(value)
  await expect(value).toHaveCount(0)
  await expect(todo.locator('[data-fill-in]')).toHaveCount(0)
  // of the others Eddie changes what is their own, not what belongs to whoever answers
  await rowOf(eddie.one, 'Refunds').locator('[data-choose-agent]').check()
  await expect(noted(eddie.one, CHECK)).toBeVisible()
  await expect(noted(eddie.one, CHECK).locator('[data-change-note]')).toHaveCount(0)
  await expect(notes(eddie.one).locator('[data-add-note]')).toBeVisible()
  await expect(as(EDITOR, (request) => write(request, org, 'Refunds', { [ids[CHECK]!]: ['2026-01-01'] }))).rejects.toMatchObject({ status: 403 })
  await eddie.context.close()

  const victor = await open('viewer@acme.test')
  for (const what of ['[data-registry-take-in]', '[data-choose-agent]', '[data-add-field]', '[data-fill-in]']) await expect(victor.one.locator(what), what).toHaveCount(0)
  await names(victor.one).filter({ hasText: 'Turnover' }).click()
  await expect(noted(victor.one, CHECK)).toContainText('Nov 3, 2026')
  await expect(notes(victor.one).locator('[data-change-note], [data-add-note]')).toHaveCount(0)
  await expect(as('viewer@acme.test', (request) => write(request, org, 'Turnover', { mine: ['x'] }))).rejects.toMatchObject({ status: 403 })
  await victor.context.close()

  await as('owner@globex.test', async (stranger) => {
    for (const path of ['fields', `agents/${project.id}/turnover/notes`]) expect((await stranger.get(`/api/v1/orgs/${org.id}/studio/registry/${path}`)).status(), path).toBe(404)
  })
})

test('whoever saves in a window and opens it again at once sees what was saved, also while the page has not heard it yet', async ({ page, org }) => {
  await makeProject(page.request, org, 'Shop', shop)
  await fix(page.request, org, { [SAP]: { kind: 'choice', choices: ['FI', 'HR'] } })
  await openRegistry(page, org)
  const field = dialog(page, 'registry-field')
  const change = cards(page).locator(`[data-field="${SAP}"] [data-change-field]`)
  await change.click()
  await field.locator('[data-field-choices]').fill('FI\nHR\nCO')
  const held = Promise.withResolvers<void>()
  await page.route('**/studio/registry**', async (route) => {
    if (route.request().method() === 'GET') await held.promise
    await route.continue()
  })
  await send(field)
  await expect(field).toHaveCount(0)
  await change.click()
  await expect(change).toHaveAttribute('aria-busy', 'true')
  await expect(field).toHaveCount(0)
  held.resolve()
  await expect(field.locator('[data-field-choices]')).toHaveValue('FI\nHR\nCO')
  // it goes out with what holds now, so nobody hears that "somebody else" was faster
  await field.locator('[data-field-choices]').fill('FI\nHR\nCO\nMM')
  await send(field)
  await expect(field).toHaveCount(0)
  await change.click()
  await expect(field.locator('[data-field-choices]')).toHaveValue('FI\nHR\nCO\nMM')
})

test('two people at once, a note that is no note of every agent any more, and the part turned off meanwhile', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/40[349] \(/)
  await addMember(org, EDITOR, 'editor')
  await makeProject(page.request, org, 'Shop', shop)
  const ids = await fix(page.request, org, { [SAP]: { kind: 'choice', choices: ['FI', 'HR'] } })
  await openRegistry(page, org)
  await rowOf(page, 'Refunds').locator('[data-choose-agent]').check()
  const value = dialog(page, 'registry-value')
  await noted(page, SAP).locator('[data-change-note]').click()
  await value.locator('[data-value-choice="HR"], option[value="HR"]').first().waitFor({ state: 'attached' })
  await as(EDITOR, (request) => write(request, org, 'Refunds', { [ids[SAP]!]: ['FI'] }))
  await value.locator('select').selectOption('HR')
  await send(value)
  await expect(value.locator('[data-registry-refused]')).toContainText('Eddie Editor')
  await expect(value.locator('[data-value-there]')).toHaveText(en('studio.registry.value.thereNow').replace('{{value}}', 'FI'))
  await send(value)
  await expect(value).toHaveCount(0)
  await expect(noted(page, SAP).locator('[data-note-value]')).toHaveText('HR')

  // A note of one's own that one of two agents has already: the list does not show it, and the next press knows it
  await write(page.request, org, 'Turnover', { 'Cost centre': ['4711'] })
  await rowOf(page, 'Turnover').locator('[data-choose-agent]').check()
  await page.locator('[data-note="value"]').click()
  await value.locator('[data-value-which]').selectOption({ label: en('studio.registry.value.newNote') })
  await value.locator('[data-value-name]').fill('cost CENTRE')
  await value.locator('[data-value-input]').fill('4712')
  await send(value)
  await expect(value.locator('[data-registry-refused]')).toContainText('Turnover')
  await expect(value.locator('[data-registry-refused]')).not.toContainText('Olivia')
  await expect(value.locator('[data-value-there]')).toHaveText(en('studio.registry.value.thereAt').replace('{{agent}}', 'Turnover').replace('{{value}}', '4711'))
  await expectNoSeriousViolations(page)
  await send(value)
  await expect(value).toHaveCount(0)
  await rowOf(page, 'Turnover').locator('[data-choose-agent]').uncheck()
  await expect(noted(page, 'cost CENTRE').locator('[data-note-value]')).toHaveText('4712')

  // A choice goes, and the value that does not fit any more is named and stays
  const field = dialog(page, 'registry-field')
  await cards(page).locator(`[data-field="${SAP}"] [data-change-field]`).click()
  await field.locator('[data-field-choices]').fill('FI')
  await send(field)
  await expect(field).toHaveCount(0)
  await expect(cards(page).locator('[data-field-misfits="1"]')).toBeVisible()
  await expect(noted(page, SAP).locator('[data-note-misfit="no_choice"]')).toBeVisible()
  await cards(page).locator(`[data-field="${SAP}"] [data-delete-field]`).click()
  await expect(page.getByRole('dialog')).toContainText(SAP)
  await page.getByRole('dialog').getByRole('button', { name: en('common.delete') }).click()
  await expect(cards(page).locator('[data-registry-fields="0"]')).toBeVisible()
  await expect(noted(page, SAP)).toContainText('HR')
  await expect(noted(page, SAP).locator('[data-note-fixed]')).toHaveCount(0)

  await setGaps(page.request, org, 'lib', false)
  await noted(page, SAP).locator('[data-change-note]').click()
  await value.locator('[data-value-input]').fill('CO')
  await send(value)
  await expect(value.getByRole('alert')).toBeVisible()
  await page.keyboard.press('Escape')
  await filterBy(page, 'can', 'files')
  await expect(page.locator('[data-feature-flag="studio.gaps.lib"], [data-studio-agents]').first()).toBeVisible()
  await expect(rows(page)).toHaveCount(0)
})

test('with the keyboard alone, and in small windows with strange words', async ({ page, org }) => {
  test.slow()
  const strange = '<b>وكيل</b> 🧾 ' + 'Prüfzeichen'.repeat(7)
  await makeProject(page.request, org, 'Shop', shop)
  const ids = await fix(page.request, org, { [strange]: { isRequired: true }, [SAP]: { kind: 'choice', choices: ['FI', 'X'.repeat(100)], several: true } })
  await write(page.request, org, 'Refunds', { [ids[strange]!]: ['Unüberschaubar'.repeat(60)], [ids[SAP]!]: ['FI', 'X'.repeat(100)] })
  await openRegistry(page, org)
  const key = (name: string) => page.keyboard.press(name)
  await page.locator('[data-filter-add]').focus()
  await key('Enter')
  await page.keyboard.type('sap')
  await key('Enter')
  const chip = page.locator(`[data-registry-filter="note:${ids[SAP]}"]`)
  await expect(chip.locator('[data-registry-choices]')).toBeVisible()
  await expect(chip.locator('[data-choice]').filter({ hasText: 'FI' })).toBeVisible()
  await page.keyboard.type('FI')
  await expect(chip.locator('[role="option"]').first()).toContainText('FI')
  await key('Enter')
  await key('Escape')
  await expect(chip.locator('[data-filter-open]')).toBeFocused()
  await expect(names(page)).toHaveText(['Refunds'])
  await key('Tab')
  await key('Enter')
  await expect(page.locator('[data-filter-add]')).toBeFocused()
  await expect(rows(page)).toHaveCount(3)
  // to the notes of an agent and back out of the dialog
  await rowOf(page, 'Refunds').locator('[data-choose-agent]').focus()
  await key('Space')
  await page.locator('[data-see-notes]').press('Enter')
  await expect(notes(page).getByRole('heading').first()).toBeFocused()
  const change = noted(page, SAP).locator('[data-change-note]')
  await change.press('Enter')
  await expect(dialog(page, 'registry-value')).toBeVisible()
  await key('Escape')
  await expect(change).toBeFocused()

  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await openRegistry(page, org, { columns: `note:${ids[strange]}`, note: `${strange}:*` })
    await expect(names(page)).toHaveText(['Refunds'])
    await expectNoSidewaysScroll(page, `the list at ${width} px`)
    await rowOf(page, 'Refunds').locator('[data-choose-agent]').check()
    await expect(notes(page)).toHaveAttribute('data-ready', '')
    await expectNoSidewaysScroll(page, `the notes at ${width} px`)
    await shot(page, `width-${width}`)
    for (const [button, name] of [['[data-registry-columns]', 'registry-columns'], ['[data-registry-take-in]', 'registry-file'], ['[data-registry-cards] [data-add-field]', 'registry-field'], ['[data-note="value"]', 'registry-value']] as const) {
      await page.locator(button).click()
      await expect(dialog(page, name)).toBeVisible()
      await expectNoSidewaysScroll(page, `${name} at ${width} px`)
      if (width === 320) await expectNoSeriousViolations(page)
      await key('Escape')
      await expect(dialog(page, name)).toHaveCount(0)
    }
    if (width === 390) {
      const small = await page.locator('main').locator('a:visible, button:visible, input:visible, select:visible').evaluateAll((all) => all.flatMap((one) => { const { width: w, height: h } = (one.closest('label') ?? one).getBoundingClientRect(); return w < 24 || h < 24 ? [one.outerHTML.slice(0, 200)] : [] }))
      expect(small, 'too small for a thumb').toEqual([])
    }
  }
  await expectAccessible(page)
})

test('what somebody typed is still there after a new sign-in and a reload, and goes when it is saved or taken back', async ({ page, org, browser }) => {
  await makeProject(page.request, org, 'Shop', shop)
  // A sign-in of its own, so that its end is not the end of the one that the other tests use
  const theirs = await (await browser.newContext()).newPage()
  const [value, field] = [dialog(theirs, 'registry-value'), dialog(theirs, 'registry-field')]
  const begin = async (agent: string) => {
    await openRegistry(theirs, org)
    await rowOf(theirs, agent).locator('[data-choose-agent]').check()
    await notes(theirs).locator('[data-add-note]').click()
  }
  const typed = () => [value.locator('[data-value-name]'), value.locator('textarea')] as const
  await signInAs(theirs, org.owner.email, `/o/${org.slug}/studio/agents`, { fresh: true })
  await begin('Refunds')
  await typed()[0].fill('Told to')
  await typed()[1].fill('The works council, on 12 May.')
  await signInEnds(theirs, value.locator('button[type="submit"]'))
  await signInAs(theirs, org.owner.email, `/o/${org.slug}/studio/agents`, { fresh: true })
  await begin('Turnover')
  await expect(typed()[1]).toHaveValue('') // of another agent
  await value.getByRole('button', { name: en('common.cancel') }).click()

  await begin('Refunds')
  await expect(typed()[0]).toHaveValue('Told to')
  await theirs.reload()
  await begin('Refunds')
  await expect(typed()[0]).toHaveValue('Told to')
  await expect(typed()[1]).toHaveValue('The works council, on 12 May.')
  await send(value)
  await expect(value).toHaveCount(0)
  await notes(theirs).locator('[data-add-note]').click()
  await expect(typed()[1]).toHaveValue('')
  await value.getByRole('button', { name: en('common.cancel') }).click()

  await theirs.locator('[data-add-field]').click()
  await field.locator('[data-field-name]').fill('Region')
  await field.locator('[data-field-kind]').selectOption('choice')
  await field.locator('[data-field-choices]').fill('North\nSouth')
  await field.locator('[data-field-required]').check()
  await theirs.reload()
  await isReady(theirs)
  await theirs.locator('[data-add-field]').click()
  await expect(field.locator('[data-field-choices]')).toHaveValue('North\nSouth')
  await expect(field.locator('[data-field-required]')).toBeChecked()
  await field.getByRole('button', { name: en('common.cancel') }).click()
  await theirs.locator('[data-add-field]').click()
  await expect(field.locator('[data-field-name]')).toHaveValue('')
  await theirs.context().close()
})
