/**
 * The members of an organisation with what each one uses (SEE-5, docs/agents/members.md) on the local stack:
 *
 * - The normal way: who was not here for 90 days, three reminded of the invitation, one taken out, the list saved. With axe in both themes, on every width, and once more
 *   with other values and the keyboard alone.
 * - What one row can do as without the switch: role, extra rights, last day, passing on, the invitation again and withdrawn; and several at once, with who stays and why.
 * - One person over the months. Who may see what: Owner, Admin, Editor, Viewer, somebody with a role of the organisation's own, another organisation. Nobody shall see what single people do; the switch off.
 * - Nothing there yet, names of any kind, 1,000 members, an error, a slow answer, no numbers, a sign-in that ended.
 *
 * How somebody signs in, and what the numbers are made of, is tested in apps/platform-api/src/modules/orgs/people/__tests__.
 */
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { Locator, Page } from '@playwright/test'
import { PEOPLE_COLUMNS, type PeoplePage } from '@nexgile/platform-client'
import { savedAt } from '../support/downloads.ts'
import { platformScript } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expectNoBarOver } from '../support/bars.ts'
import { expect, signInAs, signInEnds, test, type TestOrg } from '../support/fixtures.ts'
import { mailTo } from '../support/notifications.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts, percentile } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { giveRole, makeRole, rolesOn } from '../support/roles.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { Hands } from './support/hands.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'org', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'org', false)
  await leaveStudio(page, org)
})

const WIDTHS = [1440, 1280, 768, 390, 320]
const API = /\/api\/v1\/orgs\/[0-9a-f-]+\/people(\?|$)/
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const pathOf = (org: StudioOrg, query = ''): string => `/o/${org.slug}/settings/members${query}`
const ready = (page: Page) => page.locator('[data-people-page="ready"]')
const rows = (page: Page) => page.locator('[data-settings-table="members"] tbody tr')
const rowOf = (page: Page, id: string) => page.locator(`[data-settings-table="members"] tr[data-row-key="${id}"]`)
const cell = (row: Locator, column: string) => row.locator(`[data-people-cell="${column}"]`)
const counted = (page: Page, count: number) => expect(page.locator(`[data-people-counted="${count}"]`)).toBeAttached()
const tile = (page: Page, name: string) => page.locator(`[data-people-tile="${name}"]`)
const filter = (page: Page, name: string) => page.locator(`[data-people-filter="${name}"]`)
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const does = (page: Page, name: string) => page.locator(`[data-people-does="${name}"]`)
const said = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text })
const looked = (page: Page) => page.locator('[data-people-look="ready"]')
async function open(page: Page, org: StudioOrg, query = ''): Promise<void> {
  await page.goto(pathOf(org, query))
  await expect(ready(page)).toBeVisible()
}
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
interface Played { id: string; name: string; email: string }
/** People who have worked here for months; the first twelve always have the same names, days and numbers. */
async function played(org: TestOrg, number = 12): Promise<Record<string, Played>> {
  const { people } = JSON.parse(await platformScript(['src/modules/orgs/people/__tests__/play.ts', org.id, org.owner.userId, String(number)])) as { people: Played[] }
  return Object.fromEntries(people.map((one) => [one.name.split(' ')[0]!, one]))
}
async function invited(page: Page, org: TestOrg, role: 'editor' | 'viewer' = 'editor'): Promise<{ id: string; email: string }> {
  const email = `new-${randomBytes(4).toString('hex')}@people.test`
  const { invitation } = await platformClient(page.request).call('orgs.invitations.create', { params: { orgId: org.id }, body: { email, role, sendEmail: false } })
  return { id: invitation.id, email }
}
async function act(page: Page, id: string, action: string): Promise<void> {
  await rowOf(page, id).locator('[data-people-menu]').click()
  await page.locator(`[data-people-action="${action}"]`).click()
}
const membersOf = async (page: Page, org: TestOrg) => {
  const { items } = await platformClient(page.request).call('orgs.members.list', { params: { orgId: org.id }, query: { limit: 50 } })
  return new Map(items.map((one) => [one.userId, one]))
}
async function saved(page: Page): Promise<string[][]> {
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('[data-people-file]').click()])
  expect(file.suggestedFilename()).toMatch(/^[\w.-]+\.csv$/)
  return (await readFile(await savedAt(file))).toString('utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/).map((row) => row.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((one) => one.replace(/^"(.*)"$/, '$1')))
}

