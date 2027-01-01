/**
 * CWK-7 (#1921): Recommended, Strong and Quick instead of the names of models, without a runner: what a run really works
 * with is in `specs-run-in-cloud.e2e.ts`.
 *
 * - The settings: a start that the platform worked out, an admin uses it, changes it and removes it; the same after a reload and in a
 *   second tab. Editors and Viewers read it, and what they send anyway is refused; another organisation gets 404. Two admins at once:
 *   nobody's choice is lost. Answers of three seconds, a press twice, a model that has gone, and input that is empty, wrong or too large.
 * - The item: **Model** says Recommended, one choice stores Strong, its history says it, a Viewer has text, the window of a run begins with
 *   it and may say something else for this run alone.
 * - An automation and a skill have the same choice. No name of a model stands on any of these screens; the tooltip has it.
 * - One model, no model, or the switch off: nobody is asked to choose.
 * - 1440 to 320 pixels, the zoom of 200 %, dark, a finger; axe finds nothing serious.
 */
import type { Page } from '@playwright/test'
import type { ModelsBehindWords, ProjectModelWords } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { FakeGithubHelpers } from '../support/fixtures.ts'
import { signedInRequestContext } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { createSettledWorkspace, deleteWorkspaces } from '../support/workspace.ts'
import { itemField, itemRow, itemRows } from './support/item-screen.ts'
import { chooseWord, expectWord } from './support/model-word.ts'
import { untilStored } from './support/spec-editor.ts'
import { openPanel } from './support/side-panel.ts'
import { addProjectMember, clientOf, createProject, expect, isInDepth, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const ADAM = 'admin@acme.test'
const EDDIE = 'editor@acme.test'
const VICTOR = 'viewer@acme.test'
const PEOPLE = [{ email: ADAM, orgRole: 'admin' as const }, { email: EDDIE, orgRole: 'editor' as const }, { email: VICTOR, orgRole: 'viewer' as const }]

const LARGE = 'claude-opus-5-5'
const MIDDLE = 'claude-sonnet-5-5'
const SMALL = 'claude-haiku-4-5'
const THREE = [MIDDLE, LARGE, SMALL]
const at = (model: string) => ({ connection: 'house', model })
const START: ModelsBehindWords = { recommended: at(MIDDLE), strong: at(LARGE), quick: at(SMALL) }

const card = (page: Page) => page.locator('section[aria-labelledby="settings-ai-model-words"]')
const choice = (page: Page, word: 'recommended' | 'strong' | 'quick') => card(page).locator(`select[data-model-word="${word}"]`)
const save = (page: Page) => card(page).locator('[data-model-words-save]')
const settings = (team: SpecsTeam) => `/o/${team.orgSlug}/settings/ai`
/** In depth what the words cost is asked with them: `?for=build`. */
const isAsked = (url: string, route: string) => new URL(url).pathname.endsWith(route)
const valueOf = (model: string) => `house/${model}`

/** The organisation's shared connection, with these models. Nothing here asks one of them. */
async function connect(team: SpecsTeam, models: string[]): Promise<void> {
  const client = clientOf(team)
  const params = { orgId: team.orgId }
  await client.call('ai.connections.create', {
    params,
    body: { slug: 'house', name: 'House models', presetId: 'custom', providerType: 'pi_compat', baseUrl: 'https://models.example.test/v1', models, defaultModel: models[0]!, apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
  })
  const { policy: { version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections } } = await client.call('ai.policy.get', { params })
  await client.call('ai.policy.put', { params, body: { expectedVersion: version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections, defaultConnectionSlug: 'house' } })
}
async function offerOnly(team: SpecsTeam, models: string[]): Promise<void> {
  const client = clientOf(team)
  const { items: [house] } = await client.call('ai.connections.list', { params: { orgId: team.orgId } })
  await client.call('ai.connections.update', { params: { orgId: team.orgId, connectionId: house!.id }, body: { expectedVersion: house!.version, models, defaultModel: models[0]! } })
}
const stored = (team: SpecsTeam) => clientOf(team).call('ai.modelWords.get', { params: { orgId: team.orgId } })
async function choose(team: SpecsTeam, models: ModelsBehindWords | null): Promise<void> {
  await clientOf(team).call('ai.modelWords.put', { params: { orgId: team.orgId }, body: { expectedVersion: (await stored(team)).version, models } })
}

/** Sends what the client would not: it looks at a body before it goes. */
async function sendRaw(from: Page, method: 'PUT' | 'PATCH', address: string, data: unknown) {
  const { csrfToken } = await (await from.request.get('/api/v1/me')).json() as { csrfToken: string }
  return from.request.fetch(address, { method, data: data as string, headers: { origin: new URL(from.url()).origin, 'x-csrf-token': csrfToken, 'content-type': 'application/json' } })
}

const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
/** Every answer of this address takes three seconds; `count` says how often it was asked. */
async function slowly(page: Page, address: RegExp, method: string): Promise<{ count(): number; stop(): Promise<void> }> {
  const open: Promise<void>[] = []
  await page.route(address, async (route) => {
    if (route.request().method() !== method) return route.fallback()
    const answered = (async () => {
      const answer = await route.fetch()
      await new Promise(resolve => setTimeout(resolve, 3_000))
      await route.fulfill({ response: answer })
    })()
    open.push(answered)
    await answered
  })
  return {
    count: () => open.length,
    stop: async () => {
      await Promise.all(open)
      await page.unroute(address)
    },
  }
}

async function shop(team: SpecsTeam) {
  const project = await createProject(team, { name: 'Web shop', key: 'SHOP' })
  for (const [email, role] of [[EDDIE, 'editor'], [VICTOR, 'viewer']] as const) if (team.people[email]) await addProjectMember(team, project.id, email, role)
  const client = clientOf(team)
  const make = async (title: string) => (await client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title, status: 'ready', description: { purpose: 'A customer finds the basket again.', acceptance: ['The basket is there after 59 days'] } } })).key
  const item = (key: string) => client.call('specs.workItems.get', { params: { orgId: team.orgId, key }, query: {} })
  const words = (): Promise<ProjectModelWords> => client.call('specs.modelWords.get', { params: { orgId: team.orgId, projectId: project.id } })
  return { project, client, make, item, words, path: (key: string) => specsPaths.item(team.orgSlug, 'SHOP', key) }
}
/** What a person can read on the page: no name of a model is part of it. */
async function saysNoModel(page: Page): Promise<void> {
  for (const name of THREE) await expect(page.locator('body')).not.toContainText(name)
}

