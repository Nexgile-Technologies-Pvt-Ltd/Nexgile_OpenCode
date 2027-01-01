/**
 * AGT-7 (#655): choosing the model of an Ask the agent chat, on the local stack.
 *
 * Without runner containers (the answers are ended here the way a finished turn ends them, with the model the runner
 * reported):
 * - The question box's Model lists Default (the default connection and its model) and the allowed models of two shared
 *   connections, each under its connection's name; a model outside the organisation's Allowed models is not listed,
 *   and the platform refuses it when a request names it anyway (start, change).
 * - A model chosen before the first question starts the chat with it; the chat keeps it after a reload, and a change
 *   to Default is kept too (said to a screen reader). An answer names its model, and the default answering instead
 *   says so.
 * - A chat whose model is no longer allowed shows it marked with its line; choosing it again for a new chat is refused
 *   with a sentence, and the list is read again.
 * - The kill switch `specs.agent_chat_models` off for the organisation: no Model, and a question goes on the default.
 * - axe with the picker, the keyboard reaches it after the box's buttons, and at 320 px it fits without a sideways
 *   scroll.
 *
 * With runner containers (`NEXGILE_DEV_RUNNERS=provider`): a chat set to the second model of a scripted connection is
 * answered by it, and the answer says so.
 */
import type { Locator, Page } from '@playwright/test'
import type { AgentChat } from '@nexgile/platform-client'
import { platformScript, setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { editorSpec, type EditorSpec } from './support/spec-editor.ts'
import { clientOf, expect, specsPaths, testBefore as test, type SpecsTeam } from './support/specs-fixtures.ts'

const ANA = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
/** A key the scripted model accepts; nothing secret about it. */
const TEST_MODEL_KEY = 'e2e-fake-model-key'
const SECOND = 'second'
const SECOND_NAME = 'Second 二'

const chatPage = (page: Page) => page.locator('[data-agent-chat]')
const picker = (scope: Page | Locator) => scope.locator('select[data-chat-model]')

/** Runs SQL with the stack's own database login (`infra/.env.local`, never printed); the ids and texts are this test's own. */
async function systemSql(statements: string[]): Promise<string> {
  const code = [
    'const sql = new Bun.SQL(process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL, { max: 1 })',
    'const out = []',
    `for (const q of ${JSON.stringify(statements)}) out.push(await sql.unsafe(q))`,
    'await sql.close()',
    'console.log(JSON.stringify(out))',
  ].join('\n')
  return platformScript(['-e', code])
}

const literal = (s: string) => `'${s.replace(/'/g, "''")}'`

/** The chat's streaming answer ends `done` as `finishTurn` ends it, with the model the runner reported. */
async function finishAnswer(chatId: string, text: string, model: string): Promise<void> {
  await systemSql([
    `with m as (update spec_agent_chat_messages set status = 'done', text = ${literal(text)}, model = ${literal(model)}, seq = seq + 1, finished_at = now()
       where chat_id = ${literal(chatId)} and role = 'agent' and status = 'streaming' returning id, chat_id, seq)
     select pg_notify('agent_chat', chat_id::text || ':' || id::text || ':' || seq::text) from m`,
  ])
}

/** The scripted connection (the default) and a second one with three models, of which the policy allows two. */
async function shareConnections(team: SpecsTeam, model: Pick<ScriptedModel, 'baseUrl' | 'model' | 'models'>, allowed: string[]): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: TEST_MODEL_KEY, workspaceScope: 'all' },
  })
  const second = model.models[1] ? [model.models[1]] : []
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: SECOND, name: SECOND_NAME, presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [...second, 'second-a', 'second-b', 'second-blocked'], defaultModel: second[0] ?? 'second-a', apiKey: TEST_MODEL_KEY, workspaceScope: 'all' },
  })
  await setPolicy(team, allowed)
}

async function setPolicy(team: SpecsTeam, allowedModels: string[] | null): Promise<void> {
  const client = clientOf(team)
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  await client.call('ai.policy.put', {
    params: { orgId: team.orgId },
    body: {
      expectedVersion: policy.version,
      allowedModels,
      allowedMcpServers: policy.allowedMcpServers,
      defaultPermissionMode: policy.defaultPermissionMode,
      allowWorkspaceConnections: policy.allowWorkspaceConnections,
      defaultConnectionSlug: 'scripted',
    },
  })
}

