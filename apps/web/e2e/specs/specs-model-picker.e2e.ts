/**
 * TIM-2 (#2262): "How strong shall the model be?", the one picker with Recommended, Strong and Quick, with `specs.full_depth` and without a
 * runner: which model an answer then takes is in `models.integration.ts` of the API.
 *
 * - In a chat: one word beside the button that sends. A press opens the three with what each is good for and what it costs for what is typed;
 *   the names stand under Details, and one of them can be chosen there. Two chats keep what was chosen for each, also after a reload; an
 *   answer names its model under Details only. Without a price it says so, and never $0.
 * - The words cannot be read: the question goes all the same. One model only: no picker. The switch off: the list of names, as before.
 * - The same picker beside a page (Draft and Refine), at an item and in the window of its run, at an automation, in a skill, and at the tree of
 *   a long run.
 * - Arrow keys, Escape, 1440 to 320 pixels, there as a sheet from below, a thumb, light and dark, axe.
 */
import type { Locator, Page } from '@playwright/test'
import type { AgentChat, ModelsBehindWords, ModelWord } from '@nexgile/platform-client'
import { platformScript, setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { FakeGithubHelpers } from '../support/fixtures.ts'
import { en } from '../support/session-checks.ts'
import { createSettledWorkspace, deleteWorkspaces } from '../support/workspace.ts'
import { editorSpec, openDocument, untilStored } from './support/spec-editor.ts'
import { runDocumentAction } from './support/document-actions.ts'
import { putTreeRun } from './support/product-tree.ts'
import { openPanel } from './support/side-panel.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDDIE = 'editor@acme.test'
const VICTOR = 'viewer@acme.test'
const PEOPLE = [{ email: EDDIE, orgRole: 'editor' as const }, { email: VICTOR, orgRole: 'viewer' as const }]

const LARGE = 'claude-opus-5-5'
const MIDDLE = 'claude-sonnet-5-5'
const SMALL = 'claude-haiku-4-5'
const THREE = [MIDDLE, LARGE, SMALL]
const at = (model: string) => ({ connection: 'house', model })
const WORDS: ModelsBehindWords = { recommended: at(MIDDLE), strong: at(LARGE), quick: at(SMALL) }
const PRICES = { [LARGE]: { inputPrice: 5, outputPrice: 25, cachedInputPrice: 0.5 }, [MIDDLE]: { inputPrice: 3, outputPrice: 15, cachedInputPrice: 0.3 }, [SMALL]: { inputPrice: 1, outputPrice: 5, cachedInputPrice: 0.1 } }

/** The request for the words; a file of the application has this name too. */
const MODEL_WORDS = /\/api\/.*\/model-words/
const box = (page: Page) => page.locator('[data-agent-chat]')
const button = (scope: Page | Locator) => scope.locator('button[data-model-word-choice]')
const menu = (page: Page) => page.locator('[data-model-word-menu]')
const entry = (page: Page, word: ModelWord) => menu(page).locator(`[data-model-word="${word}"]`)
const cost = (page: Page, word: ModelWord) => entry(page, word).locator('[data-model-word-cost]')
const details = (page: Page) => menu(page).locator('[data-model-word-details]')
const inDollars = async (of: Locator) => Number(/\$([\d.]+)/.exec((await of.textContent())!)![1])

/** The organisation's shared connection. Nothing here asks one of its models. */
async function connect(team: SpecsTeam, models: string[], modelDetails: typeof PRICES | Record<string, never> = {}): Promise<void> {
  const client = clientOf(team)
  const params = { orgId: team.orgId }
  await client.call('ai.connections.create', {
    params,
    body: { slug: 'house', name: 'House models', presetId: 'custom', providerType: 'pi_compat', baseUrl: 'https://models.example.test/v1', models, modelDetails, defaultModel: models[0]!, apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
  })
  const { policy: { version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections } } = await client.call('ai.policy.get', { params })
  await client.call('ai.policy.put', { params, body: { expectedVersion: version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections, defaultConnectionSlug: 'house' } })
}
async function changeHouse(team: SpecsTeam, change: { models?: string[]; modelDetails?: typeof PRICES }): Promise<void> {
  const client = clientOf(team)
  const { items: [house] } = await client.call('ai.connections.list', { params: { orgId: team.orgId } })
  await client.call('ai.connections.update', { params: { orgId: team.orgId, connectionId: house!.id }, body: { expectedVersion: house!.version, ...change, ...(change.models ? { defaultModel: change.models[0]! } : {}) } })
}
async function choose(team: SpecsTeam, models: ModelsBehindWords | null): Promise<void> {
  const client = clientOf(team)
  const { version } = await client.call('ai.modelWords.get', { params: { orgId: team.orgId } })
  await client.call('ai.modelWords.put', { params: { orgId: team.orgId }, body: { expectedVersion: version, models } })
}
const deep = (team: SpecsTeam) => setFlag('specs.full_depth', '--allow-org', team.orgSlug)

const literal = (s: string) => `'${s.replace(/'/g, "''")}'`
/** The chat's answer ends as a finished turn ends it, with what its word stood for. */
async function finishAnswer(chatId: string, text: string, by: Record<string, string>): Promise<void> {
  const statement = `with m as (update spec_agent_chat_messages set status = 'done', text = ${literal(text)}, model = ${literal(by.model!)}, answer_model = ${literal(JSON.stringify(by))}::text::jsonb, seq = seq + 1, finished_at = now()
       where chat_id = ${literal(chatId)} and role = 'agent' and status = 'streaming' returning id, chat_id, seq)
     select pg_notify('agent_chat', chat_id::text || ':' || id::text || ':' || seq::text) from m`
  await platformScript(['-e', `const sql = new Bun.SQL(process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL, { max: 1 }); await sql.unsafe(${JSON.stringify(statement)}); await sql.close()`])
}

const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
/** What a person can read on the page: no name of a model is part of it. */
async function saysNoModel(page: Page): Promise<void> {
  for (const name of THREE) await expect(page.locator('body')).not.toContainText(name)
}
/** Opens the picker, looks at what is there, chooses `word` and says that the button has it. */
async function pick(page: Page, scope: Locator, word: ModelWord, uses: 'use' | 'run'): Promise<void> {
  await saysNoModel(page)
  await button(scope).click()
  await expect(menu(page)).toBeVisible()
  const key = (of: string) => en(`specs.modelWord.use.${of}${uses === 'run' ? 'Run' : ''}`)
  for (const of of ['recommended', 'strong', 'quick'] as const) {
    await expect(entry(page, of)).toContainText(key(of))
    await expect(cost(page, of)).toHaveText(/^about \$\d/)
  }
  expect(await inDollars(cost(page, 'strong'))).toBeGreaterThan(await inDollars(cost(page, 'quick')))
  await saysNoModel(page)
  await entry(page, word).click()
  await expect(menu(page)).toHaveCount(0)
  await expect(button(scope)).toHaveAttribute('data-model-word-choice', word)
}

test('in a chat: a word with what it is good for and what it costs, the names under Details, and each chat keeps its own', async ({ browser, specsTeam }, testInfo) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, PEOPLE)
  await connect(team, THREE)
  await choose(team, WORDS)
  await deep(team)
  const { project } = await editorSpec(team, { [EDDIE]: 'editor', [VICTOR]: 'viewer' }, 'WORD')
  const { page } = team.people[EDDIE]!
  const address = `${specsPaths.project(team.orgSlug, 'WORD')}/ask`
  await page.setViewportSize({ width: 1280, height: 900 })
  const now = button(box(page))
  await openShown(page, team, address, now)
  await expect(now).toHaveText(/Recommended$/)
  await expect(now).toHaveAccessibleName('Model Recommended')
  await expect(page.locator('select[data-chat-model]')).toHaveCount(0)

  // Nobody entered a price: it says so
  await now.click()
  await expect(menu(page)).toContainText('How strong shall the model be?')
  await expect(menu(page).locator('[data-model-word-cost]')).toHaveText(['no price known', 'no price known', 'no price known'])
  await expect(entry(page, 'recommended')).toHaveAttribute('aria-checked', 'true')
  await saysNoModel(page)
  // Escape closes it, and the focus is where it was
  await page.keyboard.press('Escape')
  await expect(menu(page)).toHaveCount(0)
  await expect(now).toBeFocused()

  // With prices: what is typed decides which work it is. To write costs more than to look something up
  await changeHouse(team, { modelDetails: PRICES })
  await reloadShown(page, team, now)
  const question = box(page).locator('[data-chat-question]')
  const costOf = async (text: string, word: ModelWord) => {
    await question.fill(text)
    await now.click()
    // the list hears the keyboard once it has the focus; the prices are known here, so they can be read before that
    await expect(async () => expect(await menu(page).evaluate((el) => el.contains(document.activeElement))).toBe(true)).toPass({ timeout: 10_000 })
    const said = await inDollars(cost(page, word))
    await page.keyboard.press('Escape')
    // an Enter in the same moment would still meet the open list
    await expect(entry(page, word)).toHaveCount(0)
    return said
  }
  const [write, find] = [await costOf('Write a deep specification for trying a payment again.', 'strong'), await costOf('Where is the retry of a payment described?', 'strong')]
  expect(write).toBeGreaterThan(find)
  expect(find).toBeGreaterThan(0)

  // The keyboard alone: down to Strong, Enter
  await now.focus()
  await page.keyboard.press('Enter')
  await expect(entry(page, 'recommended')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(entry(page, 'strong')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(entry(page, 'quick')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(details(page)).toBeFocused()
  await saysNoModel(page)
  await page.keyboard.press('Enter')
  await expect(details(page)).toHaveAttribute('aria-expanded', 'true')
  await expect(menu(page).locator('[data-model-word-names]')).toContainText(`${LARGE} writes and checks, ${SMALL} finds and sorts, ${MIDDLE} does the rest.`)
  await testInfo.attach('details.png', { body: await page.screenshot(), contentType: 'image/png' })
  await expectNoSeriousViolations(page)
  await entry(page, 'strong').focus()
  await page.keyboard.press('Enter')
  await expect(now).toHaveText(/Strong$/)
  await saysNoModel(page)

  // The first question starts the chat with the word, and the answer names its model under Details
  const created = page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith('/agent-chats'))
  await question.fill('Which steps has the order?')
  await box(page).locator('[data-chat-send]').click()
  expect((await created).postDataJSON()).toEqual({ modelWord: 'strong' })
  const client = clientOf(team, team.people[EDDIE]!)
  const chats = async (): Promise<AgentChat[]> => (await client.call('specs.agentChats.list', { params: { orgId: team.orgId, projectId: project.id } })).items
  await expect.poll(async () => (await chats()).map((chat) => [chat.modelWord, chat.model])).toEqual([['strong', null]])
  const [strong] = await chats()
  const answer = box(page).locator('[data-chat-message="agent"]').last()
  await expect(answer).toHaveAttribute('data-answer-status', 'streaming')
  await finishAnswer(strong!.id, 'It has three steps.', { word: 'strong', kind: 'strong', model: LARGE, work: 'other', connection: 'house', insteadOf: 'claude-opus-6', before: MIDDLE })
  await expect(answer).toContainText('It has three steps.', { timeout: 15_000 })
  await saysNoModel(page)
  await answer.locator('[data-answer-fold="model"]').click()
  await expect(answer.locator('[data-model-details-said] p')).toHaveText([
    `Strong: written with ${LARGE}.`,
    `claude-opus-6 belongs to this word and is away, so ${LARGE} answered.`,
    `Your answer before this one had ${MIDDLE}. The word now stands for ${LARGE}.`,
  ])
  await testInfo.attach('answer.png', { body: await answer.screenshot(), contentType: 'image/png' })
  await answer.locator('[data-answer-fold="model"]').click()
  await saysNoModel(page)

  // Another chat has Quick. After a reload both have their own
  const other = await client.call('specs.agentChats.create', { params: { orgId: team.orgId, projectId: project.id }, body: {} })
  await openShown(page, team, `${address}?chat=${other.chat.id}`, now)
  await expect(now).toHaveText(/Recommended$/)
  await now.click()
  await entry(page, 'quick').click()
  await expect(now).toHaveText(/Quick$/)
  await expect(page.getByText(en('specs.agent.chat.model.said', { model: 'Quick' }))).toBeAttached()
  await expect.poll(async () => (await chats()).find((chat) => chat.id === other.chat.id)?.modelWord).toBe('quick')
  await reloadShown(page, team, now)
  await expect(now).toHaveText(/Quick$/)
  await openShown(page, team, `${address}?chat=${strong!.id}`, now)
  await expect(now).toHaveText(/Strong$/)

  // One of them by its name, for whoever wants it: it stays shown, and the picker opens where it is
  await now.click()
  await details(page).click()
  const byName = menu(page).locator(`[data-model-word="named:house/${MIDDLE}"]`)
  await byName.click()
  await expect(now).toHaveText(new RegExp(`${MIDDLE}$`))
  await expect.poll(async () => (await chats()).filter((chat) => chat.id === strong!.id).map((chat) => [chat.model, chat.modelWord ?? null])).toEqual([[at(MIDDLE), null]])
  await reloadShown(page, team, now)
  await expect(now).toHaveText(new RegExp(`${MIDDLE}$`))
  await now.click()
  await expect(byName).toHaveAttribute('aria-checked', 'true')
  await entry(page, 'recommended').click()
  await expect(now).toHaveText(/Recommended$/)

  // Every size, light and dark. On a phone it is a sheet from below
  await question.fill('Write the page about failed payments')
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    for (const width of [1440, 1280, 640, 390, 320]) {
      await page.setViewportSize({ width, height: 800 })
      // as long as a hand presses: the sheet has come under the mouse by then, and letting go there is no choice
      await now.click({ delay: 120 })
      await expect(menu(page)).toBeVisible()
      await expect(now).toHaveAttribute('data-model-word-choice', 'recommended')
      expect(await sideways(page), `${width} px, ${colorScheme}`).toBeLessThanOrEqual(0)
      await expect(async () => {
        const at = (await menu(page).boundingBox())!
        if (width < 640) expect([at.x, Math.round(at.width), Math.round(at.y + at.height)], `${width} px: a sheet from below`).toEqual([0, width, 800])
        else expect(at.x >= 0 && at.x + at.width <= width && at.y >= 0 && at.y + at.height <= 800, `${width} px: it is in the window`).toBe(true)
      }).toPass({ timeout: 5_000 })
      if (width < 640) for (const row of await menu(page).locator('[role^=menuitem]').all()) expect((await row.boundingBox())!.height, 'a thumb hits it').toBeGreaterThanOrEqual(44)
      if (width === 1280 || width === 320) {
        await expectNoSeriousViolations(page)
        await testInfo.attach(`picker-${width}-${colorScheme}.png`, { body: await page.screenshot(), contentType: 'image/png' })
      }
      await page.keyboard.press('Escape')
      await expect(menu(page)).toHaveCount(0)
    }
  }

  // A name of 200 characters, in several scripts and with marks of HTML, stands there as it is and makes nothing wider
  await page.emulateMedia({ colorScheme: 'light' })
  const long = `größer-模型-😀-שלום-<b>fett</b>-${'a-very-long-name-'.repeat(12)}`.slice(0, 200)
  const names = /\/api\/.*\/(model-words|agent-models)/
  await page.route(names, async (route) => {
    const res = await route.fetch()
    await route.fulfill({ response: res, body: (await res.text()).replaceAll(MIDDLE, long) })
  })
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await reloadShown(page, team, now)
    await question.fill('Write the page about failed payments')
    await now.click()
    await details(page).click()
    await expect(menu(page)).toContainText(long)
    expect(await sideways(page), `${width} px, a long name`).toBeLessThanOrEqual(0)
    expect(await menu(page).evaluate((el) => el.scrollWidth - el.clientWidth), `${width} px: the name stays in the menu`).toBe(0)
    await page.keyboard.press('Escape')
  }
  await page.unroute(names)

  // A Viewer has chats of their own, with the same choice, and changes nobody else's
  const victor = team.people[VICTOR]!.page
  await openShown(victor, team, address, button(box(victor)))
  await expect(button(box(victor))).toHaveText(/Recommended$/)
  await expect(clientOf(team, team.people[VICTOR]!).call('specs.agentChats.update', { params: { orgId: team.orgId, chatId: strong!.id }, body: { modelWord: 'quick' } })).rejects.toMatchObject({ status: 404 })
})

