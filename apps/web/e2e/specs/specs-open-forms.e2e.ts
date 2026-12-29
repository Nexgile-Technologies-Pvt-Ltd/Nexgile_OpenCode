/**
 * A form is open while somebody else saves the same thing (QAL): Olivia types, Adam changes it through the API. What Adam changed
 * comes into the fields that Olivia left alone; where both changed the same field, the form keeps Olivia's words and says what stands
 * there now. Nobody has to close a form and begin again, and nobody's words are written over without a sign:
 *
 * - a planned release (also when the page hears nothing of it before it saves), a request to another project, an urgent fix;
 * - a list of demands and who can open it, a program without its code and one of its screens;
 * - a decision about something, such as a refusal, says what changed in it since the dialog was opened.
 *
 * A question about quality: `specs-quality.e2e.ts`. The other forms: `specs-two-people.e2e.ts`.
 */
import { randomUUID } from 'node:crypto'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { uploadFile } from './support/meeting.ts'
import { aboveList } from './support/work-items.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, userIdOf } from './support/specs-fixtures.ts'
import { ADAM, both, dialog, KEY, SUE, told } from './support/two-people.ts'

const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)

test('a planned release: the page heard nothing, the server refuses once, and both changes are saved', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }])
  const { page, adam, at, base } = await both(team)
  // no event arrives here: Olivia's page learns of Adam's change only from the refusal
  await page.addInitScript(() => {
    window.EventSource = class extends EventTarget {
      readyState = 0
      close() {}
    } as unknown as typeof EventSource
  })
  const { release } = await adam.call('specs.releases.create', { params: at, body: { name: 'Autumn', kind: 'release', date: day(30), note: 'The first one.' } }, { idempotencyKey: randomUUID() })
  const one = { orgId: at.orgId, releaseId: release.id }
  const now = async () => {
    const { name, date, note } = (await adam.call('specs.releases.get', { params: one })).release
    return { name, date, note }
  }
  const change = page.locator(`[data-release-row="${release.id}"] [data-release-change]`)
  await openShown(page, team, `${base}/releases`, change)
  await change.click()
  const form = dialog(page)
  await form.locator('[data-release-name-input]').fill('Autumn 2027')
  await adam.call('specs.releases.update', { params: one, body: { version: release.version, name: 'Harvest', date: day(45) } })
  await form.locator('[data-release-save]').click()
  await expect(told(page)).toContainText('Harvest')
  await expect(form.locator('[data-specs-problem="specs.meanwhile.changed"]')).toBeVisible()
  await expect(form.locator('[data-release-name-input]')).toHaveValue('Autumn 2027')
  await expect(form.locator('[data-release-date-input]')).toHaveValue(day(45))
  // Adam's day is in the form already: nothing to ask about it
  await expect(told(page).locator('dt')).toHaveText([en('specs.releases.form.name')])
  await expectNoSeriousViolations(page, { include: 'dialog[open]' })
  expect(await now()).toEqual({ name: 'Harvest', date: day(45), note: 'The first one.' })
  await form.locator('[data-release-save]').click()
  await expect(form).toHaveCount(0)
  expect(await now()).toEqual({ name: 'Autumn 2027', date: day(45), note: 'The first one.' })
})

