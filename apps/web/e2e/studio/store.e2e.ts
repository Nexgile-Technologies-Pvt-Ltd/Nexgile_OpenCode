/**
 * The app store (#1775) on the local stack:
 *
 * - The fifteen ready projects for every company (without the switch `studio.gaps.lib`), found by words and by their area, looked at before anybody uses one, and used: a project of one's own, with its
 *   tests and without a finding. With the keyboard, with axe in both themes, on a phone and at 320 px.
 * - A project of the organisation: an editor puts it in, what must not be there is named with its line, an admin sees it before the others
 *   and approves it, and a viewer looks and cannot use it.
 * - A newer version: who made a project from the older one hears of it, sees what is different, and takes it. What both changed is asked.
 * - Refused, taken out, brought back and deleted: what each person sees, and that the projects made from it stay.
 */
import type { Browser, Page, Route } from '@playwright/test'
import { filesOfReady, READY as ALL_READY } from '@nexgile/agent-spec/app-store'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { loseAnswers } from './support/lost-answers.ts'
import { projectPath } from './support/projects.ts'
import { filesOf, save } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, noGaps, openStudio, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  // with the group it is another page: ./store-all.e2e.ts
  await noGaps(page.request, org)
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

/** Those for every company. The ones for one industry stand behind a switch: ./store-all.e2e.ts. */
const READY = ALL_READY.filter(({ industry, needs }) => industry === undefined && needs === undefined)

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const storePath = (org: StudioOrg, rest = '') => `/o/${org.slug}/studio/store${rest}`
const cards = (page: Page, shelf: string) => page.locator(`[data-store-shelf="${shelf}"] [data-store-card]`)
const openStore = async (page: Page, org: StudioOrg, rest = '') => {
  await page.goto(storePath(org, rest))
  await expect(page.locator('[data-studio-store][data-ready]')).toBeVisible()
}
const idOf = (page: Page): string => /projects\/([0-9a-f-]{36})/.exec(page.url())![1]!
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
/** Another person of the organisation, in a browser of their own. */
async function as<T>(browser: Browser, email: string, use: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    await signInAs(page, email)
    return await use(page)
  } finally {
    await context.close()
  }
}
const menuEntry = async (page: Page, name: string) => {
  await page.getByRole('button', { name: en('studio.project.menu'), exact: true }).click()
  await page.locator(`[data-project-action="${name}"]`).click()
}