test('the words cannot be read, one model only, a model that has gone, and the switch off', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [PEOPLE[0]!])
  await connect(team, THREE, PRICES)
  await deep(team)
  const { project } = await editorSpec(team, { [EDDIE]: 'editor' }, 'WORD')
  const { page, consoleGuard } = team.people[EDDIE]!
  const address = `${specsPaths.project(team.orgSlug, 'WORD')}/ask`
  const question = box(page).locator('[data-chat-question]')
  const client = clientOf(team, team.people[EDDIE]!)

  // The line is gone for that one request: no picker, and the question is sent as with Recommended
  consoleGuard.allow(/model-words/)
  await page.route(MODEL_WORDS, (route) => route.abort())
  await openShown(page, team, address, question)
  await question.fill('Which steps has the order?')
  await expect(button(box(page))).toHaveCount(0)
  await expect(page.locator('select[data-chat-model]')).toHaveCount(0)
  const created = page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith('/agent-chats'))
  await box(page).locator('[data-chat-send]').click()
  expect((await created).postDataJSON()).toEqual({})
  await expect(box(page).locator('[data-chat-message="person"]')).toContainText('Which steps has the order?')
  await page.unroute(MODEL_WORDS)

  // Five seconds for the answer: its place is held, and the button beside it does not move
  await page.route(MODEL_WORDS, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 5_000))
    await route.continue().catch(() => {})
  })
  await openShown(page, team, address, question)
  await expect(box(page).locator('[data-chat-model-wait]')).toBeAttached()
  await question.fill('It can be typed meanwhile')
  await expect(button(box(page))).toHaveText(/Recommended$/, { timeout: 15_000 })
  await expect(question).toHaveValue('It can be typed meanwhile')
  await page.unroute(MODEL_WORDS)

  // A chat with a named model that is gone says who answers meanwhile
  const { chat } = await client.call('specs.agentChats.create', { params: { orgId: team.orgId, projectId: project.id }, body: { model: at(LARGE) } })
  await changeHouse(team, { models: [MIDDLE, SMALL] })
  await openShown(page, team, `${address}?chat=${chat.id}`, button(box(page)))
  await expect(box(page).locator('[data-chat-model-note]')).toHaveText(en('specs.agent.chat.model.unavailableWord'))
  await expect(button(box(page))).toHaveText(new RegExp(`${LARGE}$`))
  await expectNoSeriousViolations(page)

  // One model: all words mean it, and nobody is asked
  await changeHouse(team, { models: [MIDDLE] })
  const read = page.waitForResponse((answer) => MODEL_WORDS.test(answer.url()))
  await openShown(page, team, address, question)
  await read
  await expect(box(page).locator('[data-chat-model-wait]')).toHaveCount(0)
  await expect(button(box(page))).toHaveCount(0)

  // The switch off: the list of names, as it was
  await changeHouse(team, { models: THREE })
  await setFlag('specs.full_depth', '--deny-org', team.orgSlug)
  try {
    await expect.poll(async () => client.call('specs.agentChats.create', { params: { orgId: team.orgId, projectId: project.id }, body: { modelWord: 'quick' } }).then(() => 'made', (error: { code?: string }) => error.code), { timeout: 30_000 }).toBe('feature_disabled')
    await openShown(page, team, address, page.locator('select[data-chat-model]'))
    await expect(button(box(page))).toHaveCount(0)
    await expect(page.locator('select[data-chat-model] option')).toHaveCount(4)
  } finally {
    await deep(team)
  }
})

