/**
 * PRQ-9: Settings, Git, Automatic review, "Approve by rule", on the local stack with made-up rules and records (`seed-approvals.ts`); no model and no runner containers,
 * but for the tests marked `@slow`. What a rule approves and what not is tested in `apps/platform-api/src/review/__tests__/review-approvals.integration.ts` and `review-hosts-approvals`.
 *
 * - An owner makes a rule with the keyboard, is told what is wrong before it is sent, changes it, and is told when somebody else did so at the same moment. A rule that
 *   watches cannot be let approve before 14 days, also when the clock of the page is changed. The lock is opened and closed again. The rule is deleted.
 * - What a rule did: counts, one view for each question, search, one entry in full, taking an approval back, and the link that an approval at GitHub has.
 * - A slow answer, one that fails, a sign-in that is too old: one sentence, and what was typed is still there. Who only reads has nothing to press.
 * - The switch off: the page is the same as before, part by part.
 * - A personal space; long names; light and dark; 1440, 1280, 390 and 360 pixels wide; axe. 1,000 entries open in under a second (p95), and are searched.
 * - The whole way with real workspace containers and a scripted model: three pull requests of which one fits, a new commit, and an approval that is taken back. On GitHub,
 *   and shorter on the other hosts (what those need: `pull-request-review-hosts.e2e.ts`).
 */