test('a ready project: found by words and by area, looked at, and used as a project of one’s own', async ({ page, org }) => {
  await page.goto(`/o/${org.slug}/studio`)
  await page.locator('[data-studio-store-link]').click()
  await expect(page.getByRole('heading', { level: 1, name: en('studio.store.title') })).toBeFocused()
  await expect(cards(page, 'ready')).toHaveCount(READY.length)
  await expect(cards(page, 'ready').locator('h3')).toHaveText(READY.map(({ title }) => title))
  await expect(page.locator('[data-store-none]')).toBeVisible()
  await shot(page, 'store')
  await expectAccessible(page)

  // The filters stand in the address, so a link shows the same, and Back takes them away
  await page.locator('[data-store-filter="finance"]').click()
  await expect(page).toHaveURL(/\?area=finance$/)
  await expect(cards(page, 'ready')).toHaveCount(READY.filter(({ area }) => area === 'finance').length)
  await page.locator('[data-store-alone]').check()
  await expect(cards(page, 'ready').locator('h3')).toHaveText(['Check an expense report'])
  await page.reload()
  await expect(cards(page, 'ready')).toHaveCount(1)
  await page.locator('[data-store-filter="all"]').click()
  await page.locator('[data-store-alone]').uncheck()
  await page.locator('[data-find-store]').fill('LEAVE request')
  await expect(cards(page, 'ready')).toHaveCount(1)
  await page.locator('[data-find-store]').fill('there is no such thing')
  await expect(page.locator('[data-found-none]')).toBeVisible()
  await page.locator('[data-find-store]').fill('leave')

  await cards(page, 'ready').getByRole('link', { name: 'Leave request' }).click()
  await expect(page).toHaveURL(/\/store\/ready\/leave-request$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Leave request' })).toBeFocused()
  await expect(page.locator('[data-workflow-canvas]')).toBeVisible()
  const tests = [...(await filesOfReady('leave-request')).keys()].filter((path) => path.startsWith('tests/')).length
  await expect(page.locator('[data-store-part="tests"] details')).toHaveCount(tests)
  const agent = page.locator('[data-store-fold="agent request-reader"]')
  await agent.locator('summary').click()
  await expect(agent.getByText(en('studio.store.agent.instructions'))).toBeVisible()
  await page.locator('[data-store-fold="rule leave"] summary').click()
  await expect(page.locator('[data-store-fold="rule leave"] [data-entry-field]').first()).toBeVisible()
  await shot(page, 'look')
  await expectAccessible(page)

  await page.locator('[data-store-use]').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel(en('studio.projects.title'))).toHaveValue('Leave request')
  await expect(dialog.locator('[data-store-need="model main"]')).toBeVisible()
  await expect(dialog.locator('[data-store-need="roles"]')).toContainText('manager')
  await shot(page, 'use')
  await dialog.getByLabel(en('studio.projects.title')).fill('Holidays at Acme')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/studio\/projects\/[0-9a-f-]{36}$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Holidays at Acme' })).toBeVisible()
  await expect(page.locator('[data-workflow-canvas]')).toBeVisible()
  await expect(page.locator('[data-package-findings]')).toHaveCount(0)
  const { files } = await filesOf(page.request, org, { id: idOf(page) })
  expect(files.filter(({ path }) => path.startsWith('tests/'))).toHaveLength(tests)
  expect(files.find(({ path }) => path === 'agent-package.yaml')!.content).toContain('name: holidays-at-acme')
})

test('each ready project can be looked at, and an address that is none says so', async ({ page, org }) => {
  test.slow()
  await page.setViewportSize({ width: 320, height: 640 })
  await openStore(page, org)
  await expectNoSidewaysScroll(page, 'the store at 320 px')
  await expectAccessible(page)
  await shot(page, 'phone-store')
  for (const { id, title } of READY) {
    await page.goto(storePath(org, `/ready/${id}`))
    await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible()
    // Whoever only talks with people has no flow: the page begins with what people can ask
    const hasFlow = [...(await filesOfReady(id)).keys()].some((path) => path.startsWith('workflows/'))
    await expect(page.locator(hasFlow ? '[data-workflow-canvas]' : '[data-store-part="talk"] [data-store-talk] li').first()).toBeVisible()
    await expect(page.locator('[data-workflow-canvas]')).toHaveCount(hasFlow ? 1 : 0)
    await expectNoSidewaysScroll(page, `${id} at 320 px`)
  }
  await expectAccessible(page)
  await shot(page, 'phone-look')
  for (const none of ['/ready/no-such-project', '/ready', '/ready/offer/more', '/ready/incoming-claims', '/not-an-id', '/00000000-0000-4000-8000-000000000000']) {
    await page.goto(storePath(org, none))
    await expect(page.locator('[data-not-found], [data-page="not-found"]').or(page.getByRole('heading', { name: en('web.shell.notFound.title') })).first(), none).toBeVisible()
  }
})

