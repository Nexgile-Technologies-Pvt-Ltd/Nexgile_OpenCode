/**
 * Tests from real cases in Studio (QUA-3, docs/agents/case-tests.md) on the local stack: a Runtime proposes them, and an editor takes them over
 * or declines them. The Runtime is made up and speaks the real messages; with the real program:
 * `apps/platform-api/src/studio/runtimes/__tests__/real-runtime.integration.ts`.
 */
import type { APIRequestContext, Page } from '@playwright/test'
import { MadeUpRuntime } from '../../../platform-api/src/studio/runtimes/__tests__/made-up-runtime.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signedInRequestContext, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { stack } from '../support/stack.ts'
import { loseAnswers, serverAway } from './support/lost-answers.ts'
import { example, makeProject } from './support/projects.ts'
import { filesOf } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'
import { testsPath } from './support/tests.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'qua', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'qua', false)
  await leaveStudio(page, org)
})

const FILES = example('refund')
const LAMP = 'A lamp that arrived broken is paid back'
/** What a case in a Runtime gives. Every person in it is made up. */
const testOf = (id: string, title = LAMP, workflow = 'refund'): string => `# Made from a real case. Its personal data was replaced by made-up data before it left the Runtime.
id: ${id}
title: ${JSON.stringify(title)}
description: The agent refused it, because it read the date of the letter as the day of delivery.
workflow: ${workflow}
at: "2026-12-01T09:00:00Z"
start:
  ledgerly:
    invoices:
      - { invoiceId: INV-7, customerId: C-1, amount: "120.00", status: paid }
input:
  invoiceId: INV-7
  letter: The lamp arrived broken. I want my money back. Ella Winter
expect:
  result: booked
  actions:
    - { action: book-refund, times: 1 }
`
async function connect(request: APIRequestContext, org: StudioOrg, name = 'Finance <b>Köln</b>'): Promise<MadeUpRuntime> {
  const { pairing } = await platformClient(request).call('studio.runtimes.create', { params: { orgId: org.id }, body: { name } })
  const runtime = new MadeUpRuntime({ fetch: (url, init) => fetch(url.replace('http://api.test', stack.api), init) }, { get now() { return Date.now() } })
  expect((await runtime.pair(pairing.code)).status).toBe(200)
  await runtime.news()
  return runtime
}
async function propose(runtime: MadeUpRuntime, file: string): Promise<string> {
  const id = crypto.randomUUID()
  const answer = await runtime.send('POST', '/cases', JSON.stringify({ id, package: 'refund', version: '1.0.0', digest: 'c'.repeat(64), test: file }))
  expect([answer.status, answer.body]).toEqual([200, { problem: null }])
  return id
}
const proposedPath = (org: StudioOrg, project: { id: string }, proposal?: string) => testsPath(org, project, { page: 'proposed', ...(proposal && { proposal }) })
const line = (page: Page, id: string) => page.locator(`[data-proposed="${id}"]`)
const done = (page: Page) => page.locator('[data-tests-done]')
async function inBothThemes(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}

test('an editor finds a proposed test, reads it, takes it over, and it is a file of the project', async ({ page, org }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  const project = await makeProject(page.request, org, 'Refund a customer', FILES)
  const runtime = await connect(page.request, org)
  await page.goto(testsPath(org, project))
  await expect(page.locator('[data-proposed-waiting="0"]')).toHaveText('No proposed test waits for a decision.')
  const [lamp, sofa] = [await propose(runtime, testOf('lamp-arrived-broken')), await propose(runtime, testOf('sofa-stained', 'A sofa with a stain is <i>not</i> paid back'))]
  // whoever comes back to the window sees it
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.locator('[data-proposed-waiting="2"]')).toHaveText('2 proposed tests wait for a decision.')
  await page.locator('[data-to-proposed]').click()
  await expect(page.getByRole('heading', { name: 'Tests from real cases', level: 2 })).toBeFocused()
  await expect(page.locator('[data-proposed]')).toHaveCount(2)
  await expect(line(page, lamp)).toContainText('Ran in Finance <b>Köln</b> with refund 1.0.0.')
  await expect(line(page, sofa)).toContainText('A sofa with a stain is <i>not</i> paid back')
  await inBothThemes(page)
  await page.screenshot({ path: test.info().outputPath('list.png') })

  await line(page, lamp).getByRole('link').click()
  await expect(page.getByRole('heading', { name: LAMP })).toBeFocused()
  await expect(page.locator('[data-proposed-path]')).toHaveText('Taken over, it is the file tests/lamp-arrived-broken.yaml.')
  await expect(page.locator('pre')).toContainText('letter: The lamp arrived broken. I want my money back. Ella Winter')
  await expect(page.locator('[data-tests-part="problems"]'), 'it fits in the project').toHaveCount(0)
  await inBothThemes(page)
  await page.screenshot({ path: test.info().outputPath('one.png'), fullPage: true })
  // two presses are one
  await page.locator('[data-take-over]').dblclick()
  await expect(done(page)).toHaveText('The test is in the project now: tests/lamp-arrived-broken.yaml, in version 2. It runs with all other tests.')
  await expect(page.getByRole('heading', { name: LAMP })).toBeFocused()
  await expect(page.locator('[data-take-over], [data-decline]')).toHaveCount(0)
  await expect(page.locator('[data-proposed-decided]')).toContainText('In version 2 it is the file tests/lamp-arrived-broken.yaml.')
  const { version, files } = await filesOf(page.request, org, project)
  expect([version, files.find(({ path }) => path === 'tests/lamp-arrived-broken.yaml')?.content]).toEqual([2, testOf('lamp-arrived-broken')])
  await inBothThemes(page)

  await page.locator('[data-tests-back]').click()
  await expect(page.locator('[data-tests-part="waiting"] [data-proposed]')).toHaveCount(1)
  await page.locator('[data-decided="1"] summary').click()
  await expect(line(page, lamp).locator('[data-proposed-state="taken"]')).toHaveText('Taken over')
  await line(page, lamp).getByRole('link').click()
  await page.locator('[data-taken-file]').click()
  await expect(page).toHaveURL(/\/code\?file=tests%2Flamp-arrived-broken\.yaml/)
  await expect(page.getByText('Ella Winter')).toBeVisible()
  // the page with all tests counts it as one of the package
  await page.goto(testsPath(org, project))
  await expect(page.locator('[data-proposed-waiting="1"]')).toBeVisible()
  await expect(page.locator('[data-tests-part="package"]')).toContainText('Written by hand: 3.')
})