async function chatsOf(team: SpecsTeam, email: string, projectId: string): Promise<AgentChat[]> {
  return (await clientOf(team, team.people[email]!).call('specs.agentChats.list', { params: { orgId: team.orgId, projectId } })).items
}

/** The model of the chat `which` finds ('no chat' when none: null is the default). */
function modelOf(chats: AgentChat[], which: (c: AgentChat) => boolean): AgentChat['model'] | 'no chat' {
  const chat = chats.find(which)
  return chat ? chat.model : 'no chat'
}

/** The picker's options as shown: [group label or '', value, text]. */
async function optionsOf(select: Locator): Promise<string[][]> {
  return select.locator('option').evaluateAll((els) => els.map((o) => [o.parentElement instanceof HTMLOptGroupElement ? o.parentElement.label : '', (o as HTMLOptionElement).value, o.textContent ?? '']))
}

async function noSidewaysScroll(page: Page): Promise<void> {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(wide, 'no sideways scroll').toBeLessThanOrEqual(1)
}

async function ask(page: Page, text: string): Promise<void> {
  await chatPage(page).locator('[data-chat-question]').fill(text)
  await chatPage(page).locator('[data-chat-send]').click()
  await expect(chatPage(page).locator('[data-chat-message="person"]').last()).toContainText(text)
}

