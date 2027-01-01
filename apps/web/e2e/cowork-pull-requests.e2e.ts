/**
 * The pull requests of the connected repositories in Cowork (PRQ-4, docs/cloud/read-pull-requests.md) on the local stack, with shops at the fake Git hosts
 * and the stack's made-up model:
 *
 * - Nothing connected, one, and the whole way: the list, the change of a colleague, its explanation, its order, what somebody has read, and what a new
 *   commit makes unread again.
 * - What waits for me, what is mine and what agents opened, over three repositories on two hosts; the filters, the search, an address that somebody pastes.
 * - The whole way with the keyboard alone, and on a phone. axe in both themes.
 * - A Viewer reads and has nothing written. Another organisation gets nothing. The switch: off, and turned off while the page is open.
 * - Without a model, and with one that does not answer. What the automatic review found, beside its lines.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { PullRequestExplanation, PullRequestReviewAnswer } from '@nexgile/platform-client'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signedInRequestContext, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { GITHUB_ACCOUNTS, unlinkGithub } from './support/git-accounts.ts'
import { fakeGitlabAnswers, fakeGitlabRequest } from './support/gitlab.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { AFTER, connectShops, fillShop, letPeopleWriteAsThemselves, linkMyGithub, openChange, readPage, setPullRequests, shareExplainer, TITLE, type Shop } from './support/pull-requests.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await setPullRequests(page.request, org, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/unsubscribe')
  await setPullRequests(page.request, org, false)
})

const WIDE = { width: 1440, height: 900 }
const words = (key: string, values?: Record<string, string | number>) => en(`web.pullRequests.${key}`, values)
const pathOf = (org: TestOrg, rest = '') => `/o/${org.slug}/agents/pull-requests${rest}`
const entries = (page: Page) => page.locator('[data-pull-request]')
const entry = (page: Page, shop: Shop, number: number) => page.locator(`[data-pull-request="${shop.fullName}#${number}"]`)
const view = (page: Page, name: 'open' | 'waits' | 'mine' | 'agents') => page.locator(`[data-view="${name}"]`)
const file = (page: Page, path: string) => page.locator(`[data-file="${path}"]`)
const row = (page: Page, path: string, line: number) => file(page, path).locator(`tr[data-new="${line}"]`)
const markRead = (page: Page, path: string) => file(page, path).locator('[data-mark-read]')
const explanation = (page: Page) => page.locator('[data-explanation]')
const progress = (page: Page) => page.locator('[data-progress]')
const read = (done: number, all: number) => words('order.progress_other', { read: done, number: all })
async function openPage(page: Page, org: TestOrg, shop: Shop, number: number, hash = ''): Promise<void> {
  await page.goto(pathOf(org, `/${shop.id}/${number}${hash}`))
  await expect(page.locator(`[data-one-pull-request="${number}"][data-ready]`)).toBeVisible()
}
async function inBothThemes(page: Page, name?: string): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    if (name) await shot(page, `${name}-${colorScheme}`)
  }
}
/** For the closing comment and the guide: `SHOTS=<folder>`. */
async function shot(page: Page, name: string): Promise<void> {
  const folder = process.env.SHOTS
  if (folder) await page.screenshot({ path: `${folder}/${name}.png` })
}
/** Links the account of the signed-in person at the fake GitHub, whose page signs in its first person. */
async function linkGithub(page: Page): Promise<void> {
  await page.goto('/account/git-accounts')
  await page.getByRole('button', { name: en('web.account.gitAccounts.link'), exact: true }).first().click()
  await expect(page.locator('[data-git-account="github"]')).toHaveAttribute('data-linked', 'yes')
}
const ME = 'acme-owner'

