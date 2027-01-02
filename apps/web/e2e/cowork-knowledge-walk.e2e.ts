/**
 * The walk over the whole epic "Knowledge: code, wiki, data and memory" (WIS, #2301), as one person goes it, with a real index and a real workspace. Each part has
 * its own tests (`cowork-wiki*`, `cowork-code-questions`, `cowork-data*`, `look-back`, `tidy-memory`); this one holds them together.
 *
 * - Somebody new reads the wiki of a repository, asks two questions without a workspace, opens a line, and goes on in a workspace.
 * - There they ask the database three things, one of which it cannot answer, and keep one answer as a page.
 * - They look back at a chat that went a long way round, take over what helps next time, tidy the notes, and give the same task again: it goes straight on.
 * - On a phone, and with the keyboard alone. A Viewer and somebody of another organisation find nothing that is not theirs. With the switches off nothing is there.
 */
import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { playMadeUpWiki, WIKI_FAKE_MODEL } from '../../../infra/dev/made-up-wiki.ts'
import { autoModeVerdict, isAutoModeReview, lastUserText, offeredToolName, systemPromptText, toolResultTexts, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { pickMode } from '../../electron/e2e/support/modes.ts'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { CONFIRM, REFUND, SEND, SHOP } from './support/code-questions.ts'
import { bodyOf, change, closeShop, connect, openShop, type Shop } from './support/databases.ts'
import { newChat, say } from './support/databases-page.ts'
import { expect, signInAs, test, type FakeGithubHelpers, type TestOrg } from './support/fixtures.ts'
import { goalAddress, inRunner } from './support/goals.ts'
import { loadUntilShown } from './support/load.ts'
import { instructionsOf, isLookingBack, openLookBack, PRICES } from './support/look-back.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { hasTools } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { memoryOf, openMemory, readMemory, writeMemory } from './support/tidy.ts'
import { noWikiByItself, readWiki, writeWiki } from './support/wikis.ts'
import { allowFakeGithubFavicon, asOwner, deleteWorkspaces, shareModels, trustRepositories } from './support/workspace.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

const FLAGS = ['cloud.repository_wiki', 'cloud.platform_code_index', 'cloud.data_agent', 'cloud.look_back', 'cloud.memory_tidy']
const LONG = 120_000
const shot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) }
const code = (key: string, values?: Record<string, string | number>) => en(`cloud.cowork.code.${key}`, values)
const chat = (page: Page) => page.locator('[data-direct-chat]')
const input = (page: Page) => chat(page).getByRole('textbox')
const fresh = (page: Page) => page.locator('[data-workspace-app]').getByText('New', { exact: true }).first()
const answers = (page: Page) => chat(page).locator('[data-code-answer]')
const at = (page: Page, id: string) => page.getByTestId(id)
const button = (within: Page | Locator, key: Parameters<typeof en>[0]) => within.getByRole('button', { name: en(key), exact: true })
async function bothThemes(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
/** With Tab alone, as far as `target`. Behind the last control of a page Firefox goes to its own bar; a browser of tests has none, the focus stays, and the way is back. */
async function tabTo(page: Page, target: Locator, most = 80): Promise<void> {
  await expect(target).toBeVisible()
  let key = 'Tab'
  for (let i = 0; i < most; i++) {
    if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return
    const before = await page.evaluateHandle(() => document.activeElement)
    await page.keyboard.press(key)
    if (await before.evaluate((el) => el === document.activeElement && el !== document.body).catch(() => false)) key = 'Shift+Tab'
    await before.dispose()
  }
  throw new Error(`Tab did not reach it in ${most} steps; the focus is at ${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 200))}`)
}

/** A voucher cannot be tested before the database runs: the agent finds that out the long way, when nobody told it. */
const TESTS = {
  'package.json': JSON.stringify({ name: 'shop', scripts: { db: 'touch .db', test: 'sh test.sh' } }, null, 2),
  'test.sh': '#!/bin/sh\nif [ -f .db ]; then rm .db; echo "Tests:       5 passed, 5 total"; exit 0; fi\necho "Error: connect ECONNREFUSED 127.0.0.1:5432"\necho "Tests:       5 failed, 5 total"\nexit 1\n',
}
const LINE = 'Before `bun run test`, run `bun run db`.'
const ROUND = ['bun run test', 'bun run test', 'bun run test', 'cat package.json', 'bun run db', 'bun run test']
const WHERE = 'In two places. Orders put a mail into a queue'
const SAME = 'SELECT count(id) - count(id) FILTER (WHERE is_test) AS n FROM sales.orders'

let shop: Shop | undefined
test.beforeEach(async ({ org }) => {
  test.skip(!!STAGING_DIR(), 'it changes switches, which the staging run may not')
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  for (const flag of FLAGS) await setFlag(flag, '--enabled', 'true', '--allow-org', org.slug)
  shop = await openShop(`walk_${randomUUID().slice(0, 8)}`)
})
test.afterEach(async ({ page, org }) => {
  if (!shop) return
  await page.goto('about:blank').catch(() => {})
  for (const flag of FLAGS) await setFlag(flag, '--remove-allow-org', org.slug)
  await deleteWorkspaces(org)
  await closeShop(shop)
  shop = undefined
})

test('@slow from the wiki and the code over the database to a chat that learned from the last one; on a phone, with the keyboard, without rights and with the switches off', async ({ page, org, addMember, fakeGithub, scriptedModel, consoleGuard, requestGuard }) => {
  test.setTimeout(900_000)
  page.setDefaultTimeout(30_000)
  allowFakeGithubFavicon(consoleGuard)
  requestGuard.allow('https://host.docker.internal:4112')
  // the picture of the provider in the list of models
  requestGuard.allow('https://t2.gstatic.com')
  consoleGuard.allow(/t2\.gstatic\.com\/faviconV2/)
  await page.setViewportSize({ width: 1440, height: 900 })

  const starts = new Map<string, number>()
  const heard: Array<{ task: string; system: string }> = []
  const model = await scriptedModel((body): FakeTurn | undefined => {
    if (isAutoModeReview(body)) return { content: autoModeVerdict('allow') }
    if (isLookingBack(body)) return { content: JSON.stringify({ good: 'Found out why the tests failed before it changed anything.', detour: 'Ran `bun run test` three times before it found out that the database was not running.', proposals: [] }) }
    // the small model that reads the notes: two of them say the same in other words
    if (systemPromptText(body).includes('You look through the notes that a team keeps')) {
      const same = [...lastUserText(body).matchAll(/^(n\d+): .*bun run test/gm)].map(([, n]) => n)
      return { content: JSON.stringify({ contradict: [], same: same.length === 2 ? [same] : [] }) }
    }
    const wiki = playMadeUpWiki({ ...body, model: WIKI_FAKE_MODEL })
    if (wiki) return wiki
    const said = lastUserText(body)
    const all = toolResultTexts(body)
    const call = (name: string, args: Record<string, unknown>): FakeTurn => ({ toolCalls: [{ name: offeredToolName(body, new RegExp(`(^|_)${name}$`, 'i')) ?? name, arguments: args }] })
    /** The results since this question of the person. */
    const since = (key: string): string[] => {
      if (!starts.has(key)) starts.set(key, all.length)
      return all.slice(starts.get(key))
    }
    // in the workspace, which hears the chat before it too
    if (said.includes('Send refunds over the queue')) return { content: 'I will do it.' }
    // without a workspace: questions about the code
    if (said.includes('Where do we send mails')) return all.length === 0 ? call('search_code', { query: 'mail customer queue' }) : { content: `${WHERE} \`shop-demo/${CONFIRM}:58\`, and the mail worker sends it \`mail-worker/${SEND}:21\`.` }
    if (said.includes('And the refunds')) return since('refunds').length === 0 ? call('read_file', { repository: 'warehouse', path: REFUND }) : { content: `Refunds skip the queue \`warehouse/${REFUND}:140\`.` }
    if (!hasTools(body)) return undefined
    // the database
    if (said.includes('How many orders')) {
      const results = since('orders')
      return [
        () => call('database_ask', { database: 'sales', title: 'all orders', sql: 'SELECT count(*) AS n FROM sales.orders WHERE NOT is_test' }),
        () => call('database_ask', { database: 'sales', title: 'all orders, a second way', sql: SAME }),
        () => call('database_answer', { database: 'sales', question: 'How many orders are there?', asked: idIn(results[0]), checked: idIn(results[1]), checked_how: 'all of them without those of tests', unit: 'orders' }),
      ][results.length]?.() ?? { content: `There they are.\n\n${cardIn(results)}\n` }
    }
    if (said.includes('How many customers')) {
      const results = since('customers')
      return [
        () => call('database_ask', { database: 'sales', title: 'all customers', sql: 'SELECT count(DISTINCT customer_id) AS n FROM sales.orders' }),
        () => call('database_answer', { database: 'sales', question: 'How many customers ordered something?', asked: idIn(results[0]), because: 'one table has it', unit: 'customers' }),
      ][results.length]?.() ?? { content: `Here.\n\n${cardIn(results)}\n` }
    }
    if (said.includes('Why did they')) {
      const results = since('why')
      return results.length === 0 ? call('database_answer', { database: 'sales', question: 'Why did they buy?', does_not_say: 'No table has a reason.' }) : { content: cardIn(results) }
    }
    // the task that goes a long way round, unless the instructions say how
    if (said.includes('voucher')) {
      const system = systemPromptText(body)
      if (all.length === 0) heard.push({ task: said, system })
      const command = (system.includes(LINE) ? ['bun run db', 'bun run test'] : ROUND)[all.length]
      const usage = { prompt_tokens: 1_000, completion_tokens: 15_000 }
      return command ? { ...call('bash', { command, description: command }), usage } : { content: 'The voucher is right now.', usage }
    }
    return undefined
  }, { reply: 'A chat' })
  const idIn = (text = '') => /\b[0-9a-f]{8,}\b/.exec(text)?.[0]
  const cardIn = (results: string[]) => /```data-answer\n[^\n]+\n```/.exec(results.at(-1) ?? '')?.[0] ?? `NO CARD: ${results.at(-1)}`

  // ── What an Owner has prepared ──
  const api = platformClient(page.request)
  const params = { orgId: org.id }
  await noWikiByItself(page.request, org)
  const quick = `direct/${model.model}`
  await api.call('ai.connections.create', { params, body: { slug: 'quick', name: 'Quick', presetId: 'deepseek', providerType: 'pi', models: [quick], defaultModel: quick, apiKey: 'made-up-key-0123456789', workspaceScope: 'all' } })
  const repositories = await threeRepositories(page, org, fakeGithub)
  await writeWiki(page.request, org, repositories['shop-demo'].id)
  const { id: connectionId } = await connect(page.request, org, bodyOf(shop!, { about: 'What the shop sold, and to whom.' }))
  await change(page.request, org, connectionId, { seen: { schemas: ['sales'], tables: [] } })
  const editor = 'editor@acme.test'
  await addMember(org, editor, 'editor')
  await addMember(org, 'viewer@acme.test', 'viewer')

  // ── Somebody new: the wiki, two questions, a line, and on in a workspace ──
  await signInAs(page, editor, `/o/${org.slug}/agents`)
  await page.locator('[data-open-wikis]').click()
  await page.locator(`[data-wiki="${repositories['shop-demo'].id}"]`).getByRole('link').click()
  const wiki = await readWiki(page.request, org, repositories['shop-demo'].id)
  const article = page.locator('[data-wiki-page]')
  await expect(article.locator('a[data-lines]').first()).toHaveAttribute('href', new RegExp(`/blob/${wiki.commit}/`))
  await bothThemes(page)
  await shot(page, '1-wiki')

  await page.goto(`/o/${org.slug}/agents/open`)
  await expect(input(page)).toBeVisible({ timeout: 60_000 })
  await expect(chat(page).getByText(code('looksIn'), { exact: true })).toBeVisible()
  await input(page).fill('Where do we send mails to customers?')
  await input(page).press('Enter')
  await expect(answers(page)).toContainText(WHERE)
  await input(page).fill('And the refunds?')
  await input(page).press('Enter')
  await expect(answers(page)).toHaveCount(2)
  await chat(page).locator(`[data-code-place="warehouse/${REFUND}:140"]`).click()
  await expect(page.locator('[data-code-place-panel]')).toContainText(`main at ${repositories.warehouse.commit.slice(0, 7)}`)
  await bothThemes(page)
  await shot(page, '2-code')
  await page.keyboard.press('Escape')
  expect((await api.call('workspaces.list', { params })).items).toEqual([])
  // The made-up provider of this chat is not reached from a workspace, which has a model of its own
  await shareModels(org, model, { [model.model]: PRICES }, model.model)
  await answers(page).last().getByRole('button', { name: code('goOn') }).click()
  await expect(input(page)).toBeFocused()
  await page.keyboard.type('Send refunds over the queue too')
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await api.call('workspaces.list', { params })).items[0]?.state, { timeout: 240_000 }).toBe('running')
  await expect(page.getByText('I will do it.').filter({ visible: true }).first()).toBeVisible({ timeout: LONG })
  await shot(page, '3-goes-on')
  const workspace = (await api.call('workspaces.list', { params })).items[0]!
  await page.goto(`/o/${org.slug}/agents/w/${workspace.id}`)
  await loadUntilShown(page, async () => {}, page.locator('[data-workspace-app]'), { guard: consoleGuard, timeout: 120_000 })
  const slug = new URL(page.url()).searchParams.get('route')!.split('/').at(-1)!
  await trustRepositories(page)
  await expect(page.locator('[data-testid="project-name-menu"]')).toBeVisible({ timeout: 60_000 })
  const project = goalAddress({ org, workspace }, slug, false)

  // ── Three questions to the database, one of which it cannot answer; one is kept ──
  const card = page.locator('[data-answer-card]')
  await newChat(page, project)
  await pickMode(page, 'data-questions')
  await say(page, 'How many orders are there?')
  await expect(card).toHaveCount(1, { timeout: LONG })
  await expect(card.first().locator('[data-answer-check="same"]')).toBeVisible()
  await say(page, 'How many customers ordered?')
  await expect(card).toHaveCount(2, { timeout: LONG })
  await say(page, 'Why did they buy?')
  await expect(card).toHaveCount(3, { timeout: LONG })
  await expect(card.last()).toContainText('No table has a reason.')
  await expect(card.last().locator('[data-keep-page]')).toHaveCount(0)
  const number = (await card.first().locator('[data-answer-number]').textContent())!.trim()
  await card.first().locator('[data-keep-page]').click()
  const kept = (await card.first().locator('[data-open-page]').getAttribute('href', { timeout: LONG }))!
  await bothThemes(page)
  await shot(page, '4-data')
  await page.goto(kept)
  await expect(page.locator('[data-page-answer="now"]')).toContainText(number.replace(/\D*$/, ''), { timeout: LONG })
  await bothThemes(page)
  await shot(page, '5-kept')

  // ── A chat with a detour, the look back, the notes, and the same task again ──
  const task = async (): Promise<string> => {
    await newChat(page, project)
    await say(page, 'The voucher makes the total 0.00. Please repair it.')
    await expect(page.getByText('The voucher is right now.').filter({ visible: true }).first()).toBeVisible({ timeout: LONG })
    return page.url()
  }
  const long = await task()
  expect(await instructionsOf(page, slug)).not.toContain(LINE)
  await openLookBack(page)
  await expect(at(page, 'look-back')).toHaveAttribute('data-look-words', 'made', { timeout: 60_000 })
  await expect(at(page, 'look-back-detour')).toContainText('three times')
  await bothThemes(page)
  await shot(page, '6-look-back')
  const proposal = at(page, 'look-back-proposals').locator('[data-look-proposal="instructions"]')
  await button(proposal, 'lookBack.take').click()
  await expect(proposal).toHaveCount(0)
  await expect.poll(() => instructionsOf(page, slug)).toContain(LINE)

  writeMemory(workspace.id, slug, memoryOf([
    { text: 'We test with Jest.', daysAgo: 210 },
    { text: 'Run the tests with `bun run test`.', daysAgo: 60 },
    { text: 'We test with Vitest.', daysAgo: 30, chat: 'Faster tests' },
    { text: 'To run the tests, use `bun run test` from the root folder.', daysAgo: 10 },
  ]))
  await page.goto(project)
  await openMemory(page)
  await at(page, 'tidy-look').click()
  await expect(at(page, 'tidy-says')).toContainText('looked at today', { timeout: 60_000 })
  await expect(at(page, 'tidy-contradictions')).toBeVisible()
  await bothThemes(page)
  await shot(page, '7-memory')
  await button(at(page, 'tidy-contradictions'), 'memoryTidy.keepNewer').click()
  await button(at(page, 'tidy-rows').locator('[data-tidy-kind="twice"]'), 'memoryTidy.join').click()
  await button(at(page, 'tidy-rows').locator('[data-tidy-kind="twice"]'), 'memoryTidy.join').click()
  await expect(at(page, 'tidy-rows').locator('[data-tidy-kind]')).toHaveCount(0)
  const notes = readMemory(workspace.id, slug)
  expect([notes.includes('Jest'), notes.includes('Vitest'), notes.split('bun run test').length - 1]).toEqual([false, true, 1])

  const short = await task()
  expect(heard).toHaveLength(2)
  expect([heard[0]!.system.includes(LINE), heard[1]!.system.includes(LINE), heard[1]!.system.includes('We test with Jest.'), heard[1]!.system.includes('We test with Vitest.')]).toEqual([false, true, false, true])
  await openLookBack(page)
  await expect(at(page, 'look-back-sums')).toBeVisible()
  await expect(at(page, 'look-back-detour')).toContainText(en('lookBack.noDetour'))
  await shot(page, '8-again')

  // ── The same on a phone ──
  await page.setViewportSize({ width: 390, height: 844 })
  const onPhone = async (name: string, address: string, shown: Locator) => {
    await page.goto(address)
    await expect(shown).toBeVisible({ timeout: 60_000 })
    await expectNoSidewaysScroll(page, `${name} at 390 pixels`)
    await expectNoSeriousViolations(page)
    await shot(page, `phone-${name}`)
  }
  await asOwner(org, async (client) => {
    const { policy: { version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections } } = await client.call('ai.policy.get', { params })
    await client.call('ai.policy.put', { params, body: { expectedVersion: version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections, defaultConnectionSlug: 'quick' } })
  })
  await onPhone('wiki', `/o/${org.slug}/agents/wiki/${repositories['shop-demo'].id}`, article)
  await onPhone('kept', kept, page.locator('[data-page-answer="now"]'))
  await onPhone('chat', long, page.getByText('The voucher is right now.').filter({ visible: true }).first())
  await openLookBack(page)
  await expect(page.getByRole('dialog').getByText('Mark as Unread'), 'the menu is gone').toHaveCount(0)
  await expectNoSidewaysScroll(page, 'the look back at 390 pixels')
  await shot(page, 'phone-look-back')
  await page.goto(project)
  await openMemory(page)
  await expect(at(page, 'tidy-says')).toBeVisible()
  await expectNoSidewaysScroll(page, 'the memory at 390 pixels')
  await shot(page, 'phone-memory')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/o/${org.slug}/agents/open`)
  await fresh(page).click()
  await expect(answers(page)).toHaveCount(0)
  await page.setViewportSize({ width: 390, height: 844 })
  await input(page).fill('Where do we send mails to customers?')
  await input(page).press('Enter')
  await expect(answers(page)).toContainText(WHERE)
  await expectNoSidewaysScroll(page, 'the answer at 390 pixels')
  await shot(page, 'phone-code')

  // ── With the keyboard alone ──
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/o/${org.slug}/agents/open`)
  await expect(answers(page)).toHaveCount(1, { timeout: 60_000 })
  const another = fresh(page).locator('xpath=ancestor-or-self::*[self::a or self::button or @role="button"][1]')
  await tabTo(page, another, 120)
  await page.keyboard.press('Enter')
  await expect(answers(page)).toHaveCount(0)
  await tabTo(page, input(page), 120)
  await page.keyboard.type('Where do we send mails to customers?')
  await page.keyboard.press('Enter')
  await expect(answers(page)).toContainText(WHERE)
  const place = chat(page).locator(`[data-code-place="mail-worker/${SEND}:21"]`)
  await tabTo(page, place, 120)
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-code-place-panel]')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-code-place-panel]')).toHaveCount(0)
  await expect(place).toBeFocused()
  await page.goto(`/o/${org.slug}/agents/wiki/${repositories['shop-demo'].id}`)
  const second = page.locator('[data-wiki-tree]').getByRole('link', { name: wiki.pages[1]!.title, exact: true })
  await expect(second).toBeVisible()
  await tabTo(page, second, 120)
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(new RegExp(encodeURIComponent(wiki.pages[1]!.slug)))
  await page.goto(short)
  await openLookBack(page)
  await page.keyboard.press('Escape')
  await page.goto(kept)
  await expect(page.locator('[data-page-answer="now"]')).toBeVisible({ timeout: LONG })
  await page.goto(project)
  await openMemory(page)
  await tabTo(page, at(page, 'tidy-look'), 120)
  await page.keyboard.press('Enter')
  await expect(at(page, 'tidy-says')).toContainText('looked at today', { timeout: 60_000 })

  // ── Who has no right ──
  consoleGuard.allow(/status of (403|404)/)
  const reach = async (who: string) => {
    const { csrfToken } = (await (await page.request.get('/api/v1/me')).json()) as { csrfToken: string }
    const status = async (path: string, method = 'GET', data?: object) => (await page.request.fetch(`/api/v1/orgs/${org.id}${path}`, { method, data, headers: { origin: stack.web, 'x-csrf-token': csrfToken }, failOnStatusCode: false })).status()
    return {
      who,
      wiki: await status(`/repositories/${repositories['shop-demo'].id}/wiki`),
      ask: await status('/ai/cowork', 'POST', { message: 'Where?', turns: [], code: { depth: 'quick' } }),
      database: await status(`/data-connections/${connectionId}/questions`, 'POST', { title: 'x', statement: 'SELECT 1' }),
      workspace: await status(`/workspaces/${workspace.id}`),
    }
  }
  await signInAs(page, 'viewer@acme.test', `/o/${org.slug}/agents`)
  // A Viewer reads what the code says and asks nothing that costs; the workspace is another person's.
  expect(await reach('viewer')).toEqual({ who: 'viewer', wiki: 200, ask: 403, database: 403, workspace: 403 })
  const settled = () => expect(page.getByText(/^Loading/)).toHaveCount(0, { timeout: 60_000 })
  await page.goto(project)
  await settled()
  await shot(page, 'viewer-workspace')
  await expect(at(page, 'project-workspace')).toHaveCount(0)
  await page.goto(kept)
  await settled()
  await expect(page.getByText('8,820')).toHaveCount(0)
  await shot(page, 'viewer-kept')
  await signInAs(page, 'owner@globex.test', '/')
  const stranger = await reach('globex')
  expect(stranger).toEqual({ who: 'globex', wiki: 404, ask: 404, database: 404, workspace: 404 })

  // ── The switches off: as it was before ──
  for (const flag of FLAGS) await setFlag(flag, '--remove-allow-org', org.slug)
  await signInAs(page, editor, `/o/${org.slug}/agents`)
  await expect.poll(async () => { const { flags } = await platformClient(page.request).call('flags.org', { params }); return FLAGS.filter((flag) => (flags as Record<string, unknown>)[flag]) }, { timeout: 60_000 }).toEqual([])
  await page.goto(`/o/${org.slug}/agents`)
  await expect(input(page).or(page.locator('[data-all-work]')).first()).toBeVisible({ timeout: 60_000 }).catch(() => {})
  await expect(page.locator('[data-open-wikis]')).toHaveCount(0)
  await page.goto(`/o/${org.slug}/agents/open`)
  await expect(input(page)).toBeVisible({ timeout: 60_000 })
  await expect(chat(page).getByText(code('looksIn'), { exact: true })).toHaveCount(0)
  await shot(page, 'off-chat')
  await page.goto(project)
  await openMemory(page)
  await expect(at(page, 'memory-tidy')).toHaveCount(0)
  await shot(page, 'off-memory')
  expect(await reach('off')).toMatchObject({ wiki: 403, database: 403, workspace: 200 })
  expect(inRunner(workspace.id, 'echo there'), 'the workspace is as it was').toBe('there')
})

