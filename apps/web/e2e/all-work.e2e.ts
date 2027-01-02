/**
 * The page All work (CLI-8, docs/cloud/all-work.md) in the browser, on the local stack. The workspaces are rows of the database without a runner, so
 * their chats are what the test says; what really runs there is `all-work-runner.e2e.ts`, and the desktop app's page is
 * `apps/electron/e2e/all-work.e2e.ts`.
 *
 * - What waits comes first, over all workspaces, and nothing opens a workspace before somebody opens a chat. Filters, the search, also for what
 *   was put away, a reload, Back and two tabs. What changes is there a few seconds later.
 * - Answers: a choice, own words, yes and no; pressed twice, answered by somebody else, slow, refused, cut off and tried again, and a sign-in that ends
 *   while somebody types. Five answers with the keyboard alone.
 * - Who may only look, who is in another organisation, a personal space, the switch off. Guests: `apps/platform-api/test/all-work.integration.ts`.
 * - An organisation that does not answer keeps the others where they are.
 * - Odd names, 300 and 1,000 entries, 390 and 360 pixels, 200 % zoom, dark, axe.
 */
import type { Page } from '@playwright/test'
import { setFlag } from './support/admin.ts'
import { alone } from './support/alone.ts'
import { ago, allAwake, asking, entry, onlyOf, takesAnswers, tellWork } from './support/all-work.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signInAs, signInEnds, test, type TestOrg } from './support/fixtures.ts'
import { deletedForGood, madeUpWorkspaces } from './support/made-up-workspaces.ts'
import { budgetCounts, percentile } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'

const PROJECT = { id: 'p1', name: 'Exports' }
const pathOf = (org: { slug: string }) => `/o/${org.slug}/agents/work`
const rows = (page: Page) => page.getByTestId('all-work-row')
const row = (page: Page, title: string) => rows(page).filter({ hasText: title })
const card = (page: Page) => page.getByTestId('all-work-card').filter({ visible: true })
const group = (page: Page, name: string) => page.locator(`[data-work-group="${name}"]`)
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
/** `Control` also stands for the key of a Mac here: the browser of the test says that it is Linux. */
const NEXT = 'Control+j'

test.beforeEach(async ({ page, org }) => {
  await setFlag('cloud.handoff', '--allow-org', org.slug)
  await onlyOf(page, org)
})
test.afterEach(async ({ org }) => { await setFlag('cloud.handoff', '--remove-allow-org', org.slug) })

/** The example of the issue: two workspaces of the owner. */
async function shopAndTill(org: TestOrg, people: string[] = []) {
  const [shop, till] = await madeUpWorkspaces(org, org.owner.userId, ['shop-demo', 'till'], people)
  await tellWork(org, shop!.id, [
    asking('t1', 'Export in the time zone of the shop', 'Should old exports be made again?', ['No, only new ones', 'Yes'], {
      kind: 'thread', project: PROJECT, changedAt: ago(3), costUsd: 0.52, repository: 'acme/shop-demo', branch: 'feature/export-zone', result: 'The file uses the zone of the shop now and says so in its head.',
    }),
    entry('t2', 'Tests under a minute', { kind: 'thread', project: PROJECT, state: 'works', isInTurn: true, doing: 'Trying four parts beside each other', costUsd: 2.1 }),
    entry('t3', 'Voucher makes the total 0.00', { kind: 'thread', project: PROJECT, costUsd: 1.32, pullRequest: { number: 214, url: 'https://git.example.test/acme/shop-demo/pull/214', state: 'merged' } }),
  ])
  await tellWork(org, till!.id, [
    entry('c1', 'Rename the invoice fields', { state: 'waits', isWaiting: true, isInTurn: true, ask: { id: 'r1', kind: 'approve', does: 'run', text: 'bun run db:migrate --env test', reason: 'Adds the new fields' }, costUsd: 0.18, changedAt: ago(8) }),
    entry('c2', 'Notes for version 3.2', { costUsd: 0.05, result: 'The notes are in docs/notes-3.2.md.' }),
    entry('c3', 'Old invoices of the till', { isClosed: true, changedAt: ago(50 * 24 * 60) }),
  ])
  return { shop: shop!, till: till! }
}

