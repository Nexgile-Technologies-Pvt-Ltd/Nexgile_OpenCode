/**
 * PGE-6 (#1885): what is open on a page, as cards over the chat, on the local stack.
 *
 * - Each of the eight kinds stands on its page with its words, and one press leads to the place where it is done: the question of a
 *   difference, the walk through the flags, the request for tests, the sources that changed, what changed since, the dialog of an approval.
 * - Two flags and one difference: the difference is first; decided, its card goes by itself and the flags stay.
 * - **Not now** with its three reasons: for one person or for everybody, after a reload and in a second tab, in the history with name and
 *   reason, and shown again by hand or because something new came.
 * - A Viewer tells the person who looks after the page, once; an outsider learns nothing; the home and a link lead to the card.
 * - 0, 1, 2, 3 and 9 things; one that goes while its card is open; the server fails, loses an answer or takes 3 seconds; pressed twice.
 * - While the agent works the cards are one line. By keyboard, said once to a screen reader, light and dark, 1440 to 320 pixels.
 */
import type { Page } from '@playwright/test'
import type { PageAlertKind } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { closeMessages } from '../support/notices.ts'
import { signedInRequestContext } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { holds } from '../support/waits.ts'
import { finishWith } from './support/chat-turns.ts'
import { alertCard, alertKinds, alertPages, ALERTS, allKinds, causes, flags, line, more, notNow, pageOf, putAside, reason, settle, type AlertPages } from './support/page-alerts.ts'
import { showTab } from './support/side-panel.ts'
import { editorArea } from './support/spec-editor.ts'
import { clientOf, expect, openInbox, openShown, reloadShown, specsPaths, test } from './support/specs-fixtures.ts'

const EDDIE = 'editor@acme.test'
const MIA = 'member@acme.test'
const VICTOR = 'viewer@acme.test'
const OUTSIDE = 'member@globex.test'
const soon = { timeout: 15_000 }

const a = (key: string, values?: Record<string, string | number>) => en(`specs.alerts.${key}`, values)
const main = (page: Page, kind: PageAlertKind) => alertCard(page, kind).locator('[data-piece-action="main"]')
/** Where a question to the agent is written. */
const askBox = (page: Page) => page.locator('[data-agent-drawer]').getByRole('textbox').first()
const putAsideList = (page: Page) => page.locator('[data-put-aside]')
const sheet = (page: Page) => page.locator('[data-side-sheet^="difference"]')

/** The page, once the server said what is open on it. */
async function open(page: Page, pages: AlertPages, { on = 'requirements', query = '' }: { on?: 'requirements' | 'design'; query?: string } = {}): Promise<void> {
  const answered = page.waitForResponse((res) => ALERTS.test(res.url()) && res.request().method() === 'GET', { timeout: 60_000 })
  await openShown(page, pages.team, pages.url(on, query), editorArea(page))
  await answered
}
const again = async (page: Page, pages: AlertPages) => {
  const answered = page.waitForResponse((res) => ALERTS.test(res.url()) && res.request().method() === 'GET', { timeout: 60_000 })
  await reloadShown(page, pages.team, editorArea(page))
  await answered
}

