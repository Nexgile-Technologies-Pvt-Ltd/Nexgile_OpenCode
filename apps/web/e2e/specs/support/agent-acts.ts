/**
 * What the agent of a chat does with its tools, without a runner and without a model: the test makes the calls of one answer through the Specs
 * MCP server with the token that an answer gets.
 */
import type { Page } from '@playwright/test'
import { en } from '../../support/session-checks.ts'
import { finishWith } from './chat-turns.ts'
import { clientOf, expect, type SpecsTeam } from './specs-fixtures.ts'
import { askedChat, callTool, isToAnswer, turnClient, turnToken, type ToolAnswer } from './turn-tools.ts'

type Act<T> = (tool: (name: string, args: Record<string, unknown>) => Promise<ToolAnswer>) => Promise<T>

/** What the agent of `email`'s chat does with its tools for one question. */
export async function asAgent<T>(team: SpecsTeam, email: string, userId: string, projectId: string, question: string, act: Act<T>): Promise<T> {
  const turn = await askedChat(team, email, projectId, question)
  const result = await withTools(team, userId, projectId, turn, act)
  await finishWith(turn.chatId, 'Done.', {})
  return result
}

/** The same for the question that `email` just sent in the panel of their `page`; then the answer ends with `text`, and the page hears of it. */
export async function asAgentInPanel<T>(team: SpecsTeam, email: string, userId: string, projectId: string, text: string, act: Act<T>, page: Page = team.people[email]!.page): Promise<T> {
  const client = clientOf(team, team.people[email]!)
  let turn: { chatId: string; messageId: string } | null = null
  await expect.poll(async () => {
    const { items } = await client.call('specs.agentChats.list', { params: { orgId: team.orgId, projectId } })
    for (const chat of items) {
      const { messages } = await client.call('specs.agentChats.get', { params: { orgId: team.orgId, chatId: chat.id } })
      const answer = messages.find(isToAnswer)
      if (answer) turn = { chatId: chat.id, messageId: answer.id }
      if (turn) break
    }
    return turn !== null
  }, { timeout: 20_000 }).toBe(true)
  const result = await withTools(team, userId, projectId, turn!, act)
  await finishWith(turn!.chatId, text, {})
  // an answer that ended for want of a runner has ended on the page too: it is read again there, as it is now
  const ended = page.getByText(en('specs.agent.errors.runnerUnavailable')).or(page.getByText(en('specs.agent.chat.work.end.failed'))).filter({ visible: true }).first()
  await expect(page.getByText(text).filter({ visible: true }).first().or(ended)).toBeVisible({ timeout: 20_000 })
  if (await ended.isVisible()) {
    await page.reload()
    await page.locator(`[data-chat-tab="${turn!.chatId}"] button[data-chat-tab-open]`).filter({ visible: true }).click({ timeout: 30_000 })
    await expect(page.getByText(text).filter({ visible: true }).first()).toBeVisible({ timeout: 30_000 })
  }
  return result
}

async function withTools<T>(team: SpecsTeam, userId: string, projectId: string, turn: { chatId: string; messageId: string }, act: Act<T>): Promise<T> {
  const client = await turnClient(await turnToken({ userId, orgId: team.orgId, projectId, ...turn }))
  try {
    return await act((name, args) => callTool(client, name, args))
  } finally {
    await client.close()
  }
}
