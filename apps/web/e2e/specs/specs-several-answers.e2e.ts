/**
 * NXT-2 (#2282): several models answer one hard question and judge each other, in the browser on the local stack, with the switch
 * `specs.several_answers` on for the team's organisation. What the models say is played (`support/several-answers.ts`), so the test knows when each
 * came; that no model learns whose answer it reads, that one fails and that the program is killed is tested with the platform.
 *
 * - **Ask several** stands beside the button that sends: three models are ticked, each with its price, and all together. With the keyboard one is
 *   changed for another one, and the question goes. The card says how far they are, and the page follows without a reload.
 * - The page has the parts of the drawing: three answers beside each other, what is left, where they do not agree, and who gave which place. One is
 *   opened, the names stand under Details, the agent is asked to keep it in the design, and it is asked again after the price was said.
 * - Stopped. One of three fails. One model only: the reason stands in the menu. Somebody else, and somebody of another organisation: no such page.
 * - 1440 to 320 pixels, on a phone one after another and the choice as a sheet from below; light and dark, axe. The switch off: nothing of it.
 */
import type { Locator, Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { editorSpec } from './support/spec-editor.ts'
import { playSeveral, type PlayedSeveral } from './support/several-answers.ts'
import { clientOf, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDDIE = 'editor@acme.test'
const ADAM = 'admin@acme.test'
const VICTOR = 'viewer@acme.test'
const PEOPLE = [{ email: EDDIE, orgRole: 'editor' as const }, { email: ADAM, orgRole: 'admin' as const }, { email: VICTOR, orgRole: 'viewer' as const }]
const QUESTION = 'Where shall the limits for an approval be kept, so that finance can change them without a release?'

const HOUSE = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-4-5']
const OTHER = ['gpt-5.5', 'gpt-5.5-mini']
const price = (inputPrice: number, outputPrice: number) => ({ inputPrice, outputPrice, cachedInputPrice: inputPrice / 10 })
const PRICES: Record<string, ReturnType<typeof price>> = { 'claude-opus-5-5': price(5, 25), 'claude-sonnet-5-5': price(3, 15), 'claude-haiku-4-5': price(1, 5), 'gpt-5.5': price(4, 20), 'gpt-5.5-mini': price(0.5, 2) }

async function connect(team: SpecsTeam, slug: string, name: string, models: string[]): Promise<void> {
  const client = clientOf(team)
  const params = { orgId: team.orgId }
  await client.call('ai.connections.create', {
    params,
    // a key for no provider, and an address that answers nobody
    body: { slug, name, presetId: 'custom', providerType: 'pi_compat', baseUrl: `https://${slug}.example.test/v1`, models, modelDetails: Object.fromEntries(models.map((m) => [m, PRICES[m]!])), defaultModel: models[0]!, apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
  })
  const { policy: { version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections } } = await client.call('ai.policy.get', { params })
  await client.call('ai.policy.put', { params, body: { expectedVersion: version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections, defaultConnectionSlug: slug } })
}
const switchOn = (team: SpecsTeam) => setFlag('specs.several_answers', '--enabled', 'true', '--allow-org', team.orgSlug)

const button = (page: Page) => page.locator('button[data-ask-several]')
const menu = (page: Page) => page.locator('[data-ask-several-menu]')
const models = (page: Page) => menu(page).locator('[data-ask-several-model]')
const send = (page: Page) => menu(page).locator('[data-ask-several-send]')
const card = (page: Page) => page.locator('[data-several-card]').last()
const shown = (page: Page) => page.locator('[data-several-page]')
const answer = (page: Page, key: string) => page.locator(`[data-several-answer="${key}"]`)
const ticked = async (page: Page) => (await models(page).evaluateAll((all) => all.filter((m) => m.getAttribute('aria-checked') === 'true').map((m) => m.getAttribute('data-ask-several-model'))))
const inDollars = async (of: Locator) => Number(/\$([\d.]+)/.exec((await of.textContent())!)![1])
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const idOf = (page: Page) => /\/answers\/([0-9a-f-]{36})/.exec(page.url())![1]!
const box = (page: Page) => page.locator('[data-chat-question]')

const said = (headline: string, text: string, costUsd: number) => ({ said: { headline, points: ['The old value stays readable.'], text }, reason: null, costUsd })
const ANSWERS = {
  A: said('In a table with a history, changed on a page by two people', 'Keep the limits **in a table** with the day from which each one holds.\n\n- A page changes them.\n- A second person confirms.', 0.27),
  B: said('In a file of the repository, changed by a pull request', 'Keep them in a file. A pull request changes them.', 0.1),
  C: said('In the ledger, read once an hour', 'Read them from the ledger.', 0.18),
} satisfies PlayedSeveral['answers']
const judged = (places: Record<string, number>, why: string, wrong: Array<{ answer: 'A' | 'B' | 'C'; what: string }>) => ({ said: { places, why, wrong, nobody: ['How many limits there are.'] }, reason: null, costUsd: 0.03 })
const JUDGED = {
  A: judged({ A: 1, B: 3, C: 2 }, 'The file needs a release.', [{ answer: 'B', what: 'Finance cannot change a file alone.' }]),
  B: judged({ A: 1, B: 2, C: 2 }, 'The table keeps a history.', [{ answer: 'A', what: 'It does not say who may read the history.' }]),
  C: judged({ A: 1, B: 3, C: 2 }, 'The table answers without the ledger.', [{ answer: 'B', what: 'A release is what the question wants to avoid.' }]),
} satisfies PlayedSeveral['judgements']
const RESULT = {
  said: {
    recommendation: 'Keep the limits in a table with the day from which each one holds. A page changes it, and a second person confirms.',
    agree: ['The old value stays readable.', 'A limit is never in the code.'], nobody: ['How many limits there are.'], risks: ['Two people change the same limit at the same moment.'],
    lines: { A: 'agree on 4 of 5 points', B: 'finance cannot change it alone', C: 'no answer when the ledger is away' },
    differ: [{ about: 'Who confirms a change', says: [{ key: 'A', what: 'a second person' }, { key: 'B', what: 'one person is enough' }], why: 'The handbook says two people.' }],
  },
  reason: null, costUsd: 0.02,
} satisfies PlayedSeveral['result']

/** Eddie's chats in a new project, with five models of two providers. */
async function start(team: SpecsTeam, key: string) {
  await connect(team, 'other', 'Other provider', OTHER)
  await connect(team, 'house', 'House models', HOUSE)
  await switchOn(team)
  const { project } = await editorSpec(team, { [EDDIE]: 'editor', [ADAM]: 'admin', [VICTOR]: 'viewer' }, key)
  return { project, address: `${specsPaths.project(team.orgSlug, key)}/ask` }
}

test('three models are asked, the page follows them, and the answer that is left is kept in the design', async ({ browser, specsTeam }, testInfo) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, PEOPLE)
  const { address } = await start(team, 'SEV')
  const { page } = team.people[EDDIE]!
  await page.setViewportSize({ width: 1440, height: 900 })
  await openShown(page, team, address, button(page))

  // Without a question there is a price already, and nothing to send
  await button(page).click()
  await expect(models(page)).toHaveCount(5)
  expect(await ticked(page)).toHaveLength(3)
  expect(new Set((await ticked(page)).map((m) => (m!.startsWith('gpt') ? 'other' : 'house'))).size).toBe(2)
  await expect(menu(page).locator('[data-ask-several-not-now]')).toHaveText('Write your question first.')
  await expect(send(page)).toHaveAttribute('aria-disabled', 'true')
  await page.keyboard.press('Escape')
  await expect(menu(page)).toHaveCount(0)
  await expect(button(page)).toBeFocused()

  // The keyboard alone: one more, one less, and the price follows
  await box(page).fill(QUESTION)
  await button(page).focus()
  await page.keyboard.press('Enter')
  const total = menu(page).locator('[data-ask-several-cost]')
  await expect(total).toContainText(/About \$[\d.]+ in all, \d+ times one answer\. It stops at \$[\d.]+\./)
  const three = await inDollars(total)
  const first = (await ticked(page))[0]!
  await expect(models(page).first()).toBeFocused()
  await page.keyboard.press('Space')
  await expect(menu(page)).toBeVisible()
  await expect(send(page)).toHaveText('Ask 2 models')
  await expect(send(page)).not.toHaveAttribute('aria-disabled', 'true')
  expect(await inDollars(total)).toBeLessThan(three)
  await page.keyboard.press('Space')
  await expect(send(page)).toHaveText('Ask 3 models')
  await expect(send(page)).not.toHaveAttribute('aria-disabled', 'true')
  expect(await ticked(page)).toContain(first)
  await expectNoSeriousViolations(page, { include: '[data-ask-several-menu]' })
  await testInfo.attach('ask-several', { body: await page.screenshot(), contentType: 'image/png' })
  await page.keyboard.press('End')
  await expect(send(page)).toBeFocused()
  await page.keyboard.press('Enter')

  // The card in the chat: one Stop, and what comes next waits
  await expect(card(page)).toContainText('3 models are about to answer')
  await expect(page.locator('[data-several-stop]')).toHaveCount(1)
  await expect(page.locator('[data-chat-cancel]')).toHaveCount(0)
  await expect(box(page)).toHaveValue('')
  await card(page).locator('[data-several-open]').click()
  await expect(shown(page)).toHaveAttribute('data-several-page', 'waiting')
  const id = idOf(page)
  await playSeveral(team.orgId, id, { answers: { A: ANSWERS.A }, sources: { list: [{ key: 'doc-1', name: 'Approval of invoices', marker: null }], leftOut: 0 } })
  await expect(page.locator('[data-several-now]')).toContainText('1 of 3 answered', { timeout: 15_000 })
  await expect(answer(page, 'A')).toContainText('In a table with a history')
  await expect(answer(page, 'B')).toContainText('Answers now…')
  await expect(page.locator('[data-several-keep]')).toHaveCount(0)
  await playSeveral(team.orgId, id, { answers: { B: ANSWERS.B, C: ANSWERS.C } })
  await expect(page.locator('[data-several-now="judging"]')).toContainText('0 of 3 judged', { timeout: 15_000 })
  await playSeveral(team.orgId, id, { judgements: JUDGED, result: RESULT, end: { state: 'done', text: RESULT.said.recommendation, costUsd: 0.66 } })

  // The page of the drawing
  await expect(shown(page)).toHaveAttribute('data-several-page', 'done', { timeout: 15_000 })
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Three models answered, and judged each other')
  await expect(page.locator('[data-several-question]')).toHaveText(QUESTION)
  await expect(answer(page, 'A')).toContainText('1st place')
  await expect(answer(page, 'C')).toContainText('2nd place')
  await expect(answer(page, 'B')).toContainText('3rd place')
  await expect(page.locator('[data-several-left]')).toContainText('They do not agree')
  await expect(page.locator('[data-several-row="B"] td')).toHaveText(['3', 'own', '3', '6'])
  await expect(page.locator('[data-several-cost]')).toContainText(/\$0\.66 in all, 4 times one answer\. About \$[\d.]+ was named before\./)
  const tops = await Promise.all(['A', 'B', 'C'].map(async (key) => (await answer(page, key).boundingBox())!.y))
  expect(new Set(tops.map(Math.round)).size).toBe(1)
  for (const name of [...HOUSE, ...OTHER]) await expect(page.locator('body')).not.toContainText(new RegExp(`${name.replaceAll('.', '\\.')} over`), { useInnerText: true })
  await expectNoSeriousViolations(page, { include: 'main' })
  await testInfo.attach('several-answers', { body: await page.screenshot(), contentType: 'image/png' })

  // One of them, and the next with its button; Escape gives the focus back
  await answer(page, 'A').getByRole('button', { name: 'Read it: answer A' }).click()
  const sheet = page.locator('[data-several-sheet]')
  await expect(sheet).toContainText('A second person confirms.')
  await expect(sheet.locator('[data-several-wrong]')).toContainText('By B: It does not say who may read the history.')
  await page.locator('[data-sheet-neighbour="after"]').click()
  await expect(sheet).toHaveAttribute('data-several-sheet', 'B')
  await expect(sheet.locator('[data-several-wrong] > li')).toHaveCount(2)
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await expect(answer(page, 'B').getByRole('button')).toBeFocused()
  await page.locator('[data-several-details] summary').click()
  await expect(page.locator('[data-several-model]')).toHaveCount(3)
  await expect(page.locator('[data-several-model="A"]')).toContainText(' over ')
  await reloadShown(page, team, answer(page, 'A'))

  // A phone: one after another
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await sideways(page)).toBe(0)
    const [a, b] = await Promise.all(['A', 'B'].map(async (key) => (await answer(page, key).boundingBox())!))
    expect(b!.y).toBeGreaterThanOrEqual(a!.y + a!.height)
  }
  await testInfo.attach('several-answers-phone', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectNoSeriousViolations(page, { include: 'main' })
  await testInfo.attach('several-answers-dark', { body: await page.screenshot(), contentType: 'image/png' })
  await page.emulateMedia({ colorScheme: 'light' })

  // It is asked again only after the price was said, once however often it is pressed, and stopped
  await page.locator('[data-several-again]').click()
  const ask = page.getByRole('dialog')
  await expect(ask).toContainText('It costs about $0.66 again.')
  await ask.getByRole('button', { name: 'Ask again' }).dblclick()
  await expect(shown(page)).toHaveAttribute('data-several-page', 'waiting')
  expect(idOf(page)).not.toBe(id)
  await page.locator('[data-several-stop]').click()
  await expect(shown(page)).toHaveAttribute('data-several-page', 'stopped', { timeout: 15_000 })
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('You stopped the question to several models')
  await page.goBack()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Three models answered, and judged each other')

  // Kept in the design: the agent is asked in the same chat, and nothing is written by the page itself
  await page.locator('[data-several-keep]').click()
  const asked = page.locator('[data-chat-message="person"]').last()
  await expect(asked).toContainText('Keep the answer to this question in the design')
  await expect(asked).toContainText(QUESTION)
  await expect(page.locator('[data-several-card="done"]')).toHaveCount(1)
  await expect(page.locator('[data-several-card="stopped"]')).toHaveCount(1)
})