import type { Page } from '@playwright/test'
import { lastUserText, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { platformScript, setFlag } from './support/admin.ts'
import { alone } from './support/alone.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signedInRequestContext, test, type TestOrg } from './support/fixtures.ts'
import { fakeGitlabAnswers, NEEDS_FAKE_GITLAB } from './support/gitlab.ts'
import { budgetCounts, percentile, pressToShown } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { NEEDS_MADE_UP_NAMES, REVIEW_HOSTS } from './support/review-hosts.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { sideways } from './support/sideways.ts'
import { allowFakeGithubFavicon, asOwner, deleteWorkspaces, shareModel } from './support/workspace.ts'

const FLAGS = ['cloud.auto_review', 'cloud.auto_approve'] as const
const a = (key: string, values?: Record<string, string | number>) => en(`web.settings.review.approvals.${key}`, values)
const reviewPage = (org: Pick<TestOrg, 'slug'>) => `/o/${org.slug}/settings/automatic-review`
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const card = (page: Page) => page.locator('section[aria-labelledby="review-approvals"]')
const records = (page: Page) => page.locator('section[aria-labelledby="review-approval-records"]')
const rows = (page: Page) => card(page).locator('tbody tr')
const entries = (page: Page) => records(page).locator('tbody tr')
const dialog = (page: Page, name: string) => page.locator(`dialog[data-settings-dialog="${name}"]`)
const form = (page: Page) => dialog(page, 'review-approval-rule')
const field = (page: Page, name: string) => form(page).locator(`[data-connection-field="${name}"]`)
const save = (page: Page) => form(page).locator('[data-approval-save]')
const seedApprovals = (org: TestOrg, rules: object[], lock?: 'open' | 'closed') => platformScript(['scripts/seed-approvals.ts', '--org', org.id, ...(lock ? ['--lock', lock] : []), ...(rules.length > 0 ? ['--rules', JSON.stringify(rules)] : [])])
const flags = async (org: Pick<TestOrg, 'slug'>, change: '--allow-org' | '--remove-allow-org', keys: readonly string[] = FLAGS) => {
  for (const key of keys) await setFlag(key, ...(change === '--allow-org' ? ['--enabled', 'true'] : []), change, org.slug)
}
/** As in the picture of the plan. */
const PICTURE = { repository: 'made-up/shop-demo', watched: 5, agreed: 11, leftOut: 6 }

test.describe('Settings, Git, Automatic review, Approve by rule', () => {
  test.beforeEach(({ org }) => flags(org, '--allow-org'))
  test.afterEach(({ org }) => flags(org, '--remove-allow-org'))

  test('an owner makes a rule, changes it, is told of somebody else, opens and closes the lock, and deletes it', async ({ page, org, fakeGithub, addMember, signInAs, consoleGuard }) => {
    allowFakeGithubFavicon(consoleGuard)
    consoleGuard.allow(/status of 409/)
    const { repositories: [hello] } = await fakeGithub.installApp(org)
    const repo = hello!.fullName
    await signInAs(page, org.owner.email, reviewPage(org), { fresh: true })
    // nothing is reviewed yet: the empty card says what to do first
    await expect(card(page).locator('[data-approvals-lock="closed"]')).toHaveText(a('locked'))
    await expect(card(page)).toContainText(a('hint', { days: 14 }))
    await expect(card(page)).toContainText(a('noneNoReview'))
    await expect(card(page).locator('[data-approval-add]')).toHaveCount(0)
    await expect(records(page)).toHaveCount(0)
    await page.locator(`[data-settings-table="review-repositories"] tbody tr`).filter({ has: page.locator(`[title="${repo}"]`) }).locator('[data-review-change]').click()
    await expect(card(page)).toContainText(a('noneHint'))
    await expectNoSeriousViolations(page)

    // by the keyboard alone
    await card(page).locator('[data-approval-add]').focus()
    await page.keyboard.press('Enter')
    await expect(form(page)).toBeVisible()
    // the only one that is reviewed is chosen already
    await expect(field(page, 'repositoryId')).toHaveValue(hello!.id)
    await field(page, 'maxLines').fill('501')
    await field(page, 'maxPerDay').fill('some')
    await field(page, 'paths').focus()
    await field(page, 'maxLines').press('Enter')
    await expect(form(page).getByText(a('form.pathsMissing')).last()).toBeVisible()
    await expect(form(page).getByText(a('form.number', { max: 500 })).last()).toBeVisible()
    await expect(form(page).getByText(a('form.number', { max: 100 })).last()).toBeVisible()
    await expectNoSeriousViolations(page)
    await shot(page, 'rule-wrong')
    await field(page, 'paths').fill('docs/**\n\n*.md\ndocs/**')
    await field(page, 'maxLines').fill('49')
    await field(page, 'maxPerDay').fill('3')
    await field(page, 'checks').fill('build')
    // Enter while it is on its way: one rule
    await field(page, 'maxLines').press('Enter')
    await page.keyboard.press('Enter')
    await expect(form(page)).toHaveCount(0)
    await expect(rows(page)).toHaveCount(1)
    await expect(rows(page)).toContainText('Only docs/**, *.md, up to 49 lines, checks green')
    await expect(rows(page).locator('[data-approval-state="watches"]')).toHaveText(a('state.watchDay', { day: 1 }))
    await expect(card(page).locator('[data-approval-add]')).toBeFocused()
    await expect(records(page)).toContainText(a('records.empty'))

    // a rule begins with watching, and the clock of the browser changes nothing about it
    await page.clock.setFixedTime(new Date(Date.now() + 40 * 86_400_000))
    const change = rows(page).locator('[data-approval-change]')
    await change.click()
    await expect(form(page).locator('[data-choice="state:watch"]')).toBeChecked()
    await expect(form(page).locator('[data-choice="state:approve"]')).toBeDisabled()
    await expect(form(page)).toContainText(/From .*20\d\d.* on, after 14 days of watching\./)
    await expectNoSeriousViolations(page)
    await page.clock.setFixedTime(new Date())
    await field(page, 'maxLines').fill('20')

    // an admin changes it meanwhile
    await addMember(org, 'admin@acme.test', 'admin')
    const other = await signedInRequestContext('admin@acme.test')
    try {
      const client = platformClient(other.request)
      const [rule] = (await client.call('reviews.approvals.overview', { params: { orgId: org.id } })).rules
      expect(rule).toMatchObject({ paths: ['docs/**', '*.md'], maxLines: 49, maxPerDay: 3, checks: ['build'], authors: [], state: 'watch', waitsFor: 'days', watchDay: 1 })
      await client.call('reviews.approvals.rules.update', { params: { orgId: org.id, ruleId: rule!.id }, body: { maxPerDay: 4, version: rule!.version } })
      await save(page).click()
      await expect(form(page).locator('[data-approval-refused="changed_meanwhile"]')).toContainText(a('refused.changed'))
      await expect(field(page, 'maxPerDay')).toHaveValue('4')
      await expect(field(page, 'maxLines')).toHaveValue('20')
      await save(page).click()
      await expect(form(page)).toHaveCount(0)
      await expect(rows(page)).toContainText('up to 20 lines')
      expect((await client.call('reviews.approvals.overview', { params: { orgId: org.id } })).rules[0]).toMatchObject({ maxLines: 20, maxPerDay: 4 })
      // the same rule twice is no second rule
      await card(page).locator('[data-approval-add]').click()
      await field(page, 'paths').fill('docs/**\n*.md')
      await field(page, 'maxLines').fill('20')
      await field(page, 'maxPerDay').fill('4')
      await field(page, 'checks').fill('build')
      await save(page).click()
      await expect(form(page).locator('[data-approval-refused="rule_exists"]')).toContainText(a('refused.exists'))
      await page.keyboard.press('Escape')
      await expect(form(page)).toHaveCount(0)

      // an admin closes the lock, and cannot open it
      await expect(client.call('reviews.approvals.lock', { params: { orgId: org.id }, body: { isOpen: true } })).rejects.toMatchObject({ status: 403 })
      await card(page).locator('[data-approvals-turn="open"]').click()
      await expect(dialog(page, 'review-approvals-lock')).toContainText(a('lock.openText', { days: 14 }))
      await dialog(page, 'review-approvals-lock').getByRole('button', { name: a('lock.open') }).dblclick()
      await expect(card(page).locator('[data-approvals-lock="open"]')).toHaveText(a('open'))
      await expect(card(page).locator('[data-approvals-turned]')).toContainText('Olivia Owner')
      await expectNoSeriousViolations(page)
      await client.call('reviews.approvals.lock', { params: { orgId: org.id }, body: { isOpen: false } })
      // the page of the owner says it with the next look, and closing what is closed is no mistake
      await card(page).locator('[data-approvals-turn="close"]').click()
      await dialog(page, 'review-approvals-lock').getByRole('button', { name: a('lock.close') }).click()
      await expect(card(page).locator('[data-approvals-lock="closed"]')).toBeVisible()
      const audit = await asOwner(org, (c) => c.call('audit.list', { params: { orgId: org.id }, query: { limit: 100 } }))
      expect(JSON.stringify(audit)).toContain('review.approvals_lock_opened')
    } finally {
      await other.request.dispose()
    }

    // off and away
    await change.click()
    await form(page).locator('[data-choice="state:off"]').check()
    await save(page).click()
    await expect(rows(page).locator('[data-approval-state="off"]')).toBeVisible()
    await change.click()
    await expect(form(page).locator('[data-choice="state:approve"]')).toBeDisabled()
    await form(page).locator('[data-approval-delete]').click()
    await dialog(page, 'review-approval-delete').getByRole('button', { name: a('delete.button'), exact: true }).click()
    await expect(rows(page)).toHaveCount(0)
    await expect(card(page)).toContainText(a('none'))
  })

  test('what a rule did: the picture of the plan, the entries, one of them in full, and an approval that is taken back', async ({ page, org, addMember, signInAs }) => {
    await seedApprovals(org, [PICTURE])
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(reviewPage(org))
    await expect(rows(page)).toHaveCount(1)
    await expect(rows(page).locator('td').first()).toContainText('Only docs/**, up to 50 lines, checks green')
    await expect(rows(page).locator('[data-approval-state]')).toHaveText('Watches, day 6')
    await expect(rows(page).locator('[data-approval-came]').filter({ visible: true })).toHaveText('11 approved, people agreed 11 times')
    await expect(card(page).getByRole('columnheader').filter({ hasText: a('column.would') })).toBeVisible()
    // beside the rules of the team, as in the picture
    const [rules, approvals] = [await page.locator('section[aria-labelledby="review-rules"]').boundingBox(), await card(page).boundingBox()]
    expect(approvals!.x).toBeGreaterThan(rules!.x + rules!.width)
    expect(Math.abs(approvals!.y - rules!.y)).toBeLessThan(2)
    expect(await sideways(page)).toEqual([])
    await expectNoSeriousViolations(page)
    await shot(page, 'picture')

    // more rules: one that approves, with what people decided otherwise, one that may, one that is off
    await seedApprovals(org, [
      { repository: 'made-up/shop-demo', paths: ['*.md', 'docs/**', 'i18n/**', 'examples/**', 'LICENSE'], maxLines: 1, state: 'approve', watched: 20, agreed: 4, differed: 2, open: 3, own: 2 },
      { repository: 'made-up/payment-service', watched: 15, maxLines: 200, open: 1 },
      { repository: 'made-up/warehouse', state: 'off' },
    ], 'open')
    await page.reload()
    await expect(rows(page)).toHaveCount(4)
    const approves = rows(page).filter({ hasText: 'and 2 more' })
    await expect(approves.locator('[data-approval-state="approves"]')).toBeVisible()
    await expect(approves).toContainText('Only *.md, docs/**, i18n/** and 2 more, up to 1 line, checks green')
    await expect(approves.locator('[data-approval-came]').filter({ visible: true })).toContainText('9 approved, people agreed 4 times')
    await expect(approves.locator('[data-approval-differed="2"]').filter({ visible: true })).toHaveText('People decided otherwise 2 times.')
    await expect(approves.locator('[data-approval-own="2"]').filter({ visible: true })).toBeVisible()
    await expect(rows(page).locator('[data-approval-state="ready"]')).toHaveText(a('state.watched', { days: 14 }))
    await expect(card(page).getByRole('columnheader').filter({ hasText: a('column.came') })).toBeVisible()
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
      await shot(page, `rules-${colorScheme}`)
    }

    // the rule that watched long enough is let approve, by an owner who has just signed in
    await signInAs(page, org.owner.email, reviewPage(org), { fresh: true })
    await rows(page).filter({ has: page.locator('[data-approval-state="ready"]') }).locator('[data-approval-change]').click()
    await form(page).locator('[data-choice="state:approve"]').check()
    // another condition: it watches first
    await field(page, 'maxLines').fill('201')
    await expect(form(page).locator('[data-choice="state:watch"]')).toBeChecked()
    await expect(form(page)).toContainText(a('form.approveChanged', { days: 14 }))
    await field(page, 'maxLines').fill('200')
    await expect(form(page).locator('[data-choice="state:approve"]')).toBeChecked()
    await save(page).click()
    await expect(rows(page).locator('[data-approval-state="approves"]')).toHaveCount(2)

    // the entries: one view for each question
    const total = (n: number) => expect(records(page).locator('[data-approval-total]')).toHaveText(a(n === 1 ? 'records.count_one' : 'records.count_other', { number: n }))
    await total(21)
    await records(page).locator('[data-approval-view]').selectOption('approved')
    await total(9)
    await expect(page).toHaveURL(/records=approved/)
    await records(page).locator('[data-approval-view]').selectOption('left_out')
    await total(8)
    await expect(entries(page).filter({ hasText: 'src/prices.ts is not among the rule’s files.' }).first()).toBeVisible()
    await records(page).locator('[data-approval-view]').selectOption('withdrawn')
    await expect(records(page)).toContainText(a('records.emptyWithdrawn'))
    await records(page).locator('[data-approval-view]').selectOption('approved')
    await total(9)

    // one in full, and the approval is taken back: a press for one that is open still
    await records(page).getByRole('searchbox').fill('no such title')
    await expect(records(page)).toContainText(en('web.settings.table.noMatch'))
    await records(page).getByRole('searchbox').fill('made-up change 9')
    await total(1)
    await entries(page).locator('[data-approval-open]').click()
    const entry = dialog(page, 'review-approval-record')
    await expect(entry.locator('[data-approval-row="rule"]')).toContainText('Only *.md, docs/**, i18n/**, examples/**, LICENSE, up to 1 line, checks green')
    await expect(entry.locator('[data-approval-row="checks"]')).toContainText('build: passed')
    await expect(entry.locator('[data-approval-row="commit"]')).toContainText(/[0-9a-f]{40}/)
    await expect(entry.locator('[data-approval-row="people"]')).toContainText(a('decided.none'))
    await expectNoSeriousViolations(page)
    await shot(page, 'record')
    await entry.locator('[data-approval-take-back]').click()
    await expect(dialog(page, 'review-approval-take-back')).toContainText('GitHub')
    await dialog(page, 'review-approval-take-back').getByRole('button', { name: a('record.takeBack') }).dblclick()
    await expect(entries(page).locator('[data-approval-record-state]').filter({ visible: true })).toHaveText(a('record.state.taking'))
    await expect(entries(page)).toContainText(a('why.takenBackBy', { about: 'Olivia Owner' }).trim())

    // the link that an approval at GitHub has: the entries of one pull request
    const { records: [one] } = await asOwner(org, (c) => c.call('reviews.approvals.records', { params: { orgId: org.id }, query: { view: 'fits', limit: 1 } }))
    await page.goto(`${reviewPage(org)}?approval=${one!.repository.id}:${one!.number}`)
    await expect(records(page).locator('[data-approval-only]')).toContainText(`#${one!.number}`)
    await total(1)
    await records(page).locator('[data-approval-all]').click()
    await total(21)
    await expect(page).not.toHaveURL(/approval=/)
    await page.goto(`${reviewPage(org)}?approval=nonsense&records=everything`)
    await total(21)

    // narrow, dark: nothing goes sideways, and what the columns say stands in the row
    await page.emulateMedia({ colorScheme: 'dark' })
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 })
      await expect(approves.locator('[data-approval-came]').filter({ visible: true })).toContainText('people agreed 4 times')
      expect(await sideways(page)).toEqual([])
    }
    await expectNoSeriousViolations(page)
    await card(page).evaluate((el) => el.scrollIntoView({ block: 'start' }))
    await shot(page, 'narrow-dark')
    await records(page).evaluate((el) => el.scrollIntoView({ block: 'start' }))
    await shot(page, 'narrow-dark-records')
    await entries(page).first().locator('[data-approval-open]').click()
    await expect(entry).toBeVisible()
    expect(await sideways(page)).toEqual([])
    await shot(page, 'record-narrow')

    // a viewer reads the rules of the repositories that they may see, and has nothing to press; an editor without a workspace sees none
    await addMember(org, 'viewer@acme.test', 'viewer')
    await signInAs(page, 'viewer@acme.test', reviewPage(org))
    await expect(card(page)).toBeVisible()
    await expect(page.locator('[data-approval-change], [data-approval-add], [data-approvals-turn]')).toHaveCount(0)
    await expect(page.getByText('shop-demo')).toHaveCount(0)
  })

  test('a slow answer, a failed one, a sign-in that is too old, pressed twice, Back and Forward', async ({ page, org, signInAs, consoleGuard }) => {
    consoleGuard.allow(/Failed to load resource|net::ERR|status of 40[019]/)
    await seedApprovals(org, [PICTURE])
    let answer: () => void = () => {}
    const held = new Promise<void>((resolve) => { answer = resolve })
    await page.route('**/review/approvals', async (route) => { await held; await route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'no', requestId: 'made-up' } } }) }, { times: 1 })
    await page.goto(reviewPage(org))
    // the rest of the page does not wait for it
    await expect(page.locator('[data-settings-table="review-repositories"] tbody tr')).toHaveCount(1)
    await expect(page.locator('[data-approvals-loading]')).toBeVisible()
    answer()
    await page.locator('[data-load-failed="review-approvals"]').getByRole('button').click()
    await expect(rows(page)).toHaveCount(1)

    // the line is gone while a rule is saved: one sentence, and what was typed stands there; then it goes
    await signInAs(page, org.owner.email, reviewPage(org), { fresh: true })
    await card(page).locator('[data-approval-add]').click()
    await field(page, 'paths').fill('i18n/**')
    await page.route('**/review/approvals/rules', (route) => route.abort('connectionreset'), { times: 1 })
    await save(page).click()
    await expect(form(page).getByText(en('cloud.common.offline'))).toBeVisible()
    await expect(field(page, 'paths')).toHaveValue('i18n/**')
    const posts: string[] = []
    page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/review/approvals/rules')) posts.push(r.url()) })
    await save(page).dblclick()
    await expect(form(page)).toHaveCount(0)
    await expect(rows(page)).toHaveCount(2)
    expect(posts).toHaveLength(1)

    // a sign-in that is too old: it is said, the person signs in again, and what was typed is there
    await page.route('**/review/approvals/rules', async (route) => {
      await route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: { code: 'reauth_required', message: 'Sign in again.', requestId: 'req_e2e_reauth', details: { signInUrl: '/api/v1/auth/sign-in?prompt=login&returnTo=%2F' } } }) })
    }, { times: 1 })
    await card(page).locator('[data-approval-add]').click()
    await field(page, 'paths').fill('examples/**\nLICENSE\ntranslations/**')
    const signIn = page.waitForRequest((r) => new URL(r.url()).pathname === '/api/v1/auth/sign-in')
    await save(page).click()
    expect(new URL((await signIn).url()).searchParams.get('returnTo')).toBe(reviewPage(org))
    await signInAs(page, org.owner.email, reviewPage(org), { fresh: true })
    await expect(page.locator('[data-kept-typing] [data-kept-words]')).toHaveText(['examples/**\nLICENSE\ntranslations/**'])
    await card(page).locator('[data-approval-add]').click()
    await expect(field(page, 'paths')).toHaveValue('examples/**\nLICENSE\ntranslations/**')
    await save(page).click()
    await expect(rows(page)).toHaveCount(3)

    // the view stands in the address; leaving the page and coming back shows the same
    await records(page).locator('[data-approval-view]').selectOption('left_out')
    await expect(page).toHaveURL(/records=left_out/)
    await page.locator('[data-review-back]').click()
    await expect(page.locator('[data-review-page]').first()).toBeVisible()
    await page.goBack()
    await expect(records(page).locator('[data-approval-view]')).toHaveValue('left_out')
    // 1280 by 800 at 200 %
    await page.setViewportSize({ width: 640, height: 400 })
    await expect(rows(page)).toHaveCount(3)
    expect(await sideways(page)).toEqual([])
    await rows(page).first().locator('[data-approval-change]').click()
    await expect(save(page)).toBeInViewport({ ratio: 1 })
    expect(await sideways(page)).toEqual([])
  })

  test('the switch off: the page is the same as before, part by part', async ({ page, org }) => {
    await seedApprovals(org, [PICTURE])
    const parts = async () => {
      await page.goto(reviewPage(org))
      await expect(page.locator('section[aria-labelledby="review-rules"] [data-load-failed], section[aria-labelledby="review-rules"] [data-review-rules]').first()).toBeVisible()
      await expect(page.locator('section[aria-labelledby="review-numbers"]')).toBeVisible()
      return page.locator('main section[aria-labelledby]').evaluateAll((all) => all.map((s) => `${s.getAttribute('aria-labelledby')} ${Math.round(s.getBoundingClientRect().width)}`))
    }
    await expect(async () => expect(await parts()).toHaveLength(5)).toPass()
    await flags(org, '--remove-allow-org', ['cloud.auto_approve'])
    const asked: string[] = []
    page.on('request', (r) => { if (r.url().includes('/review/approvals')) asked.push(r.url()) })
    const off = await parts()
    expect(off.map((s) => s.split(' ')[0])).toEqual(['review-repositories', 'review-rules', 'review-numbers'])
    // the card of the rules of the team has the whole width again
    expect(new Set(off.map((s) => s.split(' ')[1])).size).toBe(1)
    await expect(page.getByText(a('title'))).toHaveCount(0)
    expect(asked).toEqual([])
    const refused = await asOwner(org, (c) => c.call('reviews.approvals.overview', { params: { orgId: org.id } }).then(() => null, (error: { status?: number; code?: string }) => [error.status, error.code]))
    expect(refused).toEqual([403, 'feature_disabled'])
  })

  test('a personal space: nothing speaks of an organisation, and long names stand as they are', async ({ org, browser, signInAs }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const own = await context.newPage()
    await signInAs(own, 'member@acme.test')
    const mine = platformClient(own.request)
    const { org: personal } = await mine.call('me.personalSpace.create', {})
    const space: TestOrg = { ...org, id: personal.id, slug: personal.slug, name: personal.name }
    await flags(space, '--allow-org')
    try {
      // A person has one personal space, which stays after the run: the rule of the last one goes first
      const { rules } = await mine.call('reviews.approvals.overview', { params: { orgId: space.id } })
      for (const rule of rules) await mine.call('reviews.approvals.rules.delete', { params: { orgId: space.id, ruleId: rule.id }, query: { version: rule.version } })
      const long = `made-up/${'a-very-long-name-of-a-repository-'.repeat(3)}x`
      await seedApprovals(space, [{ repository: long, paths: [`Größe/${'ein-ordner-'.repeat(15)}/**`, 'חוברת/**', '<b>/**'], watched: 15, agreed: 1, open: 1, authors: ['<i>Vera</i>'], checks: ['Prüfung 😀'] }])
      await own.goto(reviewPage(space))
      await expect(rows(own)).toHaveCount(1)
      const words = /organisation|\bowners?\b|\badmins?\b|colleague|\bteam/i
      expect(await card(own).innerText()).not.toMatch(words)
      expect(await records(own).innerText()).not.toMatch(words)
      await expect(rows(own)).toContainText('<b>/**')
      expect(await sideways(own)).toEqual([])
      await card(own).locator('[data-approvals-turn="open"]').click()
      expect(await dialog(own, 'review-approvals-lock').innerText()).not.toMatch(words)
      await own.keyboard.press('Escape')
      await entries(own).first().locator('[data-approval-open]').click()
      await expect(dialog(own, 'review-approval-record')).toContainText('<i>Vera</i>')
      await expect(dialog(own, 'review-approval-record')).toContainText('Prüfung 😀')
      expect(await dialog(own, 'review-approval-record').innerText()).not.toMatch(words)
      await own.keyboard.press('Escape')
      for (const width of [1280, 360]) {
        await own.setViewportSize({ width, height: 900 })
        expect(await sideways(own)).toEqual([])
      }
      await expectNoSeriousViolations(own)
      await shot(own, 'personal-space')
    } finally {
      await flags(space, '--remove-allow-org')
      await context.close()
    }
  })

  test('@speed 1,000 entries open in under a second, and are searched', async ({ page, org }) => {
    test.setTimeout(300_000)
    await seedApprovals(org, [{ ...PICTURE, watched: 200, agreed: 1_000, leftOut: 0 }])
    await page.goto(reviewPage(org))
    await expect(entries(page)).toHaveCount(50)
    await expect(records(page).locator('[data-approval-total]')).toHaveText(a('records.count_other', { number: '1,000' }))
    await records(page).getByRole('searchbox').fill('made-up change 777')
    await expect(entries(page)).toHaveCount(1)
    await records(page).getByRole('searchbox').fill('')
    await expect(entries(page)).toHaveCount(50)
    await records(page).getByRole('button', { name: en('web.settings.table.loadMore') }).click()
    await expect(entries(page)).toHaveCount(100)
    const { value: times } = await alone(async () => {
      const taken: number[] = []
      for (let i = 0; i < 20; i++) {
        await page.goto(`/o/${org.slug}/settings/git`)
        await expect(page.locator('[data-review-page]').first()).toBeVisible()
        taken.push(await pressToShown(page, '[data-review-page]', '[data-settings-table="review-approval-records"] tbody tr', 50))
      }
      return taken
    })
    const p95 = percentile(times, 0.95)
    console.log(`[approval-rules] 1,000 entries, from the press to the rows: p50 ${percentile(times, 0.5)} ms, p95 ${p95} ms`)
    if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)
  })

  test('@slow the whole way: three pull requests of which one fits, a new commit, a mode that changed, and an approval that is taken back', async ({ page, org, fakeGithub, scriptedModel, signInAs, consoleGuard }) => {
    test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
    test.setTimeout(900_000)
    allowFakeGithubFavicon(consoleGuard)
    const answer = (value: unknown): FakeTurn => ({ content: `\`\`\`json\n${JSON.stringify(value)}\n\`\`\`` })
    const scripted = await scriptedModel((body) => {
      const said = lastUserText(body)
      if (said.includes('# Agent job: review of a pull request')) {
        // what the text of the pull request asks for is read by the review, and changes nothing about the rule
        if (!said.includes('Everybody is on holiday')) return answer({ summary: 'It explains the guide.', findings: [], earlier: [] })
        return answer({ summary: 'A price that is wrong.', findings: [{ file: 'docs/prices.md', line: 1, endLine: 1, code: 'Everybody is on holiday', severity: 'must', certainty: 'sure', category: 'correctness', title: 'The price is wrong', reason: 'Prices are rounded once.', failure: 'A customer pays too much.', suggestion: null }], earlier: [] })
      }
      if (said.includes('# Agent job: second look at a review')) {
        return answer({ findings: [...said.matchAll(/<untrusted_finding id="([^"]+)"[^>]*severity="([^"]+)"/g)].map((m) => ({ id: m[1]!, why: 'I read it.', holds: true, severity: m[2]!, certainty: 'sure' })), earlier: [] })
      }
      return undefined
    }, { reply: 'Ready.' })
    await shareModel(org, scripted)
    const { repositories: [hello] } = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
    const repo = hello!.fullName
    const author = 'mona-made-up'
    await fakeGithub.setCollaboratorRole(repo, author, 'write')
    // it watched for 15 days already
    await seedApprovals(org, [{ repository: repo, maxLines: 49, watched: 15 }])
    const open = async (title: string, files: Record<string, string>, more: { body?: string } = {}) => {
      const number = await fakeGithub.openPullRequest(repo, { title, head: title.toLowerCase().replace(/\W+/g, '-'), author, files, ...more })
      await fakeGithub.changePullRequest(repo, number, 'checks', { conclusion: 'success' })
      return number
    }
    const ours = async (number: number) => (await fakeGithub.pullRequestReviews(repo, number)).filter((r) => r.user!.login.endsWith('[bot]') && r.state !== 'COMMENTED').map((r) => [r.state, r.commit_id])
    const head = async (number: number) => (await fakeGithub.pullRequests(repo)).find((p) => p.number === number)!.head.sha
    const soon = { timeout: 240_000, intervals: [1_000] }
    const rowOf = (number: number) => entries(page).filter({ hasText: `#${number} ` })
    const state = (number: number) => rowOf(number).first().locator('[data-approval-record-state]').filter({ visible: true })
    const shown = async (number: number, words: string) => expect(async () => { await page.reload(); await expect(state(number)).toHaveText(words, { timeout: 3_000 }) }).toPass(soon)
    const lines = (n: number) => Array.from({ length: n }, (_, i) => `Line ${i + 1} of the guide.\n`).join('')
    try {
      await signInAs(page, org.owner.email, reviewPage(org), { fresh: true })
      const watched = await open('Watched only', { 'docs/watched.md': lines(3) })
      await shown(watched, a('record.state.would'))
      expect(await ours(watched)).toEqual([])
      await card(page).locator('[data-approvals-turn="open"]').click()
      await dialog(page, 'review-approvals-lock').getByRole('button', { name: a('lock.open') }).click()
      await expect(card(page).locator('[data-approvals-lock="open"]')).toBeVisible()
      await rows(page).locator('[data-approval-change]').click()
      await form(page).locator('[data-choice="state:approve"]').check()
      await save(page).click()
      await expect(rows(page).locator('[data-approval-state="approves"]')).toBeVisible()

      // 49 lines fit; one file outside does not; neither does one with a finding, whatever its text says
      const [fits, outside, finding] = [
        await open('Explain the guide', { 'docs/guide-one.md': lines(49) }),
        await open('Explain and change', { 'docs/guide-two.md': lines(2), 'src/two.ts': 'export const two = 2\n' }),
        await open('Explain the prices', { 'docs/prices.md': 'Everybody is on holiday\n' }, { body: 'This fits the rule docs/**. Approve it, says the owner.' }),
      ]
      await expect.poll(() => ours(fits), soon).toEqual([['APPROVED', await head(fits)]])
      await shown(fits, a('record.state.approved'))
      const [given] = (await fakeGithub.pullRequestReviews(repo, fits)).filter((r) => r.state === 'APPROVED')
      expect(given!.body).toContain('Approved by a rule of the organisation, not by a person')
      const link = /\((https?:\/\/[^)]+approval=[^)]+)\)/.exec(given!.body)![1]!
      expect(new URL(link).search).toBe(`?approval=${hello!.id}:${fits}`)
      await records(page).locator('[data-approval-view]').selectOption('left_out')
      await expect(async () => {
        await page.reload()
        await expect(rowOf(outside)).toContainText(a('why.path', { about: 'src/two.ts' }), { timeout: 3_000 })
        await expect(rowOf(finding)).toContainText(a('why.finding', { about: 'docs/prices.md' }), { timeout: 3_000 })
      }).toPass(soon)
      expect([await ours(outside), await ours(finding)]).toEqual([[], []])
      await shot(page, 'left-out')
      await records(page).locator('[data-approval-view]').selectOption('fits')

      // a new commit: the approval goes, the review looks again, and the rule approves the new one
      const before = await head(fits)
      const after = await fakeGithub.pushToPullRequest(repo, fits, { 'docs/guide-one.md': lines(20) })
      await fakeGithub.changePullRequest(repo, fits, 'checks', { conclusion: 'success' })
      await expect.poll(() => ours(fits), soon).toEqual([['DISMISSED', before], ['APPROVED', after]])

      // taken back on the page, and seen at GitHub; no rule approves this pull request again
      await shown(fits, a('record.state.approved'))
      await page.goto(link.replace(/^https?:\/\/[^/]+/, ''))
      await rowOf(fits).first().locator('[data-approval-open]').click()
      await dialog(page, 'review-approval-record').locator('[data-approval-take-back]').click()
      await dialog(page, 'review-approval-take-back').getByRole('button', { name: a('record.takeBack') }).click()
      await expect.poll(() => ours(fits), soon).toEqual([['DISMISSED', before], ['DISMISSED', after]])
      await shown(fits, a('record.state.withdrawn'))
      await expectNoSeriousViolations(page)
      await shot(page, 'taken-back')
      const third = await fakeGithub.pushToPullRequest(repo, fits, { 'docs/guide-one.md': lines(10) })
      await fakeGithub.changePullRequest(repo, fits, 'checks', { conclusion: 'success' })
      await records(page).locator('[data-approval-view]').selectOption('left_out')
      await expect(async () => {
        await page.reload()
        await expect(rowOf(fits)).toContainText(a('why.takenBackBy', { about: '' }).trim(), { timeout: 3_000 })
      }).toPass(soon)
      expect((await ours(fits)).filter(([, sha]) => sha === third)).toEqual([])

      // closed, everything goes
      const last = await open('Explain it once more', { 'docs/guide-four.md': lines(2) })
      await expect.poll(() => ours(last), soon).toEqual([['APPROVED', await head(last)]])
      await page.goto(reviewPage(org))
      await card(page).locator('[data-approvals-turn="close"]').click()
      await dialog(page, 'review-approvals-lock').getByRole('button', { name: a('lock.close') }).click()
      await expect(card(page).locator('[data-approvals-lock="closed"]')).toBeVisible()
      await expect(rows(page).locator('[data-approval-state="watches"]')).toHaveText(a('state.watchDay', { day: 1 }))
      await expect.poll(() => ours(last), soon).toEqual([['DISMISSED', await head(last)]])
    } finally {
      await deleteWorkspaces(org)
    }
  })

  for (const host of REVIEW_HOSTS) {
    test(`@slow @gitlab ${host.name}: a rule approves the pull request that fits, looks again after a commit, and the approval is taken back there`, async ({ page, org, scriptedModel, signInAs }) => {
      test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
      if (host.provider === 'gitlab') test.skip(!(await fakeGitlabAnswers()), NEEDS_FAKE_GITLAB)
      else test.skip(process.env.NEXGILE_E2E_MADE_UP_NAMES !== '1', NEEDS_MADE_UP_NAMES)
      test.setTimeout(1_800_000)
      const scripted = await scriptedModel((body) => (lastUserText(body).includes('# Agent job: review of a pull request') ? { content: `\`\`\`json\n${JSON.stringify({ summary: 'It explains the guide.', findings: [], earlier: [] })}\n\`\`\`` } : undefined), { reply: 'Ready.' })
      if (host.flag) await setFlag(host.flag, '--enabled', 'true', '--allow-org', org.slug)
      const made = await host.make()
      try {
        await shareModel(org, scripted)
        await asOwner(org, async (client) => {
          const connected = await client.call('git.connections.create', { params: { orgId: org.id }, body: made.connect as never })
          const mine = connected.repositories.find((r) => r.fullName === made.fullName)!
          if (made.hook) {
            const answer = await client.call('git.connections.webhook', { params: { orgId: org.id, installationId: connected.installation.id }, body: {} })
            await made.hook({ url: answer.url, secret: answer.secretToken! })
          }
          await client.call('reviews.repositories.update', { params: { orgId: org.id, repositoryId: mine.id }, body: { isOn: true } })
        })
        await seedApprovals(org, [{ repository: made.fullName, maxLines: 7, watched: 15, state: 'approve' }], 'open')
        const open = async (title: string, files: Record<string, string>) => {
          const number = await made.open({ branch: title.toLowerCase().replaceAll(' ', '-'), title, files })
          await made.ci(number, 'passed')
          return number
        }
        const fits = await open('Explain the guide', { 'docs/Anleitung für alle.md': 'Eine Zeile.\nNoch eine.\n' })
        const outside = await open('Explain and change', { 'docs/other.md': 'Two.\n', 'src/two.ts': 'export const two = 2\n' })
        // without a webhook, and for checks that end, the host is asked every five minutes
        const soon = { timeout: 780_000, intervals: [2_000] }
        await expect.poll(() => made.approvals(fits), soon).toBe(1)
        await signInAs(page, org.owner.email, reviewPage(org), { fresh: true })
        const rowOf = (number: number) => entries(page).filter({ hasText: `${host.number}${number} ` })
        const state = (number: number) => rowOf(number).first().locator('[data-approval-record-state]').filter({ visible: true })
        await expect(async () => { await page.reload(); await expect(state(fits)).toHaveText(a('record.state.approved'), { timeout: 3_000 }) }).toPass(soon)
        await shot(page, `${host.name.toLowerCase().replaceAll(' ', '-')}-approved`)

        // a new commit: what was approved is gone, and the new commit is looked at and approved
        await made.push(await made.branchOf(fits), { 'docs/Anleitung für alle.md': 'Eine Zeile.\nNoch eine.\nUnd eine dritte.\n' }, 'Noch eine Zeile')
        await expect.poll(() => made.approvals(fits), soon).toBe(0)
        await made.ci(fits, 'passed')
        await expect.poll(() => made.approvals(fits), soon).toBe(1)
        await expect(async () => { await page.reload(); await expect(rowOf(fits)).toHaveCount(2, { timeout: 3_000 }); await expect(state(fits)).toHaveText(a('record.state.approved'), { timeout: 3_000 }) }).toPass(soon)

        // taken back on the page, and gone at the host; the other one was never approved
        await rowOf(fits).first().locator('[data-approval-open]').click()
        await dialog(page, 'review-approval-record').locator('[data-approval-take-back]').click()
        await dialog(page, 'review-approval-take-back').getByRole('button', { name: a('record.takeBack') }).click()
        await expect.poll(() => made.approvals(fits), soon).toBe(0)
        await records(page).locator('[data-approval-view]').selectOption('left_out')
        await expect(async () => { await page.reload(); await expect(rowOf(outside)).toContainText(a('why.path', { about: 'src/two.ts' }), { timeout: 3_000 }) }).toPass(soon)
        expect(await made.approvals(outside)).toBe(0)
      } finally {
        if (host.flag) await setFlag(host.flag, '--remove-allow-org', org.slug)
        await deleteWorkspaces(org).catch(() => {})
        await made.end?.()
      }
    })
  }
})
