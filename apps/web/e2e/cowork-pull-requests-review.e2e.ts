/**
 * What a person says about a pull request on its page (PRQ-5, docs/cloud/review-pull-requests.md) on the local stack, with a shop at the fake GitHub, people who
 * linked their own accounts there, and the stack's made-up model:
 *
 * - The whole way: two questions, three comments, one review in the person's name, the answer of the colleague without a reload, the approval and the merge.
 * - The whole review of five files with the keyboard alone, in under 30 presses beside the text.
 * - Drafts: over a reload, a newer commit that moves or changes their lines, the end of the sign-in, and in two tabs.
 * - Who may not, and why: their own pull request and one that an agent wrote for them, a Viewer, somebody without an account at the host, an account that is
 *   unlinked in the middle, a newer commit, and what the host refuses in its own words.
 * - An agent that repairs what a comment says, in a real workspace container, with its pull request into the branch.
 * - On a phone, and 1,000 comments.
 */
import type { Page } from '@playwright/test'
import type { PullRequestTalkAnswer } from '@nexgile/platform-client'
import { autoModeVerdict, isAutoModeReview, lastUserText, offeredToolName, toolResultTexts, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { alone } from './support/alone.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { GITHUB_ACCOUNTS, unlinkGithub } from './support/git-accounts.ts'
import { STAGING_DIR } from './support/people.ts'
import { budgetCounts, percentile } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { AFTER, connectShops, fillShop, letPeopleWriteAsThemselves, linkMyGithub, openChange, setPullRequests, shareExplainer, type Shop } from './support/pull-requests.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { gate, landingPush, SHOW_BRANCH, threadBranchIn } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { allowFakeGithubFavicon, createReadyWorkspace, deleteWorkspaces, shareModel } from './support/workspace.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

const [ME, COLLEAGUE] = ['acme-owner', 'acme-editor']
const WIDE = { width: 1440, height: 900 }
const PATH = 'src/checkout.ts'

test.use({ hasForItself: GITHUB_ACCOUNTS })

test.beforeEach(async ({ page, org, consoleGuard, requestGuard }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.slow()
  allowFakeGithubFavicon(consoleGuard)
  requestGuard.allow(new URL(stack.fakeGithub).origin)
  await setPullRequests(page.request, org, true)
  await letPeopleWriteAsThemselves(org, page.request)
  await page.setViewportSize(WIDE)
  page.setDefaultTimeout(30_000)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/unsubscribe')
  await unlinkGithub(page)
  await setFlag('cloud.person_commits', '--remove-allow-org', org.slug)
  await setPullRequests(page.request, org, false)
})

const words = (key: string, values?: Record<string, string | number>) => en(`web.pullRequests.${key}`, values)
const pathOf = (org: TestOrg, shop: Shop, number: number) => `/o/${org.slug}/agents/pull-requests/${shop.id}/${number}`
const file = (page: Page, path = PATH) => page.locator(`[data-file="${path}"]`)
const row = (page: Page, line: number, path = PATH) => file(page, path).locator(`tr[data-new="${line}"]`)
/** The numbers of a line: the new side is the last of the two. */
const numbers = (page: Page, line: number, path = PATH) => row(page, line, path).locator('td[data-n]').last()
const tools = (page: Page) => page.locator('[data-line-tools]')
const field = (page: Page) => page.locator('[data-comment-field]')
const drafts = (page: Page) => page.locator('[data-draft]')
const draft = (page: Page, text: string) => drafts(page).filter({ hasText: text })
const conversations = (page: Page) => page.locator('[data-conversation]')
const decision = (page: Page, which: 'approve' | 'ask_for_changes' | 'comment') => page.locator(`[data-decision="${which}"]`)
const sending = (page: Page) => page.locator('[data-sending]')
const answers = (page: Page) => page.locator('[data-answered]')

async function openPage(page: Page, org: TestOrg, shop: Shop, number: number): Promise<void> {
  await page.goto(pathOf(org, shop, number))
  await expect(page.locator(`[data-one-pull-request="${number}"][data-ready]`)).toBeVisible()
  await expect(page.locator('[data-decide-note]')).toBeVisible()
}
async function shot(page: Page, name: string): Promise<void> {
  const folder = process.env.SHOTS
  if (folder) await page.screenshot({ path: `${folder}/${name}.png` })
}
async function inBothThemes(page: Page, name: string): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    await shot(page, `${name}-${colorScheme}`)
  }
}
/** Somebody marks lines, says something, and folds it. */
async function comment(page: Page, line: number, text: string, { path = PATH, to }: { path?: string; to?: number } = {}): Promise<void> {
  // the lines of a file come when it is near
  await file(page, path).scrollIntoViewIfNeeded()
  await numbers(page, line, path).click()
  if (to) await numbers(page, to, path).click({ modifiers: ['Shift'] })
  await tools(page).locator('[data-comment-here]').click()
  await expect(field(page)).toBeFocused()
  await page.keyboard.type(text)
  await expect(page.locator('[data-draft] [data-stored="yes"]').last()).toBeVisible()
  await page.locator('[data-keep]').click()
  await expect(draft(page, text)).toBeVisible()
}
/** A pull request of the colleague in a shop that is filled, and the account of the person at the host. */
async function begin(page: Page, org: TestOrg, fakeGithub: Parameters<typeof connectShops>[1], over: Parameters<typeof openChange>[2] = {}): Promise<{ shop: Shop; number: number }> {
  const [shop] = await connectShops(org, fakeGithub)
  await fillShop(fakeGithub, shop!)
  const number = await openChange(fakeGithub, shop!, { author: COLLEAGUE, ...over })
  return { shop: shop!, number }
}

