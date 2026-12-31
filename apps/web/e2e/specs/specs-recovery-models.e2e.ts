/**
 * TIM-3 (#2263): how strong the models of a long run are, on the local stack, with an organisation that offers a strong model and a quick one.
 *
 * - **Chosen** beside the budget when the tree is approved, with the keyboard: the cost follows the word. Changed while the run is paused, by two
 *   people at the same moment. A reader and another organisation change nothing; a wrong body names its field.
 * - The line that breaks, an answer after seconds, a double press; axe in light and dark; 390 and 320 px, by finger; 1,000 parts of a run.
 * - **With runner containers** a whole run: which model is asked for which step, the strong one that answers 529 in the middle and is waited for,
 *   and what the page and the report say of it. With one model nobody is asked anything.
 *
 * Every step of the waiting is tested on PostgreSQL with a clock (`recovery-work.integration.ts`), and what is chosen by `step-models.test.ts`.
 */
import type { Browser, Page } from '@playwright/test'
import type { FakeTurn } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { FakeGithubHelpers, ScriptedModel } from '../support/fixtures.ts'
import { signInPath } from '../support/people.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { literal, systemSql } from './support/chat-turns.ts'
import { pageTurn } from './support/design-page-agent.ts'
import { putTreeRun } from './support/product-tree.ts'
import type { Body } from './support/scripted-prompt.ts'
import { branchTurn, treeTurn } from './support/tree-agent.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDDIE = 'editor@acme.test'
const VICTOR = 'viewer@acme.test'
const TEAM = [{ email: EDDIE, orgRole: 'editor' }, { email: VICTOR, orgRole: 'viewer' }] as const
const KEY = 'SHOP'
const PRICES = { strong: { inputPrice: 1.32, cachedInputPrice: 0.044, outputPrice: 3.96 }, quick: { inputPrice: 0.3, cachedInputPrice: 0.006, outputPrice: 1.2 } }

/** The organisation's connection with these models, the first of them behind Strong and Recommended and the last behind Quick. */
async function offer(team: SpecsTeam, baseUrl: string, models: readonly string[]): Promise<void> {
  const client = clientOf(team)
  const params = { orgId: team.orgId }
  const [strong, quick] = [models[0]!, models.at(-1)!]
  await client.call('ai.connections.create', {
    params,
    body: { slug: 'house', name: 'House models', presetId: 'custom', providerType: 'pi_compat', baseUrl, models: [...models], modelDetails: { [quick]: PRICES.quick, [strong]: PRICES.strong }, defaultModel: strong, apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
  })
  const { policy: { version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections } } = await client.call('ai.policy.get', { params })
  await client.call('ai.policy.put', { params, body: { expectedVersion: version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections, defaultConnectionSlug: 'house' } })
  if (strong === quick) return
  const behind = (model: string) => ({ connection: 'house', model })
  await client.call('ai.modelWords.put', { params, body: { expectedVersion: (await client.call('ai.modelWords.get', { params })).version, models: { strong: behind(strong), recommended: behind(strong), quick: behind(quick) } } })
}

async function aShop(browser: Browser, build: (browser: Browser, members: typeof TEAM) => Promise<SpecsTeam>, fakeGithub: FakeGithubHelpers) {
  const team = await build(browser, TEAM)
  await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
  const client = clientOf(team)
  const repository = (await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })).repositories[0]!
  const project = await createProject(team, { name: 'Outdoor shop', key: KEY, visibility: 'private' })
  await addProjectMember(team, project.id, EDDIE, 'editor')
  await addProjectMember(team, project.id, VICTOR, 'viewer')
  const params = { orgId: team.orgId, projectId: project.id }
  const connection = await client.call('specs.repositories.connect', { params, body: { gitRepositoryId: repository.id } })
  return { team, client, params, project, repository: { id: connection.id, fullName: repository.fullName }, home: `${specsPaths.project(team.orgSlug, KEY)}/recovery` }
}