test('a project of the organisation: put in, kept out for what it holds, approved, used by another person, and only looked at by a viewer', async ({ page, org, addMember, browser }) => {
  test.slow()
  await addMember(org, 'admin@acme.test', 'admin')
  await addMember(org, 'editor@acme.test', 'editor')
  await addMember(org, 'viewer@acme.test', 'viewer')

  // An editor makes one, and forgets a password in it
  const entryPath = await as(browser, 'editor@acme.test', async (theirs) => {
    const client = platformClient(theirs.request)
    const { id } = await client.call('studio.store.use', { params: { orgId: org.id }, body: { from: { ready: 'enquiries' }, title: 'Our enquiries' } })
    const say = (line: string) => save(theirs.request, org, { id }, (files) => [...files.filter(({ path }) => path !== 'documents/how.md'), { path: 'documents/how.md', content: `---\nid: how\ntitle: How we do it\n---\nWe answer on the same day.\n${line}\n` }])
    await say(`password: ${'Zr8'}kQ2vLw9xTn4bHs7d`)
    await theirs.goto(projectPath(org, { id }))
    await menuEntry(theirs, 'putIn')
    const dialog = theirs.getByRole('dialog')
    await dialog.getByRole('button', { name: en('studio.store.putIn.button') }).click()
    // What is missing is said at the field, and the first one has the focus
    await expect(dialog.locator('[aria-invalid="true"]').first()).toBeFocused()
    await dialog.locator('textarea').first().fill('Reads what somebody wants to know, and drafts the answer.')
    await dialog.locator('[data-store-area-choice]').selectOption('sales')
    await dialog.getByRole('button', { name: en('studio.store.putIn.button') }).click()
    const place = dialog.locator('[data-store-place]')
    await expect(place).toHaveCount(1)
    await expect(place.getByRole('link')).toHaveText('documents/how.md, line 6')
    await expect(place).toContainText('a key or a password')
    expect(await dialog.textContent()).not.toContain('kQ2vLw9x')
    await expectNoSeriousViolations(theirs)

    // It is a text of the company now, but it says where a system is, and names somebody who works there
    await say('Look into http://crm.acme.internal/leads, or ask owner@acme.test.')
    await theirs.goto(projectPath(org, { id }))
    await menuEntry(theirs, 'putIn')
    await dialog.locator('textarea').first().fill('Reads what somebody wants to know, and drafts the answer.')
    await dialog.locator('[data-store-area-choice]').selectOption('sales')
    await dialog.getByRole('button', { name: en('studio.store.putIn.button') }).click()
    await expect(dialog.locator('[data-store-place="address"]')).toContainText('http://crm.acme.internal')
    await expect(dialog.locator('[data-store-place="person"]')).toContainText('owner@acme.test')
    await expectNoSeriousViolations(theirs)
    await shot(theirs, 'kept-out')

    await say('Ask the head of sales when you are not sure.')
    await theirs.goto(projectPath(org, { id }))
    await menuEntry(theirs, 'putIn')
    await dialog.locator('textarea').first().fill('Reads what somebody wants to know, and drafts the answer.')
    await dialog.locator('[data-store-area-choice]').selectOption('sales')
    await dialog.getByRole('button', { name: en('studio.store.putIn.button') }).click()
    await expect(theirs).toHaveURL(/\/studio\/store\/[0-9a-f-]{36}$/)
    await expect(theirs.locator('[data-store-decide="waiting"]')).toContainText(en('studio.store.say.waiting'))
    await expect(theirs.locator('[data-store-do="approve"], [data-store-use]')).toHaveCount(0)
    return new URL(theirs.url()).pathname
  })

  await as(browser, 'viewer@acme.test', async (theirs) => {
    await openStore(theirs, org)
    await expect(cards(theirs, 'own')).toHaveCount(0)
    await theirs.goto(entryPath)
    await expect(theirs.getByRole('heading', { name: en('web.shell.notFound.title') })).toBeVisible()
  })

  await as(browser, 'admin@acme.test', async (theirs) => {
    await openStore(theirs, org)
    await expect(cards(theirs, 'open')).toHaveCount(1)
    await shot(theirs, 'to-decide')
    await cards(theirs, 'open').getByRole('link').click()
    await theirs.locator('[data-store-do="approve"]').click()
    await expect(theirs.locator('[data-store-do="withdraw"]')).toBeVisible()
    await expect(theirs.locator('[data-store-use]')).toBeVisible()
  })

  await as(browser, 'viewer@acme.test', async (theirs) => {
    await openStore(theirs, org)
    await cards(theirs, 'own').getByRole('link', { name: 'Our enquiries' }).click()
    await expect(theirs.getByText(en('studio.store.onlyLook'))).toBeVisible()
    await expect(theirs.locator('[data-store-use], [data-store-do]')).toHaveCount(0)
    await expect(theirs.locator('[data-workflow-canvas]')).toBeVisible()
  })

  await openStore(page, org)
  await cards(page, 'own').getByRole('link', { name: 'Our enquiries' }).click()
  await page.locator('[data-store-use]').click()
  await page.getByRole('dialog').getByRole('button', { name: en('studio.projects.make') }).click()
  await expect(page).toHaveURL(/\/studio\/projects\/[0-9a-f-]{36}$/)
  await expect(page.locator('[data-workflow-canvas]')).toBeVisible()
  await expect(page.locator('[data-package-findings]')).toHaveCount(0)
})