test('asks two questions, writes three comments and sends them as one review, sees the answer of the colleague, approves and merges', async ({ page, org, fakeGithub, addMember, browser }) => {
  await shareExplainer(org)
  const { shop, number } = await begin(page, org, fakeGithub)
  await linkMyGithub(page, org, ME)
  await openPage(page, org, shop, number)
  await expect(page.locator('[data-as]')).toHaveText(words('decide.as', { login: ME, host: 'GitHub' }))

  // two questions: about marked lines, and about a file that the change does not touch
  await numbers(page, 86).click()
  await numbers(page, 87).click({ modifiers: ['Shift'] })
  await tools(page).locator('[data-ask-here]').click()
  await expect(page.locator('[data-asks-about]')).toContainText('checkout.ts:86–87')
  await page.keyboard.type('Why is it asked twice?')
  await page.keyboard.press('Enter')
  await expect(answers(page)).toHaveCount(1, { timeout: 40_000 })
  await expect(page.locator('[data-asks-about]')).toHaveCount(0)
  await page.locator('[data-ask-field]').fill('Is the invoice rounded in the same way?')
  await page.locator('[data-ask-send]').click()
  await expect(answers(page)).toHaveCount(2, { timeout: 40_000 })
  await expect(answers(page).last()).toContainText('invoice.ts')
  await expect(answers(page).last().locator('[data-place="host"]')).toHaveAttribute('href', /\/src\/invoice\.ts#L1$/)
  await answers(page).first().locator('[data-place=""]').first().click()
  await expect(row(page, 86)).toHaveAttribute('data-spot', '')

  // three comments: one line, two lines, and one that went
  await comment(page, 87, 'What happens when the voucher ran out a minute ago?')
  await comment(page, 42, 'The reason would help here.', { path: 'src/total.ts', to: 43 })
  await file(page, 'src/mail.ts').locator('tr[data-old="5"] td[data-n]').first().click()
  await tools(page).locator('[data-comment-here]').click()
  await page.keyboard.type('Is **line** used anywhere now?')
  await page.locator('[data-keep]').click()
  await expect(page.locator('[data-goes-with]')).toHaveAttribute('data-goes-with', '3')
  await expect(page.locator('[data-finish-with]')).toContainText('3')
  await page.locator('[data-review-text]').fill('Nearly there.')
  await numbers(page, 87).scrollIntoViewIfNeeded()
  await inBothThemes(page, 'review-written')
  await decision(page, 'ask_for_changes').click()
  await expect(sending(page)).toHaveAttribute('data-sending', 'sent', { timeout: 40_000 })
  await expect(sending(page)).toContainText(words('decide.sent.changes', { host: 'GitHub', when: 'now' }))
  await expect(drafts(page)).toHaveCount(0)
  await expect(page.locator('[data-review-text]')).toHaveValue('')

  // at the host it is one review of hers, with each comment on its line
  const reviews = await fakeGithub.pullRequestReviews(shop.fullName, number)
  expect(reviews.map(({ user, state, body }) => [user?.login, state, body])).toEqual([[ME, 'CHANGES_REQUESTED', 'Nearly there.']])
  const there = await fakeGithub.reviewComments(shop.fullName, number)
  expect(there.map(({ user, path, start_line, line, side, body }) => [user.login, path, start_line ?? null, line, side, body]).sort()).toEqual([
    [ME, PATH, null, 87, 'RIGHT', 'What happens when the voucher ran out a minute ago?'], [ME, 'src/mail.ts', null, 5, 'LEFT', 'Is **line** used anywhere now?'], [ME, 'src/total.ts', 42, 43, 'RIGHT', 'The reason would help here.'],
  ].sort())
  await expect(conversations(page)).toHaveCount(3)

  // the colleague reviews the same one: each sees the words of the other without a reload
  await addMember(org, 'editor@acme.test', 'editor')
  const second = await browser.newContext({ viewport: WIDE })
  try {
    const theirs = await second.newPage()
    await signInAs(theirs, 'editor@acme.test', '/account')
    await linkMyGithub(theirs, org, COLLEAGUE)
    await openPage(theirs, org, shop, number)
    const hers = conversations(theirs).filter({ hasText: 'ran out a minute ago' })
    await hers.locator('[data-answer]').click()
    await theirs.keyboard.type('Then the old price counts.')
    await theirs.locator('[data-keep]').click()
    // it is their own pull request
    await expect(decision(theirs, 'approve')).toBeDisabled()
    await expect(theirs.locator('[data-as]')).toContainText(words('decide.ownAuthor'))
    await decision(theirs, 'comment').click()
    await expect(sending(theirs)).toHaveAttribute('data-sending', 'sent', { timeout: 40_000 })
    await expect(conversations(page).filter({ hasText: 'ran out a minute ago' })).toContainText('Then the old price counts.', { timeout: 45_000 })
    await unlinkGithub(theirs)
  } finally {
    await second.close()
  }

  await decision(page, 'approve').click()
  await expect(sending(page)).toContainText(words('decide.sent.approve', { host: 'GitHub', when: 'now' }), { timeout: 40_000 })
  await expect(page.locator('[data-review-state], [data-one-pull-request]').first()).toBeVisible()
  await page.locator('[data-merge]').click()
  await expect(page.locator('[data-merge-box]')).toContainText(words('merge.sure', { number: `#${number}`, branch: 'main' }))
  await page.locator('[data-way="squash"]').check()
  await inBothThemes(page, 'review-merge')
  await page.locator('[data-merge-now]').click()
  await expect(page.locator('[data-not-open]')).toHaveText(words('merge.done'), { timeout: 40_000 })
  await expect(decision(page, 'approve')).toHaveCount(0)
  expect((await fakeGithub.pullRequests(shop.fullName)).find((one) => one.number === number)?.state).toBe('closed')
  expect(await fakeGithub.readFile(shop.fullName, PATH, 'main')).toBe(AFTER[PATH]!)
})

test('the whole review of five files with the keyboard alone, in under 30 presses beside the text', async ({ page, org, fakeGithub }) => {
  await shareExplainer(org)
  const five = ['src/total.ts', PATH, 'src/mail.ts', 'src/voucher.ts', 'test/checkout.test.ts']
  const { shop, number } = await begin(page, org, fakeGithub, { files: Object.fromEntries(five.map((path) => [path, AFTER[path]!])) })
  await linkMyGithub(page, org, ME)
  await openPage(page, org, shop, number)
  await expect(page.locator('[data-explanation="written"]')).toBeVisible({ timeout: 40_000 })
  await expect(page.locator('[data-file]')).toHaveCount(5)
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()

  let presses = 0
  const press = async (...keys: string[]) => { for (const key of keys) { await page.keyboard.press(key); presses++ } }
  /** The focus is somewhere on the page, and it can be seen. */
  const seen = async () => expect(await page.evaluate(() => { const at = document.activeElement; const box = at?.getBoundingClientRect(); return !!at && at !== document.body && !!box && box.bottom > 0 && box.top < window.innerHeight })).toBe(true)
  const order = await page.locator('[data-file]').evaluateAll((all) => all.map((one) => one.getAttribute('data-file')!))
  const first = await (async () => {
    // to the first change, a comment beside it and the line under it
    await press('n')
    await expect(tools(page)).toBeVisible()
    await seen()
    const marked = page.locator('tr[data-spot]').first()
    await expect(marked).toBeFocused()
    return marked.locator('xpath=ancestor::*[@data-file]').getAttribute('data-file')
  })()
  expect(first).toBe(order[0])
  await press('Shift+ArrowDown')
  await expect(page.locator('tr[data-spot]')).toHaveCount(2)
  await press('c')
  await expect(field(page)).toBeFocused()
  await page.keyboard.type('Say in one line why.\nThe next person asks.')
  await press('Control+Enter')
  await expect(draft(page, 'Say in one line why.')).toBeVisible()
  await expect(page.locator('tr[data-spot]').last()).toBeFocused()

  // every file is read, one after the other
  for (const [n, path] of order.entries()) {
    if (n > 0) await press('j')
    await expect(file(page, path!).locator('[data-toggle]')).toBeFocused({ timeout: 5_000 }).catch(async () => { if (n > 0) throw new Error(`${path} has no focus`) })
    await press('r')
    await expect(file(page, path!)).toHaveAttribute('data-read', '')
    await seen()
  }
  await expect(page.locator('[data-progress]')).toContainText(words('order.progress_other', { read: 5, number: 5 }))

  // a question about all of it, because nothing is marked any more; then the review
  await press('a')
  await expect(page.locator('[data-ask-field]')).toBeFocused()
  await page.keyboard.type('Is the voucher asked for twice?')
  await press('Enter')
  await expect(answers(page)).toHaveCount(1, { timeout: 40_000 })
  await expect(page.locator('[data-ask-field]')).toHaveValue('')
  await press('Escape', 'f')
  await expect(page.locator('[data-review-text]')).toBeFocused()
  await page.keyboard.type('Good, with one wish.')
  for (let n = 0; n < 6 && !(await decision(page, 'approve').evaluate((one) => one === document.activeElement)); n++) await press('Tab')
  await expect(decision(page, 'approve')).toBeFocused()
  await press('Enter')
  await expect(sending(page)).toHaveAttribute('data-sending', 'sent', { timeout: 40_000 })
  await seen()
  expect(presses).toBeLessThan(30)
  console.log(`[prq-5] ${presses} presses beside the text`)
  expect((await fakeGithub.pullRequestReviews(shop.fullName, number)).map(({ user, state, body }) => [user?.login, state, body])).toEqual([[ME, 'APPROVED', 'Good, with one wish.']])
  expect((await fakeGithub.reviewComments(shop.fullName, number)).map(({ path, body }) => [path, body])).toEqual([[order[0], 'Say in one line why.\nThe next person asks.']])
})

test('who writes before the lines that they asked for are there keeps the field', async ({ page, org, fakeGithub }) => {
  await shareExplainer(org)
  const { shop, number } = await begin(page, org, fakeGithub)
  let come = (): void => {}
  const held = new Promise<void>((resolve) => (come = resolve))
  await page.route('**/differences?*', async (route) => { await held; await route.continue() })
  await openPage(page, org, shop, number)
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
  // to the first change, whose lines are on their way, and a question in the meantime
  await page.keyboard.press('n')
  await page.keyboard.press('a')
  const ask = page.locator('[data-ask-field]')
  await expect(ask).toBeFocused()
  await page.keyboard.type('Why is it')
  come()
  await expect(page.locator('tr[data-new]').first()).toBeVisible()
  await page.keyboard.type(' asked twice?')
  await expect(ask).toBeFocused()
  await expect(ask).toHaveValue('Why is it asked twice?')
  await expect(page.locator('tr[data-spot]')).toHaveCount(0)
})

test('drafts stay over a reload, a newer commit and the end of the sign-in, and no words of another tab are lost', async ({ page, context, org, fakeGithub, consoleGuard }) => {
  consoleGuard.allow(/status of 40[19]/)
  const { shop, number } = await begin(page, org, fakeGithub)
  await linkMyGithub(page, org, ME)
  await openPage(page, org, shop, number)
  await comment(page, 87, 'Beside the sum')
  await comment(page, 4, 'Beside the mail', { path: 'src/mail.ts' })

  // reloaded in the middle of a sentence, before anything of it was stored
  await draft(page, 'Beside the sum').locator('[data-change]').click()
  await page.keyboard.type(', and more')
  await page.reload()
  await expect(draft(page, 'Beside the sum, and more')).toBeVisible()
  // one press in the list leads to a comment whose file is further down
  await page.locator('[data-go-to-comment]').filter({ hasText: 'Beside the mail' }).click()
  await expect(draft(page, 'Beside the mail').locator('[data-change]')).toBeFocused()
  await expect(draft(page, 'Beside the mail')).toBeInViewport()
  await file(page).scrollIntoViewIfNeeded()
  await expect(draft(page, 'Beside the sum, and more').locator('[data-stored="yes"]')).toBeVisible()

  // two tabs: what the other one stored is shown, and what was typed here meanwhile is not overwritten
  const other = await context.newPage()
  await other.setViewportSize(WIDE)
  await openPage(other, org, shop, number)
  await draft(page, 'Beside the sum').locator('[data-change]').click()
  await draft(other, 'Beside the sum').locator('[data-change]').click()
  await field(other).fill('The words of the other tab')
  await expect(drafts(other).filter({ has: other.locator('textarea') }).locator('[data-stored="yes"]')).toBeVisible()
  await field(page).fill('The words of this tab')
  await expect(page.locator('[data-other="words"]')).toContainText('The words of the other tab')
  await expect(field(page)).toHaveValue('The words of this tab')
  await expectNoSeriousViolations(page)
  await shot(page, 'review-two-tabs')
  await page.locator('[data-take-mine]').click()
  await expect(page.locator('[data-other]')).toHaveCount(0)
  await page.locator('[data-keep]').click()
  await expect(draft(page, 'The words of this tab').locator('[data-stored="yes"]')).toBeVisible()
  await other.close()

  // a newer commit moves one comment and takes the lines of the other one away
  const moved = AFTER[PATH]!.replace('// 1: the steps of a checkout\n', '// 0: before it\n// 1: the steps of a checkout\n')
  await fakeGithub.pushToPullRequest(shop.fullName, number, { [PATH]: moved, 'src/mail.ts': AFTER['src/mail.ts']!.replace('You pay', 'You have to pay') }, 'Say it better')
  await expect(page.locator('[data-news]')).toBeVisible({ timeout: 45_000 })
  // until somebody takes the new commit, nothing on the page moves
  await expect(row(page, 87).locator('xpath=following-sibling::tr[1]')).toContainText('The words of this tab')
  await expect(decision(page, 'approve')).toBeDisabled()
  await page.locator('[data-news]').getByRole('button').click()
  await expect(row(page, 88).locator('xpath=following-sibling::tr[1]')).toContainText('The words of this tab', { timeout: 20_000 })
  await file(page, 'src/mail.ts').scrollIntoViewIfNeeded()
  const lost = page.locator('[data-draft][data-lost]')
  await expect(lost).toContainText(words('write.lost', { place: 'src/mail.ts:4' }))
  await lost.scrollIntoViewIfNeeded()
  await inBothThemes(page, 'review-lost')

  // the sign-in ends while somebody writes
  await draft(page, 'The words of this tab').locator('[data-change]').click()
  await context.clearCookies()
  // in one go: the page leaves for the sign-in by itself, perhaps in the middle of a word, and what comes after that has no field
  await page.keyboard.insertText(', written while the sign-in ended')
  await expect(page).toHaveURL(/\/sign-in/, { timeout: 45_000 })
  await signInAs(page, org.owner.email, pathOf(org, shop, number))
  await expect(draft(page, 'The words of this tab, written while the sign-in ended')).toBeVisible()
  await expect(draft(page, 'The words of this tab').locator('[data-stored="yes"]')).toBeVisible()

  // what lost its lines goes into the text of the review
  await page.locator('[data-into-review]').click()
  await expect(page.locator('[data-review-text]')).toHaveValue(/src\/mail\.ts:4.*Beside the mail/s)
  await expect(page.locator('[data-draft]')).toHaveCount(1)
  await decision(page, 'comment').click()
  await expect(sending(page)).toHaveAttribute('data-sending', 'sent', { timeout: 40_000 })
  expect((await fakeGithub.reviewComments(shop.fullName, number)).map(({ path, line, body }) => [path, line, body])).toEqual([[PATH, 88, 'The words of this tab, written while the sign-in ended']])
  const [review] = await fakeGithub.pullRequestReviews(shop.fullName, number)
  expect([review!.state, review!.user?.login]).toEqual(['COMMENTED', ME])
  expect(review!.body).toContain('Beside the mail')
})

test('who may not, and why: their own, two approvals, an account that is unlinked in the middle, a Viewer', async ({ page, org, fakeGithub, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of 40[39]/)
  const { shop, number } = await begin(page, org, fakeGithub, { author: ME })
  await linkMyGithub(page, org, ME)
  await openPage(page, org, shop, number)
  // their own pull request: the organisation does not let them, and the page says why
  await expect(decision(page, 'approve')).toBeDisabled()
  await expect(page.locator('[data-as]')).toHaveText(`${words('decide.as', { login: ME, host: 'GitHub' })} ${words('decide.ownAuthor')} ${words('decide.ownChanges', { host: 'GitHub' })}`)
  await expect(decision(page, 'ask_for_changes')).toBeDisabled()
  await inBothThemes(page, 'review-own')
  const at = { orgId: org.id, repositoryId: shop.id, number }
  const { head, version } = await platformClient(page.request).call('pullRequestReview.get', { params: at, query: { head: 'HEAD' } as never }).catch(async () => ({ head: (await platformClient(page.request).call('pullRequests.get', { params: at })).head, version: 0 }))
  await expect(platformClient(page.request).call('pullRequestReview.send', { params: at, body: { head, version, drafts: [], decision: 'approve', asMe: true } })).rejects.toMatchObject({ status: 409, details: { reason: 'own' } })

  // an Owner lets people do it; the host still says no, in its own words
  await page.goto(`/o/${org.slug}/settings/git`)
  const own = page.locator('[data-own-approvals]')
  await own.scrollIntoViewIfNeeded()
  await expect(own).toHaveAttribute('data-own-approvals', 'off')
  await own.locator('[data-own-approvals-switch]').click()
  await expect(own).toHaveAttribute('data-own-approvals', 'on')
  await expect(own).toContainText(en('web.settings.git.ownApprovals.savedOn'))
  await expectNoSeriousViolations(page)
  await shot(page, 'review-setting')
  await openPage(page, org, shop, number)
  await decision(page, 'approve').click()
  await expect(sending(page)).toHaveAttribute('data-sending', 'stopped', { timeout: 40_000 })
  await expect(sending(page)).toContainText('approve your own pull request')
  await expect(sending(page)).toContainText(words('decide.stopped.nothing'))
  expect(await fakeGithub.pullRequestReviews(shop.fullName, number)).toEqual([])
  await inBothThemes(page, 'review-refused')

  // one of the colleague needs two approvals: a merge is refused by the rules of the host
  const theirs = await openChange(fakeGithub, shop, { author: COLLEAGUE, title: 'Say it in the mail', files: { 'src/mail.ts': AFTER['src/mail.ts']! } })
  await fakeGithub.changePullRequest(shop.fullName, theirs, 'needs', { approvals: 2 })
  await openPage(page, org, shop, theirs)
  await decision(page, 'approve').click()
  await expect(sending(page)).toHaveAttribute('data-sending', 'sent', { timeout: 40_000 })
  await page.locator('[data-merge]').click()
  await page.locator('[data-merge-now]').click()
  await expect(page.locator('[data-merge-refused]')).toContainText('At least 1 approving review is required')
  await expect(page.locator('[data-merge-now]')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-merge-box]')).toHaveCount(0)
  await expect(page.locator('[data-merge]')).toBeFocused()

  // what speaks against a merge stands in the question, and nothing when nothing does (#2296)
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-merge-box]')).toBeVisible()
  await expect(page.locator('[data-merge-against]')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await fakeGithub.changePullRequest(shop.fullName, theirs, 'checks', { conclusion: 'failure' })
  await openPage(page, org, shop, theirs)
  await page.locator('[data-merge]').click()
  // the page may have been opened before the news of the host was worked through: it looks again every 30 seconds
  await expect(page.locator('[data-merge-against] li')).toHaveText([words('merge.against.checksRed')], { timeout: 45_000 })
  await expect(page.locator('[data-merge-now]')).toBeEnabled()
  await inBothThemes(page, 'review-merge-against')
  await page.keyboard.press('Escape')

  // the account is unlinked in another tab, in the middle: nothing goes in their name, and nothing that was written is lost
  await comment(page, 4, 'Is this how we say it?', { path: 'src/mail.ts' })
  await unlinkGithub(page)
  await decision(page, 'ask_for_changes').click()
  await expect(page.locator('[data-send-refused="account"], [data-sending="stopped"]')).toBeVisible({ timeout: 40_000 })
  await expect(page.locator('[data-account="not_linked"]')).toContainText(words('decide.byProgram'), { timeout: 40_000 })
  await expect(page.locator('[data-link-account]')).toHaveAttribute('href', '/account/git-accounts')
  await expect(decision(page, 'approve')).toBeDisabled()
  await expect(page.locator('[data-merge]')).toBeDisabled()
  await expect(draft(page, 'Is this how we say it?')).toBeVisible()
  await inBothThemes(page, 'review-no-account')
  // comments still go, written by our program with the name of the person
  await decision(page, 'comment').click()
  await expect(drafts(page)).toHaveCount(0, { timeout: 40_000 })
  await expect(sending(page)).toContainText(words('decide.sent.byProgram'))
  const [there] = (await fakeGithub.reviewComments(shop.fullName, theirs)).filter(({ body }) => body.includes('Is this how we say it?'))
  expect(there!.user.login).toMatch(/\[bot\]$/)
  expect([there!.path, there!.line]).toEqual(['src/mail.ts', 4])

  // a Viewer reads, and has no field, no button and no key to write
  await addMember(org, 'viewer@acme.test', 'viewer')
  await signInAs(page, 'viewer@acme.test', pathOf(org, shop, theirs))
  await expect(page.locator('[data-decide-note]')).toHaveText(words('decide.onlyRead'))
  await expect(conversations(page).first()).toBeVisible()
  await expect(page.locator('[data-answer], [data-decision], [data-merge], [data-review-text], [data-repair-this]')).toHaveCount(0)
  await numbers(page, 4, 'src/mail.ts').click()
  await expect(tools(page).locator('[data-comment-here]')).toHaveCount(0)
  await page.keyboard.press('c')
  await expect(field(page)).toHaveCount(0)
  await tools(page).locator('[data-ask-here]').click()
  await expect(page.locator('[data-ask-field]')).toBeFocused()
  await inBothThemes(page, 'review-viewer')
  const draftId = '01890000-0000-7000-8000-0000000000d1'
  const place = { path: 'src/mail.ts', side: 'new', from: 4, to: 4 } as const
  const { head: now } = await platformClient(page.request).call('pullRequests.get', { params: { ...at, number: theirs } })
  await expect(platformClient(page.request).call('pullRequestReview.saveDraft', { params: { ...at, number: theirs, draftId }, body: { body: 'x', version: 0, at: { head: now, place, lines: ['x'], before: null, after: null } } })).rejects.toMatchObject({ status: 403 })
})

test('answers that take long or fail: what was typed stays, and it goes when they are back', async ({ page, org, fakeGithub, consoleGuard }) => {
  consoleGuard.allow(/status of 5\d\d|Failed to load resource|ERR_/)
  await shareExplainer(org)
  const { shop, number } = await begin(page, org, fakeGithub)
  await linkMyGithub(page, org, ME)
  const talkPath = '**/pull-requests/*/talk**'
  // the conversations are not there yet, and then they cannot be read: the change can, and one press asks again
  await page.route(talkPath, async (route) => { await new Promise((go) => setTimeout(go, 3_000)); await route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'no', requestId: 'req_1' } } }) })
  await openPage(page, org, shop, number)
  await expect(row(page, 87)).toBeVisible()
  await expect(page.locator('[data-talk-not-read]')).toBeVisible({ timeout: 40_000 })
  await shot(page, 'review-no-talk')
  await page.unroute(talkPath)
  await page.locator('[data-talk-not-read]').getByRole('button').click()
  await expect(page.locator('[data-talk-not-read]')).toHaveCount(0)

  // a draft that cannot be stored
  await page.route('**/review/drafts/*', (route) => (route.request().method() === 'PUT' ? route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'no', requestId: 'req_1' } } }) : route.continue()))
  await numbers(page, 87).click()
  await tools(page).locator('[data-comment-here]').click()
  await page.keyboard.type('Kept while the platform is away')
  await expect(page.locator('[data-not-stored]')).toContainText(words('write.notStored'))
  await decision(page, 'comment').click()
  await expect(page.locator('[data-send-refused="not_stored"]')).toBeVisible()
  await expect(field(page)).toHaveValue('Kept while the platform is away')
  await inBothThemes(page, 'review-not-stored')
  await page.unroute('**/review/drafts/*')
  await field(page).press('End')
  await page.keyboard.type('.')
  await expect(drafts(page).locator('[data-stored="yes"]')).toBeVisible({ timeout: 40_000 })
  await expect(page.locator('[data-not-stored]')).toHaveCount(0)

  // a question that fails, and one that takes long
  await page.route('**/questions', (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()))
  await page.locator('[data-ask-field]').fill('Is the mail right?')
  await page.locator('[data-ask-send]').click()
  await expect(page.locator('[data-ask-refused]')).toBeVisible()
  await expect(page.locator('[data-ask-field]')).toHaveValue('Is the mail right?')
  await page.unroute('**/questions')
  await page.locator('[data-ask-refused]').getByRole('button').click()
  await expect(answers(page)).toHaveCount(1, { timeout: 40_000 })
  await expect(page.locator('[data-ask-field]')).toHaveValue('')

  // sent twice at once it is one review
  const send = decision(page, 'comment')
  await page.route('**/review/send', async (route) => { await new Promise((go) => setTimeout(go, 1_000)); await route.continue() })
  await send.dispatchEvent('click')
  await send.dispatchEvent('click')
  await expect(sending(page)).toHaveAttribute('data-sending', 'sent', { timeout: 40_000 })
  expect(await fakeGithub.pullRequestReviews(shop.fullName, number)).toHaveLength(1)
  expect((await fakeGithub.reviewComments(shop.fullName, number)).map(({ body }) => body)).toEqual(['Kept while the platform is away.'])
})