test('the same picker beside a page, at an item and its run, at an automation, in a skill', async ({ browser, specsTeam, fakeGithub }, testInfo) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [PEOPLE[0]!])
  await connect(team, THREE, PRICES)
  await choose(team, WORDS)
  await deep(team)
  const target = await editorSpec(team, { [EDDIE]: 'editor' }, 'WORD')
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: target.project.id }
  const { page } = team.people[EDDIE]!
  await page.setViewportSize({ width: 1440, height: 900 })

  // Draft beside a page: the job has the word
  await openDocument(page, team, target, 'requirements')
  await runDocumentAction(page, 'agent.draft')
  const form = page.locator('[data-agent-instruction]')
  await pick(page, form, 'strong', 'use')
  await expectNoSeriousViolations(page)
  await testInfo.attach('draft.png', { body: await page.screenshot(), contentType: 'image/png' })
  const asked = page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith('/agent-jobs'))
  await page.locator('[data-agent-submit]').click()
  expect((await asked).postDataJSON()).toMatchObject({ kind: 'draft', model: 'strong' })
  await expect.poll(async () => (await client.call('specs.agentJobs.list', { params, query: {} })).jobs.map((job) => job.modelWord)).toEqual(['strong'])

  // An item, and the window of its run, which begins with the word of the item
  const { key } = await client.call('specs.workItems.create', { params, body: { title: 'Keep the basket for sixty days', status: 'ready', description: { purpose: 'A customer finds the basket again.', acceptance: ['The basket is there after 59 days'] } } })
  const path = specsPaths.item(team.orgSlug, 'WORD', key)
  const row = page.locator('[data-item-field-row="model"]')
  await openShown(page, team, path, button(row))
  await pick(page, row, 'strong', 'run')
  await expect.poll(async () => (await client.call('specs.workItems.get', { params: { orgId: team.orgId, key }, query: {} })).model).toBe('strong')
  await expectNoSeriousViolations(page)
  try {
    await withRepository(team, target.project.id, fakeGithub)
    const owner = team.owner.page
    await openShown(owner, team, path, button(owner.locator('[data-item-field-row="model"]')))
    await owner.locator('[data-run-in-cloud="run"]').click()
    const dialog = owner.locator('dialog[data-settings-dialog="run-in-cloud"]')
    await expect(button(dialog)).toHaveAttribute('data-model-word-choice', 'strong', { timeout: 30_000 })
    await pick(owner, dialog, 'quick', 'run')
    await expect(dialog.locator('[data-run-field="model"]')).toContainText(en('specs.modelWord.quickHint'))
    // Escape closes the list first, and the window stays
    await button(dialog).click()
    await owner.keyboard.press('Escape')
    await expect(menu(owner)).toHaveCount(0)
    await expect(dialog).toBeVisible()
    await expectNoSeriousViolations(owner)
    await testInfo.attach('run.png', { body: await owner.screenshot(), contentType: 'image/png' })
  } finally {
    await deleteWorkspaces(team.org)
  }

  // An automation: with a skill it says what the skill says, until somebody chooses
  const skill = await client.call('specs.projectDocs.create', { params, body: { kind: 'skill', name: 'sort-feedback', title: 'Sort feedback', category: 'general', description: 'Use when feedback has to be sorted.' } })
  const field = (name: string) => team.owner.page.locator(`[data-automation-field="${name}"]`)
  const owner = team.owner.page
  await openShown(owner, team, `${specsPaths.project(team.orgSlug, 'WORD')}/automations/new`, owner.locator('[data-automation-form]'))
  await field('name').fill('Read what came in')
  await field('actionType').selectOption('agent_prompt')
  await field('agentInstructions').fill('Say in one sentence what is new.')
  await pick(owner, field('modelWord'), 'quick', 'use')
  await expectNoSeriousViolations(owner)
  await owner.locator('[data-automation-save]').click()
  await expect.poll(async () => (await client.call('specs.automations.list', { params })).items.map((one) => 'model' in one.action ? one.action.model : null)).toEqual(['quick'])
  // work in a cloud workspace is a run
  await field('actionType').selectOption('cloud_task')
  await button(field('modelWord')).click()
  await expect(entry(owner, 'strong')).toContainText(en('specs.modelWord.use.strongRun'))
  await owner.keyboard.press('Escape')

  // A skill
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'WORD')}/skills/sort-feedback`, page.locator('[data-editor-ready="true"]'))
  await openPanel(page, 'skill')
  await pick(page, page.locator('[data-skill-field="model"]'), 'quick', 'use')
  await untilStored(team, skill.id, (text) => text.includes('model_word: quick'), 'the skill says Quick')
  await expectNoSeriousViolations(page)
})

test('at the tree of a long run, with what this run costs by each word', async ({ browser, specsTeam, fakeGithub }, testInfo) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [PEOPLE[0]!])
  await connect(team, THREE, PRICES)
  await choose(team, WORDS)
  await deep(team)
  const client = clientOf(team)
  const repository = (await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })).repositories[0]!
  const project = await createProject(team, { name: 'Outdoor shop', key: 'SHOP', visibility: 'private' })
  await addProjectMember(team, project.id, EDDIE, 'editor')
  const connection = await client.call('specs.repositories.connect', { params: { orgId: team.orgId, projectId: project.id }, body: { gitRepositoryId: repository.id } })
  await putTreeRun(team, project, { id: connection.id, fullName: repository.fullName }, {})
  const page = team.owner.page
  const card = page.locator('[data-tree-card="how"]')
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/recovery`, button(card))
  await expect(card.locator('input[type="radio"]')).toHaveCount(0)
  await pick(page, card, 'strong', 'use')
  // it is the price of all this, not of one page
  await button(card).click()
  expect(await inDollars(cost(page, 'strong'))).toBeGreaterThan(0.2)
  await page.keyboard.press('Escape')
  await expectNoSeriousViolations(page)
  await testInfo.attach('tree.png', { body: await page.screenshot(), contentType: 'image/png' })
})

/** A repository in the project and a workspace that has it, so that the window of a run has where to run. */
async function withRepository(team: SpecsTeam, projectId: string, fakeGithub: FakeGithubHelpers): Promise<void> {
  const { repositories: [repository] } = await fakeGithub.installApp(team.org, { repositories: ['hello-world'] })
  await clientOf(team).call('specs.repositories.connect', { params: { orgId: team.orgId, projectId }, body: { gitRepositoryId: repository!.id } })
  await createSettledWorkspace(team.org, { name: 'Shop', repositoryIds: [repository!.id] })
}
