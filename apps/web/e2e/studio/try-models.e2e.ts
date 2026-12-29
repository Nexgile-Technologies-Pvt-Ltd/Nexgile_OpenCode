/**
 * From the models of a Runtime to a conversation with them (MDL-4, docs/agents/try-a-draft.md, "From the models of a Runtime") on the local stack, behind
 * `studio.gaps.mdl` and `studio.gaps.cht`, with a made-up Runtime. The page of the Console that has this link is in apps/agent-console/e2e/model-catalogue.e2e.ts, and
 * who finds which project in apps/platform-api/src/studio/tries/__tests__/try-place.integration.ts.
 */
import type { Browser, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { example, makeProject } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'
import { FOUR_MODELS, REAL_AREA, triesPath, tryArea, TryRuntime } from './support/tries.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  for (const group of ['cht', 'mdl'] as const) await setGaps(page.request, org, group, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  for (const group of ['cht', 'mdl'] as const) await setGaps(page.request, org, group, false)
  await leaveStudio(page, org)
})

const PACKAGE = 'helpdesk'
const link = (runtime: string, over: Partial<Record<'runtime' | 'package' | 'agent' | 'area' | 'models', string>> = {}) => `/try-models?${new URLSearchParams({ runtime, package: PACKAGE, agent: 'refunds', area: 'try-out', models: FOUR_MODELS.map(({ role }) => role).join(','), ...over }).toString()}`
const chosen = (page: Page) => page.locator('[data-chat-model]').evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.chatModel))
const connect = (page: Page, org: StudioOrg, areas: object[]) => TryRuntime.connect(page.request, org, 'Berlin', { areas, link: 7 })
async function asPerson(browser: Browser, email: string, use: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext()
  try {
    const theirs = await context.newPage()
    await signInAs(theirs, email)
    await use(theirs)
  } finally {
    await context.close()
  }
}

test('the link opens a new conversation with the agent, the area and the four models, and the first message goes to all of them', async ({ page, org }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'Help desk', example('helpdesk'))
  const runtime = await connect(page, org, [REAL_AREA, tryArea({ id: 'other', chat: true }), tryArea({ chat: true, models: FOUR_MODELS })])
  // something else that was chosen here before does not win over the link
  await page.goto(triesPath(org, project, { chat: 'new' }))
  await page.locator('[data-chat-choice="place"]').selectOption({ index: 0 })
  await page.locator('[data-chat-text]').fill('Is INV-7 paid?')

  await page.goto(link(runtime.id))
  await expect.poll(() => new URL(page.url()).pathname + new URL(page.url()).search).toBe(triesPath(org, project, { chat: 'new' }))
  await expect(page.locator('[data-chat-model]')).toHaveCount(4)
  // the first one is the model that the package names for the agent
  expect(await chosen(page)).toEqual(['', 'small', 'large', 'other'])
  await expect(page.locator('[data-another-model]')).toHaveCount(0)
  await expect(page.locator('[data-chat-choice="place"] option:checked')).toHaveText(/try-out/)
  await expect(page.locator('[data-not-known], [data-not-there], [data-no-agent]')).toHaveCount(0)
  // nothing is sent by itself, and what somebody had typed is still there
  await expect(page.locator('[data-chat-text]')).toHaveValue('Is INV-7 paid?')
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  // what is changed here stays, also after a reload
  await page.locator('[data-without-model="large"]').click()
  await page.reload()
  await expect(page.locator('[data-chat-model]')).toHaveCount(3)
  await page.locator('[data-another-model]').click()
  await expect(page.locator('[data-chat-model]')).toHaveCount(4)

  await page.locator('[data-chat-text]').press('Enter')
  const sent = await runtime.take(4)
  expect(sent.map((order) => (order as { model?: string | null }).model ?? null)).toEqual([null, 'small', 'other', 'large'])
  await expect(page.locator('[data-chat-column]')).toHaveCount(4)
  for (const width of [1440, 1280, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `four models at ${width} px`)
  }
  await page.screenshot({ path: test.info().outputPath('four.png') })
})