test('what waits comes first, over all workspaces; filters, the search, a reload and Back; nothing opens a workspace', async ({ page, org }) => {
  test.slow()
  const { shop } = await shopAndTill(org)
  await allAwake(page, org)
  const opened: string[] = []
  page.on('request', request => { if (/\/workspaces\/[^/]+\/(start|rpc|connect)/.test(request.url())) opened.push(request.url()) })
  page.on('websocket', socket => { if (socket.url().includes('/rpc')) opened.push(socket.url()) })
  await page.setViewportSize({ width: 1440, height: 900 })

  // From the list of workspaces, where the number is
  await page.goto(`/o/${org.slug}/agents`)
  const way = page.locator('[data-open-all-work]')
  await expect(way.locator('[data-waiting]')).toHaveAttribute('data-waiting', '1')
  await way.click()
  await expect(page).toHaveURL(new RegExp(`${pathOf(org)}$`))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(en('allWork.title'))
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
  await expect(page).toHaveTitle(/All work/)
  await expect(rows(page)).toHaveCount(6)
  await expect(group(page, 'waits').getByTestId('all-work-row')).toHaveText([/Rename the invoice fields.*May it run bun run db:migrate --env test\?/, /Export in the time zone.*Should old exports be made again\?.*\$0\.52/])
  await expect(group(page, 'works').getByTestId('all-work-row')).toHaveText([/Tests under a minute.*shop-demo.*Trying four parts beside each other.*\$2\.10/])
  await expect(row(page, 'Voucher')).toContainText('#214 merged')
  await expect(page.getByTestId('all-work-chip-waits')).toHaveText(/2$/)
  await expect(page.getByTestId('all-work-chip-finished')).toHaveText(/2$/)
  // Nothing of a computer is offered where there is none
  await expect(page.getByTestId('all-work-chip-computer')).toHaveCount(0)
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await expectNoSeriousViolations(page)
    await shot(page, `all-work-${scheme}`)
  }

  await page.getByTestId('all-work-chip-works').click()
  await expect(rows(page)).toHaveCount(1)
  await page.getByTestId('all-work-chip-works').click()
  await expect(rows(page)).toHaveCount(6)
  // A thread, what it ended with, and one that was put away long ago
  for (const [words, titles] of [['export ZONE', ['Export in the time zone of the shop']], ['notes-3.2', ['Notes for version 3.2']], ['old invoices', ['Old invoices of the till']], ['exports', ['Export in the time zone of the shop', 'Tests under a minute', 'Voucher makes the total 0.00']]] as const) {
    await page.getByTestId('all-work-find').fill(words)
    await expect(page.getByText(en(`allWork.found_${titles.length === 1 ? 'one' : 'other'}`, { count: titles.length }))).toBeVisible()
    await expect.poll(async () => (await rows(page).evaluateAll(all => all.map(one => one.querySelector('[dir="auto"]')!.textContent))).sort()).toEqual([...titles].sort())
  }
  await page.getByTestId('all-work-find').fill('nothing has these words')
  await expect(page.getByTestId('all-work-nothing-found')).toBeVisible()
  await page.getByTestId('all-work-nothing-found').getByRole('button').click()
  await expect(rows(page)).toHaveCount(6)

  // A press shows it beside the list, another one opens it in its workspace; Back leads to the same place
  await row(page, 'Voucher').click()
  await expect(card(page)).toContainText('Voucher makes the total 0.00')
  await expect(card(page).getByTestId('all-work-pull-request')).toHaveAttribute('href', 'https://git.example.test/acme/shop-demo/pull/214')
  await expect(card(page).getByTestId('all-work-changes')).toHaveAttribute('href', `/o/${org.slug}/agents/w/${shop.id}?route=projects%2Fproject%2Fp1&thread=t3&show=changes`)
  expect(opened).toEqual([])
  await row(page, 'Voucher').press('Enter')
  await expect(page).toHaveURL(url => url.pathname === `/o/${org.slug}/agents/w/${shop.id}`)
  await page.goBack()
  await expect(card(page)).toContainText('Voucher makes the total 0.00')
  await page.reload()
  await expect(rows(page)).toHaveCount(6)
})