test('from nothing to the change of a colleague that is read in its order, and a new commit leaves unread only what it changed', async ({ page, org, fakeGithub, consoleGuard }) => {
  test.slow()
  // the platform's answer about a commit that is not the newest one any more
  consoleGuard.allow(/status of 409/)
  await page.setViewportSize(WIDE)
  await page.goto(pathOf(org))
  await expect(page.locator('[data-no-repository]')).toContainText(words('none.about'))
  await expect(page.locator('[data-no-repository]').getByRole('link', { name: words('none.connect') })).toHaveAttribute('href', `/o/${org.slug}/settings/git`)
  await inBothThemes(page)

  await shareExplainer(org)
  const [shop] = await connectShops(org, fakeGithub)
  await fillShop(fakeGithub, shop!)
  await page.goto(`/o/${org.slug}/agents`)
  await page.locator('[data-open-pull-requests]').click()
  await expect(page).toHaveTitle(new RegExp(`^${en('web.titles.pullRequests')}`))
  await expect(page.locator('[data-nothing]')).toHaveText(words('nothing.open'), { timeout: 40_000 })
  const number = await openChange(fakeGithub, shop!, { author: 'acme-editor' })
  await fakeGithub.changePullRequest(shop!.fullName, number, 'checks', { conclusion: 'success' })
  await expect(entry(page, shop!, number)).toContainText(words('checks.passing'), { timeout: 60_000 })
  await expect(entries(page)).toHaveCount(1)
  await expect(entry(page, shop!, number)).toContainText(`#${number} · ${words('by.name', { name: 'Eddie Editor' })}`)
  await expect(entry(page, shop!, number)).toContainText(words('files_other', { number: 7 }))
  await inBothThemes(page, 'list')

  // the page: what it says, and its lines
  await entry(page, shop!, number).getByRole('link').click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`${TITLE} #${number} · shop-demo · ${words('by.name', { name: 'Eddie Editor' })}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
  await expect(explanation(page)).toHaveAttribute('data-explanation', 'written', { timeout: 40_000 })
  await expect(page.locator('[data-pills]')).toHaveText(words('checks.passing'))
  await expect(row(page, 'src/checkout.ts', 87)).toContainText('const sum = total(items, v)')
  await expect(progress(page)).toContainText(read(0, 6))
  await inBothThemes(page, 'page')

  // a sentence leads to its lines, and Back from there
  const place = page.locator('[data-what] [data-place]').filter({ hasText: 'total.ts:42' })
  await place.click()
  await expect(row(page, 'src/total.ts', 42)).toHaveAttribute('data-spot', '')
  await expect(row(page, 'src/total.ts', 42)).toBeInViewport()
  await expect(row(page, 'src/total.ts', 42)).toBeFocused()
  await expect(page).toHaveURL(/#src%2Ftotal\.ts:42-43$/)
  await shot(page, 'lines')
  await page.goBack()
  await expect(page).toHaveURL(new RegExp(`/${number}$`))

  // its order: the files stand in the steps of the model, and what needs no reading is folded at the end
  const steps = page.locator('[data-step]')
  await expect(steps.last()).toContainText(words('step.quiet'))
  await expect(steps.last()).toContainText('package-lock.json')
  await expect(file(page, 'package-lock.json')).not.toHaveAttribute('data-open', '')
  const first = steps.first()
  await first.click()
  const paths = await page.locator('[data-group]').first().locator('[data-file]').evaluateAll((all) => all.map((one) => one.getAttribute('data-file')!))
  expect(paths.length).toBeGreaterThan(1)
  for (const [n, path] of paths.entries()) {
    await markRead(page, path).check()
    await expect(file(page, path)).not.toHaveAttribute('data-open', '')
    await expect(progress(page)).toContainText(read(n + 1, 6))
  }
  await expect(first).toHaveAttribute('data-done', '')
  const group = page.locator('[data-group]').nth(1)
  await group.locator('[data-mark-group]').click()
  await expect(progress(page)).toContainText(read(6, 6))
  await group.locator('[data-mark-group]').click()
  await expect(progress(page)).toContainText(read(paths.length, 6))
  await group.locator('[data-mark-group]').click()
  await expect(progress(page)).toContainText(read(6, 6))
  await shot(page, 'read')

  // the plain list of files, the search, and one column; all of it stays after a reload
  await page.locator('[data-show="all"]').click()
  await expect(page.locator('[data-all-files] a')).toHaveCount(7)
  await page.locator('[data-search]').fill('voucherOf')
  await expect(page.locator('[data-hit]')).toHaveCount(2)
  await page.locator('[data-hit]').first().click()
  await expect(page.locator('tr[data-spot]')).toContainText('voucherOf')
  await page.locator('[data-search]').fill('nowhere at all')
  await expect(page.locator('[data-hits-said]')).toHaveText(words('search.nothing'))
  await page.locator('[data-search]').fill('')
  await page.getByRole('radio', { name: words('columns.one') }).check()
  await expect(page.locator('tr[data-kind="new"]').first()).toBeVisible()
  await page.reload()
  await expect(progress(page)).toContainText(read(6, 6))
  await expect(page.getByRole('radio', { name: words('columns.one') })).toBeChecked()
  await page.getByRole('radio', { name: words('columns.two') }).check()

  // a new commit while the page is open: it says so, and keeps what is there until somebody asks for the new ones
  const before = await page.locator('[data-one-pull-request]').getAttribute('data-head')
  await fakeGithub.pushToPullRequest(shop!.fullName, number, { 'src/mail.ts': `${AFTER['src/mail.ts']}// sent once\n` }, 'Say that it is sent once')
  await expect(page.locator('[data-news]')).toContainText(words('page.news', { commit: before!.slice(0, 7) }), { timeout: 60_000 })
  await expect(page.locator('[data-one-pull-request]')).toHaveAttribute('data-head', before!)
  await shot(page, 'news')
  await page.locator('[data-show-news]').click()
  await expect(progress(page)).toContainText(read(5, 6))
  await expect(page.locator('[data-file]:not([data-read]):not([data-file="package-lock.json"])')).toHaveCount(1)
  await expect(file(page, 'src/mail.ts')).toContainText('// sent once')
  await page.locator('[data-fold="commits"]').click()
  await expect(page.locator('[data-commits]')).toContainText('Say that it is sent once')

  // merged while the page is open
  await fakeGithub.mergePullRequest(shop!.fullName, number)
  await expect(page.locator('[data-pills]')).toContainText(words('state.merged'), { timeout: 60_000 })
  await page.locator('[data-all-pull-requests]').click()
  await expect(page.locator('[data-nothing]')).toBeVisible({ timeout: 40_000 })
})