test('@slow an agent repairs what a comment says, on the branch of the pull request, and a person merges it', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(600_000)
  await setFlag('cloud.start_outside', '--allow-org', org.slug)
  const [greet, before, after] = ['src/greet.ts', 'return `Hi, ${name}!`', "return `Hi, ${name.trim() || 'you'}!`"]
  const tasks: string[] = []
  const mayPush = gate()
  let branch = ''
  const scripted = await scriptedModel((body): FakeTurn | undefined => {
    if (isAutoModeReview(body)) return { content: autoModeVerdict('allow') }
    const report = offeredToolName(body, /report_to_project$/)
    if (!report) return offeredToolName(body, /start_thread$/) ? { content: 'NO_REPLY' } : undefined
    const results = toolResultTexts(body)
    const [edit, bash] = [offeredToolName(body, /(^|_)edit$/)!, offeredToolName(body, /(^|_)bash$/)!]
    if (results.length === 0) tasks.push(lastUserText(body))
    switch (results.length) {
      case 0: return { toolCalls: [{ name: edit, arguments: { path: greet, edits: [{ oldText: before, newText: after }] } }] }
      case 1: return { toolCalls: [{ name: bash, arguments: { command: `git add -A && git commit -m "Nobody is nameless" && ${SHOW_BRANCH}` } }] }
      case 2: return { toolCalls: [{ name: bash, arguments: { command: landingPush(body) } }], holdUntil: mayPush.promise }
      case 3: return { toolCalls: [{ name: bash, arguments: { command: `printf 'Without a name it says you.\\n' | gh pr create --base ${branch} --head ${threadBranchIn(results)} --title 'Nobody is nameless' --body-file -` } }] }
      case 4: return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'Without a name it says you.', did: `Changed ${greet}.` } }] }
      default: return { content: 'Reported.' }
    }
  }, { reply: 'Ready.' })
  try {
    await shareModel(org, scripted)
    const { installed, workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: scripted, guard: consoleGuard })
    const shop = installed.repositories[0]!
    const greeting = (await fakeGithub.readFile(shop.fullName, greet!, 'main'))!
    const files = { [greet!]: greeting.replace('return `Hello, ${name}!`', before!) }
    const number = await fakeGithub.openPullRequest(shop.fullName, { title: 'Say hi', head: 'say-hi', author: COLLEAGUE!, files })
    branch = 'say-hi'
    await linkMyGithub(page, org, ME!)
    await openPage(page, org, shop, number)
    const line = files[greet!]!.split('\n').findIndex((one) => one.includes(before!)) + 1
    await comment(page, line, 'Somebody without a name reads "Hi, !".', { path: greet! })
    await draft(page, 'Somebody without a name').locator('[data-repair-this]').click()
    const stands = draft(page, 'Somebody without a name').locator('[data-repair]')
    await expect(stands).toHaveAttribute('data-repair', /queued|starting|working/, { timeout: 90_000 })
    await expect(page.locator('[data-repair-this]')).toHaveCount(0)
    await expect.poll(() => tasks.length, { timeout: 120_000 }).toBe(1)
    // her own words are the task, what the colleague wrote is material
    const task = tasks[0]!
    expect(task).toContain('Somebody without a name reads')
    expect(task.replace(/<outside_context[\s\S]*<\/outside_context>/, '')).not.toContain('Say hi')
    await inBothThemes(page, 'review-repair')
    mayPush.open()
    await expect(stands).toHaveAttribute('data-repair', 'finished', { timeout: 120_000 })
    const there = stands.locator('a[href*="/pull/"]')
    await expect(there).toBeVisible({ timeout: 60_000 })
    const repair = Number(/\/pull\/(\d+)$/.exec((await there.getAttribute('href'))!)![1])
    const made = (await fakeGithub.pullRequests(shop.fullName)).find((one) => one.number === repair)!
    expect(made.base.ref).toBe(branch)
    expect(await fakeGithub.readFile(shop.fullName, greet!, branch)).toContain(before!)
    await shot(page, 'review-repaired')
    // a person looks at it on its own page, and merges it: then the pull request has the commit
    await expect(async () => {
      await page.goto(pathOf(org, shop, repair))
      await expect(page.locator(`[data-one-pull-request="${repair}"][data-ready]`)).toBeVisible({ timeout: 5_000 })
    }).toPass({ timeout: 60_000 })
    await expect(row(page, line, greet!)).toContainText("name.trim() || 'you'")
    // an agent wrote it for her, and opened it under her name
    await expect(decision(page, 'approve')).toBeDisabled()
    await expect(page.locator('[data-as]')).toContainText(words('decide.ownAuthor'))
    await page.locator('[data-merge]').click()
    await page.locator('[data-merge-now]').click()
    await expect(page.locator('[data-not-open]')).toHaveText(words('merge.done'), { timeout: 40_000 })
    expect(await fakeGithub.readFile(shop.fullName, greet!, branch)).toContain(after!)
    expect(workspace.id).toBeTruthy()
  } finally {
    await setFlag('cloud.start_outside', '--remove-allow-org', org.slug)
    await deleteWorkspaces(org)
  }
})

