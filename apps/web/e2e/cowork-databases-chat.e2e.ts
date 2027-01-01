/**
 * A chat asks a database (WIS-4, docs/cloud/data-connections.md), with a real workspace container, a scripted model and a made-up shop:
 *
 * - The agent finds the database, looks at a table, and asks. A hidden column, a statement that writes and one over the limit are refused, and it hears why.
 * - The panel Data opens beside the chat with the first question, shows what was asked and how it ended, and stays closed for whoever closes it.
 * - All rows are in a file that the agent can read in its sandbox. The password of the database is nowhere in the workspace.
 * - With the switch off a new chat has no such tool and no such view.
 * - The container is killed in the middle of a question and right after one, and its line to the platform is away for a minute: each question has one end, none
 *   is asked twice, and the chat goes on.
 * - A chat knows the databases of its person and no other one, not even its name. Stop ends the question at the database too. After the workspace slept it is asked again.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { allMessagesText, autoModeVerdict, isAutoModeReview, lastMessageRole, lastUserText, offeredToolName, toolResultTexts, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { asked, newChat, panel, recordOf, say, shot, words } from './support/databases-page.ts'
import { bodyOf, change, closeShop, connect, openShop, setDatabases, type Shop } from './support/databases.ts'
import { inContainer } from './support/door.ts'
import { containerOf, killRunner, withoutNetwork } from './support/killed-runner.ts'
import { platformClient } from './support/platform.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { holds } from './support/waits.ts'
import { allowFakeGithubFavicon, asOwner, createReadyWorkspace, deleteWorkspaces, shareModel } from './support/workspace.ts'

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
  await signInAs(page, org.owner.email, '/unsubscribe')
  await setDatabases(page.request, org, false)
  await deleteWorkspaces(org)
  await closeShop(shop)
  shop = undefined
})

/** As long as the connection lets it. */
const MINUTES = 'SELECT count(*) AS n FROM sales.orders a CROSS JOIN sales.orders b CROSS JOIN (SELECT id FROM sales.orders LIMIT 1000) c'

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
  await shot(page, 'chat-light', false)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    if (colorScheme === 'dark') await shot(page, 'chat-dark', false)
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
  // … also when the second key comes before the page was drawn again
  await page.evaluate(async () => {
    for (const key of ['ArrowLeft', 'ArrowRight']) {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
      await new Promise((done) => { setTimeout(done) })
    }
  })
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

test('@slow a runner that is killed while it asks, and one whose line is away for a minute: each question has one end, and the chat goes on', async ({ page, org, fakeGithub, scriptedModel, consoleGuard, requestGuard }) => {
  test.setTimeout(600_000)
  allowFakeGithubFavicon(consoleGuard)
  requestGuard.allow('https://host.docker.internal:4112')
  consoleGuard.allow(/WebSocket|ERR_|status of (404|409|5\d\d)/)
  await setDatabases(page.request, org, true)
  const { id } = await connect(page.request, org, bodyOf(shop!))
  await change(page.request, org, id, { seen: { schemas: ['sales'], tables: [] }, limits: { bytes: 1e14, personDayBytes: 1e14, seconds: 60, rows: 100, asksWithoutEstimate: false } })
  const questions = async (title: string) => (await recordOf(page, org, id)).filter((question) => question.title === title)
  const stateOf = async (title: string) => (await questions(title)).map(({ state }) => state).join()

  // `ask <title> quickly` or `slowly`: one question, and then what the agent heard of it
  const heard: string[] = []
  const scripted = await scriptedModel((body): FakeTurn | undefined => {
    if (isAutoModeReview(body)) return { content: autoModeVerdict('allow') }
    const [, title, how] = /ask (\w+) (quickly|slowly)/.exec(lastUserText(body)) ?? []
    const tool = offeredToolName(body, /database_ask$/)
    if (!title || !tool) return undefined
    if (lastMessageRole(body) !== 'tool') return { toolCalls: [{ name: tool, arguments: { database: 'sales', title, sql: how === 'slowly' ? MINUTES : 'SELECT count(*) AS n FROM sales.orders' } }] }
    heard.push(`${title}: ${toolResultTexts(body).at(-1)}`)
    return { content: `${title} is over.` }
  }, { reply: 'Ready.' })
  await shareModel(org, scripted)
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: scripted, guard: consoleGuard }, { repository: 'shop-demo' })
  const project = page.url()
  const route = new URL(project).searchParams.get('route')!
  /** In a chat of its own. */
  const please = async (words: string) => (await newChat(page, project), await say(page, `Please ${words}`))
  const isOver = (title: string) => expect(page.getByText(`${title} is over.`).first()).toBeVisible({ timeout: 120_000 })

  // in the middle of a question: the platform hears that nobody waits, and stops it
  await please('ask first slowly')
  await expect.poll(() => stateOf('first'), { timeout: 60_000 }).toBe('running')
  await killRunner(page, org, workspace.id, route)
  await expect.poll(() => stateOf('first'), { timeout: 30_000 }).toBe('stopped')
  await please('ask second quickly')
  await isOver('second')
  expect(await stateOf('second')).toBe('ok')

  // right after the platform has given the rows
  await please('ask third quickly')
  await expect.poll(() => stateOf('third'), { timeout: 60_000, intervals: [50] }).toBe('ok')
  await killRunner(page, org, workspace.id, route)

  // its line is away for a minute: the agent hears that it broke, and does not ask again by itself
  await please('ask fourth slowly')
  await expect.poll(() => stateOf('fourth'), { timeout: 60_000 }).toBe('running')
  const container = containerOf(workspace.id)
  await withoutNetwork(workspace.id, () => holds(() => containerOf(workspace.id), container, 60_000, 'the container while its line is away'))
  await expect.poll(() => stateOf('fourth'), { timeout: 60_000 }).toMatch(/^(stopped|failed)$/)
  await expect.poll(() => heard.filter((line) => line.startsWith('fourth')).join('\n'), { timeout: 60_000 }).toMatch(/broke|stopped|limit/)
  await please('ask fifth quickly')
  await isOver('fifth')
  expect((await recordOf(page, org, id)).map(({ title, state }) => `${title} ${state === 'failed' ? 'stopped' : state}`)).toEqual(['fifth ok', 'fourth stopped', 'third ok', 'second ok', 'first stopped'])
})