/** A run whose tree waits for a person, in an organisation whose models nobody asks. */
async function aPlannedRun(browser: Browser, build: Parameters<typeof aShop>[1], fakeGithub: FakeGithubHelpers, o: Parameters<typeof putTreeRun>[3] = {}) {
  const shop = await aShop(browser, build, fakeGithub)
  await offer(shop.team, 'https://models.example.test/v1', ['house-large', 'house-small'])
  const { runId } = await putTreeRun(shop.team, shop.project, shop.repository, o)
  const at = { ...shop.params, runId }
  // what is left of it is known by the features of its branches
  await systemSql([`update recovery_areas a set branch = jsonb_build_object('features', (select jsonb_agg(f.id) from recovery_features f where f.run_id = a.run_id), 'neighbours', '[]'::jsonb, 'others', '[]'::jsonb) where run_id = ${literal(runId)} and position = 1`])
  return { ...shop, at, runNow: () => shop.client.call('specs.recovery.get', { params: at }) }
}

type Word = 'quick' | 'recommended' | 'strong'
/** The picker of every place (TIM-2), in the window of a run where one is open. */
const picker = (page: Page) => page.locator('[data-work-word] button[data-model-word-choice]').last()
const entry = (page: Page, word: Word) => page.locator(`[data-model-word-menu] [data-model-word="${word}"]`)
const isChosen = (page: Page, word: Word) => expect(picker(page)).toHaveAttribute('data-model-word-choice', word)
async function press(page: Page, word: Word): Promise<void> {
  await picker(page).click()
  await entry(page, word).click()
  await isChosen(page, word)
}
const weaker = (page: Page) => page.locator('[data-recovery-weaker]')
const dialog = (page: Page) => page.locator('dialog[open]')
const run = (page: Page, state: string) => page.locator(`[data-recovery-run-state="${state}"]`)
/** While a run writes, all that is about the run itself stands folded below who writes what (WHL-4). */
async function unfold(page: Page): Promise<void> {
  const rest = page.locator('[data-work-rest]')
  if (await rest.evaluate((d: HTMLDetailsElement) => d.open)) return
  await rest.locator('> summary').click()
  await expect(rest).toHaveAttribute('open', '')
}
const change = (page: Page) => page.locator('[data-recovery-press="model"]')
const theWord = (page: Page) => page.locator('[data-recovery-model]')
const saveDialog = (page: Page) => dialog(page).locator('[data-recovery-save]')
/** The highest sum that these words name. */
const most = (words: string): number => Math.max(...[...words.matchAll(/\$([\d,.]+\d)/g)].map((m) => Number(m[1]!.replaceAll(',', ''))))

async function sendRaw(from: Page, address: string, data: unknown): Promise<{ status: number; text: string }> {
  const { csrfToken } = (await (await from.request.get('/api/v1/me')).json()) as { csrfToken: string }
  const answer = await from.request.fetch(address, { method: 'PUT', data: typeof data === 'string' ? data : JSON.stringify(data), headers: { origin: new URL(from.url()).origin, 'x-csrf-token': csrfToken, 'content-type': 'application/json' }, failOnStatusCode: false })
  return { status: answer.status(), text: await answer.text() }
}