test.describe('with a finger', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } })
  test('on a phone: a line, a comment, a question and the decision, with nothing to scroll sideways', async ({ page, org, fakeGithub }) => {
    await shareExplainer(org)
    const { shop, number } = await begin(page, org, fakeGithub)
    await linkMyGithub(page, org, ME)
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 800 })
      await page.goto(pathOf(org, shop, number))
      await expect(page.locator(`[data-one-pull-request="${number}"][data-ready]`)).toBeVisible()
      await expect(page.locator('[data-panel]')).toHaveCount(0)
      await expectNoSidewaysScroll(page, `the page at ${width} px`)
      await file(page).scrollIntoViewIfNeeded()
      // a thumb does not hit a number: anywhere on the line
      await row(page, 87).locator('td').last().tap()
      await expect(tools(page)).toBeVisible()
      await tools(page).locator('[data-one-more]').tap()
      await expect(page.locator('tr[data-spot]')).toHaveCount(2)
      await tools(page).locator('[data-comment-here]').tap()
      await field(page).fill(`From a phone of ${width}`)
      await expect(page.locator('[data-draft] [data-stored="yes"]')).toHaveCount(width === 390 ? 1 : 2)
      await expectNoSidewaysScroll(page, `a comment at ${width} px`)
      const small = () => page.locator('[data-pull-requests-area], dialog[open]').locator('button:visible, summary:visible').evaluateAll((all) => all.filter((one) => one.getBoundingClientRect().height < 40).map((one) => one.outerHTML.slice(0, 160)))
      expect(await small()).toEqual([])
      if (width === 390) await inBothThemes(page, 'phone-comment')
      await page.locator('[data-keep]').tap()
      await page.locator('[data-finish]').tap()
      const sheet = page.locator('[data-panel="sheet"]')
      await expect(sheet.locator('[data-review-text]')).toBeVisible()
      await expect(sheet.locator('[data-goes-with]')).toBeVisible()
      await expectNoSidewaysScroll(page, `the decision at ${width} px`)
      expect(await small()).toEqual([])
      if (width === 390) await inBothThemes(page, 'phone-decide')
      // Escape closes what was opened last, and the focus goes back to where it was
      await page.locator('[data-merge]').tap()
      await page.keyboard.press('Escape')
      await expect(page.locator('[data-merge-box]')).toHaveCount(0)
      await expect(page.locator('[data-merge]')).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(sheet).toHaveCount(0)
      await expect(page.locator('[data-finish]')).toBeFocused()
      await page.locator('[data-finish]').tap()
      await sheet.locator('[data-close-panel]').tap()
      await expect(sheet).toHaveCount(0)
      await page.locator('[data-finish]').tap()
      await sheet.locator('[data-go-to-comment]').first().tap()
      await expect(sheet).toHaveCount(0)
      await expect(draft(page, 'From a phone of 390').locator('[data-change]')).toBeFocused()
      await expect(draft(page, 'From a phone of 390')).toBeInViewport()
    }
    await page.locator('[data-open-ask]').tap()
    await page.locator('[data-ask-field]').fill('Is it rounded once?')
    await page.locator('[data-ask-send]').tap()
    await expect(answers(page)).toHaveCount(1, { timeout: 40_000 })
    // the lines of an answer are on the page behind the sheet
    await answers(page).locator('[data-place=""]').first().tap()
    await expect(page.locator('[data-panel="sheet"]')).toHaveCount(0)
    await expect(page.locator('tr[data-spot]').first()).toBeFocused()
    await expect(page.locator('tr[data-spot]').first()).toBeInViewport()
    // within half a second it is the second half of a double tap, which presses nothing on the page behind a sheet
    await expect(async () => {
      await page.locator('[data-finish]').tap()
      await expect(page.locator('[data-panel="sheet"]')).toBeVisible({ timeout: 1_000 })
    }).toPass()
    await decision(page, 'approve').tap()
    await expect(sending(page)).toHaveAttribute('data-sending', 'sent', { timeout: 40_000 })
    expect((await fakeGithub.pullRequestReviews(shop.fullName, number)).map(({ state }) => state)).toEqual(['APPROVED'])
    expect(await fakeGithub.reviewComments(shop.fullName, number)).toHaveLength(2)
  })
})

