/**
 * WLK-3 (#2285): what goes wrong in the year of a finished product (`specs-journey-change-meeting.e2e.ts`): two people in one sentence, a
 * meeting that is taken over by somebody who may only suggest, the network that is cut while a value is changed everywhere, a meeting that
 * takes back what the last one decided, and a change that is taken back a day later.
 */
import type { MadeUpMeeting } from '../../../../packages/spec-model/src/__tests__/fixtures/meetings.ts'
import { platformScript, setFlag } from '../support/admin.ts'
import { OFFLINE_ERRORS } from '../support/guards.ts'
import { act, valuePanel, valueTab } from './support/invoice-pages.ts'
import { invoiceYear, nothingOld, statementOf, YEAR_MEETING, type InvoiceYear } from './support/invoice-year.ts'
import { open, shot, soon, takeOver, tickAllBut, valueOf } from './support/invoice-year-steps.ts'
import { selectText } from './support/spec-editor.ts'
import { clientOf, expect, test } from './support/specs-fixtures.ts'

const EDDIE = 'editor@acme.test'
const MIA = 'member@acme.test'
/** Runs SQL with the stack's own database login (never printed); the rows are this test's own. */
const systemSql = (statement: string) => platformScript(['-e', `const sql = new Bun.SQL(process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL, { max: 1 }); await sql.unsafe(${JSON.stringify(statement)}); await sql.close()`])
const LATER_MEETING: MadeUpMeeting = {
  ...YEAR_MEETING,
  name: 'Finance, the quarter after',
  file: 'finance-next-quarter.vtt',
  lines: [['00:00:05', 'Olivia', 'The auditors were here.'], ['00:00:50', 'Olivia', 'We go back to five thousand euros for one approval.']],
  decisions: [{ what: 'change', page: 'Approve an invoice', at: '1.1', text: 'WHEN an invoice is up to 5,000 euros, THE SYSTEM SHALL ask for one approval of a head.', short: 'one approval up to 5,000 euros again', quote: 'We go back to five thousand euros for one approval.', second: 50, who: 'Olivia' }],
}

const alertsOf = async (year: InvoiceYear, page: Parameters<InvoiceYear['text']>[0]) => (await clientOf(year.team).call('specs.alerts.get', { params: { orgId: year.team.orgId, documentId: year.documents[page] } })).items.map((a) => a.kind)

test('two people in one sentence, a meeting that somebody takes over who may only suggest, the network cut in the middle, a later meeting that takes it back, and one taken back a day later', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }])
  await setFlag('specs.full_depth', '--allow-org', team.orgSlug)
  const year = await invoiceYear(team, fakeGithub, { [EDDIE]: 'editor', [MIA]: 'commenter' })
  const [eddie, mia] = [team.people[EDDIE]!.page, team.people[MIA]!.page]
  for (const page of [eddie, mia]) {
    await page.setViewportSize({ width: 1440, height: 900 })
    page.setDefaultTimeout(20_000)
  }

  await test.step('somebody who may only suggest takes the meeting over: three suggestions wait, and the design is not theirs to change', async () => {
    await takeOver(year, mia, YEAR_MEETING, statementOf)
    await open(mia, year, 'approve')
    await expect(mia.getByRole('button', { name: 'Accept all' })).toHaveCount(0)
    expect(await year.text('approve')).toContain('up to 5,000 euros, THE SYSTEM')
  })
  await test.step('meanwhile somebody else changes the same sentence: both changes are in it', async () => {
    await open(eddie, year, 'approve')
    await selectText(eddie, 'one approval.')
    await eddie.keyboard.type('one approval of a head.')
    await expect.poll(() => year.text('approve'), soon).toContain('THE SYSTEM SHALL ask for one approval of a head.')
    await eddie.getByRole('button', { name: 'Accept all' }).click()
    await expect.poll(() => year.text('approve'), soon).toContain('1. WHEN an invoice is up to 10,000 euros, THE SYSTEM SHALL ask for one approval of a head.')
  })
  await test.step('the network is cut while the value is changed everywhere: nothing is lost and nothing is written twice', async () => {
    await expect(valuePanel(eddie)).toBeVisible(soon)
    await valueOf(eddie, '5,000 euros is now 10,000 euros')
    await tickAllBut(eddie, ['Import', 'Suppliers'])
    // the press arrives, its answer does not
    team.people[EDDIE]!.consoleGuard.allow(/WebSocket/)
    team.people[EDDIE]!.consoleGuard.allow(OFFLINE_ERRORS)
    await eddie.route(/\/value-changes\/[^/]+\/change$/, async (route) => {
      await route.fetch()
      await eddie.context().setOffline(true)
      await route.abort('internetdisconnected')
    })
    await act(eddie, 'change').click()
    await expect(eddie.getByText(/offline|Not connected|Reconnecting/i).first()).toBeVisible(soon)
    await shot(eddie, 'offline')
    await eddie.unroute(/\/value-changes\/[^/]+\/change$/)
    await eddie.context().setOffline(false)
    await expect(valuePanel(eddie).getByText('Changed', { exact: true })).toHaveCount(7, { timeout: 60_000 })
    await shot(eddie, 'online')
    expect((await year.text('approve')).match(/10,000 euros/g)).toHaveLength(2)
    expect([await year.text('limits'), await year.text('approval')].join()).toMatch(/EUR 10\.000[\s\S]*ten thousand euros/)
  })
  await test.step('what the other person changed has a flag in the design, also after the program wrote the new value there', async () => {
    expect(await alertsOf(year, 'approveDesign')).toContain('design_behind')
  })
  await test.step('the next meeting takes back what the last one decided: every place says the old value again, in its own way', async () => {
    await act(eddie, 'other').click()
    await takeOver(year, eddie, LATER_MEETING, () => 'WHEN an invoice is up to 10,000 euros, THE SYSTEM SHALL ask for one approval of a head.')
    await open(eddie, year, 'approve')
    await shot(eddie, 'back-suggested')
    await eddie.getByRole('button', { name: /^Accept/ }).first().click()
    await valueOf(eddie, '10,000 euros is now 5,000 euros')
    await expect(valuePanel(eddie)).toContainText('Decided in finance-next-quarter.vtt, at 0:50.')
    await tickAllBut(eddie, [])
    await act(eddie, 'change').click()
    await expect.poll(() => year.text('limits'), soon).toContain('EUR 5.000 for one signature.')
    expect(await year.text('approval')).toContain('More than five thousand euros need two people.')
    await nothingOld(year, ['10,000', '10.000', 'ten thousand', '9,999.99'], [])
  })
  await test.step('a day later one of them is taken back, with one press', async () => {
    await valueOf(eddie, '5 seconds is now 10 seconds')
    await tickAllBut(eddie, [])
    await act(eddie, 'change').click()
    await expect.poll(() => year.text('approveDesign'), soon).toContain('It waits 10 seconds')
    expect(await alertsOf(year, 'approveDesign')).toContain('design_behind')
    await systemSql(`update value_changes set created_at = created_at - interval '25 hours', updated_at = updated_at - interval '25 hours', put_at = put_at - interval '25 hours' where org_id = '${team.orgId}'`)
    await open(eddie, year, 'approve')
    await valueTab(eddie).click()
    await valueOf(eddie, '5 seconds is now 10 seconds')
    await shot(eddie, 'day-later')
    await act(eddie, 'back').click()
    await expect.poll(() => year.text('approveDesign'), soon).toContain('It waits 5 seconds')
    // the page where the meeting decided it says what was decided
    expect(await year.text('approve')).toContain('within 10 seconds')
    await shot(eddie, 'day-later-back')
  })
})