test('a request to another project: changed by both, and refused by somebody who saw what it says now', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }])
  const { page, adam, at } = await both(team)
  const customers = await createProject(team, { name: 'Customers', key: 'CUS' })
  await adam.call('specs.projectRequests.settings', { params: { orgId: at.orgId, projectId: customers.id }, body: { allowed: true, personId: null } })
  const item = await adam.call('specs.workItems.create', { params: at, body: { title: 'Show the address' } })
  const request = await clientOf(team).call('specs.projectRequests.create', { params: at, body: { toProjectId: customers.id, title: 'Look up customers', need: 'By their number.', neededBy: day(20), item: item.key } }, { idempotencyKey: randomUUID() })
  const one = { ...at, requestId: request.id }
  const now = () => adam.call('specs.projectRequests.get', { params: one })
  const form = dialog(page)

  await openShown(page, team, `${specsPaths.project(team.orgSlug, KEY)}/requests/${request.id}`, page.locator('[data-request-act="edit"]'))
  await page.locator('[data-request-act="edit"]').click()
  await form.locator('[data-request-need]').fill('By their number or name.')
  await adam.call('specs.projectRequests.update', { params: one, body: { version: request.version, need: 'By their email.', neededBy: day(25) } })
  await expect(told(page)).toContainText('By their email.')
  await expect(form.locator('[data-request-need]')).toHaveValue('By their number or name.')
  await expect(form.locator('[data-request-needed-by]')).toHaveValue(day(25))
  await expectNoSeriousViolations(page, { include: 'dialog[open]' })
  await form.locator('[data-request-save]').click()
  await expect(form).toHaveCount(0)
  expect(await now()).toMatchObject({ title: 'Look up customers', need: 'By their number or name.', neededBy: day(25) })

  // the other project refuses it, about what it says at that moment
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'CUS')}/requests/${request.id}`, page.locator('[data-request-act="refuse"]'))
  await page.locator('[data-request-act="refuse"]').click()
  await form.locator('[data-request-reason]').fill('Not by name.')
  await expect(form.locator('[data-changed-since]')).toHaveCount(0)
  await adam.call('specs.projectRequests.update', { params: one, body: { version: (await now()).version, title: 'Look up customers by number' } })
  await expect(form.locator('[data-changed-since]')).toContainText('Look up customers by number')
  await expect(form.locator('[data-changed-since] dt')).toHaveCount(1)
  await expect(form.locator('[data-request-reason]')).toHaveValue('Not by name.')
  await expectNoSeriousViolations(page, { include: 'dialog[open]' })
  await form.locator('[data-request-refuse-confirm]').click()
  await expect(page.locator('[data-request-state="refused"]')).toBeVisible()
})

test('an urgent fix: changed by both, and withdrawn by somebody who saw what it says now', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }])
  const { page, adam, at, base } = await both(team)
  const fix = await clientOf(team).call('specs.urgentFixes.create', { params: at, body: { text: 'Refunds were paid twice.' } }, { idempotencyKey: randomUUID() })
  const one = { orgId: at.orgId, fixId: fix.id }
  const now = () => adam.call('specs.urgentFixes.get', { params: one })
  const form = dialog(page)

  await openShown(page, team, `${base}/urgent-fixes/${fix.id}`, page.locator('[data-urgent-edit]'))
  await page.locator('[data-urgent-edit]').click()
  await form.locator('[data-urgent-text]').fill('Refunds were paid twice on Monday.')
  await adam.call('specs.urgentFixes.update', { params: one, body: { version: fix.version, text: 'Refunds over 100 were paid twice.', dueOn: day(9) } })
  await expect(told(page)).toContainText('Refunds over 100 were paid twice.')
  await expect(form.locator('[data-urgent-text]')).toHaveValue('Refunds were paid twice on Monday.')
  await expect(form.locator('[data-urgent-due-on]')).toHaveValue(day(9))
  await expectNoSeriousViolations(page, { include: 'dialog[open]' })
  // Olivia takes Adam's words over: nothing is asked any more
  await form.locator('[data-urgent-text]').fill('Refunds over 100 were paid twice.')
  await expect(told(page)).toHaveCount(0)
  await form.locator('[data-urgent-text]').fill('Refunds over 100 were paid twice on Monday.')
  await form.locator('[data-urgent-save]').click()
  await expect(form).toHaveCount(0)
  expect(await now()).toMatchObject({ text: 'Refunds over 100 were paid twice on Monday.', dueOn: day(9) })
})

test('a list of demands: its name, its kind and its people stay as each of them wanted it', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }, { email: SUE, orgRole: 'editor' }])
  const { page, adam, at, base } = await both(team)
  const fileId = await uploadFile({ team, params: at }, 'contract.md', new TextEncoder().encode('# Contract\n\n1. The shop is open on Sundays.\n'), 'text/markdown')
  const made = await adam.call('specs.demandLists.create', { params: at, body: { name: 'Contract', kind: 'contract', fileIds: [fileId] } }, { idempotencyKey: randomUUID() })
  const params = { ...at, listId: made.id }
  const now = async () => (await adam.call('specs.demandLists.list', { params: at })).items.find((one) => one.id === made.id)!
  const form = dialog(page)
  const inBar = async (selector: string) => (await aboveList(page, selector)).click()

  await openShown(page, team, `${base}/demands?list=${made.id}`, page.locator('[data-demand-list-page]'))
  await inBar('[data-demand-list-change]')
  await form.locator('[data-demand-list-name]').fill('Contract with Lind')
  await adam.call('specs.demandLists.update', { params, body: { name: 'Contract 2027', kind: 'tender', revision: (await now()).revision } })
  await expect(told(page)).toContainText('Contract 2027')
  await expect(form.locator('[data-demand-list-name]')).toHaveValue('Contract with Lind')
  await expect(form.locator('[data-demand-list-kind]')).toHaveValue('tender')
  await expectNoSeriousViolations(page, { include: 'dialog[open]' })
  await form.locator('[data-demand-list-save]').click()
  await expect(form).toHaveCount(0)
  expect(await now()).toMatchObject({ name: 'Contract with Lind', kind: 'tender' })

  await addProjectMember(team, at.projectId, SUE, 'viewer')
  // Olivia opens it for everybody while Adam keeps it for the two of them and Sue
  const people = [userIdOf(team, ADAM), team.owner.userId, userIdOf(team, SUE)]
  await adam.call('specs.demandLists.setPeople', { params, body: { people: people.slice(0, 2), revision: (await now()).revision } })
  await expect(page.locator('[data-list-people-names="2"]').or(page.locator('[data-list-limited]')).first()).toBeVisible()
  await inBar('[data-demand-list-people]')
  await form.locator('[data-list-people-choice="everybody"]').check()
  await adam.call('specs.demandLists.setPeople', { params, body: { people, revision: (await now()).revision } })
  await expect(told(page)).toContainText('sue')
  await expect(form.locator('[data-list-people-choice="everybody"]')).toBeChecked()
  await expectNoSeriousViolations(page, { include: 'dialog[open]' })
  await page.keyboard.press('Escape')
  await expect(form).toHaveCount(0)
  expect((await now()).people).toHaveLength(3)
})

test('a program without its code, and one of its screens: rows of both stand in the form', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }])
  const { page, adam, at, base } = await both(team)
  const program = await adam.call('specs.lostPrograms.create', { params: at, body: { name: 'Invoices', testAddress: null, isTest: false } })
  const params = { ...at, programId: program.id }
  const entry = { name: 'New invoice', place: null, fields: [{ name: 'Customer', kind: 'text' as const, maxLength: 40, options: [] }], buttons: [], messages: [] }
  const { screenId } = await adam.call('specs.lostPrograms.addScreen', { params, body: entry })
  const now = () => adam.call('specs.lostPrograms.get', { params })
  const screen = async () => (await now()).screens[0]!
  const form = dialog(page)

  await openShown(page, team, `${base}/lost-programs/${program.id}`, page.locator('[data-lost-screen="New invoice"]'))
  await page.locator('[data-lost-change-program]').click()
  await form.getByLabel(en('specs.lostPrograms.program.about')).fill('Makes the invoices of a month.')
  await adam.call('specs.lostPrograms.update', { params, body: { version: (await now()).version, name: 'Invoices 4', about: 'Prints invoices.' } })
  await expect(told(page)).toContainText('Prints invoices.')
  await expect(form.getByLabel(en('specs.lostPrograms.program.name'))).toHaveValue('Invoices 4')
  await expectNoSeriousViolations(page, { include: 'dialog[open]' })
  await form.locator('[data-lost-save]').click()
  await expect(form).toHaveCount(0)
  expect(await now()).toMatchObject({ name: 'Invoices 4', about: 'Makes the invoices of a month.' })

  // Olivia adds a button; Adam's second field comes into the form, and the next row of hers is a row of its own
  await page.locator('[data-lost-screen="New invoice"] summary').click()
  await page.locator('[data-lost-screen="New invoice"] [data-lost-change]').click()
  await form.getByRole('button', { name: en('specs.lostPrograms.screen.addButton') }).click()
  await form.locator('[data-lost-button-row]').getByLabel(en('specs.lostPrograms.screen.buttonName')).fill('Print')
  await adam.call('specs.lostPrograms.updateScreen', { params: { ...params, screenId }, body: { version: (await screen()).version, ...entry, fields: [...entry.fields, { name: 'Amount', kind: 'number' as const, maxLength: null, options: [] }] } })
  const names = form.locator('[data-lost-field-row]').getByLabel(en('specs.lostPrograms.screen.fieldName'))
  await expect(names).toHaveCount(2)
  await expect(names.nth(1)).toHaveValue('Amount')
  await form.getByRole('button', { name: en('specs.lostPrograms.screen.addField') }).click()
  await expect(names).toHaveCount(3)
  await names.nth(2).fill('Day')
  await expect(names.nth(0)).toHaveValue('Customer')
  await expect(names.nth(1)).toHaveValue('Amount')
  await expect(told(page)).toHaveCount(0)
  await form.locator('[data-lost-save]').click()
  await expect(form).toHaveCount(0)
  expect(await screen()).toMatchObject({ fields: [{ name: 'Customer' }, { name: 'Amount' }, { name: 'Day' }], buttons: [{ name: 'Print' }] })
})