test('a role that was just given comes by itself, and an area or an agent that is not there is named', async ({ page, org }) => {
  test.slow()
  // a second agent, to which nobody may write
  const files = example('helpdesk')
  const quiet = files.find(({ path }) => path === 'agents/refunds.yaml')!.content.replace('id: refunds', 'id: quiet').replace('title: Refunds', 'title: Sorts the post').replace(/^chat:\n(?: .*\n?)*/m, '')
  await makeProject(page.request, org, 'Help desk', [...files, { path: 'agents/quiet.yaml', content: quiet }])
  const runtime = await connect(page, org, [tryArea({ chat: true })])
  await page.goto(link(runtime.id, { models: 'main,try-medium' }))
  await expect(page.locator('[data-not-known="1"]')).toHaveText(en('studio.try.chat.notKnown_one', { roles: 'try-medium', area: 'try-out' }))
  expect(await chosen(page)).toEqual([''])
  await expectNoSeriousViolations(page)
  runtime.areas = [tryArea({ chat: true, models: [...FOUR_MODELS.slice(0, 2), { role: 'try-medium', model: 'medium-5' }] })]
  await runtime.news()
  await expect(page.locator('[data-chat-model]')).toHaveCount(2, { timeout: 25_000 })
  expect(await chosen(page)).toEqual(['', 'try-medium'])
  await expect(page.locator('[data-not-known]')).toHaveCount(0)

  await page.goto(link(runtime.id, { area: 'gone', agent: 'somebody', models: 'main' }))
  await expect(page.locator('[data-not-there]')).toContainText('gone')
  await expect(page.locator('[data-no-agent]')).toContainText('somebody')
  await page.goto(link(runtime.id, { agent: 'quiet', models: 'main' }))
  await expect(page.locator('[data-no-agent]')).toHaveText(en('studio.try.chat.silentAgent', { agent: 'Sorts the post', now: 'Refunds' }))
  // whoever writes now writes to the one that stands there
  await expect(page.locator('[data-chat-text]')).toBeVisible()
})

test('somebody who may not see it, a link that is not whole, and the switch off: one sentence that says nothing of it', async ({ page, org, browser, addMember, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/40[04] \((Not Found|Bad Request)\)/)
  await addMember(org, 'viewer@acme.test', 'viewer')
  const project = await makeProject(page.request, org, 'Help desk', example('helpdesk'))
  const runtime = await connect(page, org, [tryArea({ chat: true, models: FOUR_MODELS })])
  const refused = async (theirs: Page, to: string): Promise<void> => {
    await theirs.goto(to)
    await expect(theirs.getByRole('heading', { level: 1, name: en('studio.try.link.cannotOpen') })).toBeFocused()
    await expect(theirs.locator('body')).not.toContainText('Help desk')
  }
  await asPerson(browser, 'owner@globex.test', async (theirs) => {
    await refused(theirs, link(runtime.id))
    await expectNoSeriousViolations(theirs)
    for (const width of [390, 320]) {
      await theirs.setViewportSize({ width, height: 800 })
      await expectNoSidewaysScroll(theirs, `the refusal at ${width} px`)
    }
  })
  // whoever only looks sees the page, and writes nothing
  await asPerson(browser, 'viewer@acme.test', async (theirs) => {
    await theirs.goto(link(runtime.id))
    await expect.poll(() => new URL(theirs.url()).pathname).toBe(triesPath(org, project))
    await expect(theirs.locator('[data-chat-text]')).toHaveCount(0)
  })
  for (const over of [{ runtime: 'plant' }, { package: '' }, { package: 'never-was-there' }, { models: '<b>' }, { agent: '' }]) await refused(page, link(runtime.id, over))

  await setGaps(page.request, org, 'mdl', false)
  await refused(page, link(runtime.id))
  // and the page of a conversation is as it was: three models at the most, and the address chooses nothing
  await page.goto(triesPath(org, project, { chat: 'new', agent: 'refunds', runtime: runtime.id, area: 'try-out', models: 'small,large' }))
  await expect(page.locator('[data-chat-model]')).toHaveCount(1)
  expect(await chosen(page)).toEqual([''])
  for (let i = 0; i < 2; i += 1) await page.locator('[data-another-model]').click()
  await expect(page.locator('[data-chat-model]')).toHaveCount(3)
  await expect(page.locator('[data-another-model]')).toHaveCount(0)
})

test('without an answer the page says so, and one press tries it again', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/500|Failed to load resource/)
  const project = await makeProject(page.request, org, 'Help desk', example('helpdesk'))
  const runtime = await connect(page, org, [tryArea({ chat: true, models: FOUR_MODELS })])
  let isAway = true
  await page.route('**/api/v1/me/studio/try-place*', async (route) => (isAway ? route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something broke', requestId: 'made-up' } } }) : route.continue()))
  await page.goto(link(runtime.id))
  const again = page.getByRole('button', { name: en('common.retry') })
  await expect(again).toBeVisible({ timeout: 20_000 })
  await expectNoSeriousViolations(page)
  isAway = false
  await again.press('Enter')
  await expect.poll(() => new URL(page.url()).pathname).toBe(triesPath(org, project))
  await expect(page.locator('[data-chat-model]')).toHaveCount(4)
})
