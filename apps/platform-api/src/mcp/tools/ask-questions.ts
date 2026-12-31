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
 *
 * DPH-8: `taken` shows what the agent took from pictures and notes, before it writes (specs/taken): a list for each picture, page and
 * file with a line for each part or fact. The person strikes lines and adds others with their answers. It is refused where a picture, a
 * file or its words are not there, where the model cannot look at pictures, and where something unclear is not asked about.
 *
 * EAS-2: while Specs in full depth is on (`specs.full_depth`) the agent asks one question at a time: its card keeps what the question is about,
 * why it is asked and what speaks for and against each answer, and the tool refuses the card after `QUESTIONS_IN_A_ROW` of them in a row
 * before the agent has written anything (`limit_reached`), and any card in the answer to "Enough, write now" (`forbidden`). The first
 * question of a chat waits until the agent has searched what it did not read of Knowledge (agent-chat/not-looked-at.ts; `invalid_input`).
 */
import { QUESTIONS_IN_A_ROW, type AgentChatQuestion } from '@nexgile/platform-client'
import { lookFirst, notLookedAt } from '../../specs/agent-chat/not-looked-at.ts'
import { askedInARow, hasWrittenSoFar, questionsCardOf } from '../../specs/agent-chat/questions.ts'
import { sightOfTurn } from '../../specs/agent-chat/sight.ts'
import { readMessage, readMessages } from '../../specs/agent-chat/store.ts'
import { fullDepthOn } from '../../specs/full-depth.ts'
import { cardOf, type StoredList } from '../../specs/taken/lists.ts'
import { framesOfLists, lookUpLists, withFrameBoxes } from '../../specs/taken/look-up.ts'
import { cardContext, cardsOf } from '../../specs/taken/store.ts'
import { agentTurnOf } from '../agent-turn.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool } from './define.ts'
import { inOrg, noteScope, organisationsOf } from './lookup.ts'
import { framesToolOn } from './read-frames.ts'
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
  const refuse = (problem: string) => new McpToolFailure('invalid_input', `${problem} Fix it and call ask_questions again.`)
  const oneByOne = fullDepthOn(deps.app.flags, turn.orgId, ctx.principal.userId)
  const made = questionsCardOf(input, { oneByOne })
  if ('problem' in made) throw refuse(made.problem)
  const wanted = input.taken ?? []
  if (wanted.length > 0 && !oneByOne) throw new McpToolFailure('feature_disabled', 'taken: lists of what you took are turned off for this organisation. Say in your answer what you took.')
  const org = (await organisationsOf(deps, ctx)).find((o) => o.id === turn.orgId)
  if (!org) throw new McpToolFailure('forbidden', ENDED)
  const project = await inOrg(deps, ctx, org, 'ask_questions', async (tx) => {
    const [chat] = await tx.named('mcp.ask_questions.chat')<{ projectId: string }>`
      select project_id as "projectId" from spec_agent_chats where id = ${turn.chatId} and org_id = ${tx.orgId} and deleted_at is null`
    if (!chat) throw new McpToolFailure('forbidden', ENDED)
    return chat
  })
  const { projectId } = project
  // Figma is asked for the frames before the transaction that stores
  const frames = wanted.length > 0 ? await framesOfLists(deps.app, turn.orgId, projectId, wanted, framesToolOn(deps, ctx, turn.orgId)) : new Map()
  if ('problem' in frames) throw refuse(frames.problem)
  const lists = await inOrg(deps, ctx, org, 'ask_questions', async (tx): Promise<StoredList[] | null> => {
    const message = await readMessage(tx, turn.messageId, { lock: true })
    if (!message || message.role !== 'agent' || message.status !== 'streaming' || message.chatId !== turn.chatId) throw new McpToolFailure('forbidden', ENDED)
    if (message.questions || message.taken) throw new McpToolFailure('forbidden', 'You asked your questions in this answer already: a turn asks once. Stop here and wait for the person\'s answers.')
    if (oneByOne) {
      const all = (await readMessages(tx, message.chatId)).filter((m) => m.id !== message.id)
      if (all.findLast((m) => m.role === 'person' && m.steeredInto === null && m.status === 'done')?.answers?.enough) {
        throw new McpToolFailure('forbidden', 'The person was asked enough. Ask nothing in this answer: write with what you have, mark what nobody decided, and end your answer with the questions that are still open.')
      }
      // what was taken from a picture is no question: the lists come once, before the agent writes. An answer that wrote may end with a card
      // about how to go on, which begins the next course
      if (wanted.length === 0 && (await askedInARow(tx, message.chatId, all)) >= QUESTIONS_IN_A_ROW && !(await hasWrittenSoFar(tx, message))) {
        throw new McpToolFailure('limit_reached', `You asked ${QUESTIONS_IN_A_ROW} questions in a row, which is the most. Go on with what you asked for, and mark what nobody decided. Once you have written something in this answer you may ask how to go on.`, { limit: QUESTIONS_IN_A_ROW })
      }
      // the first question of the chat; one about going on has no topic, and there is nothing to look up for it
      const mayLook = deps.app.flags.isEnabled('specs.knowledge', { orgId: turn.orgId, userId: ctx.principal.userId })
      if (mayLook && wanted.length === 0 && made.card.some((q) => q.topic) && !all.some((m) => m.questions)) {
        const left = await notLookedAt(tx, { messageId: message.id, projectId, userId: ctx.principal.userId })
        if (left) throw new McpToolFailure('invalid_input', lookFirst(left))
      }
    }
    let taken: StoredList[] | null = null
    if (wanted.length > 0) {
      const { sees } = await sightOfTurn(tx, { chatId: turn.chatId, messageId: turn.messageId, projectId, reader: turn.model })
      const named = withFrameBoxes(wanted, frames)
      const found = await lookUpLists(tx, { reader: { userId: ctx.principal.userId }, projectId, chatId: turn.chatId, sees }, named, frames)
      if ('problem' in found) throw refuse(found.problem)
      const all = cardOf(named, found.places, found.quotes, made.card.length, await cardContext(tx, projectId, await cardsOf(tx, turn.chatId), found.places.map((p) => p.same)))
      if ('problem' in all) throw refuse(all.problem)
      taken = all.card
    }
    const card: AgentChatQuestion[] = made.card
    await tx.named('mcp.ask_questions.store')`
      update spec_agent_chat_messages set questions = ${card.length > 0 ? JSON.stringify(card) : null}::text::jsonb, taken = ${taken ? JSON.stringify(taken) : null}::text::jsonb where id = ${message.id} and org_id = ${tx.orgId}`
    return taken
  })
  noteScope(ctx, org, projectId)
  const n = made.card.length
  const what = [
    ...(lists ? [`what you took (${lists.reduce((sum, l) => sum + l.lines.length, 0)} lines)`] : []),
    ...(n > 0 ? [n === 1 ? 'your question' : `your ${n} questions`] : []),
  ].join(' and ')
  const left = lists?.reduce((sum, l) => sum + l.leftOut, 0) ?? 0
  return {
    result: { asked: n, ...(lists ? { taken: lists.reduce((sum, l) => sum + l.lines.length, 0) } : {}) },
    text: `The person sees ${what} in a card under your answer.${left > 0 ? ` ${left} that they left out before ${left === 1 ? 'is' : 'are'} not in it.` : ''} Your turn ends now: write nothing more. Their answers, a note or a skip come as their next message.`,
  }
})