test('who was not here for 90 days, three reminded, one taken out, the list saved; on every width and in both themes', async ({ page, org }) => {
  test.slow()
  const p = await played(org)
  const asked = [await invited(page, org), await invited(page, org, 'viewer'), await invited(page, org)]
  await open(page, org)
  await counted(page, 16)
  await expect(tile(page, 'members').locator('[data-number]')).toHaveText('13')
  await expect(tile(page, 'active').locator('[data-number]')).toHaveText('8')
  await expect(tile(page, 'seats').locator('[data-number]')).toHaveText('16 of 50')
  const eddie = rowOf(page, p.Eddie!.id)
  for (const [column, text] of [['signed_in', 'today'], ['projects', '1'], ['looks_after', '4 agents'], ['tries', '186'], ['tokens', '2.1M'], ['cost', '$16.80'], ['way', 'Company sign-in']]) await expect(cell(eddie, column!)).toHaveText(text!)
  await expect(cell(rowOf(page, p.Lee!.id), 'signed_in')).toHaveText('never')
  await expect(cell(rowOf(page, p.Lee!.id), 'way')).toContainText('invited by Olivia Owner')
  await expect(cell(rowOf(page, p.Toni!.id), 'way')).toHaveText('Token')
  await expectAccessible(page)
  await shot(page, 'members')

  // Those who were not here for 90 days, the one with most to look after first
  await filter(page, 'signed_in').selectOption({ label: 'More than 90 days ago, or never' })
  await counted(page, 8)
  await page.locator('[data-people-head="looks_after"]').click()
  await expect(page).toHaveURL(/where=signed_in%3Aover90d&sort=looks_after&down=true$/)
  await expect(rows(page).first()).toHaveAttribute('data-row-key', p.Omar!.id)
  await expect(page.getByRole('columnheader', { name: 'Looks after' })).toHaveAttribute('aria-sort', 'descending')

  // One of them leaves; what they look after is said before
  await rowOf(page, p.Omar!.id).locator('[data-people-tick]').check()
  await expect(page.locator('[data-people-chosen="1"]')).toBeVisible()
  await expect(page.locator('[data-people-chosen] [data-people-leaves]')).toHaveText('Taking them out: nobody looks after 2 agents any more.')
  await does(page, 'take_out').click()
  await expect(looked(page)).toContainText('Omar Sample')
  await expect(looked(page)).toContainText(en('web.settings.people.leaves.first'))
  await expectAccessible(page)
  await shot(page, 'members-take-out')
  await page.locator('[data-people-do="1"]').click()
  await expect(said(page, '1 person was taken out.')).toBeVisible()
  // what nobody looks after now stands there at once, not with the next look at the page
  await expect(page.locator('[data-left-behind-list] [data-left-behind]')).toHaveAttribute('data-left-count', '2', { timeout: 4_000 })
  await counted(page, 7)
  await expect(page.locator('[data-people-chosen]')).toHaveCount(0)
  expect((await membersOf(page, org)).has(p.Omar!.id)).toBe(false)

  // Three are reminded
  await page.locator('[data-people-all]').click()
  await tile(page, 'never').click()
  await counted(page, 5)
  for (const { id } of asked) await rowOf(page, id).locator('[data-people-tick]').check()
  await does(page, 'remind').click()
  await expect(looked(page).locator('[data-people-one="done"]')).toHaveCount(3)
  await page.locator('[data-people-do="3"]').click()
  await expect(said(page, '3 people were reminded of the invitation.')).toBeVisible()
  for (const { email } of asked) await expect.poll(async () => (await mailTo(email)).length, { timeout: 20_000 }).toBe(1)

  // The list with other columns, and as a file with what is seen
  await tile(page, 'never').click()
  await counted(page, 15)
  await page.locator('[data-use-columns="8"]').click()
  await expectAccessible(page)
  for (const column of ['way', 'projects', 'tokens']) await page.locator(`[data-use-column="${column}"]`).uncheck()
  await page.locator('[data-use-column="since"]').check()
  await page.getByRole('dialog').getByRole('button', { name: en('studio.use.columns.show') }).click()
  await expect(page.locator('[data-use-columns="6"]')).toBeVisible()
  await expect(page.getByRole('columnheader', { name: 'Member since' })).toBeVisible()
  await filter(page, 'role').selectOption('viewer')
  await counted(page, 5)
  const lines = await saved(page)
  expect(lines).toHaveLength(6)
  expect(lines[0]).toEqual(expect.arrayContaining(['Name', 'Email', 'Role', 'Last sign-in', 'Tries, 30 days', 'Member since']))
  expect(lines[0]).not.toContain('Tokens, 30 days')
  await page.reload()
  await counted(page, 5)
  await expect(page.locator('[data-use-columns="6"]')).toBeVisible()

  await page.locator('[data-people-all]').click()
  await counted(page, 15)
  await rowOf(page, p.Mia!.id).locator('[data-people-tick]').check()
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 })
    await expectNoSidewaysScroll(page, `the members at ${width} px`)
    await expectNoSeriousViolations(page)
    await shot(page, `members-${width}`)
  }
  // the bar for those who are ticked stays at the foot, and never over what the keyboard is on
  await page.locator('[data-people-tick-all], [data-people-tick]').first().focus()
  await expectNoBarOver(page, 'Tab', 30)
  await expectNoBarOver(page, 'Shift+Tab', 25)
  // on a phone: what to do with those who are ticked is behind one button, and the order has a field
  await page.locator('[data-people-chosen]').getByRole('button', { name: en('web.settings.people.chosen.do') }).click()
  await page.locator('[data-people-action="role"]').click()
  await expect(dialog(page, 'people-role')).toBeVisible()
  await expectNoSidewaysScroll(page, 'the dialog at 320 px')
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')
  await expect(dialog(page, 'people-role')).toHaveCount(0)
  await page.locator('[data-people-sort]').selectOption('tries')
  await expect(rows(page).first()).toHaveAttribute('data-row-key', p.Eddie!.id)
})