/** Those of a page of a spec; a one-page summary and the rules of a feature have their own tests (specs-one-page-summary.e2e.ts, specs-old-value-elsewhere.e2e.ts). */
type Kind = Exclude<PageAlertKind, 'summary_behind' | 'value_elsewhere'>
/** The words of the card, and the place that its button leads to. */
const KINDS: Readonly<Record<Kind, { title: string; text: string; button: string | RegExp; leads(page: Page): Promise<void> }>> = {
  difference: {
    title: 'Code and requirement differ', text: 'How long is a basket kept?', button: 'Decide',
    leads: async (page) => {
      await expect(sheet(page).locator('[data-difference-press="code_wrong"]').first()).toBeInViewport({ timeout: 20_000 })
      expect(new URL(page.url()).searchParams.get('sheet')).toMatch(/^difference:\d+$/)
    },
  },
  contradiction: {
    title: 'This page and another one differ', text: 'How long is a basket kept?', button: 'Decide',
    leads: async (page) => expect(sheet(page).locator('[data-difference-press]').first()).toBeInViewport({ timeout: 20_000 }),
  },
  flags: {
    title: '1 open flag on this page', text: '1 unclear.', button: 'Go through it with me',
    leads: async (page) => {
      await expect(page.locator('[data-frame-tab="comments"]')).toHaveAttribute('aria-selected', 'true')
      await expect(page.locator('[data-walk-phase]')).toBeInViewport({ timeout: 20_000 })
    },
  },
  untested: {
    title: '3 criteria have no test', text: 'No test checks 1.1, 1.2, and 2.1.', button: 'Draft the tests',
    leads: async (page) => {
      await expect(page.locator('[data-frame-tab="agent"]')).toHaveAttribute('aria-selected', 'true')
      // the request stands in the box, and nothing is sent
      await expect(askBox(page)).toHaveText(/Saved basket/, { timeout: 20_000 })
      await expect(page.locator('[data-chat-message]')).toHaveCount(0)
    },
  },
  source_changed: {
    title: 'A source of this page has changed', text: 'See whether this page still says the right thing.', button: 'Read what changed',
    leads: async (page) => {
      await expect(page).toHaveURL(/\/sources-to-check\?document=/)
      await expect(page.getByText('const DAYS = 60')).toBeInViewport({ timeout: 20_000 })
    },
  },
  design_behind: {
    title: en('specs.featureDesigns.behindTitle'), text: 'The requirements were changed on', button: 'Read what changed',
    leads: async (page) => {
      await expect(page).toHaveURL(/\/requirements/)
      await expect(page.locator('[data-version-compare-view]').or(editorArea(page)).first()).toBeVisible({ timeout: 20_000 })
    },
  },
  work_behind: {
    title: '1 work item was begun with other words', text: 'Keep the basket for thirty days.', button: /^Open K\w+-\d+$/,
    leads: async (page) => {
      await expect(page).toHaveURL(/\/items\/K\w+-\d+/)
      await expect(page.locator('[data-item-changed="1"]')).toBeInViewport({ timeout: 20_000 })
    },
  },
  ready: {
    title: 'Ready for approval', text: 'Nothing is open on this page.', button: 'Ask for approval',
    leads: async (page) => expect(page.locator('[data-settings-dialog="request-review"]')).toBeVisible(soon),
  },
}

test('each of the eight kinds: its card on its page says what is open, one press leads to the place, and with the cause it goes', async ({ browser, specsTeam }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  for (const [at, kind] of (Object.keys(KINDS) as Kind[]).entries()) {
    await test.step(kind, async () => {
      const pages = await alertPages(team, { [EDDIE]: 'editor' }, { key: `K${at}K` })
      // the bar of a page counts the cases without an answer, and then the card counts them too: here is a page without that list first
      if (kind === 'ready') await setFlag('specs.full_depth', '--deny-org', team.orgSlug)
      const { page } = team.people[EDDIE]!
      const { title, text, button, leads } = KINDS[kind]
      await open(page, pages, { on: pageOf(kind) })
      await expect(alertCard(page)).toHaveCount(0)
      const made = kind === 'flags' ? (await flags(pages, ['say so']))[0]! : null
      // a comment is told to the open page; the others are written as rows, and nobody is told of them
      if (!made) {
        await causes(pages, [kind], EDDIE)
        await again(page, pages)
      }
      await expect.poll(() => alertKinds(page), soon).toEqual([kind])
      await expect(alertCard(page, kind)).toBeInViewport()
      await expect(alertCard(page, kind)).toContainText(title)
      await expect(alertCard(page, kind)).toContainText(text)
      await expect(main(page, kind)).toHaveText(button)
      await main(page, kind).click()
      await leads(page)
      if (kind === 'ready') {
        // whoever may approve it asks nobody (QAL-1)
        const owner = team.owner.page
        await open(owner, pages, { on: pageOf(kind) })
        await expect(alertCard(owner, kind)).toContainText('Nothing is open on this page. You can approve it.')
        await expect(main(owner, kind)).toHaveText('Approve')
        await main(owner, kind).click()
        await expect(owner.getByRole('dialog', { name: /^Approve / })).toBeVisible(soon)
        await setFlag('specs.full_depth', '--remove-deny-org', team.orgSlug, '--allow-org', team.orgSlug)
        const [params, client] = [{ orgId: team.orgId, documentId: pages.documents.requirements }, clientOf(team)]
        const [first] = (await client.call('specs.caseStates.get', { params })).requirements
        await client.call('specs.caseStates.put', { params: { ...params, caseId: 'limits' }, body: { requirement: { anchor: first!.anchor, title: first!.title }, state: 'question', reason: 'Who knows?', from: null } })
        await open(owner, pages, { on: pageOf(kind) })
        await expect(alertCard(owner, kind)).toContainText('No comment and no suggestion waits on this page, and 1 case has no answer yet. You can approve it as it is.', soon)
        await expect(owner.getByText('1 open', { exact: true }).first()).toBeVisible()
        await expect(main(owner, kind)).toHaveText('Approve')
      }
      if (made) {
        await settle(pages, made)
        await expect(alertCard(page, kind)).toHaveCount(0, soon)
      }
    })
  }
})

