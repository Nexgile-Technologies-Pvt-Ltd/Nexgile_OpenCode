/**
 * GRN-3.1: a Questions card whose simple questions carry defaults (`ask_questions` with `preselect`, the second card of
 * the built-in skill Quick requirements Q&A). The card is stored as a turn stores it, on an answer that ends `done`
 * (written with the stack's own database login, as the chat history tests end an answer), so the test needs no runner:
 *
 * - The card opens with each default chosen and marked **Default**, says the defaults are chosen, and **Submit answers**
 *   is ready at once; a recommended option the agent did not preselect stays unchosen and marked **Recommended**.
 * - By keyboard the person changes one default and submits; the defaults left as they are go too, and the card turns
 *   read-only with **Default** beside a kept one. A double Enter sends once.
 * - Another person of the organisation cannot answer the card (404); a second tab of the same person, pressing **Skip
 *   all** while the turn the answers started still runs, is told so and then shows the card answered (it stayed open
 *   until GRN-3.1's test found it).
 * - After a reload the card is still answered; at 320 px it fits the width, the box for another answer too; axe finds
 *   nothing serious.
 */
import type { Page } from '@playwright/test'
import type { AgentChatQuestion } from '@nexgile/platform-client'
import { platformScript } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import { en } from '../support/session-checks.ts'
import { editorSpec } from './support/spec-editor.ts'
import { clientOf, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const ANA = 'editor@acme.test'
const BEN = 'member@acme.test'

const chat = (page: Page) => page.locator('[data-agent-chat]')
const card = (page: Page) => chat(page).locator('[data-chat-questions]')
const radio = (page: Page, q: string, o: string) => card(page).locator(`[data-question-option="${q}:${o}"] input`)

/** The card as `ask_questions` stores it: two defaults the card shows chosen, one recommendation it does not. */
const CARD: AgentChatQuestion[] = [
  { id: 'q1', kind: 'choice', text: 'Can an Owner cancel an invitation that has not been accepted?', options: [{ id: 'a', label: 'Yes' }, { id: 'b', label: 'No' }], recommended: 'a', other: true, preselected: true },
  { id: 'q2', kind: 'choice', text: 'Which subject line? 招待 🙂', options: [{ id: 'a', label: 'You are invited' }, { id: 'b', label: 'Join the team' }], recommended: 'a', other: false, preselected: true },
  { id: 'q3', kind: 'choice', text: 'Remind after how many days?', options: [{ id: 'a', label: '3' }, { id: 'b', label: '7' }], recommended: 'a', other: false },
]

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

/** The chat's streaming answer ends `done` with `text` and the card, as a turn that asked ends: the row, then the notification. */
async function finishWithCard(chatId: string, text: string, questions: readonly AgentChatQuestion[]): Promise<void> {
  await systemSql([
    `with m as (update spec_agent_chat_messages set status = 'done', text = ${literal(text)}, questions = ${literal(JSON.stringify(questions))}::jsonb, seq = seq + 1, finished_at = now()
       where chat_id = ${literal(chatId)} and role = 'agent' and status = 'streaming' returning id, chat_id, seq)
     select pg_notify('agent_chat', chat_id::text || ':' || id::text || ':' || seq::text) from m`,
  ])
}

/** The organisation's shared AI connection, which a question needs (the answers here never reach a model). */
async function shareConnection(team: SpecsTeam, model: Pick<ScriptedModel, 'baseUrl' | 'model'>): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  await client.call('ai.policy.put', {
    params: { orgId: team.orgId },
    body: { expectedVersion: policy.version, allowedModels: policy.allowedModels, allowedMcpServers: policy.allowedMcpServers, defaultPermissionMode: policy.defaultPermissionMode, allowWorkspaceConnections: policy.allowWorkspaceConnections, defaultConnectionSlug: 'scripted' },
  })
}

async function statusOf(run: () => Promise<unknown>): Promise<number | 'ok'> {
  try {
    await run()
    return 'ok'
  } catch (err) {
    return (err as { status?: number }).status ?? 0
  }
}