test('answers from the list: a choice, own words, yes; pressed twice, and what changes is there a few seconds later', async ({ page, org }) => {
  test.slow()
  const { shop, till } = await shopAndTill(org)
  await tellWork(org, till.id, [asking('c4', 'Which colour has the till?', 'Which colour should it have at night?')])
  await allAwake(page, org)
  const came = await takesAnswers(page, ['taken'], async ({ kind, id }, workspaceId) => {
    await tellWork(org, workspaceId, [entry(id, kind === 'thread' ? 'Export in the time zone of the shop' : id === 'c1' ? 'Rename the invoice fields' : 'Which colour has the till?', { kind, project: kind === 'thread' ? PROJECT : null, state: 'works', isInTurn: true, doing: 'Goes on with your answer' })])
  }, 400)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(pathOf(org))
  await expect(page.getByTestId('all-work-chip-waits')).toHaveText(/3$/)

  await row(page, 'Export in the time zone').click()
  await card(page).getByTestId('all-work-choice').first().dblclick()
  await expect(card(page).getByTestId('all-work-answered')).toHaveText(en('allWork.answered.taken'))
  await expect(group(page, 'works').getByTestId('all-work-row').filter({ hasText: 'Export in the time zone' })).toContainText('Goes on with your answer')
  // It stays beside the list although it moved
  await expect(card(page)).toContainText('Export in the time zone of the shop')

  await row(page, 'Which colour').click()
  await card(page).getByTestId('all-work-words').fill('  A dark blue.\nNot black. ')
  await card(page).getByTestId('all-work-send').click()
  await expect(page.getByTestId('all-work-chip-waits')).toHaveText(/1$/)

  await row(page, 'Rename the invoice').click()
  await expect(card(page).getByTestId('all-work-asked')).toContainText('bun run db:migrate --env test')
  await card(page).getByTestId('all-work-approve').click()
  await expect(page.getByTestId('all-work-chip-waits')).toHaveText(/0$/)
  expect(came).toEqual([
    { kind: 'thread', id: 't1', askId: 'words:t1', answer: { text: 'No, only new ones' } },
    { kind: 'chat', id: 'c4', askId: 'words:c4', answer: { text: 'A dark blue.\nNot black.' } },
    { kind: 'chat', id: 'c1', askId: 'r1', answer: { isAllowed: true } },
  ])

  // Somebody deletes one of the workspaces: what lies in it goes, without a reload
  await deletedForGood(shop)
  await expect(row(page, 'Voucher')).toHaveCount(0, { timeout: 15_000 })
  await expect(row(page, 'Notes for version')).toHaveCount(1)
})