test('two flags and one difference: the difference is first; decided, its card goes by itself, and the flags stay', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const pages = await alertPages(team, { [EDDIE]: 'editor' })
  const { page } = team.people[EDDIE]!
  await causes(pages, ['difference'], EDDIE)
  const [first, second] = await flags(pages, ['say so', 'nobody opened a basket'])
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, pages)
  await expect.poll(() => alertKinds(page), soon).toEqual(['difference', 'flags'])
  await expect(alertCard(page, 'flags')).toContainText('2 open flags on this page')
  await expect(main(page, 'flags')).toHaveText('Go through them with me')
  // over the chat, whose box is there as before
  const [card, box] = [(await alertCard(page, 'flags').boundingBox())!, (await askBox(page).boundingBox())!]
  expect(card.y + card.height).toBeLessThanOrEqual(box.y)

  await main(page, 'difference').click()
  await sheet(page).locator('[data-difference-press="code_wrong"]').first().click()
  await expect(sheet(page).locator('[data-difference-result]')).toBeVisible(soon)
  await page.keyboard.press('Escape')
  await expect(sheet(page)).toHaveCount(0)
  await expect.poll(() => alertKinds(page), soon).toEqual(['flags'])

  // the list of the comments offers the same at its end: not twice on one tab
  await page.locator('[data-frame-tab="comments"]').click()
  await expect(page.locator('[data-walk-start]')).toBeVisible(soon)
  expect(await alertKinds(page)).toEqual([])
  await page.locator('[data-frame-tab="agent"]').click()
  await expect.poll(() => alertKinds(page)).toEqual(['flags'])

  await settle(pages, first!)
  await expect(alertCard(page, 'flags')).toContainText('1 open flag on this page', soon)
  await settle(pages, second!)
  await expect(alertCard(page)).toHaveCount(0, soon)
})

test('0, 1, 2, 3 and 9 things: two cards and "more", and without any the page is as before', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const pages = await alertPages(team, { [EDDIE]: 'editor' })
  const { page } = team.people[EDDIE]!
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, pages)
  await expect(page.locator('[data-document-alerts]')).toHaveCount(0)
  // nothing is open: the box for a question stands at the foot of the panel, in sight without scrolling, and the ready starts above it
  const box = askBox(page)
  await expect(box).toBeInViewport({ ratio: 1 })
  const [question, starts] = [(await box.boundingBox())!, (await page.locator('[data-agent-drawer] [data-spec-starters]').boundingBox())!]
  expect(starts.y).toBeLessThan(question.y)
  // it can be reached however many things there are
  const isThere = async () => {
    await box.scrollIntoViewIfNeeded()
    await expect(box).toBeInViewport()
    await expect(box).toBeEditable()
  }
  await isThere()

  await causes(pages, ['source_changed'], EDDIE)
  await again(page, pages)
  await expect.poll(() => alertKinds(page), soon).toEqual(['source_changed'])
  await expect(more(page)).toHaveCount(0)

  await causes(pages, ['untested'], EDDIE)
  await again(page, pages)
  await expect.poll(() => alertKinds(page), soon).toEqual(['untested', 'source_changed'])
  await expect(more(page)).toHaveCount(0)

  await flags(pages, ['say so'])
  await expect.poll(() => alertKinds(page), soon).toEqual(['flags', 'untested'])
  await expect(more(page)).toHaveText(en('specs.frame.moreAlerts_one', { count: 1 }))
  expect(await allKinds(page)).toEqual(['flags', 'untested', 'source_changed'])
  await more(page).click()
  await expect.poll(() => alertKinds(page)).toEqual(['flags', 'untested'])

  // nine things of five kinds are five cards, each with its number
  await causes(pages, ['difference', 'difference', 'contradiction', 'source_changed'], EDDIE)
  await flags(pages, ['nobody opened a basket'])
  await again(page, pages)
  await expect.poll(() => alertKinds(page), soon).toEqual(['difference', 'contradiction'])
  await expect(alertCard(page, 'difference')).toContainText('Code and requirements differ in 2 places')
  await expect(more(page)).toHaveText(en('specs.frame.moreAlerts_other', { count: 3 }))
  expect(await allKinds(page)).toEqual(['difference', 'contradiction', 'flags', 'untested', 'source_changed'])
  await expect(alertCard(page, 'flags')).toContainText('2 open flags')
  await expect(alertCard(page, 'source_changed')).toContainText('2 sources of this page have changed')
  await isThere()
})