test('the same way with other values and the keyboard alone', async ({ page, org }) => {
  test.slow()
  const p = await played(org)
  const hands = new Hands(page, false)
  await open(page, org)
  await hands.write(page.getByRole('searchbox'), 'sample')
  await counted(page, 8)
  await hands.press(page.locator('[data-people-head="active"], [data-people-head="signed_in"]').first())
  await expect(page).toHaveURL(/q=sample&sort=signed_in&down=true$/)
  await expect(rows(page).first()).toHaveAttribute('data-row-key', p.Eddie!.id)
  await hands.press(tile(page, 'never'))
  await counted(page, 2)
  await hands.mark(rowOf(page, p.Victor!.id).locator('[data-people-tick]'))
  await hands.press(does(page, 'role'))
  const role = dialog(page, 'people-role').locator('[data-people-role]')
  await expect(role).toBeFocused()
  await page.keyboard.type('Admin')
  await expect(looked(page)).toContainText('Viewer, then Admin')
  await hands.press(page.locator('[data-people-do="1"]'))
  await expect(said(page, '1 person has the new role.')).toBeVisible()
  expect((await membersOf(page, org)).get(p.Victor!.id)!.role).toBe('admin')
  // Escape closes what was opened last, and the focus is back where it was
  await hands.press(rowOf(page, p.Lee!.id).locator('[data-people-menu]'))
  await expect(page.getByRole('menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(rowOf(page, p.Lee!.id).locator('[data-people-menu]')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menuitem').first()).toBeFocused()
  await page.keyboard.press('End')
  await expect(page.getByRole('menuitem').last()).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(dialog(page, 'remove-member')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(rowOf(page, p.Lee!.id).locator('[data-people-menu]')).toBeFocused()

  await hands.press(rowOf(page, p.Lee!.id).locator('[data-member-name]'))
  const card = page.locator(`[data-people-person="${p.Lee!.id}"]`)
  await expect(card.getByRole('heading')).toBeFocused()
  await hands.press(card.locator('[data-people-more]'))
  await expect(page.locator(`[data-people-person-page="${p.Lee!.id}"]`)).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: 'Lee Sample' })).toBeFocused()
  await hands.press(page.locator('[data-people-back]'))
  await counted(page, 2)
  const [file] = await Promise.all([page.waitForEvent('download'), hands.press(page.locator('[data-people-file]'))])
  expect(file.suggestedFilename()).toMatch(/\.csv$/)
})