/** The three repositories of the made-up shop, each in the index at its last commit. */
async function threeRepositories(page: Page, org: TestOrg, fakeGithub: FakeGithubHelpers): Promise<Record<keyof typeof SHOP, { id: string; fullName: string; commit: string }>> {
  const from = { 'shop-demo': 'hello-world', warehouse: 'specs-demo', 'mail-worker': 'billing-demo' } as const
  const { repositories } = await fakeGithub.installApp(org, { repositories: Object.values(from) })
  const made = {} as Record<keyof typeof SHOP, { id: string; fullName: string; commit: string }>
  for (const [name, source] of Object.entries(from) as Array<[keyof typeof SHOP, string]>) {
    const before = repositories.find((one) => one.fullName.endsWith(`/${source}`))!
    const fullName = `${before.fullName.split('/')[0]}/${name}`
    await fakeGithub.renameRepository(before.fullName, fullName)
    const commit = await fakeGithub.pushCommit(fullName, { ...SHOP[name], ...(name === 'mail-worker' ? {} : TESTS) }, 'The shop', { replace: true })
    await fakeGithub.sendWebhook('push', undefined, { repo: fullName })
    made[name] = { id: before.id, fullName, commit }
  }
  const client = platformClient(page.request)
  await expect.poll(async () => {
    const { items } = await client.call('codeIndex.list', { params: { orgId: org.id }, query: { limit: 50, state: 'wanted' } })
    return Object.values(made).map((one) => items.find((row) => row.fullName === one.fullName)?.index?.commit)
  }, { timeout: 300_000, intervals: [2_000] }).toEqual(Object.values(made).map((one) => one.commit))
  return made
}