test('Not now: "later" hides it for one person, after a reload and in a second tab; the history has it, and Show again brings it back; something new does too', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }])
  const pages = await alertPages(team, { [EDDIE]: 'editor', [MIA]: 'editor' })
  const [eddie, mia] = [team.people[EDDIE]!.page, team.people[MIA]!.page]
  await causes(pages, ['difference', 'untested'], EDDIE)
  await open(eddie, pages)
  await expect.poll(() => alertKinds(eddie), soon).toEqual(['difference', 'untested'])
  const second = await eddie.context().newPage()
  await second.goto(pages.url())
  await expect.poll(() => alertKinds(second), { timeout: 40_000 }).toEqual(['difference', 'untested'])

  await notNow(eddie, 'untested').click()
  await expect(eddie.locator('[data-piece-choices]')).toContainText(a('reason.question'))
  await expect(reason(eddie, 'later')).toContainText('Hides it for you, for 14 days.')
  await expect(reason(eddie, 'not_a_problem')).toContainText('Hides it for everybody.')
  await expect(reason(eddie, 'not_my_part')).toContainText('Hides it for you, for 14 days.')
  await expectNoSeriousViolations(eddie)
  await eddie.keyboard.press('Escape')
  await expect(notNow(eddie, 'untested')).toBeFocused()
  expect(await alertKinds(eddie)).toEqual(['difference', 'untested'])

  await putAside(eddie, 'untested', 'later')
  await expect.poll(() => alertKinds(eddie), soon).toEqual(['difference'])
  // the second tab reads it again when somebody looks at it, and a reload shows the same
  await second.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect.poll(() => alertKinds(second), soon).toEqual(['difference'])
  await again(eddie, pages)
  await expect.poll(() => alertKinds(eddie), soon).toEqual(['difference'])
  await open(mia, pages)
  await expect.poll(() => alertKinds(mia), soon).toEqual(['difference', 'untested'])
  await showTab(mia, 'history')
  await expect(mia.locator('[data-frame-tab="history"]')).toHaveAttribute('aria-selected', 'true')
  await expect(putAsideList(mia)).toHaveCount(0)

  await showTab(eddie, 'history')
  await putAsideList(eddie).locator('[data-side-section-fold]').click()
  const row = putAsideList(eddie).locator('[data-put-aside-row="untested"]')
  await expect(row).toContainText('Criteria without a test')
  await expect(row).toContainText(a('reason.later'))
  await expect(row).toContainText('You put it aside on')
  await expectNoSeriousViolations(eddie)
  await row.locator('[data-show-again]').click()
  // what somebody put aside for themselves is no history: the list goes with its last row, and the focus to the open tab
  await expect(putAsideList(eddie)).toHaveCount(0, soon)
  await expect(eddie.locator('[data-frame-tab="history"]')).toBeFocused()
  await expect.poll(() => alertKinds(eddie), soon).toEqual(['difference', 'untested'])

  // one more difference is something new
  await putAside(eddie, 'difference', 'not_my_part')
  await expect.poll(() => alertKinds(eddie), soon).toEqual(['untested'])
  await causes(pages, ['difference'], EDDIE)
  await again(eddie, pages)
  await expect.poll(() => alertKinds(eddie), soon).toEqual(['difference', 'untested'])
  await expect(alertCard(eddie, 'difference')).toContainText('in 2 places')
  await second.close()
})