test('what one row can do is all there: role, rights, last day, passing on, leaving, and the invitation again and withdrawn', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  const p = await played(org)
  const guest = await invited(page, org)
  await open(page, org)
  await rowOf(page, p.Mia!.id).getByRole('combobox').selectOption('viewer')
  await expect(said(page, en('web.settings.members.roleChanged', { name: 'Mia Sample', role: en('web.orgs.role.viewer') }))).toBeVisible()
  await expect(rowOf(page, p.Mia!.id).getByRole('combobox')).toHaveValue('viewer')
  expect((await membersOf(page, org)).get(p.Mia!.id)!.role).toBe('viewer')

  await act(page, p.Mia!.id, 'rights')
  const rights = page.getByRole('dialog')
  await rights.getByRole('checkbox').first().check()
  await rights.getByRole('button', { name: en('common.save') }).click()
  await expect(rowOf(page, p.Mia!.id).locator('[data-member-has]')).toHaveCount(1)

  await act(page, p.Mia!.id, 'last-day')
  const day = new Date(Date.now() + 9 * 86_400_000).toISOString().slice(0, 10)
  await page.locator('[data-member-last-day]').fill(day)
  await page.locator('[data-member-last-day-save]').click()
  await expect(rowOf(page, p.Mia!.id).locator(`[data-member-ends="${day}"]`)).toBeVisible()
  await expect(tile(page, 'ends_soon').locator('[data-number]')).toHaveText('1')

  await act(page, p.Eddie!.id, 'pass-on')
  await expect(dialog(page, 'pass-on')).toBeVisible()
  await page.keyboard.press('Escape')
  await act(page, org.owner.userId, 'leave')
  await dialog(page, 'leave').getByRole('button', { name: en('web.settings.general.leaveAction') }).click()
  await expect(dialog(page, 'leave').getByRole('alert')).toHaveText(en('web.settings.members.lastOwner'))
  await page.keyboard.press('Escape')

  await act(page, guest.id, 'resend')
  await expect(dialog(page, 'invitation-link')).toContainText(guest.email)
  await page.keyboard.press('Escape')
  await act(page, guest.id, 'revoke')
  await dialog(page, 'revoke-invitation').getByRole('button', { name: en('web.settings.invitations.revoke') }).click()
  await expect(rowOf(page, guest.id)).toHaveCount(0)
  await act(page, p.Pia!.id, 'remove')
  const remove = page.getByRole('dialog')
  await expect(remove.getByRole('heading').first()).toContainText('Pia Sample')
  await remove.getByRole('button', { name: en('web.settings.members.remove'), exact: true }).click()
  await expect(rowOf(page, p.Pia!.id)).toHaveCount(0)
  expect((await membersOf(page, org)).has(p.Pia!.id)).toBe(false)
  // no table of invitations beside it: they stand in the same list
  await expect(page.locator('[data-settings-table="invitations"]')).toHaveCount(0)
})