test('TIM-3: chosen beside the budget with the keyboard, and changed in a pause; two people, a reader, another organisation', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const { team, client, at, home, runNow } = await aPlannedRun(browser, specsTeam, fakeGithub)
  const [eddie, victor] = [EDDIE, VICTOR].map((who) => team.people[who]!.page) as [Page, Page]
  await openShown(eddie, team, home, picker(eddie))
  // "$6 to $15 of $25"
  const cost = async () => most((await eddie.locator('[data-tree-will="cost"]').innerText()).split(' of ')[0]!)

  // the cost follows the word
  await isChosen(eddie, 'recommended')
  const recommended = await cost()
  await picker(eddie).press('Enter')
  await expect(entry(eddie, 'recommended')).toBeFocused()
  await eddie.keyboard.press('ArrowDown')
  await expect(entry(eddie, 'strong')).toBeFocused()
  await eddie.keyboard.press('Enter')
  await isChosen(eddie, 'strong')
  await expect(picker(eddie)).toBeFocused()
  await expect(eddie.locator('[data-tree-card="how"]')).toContainText('finds more')
  await expect.poll(cost).toBeGreaterThan(recommended)
  // the list begins at its first line, whatever is chosen
  await picker(eddie).press('Enter')
  await expect(entry(eddie, 'strong')).toHaveAttribute('aria-checked', 'true')
  await expect(entry(eddie, 'recommended')).toBeFocused()
  for (const next of ['strong', 'quick'] as const) {
    await eddie.keyboard.press('ArrowDown')
    await expect(entry(eddie, next)).toBeFocused()
  }
  await eddie.keyboard.press('Enter')
  await isChosen(eddie, 'quick')
  await expect.poll(cost).toBeLessThan(recommended)
  for (const colorScheme of ['light', 'dark'] as const) {
    await eddie.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await expectNoSeriousViolations(eddie, { include: 'main' })
  }
  await eddie.emulateMedia({ colorScheme: 'light', reducedMotion: null })
  await eddie.keyboard.press('Tab')
  await expect(weaker(eddie)).toBeFocused()
  await eddie.keyboard.press('Space')
  await eddie.locator('[data-tree-approve]').press('Enter')
  await expect(eddie.locator('[data-tree-approval="planned"]')).toHaveCount(0)
  expect((await runNow()).model).toMatchObject({ word: 'quick', mayBeWeaker: true })

  // while it runs nobody changes the word
  await client.call('specs.recovery.pause', { params: at })
  await reloadShown(eddie, team, run(eddie, 'paused'))
  await unfold(eddie)
  await expect(theWord(eddie)).toHaveAttribute('data-recovery-model', 'quick')
  await expect(eddie.locator('[data-recovery-may-be-weaker]')).toHaveAttribute('data-recovery-may-be-weaker', 'true')

  // the choice says what the rest costs, Escape leaves it as it is, and a double press changes it once
  await change(eddie).press('Enter')
  await expect(dialog(eddie)).toBeVisible()
  await isChosen(eddie, 'quick')
  const quick = most(await dialog(eddie).innerText())
  await press(eddie, 'strong')
  await expect.poll(async () => most(await dialog(eddie).innerText())).toBeGreaterThan(quick)
  await expectNoSeriousViolations(eddie, { include: 'dialog[open]' })
  await eddie.keyboard.press('Escape')
  await expect(dialog(eddie)).toHaveCount(0)
  await expect(change(eddie)).toBeFocused()
  expect((await runNow()).model).toMatchObject({ word: 'quick' })

  // somebody else was faster: it is said, and nothing is overwritten before a second press
  team.people[EDDIE]!.consoleGuard.allow(/\/model/)
  await change(eddie).click()
  await press(eddie, 'strong')
  await client.call('specs.recovery.setModel', { params: at, body: { word: 'recommended', mayBeWeaker: false, was: { word: 'quick', mayBeWeaker: true } } })
  await saveDialog(eddie).click()
  await expect(dialog(eddie)).toContainText(en('specs.recovery.errors.modelChanged'))
  expect((await runNow()).model).toMatchObject({ word: 'recommended', mayBeWeaker: false })
  await isChosen(eddie, 'strong')
  // the page behind the choice shows it as it is now: a press before that is refused once more
  await expect(theWord(eddie)).toHaveAttribute('data-recovery-model', 'recommended')
  await saveDialog(eddie).dblclick()
  await expect(dialog(eddie)).toHaveCount(0)
  await expect(theWord(eddie)).toHaveAttribute('data-recovery-model', 'strong')
  expect((await runNow()).model).toMatchObject({ word: 'strong', mayBeWeaker: true })

  // a reader sees the word and has no button; no route does it either
  await openShown(victor, team, home, run(victor, 'paused'))
  await unfold(victor)
  await expect(theWord(victor)).toHaveAttribute('data-recovery-model', 'strong')
  await expect(change(victor)).toHaveCount(0)
  await expectNoSeriousViolations(victor, { include: 'main' })
  const address = `/api/v1/orgs/${at.orgId}/spec-projects/${at.projectId}/recovery-runs/${at.runId}/model`
  const body = { word: 'quick', mayBeWeaker: false, was: { word: 'strong', mayBeWeaker: true } }
  expect((await sendRaw(victor, address, body)).status).toBe(403)
  for (const [data, field] of [[{ word: 'quick' }, 'was'], [{ was: body.was }, 'names nothing to change'], [{ ...body, word: 'best' }, 'word'], [{ ...body, mayBeWeaker: 'yes' }, 'mayBeWeaker'], [{ ...body, model: 'house-large' }, 'model'], ['', 'body']] as const) {
    const refused = await sendRaw(eddie, address, data)
    expect([refused.status, refused.text]).toEqual([400, expect.stringContaining(field)])
  }
  expect((await runNow()).model).toMatchObject({ word: 'strong', mayBeWeaker: true })

  const other = await browser.newContext()
  const stranger = await other.newPage()
  await stranger.goto(signInPath('owner@globex.test', '/'))
  await expect.poll(() => new URL(stranger.url()).pathname).toMatch(/^\/o\//)
  const refused = await sendRaw(stranger, address, body)
  expect([refused.status, refused.text.includes('house')]).toEqual([404, false])
  await other.close()
})