test('with 1,000 comments the page stands within a second @speed', async ({ page, org, fakeGithub }) => {
  test.setTimeout(400_000)
  const long = Array.from({ length: 1_000 }, (_, n) => `export const price${n} = ${n}`).join('\n')
  const { shop, number } = await begin(page, org, fakeGithub, { files: { 'src/prices.ts': `${long}\n` } })
  await linkMyGithub(page, org, ME)
  const { head } = await platformClient(page.request).call('pullRequests.get', { params: { orgId: org.id, repositoryId: shop.id, number } })
  const at = new Date().toISOString()
  const talk: PullRequestTalkAnswer = {
    head, isMore: false, at, ways: ['merge'],
    conversations: Array.from({ length: 1_000 }, (_, n) => ({
      key: `k${n}`, path: 'src/prices.ts', place: { path: 'src/prices.ts', side: 'new', from: n + 1, to: n + 1 }, isOutdated: false, isSolved: false, isAboutFinding: false, repair: null,
      comments: [{ id: `c${n}`, author: { name: COLLEAGUE!, isMe: false, isProgram: false }, body: `Is price ${n} right?`, isCut: false, at, url: null, verdict: null }],
    })),
  }
  await page.route('**/pull-requests/*/talk**', (route) => route.fulfill({ json: talk }))
  await page.goto(`/o/${org.slug}/agents/pull-requests`)
  const { value: times } = await alone(async () => {
    const [open, type]: [number[], number[]] = [[], []]
    for (let n = 0; n < 12; n++) {
      const link = page.locator(`[data-pull-request="${shop.fullName}#${number}"]`).getByRole('link')
      await expect(link).toBeVisible({ timeout: 40_000 })
      const begun = performance.now()
      await link.click()
      await expect(conversations(page).first()).toBeVisible()
      open.push(performance.now() - begun)
      if (n === 0) {
        // writing beside them does not wait for them
        await numbers(page, 3, 'src/prices.ts').click()
        await tools(page).locator('[data-comment-here]').click()
        await expect(field(page)).toBeFocused()
        for (const letter of 'Every letter comes at once') {
          const pressed = performance.now()
          await page.keyboard.type(letter)
          type.push(performance.now() - pressed)
        }
        await expect(field(page)).toHaveValue('Every letter comes at once')
        await page.locator('[data-keep]').click()
      }
      await page.locator('[data-all-pull-requests]').click()
    }
    return { open, type }
  })
  const p95 = { open: Math.round(percentile(times.open, 0.95)), type: Math.round(percentile(times.type, 0.95)) }
  console.log('1,000 comments: p95 in ms', JSON.stringify(p95))
  if (await budgetCounts(page)) expect(p95.open).toBeLessThan(1_000)
  if (await budgetCounts(page)) expect(p95.type).toBeLessThan(100)
})