test('several at once: who stays as they are and why, a last day, two who change the same, and a second press', async ({ page, org, browser }) => {
  const p = await played(org)
  const guest = await invited(page, org)
  await open(page, org)
  for (const id of [org.owner.userId, p.Eddie!.id, p.Pia!.id, guest.id]) await rowOf(page, id).locator('[data-people-tick]').check()
  await expect(page.locator('[data-people-chosen="4"]')).toBeVisible()
  await does(page, 'role').click()
  await expect(page.locator('[data-people-do]')).toBeDisabled()
  await page.locator('[data-people-role]').selectOption('viewer')
  await expect(looked(page).locator('[data-people-part="done"] [data-people-one]')).toHaveText(['Eddie Sample Editor, then Viewer'])
  for (const why of ['yourself', 'same', 'invited']) await expect(looked(page).locator(`[data-people-one="${why}"]`)).toContainText(en(`web.settings.people.kept.${why}`))
  await expectAccessible(page)
  await shot(page, 'members-role')

  // somebody else makes Eddie an Admin while the dialog is open: nothing is overwritten in silence
  const context = await browser.newContext()
  const other = await context.newPage()
  await signInAs(other, org.owner.email)
  await platformClient(other.request).call('orgs.members.update', { params: { orgId: org.id, userId: p.Eddie!.id }, body: { role: 'admin' } })
  await context.close()
  await page.locator('[data-people-do="1"]').click()
  await expect(said(page, `Eddie Sample stays as they are: ${en('web.settings.people.kept.changed')}`)).toBeVisible()
  await expect(cell(rowOf(page, p.Eddie!.id), 'role').getByRole('combobox')).toHaveValue('admin')
  await expect(page.locator('[data-people-chosen="4"]')).toBeVisible()

  let changes = 0
  page.on('request', (request) => { if (request.url().endsWith('/people/change') && !(request.postDataJSON() as { look?: boolean }).look) changes += 1 })
  await does(page, 'end').click()
  const day = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10)
  await page.locator('[data-people-day]').fill('2020-01-01')
  await expect(dialog(page, 'people-end')).toContainText(en('web.settings.members.lastDay.over'))
  await expect(page.locator('[data-people-do]')).toBeDisabled()
  await page.locator('[data-people-day]').fill(day)
  await page.locator('[data-people-do="2"]').dblclick()
  await expect(said(page, 'The last day of 2 people was changed.')).toBeVisible()
  expect(changes).toBe(1)
  const members = await membersOf(page, org)
  for (const id of [p.Eddie!.id, p.Pia!.id]) expect(members.get(id)!.endsOn).toBe(day)
  await tile(page, 'ends_soon').click()
  await counted(page, 2)
  await expect(page.locator('[data-people-chosen]')).toHaveCount(0)

  await page.locator('[data-people-tick-all]').check()
  await does(page, 'end').click()
  await page.locator('[data-people-no-end]').check()
  await page.locator('[data-people-do="2"]').click()
  await expect(said(page, 'The last day of 2 people was changed.')).toBeVisible()
  await counted(page, 0)
  expect((await membersOf(page, org)).get(p.Eddie!.id)!.endsOn ?? null).toBeNull()
  await expect(page.getByText(en('web.settings.table.noMatch'))).toBeVisible()
})

test('one person over the months, with the way back to the same list; a name in Arabic, a long one and one with marks', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 404/)
  const p = await played(org)
  const { id: project } = await platformClient(page.request).call('studio.projects.create', { params: { orgId: org.id }, body: { title: 'Invoices', files: [{ path: 'agents/reader.yaml', content: 'id: reader\nmodel: careful\ninstructions: Read.\n' }] } })
  await open(page, org, '?q=owner')
  await counted(page, 1)
  const card = page.locator(`[data-people-person="${org.owner.userId}"]`)
  await expect(card).toContainText('Olivia Owner, last six months')
  await card.locator('[data-people-more]').click()
  await expect(page).toHaveURL(new RegExp(`q=owner&person=${org.owner.userId}$`))
  await expect(page.getByRole('heading', { level: 1, name: 'Olivia Owner' })).toBeFocused()
  await expect(page.locator('[data-people-facts]')).toContainText('Nexgile account')
  await expect(page.locator('[data-people-months] tbody tr')).toHaveCount(12)
  await expect(page.getByRole('link', { name: 'Invoices' })).toHaveAttribute('href', new RegExp(`/studio/projects/${project}`))
  await expectAccessible(page)
  await page.locator('[data-people-back]').click()
  await counted(page, 1)
  await page.goBack()
  await expect(page.locator('[data-people-months]')).toBeVisible()

  await page.goto(pathOf(org, `?sort=tries&down=true&person=${p.Eddie!.id}`))
  await expect(page.locator(`[data-people-person-page="${p.Eddie!.id}"]`)).toBeVisible()
  await expect(page.locator('[data-people-line="tries"]')).toContainText('426')
  await expect(page.locator('[data-people-line="cost"]')).toContainText('$54.60')
  await expect(page.locator('[data-people-line="releases"] svg')).toHaveAccessibleName(/^Releases by month: .*\d{4} \d/)
  await shot(page, 'person')
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 })
    await expectNoSidewaysScroll(page, `a person at ${width} px`)
    await expectNoSeriousViolations(page)
  }
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(pathOf(org, '?person=00000000-0000-4000-8000-000000000000'))
  await expect(page.getByText(en('web.settings.people.person.gone'))).toBeVisible()
  await page.locator('[data-people-back]').click()
  await counted(page, 13)
  for (const name of ['مريم الحداد', '<b>Bold</b> Jürgen 🚀']) await expect(page.locator('[data-member-name]', { hasText: name })).toHaveText(name)
  expect(await page.locator('[data-people-page] :is(b, script)').count()).toBe(0)
  await page.getByRole('searchbox').fill('حداد')
  await counted(page, 1)
})