test('five answers in two places with the keyboard alone', async ({ page, org }) => {
  test.slow()
  const [one, two] = await madeUpWorkspaces(org, org.owner.userId, ['shop-demo', 'till'])
  const at = (n: number) => asking(`q${n}`, `Question ${n}`, `Which one is it, ${n}?`, n % 2 ? ['The first', 'The second'] : [], { changedAt: ago(30 - n) })
  await tellWork(org, one!.id, [at(1), at(3), at(5)])
  await tellWork(org, two!.id, [at(2), at(4), entry('z', 'Finished long since')])
  const came = await takesAnswers(page)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(pathOf(org))
  await expect(page.getByTestId('all-work-chip-waits')).toHaveText(/5$/)
  for (const n of [1, 2, 3, 4, 5]) {
    await page.keyboard.press(NEXT)
    await expect(card(page)).toContainText(`Question ${n}`)
    await expect(card(page).locator('[data-first-answer]')).toBeFocused()
    if (n % 2 === 0) await page.keyboard.type('The one in the middle')
    await page.keyboard.press(n % 2 ? 'Enter' : 'Tab')
    if (n % 2 === 0) await page.keyboard.press('Enter')
    await expect(card(page).getByTestId('all-work-answered')).toHaveText(en('allWork.answered.taken'))
    await expect(card(page).getByRole('heading', { level: 2 })).toBeFocused()
  }
  expect(came.map(({ id, answer }) => [id, 'text' in answer && answer.text])).toEqual([['q1', 'The first'], ['q2', 'The one in the middle'], ['q3', 'The first'], ['q4', 'The one in the middle'], ['q5', 'The first']])
  await page.keyboard.press(NEXT)
  await expect(page.getByTestId('all-work-said')).toHaveText(en('allWork.nothingWaits'))

  // The list itself: arrows go through the rows, and only one of them is a stop of the Tab key
  await page.getByTestId('all-work-find').focus()
  await page.keyboard.press('ArrowDown')
  await expect(rows(page).first()).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(rows(page).nth(1)).toBeFocused()
  await page.keyboard.press('End')
  await expect(rows(page).last()).toBeFocused()
  expect(await rows(page).evaluateAll(all => all.filter(one => (one as HTMLElement).tabIndex === 0).length)).toBe(1)
})

test('an answer that comes late, is refused or cut off: the words stay, and "Try again" sends them', async ({ page, org, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (500|409|503|401)|ERR_CONNECTION_RESET/)
  const [shop] = await madeUpWorkspaces(org, org.owner.userId, ['shop-demo'])
  await tellWork(org, shop!.id, [asking('c1', 'Which colour has the till?', 'Which colour should it have at night?')])
  const came = await takesAnswers(page, [{ status: 500, code: 'internal' }, 'cut', { status: 409, code: 'conflict', reason: 'workspace_outdated' }, { status: 503, code: 'unavailable', reason: 'workspace_starting' }, 'over'], undefined, 1_500)
  const keys: (string | undefined)[] = []
  page.on('request', request => { if (/\/work\/answer$/.test(request.url())) keys.push(request.headers()['idempotency-key']) })
  await page.goto(pathOf(org))
  const words = card(page).getByTestId('all-work-words')
  // It sleeps, so its answer starts it
  await expect(card(page)).toContainText(en('allWork.ask.asleep'))
  await words.fill('A dark blue')
  await card(page).getByTestId('all-work-send').click()
  await expect(card(page)).toContainText(en('allWork.ask.waking'))
  await expect(words).toHaveAttribute('readonly', '')
  for (const why of ['failed', 'offline', 'outdated', 'starting'] as const) {
    await expect(card(page).getByTestId('all-work-failed')).toContainText(en(`allWork.refused.${why}`))
    await expect(words).toHaveValue('A dark blue')
    if (why === 'failed') await expectNoSeriousViolations(page)
    await card(page).getByTestId('all-work-try-again').click()
  }
  // Somebody else was first: the person is told, and has their words to copy
  await expect(card(page).getByTestId('all-work-answered')).toHaveText(en('allWork.answered.over'))
  await expect(card(page).getByTestId('all-work-lost-words')).toContainText('A dark blue')
  expect(came).toHaveLength(5)
  // An answer that nobody said anything about goes on with its key, so that it cannot be taken for that of somebody else; what was answered gets a new one
  expect(keys.every(key => key !== undefined)).toBe(true)
  expect(keys.map(key => keys.indexOf(key))).toEqual([0, 1, 1, 3, 3])

  // The next question of the same chat is not the one that was typed for
  await tellWork(org, shop!.id, [asking('c1', 'Which colour has the till?', 'And in the morning?', [], { ask: { id: 'words:other', kind: 'question', text: 'And in the morning?', choices: [] } })])
  await expect(card(page).getByTestId('all-work-asked')).toContainText('And in the morning?', { timeout: 15_000 })
  await expect(words).toHaveValue('')

  // The sign-in ends while somebody types
  await words.fill('A light yellow, as on the sign over the door')
  await page.unroute(/\/workspaces\/[^/]+\/work\/answer$/)
  await signInEnds(page, card(page).getByTestId('all-work-send'))
  await signInAs(page, org.owner.email, pathOf(org))
  await expect(page.getByText('A light yellow, as on the sign over the door')).toBeVisible()
})

