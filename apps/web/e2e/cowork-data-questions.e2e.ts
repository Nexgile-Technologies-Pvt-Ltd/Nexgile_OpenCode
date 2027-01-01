/**
 * A question about data in a chat (WIS-5, docs/cloud/data-questions.md), with a real workspace container, a scripted model and a made-up shop:
 *
 * - The mode Data is offered where there is a database to ask. The agent reads the notes, asks back once, counts in two ways, and its card has the number, the
 *   change, the statement and the note it went by.
 * - The card is kept as a page, which is a creation of the workspace too and asks the database again; it is asked each Monday at 8; and it is asked again in the chat.
 * - What the agent proposes about a word is taken over beside the chat, and stands in the next question.
 * - What the data does not have says so with the reason. A number that no question gave has no card.
 * - A model that is busy, stops in the middle of a sentence, calls a tool in another shape, says nothing or is away, and a runner that is killed between the question and
 *   its card: it ends in words, the chat goes on, and the card is made of the question that was asked. Nothing is asked a second time.
 * - With the switch off there is no such mode, no tool and no such button, and the answers that stand in the chat can still be read.
 */
import { randomUUID } from 'node:crypto'
import { autoModeVerdict, isAutoModeReview, lastUserText, offeredToolName, systemPromptText, toolResultTexts, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { composerForm, openSlashMenu, pickMode, slashMenu, slashModeRow } from '../../electron/e2e/support/modes.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { dialog, newChat, panel, recordOf, say, shot, words } from './support/databases-page.ts'
import { killRunner } from './support/killed-runner.ts'
import { bodyOf, change, closeShop, connect, inShop, openShop, setDatabases, type Shop } from './support/databases.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'
import { allowFakeGithubFavicon, createReadyWorkspace, deleteWorkspaces, shareModel } from './support/workspace.ts'

let shop: Shop | undefined
test.beforeEach(async () => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  shop = await openShop(`ask_${randomUUID().slice(0, 8)}`)
})
test.afterEach(async ({ page, org }) => {
  if (!shop) return
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/unsubscribe')
  await setDatabases(page.request, org, false)
  await deleteWorkspaces(org)
  await closeShop(shop)
  shop = undefined
})

const WEEKS = "SELECT to_char(date_trunc('week', paid_at), 'DD Mon') AS week, count(*) AS orders FROM sales.orders WHERE NOT is_test AND paid_at >= '2026-11-30' GROUP BY date_trunc('week', paid_at) ORDER BY date_trunc('week', paid_at)"
const LAST = "SELECT count(id) - count(id) FILTER (WHERE is_test) AS n FROM sales.orders WHERE paid_at >= '2026-12-28'"
const WHICH = ['Monday to Sunday', 'The last seven days']