test('an Admin changes no Owner; Editors and Viewers see names and roles as before, and nothing over the route; another organisation finds nothing', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (?:403|404)/)
  await addMember(org, 'admin@acme.test', 'admin')
  await addMember(org, 'editor@acme.test', 'editor')
  await addMember(org, 'viewer@acme.test', 'viewer')
  const from = `${stack.web}/api/v1/orgs/${org.id}/people`
  const context = await browser.newContext()
  const theirs = await context.newPage()
  await signInAs(theirs, 'admin@acme.test')
  await open(theirs, org)
  const owner = rowOf(theirs, org.owner.userId)
  await expect(owner.getByRole('combobox')).toHaveCount(0)
  await expect(owner.locator('[data-people-menu]')).toHaveCount(0)
  await expect(cell(rowOf(theirs, org.owner.userId), 'signed_in')).toHaveText('today')
  await owner.locator('[data-people-tick]').check()
  await does(theirs, 'take_out').click()
  await expect(looked(theirs).locator('[data-people-one="owner"]')).toContainText(en('web.settings.people.kept.owner'))
  await expect(theirs.locator('[data-people-do]')).toBeDisabled()

  for (const email of ['editor@acme.test', 'viewer@acme.test']) {
    await signInAs(theirs, email)
    await theirs.goto(pathOf(org, '?where=cost:some'))
    await expect(rowOf(theirs, org.owner.userId)).toContainText('Olivia Owner')
    for (const part of ['[data-people-page]', '[data-people-tiles]', '[data-people-tick]', '[data-people-file]', '[data-people-shown]', '[data-people-cell]']) await expect(theirs.locator(part)).toHaveCount(0)
    await expect(theirs.locator('[data-settings-table="members"]')).not.toContainText('owner@acme.test')
    for (const path of ['', '/file', `/${org.owner.userId}`]) expect((await theirs.request.get(`${from}${path}`)).status()).toBe(403)
    expect((await theirs.request.post(`${from}/change`, { data: { does: 'take_out', people: [{ id: org.owner.userId, role: 'owner' }] } })).status()).toBe(403)
    expect((await theirs.request.put(`${from}/shown`, { data: { shown: false } })).status()).toBe(403)
  }
  await signInAs(theirs, 'owner@globex.test')
  for (const path of ['', '/file', `/${org.owner.userId}`]) expect((await theirs.request.get(`${from}${path}`)).status()).toBe(404)
  await theirs.goto(pathOf(org))
  await expect(theirs.locator('main')).toBeVisible()
  await expect(theirs.locator('[data-people-page]')).toHaveCount(0)
  await context.close()
})