test('who may only look, who is in another organisation, and the switch off', async ({ page, org, addMember, browser }) => {
  test.slow()
  const viewerId = await addMember(org, 'viewer@acme.test', 'viewer')
  const { till } = await shopAndTill(org)
  await madeUpWorkspaces(org, org.owner.userId, ['of the owner alone'])
  const context = await browser.newContext()
  const other = await context.newPage()
  await onlyOf(other, org)
  await signInAs(other, 'viewer@acme.test', pathOf(org))
  // On no workspace, so there is nothing
  await expect(other.getByTestId('all-work-empty')).toBeVisible()
  // Somebody who may only read starts nothing, so nothing invites them to
  await expect(other.getByTestId('all-work-empty')).toContainText(en('allWork.empty.aboutReader'))
  await expect(other.locator('[data-new-chat]')).toHaveCount(0)
  await expectNoSeriousViolations(other)
  await other.goto(`/o/${org.slug}/agents`)
  await expect(other.getByText(en('cloud.agents.descriptionReader'), { exact: true })).toBeVisible()
  await other.goto(pathOf(org))
  await expect(other.getByTestId('all-work-empty')).toBeVisible()
  const { systemSql } = await import('./specs/support/chat-turns.ts')
  await systemSql([`insert into workspace_access (workspace_id, user_id, org_id, role) values ('${till.id}', '${viewerId}', '${org.id}', 'viewer')`])
  await tellWork(org, till.id, [asking('c4', 'Which colour has the till?', 'Which colour should it have at night?', ['Blue'])])
  await expect(row(other, 'Which colour')).toHaveCount(1, { timeout: 15_000 })
  // It waits, but not for them
  await expect(other.getByTestId('all-work-chip-waits')).toHaveText(/0$/)
  await row(other, 'Which colour').click()
  await expect(card(other).getByTestId('all-work-asked')).toBeVisible()
  await expect(card(other).getByTestId('all-work-choice')).toHaveCount(0)
  await expect(card(other).getByTestId('all-work-words')).toHaveCount(0)
  await expect(row(other, 'Export in the time zone')).toHaveCount(0)

  await signInAs(other, 'owner@globex.test', pathOf(org))
  await expect(other.getByTestId('all-work')).toHaveCount(0)
  await context.close()

  await setFlag('cloud.handoff', '--remove-allow-org', org.slug)
  await expect.poll(async () => {
    await page.goto(`/o/${org.slug}/agents`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    return page.locator('[data-open-all-work]').count()
  }, { timeout: 60_000, intervals: [2_000] }).toBe(0)
  await page.goto(pathOf(org))
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.getByTestId('all-work')).toHaveCount(0)
})

