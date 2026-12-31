/**
 * A chat asks a database (WIS-4, docs/cloud/data-connections.md), with a real workspace container, a scripted model and a made-up shop:
 *
 * - The agent finds the database, looks at a table, and asks. A hidden column, a statement that writes and one over the limit are refused, and it hears why.
 * - The panel Data opens beside the chat with the first question, shows what was asked and how it ended, and stays closed for whoever closes it.
 * - All rows are in a file that the agent can read in its sandbox. The password of the database is nowhere in the workspace.
 * - With the switch off a new chat has no such tool and no such view.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { allMessagesText, autoModeVerdict, isAutoModeReview, lastUserText, offeredToolName, toolResultTexts, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { bodyOf, change, closeShop, connect, openShop, setDatabases, type Shop } from './support/databases.ts'
import { inContainer } from './support/door.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { allowFakeGithubFavicon, createReadyWorkspace, deleteWorkspaces, shareModel } from './support/workspace.ts'

let shop: Shop | undefined
test.beforeEach(async () => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  shop = await openShop(`chat_${randomUUID().slice(0, 8)}`)
})
test.afterEach(async ({ page, org }) => {
  // it was left out
  if (!shop) return
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await setDatabases(page.request, org, false)
  await deleteWorkspaces(org)
  await closeShop(shop)
  shop = undefined
})

const words = (key: string, values?: Record<string, string | number>) => en(`web.data.${key}`, values)
const panel = (page: Page) => page.locator('[data-databases-panel]')
const asked = (page: Page, title: string) => panel(page).locator('[data-question]').filter({ hasText: title })
async function newChat(page: Page, project: string): Promise<void> {
  await page.goto(project)
  await page.getByTestId('project-threads-button').click({ timeout: 30_000 })
  await page.getByTestId('threads-panel-new-chat').click({ timeout: 10_000 })
  await expect(page.locator('[contenteditable="true"]').first()).toHaveText('')
}
async function say(page: Page, text: string): Promise<void> {
  const box = page.locator('[contenteditable="true"]').first()
  await expect(box).toBeVisible({ timeout: 30_000 })
  await box.click()
  await page.keyboard.type(text)
  await page.keyboard.press('Enter')
}
async function shot(page: Page, name: string): Promise<void> {
  const folder = process.env.SHOTS
  if (folder) await page.screenshot({ path: `${folder}/${name}.png` })
}

test('@slow a chat asks a database, and the panel beside it shows what was asked', async ({ page, org, fakeGithub, scriptedModel, consoleGuard, requestGuard }) => {
  test.setTimeout(420_000)
  allowFakeGithubFavicon(consoleGuard)
  requestGuard.allow('https://host.docker.internal:4112')
  await setDatabases(page.request, org, true)
  const { password, ...made } = shop!
  const { id } = await connect(page.request, org, bodyOf({ ...made, password }, { about: 'What the shop sold, and to whom.' }))
  await change(page.request, org, id, { seen: { schemas: ['sales'], tables: [] }, hidden: [{ schema: null, table: null, column: 'email', shown: 'nothing' }], limits: { bytes: 1_000_000, personDayBytes: 20e9, seconds: 60, rows: 1000, asksWithoutEstimate: false } })

  const seen: string[] = []
  let tools: string[] = []
  /** What the agent does in the first turn, one after the other. */
  const steps: Array<[string, Record<string, unknown>]> = [
    ['database_list', {}],
    ['database_describe', { database: 'sales', table: 'sales.customers' }],
    ['database_ask', { database: 'sales', title: 'count of customers', sql: 'SELECT count(DISTINCT customer_id) AS customers FROM sales.orders WHERE NOT is_test' }],
    ['database_ask', { database: 'sales', title: 'SELECT email …', sql: 'SELECT email FROM sales.customers' }],
    ['database_ask', { database: 'sales', title: 'DELETE FROM …', sql: 'DELETE FROM sales.orders' }],
    ['database_ask', { database: 'sales', title: 'join over 4 years', sql: 'SELECT a.id FROM sales.orders a CROSS JOIN sales.orders b' }],
    ['database_ask', { database: 'sales', title: 'every order of a customer', sql: 'SELECT id, total, paid_at FROM sales.orders WHERE customer_id < 20 ORDER BY id' }],
  ]
  const scripted = await scriptedModel((body): FakeTurn | undefined => {
    if (isAutoModeReview(body)) return { content: autoModeVerdict('allow') }
    const question = lastUserText(body)
    // the question that names the chat has no tools
    if (!/Question (one|two|three)/.test(question) || !((body as { tools?: unknown[] }).tools?.length)) return undefined
    const results = toolResultTexts(body)
    seen.push(allMessagesText(body), ...results)
    tools = ['database_list', 'database_ask'].filter((name) => offeredToolName(body, new RegExp(`${name}$`)) !== undefined)
    if (question.includes('Question one')) {
      const step = steps[results.length]
      if (step) return { toolCalls: [{ name: offeredToolName(body, new RegExp(`${step[0]}$`))!, arguments: step[1] }] }
      const file = /\/\S*database-[0-9a-f]+\.json/.exec(results[6]!)?.[0]
      const shell = offeredToolName(body, /^bash$/i)
      if (results.length === steps.length && file && shell) return { toolCalls: [{ name: shell, arguments: { command: `grep -c total '${file}' && wc -c '${file}'` } }] }
      return { content: 'There are 392 customers.' }
    }
    if (question.includes('Question two') && results.length < steps.length + 2) return { toolCalls: [{ name: offeredToolName(body, /database_ask$/)!, arguments: { database: 'sales', title: 'once more', sql: 'SELECT count(*) AS n FROM sales.customers' } }] }
    return { content: `${/Question (\w+)/.exec(question)![0]} is answered.` }
  }, { reply: 'Ready.' })
  await shareModel(org, scripted)
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: scripted, guard: consoleGuard }, { repository: 'shop-demo' })
  const project = page.url()
  await page.setViewportSize({ width: 1440, height: 900 })

  await newChat(page, project)
  await say(page, 'Question one: how many customers bought something?')
  // it opens by itself with the first question, and hears of each one while the agent still works
  await expect(panel(page)).toBeVisible({ timeout: 90_000 })
  await expect(panel(page).locator('[data-fact="hidden"]')).toContainText('email')
  await expect(page.getByText('There are 392 customers.').first()).toBeVisible({ timeout: 90_000 })
  await expect(panel(page).locator('[data-question]')).toHaveCount(5, { timeout: 15_000 })
  await expect(asked(page, 'count of customers')).toContainText(words('end.ok'))
  await expect(asked(page, 'SELECT email')).toContainText(words('reason.hidden_column'))
  await expect(asked(page, 'DELETE FROM')).toContainText(words('reason.writes'))
  await expect(asked(page, 'join over 4 years')).toContainText(words('reason.bytes'))
  await shot(page, 'chat-light')
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    if (colorScheme === 'dark') await shot(page, 'chat-dark')
  }
  await asked(page, 'SELECT email').locator('[data-open-question]').click()
  await expect(asked(page, 'SELECT email').locator('[data-statement]')).toHaveText('SELECT email FROM sales.customers')

  // what the agent got: the number, why the others were refused, the rows in a file, and never an address of a customer
  const all = seen.join('\n')
  expect(all).toMatch(/\b392\b/)
  expect(all).toContain('column')
  expect(all).not.toContain('@acme.test')
  expect(seen.filter((text) => /^\s*\d+\s+\d+ \/\S*database-/m.test(text)), 'the file with the rows is there for its shell').not.toEqual([])
  expect(all).not.toContain(password)
  // … and nothing in the workspace knows the way to the database: its files, its programs, its environment
  const found = inContainer(workspace.id, `grep -rlsF '${password}' /data /home /tmp /etc 2>/dev/null | head -3; for p in /proc/[0-9]*; do tr '\\0' '\\n' < $p/environ 2>/dev/null | grep -F '${password}'; done; true`)
  expect(found.trim()).toBe('')

  // whoever closes it is left alone, and finds it again behind the button of the panel
  await panel(page).getByRole('button', { name: en('cloud.databases.closePane') }).click()
  await expect(panel(page)).toHaveCount(0)
  await say(page, 'Question two: and all of them?')
  await expect(page.getByText('Question two is answered.').first()).toBeVisible({ timeout: 60_000 })
  await expect(panel(page)).toHaveCount(0)
  await page.getByRole('button', { name: en('browser.togglePane') }).click()
  await expect(asked(page, 'once more')).toBeVisible()
  const views = page.locator('[data-dock-views]')
  await views.getByRole('radio', { name: en('cloud.databases.view') }).focus()
  await page.keyboard.press('ArrowLeft')
  await expect(panel(page)).toHaveCount(0)
  await page.keyboard.press('ArrowRight')
  await expect(panel(page)).toBeVisible()
  await expect(views.getByRole('radio', { name: en('cloud.databases.view') })).toBeFocused()

  // the switch is off: no view, and a new chat has no tool for it. The panel hears of it by a no
  consoleGuard.allow(/status of 403/)
  await setDatabases(page.request, org, false)
  await expect(panel(page)).toHaveCount(0, { timeout: 70_000 })
  await newChat(page, project)
  await say(page, 'Question three: how many?')
  await expect(page.getByText('Question three is answered.').first()).toBeVisible({ timeout: 60_000 })
  expect(tools).toEqual([])
})