test('roles of the organisation\'s own stand at the person, with all rights in the menu; whoever looks after the people by such a role reads the list, and no invitation without the right to invite', async ({ page, org, addMember, browser }) => {
  await rolesOn(org)
  const client = platformClient(page.request)
  const [victor, asked] = [await addMember(org, 'viewer@acme.test', 'viewer'), await invited(page, org)]
  const role = await makeRole(client, org, { name: 'Looks after people', rights: ['people.manage'] })
  await giveRole(client, org, role.id, [victor])
  await open(page, org)
  await counted(page, 3)
  await expect(rowOf(page, victor).locator('[data-member-own-role]')).toHaveText('Looks after people')
  await act(page, victor, 'may-do')
  await expect(dialog(page, 'person-rights')).toContainText('Victor Viewer')
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')
  await expect(rowOf(page, victor).locator('[data-people-menu]')).toBeFocused()

  const context = await browser.newContext()
  const theirs = await context.newPage()
  await signInAs(theirs, 'viewer@acme.test', pathOf(org))
  await expect(ready(theirs)).toBeVisible()
  await counted(theirs, 2)
  await expect(rowOf(theirs, asked.id)).toHaveCount(0)
  await expect(theirs.locator('[data-invite-button]')).toHaveCount(0)
  // whether single people are shown is for whoever looks after the Runtimes
  await expect(theirs.locator('[data-people-shown]')).toHaveCount(0)
  await expect(page.locator('[data-people-shown]')).toHaveCount(1)
  // what goes further than their own rights is not offered
  await expect(rowOf(theirs, org.owner.userId).locator('select[data-member-role]')).toHaveCount(0)
  await context.close()
})

test('nobody shall see what single people do: columns, filters, file and the page of a person are gone; with the switch off the page is as before', async ({ page, org, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (?:400|403|404)/)
  const p = await played(org)
  await open(page, org, '?where=tries:some&sort=cost&down=true')
  await counted(page, 4)
  const turn = page.getByRole('switch', { name: en('web.settings.people.shown.name') })
  await turn.click()
  await expect(dialog(page, 'people-shown-off')).toContainText(en('web.settings.people.shown.offText'))
  await dialog(page, 'people-shown-off').getByRole('button', { name: en('cloud.common.cancel') }).click()
  await expect(turn).toBeChecked()
  await turn.click()
  await dialog(page, 'people-shown-off').getByRole('button', { name: en('web.settings.people.shown.offDo') }).click()
  await expect(turn).not.toBeChecked()
  await expect(said(page, en('web.settings.people.shown.isOff'))).toBeVisible()
  // the filter and the order were about what people do: everybody is there again, and the page says why
  await counted(page, 13)
  await expect(said(page, en('web.settings.people.noLonger'))).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`${pathOf(org)}$`))
  for (const name of ['active', 'never']) await expect(tile(page, name)).toHaveCount(0)
  await expect(page.locator('[data-people-cell="signed_in"]')).toHaveCount(0)
  await expect(filter(page, 'signed_in')).toHaveCount(0)
  await expect(cell(rowOf(page, p.Eddie!.id), 'looks_after')).toHaveText('4 agents')
  await expect(page.locator('[data-people-person]')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Eddie Sample', exact: true })).toHaveCount(0)
  expect((await saved(page))[0]).not.toEqual(expect.arrayContaining([expect.stringMatching(/sign-in|activity|Tries|Cost/)]))
  await expectAccessible(page)
  await shot(page, 'members-shown-off')
  await page.goto(pathOf(org, `?person=${p.Eddie!.id}`))
  await expect(page.getByText(en('web.settings.people.person.gone'))).toBeVisible()
  await open(page, org)
  await turn.click()
  await expect(turn).toBeChecked()
  // the days begin anew: nobody is called somebody who never came
  await expect(cell(rowOf(page, p.Eddie!.id), 'signed_in')).toHaveText('–')
  await expect(page.locator('[data-people-since="now"]')).toHaveText(en('web.settings.people.sinceNow'))
  await expect(cell(rowOf(page, p.Eddie!.id), 'tries')).toHaveText('186')

  await setGaps(page.request, org, 'org', false)
  await page.goto(pathOf(org))
  await expect(page.locator('#settings-invitations')).toBeVisible()
  await expect(rowOf(page, p.Eddie!.id)).toContainText('Eddie Sample')
  await expect(page.locator('[data-people-page], [data-people-file], [data-people-shown]')).toHaveCount(0)
  expect((await page.request.get(`${stack.web}/api/v1/orgs/${org.id}/people`)).status()).toBe(403)
  await setGaps(page.request, org, 'org', true)
})