test('a personal space: nothing yet, one, and the same repository in two workspaces', async ({ org, browser }) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const own = await context.newPage()
  await signInAs(own, 'member@acme.test')
  const { org: space } = await platformClient(own.request).call('me.personalSpace.create', {})
  const { user } = await platformClient(own.request).call('me.get', {})
  await setFlag('cloud.handoff', '--allow-org', space.slug)
  await onlyOf(own, space)
  const made = await madeUpWorkspaces(space, user.id, ['at home', 'on the way'])
  try {
    await own.goto(pathOf(space))
    await expect(own.getByTestId('all-work-empty')).toBeVisible()
    await expect(own.getByTestId('all-work')).not.toContainText(/organisation|colleague|admin/i)
    await shot(own, 'personal-empty')
    await expectNoSeriousViolations(own)
    const one = { repository: 'mia/shop', branch: 'feature/zone' }
    await tellWork(space, made[0]!.id, [asking('a', 'Export in the zone of the shop', 'Which zone?', ['Here'], one)])
    await expect(rows(own)).toHaveCount(1, { timeout: 15_000 })
    await tellWork(space, made[1]!.id, [asking('a', 'Export in the zone of the shop', 'Which zone?', ['Here'], one)])
    await expect(rows(own)).toHaveCount(2, { timeout: 15_000 })
    // The workspace tells the two apart, and an answer goes to the one that is open
    const answers = await takesAnswers(own)
    await rows(own).filter({ hasText: 'on the way' }).click()
    await expect(card(own)).toContainText('on the way')
    await expect(card(own)).toContainText('feature/zone')
    await shot(own, 'personal-two')
    await card(own).getByTestId('all-work-choice').click()
    await expect(card(own).getByTestId('all-work-answered')).toBeVisible()
    expect(answers).toHaveLength(1)
    await expect(own.getByTestId('all-work-chip-waits')).toHaveText(/1$/)
    expect(await sideways(own)).toEqual([])
    await expect(own.getByTestId('all-work')).not.toContainText(/organisation|colleague|admin/i)
  } finally {
    // The space of a person stays after the run
    for (const workspace of made) await deletedForGood(workspace)
    await setFlag('cloud.handoff', '--remove-allow-org', space.slug)
    await context.close()
  }
})

test('an organisation that does not answer, one that wants its own sign-in, and one that comes back', async ({ page, org, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (500|403)/)
  const hex = org.slug.split('-').at(-1)!
  const { org: made } = await platformClient(page.request).call('orgs.create', { body: { name: `Second ${hex}`, slug: `second-${hex}` } })
  const second = { ...made, owner: org.owner }
  await onlyOf(page, second)
  try {
    await setFlag('cloud.handoff', '--allow-org', second.slug)
    const [here] = await madeUpWorkspaces(org, org.owner.userId, ['shop-demo'])
    const [there] = await madeUpWorkspaces(second, org.owner.userId, ['warehouse'])
    await tellWork(org, here!.id, [asking('a', 'Question of the first', 'Yes?', ['Yes'])])
    await tellWork(second, there!.id, [asking('b', 'Question of the second', 'Yes?', ['Yes'])])
    let answers: 'fails' | 'locked' | 'works' = 'fails'
    await page.route(new RegExp(`/api/v1/orgs/${second.id}/work(\\?|$)`), route =>
      (answers === 'works' ? route.continue() : route.fulfill({ status: answers === 'fails' ? 500 : 403, json: { error: { code: answers === 'fails' ? 'internal' : 'sso_required', message: 'no', requestId: 'e2e' } } })))
    await page.goto(pathOf(org))
    await expect(row(page, 'Question of the first')).toHaveCount(1)
    const line = page.locator(`[data-testid="all-work-source"][data-source="${second.id}"]`)
    await expect(line).toHaveText(new RegExp(en('allWork.source.failed', { name: second.name })))
    await expectNoSeriousViolations(page)
    answers = 'locked'
    await line.getByTestId('all-work-source-again').click()
    await expect(line).toHaveAttribute('data-state', 'locked')
    await expect(line.getByTestId('all-work-source-open')).toHaveAttribute('href', new RegExp(`/o/${second.slug}`))
    // The page of this organisation stays where it is
    await expect(page).toHaveURL(new RegExp(`${pathOf(org)}$`))
    answers = 'works'
    await expect(row(page, 'Question of the second')).toHaveCount(1, { timeout: 60_000 })
    await expect(line).toHaveCount(0)
    await expect(row(page, 'Question of the second')).toContainText(`${second.name} · warehouse`)
  } finally {
    await setFlag('cloud.handoff', '--remove-allow-org', second.slug)
    const { deleteOrg } = await import('./support/fixtures.ts')
    await deleteOrg(second)
  }
})