test.describe('the model of a chat (AGT-7)', () => {
  test('Model lists the allowed models of two connections; a chat keeps its choice; the platform refuses another; an answer names its model; the kill switch', async ({ browser, specsTeam, scriptedModel }) => {
    test.setTimeout(240_000)
    const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
    await shareConnections(team, model, [model.model, 'second-a', 'second-b'])
    // with it the choice is one word, and the names stand under its Details: specs-model-picker.e2e.ts
    await setFlag('specs.full_depth', '--deny-org', team.orgSlug)
    const target: EditorSpec = await editorSpec(team, { [ANA]: 'editor', [VIEWER]: 'viewer' }, 'MD')
    const projectId = target.project.id
    const page = team.people[ANA]!.page
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(`${specsPaths.project(team.orgSlug, target.project.key)}/ask`)

    // Default first, naming the default connection and its model, then each connection's allowed models under its name
    const select = picker(chatPage(page))
    await expect(select).toBeVisible({ timeout: 15_000 })
    await expect(chatPage(page).locator('[data-chat-model-field] label')).toContainText(en('specs.agent.chat.model.label'))
    expect(await optionsOf(select)).toEqual([
      ['', '', en('specs.agent.chat.model.defaultNamed', { connection: 'Scripted model', model: model.model })],
      ['Scripted model', `scripted/${model.model}`, model.model],
      [SECOND_NAME, `${SECOND}/second-a`, 'second-a'],
      [SECOND_NAME, `${SECOND}/second-b`, 'second-b'],
    ])
    await expect(select).toHaveValue('')
    // the keyboard reaches it after the box's buttons: Attach, then GRN-7's Plan first where it is offered (#813), then NXT-2's Ask several
    await chatPage(page).locator('[data-chat-attach]').focus()
    await page.keyboard.press('Tab')
    const planFirst = chatPage(page).locator('[data-chat-plan-first-switch]')
    if ((await planFirst.count()) > 0) {
      await expect(planFirst).toBeFocused()
      await page.keyboard.press('Tab')
    }
    await expect(chatPage(page).locator('button[data-ask-several]')).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(select).toBeFocused()
    await expectNoSeriousViolations(page)

    // chosen before the first question: the chat starts with it
    await select.selectOption(`${SECOND}/second-b`)
    await expect(select).toHaveValue(`${SECOND}/second-b`)
    await ask(page, 'Which model answers this?')
    await expect.poll(async () => (await chatsOf(team, ANA, projectId))[0]?.model ?? null, { timeout: 15_000 }).toEqual({ connection: SECOND, model: 'second-b' })
    const [first] = await chatsOf(team, ANA, projectId)

    // the answer names its model; a reload keeps the chat's choice
    await finishAnswer(first!.id, 'Answered by the second.', 'second-b')
    const answer = chatPage(page).locator('[data-chat-message="agent"]').last()
    await expect(answer).toContainText('Answered by the second.', { timeout: 15_000 })
    await expect(answer.locator('[data-answer-model]')).toHaveText(en('specs.agent.chat.model.answeredWith', { model: 'second-b' }))
    await expect(answer.locator('[data-answer-model-fallback]')).toHaveCount(0)
    await page.reload()
    await chatPage(page).locator(`[data-chat-item="${first!.id}"]`).click()
    await expect(picker(chatPage(page))).toHaveValue(`${SECOND}/second-b`, { timeout: 15_000 })

    // back to Default for the open chat: kept by the platform, said to a screen reader, kept after a reload
    await picker(chatPage(page)).selectOption('')
    await expect(page.locator('[data-chat-history-said]')).toHaveText(en('specs.agent.chat.model.saidDefault'))
    await expect.poll(async () => modelOf(await chatsOf(team, ANA, projectId), (c) => c.id === first!.id)).toBeNull()
    await page.reload()
    await chatPage(page).locator(`[data-chat-item="${first!.id}"]`).click()
    await expect(picker(chatPage(page))).toHaveValue('')

    // the platform refuses a model outside Allowed models however it is named
    const client = clientOf(team, team.people[ANA]!)
    const refused = async (call: Promise<unknown>) => call.then(() => 'taken', (e: { status?: number; code?: string; details?: unknown }) => [e.status, e.code, e.details])
    const notAllowed = [400, 'validation_failed', [{ path: 'body.model', message: 'specs.agent.chat.model.notAllowed' }]]
    expect(await refused(client.call('specs.agentChats.create', { params: { orgId: team.orgId, projectId }, body: { model: { connection: SECOND, model: 'second-blocked' } } }, { idempotencyKey: crypto.randomUUID() }))).toEqual(notAllowed)
    expect(await refused(client.call('specs.agentChats.update', { params: { orgId: team.orgId, chatId: first!.id }, body: { model: { connection: 'scripted', model: 'second-a' } } }))).toEqual(notAllowed)
    // the viewer reads the models too (anyone who may ask), and another person's chat is not found
    const viewer = clientOf(team, team.people[VIEWER]!)
    expect((await viewer.call('specs.agentModels.list', { params: { orgId: team.orgId, projectId } })).models.map((m) => m.model)).toEqual([model.model, 'second-a', 'second-b'])
    expect((await refused(viewer.call('specs.agentChats.update', { params: { orgId: team.orgId, chatId: first!.id }, body: { model: { connection: SECOND, model: 'second-a' } } }))).slice(0, 2)).toEqual([404, 'not_found'])

    // a chat on a model the policy no longer allows: marked, with its line; its next answer is the default's, and says so
    const second = await client.call('specs.agentChats.create', { params: { orgId: team.orgId, projectId }, body: { model: { connection: SECOND, model: 'second-a' } } }, { idempotencyKey: crypto.randomUUID() })
    await client.call('specs.agentChats.send', { params: { orgId: team.orgId, chatId: second.chat.id }, body: { text: 'Before the policy changed' } }, { idempotencyKey: crypto.randomUUID() })
    await finishAnswer(second.chat.id, 'Made with second-a.', 'second-a')
    await setPolicy(team, [model.model, 'second-b'])
    await page.reload()
    await chatPage(page).locator(`[data-chat-item="${second.chat.id}"]`).click()
    const marked = picker(chatPage(page))
    await expect(marked).toHaveValue(`${SECOND}/second-a`, { timeout: 15_000 })
    await expect(marked).toHaveAttribute('aria-invalid', 'true')
    await expect(marked.locator(`option[value="${SECOND}/second-a"]`)).toHaveText(en('specs.agent.chat.model.unavailableOption', { model: 'second-a' }))
    await expect(chatPage(page).locator('[data-chat-model-note]')).toHaveText(en('specs.agent.chat.model.unavailable'))
    await expectNoSeriousViolations(page)
    // the next turn falls back (no runner here: the platform marks the answer when the turn starts, then it is ended)
    await systemSql([`update spec_agent_chat_messages set model_fallback = true where chat_id = ${literal(second.chat.id)} and role = 'agent'`])
    await page.reload()
    await chatPage(page).locator(`[data-chat-item="${second.chat.id}"]`).click()
    await expect(chatPage(page).locator('[data-answer-model-fallback]')).toHaveText(en('specs.agent.chat.model.fallback'), { timeout: 15_000 })

    // the list was read when the page opened: a model removed since is refused when a new chat starts with it
    await chatPage(page).locator('[data-chat-new]').first().click()
    await picker(chatPage(page)).selectOption(`${SECOND}/second-b`)
    await setPolicy(team, [model.model])
    team.people[ANA]!.consoleGuard.allow(/\/agent-chats$/)
    await chatPage(page).locator('[data-chat-question]').fill('Refused for its model')
    await chatPage(page).locator('[data-chat-send]').click()
    await expect(chatPage(page).locator('[data-chat-problem="specs.agent.chat.model.notAllowed"]')).toHaveText(en('specs.agent.chat.model.notAllowed'))
    await expect(chatPage(page).locator('[data-chat-question]')).toHaveValue('Refused for its model')
    // the list is read again at once: second-b is no longer offered, and the choice is marked
    await expect(picker(chatPage(page))).toHaveAttribute('aria-invalid', 'true', { timeout: 15_000 })
    await picker(chatPage(page)).selectOption('')
    await chatPage(page).locator('[data-chat-send]').click()
    await expect(chatPage(page).locator('[data-chat-message="person"]').last()).toContainText('Refused for its model')

    // 320 px: the box with Model fits without a sideways scroll
    await page.setViewportSize({ width: 320, height: 640 })
    await expect(picker(chatPage(page))).toBeVisible()
    await noSidewaysScroll(page)
    await page.setViewportSize({ width: 1280, height: 900 })

    // the kill switch: no Model, and a question goes on the default
    await setFlag('specs.agent_chat_models', '--deny-org', team.orgSlug)
    try {
      await expect
        .poll(async () => client.call('specs.agentModels.list', { params: { orgId: team.orgId, projectId } }).then(() => 'listed', (e: { code?: string }) => e.code), { timeout: 30_000 })
        .toBe('feature_disabled')
      await page.reload()
      await expect(chatPage(page).locator('[data-chat-question]')).toBeVisible({ timeout: 15_000 })
      await expect(picker(chatPage(page))).toHaveCount(0)
      await chatPage(page).locator('[data-chat-new]').first().click()
      await ask(page, 'Asked with the switch off')
      await expect.poll(async () => modelOf(await chatsOf(team, ANA, projectId), (c) => c.title === 'Asked with the switch off'), { timeout: 15_000 }).toBeNull()
    } finally {
      await setFlag('specs.agent_chat_models', '--remove-deny-org', team.orgSlug)
    }
  })
})