test('@slow the mode Data answers with a number that is counted twice, kept as a page and asked each Monday at 8', async ({ page, org, fakeGithub, scriptedModel, consoleGuard, requestGuard }) => {
  test.setTimeout(420_000)
  page.setDefaultTimeout(30_000)
  allowFakeGithubFavicon(consoleGuard)
  requestGuard.allow('https://host.docker.internal:4112')
  await setDatabases(page.request, org, true)
  const { id: connectionId } = await connect(page.request, org, bodyOf(shop!, { about: 'What the shop sold, and to whom.' }))
  await change(page.request, org, connectionId, { seen: { schemas: ['sales'], tables: [] } })
  const client = platformClient(page.request)
  await client.call('data.addNote', { params: { orgId: org.id, connectionId }, body: { about: { schema: 'sales', table: 'orders' }, note: 'Rows with is_test are orders of our own tests.' } })

  const starts = new Map<string, number>()
  const seen: Array<{ system: string; results: string[]; tools: string[] }> = []
  /** The id at the beginning of an answer of database_ask, and those of the notes in one of database_notes. */
  const idIn = (text = '') => /\b[0-9a-f]{8,}\b/.exec(text)?.[0]
  const card = (results: string[]) => /```data-answer\n[^\n]+\n```/.exec(results.at(-1) ?? '')?.[0]
  const scripted = await scriptedModel((body): FakeTurn | undefined => {
    if (isAutoModeReview(body)) return { content: autoModeVerdict('allow') }
    const said = lastUserText(body)
    const which = /Question (one|two|three|four)/.exec(said)?.[1] 
    if (!which || !((body as { tools?: unknown[] }).tools?.length)) return undefined
    const all = toolResultTexts(body)
    const call = (name: string, args: Record<string, unknown>): FakeTurn => ({ toolCalls: [{ name: offeredToolName(body, new RegExp(`${name}$`))!, arguments: args }] })
    // the results since the last message of the person
    const begun = starts.get(which) ?? all.length
    starts.set(which, begun)
    const results = all.slice(begun)
    seen.push({ system: systemPromptText(body), results, tools: ['database_answer', 'database_ask'].filter((name) => offeredToolName(body, new RegExp(`${name}$`)) !== undefined) })
    if (which === 'one') {
      const steps: Array<() => FakeTurn> = [
        () => call('database_notes', { database: 'sales', question: 'orders of last week' }),
        () => call('ask_followup_question', { question: 'Which week do you mean?', follow_up: WHICH.map((text) => ({ text, mode: null })), approval: null }),
        () => call('database_ask', { database: 'sales', title: 'orders of each week', sql: WEEKS }),
        () => call('database_ask', { database: 'sales', title: 'orders of last week, a second way', sql: LAST }),
        () => call('database_propose_note', { database: 'sales', term: 'last week', note: 'The seven days from Monday to Sunday that are over.' }),
        () => call('database_answer', { database: 'sales', question: 'How many orders came last week?', asked: idIn(results[2]), checked: idIn(results[3]), checked_how: 'all of them without those of tests', unit: 'orders', period: '28 December to 3 January', data_until: 'today 6:00', value_column: 'orders', label_column: 'week', notes: [idIn(results[0])] }),
      ]
      return steps[results.length]?.() ?? { content: `The week is not over in this shop.\n\n${card(results) ?? 'NO CARD'}\n` }
    }
    if (which === 'two') return results.length === 0 ? call('database_answer', { database: 'sales', question: 'Why did they come back?', does_not_say: 'No table has the reason of a return.' }) : { content: card(results) ?? 'NO CARD' }
    if (which === 'three') return results.length === 0 ? call('database_answer', { database: 'sales', question: 'How many?', asked: 'ffffffff', because: 'made up' }) : { content: `It said: ${results.at(-1)}` }
    return { content: 'Question four is answered.' }
  }, { reply: 'Ready.' })
  await shareModel(org, scripted)
  await createReadyWorkspace(page, org, { fakeGithub, model: scripted, guard: consoleGuard }, { repository: 'shop-demo' })
  const project = page.url()
  await page.setViewportSize({ width: 1440, height: 900 })

  await newChat(page, project)
  await pickMode(page, 'data-questions')
  await say(page, 'Question one: how many orders came last week?')
  await page.getByRole('button', { name: WHICH[0] }).first().click({ timeout: 90_000 })
  const answer = page.locator('[data-answer-card]')
  await expect(answer).toBeVisible({ timeout: 90_000 })
  // the prompt of the mode, and the note that fits, came to the agent
  expect(seen[0]!.system).toContain('Count it a second time')
  expect(seen.flatMap(({ results }) => results).join('\n')).toContain('Rows with is_test are orders of our own tests.')
  const [{ n }] = await inWarehouse(client, org.id, connectionId, LAST)
  await expect(answer.locator('[data-answer-number]')).toContainText(new Intl.NumberFormat('en').format(Number(n)))
  await expect(answer.locator('[data-answer-check="same"]')).toBeVisible()
  await expect(answer.locator('[data-answer-chart]')).toBeVisible()
  await expect(answer.locator('[data-answer-notes]')).toContainText('sales.orders')
  await expect(answer.locator('[data-answer-statement]')).toContainText('date_trunc')

  // the note that the agent proposed is taken over beside the chat
  await expect(panel(page)).toBeVisible()
  const proposed = panel(page).locator('[data-proposed-note]')
  await expect(proposed).toContainText('last week')
  await shot(page, 'chat-light', false)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    if (colorScheme === 'dark') await shot(page, 'chat-dark', false)
  }
  // a small screen, and the same at 200 %, where the panel stands over the chat until it is closed: the card has its number, and nothing goes sideways
  for (const size of [{ width: 1280, height: 720 }, { width: 720, height: 450 }]) {
    await page.setViewportSize(size)
    await expectNoSidewaysScroll(page, `the chat at ${size.width} px`)
    if (size.width === 720) await panel(page).getByRole('button', { name: en('cloud.databases.closePane') }).click()
    await answer.locator('[data-answer-number]').scrollIntoViewIfNeeded()
    await expect(answer.locator('[data-answer-number]')).toBeInViewport()
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('button', { name: en('browser.togglePane') }).click()
  await expect(panel(page)).toBeVisible()
  await proposed.locator('[data-take-note]').click()
  await expect(proposed).toHaveCount(0)
  await expect(panel(page).locator('[data-note]')).toHaveCount(2)

  // asked again, it has the numbers of now
  await inShop(shop!, "INSERT INTO sales.orders SELECT 30000 + g, 1, 1, timestamptz '2027-01-01 12:00Z', false FROM generate_series(1, 1000) g")
  const before = await answer.locator('[data-answer-number]').textContent()
  await answer.locator('[data-ask-again]').click()
  await expect(answer.locator('[data-answer-number]')).not.toHaveText(before!)
  await expect(answer.locator('[data-answer-said]')).toContainText('Asked again')

  // two presses are one page, also after the chat was loaded anew
  await answer.locator('[data-keep-page]').dblclick()
  await expect(answer.locator('[data-open-page]')).toBeVisible({ timeout: 30_000 })
  await expect(answer.locator('[data-answer-said]')).toHaveText(words('answer.keptMade'))
  await answer.locator('[data-each-monday]').click()
  await expect(dialog(page, 'data-schedule')).toBeVisible()
  await expectNoSeriousViolations(page)
  await dialog(page, 'data-schedule').locator('[data-save-schedule]').click()
  await expect(answer.locator('[data-answer-said]')).toContainText('Each Monday at')
  const pages = async () => (await client.call('data.pages', { params: { orgId: org.id }, query: {} })).items
  expect((await pages()).map(({ title, schedules }) => [title, schedules])).toEqual([['How many orders came last week?', 1]])
  await page.reload()
  await expect(answer.locator('[data-keep-page]')).toBeVisible({ timeout: 60_000 })
  await answer.locator('[data-keep-page]').click()
  await expect(answer.locator('[data-answer-said]')).toHaveText(words('answer.keptMade'), { timeout: 30_000 })
  expect(await pages()).toHaveLength(1)

  // the creation holds which page it is, and no number; opened, it asks
  const made = await page.evaluate(async () => {
    const api = (globalThis as unknown as { electronAPI: { getWindowWorkspace(): Promise<string>; listArtifacts(ws: string): Promise<Array<{ id: string; name: string; type: string; currentVersion: number }>> } }).electronAPI
    return api.listArtifacts(await api.getWindowWorkspace())
  })
  const creation = made.find(({ name }) => name === 'How many orders came last week?')
  // … and three presses made no second version of it
  expect([creation?.type, creation?.currentVersion]).toEqual(['doc', 1])
  const href = await answer.locator('[data-open-page]').getAttribute('href')
  await page.evaluate((route) => { globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route }, bubbles: true })) }, `artifacts/${creation!.id}`)
  const inText = page.getByTestId('artifact-view').locator('[data-kept-in-text]')
  await expect(inText.locator('[data-page-answer="now"]')).toBeVisible({ timeout: 30_000 })
  await expect(inText.locator('[data-open-page]')).toHaveAttribute('href', href!)
  await shot(page, 'creation', false)
  await expectNoSeriousViolations(page)

  // what the data does not have, and a number that nobody asked for
  await newChat(page, project)
  await pickMode(page, 'data-questions')
  await say(page, 'Question two: why did they come back?')
  await expect(page.locator('[data-answer-card]')).toContainText(en('dataAnswer.doesNotSay'), { timeout: 60_000 })
  await expect(page.locator('[data-answer-card]')).toContainText('No table has the reason of a return.')
  await expect(page.locator('[data-answer-card] [data-keep-page]')).toHaveCount(0)
  await say(page, 'Question three: just say a number.')
  await expect(page.getByText('It said:').first()).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('[data-answer-card]')).toHaveCount(1)

  // the switch is off: the card stands, without its buttons; there is no such mode, and no tool
  consoleGuard.allow(/status of 403/)
  await setDatabases(page.request, org, false)
  await newChat(page, project)
  await expect(panel(page)).toHaveCount(0, { timeout: 70_000 })
  await openSlashMenu(page, '/')
  await expect(slashModeRow(page, 'code')).toBeVisible()
  await expect(slashModeRow(page, 'data-questions')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(slashMenu(page)).toHaveCount(0)
  await composerForm(page).locator('[contenteditable="true"]').first().fill('')
  // the runner hears of a switch with its next heartbeat: a turn before that still has the tools, and the platform says no to what they ask
  await expect(async () => {
    const before = seen.length
    await say(page, 'Question four: and now?')
    await expect.poll(() => seen.length, { timeout: 30_000 }).toBeGreaterThan(before)
    await expect(page.getByText('Question four is answered.').first()).toBeVisible({ timeout: 30_000 })
    expect(seen.at(-1)!.tools).toEqual([])
  }).toPass({ timeout: 90_000, intervals: [5_000] })
})