test('a declined one stays, and somebody can still take it over; a test that does not fit says what is wrong with it', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', FILES)
  const runtime = await connect(page.request, org)
  const id = await propose(runtime, testOf('old-workflow', 'A case of a workflow that has another name now', 'refund-by-hand'))
  await page.goto(proposedPath(org, project, id))
  await expect(page.getByRole('heading', { name: /in version 1 of the project$/ })).toBeVisible()
  await expect(page.locator('[data-proposed-problems]')).toContainText('refund-by-hand')
  await inBothThemes(page)
  await page.locator('[data-decline]').click()
  await expect(done(page)).toHaveText('The test is declined. It can still be taken over later.')
  await expect(page.locator('[data-proposed-state="declined"]')).toBeVisible()
  await expect(page.locator('[data-decline]')).toHaveCount(0)
  expect((await filesOf(page.request, org, project)).version).toBe(1)
  await page.locator('[data-take-over]').click()
  await expect(done(page)).toContainText('tests/old-workflow.yaml, in version 2')
})

test('two people decide at once: the page says what happened, and the test is taken over once', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  await addMember(org, 'admin@acme.test', 'admin')
  const project = await makeProject(page.request, org, 'Refund a customer', FILES)
  const id = await propose(await connect(page.request, org), testOf('lamp-arrived-broken'))
  await page.goto(proposedPath(org, project, id))
  await expect(page.locator('[data-decline]')).toBeVisible()
  const { request: admin } = await signedInRequestContext('admin@acme.test')
  await platformClient(admin).call('studio.caseTests.take', { params: { orgId: org.id, projectId: project.id, proposalId: id } })
  await page.locator('[data-decline]').click()
  await expect(page.getByText('Somebody has taken this test over already. To take it out again, delete its file in the project.')).toBeVisible()
  await expect(page.locator('[data-proposed-decided]')).toContainText('Adam Admin took it over on')
  await expect(page.locator('[data-take-over], [data-decline]')).toHaveCount(0)
  expect((await filesOf(page.request, org, project)).version).toBe(2)
  await admin.dispose()
})

test('an answer that gets lost: the next press ends well, and the project has the test once', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/Failed to load|status of 502/)
  const project = await makeProject(page.request, org, 'Refund a customer', FILES)
  const id = await propose(await connect(page.request, org), testOf('lamp-arrived-broken'))
  await page.goto(proposedPath(org, project, id))
  const lost = await loseAnswers(page, /\/take$/, 1)
  await page.locator('[data-take-over]').click()
  await expect.poll(() => lost.lost()).toBe(1)
  // the page asks again and sees that it is done
  await expect(page.locator('[data-proposed-state="taken"]')).toBeVisible()
  const { version, files } = await filesOf(page.request, org, project)
  expect([version, files.filter(({ path }) => path.startsWith('tests/lamp')).length]).toEqual([2, 1])

  const away = await serverAway(page, /\/tests\/proposals$/)
  await page.goto(proposedPath(org, project))
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible()
  await away.back()
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.locator('[data-none-waits]')).toBeVisible()
})