test('@speed 300 and 1,000 entries, odd names, a phone and 200 % zoom', async ({ page, org }) => {
  test.slow()
  const places = await madeUpWorkspaces(org, org.owner.userId, Array.from({ length: 12 }, (_, n) => `place-${n}`))
  const odd = `<b>Größe</b> 😀 שלום & دفع "x" ${'w'.repeat(200)}`.slice(0, 200)
  for (const [n, place] of places.entries()) {
    await tellWork(org, place.id, Array.from({ length: 25 }, (_, i) => (i === 0 ? asking(`w${n}`, `Waits in ${n}`, 'Which one?', ['This', 'That']) : entry(`e${i}`, i === 1 && n === 0 ? odd : `Work ${n}-${i}`, { changedAt: ago(i + n), result: `What came of ${n}-${i}` }))))
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(pathOf(org))
  await expect(rows(page)).not.toHaveCount(0)
  /** From the press of a link to the list, as the person sees it. */
  const isFast = async (count: number) => {
    const { value: took } = await alone(async () => {
      const took: number[] = []
      for (let i = 0; i < 20; i++) {
        await page.goto(`/o/${org.slug}/agents`)
        await page.locator('[data-open-all-work] [data-waiting="12"]').waitFor()
        took.push(await page.evaluate(async wanted => {
          const from = performance.now()
          document.querySelector<HTMLElement>('[data-open-all-work]')!.click()
          while (!([...document.querySelectorAll('[data-testid="all-work-chip-waits"], [data-testid="all-work-chip-finished"]')].reduce((sum, one) => sum + Number(/\d+$/.exec(one.textContent!)![0]), 0) >= wanted)) await new Promise(requestAnimationFrame)
          return performance.now() - from
        }, count))
      }
      return took
    })
    const p95 = percentile(took, 0.95)
    console.log(`[all-work] ${count} entries: p95 ${p95} ms, ${took.map(Math.round).join(' ')}`)
    if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)
  }
  await isFast(300)
  await expect(row(page, 'שלום')).toBeVisible()
  await expect(page.locator('[data-testid="all-work"] b')).toHaveCount(0)
  await row(page, 'שלום').click()
  for (const [width, height] of [[1440, 900], [720, 450], [390, 844], [360, 740]] as const) {
    await page.setViewportSize({ width, height })
    expect(await sideways(page), `${width} pixels`).toEqual([])
    await shot(page, `odd-${width}`)
  }
  // On a phone one of the two is there: the list, or what was chosen in it
  await page.getByTestId('all-work-back').click()
  await expect(page.getByTestId('all-work-list')).toBeVisible()
  await row(page, 'Waits in 3').click()
  await expect(page.getByTestId('all-work-list')).toBeHidden()
  await expect(card(page)).toContainText('Waits in 3')
  await expectNoSeriousViolations(page)
  expect(await card(page).getByRole('button').evaluateAll(all => all.filter(one => one.getBoundingClientRect().height < 43.5).map(one => one.textContent))).toEqual([])
  await page.getByTestId('all-work-back').click()
  await expect(row(page, 'Waits in 3')).toBeFocused()

  for (const [n, place] of places.slice(0, 4).entries()) await tellWork(org, place.id, Array.from({ length: 175 }, (_, i) => entry(`m${i}`, `More ${n}-${i}`, { changedAt: ago(i / 10) })))
  await page.setViewportSize({ width: 1440, height: 900 })
  await isFast(1_000)
  await expect(page.getByTestId('all-work-more-finished')).toBeVisible()
  const before = await rows(page).count()
  await page.getByTestId('all-work-more-finished').click()
  await expect.poll(() => rows(page).count()).toBeGreaterThan(before)
})