test('TIM-3: a line that breaks and an answer after seconds; 390 and 320 px, by finger', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const { team, client, at, home } = await aPlannedRun(browser, specsTeam, fakeGithub)
  await client.call('specs.recovery.tree.approve', { params: at, body: { version: 1, model: 'recommended' } })
  await client.call('specs.recovery.pause', { params: at })
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const phone = await context.newPage()
  await phone.goto(signInPath(EDDIE, home))
  await expect(run(phone, 'paused')).toBeAttached({ timeout: 60_000 })
  await unfold(phone)
  for (const width of [390, 320]) {
    await phone.setViewportSize({ width, height: 844 })
    await expect.poll(() => phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await expectNoSeriousViolations(phone, { include: 'main' })
  }
  await change(phone).tap()
  await expect(dialog(phone)).toBeVisible()
  await expect.poll(() => dialog(phone).evaluate((d) => d.scrollWidth - d.clientWidth)).toBeLessThanOrEqual(0)
  for (const target of [change(phone), picker(phone), phone.locator('label', { has: weaker(phone) }), saveDialog(phone)]) {
    const box = (await target.boundingBox())!
    expect(Math.round(box.height), 'a thumb hits it').toBeGreaterThanOrEqual(44)
  }
  await context.route(/\/recovery-runs\/[^/]+\/model$/, (route) => route.abort())
  // the list is a sheet from below, over the window
  await picker(phone).tap()
  await expect(async () => {
    const at = (await phone.locator('[data-model-word-menu]').boundingBox())!
    expect([at.x, Math.round(at.width), Math.round(at.y + at.height)]).toEqual([0, 320, 844])
  }).toPass({ timeout: 5_000 })
  expect((await entry(phone, 'quick').boundingBox())!.height, 'a thumb hits it').toBeGreaterThanOrEqual(44)
  await entry(phone, 'quick').tap()
  await isChosen(phone, 'quick')
  await saveDialog(phone).tap()
  await expect(dialog(phone).getByRole('alert')).toBeVisible()
  await isChosen(phone, 'quick')
  await context.unroute(/\/recovery-runs\/[^/]+\/model$/)
  // an answer after seconds: the button says that it works, and a second press is no second change
  let sent = 0
  await context.route(/\/recovery-runs\/[^/]+\/model$/, async (route) => {
    sent += 1
    await new Promise((done) => setTimeout(done, 3_000))
    await route.continue()
  })
  await saveDialog(phone).tap()
  await expect(saveDialog(phone)).toBeDisabled()
  await expect(dialog(phone)).toHaveCount(0)
  await expect(theWord(phone)).toHaveAttribute('data-recovery-model', 'quick')
  expect(sent).toBe(1)
  await context.close()
})