test.describe('what stands behind the words, in the settings', () => {
  test('an admin uses the start, changes it and removes it; it is the same after a reload and in a second tab; the others read it', async ({ page, browser, specsTeam }, testInfo) => {
    test.setTimeout(240_000)
    const team = await specsTeam(browser, PEOPLE)
    await connect(team, THREE)
    const adam = team.people[ADAM]!.page
    await openShown(adam, team, settings(team), card(adam).locator('[data-model-words="open"]'))
    // Nothing is set: a start stands there and says so, and nothing is stored before it is used
    await expect(card(adam).locator('[data-model-words-start]')).toHaveText(en('web.settings.ai.words.start'))
    for (const [word, model] of [['recommended', MIDDLE], ['strong', LARGE], ['quick', SMALL]] as const) {
      await expect(choice(adam, word)).toHaveValue(valueOf(model))
      await expect(card(adam).getByLabel(en(`specs.modelWord.${word}`), { exact: true })).toHaveValue(valueOf(model))
    }
    expect((await stored(team)).chosen).toBeNull()

    // Everybody else reads it before and after
    for (const email of [EDDIE, VICTOR]) {
      const { page: theirs } = team.people[email]!
      await openShown(theirs, team, settings(team), card(theirs).locator('[data-model-words="open"]'))
      await expect(card(theirs).locator('[data-model-words-note]')).toHaveText(en('web.settings.ai.words.readOnlyOpen'))
      await expect(card(theirs).locator('select, button')).toHaveCount(0)
    }

    await save(adam).click()
    await expect(card(adam).locator('[data-model-words-done="saved"]')).toHaveText(en('web.settings.ai.words.saved'))
    await expect(save(adam)).toBeDisabled()
    expect((await stored(team)).chosen).toEqual(START)

    // Another model for simple work, by the keyboard alone
    await choice(adam, 'quick').focus()
    await choice(adam, 'quick').selectOption(valueOf(MIDDLE))
    await expect(card(adam).locator('[data-model-words-done]')).toHaveCount(0)
    await save(adam).focus()
    await adam.keyboard.press('Enter')
    await expect(card(adam).locator('[data-model-words-done="saved"]')).toBeVisible()
    await reloadShown(adam, team, card(adam).locator('[data-model-words="chosen"]'))
    await expect(choice(adam, 'quick')).toHaveValue(valueOf(MIDDLE))
    const second = await team.people[ADAM]!.context.newPage()
    await openShown(second, team, settings(team), card(second).locator('[data-model-words="chosen"]'))
    await expect(choice(second, 'quick')).toHaveValue(valueOf(MIDDLE))
    await second.close()
    const victor = team.people[VICTOR]!.page
    await reloadShown(victor, team, card(victor).locator('[data-model-words="chosen"]'))
    await expect(card(victor).locator('[data-model-word="quick"]')).toHaveText(`${MIDDLE}, House models`)
    await expect(card(victor).locator('[data-model-words-note]')).toHaveText(en('web.settings.ai.words.readOnly'))
    await expectNoSeriousViolations(victor)

    // Every size, light and dark
    for (const colorScheme of ['light', 'dark'] as const) {
      await adam.emulateMedia({ colorScheme })
      // 640 is what 1280 pixels are at the zoom of 200 %
      for (const width of [1440, 1280, 640, 390, 320]) {
        await adam.setViewportSize({ width, height: 900 })
        expect(await sideways(adam), `${width} px, ${colorScheme}`).toBeLessThanOrEqual(0)
        const low = await card(adam).locator('select, button').evaluateAll(all => all.map(one => one.getBoundingClientRect()).filter(box => box.height < 36 || box.width < 44).map(box => `${Math.round(box.width)} x ${Math.round(box.height)}`))
        expect(low, `${width} px: what a thumb misses`).toEqual([])
      }
      await adam.setViewportSize({ width: 1280, height: 900 })
      await expectNoSeriousViolations(adam)
      await card(adam).scrollIntoViewIfNeeded()
      await testInfo.attach(`settings-${colorScheme}.png`, { body: await card(adam).screenshot(), contentType: 'image/png' })
    }
    await adam.emulateMedia({ colorScheme: 'light' })

    // Removed: nothing is set again, and the start is back
    await card(adam).locator('[data-model-words-take-back]').click()
    await expect(card(adam).locator('[data-model-words-done="takenBack"]')).toHaveText(en('web.settings.ai.words.takenBack'))
    await expect(card(adam).locator('[data-model-words="open"]')).toBeVisible()
    await expect(choice(adam, 'quick')).toHaveValue(valueOf(SMALL))
    expect((await stored(team)).chosen).toBeNull()
    // The owner may do the same
    await openShown(page, team, settings(team), card(page).locator('[data-model-words="open"]'))
    await expect(save(page)).toBeEnabled()
  })

  test('two admins at once, answers of three seconds, a press twice, and a model that has gone', async ({ page, browser, specsTeam }) => {
    test.setTimeout(240_000)
    const team = await specsTeam(browser, [PEOPLE[0]!])
    await connect(team, [...THREE, 'claude-sonnet-4-5'])
    const { page: adam, consoleGuard } = team.people[ADAM]!
    await openShown(adam, team, settings(team), card(adam).locator('[data-model-words="open"]'))
    await openShown(page, team, settings(team), card(page).locator('[data-model-words="open"]'))

    // Olivia is first. Adam is told so, reads their choice, and keeps the one that is Adam's own
    await choice(page, 'strong').selectOption(valueOf(MIDDLE))
    await save(page).click()
    await expect(card(page).locator('[data-model-words-done="saved"]')).toBeVisible()
    consoleGuard.allow(/ai-model-words$/)
    await choice(adam, 'quick').selectOption(valueOf('claude-sonnet-4-5'))
    await save(adam).click()
    await expect(card(adam).locator('[data-model-words-conflict]')).toBeVisible()
    await expectNoSeriousViolations(adam)
    expect((await stored(team)).chosen).toEqual({ ...START, strong: at(MIDDLE) })
    await card(adam).locator('[data-model-words-conflict]').getByRole('button').click()
    await expect(card(adam).locator('[data-model-words-conflict]')).toHaveCount(0)
    await expect(choice(adam, 'strong')).toHaveValue(valueOf(MIDDLE))
    await expect(choice(adam, 'quick')).toHaveValue(valueOf('claude-sonnet-4-5'))

    // Three seconds for the answer: it says that it saves, and the second press does nothing
    const slow = await slowly(adam, /ai-model-words$/, 'PUT')
    await save(adam).dblclick()
    await expect(save(adam)).toHaveText(en('web.settings.ai.saving'))
    await expect(save(adam)).toBeDisabled()
    await expect(choice(adam, 'quick')).toBeDisabled()
    await expect(card(adam).locator('[data-model-words-done="saved"]')).toBeVisible({ timeout: 10_000 })
    expect(slow.count()).toBe(1)
    await slow.stop()
    expect((await stored(team)).chosen).toEqual({ ...START, strong: at(MIDDLE), quick: at('claude-sonnet-4-5') })

    // The connection no longer has the quick one: what does its work is said, the choice stays until somebody makes another one
    await offerOnly(team, THREE)
    await reloadShown(adam, team, card(adam).locator('[data-model-word-gone="quick"]'))
    await expect(card(adam).locator('[data-model-word-gone="quick"]')).toHaveText(en('web.settings.ai.words.gone', { model: SMALL }))
    await expect(choice(adam, 'quick').locator('option:checked')).toHaveText(en('web.settings.ai.words.notOfferedOption', { model: 'claude-sonnet-4-5' }))
    await expectNoSeriousViolations(adam)
    await choice(adam, 'quick').selectOption(valueOf(SMALL))
    await save(adam).click()
    await expect(card(adam).locator('[data-model-words-done="saved"]')).toBeVisible()
    await expect(card(adam).locator('[data-model-word-gone]')).toHaveCount(0)

    // It goes between the read of the page and the save: the word is named, and nothing is stored
    await choice(adam, 'strong').selectOption(valueOf(LARGE))
    await offerOnly(team, [MIDDLE, SMALL])
    await save(adam).click()
    await expect(choice(adam, 'strong')).toHaveAttribute('aria-invalid', 'true')
    await expect(card(adam).getByText(en('web.settings.ai.words.notOffered'))).toBeVisible()
    expect((await stored(team)).chosen).toEqual({ ...START, strong: at(MIDDLE) })
  })

  test('who may not is refused, another organisation gets 404, and input that is empty, wrong or too large stores nothing', async ({ page, browser, specsTeam }) => {
    const team = await specsTeam(browser, PEOPLE)
    await connect(team, THREE)
    const { project } = await shop(team)
    const address = `/api/v1/orgs/${team.orgId}/ai-model-words`
    const send = (from: Page, data: unknown) => sendRaw(from, 'PUT', address, data)
    const body = { expectedVersion: 0, models: START }
    for (const email of [EDDIE, VICTOR]) {
      const refused = await send(team.people[email]!.page, body)
      expect([refused.status(), (await refused.json() as { error: { code: string } }).error.code], email).toEqual([403, 'forbidden'])
    }

    const gus = await signedInRequestContext('member@globex.test')
    try {
      const theirs = platformClient(gus.request)
      const nothing = { status: 404, code: 'not_found' }
      await expect(theirs.call('ai.modelWords.get', { params: { orgId: team.orgId } })).rejects.toMatchObject(nothing)
      await expect(theirs.call('ai.modelWords.put', { params: { orgId: team.orgId }, body })).rejects.toMatchObject(nothing)
      await expect(theirs.call('specs.modelWords.get', { params: { orgId: team.orgId, projectId: project.id } })).rejects.toMatchObject(nothing)
      const { items: [globex] } = await theirs.call('orgs.list', {})
      await expect(theirs.call('specs.modelWords.get', { params: { orgId: globex!.id, projectId: project.id } })).rejects.toMatchObject(nothing)
    } finally {
      await gus.request.dispose()
    }

    const wrong: Array<[what: string, data: unknown, statuses: number[]]> = [
      ['nothing', '', [400]],
      ['no JSON', '{"expectedVersion":', [400]],
      ['an empty object', {}, [400]],
      ['two of three words', { expectedVersion: 0, models: { strong: at(LARGE), quick: at(SMALL) } }, [400]],
      ['an empty name', { expectedVersion: 0, models: { ...START, quick: at('') } }, [400]],
      ['a model that nobody offers', { expectedVersion: 0, models: { ...START, quick: at('claude-haiku-9') } }, [400]],
      ['a connection that is not there', { expectedVersion: 0, models: { ...START, quick: { connection: 'other', model: SMALL } } }, [400]],
      ['far too large', { expectedVersion: 0, models: { ...START, quick: at('x'.repeat(20_000)) } }, [413]],
    ]
    for (const [what, data, statuses] of wrong) {
      const answer = await send(page, data)
      expect(statuses, `${what}: ${answer.status()}`).toContain(answer.status())
      const { error } = await answer.json() as { error: { message: string } }
      expect(error.message.length, what).toBeGreaterThan(5)
      expect(error.message.length, what).toBeLessThan(300)
    }
    expect(await stored(team)).toMatchObject({ chosen: null, version: 0 })
    // Two at the same moment: one is stored, the other is told
    const both = await Promise.all([send(page, body), send(team.people[ADAM]!.page, body)])
    expect(both.map(answer => answer.status()).sort()).toEqual([200, 409])
    expect((await stored(team)).version).toBe(1)
  })
})