test('one of three does not answer, a page of somebody else is not there, and with one model or without the switch nobody is asked', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, PEOPLE)
  const { address, project } = await start(team, 'SEW')
  const { page } = team.people[VICTOR]!

  // On a phone the choice comes from below. Somebody who only reads may ask, and is not offered to write
  await page.setViewportSize({ width: 390, height: 800 })
  await openShown(page, team, address, box(page))
  await box(page).fill('One database for all customers, or one for each?')
  // as long as a hand presses: the sheet has come under the mouse by then, and letting go there chooses and sends nothing
  await button(page).click({ delay: 120 })
  await expect(send(page)).not.toHaveAttribute('aria-disabled', 'true')
  await expect(card(page)).toHaveCount(0)
  const around = (await menu(page).boundingBox())!
  expect(Math.round(around.y + around.height)).toBeGreaterThanOrEqual(799)
  expect(around.width).toBeGreaterThanOrEqual(389)
  await expectNoSeriousViolations(page, { include: '[data-ask-several-menu]' })
  await send(page).click()
  await expect(card(page)).toBeVisible()
  await card(page).locator('[data-several-open]').click()
  const id = idOf(page)
  await playSeveral(team.orgId, id, {
    answers: { A: ANSWERS.A, B: { said: null, reason: 'timeout', costUsd: 0.05 }, C: ANSWERS.C },
    judgements: { A: judged({ A: 1, C: 2 }, 'The table.', []), C: judged({ A: 1, C: 2 }, 'The table.', []) },
    result: RESULT, end: { state: 'done', text: RESULT.said.recommendation, costUsd: 0.6 },
  })
  await expect(page.locator('[data-several-note]')).toHaveText('1 of 3 did not answer: B (it took too long). The others did, and the result stands on them.', { timeout: 15_000 })
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Two models answered, and judged each other')
  await expect(answer(page, 'B')).toContainText('No answer')
  await expect(page.locator('[data-several-keep]')).toHaveCount(0)
  expect(await sideways(page)).toBe(0)

  // It is an answer of Victor's own chat
  const adam = team.people[ADAM]!.page
  team.people[ADAM]!.consoleGuard.allow(/status of 404/)
  await adam.goto(`${specsPaths.project(team.orgSlug, project.key)}/answers/${id}`)
  await expect(adam.getByRole('heading', { name: 'Page not found' })).toBeVisible()

  // One model: the menu says why, and an admin gets the way to the settings
  const client = clientOf(team)
  const { items } = await client.call('ai.connections.list', { params: { orgId: team.orgId } })
  const [other, house] = [items.find((c) => c.slug === 'other')!, items.find((c) => c.slug === 'house')!]
  await client.call('ai.connections.delete', { params: { orgId: team.orgId, connectionId: other.id } })
  await client.call('ai.connections.update', { params: { orgId: team.orgId, connectionId: house.id }, body: { expectedVersion: house.version, models: [HOUSE[0]!], defaultModel: HOUSE[0]! } })
  await openShown(adam, team, address, button(adam))
  await button(adam).click()
  await expect(menu(adam).locator('[data-ask-several-none="one_model"]')).toContainText('There is only one model here')
  await expect(menu(adam).getByRole('menuitem', { name: 'Open the AI settings' })).toBeVisible()
  await expect(models(adam)).toHaveCount(0)
  await adam.keyboard.press('Escape')

  // Switched off: nothing of it, and what was answered can still be read
  await setFlag('specs.several_answers', '--deny-org', team.orgSlug)
  await reloadShown(adam, team, box(adam))
  await expect(button(adam)).toHaveCount(0)
  await reloadShown(page, team, answer(page, 'A'))
  await expect(page.locator('[data-several-again]')).toHaveCount(0)
})