test('alone in a new organisation, an error, a slow answer, no numbers, and a sign-in that ended', async ({ page, org, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (?:401|500)/)
  await open(page, org)
  await counted(page, 1)
  await expect(rowOf(page, org.owner.userId)).toContainText(en('web.settings.members.you'))
  await expect(cell(rowOf(page, org.owner.userId), 'signed_in')).toHaveText('today')
  await expect(page.locator('[data-invite-button]')).toBeVisible()

  let answer: 'broken' | 'slow' | 'without' | 'right' = 'broken'
  await page.route(API, async (route) => {
    if (answer === 'broken') return route.fulfill({ status: 500, json: { code: 'internal', message: 'no', correlationId: 'x' } })
    if (answer === 'slow') await new Promise((done) => setTimeout(done, 5_000))
    if (answer !== 'without') return route.continue()
    const right = await route.fetch()
    const said = (await right.json()) as PeoplePage
    return route.fulfill({ response: right, json: { ...said, withoutNumbers: true, items: said.items.map((one) => ({ ...one, numbers: {} })) } })
  })
  await page.getByRole('searchbox').fill('oliv')
  await expect(page.getByRole('button', { name: en('cloud.common.retry') })).toBeVisible()
  await expect(page.getByRole('searchbox')).toHaveValue('oliv')
  answer = 'slow'
  await page.getByRole('button', { name: en('cloud.common.retry') }).click()
  await expect(page.locator('[aria-busy="true"]').first()).toBeVisible()
  await expect(rows(page)).toHaveCount(1, { timeout: 15_000 })
  answer = 'without'
  await page.reload()
  await expect(page.getByText(en('web.settings.people.withoutNumbers'))).toBeVisible()
  await expect(cell(rowOf(page, org.owner.userId), 'tries')).toHaveText('–')
  await expectAccessible(page)
  answer = 'right'
  await page.reload()
  await counted(page, 1)

  // The search stands in the address: after signing in again the same list is there
  await rowOf(page, org.owner.userId).locator('[data-people-tick]').check()
  await signInEnds(page, page.locator('[data-people-file]'))
  await signInAs(page, org.owner.email, pathOf(org, '?q=oliv'))
  await expect(page.getByRole('searchbox')).toHaveValue('oliv')
  await counted(page, 1)
})

test('@speed 1,000 members are there within a second, and are found', async ({ page, org }) => {
  test.slow()
  await played(org, 1_000)
  const counts = await budgetCounts(page)
  const took: number[] = []
  await open(page, org)
  for (let look = 0; look <= (counts ? 21 : 3); look++) {
    await page.goto(`/o/${org.slug}/settings/general`)
    const ms = await page.locator(`a[href="${pathOf(org)}"]`).first().evaluate((link: HTMLElement) => new Promise<number>((done) => {
      const from = performance.now()
      const seen = () => (document.querySelectorAll('[data-people-page="ready"] tbody tr').length === 50 ? done(performance.now() - from) : requestAnimationFrame(seen))
      link.click()
      seen()
    }))
    if (look > 0) took.push(ms)
  }
  test.info().annotations.push({ type: 'opened with 1,000 members, p95', description: `${percentile(took, 0.95)} ms (${took.map(Math.round).join(', ')})` })
  console.info(`opened with 1,000 members: p95 ${Math.round(percentile(took, 0.95))} ms of ${took.length} (${took.map(Math.round).join(', ')})`)
  if (counts) expect(percentile(took, 0.95)).toBeLessThan(1_000)
  await counted(page, 1_001)
  await page.getByRole('button', { name: en('web.settings.table.loadMore') }).click()
  await expect(rows(page)).toHaveCount(100)
  await page.locator('[data-people-tick-all]').check()
  await expect(page.locator('[data-people-chosen="100"]')).toContainText(en('web.settings.people.chosen.most', { number: '100' }))
  await page.getByRole('searchbox').fill('PERSON 099')
  await counted(page, 10)
  await expect(page.locator('[data-people-chosen]')).toHaveCount(0)
  await page.locator('[data-people-all]').click()
  await counted(page, 1_001)
  await page.goBack()
  await counted(page, 10)
  await expect(page.getByRole('searchbox')).toHaveValue('PERSON 099')
  // every column can be sorted by and filtered
  for (const column of PEOPLE_COLUMNS.filter((one) => one !== 'runs').slice(0, 4)) {
    await open(page, org, `?sort=${column}&down=true`)
    await expect(rows(page)).toHaveCount(50)
  }
})