test('"It is not a problem" by an editor hides it for everybody and stands in the history with name and reason; by a commenter it is theirs alone', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }])
  const pages = await alertPages(team, { [EDDIE]: 'editor', [MIA]: 'commenter' })
  const [eddie, mia] = [team.people[EDDIE]!.page, team.people[MIA]!.page]
  await flags(pages, ['say so'])
  await causes(pages, ['source_changed'], EDDIE)
  await Promise.all([open(eddie, pages), open(mia, pages)])
  await expect.poll(() => alertKinds(mia), soon).toEqual(['flags', 'source_changed'])
  await notNow(mia, 'flags').click()
  await expect(reason(mia, 'not_a_problem')).toContainText('Hides it for you, for 14 days.')
  await reason(mia, 'not_a_problem').click()
  await expect.poll(() => alertKinds(mia), soon).toEqual(['source_changed'])
  await holds(() => alertKinds(eddie), ['flags', 'source_changed'], 1_500, 'the cards of the Editor')

  await putAside(eddie, 'source_changed', 'not_a_problem')
  await expect.poll(() => alertKinds(eddie), soon).toEqual(['flags'])
  // the other person's page hears of it
  await expect.poll(() => alertKinds(mia), soon).toEqual([])
  await showTab(mia, 'history')
  await putAsideList(mia).locator('[data-side-section-fold]').click()
  const row = putAsideList(mia).locator('[data-put-aside-row="source_changed"]')
  await expect(row).toContainText('Eddie Editor put it aside on')
  await expect(row).toContainText(a('reason.notAProblem'))
  await expect(row).toContainText(a('history.forAll'))
  // a Commenter does not take back what an Editor said for everybody
  await expect(row.locator('[data-show-again]')).toHaveCount(0)
  await expect(putAsideList(mia).locator('[data-put-aside-row="flags"] [data-show-again]')).toBeVisible()
  await showTab(eddie, 'history')
  await putAsideList(eddie).locator('[data-side-section-fold]').click()
  await expect(putAsideList(eddie).locator('[data-put-aside-row]')).toHaveCount(1)
  await putAsideList(eddie).locator('[data-show-again]').click()
  await expect.poll(() => alertKinds(mia), soon).toEqual(['source_changed'])
})

test('a Viewer sees what is open and tells the person who looks after the page, once; that person is told, and the link leads to the card', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: VICTOR, orgRole: 'viewer' }])
  const pages = await alertPages(team, { [VICTOR]: 'viewer' })
  const { page } = team.people[VICTOR]!
  const owner = team.owner.page
  await causes(pages, ['difference', 'untested'])
  await open(page, pages)
  await expect.poll(() => alertKinds(page), soon).toEqual(['difference', 'untested'])
  for (const kind of ['difference', 'untested'] as const) await expect(main(page, kind)).toHaveText('Tell the person who looks after it')
  await expectNoSeriousViolations(page)
  await main(page, 'untested').dblclick()
  await expect(alertCard(page, 'untested')).toContainText('You told Olivia Owner', soon)
  await again(page, pages)
  await expect(alertCard(page, 'untested')).toContainText('You told Olivia Owner', soon)
  await expect(alertCard(page, 'untested').locator('[data-alert-tell]')).toHaveCount(0)

  await owner.setViewportSize({ width: 1440, height: 900 })
  await openInbox(owner, team)
  const item = owner.locator('[data-inbox-item]').filter({ hasText: en('web.notifications.types.specs.alert.told.title') })
  await expect(item).toHaveCount(1, { timeout: 30_000 })
  await expect(item).toContainText('Victor Viewer')
  await item.locator('[data-inbox-link]').click()
  await expect(owner).toHaveURL(/alert=untested/)
  // the card of the link comes first, before the heavier one
  await expect.poll(() => alertKinds(owner), soon).toEqual(['untested', 'difference'])
  await expect(alertCard(owner, 'untested')).toBeInViewport()
  await expect(main(owner, 'untested')).toHaveText('Draft the tests')
})