test('the answer to a newer version gets lost: the project has it, so nobody is asked again', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/ERR_FAILED/)
  const client = platformClient(page.request)
  const params = { orgId: org.id }
  const own = await client.call('studio.store.use', { params, body: { from: { ready: 'enquiries' }, title: 'Our enquiries' } })
  const putIn = async (version: number, more: object = {}) => {
    const entry = await client.call('studio.store.putIn', { params, body: { projectId: own.id, version, title: 'Our enquiries', description: 'Answers what people ask.', area: 'sales', ...more } })
    return client.call('studio.store.decide', { params: { ...params, entryId: entry.id, number: entry.open!.number }, body: { decision: 'approve' } })
  }
  const entry = await putIn(1)
  const made = await client.call('studio.store.use', { params, body: { from: { entryId: entry.id, number: 1 }, title: 'Enquiries of the north' } })
  await save(page.request, org, own, (files) => files.map((file) => (file.path === 'workflows/enquiry.yaml' ? { ...file, content: file.content.replace(/^title: .*$/m, 'title: Answer within a day') } : file)))
  await putIn(2, { entryId: entry.id })
  await page.goto(projectPath(org, made))
  const line = await loseAnswers(page, /\/store\/take$/)
  await page.locator('[data-store-newer="2"] [data-store-take="ask"]').click()
  await expect(page.locator('[data-project-version="2"]')).toBeVisible()
  await expect(page.locator('[data-store-newer]')).toHaveCount(0)
  // the browser asks twice more by itself, with the same key
  expect([line.lost(), (await filesOf(page.request, org, made)).version]).toEqual([3, 2])
})

test('a newer version: the project hears of it, sees what is different and takes it, and is asked where both changed the same', async ({ page, org, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/409 \(Conflict\)/)
  const client = platformClient(page.request)
  const params = { orgId: org.id }
  const own = await client.call('studio.store.use', { params, body: { from: { ready: 'enquiries' }, title: 'Our enquiries' } })
  const putIn = async (version: number, more: object = {}) => {
    const entry = await client.call('studio.store.putIn', { params, body: { projectId: own.id, version, title: 'Our enquiries', description: 'Answers what people ask.', area: 'sales', ...more } })
    return client.call('studio.store.decide', { params: { ...params, entryId: entry.id, number: entry.open!.number }, body: { decision: 'approve' } })
  }
  const entry = await putIn(1)
  const made = await client.call('studio.store.use', { params, body: { from: { entryId: entry.id, number: 1 }, title: 'Enquiries of the north' } })
  const titled = (project: { id: string }, title: string) => save(page.request, org, project, (files) => files.map((file) => (file.path === 'workflows/enquiry.yaml' ? { ...file, content: file.content.replace(/^title: .*$/m, `title: ${title}`) } : file)))

  await page.goto(projectPath(org, made))
  await expect(page.locator('[data-workflow-canvas]')).toBeVisible()
  await expect(page.locator('[data-store-newer]')).toHaveCount(0)

  await titled(own, 'Answer an enquiry on the same day')
  await putIn(2, { entryId: entry.id, note: 'It has a better name.' })
  await page.reload()
  const note = page.locator('[data-store-newer="2"]')
  await expect(note).toContainText('It has a better name.')
  await shot(page, 'newer')
  await expectNoSeriousViolations(page)
  await note.locator('[data-store-newer-look]').click()
  await expect(page.locator('[data-store-part="different"] [data-in-words]')).toContainText('Answer an enquiry on the same day')
  await shot(page, 'different')
  await page.goBack()
  await note.locator('[data-store-take="ask"]').click()
  await expect(page.locator('[data-project-version="2"]')).toBeVisible()
  await expect(note).toHaveCount(0)
  await expect(page.locator('[data-project-version]')).toBeVisible()
  expect((await filesOf(page.request, org, made)).files.find(({ path }) => path === 'workflows/enquiry.yaml')!.content).toContain('title: Answer an enquiry on the same day')

  // Both give it another name
  await titled(own, 'Answer within a day')
  await putIn(3, { entryId: entry.id })
  await titled(made, 'The north answers')
  await page.reload()
  const third = page.locator('[data-store-newer="3"]')
  await third.locator('[data-store-take="ask"]').click()
  await expect(third.locator('[data-store-both]')).toContainText('workflows/enquiry.yaml')
  await shot(page, 'both')
  await expectAccessible(page)
  expect((await filesOf(page.request, org, made)).version).toBe(3)
  await third.locator('[data-store-take="ours"]').click()
  await expect(third).toHaveCount(0)
  expect((await filesOf(page.request, org, made)).files.find(({ path }) => path === 'workflows/enquiry.yaml')!.content).toContain('title: The north answers')
})