test('@slow a model that fails in every way, and a runner that is killed before the card: the chat goes on, and nothing is asked twice', async ({ page, org, fakeGithub, scriptedModel, consoleGuard, requestGuard }) => {
  test.setTimeout(600_000)
  page.setDefaultTimeout(30_000)
  allowFakeGithubFavicon(consoleGuard)
  requestGuard.allow('https://host.docker.internal:4112')
  consoleGuard.allow(/WebSocket|ERR_|status of (404|409|429|5\d\d)/)
  await setDatabases(page.request, org, true)
  const { id: connectionId } = await connect(page.request, org, bodyOf(shop!))
  await change(page.request, org, connectionId, { seen: { schemas: ['sales'], tables: [] } })

  // `Count <title>`: one question, then what goes wrong, then the card. `Go on with <title>`: the card of the question that was asked before
  const failed = new Map<string, number>()
  let isAway = true
  let kill = () => {}
  const isKilled = new Promise<void>((done) => { kill = done })
  const heard: string[] = []
  const scripted = await scriptedModel((body): FakeTurn | undefined => {
    if (isAutoModeReview(body)) return { content: autoModeVerdict('allow') }
    const [, does, title] = /(Count|Go on with) (\w+)/.exec(lastUserText(body)) ?? []
    if (!title || !((body as { tools?: unknown[] }).tools?.length)) return undefined
    const results = toolResultTexts(body)
    const call = (name: string, args: Record<string, unknown>): FakeTurn => ({ toolCalls: [{ name: offeredToolName(body, new RegExp(`${name}$`))!, arguments: args }] })
    const asked = results.map((text) => /\b[0-9a-f]{8,}\b/.exec(text)?.[0]).find(Boolean)
    if (!asked) return does === 'Count' ? call('database_ask', { database: 'sales', title, sql: 'SELECT count(*) AS n FROM sales.orders' }) : { content: 'There is nothing to go on with.' }
    const block = /```data-answer\n[^\n]+\n```/.exec(results.at(-1) ?? '')?.[0]
    if (block) return { content: `${title} is over.\n\n${block}\n` }
    const times = failed.get(title) ?? 0
    failed.set(title, times + 1)
    if (title === 'busy' && times < 2) return { error: { status: 429, message: 'made up: too many requests' } }
    if (title === 'cut' && times === 0) return { content: 'The number of all orders in the shop is', cutOff: true }
    if (title === 'shape' && times === 0) return call('database_answer', { database: 7, asked: { id: asked }, row: 'the middle', question: ['How many?'] })
    if (title === 'shape') heard.push(results.at(-1)!)
    if (title === 'silent' && does === 'Count') return { content: '' }
    if (title === 'away' && isAway) return { error: { status: 500, message: 'made up: it is away' } }
    if (title === 'killed' && does === 'Count') return { content: 'It counts.', holdUntil: isKilled }
    return call('database_answer', { database: 'sales', question: `How many orders are there (${title})?`, asked, because: 'a small count' })
  }, { reply: 'Ready.' })
  await shareModel(org, scripted)
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: scripted, guard: consoleGuard }, { repository: 'shop-demo' })
  const project = page.url()
  const route = new URL(project).searchParams.get('route')!
  const card = page.locator('[data-answer-card]')
  const count = async (title: string) => { await newChat(page, project); await pickMode(page, 'data-questions'); await say(page, `Count ${title}`) }
  const isRight = async () => {
    await expect(card).toHaveCount(1, { timeout: 120_000 })
    await expect(card.locator('[data-answer-number]')).toContainText('9,000')
    await expect(card.locator('[data-answer-check="none"]')).toContainText(en('dataAnswer.check.none'))
  }
  const isQuiet = () => expect(page.getByRole('button', { name: en('chat.stopResponse') })).toHaveCount(0, { timeout: 120_000 })

  for (const title of ['busy', 'shape']) {
    await count(title)
    await isRight()
  }
  expect(heard[0]).toMatch(/invalid|expected|must|Give|Say|is no id/i)
  for (const title of ['cut', 'silent', 'away']) {
    await count(title)
    await expect.poll(() => failed.get(title) ?? 0, { timeout: 60_000 }).toBeGreaterThan(0)
    await isQuiet()
    // one that was cut may have been tried again by itself, and then its card stands there already
    if (title !== 'cut') await expect(card).toHaveCount(0)
    isAway = title !== 'away'
    if (await card.count() === 0) await say(page, `Go on with ${title}`)
    await isRight()
  }

  await count('killed')
  await expect.poll(() => failed.get('killed') ?? 0, { timeout: 60_000 }).toBe(1)
  const chat = page.url()
  await killRunner(page, org, workspace.id, route)
  kill()
  await page.goto(chat)
  await expect(page.getByText('Count killed').first()).toBeVisible({ timeout: 60_000 })
  await expect(card).toHaveCount(0)
  await say(page, 'Go on with killed')
  await isRight()

  expect((await recordOf(page, org, connectionId)).map(({ title, state }) => `${title} ${state}`).sort()).toEqual(['away ok', 'busy ok', 'cut ok', 'killed ok', 'shape ok', 'silent ok'])
})

const inWarehouse = async (client: ReturnType<typeof platformClient>, orgId: string, connectionId: string, statement: string): Promise<[{ n: string }]> => {
  const { answer } = await client.call('data.ask', { params: { orgId, connectionId }, body: { title: 'what is true', statement } })
  return [{ n: answer!.rows[0]![0]! }]
}