test('nobody outside learns that it exists: another organisation, and somebody without the project, through the API', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }])
  const pages = await alertPages(team, { [EDDIE]: 'editor' })
  await causes(pages, ['difference'], EDDIE)
  const path = (documentId: string) => `/api/v1/orgs/${team.orgId}/documents/${documentId}/alerts`
  const { request: outside } = await signedInRequestContext(OUTSIDE)
  try {
    const [real, none] = [await outside.get(path(pages.documents.requirements)), await outside.get(path(crypto.randomUUID()))]
    expect([real.status(), none.status()]).toEqual([404, 404])
    expect((await real.text()).includes('basket')).toBe(false)
    const put = await outside.put(`${path(pages.documents.requirements)}/difference`, { data: { answer: 'not_a_problem' } })
    expect(put.status()).toBeGreaterThanOrEqual(403)
  } finally {
    await outside.dispose()
  }
  const refused = await clientOf(team, team.people[MIA]!).call('specs.alerts.get', { params: { orgId: team.orgId, documentId: pages.documents.requirements } }).then(() => null, (error: { code?: string }) => error.code)
  expect(refused).toBe('not_found')
  const { page } = team.people[EDDIE]!
  await open(page, pages)
  await expect.poll(() => alertKinds(page), soon).toEqual(['difference'])
})

test('the home names a page that is not finished: one press opens it with its card first; what the link was about is settled', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const pages = await alertPages(team, {})
  const { page } = team.owner
  await causes(pages, ['untested'])
  await openShown(page, team, specsPaths.project(team.orgSlug, pages.key), page.locator('[data-wait-kind="page_alert"]').first())
  const waits = page.locator('[data-wait-kind="page_alert"]')
  await expect(waits).toHaveCount(1)
  await expect(waits).toContainText('Saved basket')
  await waits.locator('[data-wait-go]').click()
  await expect(alertCard(page, 'untested')).toBeInViewport({ timeout: 20_000 })
  expect(new URL(page.url()).searchParams.get('alert')).toBe('untested')

  await open(page, pages, { query: '?alert=contradiction' })
  await expect(line(page, 'page-alert-gone')).toContainText(a('settled'))
  await line(page, 'page-alert-gone').getByRole('button').click()
  await expect(line(page, 'page-alert-gone')).toHaveCount(0)
  await expect.poll(() => alertKinds(page)).toEqual(['untested'])
})

test('it cannot be read: the page and the chat work, one line says so and nothing says that all is well; a press that fails stays on its card', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const pages = await alertPages(team, { [EDDIE]: 'editor' })
  const { page } = team.people[EDDIE]!
  // the browser's own word for the answers that fail here
  team.people[EDDIE]!.consoleGuard.allow(/status of 503/)
  team.people[EDDIE]!.consoleGuard.allow(/ERR_CONNECTION_RESET/)
  await causes(pages, ['difference', 'untested'], EDDIE)
  const failure = { status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'x', requestId: 'r', retryable: true } }) }
  await page.route(ALERTS, (route) => route.fulfill(failure))
  await openShown(page, team, pages.url(), editorArea(page))
  await expect(line(page, 'page-alerts-unread')).toContainText(a('notRead'), { timeout: 40_000 })
  await expect(alertCard(page)).toHaveCount(0)
  await expect(askBox(page)).toBeEditable()
  await expectNoSeriousViolations(page)
  await page.unroute(ALERTS)
  await line(page, 'page-alerts-unread').getByRole('button').click()
  await expect.poll(() => alertKinds(page), soon).toEqual(['difference', 'untested'])
  await expect(line(page, 'page-alerts-unread')).toHaveCount(0)

  // an answer that is refused, and one that never comes back: the card stays and says so, and the next press works
  await page.route(ALERTS, (route) => (route.request().method() === 'PUT' ? route.fulfill(failure) : route.fallback()))
  await putAside(page, 'untested', 'later')
  await expect(alertCard(page, 'untested').locator('[data-alert-problem]')).toContainText(a('notSaved'), { timeout: 30_000 })
  await expect(notNow(page, 'untested')).toBeEnabled()
  await page.unroute(ALERTS)
  await page.route(ALERTS, async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback()
    await route.fetch()
    await route.abort('connectionreset')
  })
  await putAside(page, 'untested', 'later')
  await expect.poll(async () => (await alertCard(page, 'untested').count()) === 0 || (await alertCard(page, 'untested').locator('[data-alert-problem]').count()) === 1, { timeout: 30_000 }).toBe(true)
  await page.unroute(ALERTS)
  await again(page, pages)
  // it was stored, once
  await expect.poll(() => alertKinds(page), soon).toEqual(['difference'])

  // what failed was about a flag that is settled by now: the next flag begins without those words (#2231)
  const [flag] = await flags(pages, ['say so'])
  await expect(alertCard(page, 'flags')).toBeVisible(soon)
  await page.route(ALERTS, (route) => (route.request().method() === 'PUT' ? route.fulfill(failure) : route.fallback()))
  await putAside(page, 'flags', 'later')
  await expect(alertCard(page, 'flags').locator('[data-alert-problem]')).toContainText(a('notSaved'), { timeout: 30_000 })
  await page.unroute(ALERTS)
  await settle(pages, flag!)
  await expect(alertCard(page, 'flags')).toHaveCount(0, soon)
  await flags(pages, ['nobody opened a basket'])
  await expect(alertCard(page, 'flags')).toBeVisible(soon)
  await expect(alertCard(page, 'flags').locator('[data-alert-problem]')).toHaveCount(0)
  await showTab(page, 'history')
  await expect(putAsideList(page)).toHaveAttribute('data-put-aside', '1')
})