test.describe('the choice where the work is', () => {
  test('at an item: Recommended until somebody says Strong or Quick; the window of a run begins with it', async ({ page, browser, specsTeam, fakeGithub }, testInfo) => {
    test.setTimeout(300_000)
    const team = await specsTeam(browser, PEOPLE.slice(1))
    await connect(team, THREE)
    await choose(team, START)
    const { project, client, make, item, path } = await shop(team)
    const key = await make('Keep the basket for sixty days')
    const eddie = team.people[EDDIE]!.page
    await eddie.setViewportSize({ width: 1440, height: 900 })
    const title = (on: Page) => on.locator('[data-item-title]')
    await openShown(eddie, team, path(key), title(eddie))
    await expect(itemRow(eddie, 'model')).toContainText(en('specs.modelWord.label'))
    const ofItem = (on: Page) => itemRow(on, 'model')
    await expectWord(ofItem(eddie), 'recommended')
    // The name is in the tooltip, and nowhere else. In depth it is under Details of the menu (`specs-model-picker.e2e.ts`)
    const hasList = !(await isInDepth(team))
    if (hasList) {
      await expect(itemField(eddie, 'model').locator('option:checked')).toHaveText('Recommended')
      await expect(itemField(eddie, 'model').locator('option')).toHaveText(['Recommended', 'Strong', 'Quick'])
      await expect(itemField(eddie, 'model')).toHaveAttribute('title', en('specs.modelWord.tipRecommended', { strong: LARGE, middle: MIDDLE, quick: SMALL }))
    }
    await saysNoModel(eddie)

    // One choice, an answer of three seconds: it shows at once and is sent once
    const slow = await slowly(eddie, new RegExp(`/work-items/${key}$`), 'PATCH')
    await chooseWord(eddie, ofItem(eddie), 'strong')
    await expectWord(ofItem(eddie), 'strong')
    if (hasList) await expect(itemField(eddie, 'model')).toHaveAttribute('title', LARGE)
    await expect.poll(async () => (await item(key)).model, { timeout: 15_000 }).toBe('strong')
    expect(slow.count()).toBe(1)
    await slow.stop()
    await reloadShown(eddie, team, title(eddie))
    await expectWord(ofItem(eddie), 'strong')
    // The history says it, in words
    const { items: events } = await client.call('specs.workItems.events', { params: { orgId: team.orgId, key }, query: { limit: 20 } })
    expect(events.find(event => event.field === 'model')).toMatchObject({ old: null, new: 'strong' })

    // The sheet beside a list and a second tab show the same; a Viewer has text
    const second = await team.people[EDDIE]!.context.newPage()
    await openShown(second, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/items?sheet=item:${key}`, title(second))
    await expectWord(itemRow(second.locator('[data-side-sheet]'), 'model'), 'strong')
    await second.close()
    const victor = team.people[VICTOR]!.page
    await openShown(victor, team, path(key), title(victor))
    await expect(itemRow(victor, 'model')).toContainText('Strong')
    await expect(ofItem(victor).locator('select, button')).toHaveCount(0)
    const { version } = await item(key)
    expect((await sendRaw(eddie, 'PATCH', `/api/v1/orgs/${team.orgId}/work-items/${key}`, { version, model: 'cheapest' })).status()).toBe(400)
    expect((await sendRaw(victor, 'PATCH', `/api/v1/orgs/${team.orgId}/work-items/${key}`, { version, model: 'quick' })).status()).toBe(403)
    expect((await item(key)).version).toBe(version)

    // Every size, light and dark
    for (const colorScheme of ['light', 'dark'] as const) {
      await eddie.emulateMedia({ colorScheme })
      for (const width of [1440, 1280, 640, 390, 320]) {
        await eddie.setViewportSize({ width, height: 900 })
        await expect(ofItem(eddie).locator('select, button')).toBeVisible()
        expect(await sideways(eddie), `${width} px, ${colorScheme}`).toBeLessThanOrEqual(0)
      }
      await eddie.setViewportSize({ width: 1440, height: 900 })
      await expectNoSeriousViolations(eddie)
      await testInfo.attach(`item-${colorScheme}.png`, { body: await eddie.screenshot(), contentType: 'image/png' })
    }

    // The window of a run begins with the item's word. Another one there is for this run alone
    try {
      await withRepository(team, project.id, fakeGithub)
      const dialog = page.locator('dialog[data-settings-dialog="run-in-cloud"]')
      const model = dialog.locator('[data-run-field="model"]')
      // from "Build the next one" of the list too
      await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/items`, page.locator('button[data-next-item]'))
      await page.locator('button[data-next-item]').click()
      await expect(model).toBeVisible({ timeout: 30_000 })
      await expectWord(model, 'strong')
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
      await openShown(page, team, path(key), title(page))
      await page.locator('[data-run-in-cloud="run"]').click()
      await expect(model).toBeVisible({ timeout: 30_000 })
      await expectWord(model, 'strong')
      await expect(model).toContainText(en('specs.modelWord.strongHint'))
      await chooseWord(page, model, 'quick')
      await expect(model).toContainText(en('specs.modelWord.quickHint'))
      await saysNoModel(page)
      await expectNoSeriousViolations(page)
      await testInfo.attach('dialog.png', { body: await dialog.screenshot(), contentType: 'image/png' })
      const asked = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith(`/work-items/${key}/cloud-runs`))
      await dialog.locator('[data-run-start]').dblclick()
      expect((await asked).postDataJSON()).toMatchObject({ model: 'quick' })
      await expect(dialog).toBeHidden({ timeout: 30_000 })
      const { runs } = await client.call('specs.cloudRuns.list', { params: { orgId: team.orgId, key }, query: { limit: 10 } })
      expect(runs.map(run => run.model)).toEqual(['quick'])
      expect((await item(key)).model).toBe('strong')
      // Its page says the word
      await openShown(page, team, `${path(key)}/runs/${runs[0]!.id}`, page.locator('[data-run-model="quick"]'))
      await expect(page.locator('[data-run-model]')).toHaveText('Quick')
      await saysNoModel(page)
    } finally {
      await deleteWorkspaces(team.org)
    }
  })

  test('at an automation and in a skill: the same choice, stored and there again', async ({ browser, specsTeam }) => {
    test.setTimeout(240_000)
    const team = await specsTeam(browser, [PEOPLE[1]!])
    await connect(team, THREE)
    const { project, client } = await shop(team)
    const { page } = team.owner
    const automations = `${specsPaths.project(team.orgSlug, 'SHOP')}/automations`
    const field = (name: string) => page.locator(`[data-automation-field="${name}"]`)

    await openShown(page, team, `${automations}/new`, page.locator('[data-automation-form]'))
    await field('name').fill('Read what came in')
    await field('actionType').selectOption('agent_prompt')
    await field('agentInstructions').fill('Say in one sentence what is new.')
    const word = field('modelWord')
    await expectWord(word, 'recommended')
    // Nobody said what stands behind the words, and it says so. In depth Recommended decides by the work then too
    await expect(word).toContainText(en((await isInDepth(team)) ? 'specs.modelWord.recommendedHint' : 'specs.modelWord.recommendedHintOpen'))
    await chooseWord(page, word, 'quick')
    await saysNoModel(page)
    await expectNoSeriousViolations(page)
    await page.locator('[data-automation-save]').click()
    await expect.poll(async () => (await client.call('specs.automations.list', { params: { orgId: team.orgId, projectId: project.id } })).items.map(one => 'model' in one.action ? one.action.model : null)).toEqual(['quick'])
    const { items: [made] } = await client.call('specs.automations.list', { params: { orgId: team.orgId, projectId: project.id } })
    await openShown(page, team, `${automations}/${made!.id}`, page.locator('[data-automation-form]'))
    await expectWord(word, 'quick')
    // A webhook has no model
    await field('actionType').selectOption('webhook')
    await expect(field('modelWord')).toHaveCount(0)

    // A skill says how hard its work is, and an automation with it says so
    const skill = await client.call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { kind: 'skill', name: 'sort-feedback', title: 'Sort feedback', category: 'general', description: 'Use when feedback has to be sorted.' } })
    const { page: eddie } = team.people[EDDIE]!
    await openShown(eddie, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/skills/sort-feedback`, eddie.locator('[data-editor-ready="true"]'))
    const ofSkill = eddie.locator('[data-skill-field="model"]')
    await openPanel(eddie, 'skill')
    await expectWord(ofSkill, 'recommended')
    await chooseWord(eddie, ofSkill, 'quick')
    await untilStored(team, skill.id, text => text.includes('model_word: quick'), 'the skill says Quick')
    await expectNoSeriousViolations(eddie)
    await reloadShown(eddie, team, eddie.locator('[data-editor-ready="true"]'))
    await openPanel(eddie, 'skill')
    await expectWord(ofSkill, 'quick')
    // Recommended needs no line
    await chooseWord(eddie, ofSkill, 'recommended')
    await untilStored(team, skill.id, text => !text.includes('model_word'), 'the skill has no line for it')
  })

  test('one model, none, or the switch off: nobody is asked to choose', async ({ page, browser, specsTeam }) => {
    test.setTimeout(240_000)
    const team = await specsTeam(browser, [PEOPLE[1]!])
    const { words, make, path, client, item } = await shop(team)
    const key = await make('Keep the basket for sixty days')
    const eddie = team.people[EDDIE]!.page
    const title = eddie.locator('[data-item-title]')
    /** The item says nothing of a model, once the page has read what the words mean, or that they are switched off. */
    const noChoice = async (what: string, last: '/model-words' | '/flags' = '/model-words') => {
      const read = eddie.waitForResponse(answer => isAsked(answer.url(), last))
      await openShown(eddie, team, path(key), title)
      await read
      await expect(title, what).toBeVisible()
      expect(await itemRows(eddie), what).not.toContain('model')
    }
    // No connection yet: the settings say what to do first
    expect(await words()).toEqual({ canChoose: false, isSet: false, words: null })
    await noChoice('no connection')
    await openShown(page, team, settings(team), card(page).locator('[data-model-words="none"]'))
    await expect(card(page)).toContainText(en('web.settings.ai.words.noModels'))

    // One model: all three words mean it
    await connect(team, [MIDDLE])
    expect(await words()).toMatchObject({ canChoose: false, words: { strong: { model: MIDDLE }, recommended: { model: MIDDLE }, quick: { model: MIDDLE } } })
    await noChoice('one model')
    await reloadShown(page, team, card(page).locator('[data-model-words="one"]'))
    await expect(card(page).locator('[data-model-words-note]')).toHaveText(en('web.settings.ai.words.one'))
    await expect(card(page).locator('select, button')).toHaveCount(0)
    await expectNoSeriousViolations(page)

    // A second one: there is something to choose. Then the switch goes off, and what was chosen stays stored
    await offerOnly(team, [MIDDLE, LARGE])
    await reloadShown(eddie, team, itemRow(eddie, 'model'))
    await chooseWord(eddie, itemRow(eddie, 'model'), 'strong')
    await expect.poll(async () => (await item(key)).model).toBe('strong')
    await setFlag('specs.model_words', '--deny-org', team.orgSlug)
    try {
      await expect.poll(async () => words().then(() => 'read', (error: { code?: string }) => error.code), { timeout: 30_000 }).toBe('feature_disabled')
      // what is switched off is not asked for
      let asked = 0
      eddie.on('request', request => { if (isAsked(request.url(), '/model-words')) asked++ })
      await noChoice('the switch off', '/flags')
      await holds(() => asked, 0, 1000, 'the reads of what the words mean')
      expect((await client.call('specs.workItems.get', { params: { orgId: team.orgId, key }, query: {} })).model).toBe('strong')
    } finally {
      await setFlag('specs.model_words', '--remove-deny-org', team.orgSlug)
    }
  })
})

/** A repository in the project and a workspace that has it, so that the window of a run has where to run. */
async function withRepository(team: SpecsTeam, projectId: string, fakeGithub: FakeGithubHelpers): Promise<void> {
  const { repositories: [repository] } = await fakeGithub.installApp(team.org, { repositories: ['hello-world'] })
  await clientOf(team).call('specs.repositories.connect', { params: { orgId: team.orgId, projectId }, body: { gitRepositoryId: repository!.id } })
  await createSettledWorkspace(team.org, { name: 'Shop', repositoryIds: [repository!.id] })
}