test('GRN-3.1: a card of defaults opens with them chosen; Ana changes one by keyboard and submits once; the rest go as defaults; a second tab is told; 320 px', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(180_000)
  const model = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: BEN, orgRole: 'editor' }])
  await shareConnection(team, model)
  const target = await editorSpec(team, { [ANA]: 'editor', [BEN]: 'editor' }, 'QD')
  const ana = team.people[ANA]!.page
  // the answers start a turn no runner takes here: it stays streaming
  const client = clientOf(team, team.people[ANA]!)
  const { chat: made } = await client.call('specs.agentChats.create', { params: { orgId: team.orgId, projectId: target.project.id }, body: {} }, { idempotencyKey: crypto.randomUUID() })
  const sent = await client.call('specs.agentChats.send', { params: { orgId: team.orgId, chatId: made.id }, body: { text: 'Ask me the simple questions.' } }, { idempotencyKey: crypto.randomUUID() })
  await finishWithCard(made.id, 'A few simple ones: the defaults are already chosen.', CARD)

  const askPage = `${specsPaths.project(team.orgSlug, target.project.key)}/ask`
  await ana.goto(askPage)
  await ana.locator(`[data-chat-item="${made.id}"]`).click()
  await expect(card(ana)).toHaveAttribute('data-questions-state', 'open', { timeout: 15_000 })
  // the defaults chosen and marked, the line that says so, Submit ready; q3's recommendation not chosen
  await expect(card(ana).locator('[data-questions-defaults]')).toHaveText(en('specs.agent.chat.questions.defaultsChosen'))
  await expect(radio(ana, 'q1', 'a')).toBeChecked()
  await expect(radio(ana, 'q2', 'a')).toBeChecked()
  for (const o of ['a', 'b']) await expect(radio(ana, 'q3', o)).not.toBeChecked()
  await expect(card(ana).locator('[data-question-default]')).toHaveCount(2)
  await expect(card(ana).locator('[data-question-option="q1:a"]')).toContainText(`Yes ${en('specs.agent.chat.questions.default')}`)
  await expect(card(ana).locator('[data-question-option="q3:a"]')).toContainText(`3 ${en('specs.agent.chat.questions.recommended')}`)
  await expect(card(ana).locator('[data-question="q2"] legend')).toHaveText('2. Which subject line? 招待 🙂')
  await expect(card(ana).locator('[data-questions-submit]')).toBeEnabled()
  await expect(card(ana).locator('[data-questions-nothing]')).toHaveCount(0)
  await expectNoSeriousViolations(ana)

  // at 320 px the card fits the width, nothing scrolls sideways
  const wide = ana.viewportSize()!
  await ana.setViewportSize({ width: 320, height: 720 })
  const box = await card(ana).boundingBox()
  expect(box!.x + box!.width, 'the card fits 320 px').toBeLessThanOrEqual(320)
  expect(await ana.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'no sideways scroll').toBeLessThanOrEqual(1)
  // Another answer opens its box inside the card (it overflowed the card's right edge before GRN-3.1's hand test)
  await radio(ana, 'q1', 'other').check()
  const other = await card(ana).locator('[data-question-other-text="q1"]').boundingBox()
  expect(other!.x + other!.width, 'the box for another answer stays inside the card').toBeLessThanOrEqual(box!.x + box!.width)
  await expectNoSeriousViolations(ana)
  // back to the default
  await radio(ana, 'q1', 'a').check()
  await expect(card(ana).locator('[data-question-other-text="q1"]')).toHaveCount(0)
  await ana.setViewportSize(wide)

  // a second tab of Ana's has the same card open, its defaults chosen
  const second = await ana.context().newPage()
  await second.goto(askPage)
  await second.locator(`[data-chat-item="${made.id}"]`).click()
  await expect(card(second)).toHaveAttribute('data-questions-state', 'open')
  await expect(radio(second, 'q1', 'a')).toBeChecked()

  // Ben cannot answer Ana's card
  expect(await statusOf(() => clientOf(team, team.people[BEN]!).call('specs.agentChats.send', { params: { orgId: team.orgId, chatId: made.id }, body: { answers: { messageId: sent.answer.id, answers: [{ questionId: 'q1', optionId: 'b' }] } } }))).toBe(404)

  // by keyboard: q2's default changed with the arrow key, the others left; Enter twice on Submit sends once
  await radio(ana, 'q2', 'a').focus()
  await ana.keyboard.press('ArrowDown')
  await expect(radio(ana, 'q2', 'b')).toBeChecked()
  await card(ana).locator('[data-questions-submit]').focus()
  await ana.keyboard.press('Enter')
  await ana.keyboard.press('Enter')
  await expect(card(ana)).toHaveAttribute('data-questions-state', 'answered', { timeout: 30_000 })
  await expect(chat(ana).locator('[data-chat-answers="answered"]')).toHaveText(new RegExp(en('specs.agent.chat.questions.sentAnswers_other', { count: 2 })))
  await expect(card(ana).locator('[data-question="q1"]')).toContainText(`${en('specs.agent.chat.questions.yourAnswer', { answer: 'Yes' })} ${en('specs.agent.chat.questions.default')}`)
  await expect(card(ana).locator('[data-question="q2"]')).toContainText(en('specs.agent.chat.questions.yourAnswer', { answer: 'Join the team' }))
  await expect(card(ana).locator('[data-question="q2"]')).not.toContainText(en('specs.agent.chat.questions.default'))
  await expect(card(ana).locator('[data-question="q3"]')).toContainText(en('specs.agent.chat.questions.notAnswered'))
  await expect(card(ana).locator('input')).toHaveCount(0)
  const after = await client.call('specs.agentChats.get', { params: { orgId: team.orgId, chatId: made.id } })
  const answers = after.messages.filter((m) => m.role === 'person' && m.answers)
  expect(answers.map((m) => m.answers!.answers)).toEqual([[{ questionId: 'q1', optionId: 'a' }, { questionId: 'q2', optionId: 'b' }]])
  expect(answers[0]!.text).toContain('1. Can an Owner cancel an invitation that has not been accepted?\n   Answer: Yes (your recommendation)')
  expect(answers[0]!.text).toContain('3. Remind after how many days?\n   Not answered.')
  await expectNoSeriousViolations(ana)

  // the second tab still shows the card open: Skip all there is refused (the turn the answers started still runs) with
  // why, and the chat is read again: the card shows what was sent, with the defaults
  await card(second).locator('[data-questions-skip]').click()
  await expect(chat(second).locator('[data-chat-problem="specs.agent.chat.errors.turnInProgress"]')).toBeVisible()
  await expect(card(second)).toHaveAttribute('data-questions-state', 'answered')
  await expect(card(second).locator('[data-question="q1"]')).toContainText(en('specs.agent.chat.questions.default'))
  await second.close()

  // a reload keeps the card answered, with the default marked
  await ana.reload()
  await ana.locator(`[data-chat-item="${made.id}"]`).click()
  await expect(card(ana)).toHaveAttribute('data-questions-state', 'answered', { timeout: 15_000 })
  await expect(card(ana).locator('[data-question="q1"]')).toContainText(en('specs.agent.chat.questions.default'))
})