test('TIM-3: a run with 1,000 parts, each with the model that wrote it, opens in a second', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(180_000)
  const { team, at, home } = await aPlannedRun(browser, specsTeam, fakeGithub, { areas: 1_000 })
  const model = literal(JSON.stringify({ connection: 'house', model: 'house-small', kind: 'strong', step: 'write', word: 'recommended', insteadOf: 'house-large' }))
  await systemSql([
    `update recovery_runs set state = 'paused', pause = 'person', started_at = now(), model_word = 'recommended', models = ${literal(JSON.stringify({ strong: { connection: 'house', model: 'house-large' } }))}::jsonb where id = ${literal(at.runId)}`,
    `update recovery_areas set state = 'done', finished_at = now(), documents = 1 where run_id = ${literal(at.runId)}`,
    `insert into recovery_jobs (id, org_id, project_id, run_id, kind, area_id, message_id, state, max_cost_usd, cost_usd, lease_until, started_at, finished_at, model)
     select gen_random_uuid(), org_id, project_id, run_id, 'area', id, gen_random_uuid(), 'done', 1, 0.01, now(), now(), now(), ${model}::jsonb from recovery_areas where run_id = ${literal(at.runId)}`,
  ])
  const page = team.people[EDDIE]!.page
  await openShown(page, team, home, page.locator('[data-work-rest]'))
  await unfold(page)
  await expect(page.locator('[data-recovery-models-did]')).toBeVisible()
  await expect(page.locator('[data-recovery-area-instead]').first()).toContainText('house-small')
  const opened: number[] = []
  for (let i = 0; i < 8; i++) {
    await page.getByRole('link', { name: en('specs.wholeProduct.back') }).click()
    await expect(page.locator('[data-recovery-run]')).toHaveCount(0)
    await expect(page.locator('main h1')).toBeVisible()
    opened.push(await page.evaluate(async () => {
      const from = performance.now()
      history.back()
      while (!document.querySelector('[data-recovery-area-instead]')) await new Promise((done) => setTimeout(done, 5))
      await new Promise((done) => requestAnimationFrame(() => setTimeout(done)))
      return performance.now() - from
    }))
  }
  console.log(`[TIM-3] 1,000 parts: opened in ${opened.map(Math.round).join(', ')} ms`)
  // other tests share this machine in a full run: the numbers to keep are in the line above
  expect(opened.toSorted((a, b) => a - b)[4]!).toBeLessThan(3_000)
})