test('what each role may: a viewer reads and decides nothing, another organisation finds nothing, and the switch takes the page away', async ({ page, org, addMember }) => {
  await addMember(org, 'viewer@acme.test', 'viewer')
  const project = await makeProject(page.request, org, 'Refund a customer', FILES)
  const id = await propose(await connect(page.request, org), testOf('lamp-arrived-broken'))
  await signInAs(page, 'viewer@acme.test', proposedPath(org, project, id), { fresh: true })
  await expect(page.locator('pre')).toContainText('Ella Winter')
  await expect(page.locator('[data-may-not-decide]')).toHaveText('Whoever may change the project takes a proposed test over or declines it.')
  await expect(page.locator('[data-take-over], [data-decline]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  const params = { orgId: org.id, projectId: project.id, proposalId: id }
  for (const [email, reads, decides] of [['viewer@acme.test', 200, 403], ['owner@globex.test', 404, 404]] as const) {
    const { request } = await signedInRequestContext(email)
    const client = platformClient(request)
    const statusOf = (call: Promise<unknown>) => call.then(() => 200, (error: { status: number }) => error.status)
    expect([email, await statusOf(client.call('studio.caseTests.get', { params })), await statusOf(client.call('studio.caseTests.take', { params })), await statusOf(client.call('studio.caseTests.decline', { params }))]).toEqual([email, reads, decides, decides])
    await request.dispose()
  }
  const { request: owner } = await signedInRequestContext(org.owner.email)
  await setGaps(owner, org, 'qua', false)
  await page.goto(proposedPath(org, project, id))
  await expect(page.getByRole('heading', { name: 'Settled cases' })).toBeVisible()
  await expect(page.locator('[data-to-proposed], [data-take-over], pre')).toHaveCount(0)
  await owner.dispose()
})

test('as many as can wait: on the page within a second, in parts, on a phone, and with the keyboard alone', async ({ page, org }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'Refund a customer', FILES)
  const id = await propose(await connect(page.request, org), testOf('lamp-arrived-broken', `${'Sehr lange Beschreibung '.repeat(4)}Donaudampfschifffahrtsgesellschaftskapitänsmützenabzeichenverordnung 🏭 عربي`))
  const { open } = await platformClient(page.request).call('studio.caseTests.list', { params: { orgId: org.id, projectId: project.id } })
  // the service with as many: case-tests.integration.ts
  await page.route(/\/tests\/proposals$/, (route) => route.fulfill({ json: { open: [...open, ...Array.from({ length: 199 }, (_, index) => ({ ...open[0]!, id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, title: `Case ${index}` }))], decided: Array.from({ length: 500 }, (_, index) => ({ ...open[0]!, id: `00000000-0000-4000-9000-${String(index).padStart(12, '0')}`, state: 'declined', decided: { by: null, at: open[0]!.cameAt } })) } }))
  const times: number[] = []
  for (let round = 0; round < 20; round++) {
    await page.goto(testsPath(org, project))
    await page.locator('[data-to-proposed]').waitFor()
    times.push(await page.evaluate(async () => {
      const start = performance.now()
      document.querySelector<HTMLElement>('[data-to-proposed]')!.click()
      while (!document.querySelector('[data-proposed]')) await new Promise(requestAnimationFrame)
      return performance.now() - start
    }))
  }
  const p95 = times.toSorted((a, b) => a - b)[18]!
  console.log(`200 proposed tests and 500 decided ones: p95 ${Math.round(p95)} ms`)
  expect(p95).toBeLessThan(1_000)
  const waiting = page.locator('[data-tests-part="waiting"]')
  await expect(waiting.locator('[data-proposed]')).toHaveCount(50)
  await waiting.locator('[data-more-proposed]').click()
  await expect(waiting.locator('[data-proposed]')).toHaveCount(100)
  await expect(waiting.locator('[data-proposed]').nth(50).getByRole('link')).toBeFocused()
  await page.getByLabel('Search the proposed tests').fill('CASE 177 köln')
  await expect(page.locator('[data-proposed-found]')).toHaveText('1 test found')
  await expect(waiting.locator('[data-proposed]')).toHaveCount(1)

  await page.unroute(/\/tests\/proposals$/)
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto(proposedPath(org, project))
  await expect(page.locator(`[data-proposed="${id}"] a`)).toBeVisible()
  await expectNoSidewaysScroll(page, 'the list at 320 px')
  const until = async (selector: string) => {
    for (let press = 0; press < 80; press++) {
      if (await page.evaluate((one) => document.activeElement?.matches(one), selector)) return
      await page.keyboard.press('Tab')
    }
    throw new Error(`the keyboard does not reach ${selector}`)
  }
  await until(`[data-proposed="${id}"] a`)
  await page.keyboard.press('Enter')
  await expect(page.locator('pre')).toBeVisible()
  await expectNoSidewaysScroll(page, 'one test at 320 px')
  await expectNoSeriousViolations(page)
  await until('[data-take-over]')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-proposed-state="taken"]')).toBeVisible()
  await expect(page.getByRole('heading', { level: 2 }).filter({ hasText: 'Sehr lange' })).toBeFocused()
})