test('every answer takes 3 seconds: the button shows that it waits, and pressing twice does it once; the thing goes while its card is open', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: VICTOR, orgRole: 'viewer' }])
  const pages = await alertPages(team, { [EDDIE]: 'editor', [VICTOR]: 'viewer' })
  const { page } = team.people[EDDIE]!
  await causes(pages, ['untested'], EDDIE)
  const [flag] = await flags(pages, ['say so'])
  let puts = 0
  await page.route(ALERTS, async (route) => {
    if (route.request().method() === 'PUT') puts += 1
    await new Promise((done) => setTimeout(done, 3_000))
    await route.fallback().catch(() => {})
  })
  await openShown(page, team, pages.url(), editorArea(page))
  // meanwhile the page says nothing about it, neither that something is open nor that nothing is
  await expect(page.locator('[data-document-alerts]')).toHaveCount(0)
  await expect.poll(() => alertKinds(page), soon).toEqual(['flags', 'untested'])
  await putAside(page, 'untested', 'later')
  await expect(notNow(page, 'untested')).toHaveAttribute('aria-busy', 'true')
  await expect(notNow(page, 'untested')).toBeDisabled()
  await notNow(page, 'untested').click({ force: true })
  await expect(page.locator('[data-piece-choices]')).toHaveCount(0)
  await expect.poll(() => alertKinds(page), soon).toEqual(['flags'])
  expect(puts).toBe(1)
  // the focus went on with the card
  await expect(page.locator(':focus')).toHaveCount(1)

  // settled by somebody else while its list of reasons is open: the press is no error, and the card is gone
  await notNow(page, 'flags').click()
  await expect(reason(page, 'later')).toBeVisible()
  await settle(pages, flag!)
  await reason(page, 'later').click({ timeout: 5_000 }).catch(() => {})
  await expect(alertCard(page)).toHaveCount(0, { timeout: 25_000 })
  await expect(page.locator('[data-alert-problem]')).toHaveCount(0)
})

test('while the agent works the cards are one line that a press opens; when it is done they are back', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(180_000)
  const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const pages = await alertPages(team, { [EDDIE]: 'editor' }, { model })
  const { page } = team.people[EDDIE]!
  await causes(pages, ['untested', 'source_changed'], EDDIE)
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, pages)
  await expect.poll(() => alertKinds(page), soon).toEqual(['untested', 'source_changed'])
  const box = askBox(page)
  await box.fill('How long is a basket kept?')
  await page.keyboard.press('ControlOrMeta+Enter')
  const folded = page.locator('[data-document-alerts-folded]')
  await expect(folded).toHaveText(en('specs.frame.foldedAlerts_other', { count: 2 }), soon)
  await expect(alertCard(page)).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await folded.click()
  await expect.poll(() => alertKinds(page)).toEqual(['untested', 'source_changed'])
  const { items } = await clientOf(team, team.people[EDDIE]!).call('specs.agentChats.list', { params: { orgId: team.orgId, projectId: pages.projectId }, query: { archived: 'exclude' } })
  await finishWith(items[0]!.id, 'For 90 days.', {})
  await expect(page.locator('[data-agent-drawer]')).toContainText('For 90 days.', soon)
  await expect.poll(() => alertKinds(page), soon).toEqual(['untested', 'source_changed'])
  await expect(folded).toHaveCount(0)
})