test('refused with a reason, taken out, brought back and deleted: the projects made from it stay', async ({ page, org, addMember, browser }) => {
  test.slow()
  await addMember(org, 'editor@acme.test', 'editor')
  const client = platformClient(page.request)
  const params = { orgId: org.id }
  const entryPath = await as(browser, 'editor@acme.test', async (theirs) => {
    const theirClient = platformClient(theirs.request)
    const { id } = await theirClient.call('studio.store.use', { params, body: { from: { ready: 'expenses' }, title: 'Travel costs' } })
    const { id: entryId } = await theirClient.call('studio.store.putIn', { params, body: { projectId: id, version: 1, title: 'Travel costs', description: 'Checks receipts.', area: 'finance' } })
    return storePath(org, `/${entryId}`)
  })

  await page.goto(entryPath)
  await page.locator('[data-store-do="refuse"]').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: en('studio.store.refuse.button') }).click()
  await expect(dialog.locator('[data-words-missing]')).toBeVisible()
  await dialog.locator('textarea').fill('Say which limits it uses.')
  await dialog.getByRole('button', { name: en('studio.store.refuse.button') }).click()
  await expect(page.locator('[data-store-decide="refused"] [data-store-reason]')).toHaveText('Say which limits it uses.')

  await as(browser, 'editor@acme.test', async (theirs) => {
    await openStore(theirs, org)
    await expect(cards(theirs, 'open').locator('[data-store-state="refused"]')).toBeVisible()
    await cards(theirs, 'open').getByRole('link').click()
    await expect(theirs.locator('[data-store-reason]')).toHaveText('Say which limits it uses.')
    await theirs.locator('[data-store-do="takeBack"]').click()
    await theirs.getByRole('dialog').getByRole('button', { name: en('studio.store.takeBack.button') }).click()
    await expect(theirs.locator('[data-studio-store][data-ready]')).toBeVisible()
    await expect(cards(theirs, 'open')).toHaveCount(0)
  })

  const own = await client.call('studio.store.use', { params, body: { from: { ready: 'offer' }, title: 'Offers' } })
  const { id: entryId } = await client.call('studio.store.putIn', { params, body: { projectId: own.id, version: 1, title: 'Offers', description: 'Writes offers.', area: 'sales' } })
  await client.call('studio.store.decide', { params: { ...params, entryId, number: 1 }, body: { decision: 'approve' } })
  const made = await client.call('studio.store.use', { params, body: { from: { entryId, number: 1 }, title: 'Offers of the south' } })

  await page.goto(storePath(org, `/${entryId}`))
  await page.locator('[data-store-do="withdraw"]').click()
  await dialog.getByRole('button', { name: en('studio.store.withdraw.button') }).click()
  await expect(page.locator('[data-store-decide="withdrawn"]')).toBeVisible()
  await expect(page.locator('[data-store-use]')).toHaveCount(0)
  await as(browser, 'editor@acme.test', async (theirs) => {
    await openStore(theirs, org)
    await expect(cards(theirs, 'own')).toHaveCount(0)
  })
  await page.locator('[data-store-do="bringBack"]').click()
  await expect(page.locator('[data-store-use]')).toBeVisible()
  await page.locator('[data-store-do="withdraw"]').click()
  await dialog.getByRole('button', { name: en('studio.store.withdraw.button') }).click()
  await page.locator('[data-store-do="delete"]').click()
  await dialog.getByRole('button', { name: en('studio.store.delete.button') }).click()
  await expect(page.locator('[data-studio-store][data-ready]')).toBeVisible()
  await expect(page.locator('[data-store-withdrawn]')).toHaveCount(0)
  await page.goto(projectPath(org, made))
  await expect(page.locator('[data-workflow-canvas]')).toBeVisible()
  await expect(page.locator('[data-store-newer]')).toHaveCount(0)
})

