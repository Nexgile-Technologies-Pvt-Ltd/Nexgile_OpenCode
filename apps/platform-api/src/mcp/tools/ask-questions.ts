/**
 * GRN-2: `ask_questions`, the Questions card of an Ask the agent turn. The agent asks the person reading the chat for
 * decisions: up to 8 questions, each multiple choice (2 to 6 options, at most one recommended, a box for another
 * answer if it wants) or answered in the person's own words. The card is stored on the turn's streaming answer
 * (`spec_agent_chat_messages.questions`), once per answer; the runner ends the turn when the call succeeded
 * (server-core's spec-agent-chat.ts), and the answer keeps the card only when it ends `done`. The person's answers come
 * as their next message (service.ts `sendMessage`).
 *
 * It answers `forbidden` for any caller but a person's chat turn (it is not even listed then: `chatOnly`, and an
 * automation's run lists only the tools it allows): nobody reads an automation's chat to answer, so an automation's
 * agent leaves its questions as comments (automations/agent-prompt.ts). With the kill switch `specs.agent_questions`
 * off it is not listed (a call answers `forbidden`; `feature_disabled` when the switch went off between the list and the
 * call). It needs no `specs:write`: it changes nothing of the project.
 */
import type { AgentChatQuestion } from '@nexgile/platform-client'
import { questionsCardOf } from '../../specs/agent-chat/questions.ts'
import { readMessage } from '../../specs/agent-chat/store.ts'
import { agentTurnOf } from '../agent-turn.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool } from './define.ts'
import { inOrg, noteScope, organisationsOf } from './lookup.ts'
import { askInStudio } from './studio.ts'

const ENDED = 'This answer has ended; nothing more can be asked from it.'

export const askQuestionsTool = defineSpecsTool('ask_questions', async (deps, input, ctx) => {
  // STU-3: an answer of Studio's assistant asks on a card of its own chat
  if (ctx.studioTurn) return askInStudio(deps, input, ctx)
  const turn = agentTurnOf(ctx)
  if (!turn || turn.automation) throw new McpToolFailure('forbidden', 'Only an answer in a person\'s Ask the agent chat can ask questions. Put your questions in your answer instead.')
  if (!deps.app.flags.isEnabled('specs.agent_questions', { orgId: turn.orgId, userId: ctx.principal.userId })) {
    throw new McpToolFailure('feature_disabled', 'Questions cards are turned off for this organisation. Ask your questions at the end of your answer instead.')
  }
  const made = questionsCardOf(input)
  if ('problem' in made) throw new McpToolFailure('invalid_input', `${made.problem} Fix it and call ask_questions again.`)
  const org = (await organisationsOf(deps, ctx)).find((o) => o.id === turn.orgId)
  if (!org) throw new McpToolFailure('forbidden', ENDED)
  const projectId = await inOrg(deps, ctx, org, 'ask_questions', async (tx) => {
    const message = await readMessage(tx, turn.messageId, { lock: true })
    if (!message || message.role !== 'agent' || message.status !== 'streaming' || message.chatId !== turn.chatId) throw new McpToolFailure('forbidden', ENDED)
    if (message.questions) throw new McpToolFailure('forbidden', 'You asked your questions in this answer already: a turn asks once. Stop here and wait for the person\'s answers.')
    const [chat] = await tx.named('mcp.ask_questions.chat')<{ projectId: string }>`
      select project_id as "projectId" from spec_agent_chats where id = ${turn.chatId} and org_id = ${tx.orgId} and deleted_at is null`
    if (!chat) throw new McpToolFailure('forbidden', ENDED)
    const card: AgentChatQuestion[] = made.card
    await tx.named('mcp.ask_questions.store')`
      update spec_agent_chat_messages set questions = ${JSON.stringify(card)}::text::jsonb where id = ${message.id} and org_id = ${tx.orgId}`
    return chat.projectId
  })
  noteScope(ctx, org, projectId)
  const n = made.card.length
  return {
    result: { asked: n },
    text: `The person sees your ${n === 1 ? 'question' : `${n} questions`} in a card under your answer. Your turn ends now: write nothing more. Their answers, a note or a skip come as their next message.`,
  }
})