test.describe('the model of a chat with runner containers (AGT-7)', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('a chat set to the second model of a scripted connection is answered by it, and the answer says so', async ({ browser, specsTeam, scriptedModel }) => {
    // a cold agent workspace starts its runner container first
    test.setTimeout(480_000)
    const asked: string[] = []
    const model = await scriptedModel((body) => {
      const name = (body as { model?: unknown } | undefined)?.model
      if (typeof name === 'string') asked.push(name)
      return { content: `Answered by ${String(name)}.` }
    }, { reply: 'ok', aliases: 1 })
    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
    await shareConnections(team, model, [model.model, model.models[1]!])
    await setFlag('specs.full_depth', '--deny-org', team.orgSlug)
    const target: EditorSpec = await editorSpec(team, { [ANA]: 'editor' }, 'MR')
    const page = team.people[ANA]!.page
    await page.goto(`${specsPaths.project(team.orgSlug, target.project.key)}/ask`)
    await picker(chatPage(page)).selectOption(`${SECOND}/${model.models[1]!}`)
    await ask(page, 'Which model are you?')
    const answer = chatPage(page).locator('[data-chat-message="agent"]').last()
    await expect(answer).toHaveAttribute('data-answer-status', 'done', { timeout: 420_000 })
    await expect(answer).toContainText(`Answered by ${model.models[1]!}.`)
    await expect(answer.locator('[data-answer-model]')).toHaveText(en('specs.agent.chat.model.answeredWith', { model: model.models[1]! }))
    expect(asked).toContain(model.models[1]!)
    expect(asked).not.toContain(model.model)
  })
})