test('a store that stood open shows what others have done since when the person comes back to it, and keeps what it shows when nothing answers', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/ERR_FAILED/)
  const client = platformClient(page.request)
  const params = { orgId: org.id }
  const own = await client.call('studio.store.use', { params, body: { from: { ready: 'offer' }, title: 'Offers' } })
  const putIn = (title: string) => client.call('studio.store.putIn', { params, body: { projectId: own.id, version: 1, title, description: 'Writes offers.', area: 'sales' } })
  const entry = await putIn('Offers of the north')
  let reads = 0
  page.on('request', (one) => { if (new URL(one.url()).pathname.endsWith('/studio/store')) reads++ })
  const back = () => page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await page.clock.install()

  // the store itself: a second project stands there without a reload, and the words in the search stay
  await openStore(page, org)
  const list = page.locator('[data-studio-store]')
  await expect(list.getByRole('heading', { name: 'Offers of the north' })).toBeVisible()
  const second = await client.call('studio.store.use', { params, body: { from: { ready: 'offer' }, title: 'More offers' } })
  await client.call('studio.store.putIn', { params, body: { projectId: second.id, version: 1, title: 'Offers of the south', description: 'Writes offers.', area: 'sales' } })
  const before = reads
  // only a moment later nothing is asked again
  await page.clock.runFor(5_000)
  await back()
  expect(reads).toBe(before)
  await page.clock.runFor(30_000)
  await back()
  await expect(list.getByRole('heading', { name: 'Offers of the south' })).toBeVisible()
  expect(reads).toBe(before + 1)

  // a line that is lost takes nothing away, and the next time it is there again
  const lost = (route: Route) => route.abort('failed')
  await page.route(/\/studio\/store$/, lost)
  await page.clock.runFor(30_000)
  await back()
  await expect.poll(() => reads).toBeGreaterThan(before + 1)
  await expect(list.getByRole('heading', { name: 'Offers of the south' })).toBeVisible()
  await expect(page.locator('main').getByRole('button', { name: en('common.retry') })).toHaveCount(0)
  await page.unroute(/\/studio\/store$/, lost)

  // one project of it, which somebody approves meanwhile
  await page.goto(storePath(org, `/${entry.id}`))
  const state = page.locator('main [data-store-state]').first()
  await expect(state).toHaveAttribute('data-store-state', 'waiting')
  const heading = page.getByRole('heading', { level: 1 })
  await heading.evaluate((one) => { one.setAttribute('data-same-page', '') })
  await client.call('studio.store.decide', { params: { ...params, entryId: entry.id, number: 1 }, body: { decision: 'approve' } })
  await page.clock.runFor(31_000)
  await back()
  await expect(state).toHaveCount(0)
  // the page was not taken away for it
  await expect(page.locator('[data-same-page]')).toBeVisible()
})