test.describe('A run with two models, with runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')
  const TITLE = 'Order a basket'

  /** What was asked, by the model that was asked. */
  type Asked = Array<{ model: string; of: 'reading' | 'writing' | 'other' }>
  const agent = (asked: Asked, trouble: (model: string, of: Asked[number]['of']) => FakeTurn | null) => (body: Body & { model?: string }): FakeTurn | undefined => {
    const reads = treeTurn(body, TITLE)
    // the page of the feature, and then its design (DGN-3)
    const writes = reads ? null : (branchTurn(body, KEY, TITLE) ?? pageTurn(body, KEY))
    const of = reads ? 'reading' : writes ? 'writing' : 'other'
    asked.push({ model: body.model ?? '', of })
    return trouble(body.model ?? '', of) ?? reads ?? writes ?? { content: 'Nothing more was found.' }
  }
  const modelsOf = (asked: Asked, of: Asked[number]['of']) => [...new Set(asked.filter((a) => a.of === of).map((a) => a.model))].sort()

  test('TIM-3: the quick one reads, the strong one writes; it answers 529 in the middle, the run waits and says so, and goes on by itself', async ({ browser, specsTeam, fakeGithub, scriptedModel, consoleGuard }) => {
    test.setTimeout(900_000)
    consoleGuard.allow(/ERR_NETWORK_CHANGED/)
    const shop = await aShop(browser, specsTeam, fakeGithub)
    const { team, client, params, home } = shop
    const asked: Asked = []
    let isAway = false
    const refused: FakeTurn = { error: { status: 529, message: 'Overloaded' } }
    const model: ScriptedModel = await scriptedModel(agent(asked, (m) => (isAway && m === model.models[0] ? refused : null)), { aliases: 1 })
    const [strong, quick] = model.models as [string, string]
    await offer(team, model.baseUrl, [strong, quick])
    const page = team.people[EDDIE]!.page

    const { id: runId } = await client.call('specs.recovery.create', { params, body: { filesPerArea: 100, budgetUsd: 20, model: 'recommended' } })
    const runNow = () => client.call('specs.recovery.get', { params: { ...params, runId } })
    await openShown(page, team, home, page.locator('[data-recovery-run]'))
    await expect(page.locator('[data-tree-feature]')).toHaveCount(1, { timeout: 300_000 })
    expect(modelsOf(asked, 'reading')).toEqual([strong, quick].sort())
    isAway = true
    await page.locator('[data-tree-approve]').click()

    // it is waited for, and the page says for whom, since when, and that it is asked again; nobody writes in its place
    await expect(page.locator('[data-recovery-model-away="no_answer"]')).toContainText(strong, { timeout: 400_000 })
    await expect(page.locator('[data-recovery-model-away]')).toHaveAttribute('data-recovery-model-replaced', 'false')
    await expectNoSeriousViolations(page, { include: 'main' })
    expect((await runNow())).toMatchObject({ state: 'running', areas: { failed: 0, done: 0 }, model: { word: 'recommended', away: [{ model: strong, why: 'no_answer', other: quick }] } })
    expect(modelsOf(asked, 'writing')).toEqual([strong])
    isAway = false
    await expect(run(page, 'done')).toBeVisible({ timeout: 400_000 })
    await expect(page.locator('[data-recovery-models-away]')).toHaveCount(0)
    expect(modelsOf(asked, 'writing')).toEqual([strong])
    const done = await runNow()
    expect(done.areas).toMatchObject({ done: 1, failed: 0 })
    expect(done.model!.did.map((d) => [d.step, d.model, d.insteadOf])).toEqual(expect.arrayContaining([['read_code', quick, null], ['tree', strong, null], ['write', strong, null]]))
    await page.locator('[data-recovery-models-did] summary').click()
    await expect(page.locator('[data-recovery-models-did]')).toContainText(`Writing the pages: ${strong}`)
  })

  test('TIM-3: one model: nobody is asked for a word, and it does everything', async ({ browser, specsTeam, fakeGithub, scriptedModel, consoleGuard }) => {
    test.setTimeout(600_000)
    consoleGuard.allow(/ERR_NETWORK_CHANGED/)
    const { team, client, params, home } = await aShop(browser, specsTeam, fakeGithub)
    const asked: Asked = []
    const model = await scriptedModel(agent(asked, () => null))
    await offer(team, model.baseUrl, [model.model])
    const page = team.people[EDDIE]!.page
    const { id: runId } = await client.call('specs.recovery.create', { params, body: { filesPerArea: 100, budgetUsd: 20 } })
    await openShown(page, team, home, page.locator('[data-recovery-run]'))
    await expect(page.locator('[data-tree-feature]')).toHaveCount(1, { timeout: 300_000 })
    await expect(page.locator('[data-work-word], [data-recovery-weaker]')).toHaveCount(0)
    await page.locator('[data-tree-approve]').click()
    await expect(run(page, 'done')).toBeVisible({ timeout: 400_000 })
    await expect(change(page)).toHaveCount(0)
    expect((await client.call('specs.recovery.get', { params: { ...params, runId } })).areas).toMatchObject({ done: 1, failed: 0 })
    expect([...new Set(asked.map((a) => a.model))]).toEqual([model.model])
  })
})
