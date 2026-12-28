/**
 * What the agent of a chat does with its tools, without a runner and without a model: the test makes the calls of one answer through the Specs
 * MCP server with the token that an answer gets.
 */
import { finishWith } from './chat-turns.ts'
import { clientOf, expect, type SpecsTeam } from './specs-fixtures.ts'
import { askedChat, callTool, turnClient, turnToken, type ToolAnswer } from './turn-tools.ts'

type Act<T> = (tool: (name: string, args: Record<string, unknown>) => Promise<ToolAnswer>) => Promise<T>

/** What the agent of `email`'s chat does with its tools for one question. */
export async function asAgent<T>(team: SpecsTeam, email: string, userId: string, projectId: string, question: string, act: Act<T>): Promise<T> {
  const turn = await askedChat(team, email, projectId, question)
  const result = await withTools(team, userId, projectId, turn, act)
  await finishWith(turn.chatId, 'Done.', {})
  return result
}

/** The same for the question that `email` just sent in the panel of their page; then the answer ends with `text`, and the page hears of it. */
export async function asAgentInPanel<T>(team: SpecsTeam, email: string, userId: string, projectId: string, text: string, act: Act<T>): Promise<T> {
  const client = clientOf(team, team.people[email]!)
  let turn: { chatId: string; messageId: string } | null = null
  await expect.poll(async () => {
    const { items } = await client.call('specs.agentChats.list', { params: { orgId: team.orgId, projectId } })
    for (const chat of items) {
      const { messages } = await client.call('specs.agentChats.get', { params: { orgId: team.orgId, chatId: chat.id } })
      const answer = messages.find((m) => m.role === 'agent' && m.status === 'streaming')
      if (answer) turn = { chatId: chat.id, messageId: answer.id }
      if (turn) break
    }
    return turn !== null
  }, { timeout: 20_000 }).toBe(true)
  const result = await withTools(team, userId, projectId, turn!, act)
  await finishWith(turn!.chatId, text, {})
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