test.describe('with the account of the person at GitHub', () => {
  test.use({ hasForItself: GITHUB_ACCOUNTS })
  // the organisation's own ending, and its sign-in, come after this one
  test.afterEach(async ({ page, org }) => {
    await signInAs(page, org.owner.email, '/unsubscribe')
    await unlinkGithub(page)
  })

  test('what waits for me, what is mine and what agents opened, over three repositories on two hosts', async ({ page, org, fakeGithub, consoleGuard }) => {
    test.slow()
    consoleGuard.allow(/status of 404/)
    await page.setViewportSize({ width: 1280, height: 800 })
    await linkGithub(page)
    const [shop, tools] = await connectShops(org, fakeGithub, ['hello-world', 'specs-demo'])
    const mine = await openChange(fakeGithub, shop!, { title: 'My own change', author: ME, files: { 'a.md': 'mine\n' } })
    const waits = await openChange(fakeGithub, shop!, { title: 'Please look at the voucher', author: 'acme-editor', files: { 'b.md': 'b\n' } })
    await fakeGithub.changePullRequest(shop!.fullName, waits, 'ask', { reviewers: [ME] })
    const other = await openChange(fakeGithub, tools!, { title: 'Tidy the tools', author: 'acme-editor', draft: true, files: { 'c.md': 'c\n' } })
    const failing = await openChange(fakeGithub, tools!, { title: 'Look at this too', author: 'acme-admin', files: { 'd.md': 'd\n', 'e.md': 'e\n' } })
    await fakeGithub.changePullRequest(tools!.fullName, failing, 'ask', { reviewers: [ME] })
    await fakeGithub.changePullRequest(tools!.fullName, failing, 'checks', { conclusion: 'failure' })
    const hasGitLab = await fakeGitlabAnswers()
    const project = `acme/platform/shop-${randomBytes(4).toString('hex')}`
    if (hasGitLab) {
      const order = async (command: string, body: Record<string, unknown>) => expect((await fakeGitlabRequest('POST', `/_dev/${command}`, { body })).status, command).toBe(200)
      const token = `glpat-${randomBytes(16).toString('hex')}`
      await order('project', { project })
      await order('token', { token, project })
      await order('commit', { project, branch: 'invoice', from: 'main', files: { 'src/invoice.ts': 'export const vat = 0.19\n' } })
      await order('merge_request', { project, source: 'invoice', title: 'The VAT of an invoice', author: 'riley' })
      await platformClient(page.request).call('git.connections.create', { params: { orgId: org.id }, body: { provider: 'gitlab', baseUrl: stack.fakeGitlab, token, label: 'Our GitLab' } })
    }
    const all = hasGitLab ? 5 : 4

    await page.goto(pathOf(org))
    await expect(entries(page)).toHaveCount(all, { timeout: 60_000 })
    await view(page, 'waits').click()
    await expect(page).toHaveURL(/view=waits/)
    await expect(entries(page)).toHaveCount(2)
    await expect(entry(page, shop!, waits)).toContainText(words('waits'))
    await expect(entry(page, tools!, failing)).toContainText(words('checks.failing'))
    if (hasGitLab) await expect(page.locator('[data-unknown-at]')).toContainText(words('account.unknown', { host: 'GitLab' }))
    await inBothThemes(page, 'waits')
    await view(page, 'mine').click()
    await expect(entries(page)).toHaveCount(1)
    await expect(entry(page, shop!, mine)).toContainText(words('by.me'))
    await view(page, 'agents').click()
    await expect(page.locator('[data-nothing]')).toHaveText(words('nothing.view'))

    // one filter after the other; Back goes to the list as it was before the page
    await view(page, 'open').click()
    await page.locator('[data-filter="checks"]').selectOption('failing')
    await expect(entries(page)).toHaveCount(1)
    await page.locator('[data-filter="repository"]').selectOption(shop!.id)
    await expect(page.locator('[data-nothing]')).toContainText(words('nothing.found'))
    await page.locator('[data-all]').click()
    await expect(entries(page)).toHaveCount(all)
    await page.locator('[data-filter="repository"]').selectOption(tools!.id)
    await expect(entries(page)).toHaveCount(2)
    await expect(entry(page, tools!, other)).toContainText(words('state.draft'))
    await page.locator('[data-filter="sort"]').selectOption('size')
    await expect(entries(page).first()).toHaveAttribute('data-pull-request', `${tools!.fullName}#${other}`)
    await entry(page, tools!, failing).getByRole('link').click()
    await expect(page.locator('[data-one-pull-request][data-ready]')).toBeVisible()
    await expect(page.locator('[data-all-pull-requests]')).toHaveText(words('page.backWaiting_other', { number: 2 }))
    await page.goBack()
    await expect(page.locator('[data-filter="repository"]')).toHaveValue(tools!.id)
    await expect(entries(page)).toHaveCount(2)

    // words of a title, and the address at the Git host
    await page.goto(pathOf(org))
    await page.locator('[data-find]').fill('voucher')
    await expect(entries(page)).toHaveCount(1)
    const { url } = await readPage(page.request, org, tools!.id, other)
    await page.locator('[data-find]').fill(url)
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Tidy the tools')
    await expect(page).toHaveURL(new RegExp(`/${tools!.id}/${other}$`))
    await page.goto(pathOf(org, `?at=${encodeURIComponent('https://github.com/nobody/nothing/pull/1')}`))
    await expect(page.locator('[data-not-found]')).toContainText(words('sought.about'))

    if (hasGitLab) {
      await page.goto(pathOf(org))
      await page.locator(`[data-pull-request^="${project}"]`).getByRole('link').click()
      await expect(page.getByRole('heading', { level: 1 })).toContainText('The VAT of an invoice !1')
      await expect(page.locator('[data-at-host]')).toHaveText(words('atHost', { host: 'GitLab' }))
      await expect(row(page, 'src/invoice.ts', 1)).toContainText('vat = 0.19')
    }
  })

  test('what the automatic review found stands beside its lines, and in What to look at', async ({ page, org, fakeGithub }) => {
    const [shop] = await connectShops(org, fakeGithub)
    await fillShop(fakeGithub, shop!)
    const number = await openChange(fakeGithub, shop!)
    await setFlag('cloud.auto_review', '--allow-org', org.slug)
    try {
      const { head } = await readPage(page.request, org, shop!.id, number)
      const at = new Date().toISOString()
      const finding = {
        side: 'new', code: 'const v = await voucherOf(id)', category: 'correctness', reason: 'A voucher that ran out is taken.', failure: 'Somebody pays too little.', suggestion: null, status: 'open', statusAt: at, solvedSha: null, url: null, fix: null,
      } as const
      let answer: PullRequestReviewAnswer = {
        repositoryId: shop!.id, isOn: true,
        review: {
          id: randomUUID(), prNumber: number, headSha: head, status: 'completed', step: 'write', reason: null, summary: 'Rounds once.', counts: null, notRead: [], model: null, costUsd: 0.01, maxCostUsd: 1, hostError: null, createdAt: at, finishedAt: at,
        },
        findings: [
          { ...finding, id: randomUUID(), path: 'src/checkout.ts', startLine: null, line: 86, severity: 'must', certainty: 'sure', title: 'The voucher is not checked again' },
          { ...finding, id: randomUUID(), path: 'src/checkout.ts', startLine: null, line: 5, severity: 'note', certainty: 'likely', title: 'A line that this page does not show' },
        ],
      }
      await page.route('**/api/v1/orgs/*/review/pull-request?**', (route) => route.fulfill({ json: answer }))
      await page.setViewportSize(WIDE)
      await openPage(page, org, shop!, number)
      const card = file(page, 'src/checkout.ts')
      const under = card.locator('tr[data-new="86"] + tr')
      await expect(under).toContainText('The voucher is not checked again')
      await expect(card.locator('table')).not.toContainText('A line that this page does not show')
      await expect(card).toContainText('A line that this page does not show')
      await page.locator('[data-look-at]').getByRole('link', { name: 'checkout.ts:86' }).click()
      await expect(row(page, 'src/checkout.ts', 86)).toHaveAttribute('data-spot', '')
      await inBothThemes(page, 'findings')
      // who merges is told of the one that must be fixed, and may merge all the same (#2296)
      await letPeopleWriteAsThemselves(org, page.request)
      await linkMyGithub(page, org, 'acme-owner')
      await openPage(page, org, shop!, number)
      await page.locator('[data-merge]').click()
      await expect(page.locator('[data-merge-against] li')).toHaveText([en('web.pullRequests.merge.against.mustBeFixed_one')])
      await expect(page.locator('[data-merge-now]')).toBeEnabled()
      await inBothThemes(page, 'findings-merge')

      // that nothing was found, that a limit left it out, and that it is read now are three sentences; a press has it read once more (#2296)
      const stands = page.locator('[data-review-stands]')
      const again = page.locator('[data-review-again]')
      answer = { ...answer, findings: [], review: { ...answer.review!, counts: { must: 0, should: 0, note: 0, solved: 0, dropped: 0, files: 6, filesRead: 5, lines: 40 } } }
      await openPage(page, org, shop!, number)
      await expect(stands).toContainText(en('cloud.review.nothing'))
      await expect(stands).toContainText(head.slice(0, 7))
      answer = { ...answer, review: { ...answer.review!, status: 'skipped', reason: 'pr_cost_limit', counts: null } }
      await openPage(page, org, shop!, number)
      await expect(stands).toContainText(en('cloud.review.why.limitPullRequest'))
      await expect(stands).not.toContainText(en('cloud.review.nothing'))
      await inBothThemes(page, 'review-left-out')
      await page.setViewportSize({ width: 390, height: 844 })
      await page.locator('[data-show-order]').click()
      await again.scrollIntoViewIfNeeded()
      expect((await again.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      await expectNoSidewaysScroll(page, 'how the review stands at 390 px')
      await shot(page, 'review-left-out-390')
      await page.setViewportSize(WIDE)
      const asked: unknown[] = []
      await page.route('**/api/v1/orgs/*/review/pull-request/again', (route) => {
        asked.push(route.request().postDataJSON())
        answer = { ...answer, review: { ...answer.review!, status: 'queued', reason: null, finishedAt: null } }
        return route.fulfill({ status: 202, json: { queued: true } })
      })
      await again.click()
      await expect(stands).toContainText(en('cloud.review.now.waits'))
      await expect(again).toHaveCount(0)
      expect(asked).toEqual([{ repositoryId: shop!.id, number }])
    } finally {
      await setFlag('cloud.auto_review', '--remove-allow-org', org.slug)
    }
  })
})

test('the whole way with the keyboard alone, and on a phone', async ({ page, org, fakeGithub }) => {
  test.slow()
  await shareExplainer(org)
  const [shop] = await connectShops(org, fakeGithub)
  await fillShop(fakeGithub, shop!)
  const number = await openChange(fakeGithub, shop!)
  await page.setViewportSize(WIDE)
  await page.goto(pathOf(org))
  const link = entry(page, shop!, number).getByRole('link')
  await expect(link).toBeVisible({ timeout: 40_000 })
  await link.focus()
  await page.keyboard.press('Enter')
  await expect(explanation(page)).toHaveAttribute('data-explanation', 'written', { timeout: 40_000 })
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()

  // from the order into a file, and on with J, K and R
  await page.locator('[data-step]').first().focus()
  await page.keyboard.press('Enter')
  const cards = page.locator('[data-file]')
  const [first, second] = [await cards.nth(0).getAttribute('data-file'), await cards.nth(1).getAttribute('data-file')]
  await expect(file(page, first!).locator('[data-toggle]')).toBeFocused()
  await page.keyboard.press('j')
  await expect(file(page, second!).locator('[data-toggle]')).toBeFocused()
  await page.keyboard.press('k')
  await expect(file(page, first!).locator('[data-toggle]')).toBeFocused()
  await page.keyboard.press('r')
  await expect(file(page, first!)).toHaveAttribute('data-read', '')
  await expect(file(page, first!).locator('[data-toggle]')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(file(page, first!)).toHaveAttribute('data-open', '')
  await page.keyboard.press('Tab')
  await expect(markRead(page, first!)).toBeFocused()
  await page.keyboard.press('Space')
  await expect(file(page, first!)).not.toHaveAttribute('data-read', '')
  // letters that somebody types are letters
  await page.locator('[data-search]').focus()
  await page.keyboard.type('jr')
  await expect(page.locator('[data-search]')).toHaveValue('jr')
  await expect(progress(page)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-search]')).toHaveValue('')
  await expect(progress(page)).toContainText(read(0, 6))

  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto(pathOf(org))
    await expect(entries(page)).toHaveCount(1)
    await expectNoSidewaysScroll(page, `the list at ${width} px`)
    if (width === 390) await inBothThemes(page, 'phone-list')
    await entry(page, shop!, number).getByRole('link').click()
    await expect(page.locator('[data-one-pull-request][data-ready]')).toBeVisible()
    if (width === 390) await inBothThemes(page, 'phone-page')
    await file(page, 'src/checkout.ts').scrollIntoViewIfNeeded()
    await expect(row(page, 'src/checkout.ts', 87)).toBeVisible()
    await expect(page.locator('[data-columns]')).toHaveCount(0)
    await expectNoSidewaysScroll(page, `the page at ${width} px`)
    if (width === 390) await inBothThemes(page, 'phone-lines')
    await page.locator('[data-show-order]').click()
    await page.locator('[data-step]').nth(1).click()
    await expect(page.locator('[data-group]').nth(1).locator('[data-file]').first()).toBeInViewport()
    await expectNoSidewaysScroll(page, `a step at ${width} px`)
    // what a thumb presses is large enough
    const small = await page.locator('[data-pull-requests-area]').locator('button:visible, summary:visible, label:visible').evaluateAll((all) => all.filter((one) => one.getBoundingClientRect().height < 40).map((one) => one.outerHTML.slice(0, 160)))
    expect(small).toEqual([])
  }
})

test('a Viewer reads and has nothing written; who is not of the organisation gets nothing', async ({ page, org, fakeGithub, addMember, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of 404/)
  const [shop] = await connectShops(org, fakeGithub)
  await fillShop(fakeGithub, shop!)
  const number = await openChange(fakeGithub, shop!)
  await addMember(org, 'viewer@acme.test', 'viewer')
  await signInAs(page, 'viewer@acme.test', pathOf(org))
  await expect(entry(page, shop!, number)).toBeVisible({ timeout: 40_000 })
  await entry(page, shop!, number).getByRole('link').click()
  await expect(page.locator('[data-nobody-asked]')).toHaveText(words('explain.nobody'))
  await expect(page.locator('[data-write-again]')).toHaveCount(0)
  await markRead(page, 'src/total.ts').check()
  await expect(progress(page)).toContainText(read(1, 6))
  // also without the page
  const { head } = await readPage(page.request, org, shop!.id, number)
  await expect(platformClient(page.request).call('pullRequests.explain', { params: { orgId: org.id, repositoryId: shop!.id, number }, body: { head, isAgain: false } })).rejects.toMatchObject({ status: 403 })

  // the marks are each person's own
  const { request: owner } = await signedInRequestContext(org.owner.email)
  const at = { orgId: org.id, repositoryId: shop!.id, number }
  const { files } = await platformClient(owner).call('pullRequests.files', { params: at, query: { head } })
  expect(files.filter((one) => one.isRead)).toEqual([])
  await owner.dispose()

  // somebody of another organisation: the same words as for one that never was
  const { request: stranger } = await signedInRequestContext('owner@globex.test')
  for (const repositoryId of [shop!.id, randomUUID()]) await expect(platformClient(stranger).call('pullRequests.get', { params: { ...at, repositoryId } })).rejects.toMatchObject({ status: 404 })
  await stranger.dispose()
  for (const rest of [`/${shop!.id}/${number + 900}`, `/${randomUUID()}/1`]) {
    await page.goto(pathOf(org, rest))
    await expect(page.locator('[data-pull-request-gone]')).toContainText(words('gone.about'))
  }
  await inBothThemes(page)
})

test('without a model the page has everything else and says so in one line; one that does not answer is asked again', async ({ page, org, fakeGithub }) => {
  test.slow()
  await page.setViewportSize(WIDE)
  const [shop] = await connectShops(org, fakeGithub)
  await fillShop(fakeGithub, shop!)
  const number = await openChange(fakeGithub, shop!)
  await openPage(page, org, shop!, number)
  await expect(page.locator('[data-explain-problem="no_model"]')).toContainText(words('explain.problem.noModel'))
  await expect(page.locator('[data-ai-settings]')).toHaveAttribute('href', `/o/${org.slug}/settings/ai`)
  await expect(page.locator('[data-steps] [data-step]').filter({ hasText: words('step.tests') })).toHaveCount(1)
  await expect(row(page, 'src/checkout.ts', 87)).toBeVisible()
  await expect(progress(page)).toContainText(read(0, 6))
  await inBothThemes(page, 'no-model')

  // (the made-up model of the stack always answers; what the service does with one that fails is in explain.integration.ts)
  await shareExplainer(org)
  const answers = '**/pull-requests/*/explanation?**'
  await page.route(answers, async (route) => {
    const response = await route.fetch()
    const { explanation: none } = (await response.json()) as { explanation: PullRequestExplanation }
    await route.fulfill({ response, json: { explanation: { ...none, state: 'failed', problem: 'busy' } satisfies PullRequestExplanation } })
  })
  await page.reload()
  await expect(page.locator('[data-explain-problem="busy"]')).toHaveText(words('explain.problem.busy'))
  await expect(page.locator('[data-ai-settings]')).toHaveCount(0)
  await expect(row(page, 'src/checkout.ts', 87)).toBeVisible()
  await page.unroute(answers)
  await page.locator('[data-write-again]').click()
  await expect(explanation(page)).toHaveAttribute('data-explanation', 'written', { timeout: 40_000 })
  await expect(page.locator('[data-what] [data-place]').first()).toBeVisible()

  // a commit that takes away every line it spoke of: the change is explained anew, without a press, and the box is never empty (#2296)
  const told = await page.locator('[data-what]').innerText()
  const headNow = async () => (await platformClient(page.request).call('pullRequests.get', { params: { orgId: org.id, repositoryId: shop!.id, number } })).head
  const before = await headNow()
  await fakeGithub.pushToPullRequest(shop!.fullName, number, Object.fromEntries(Object.keys(AFTER).map((path) => [path, `// ${path} begins anew\n`])), 'Begin anew')
  // opened before the host has told of the commit, the page keeps the older one and says that there are newer ones
  await expect.poll(headNow, { timeout: 60_000 }).not.toBe(before)
  await openPage(page, org, shop!, number)
  await expect(page.locator('[data-what]')).toContainText('begins anew', { timeout: 40_000 })
  await expect(page.locator('[data-what]')).not.toHaveText(told)
  await expect(page.locator('[data-of-older]')).toHaveCount(0)

  // the organisation turns AI off: no card asks for it any more
  await setFlag('cloud.ai', '--deny-org', org.slug)
  try {
    await expect.poll(async () => (await platformClient(page.request).call('flags.org', { params: { orgId: org.id } })).flags['cloud.ai'], { timeout: 30_000 }).toBe(false)
    await openPage(page, org, shop!, number)
    await expect(row(page, 'src/checkout.ts', 1)).toBeVisible()
    await expect(explanation(page)).toHaveCount(0)
  } finally {
    await setFlag('cloud.ai', '--remove-deny-org', org.slug)
  }
})

test('with the switch off nothing of it is there, and turned off while the page is open it goes', async ({ page, org, fakeGithub, consoleGuard }) => {
  consoleGuard.allow(/status of 403/)
  const [shop] = await connectShops(org, fakeGithub)
  await fillShop(fakeGithub, shop!)
  const number = await openChange(fakeGithub, shop!)
  await openPage(page, org, shop!, number)
  await setPullRequests(page.request, org, false)
  await expect(page.locator('[data-one-pull-request]')).toHaveCount(0, { timeout: 60_000 })
  await expect(page.locator('[data-feature-flag="cloud.pull_request_page"]')).toBeVisible()
  await page.goto(`/o/${org.slug}/agents`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.locator('[data-open-pull-requests]')).toHaveCount(0)
  for (const rest of ['', `/${shop!.id}/${number}`]) {
    await page.goto(pathOf(org, rest))
    await expect(page.locator('[data-pull-requests-area]')).toHaveCount(0)
  }
  await expect(platformClient(page.request).call('pullRequests.list', { params: { orgId: org.id }, query: {} })).rejects.toMatchObject({ code: 'feature_disabled' })
})