test('@slow a chat knows what its person may ask, Stop ends the question at the database, and after the workspace slept it is asked again', async ({ page, org, addMember, fakeGithub, scriptedModel, consoleGuard, requestGuard }) => {
  test.setTimeout(600_000)
  allowFakeGithubFavicon(consoleGuard)
  requestGuard.allow('https://host.docker.internal:4112')
  consoleGuard.allow(/WebSocket|ERR_|status of (403|404|409|5\d\d)/)
  await setDatabases(page.request, org, true)
  const { id } = await connect(page.request, org, bodyOf(shop!, { about: 'What the shop sold.' }))
  await change(page.request, org, id, { seen: { schemas: ['sales'], tables: [] }, limits: { bytes: 1e14, personDayBytes: 1e14, seconds: 60, rows: 100, asksWithoutEstimate: false } })
  const { id: closed } = await connect(page.request, org, bodyOf(shop!, { name: 'salaries', about: 'What everybody earns.' }))
  await change(page.request, org, closed, { seen: { schemas: ['hr'], tables: [] }, audience: { of: 'people', people: [] } })
  const userId = await addMember(org, 'editor@acme.test', 'editor')

  const heard: string[] = []
  const scripted = await scriptedModel((body): FakeTurn | undefined => {
    if (isAutoModeReview(body)) return { content: autoModeVerdict('allow') }
    const [, step] = /Step (one|two|three)/.exec(lastUserText(body)) ?? []
    const [list, askTool] = ['database_list', 'database_ask'].map((name) => offeredToolName(body, new RegExp(`${name}$`)))
    if (!step || !list || !askTool) return undefined
    const results = lastMessageRole(body) === 'tool' ? toolResultTexts(body) : []
    heard.push(allMessagesText(body), ...results)
    const askFor = (database: string, title: string, sql: string): FakeTurn => ({ toolCalls: [{ name: askTool, arguments: { database, title, sql } }] })
    if (step === 'one') {
      if (results.length === 0) return { toolCalls: [{ name: list, arguments: {} }] }
      if (results.length === 1) return askFor('salaries', 'a guess', 'SELECT * FROM hr.people')
    }
    if (step === 'two' && results.length === 0) return askFor('sales', 'the long one', MINUTES)
    if (step === 'three' && results.length === 0) return askFor('sales', 'after the sleep', 'SELECT count(*) AS n FROM sales.orders')
    return { content: `Step ${step} is over.` }
  }, { reply: 'Ready.' })
  await shareModel(org, scripted)
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: scripted, guard: consoleGuard }, { repository: 'shop-demo' })
  const project = page.url()
  await asOwner(org, (client) => client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: workspace.id, userId }, body: { role: 'editor' } }))
  const asEditor = async () => { await page.goto('about:blank'); await signInAs(page, 'editor@acme.test', '/unsubscribe') }
  const isOver = (step: string) => expect(page.getByText(`Step ${step} is over.`).first()).toBeVisible({ timeout: 120_000 })
  const inRecord = async (title: string) => (await platformClient(page.request).call('data.questions', { params: { orgId: org.id, connectionId: id }, query: {} })).items.filter((one) => one.title === title).map(({ state }) => state).join()

  await asEditor()
  await newChat(page, project)
  await say(page, 'Step one: which databases are there?')
  await isOver('one')
  expect(heard.join('\n')).toContain('What the shop sold.')
  expect(heard.join('\n')).not.toMatch(/What everybody earns|4711|Made Up/)
  expect(heard.at(-1)).toMatch(/no database|not a database|is not there|no such/i)

  await say(page, 'Step two: something long.')
  await expect.poll(() => inRecord('the long one'), { timeout: 60_000 }).toBe('running')
  await page.getByRole('button', { name: en('chat.stopResponse') }).first().click()
  await expect.poll(() => inRecord('the long one'), { timeout: 15_000 }).toBe('stopped')
  await expect(asked(page, 'the long one')).toContainText(words('reason.stopped'), { timeout: 30_000 })

  await asOwner(org, (client) => client.call('workspaces.stop', { params: { orgId: org.id, workspaceId: workspace.id } }))
  await expect.poll(() => containerOf(workspace.id), { timeout: 90_000 }).toBe('')
  await asOwner(org, (client) => client.call('workspaces.start', { params: { orgId: org.id, workspaceId: workspace.id } }))
  await expect.poll(() => containerOf(workspace.id), { timeout: 90_000 }).not.toBe('')
  await expect(async () => { await newChat(page, project) }).toPass({ timeout: 120_000 })
  await say(page, 'Step three: and now?')
  await isOver('three')
  expect(await inRecord('after the sleep')).toBe('ok')
})