test('by keyboard alone, and said once to a screen reader: the focus goes on to the next card, and at last to the tab', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const pages = await alertPages(team, { [EDDIE]: 'editor' })
  const { page } = team.people[EDDIE]!
  await open(page, pages)
  // what a screen reader hears of new cards: whatever comes into the place that is read out politely
  await page.evaluate(() => {
    const heard: string[] = []
    ;(window as unknown as { heard: string[] }).heard = heard
    new MutationObserver((changes) => {
      for (const { target } of changes) {
        const text = (target instanceof Element ? target : target.parentElement)?.closest('[data-alerts-said]')?.textContent?.trim()
        if (text && heard.at(-1) !== text) heard.push(text)
      }
    }).observe(document.body, { subtree: true, childList: true, characterData: true })
  })
  const heard = () => page.evaluate(() => (window as unknown as { heard: string[] }).heard)
  await flags(pages, ['say so'])
  await expect.poll(() => alertKinds(page), soon).toEqual(['flags'])
  await expect.poll(async () => (await heard()).length, soon).toBe(1)
  expect((await heard())[0]).toContain('1 open flag on this page')
  await causes(pages, ['untested'], EDDIE)
  await flags(pages, ['nobody opened a basket'])
  await expect.poll(() => alertKinds(page), soon).toEqual(['flags', 'untested'])

  await notNow(page, 'flags').focus()
  await page.keyboard.press('Enter')
  await expect(reason(page, 'later')).toBeFocused()
  // the menu moves the focus a moment after the key: a second press before that would count for the same line
  for (const next of ['not_a_problem', 'not_my_part'] as const) {
    await page.keyboard.press('ArrowDown')
    await expect(reason(page, next)).toBeFocused()
  }
  await page.keyboard.press('Enter')
  await expect.poll(() => alertKinds(page), soon).toEqual(['untested'])
  await expect(main(page, 'untested')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(notNow(page, 'untested')).toBeFocused()
  await page.keyboard.press('Space')
  await expect(reason(page, 'later')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(alertCard(page)).toHaveCount(0, soon)
  await expect(page.locator('[data-frame-tab="agent"]')).toBeFocused()
})

test('light and dark, 1440 to 320 pixels, 200 % zoom: nothing is cut, nothing moves sideways, and every button can be hit with a thumb', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const pages = await alertPages(team, { [EDDIE]: 'editor' })
  const { page } = team.people[EDDIE]!
  await causes(pages, ['difference', 'contradiction', 'untested', 'source_changed'], EDDIE)
  await flags(pages, ['say so'])
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, pages)
  await closeMessages(page)
  await expect.poll(() => allKinds(page), soon).toHaveLength(5)
  /** What of the cards is outside of the panel or cut off. */
  const cut = () => page.locator('[data-document-alerts]').evaluate((section) => {
    const room = section.getBoundingClientRect()
    return [...section.querySelectorAll<HTMLElement>('button, a, [data-alert-card], [data-alert-card] *')]
      .filter((one) => { const r = one.getBoundingClientRect(); return r.width > 0 && !one.closest('.sr-only') && (r.left < room.left - 1 || r.right > room.right + 1 || one.scrollWidth > one.clientWidth + 1 && getComputedStyle(one).overflowX === 'hidden') })
      .map((one) => one.textContent?.trim().slice(0, 40))
  })
  for (const width of [1440, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await expect(alertCard(page, 'difference')).toBeInViewport()
      expect(await cut(), `${width}, ${colorScheme}`).toEqual([])
      await expectNoSeriousViolations(page)
    }
    expect(await sideways(page), `${width}`).toEqual([])
  }
  await page.emulateMedia({ colorScheme: 'light' })
  // 1280 at 200 % is 640; then the phones, where the panel lies over the text
  for (const width of [640, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await showTab(page, 'agent')
    await expect(alertCard(page, 'difference')).toBeInViewport()
    expect(await cut(), `${width}`).toEqual([])
    expect(await sideways(page), `${width}`).toEqual([])
    if (width < 640) expect(await page.locator('[data-document-alerts]').locator('button, a').evaluateAll((all) => all.filter((one) => one.getBoundingClientRect().height < 44).map((one) => one.textContent?.trim())), `${width}`).toEqual([])
    await notNow(page, 'difference').click()
    await expect(reason(page, 'not_my_part')).toBeInViewport()
    await page.keyboard.press('Escape')
    await page.locator('[data-frame-close-panel]').click()
  }
})
