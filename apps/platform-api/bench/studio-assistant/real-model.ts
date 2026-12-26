/**
 * Lets a real model play the assistant in the test world (STU-3). It does what the runner does for an answer: the model gets the prompt that
 * the service wrote and the tools of `/mcp` with the token of the answer, calls them until it is done, and keeps the conversation of a chat
 * for the next message. What is different is the program around the model, not the prompt, the tools or the service.
 */
import type { JsonObject, ModelAnswer, ModelClient, ModelMessage, ModelTool, ModelToolCall } from '@nexgile/agent-runtime/contracts'
import type { AssistantWorld, ModelTurn } from '../../src/studio/assistant/__tests__/assistant-world.ts'

/** Answers of the model in one answer of the assistant. Five proposals with what is read before them stay far below. */
const MOST_CALLS = 40
/** A whole package goes into one call. */
const MOST_OUTPUT_TOKENS = 32_000

export interface Used {
  /** Answers of the model. */
  calls: number
  inputTokens: number
  outputTokens: number
  /** In US dollars. */
  costUsd: number
  /** Nobody set a price for the model, so the cost says nothing. */
  isPriceUnknown: boolean
  /** The versions that the vendor named. */
  models: string[]
}

export interface RealModel {
  /** Give it to the world as its model. */
  play(turn: ModelTurn): Promise<void>
  used: Used
  /** Resolves when the model is through with this answer. */
  finished(answerId: string): Promise<void>
  /** Why the model gave up on an answer, in the words of the model client. */
  problems: Map<string, string>
  /** By the answer: each proposal with what the service said to it. */
  proposals: Map<string, Proposal[]>
}

/** The files as the model wrote them, and the findings that it read. */
export interface Proposal {
  input: unknown
  text: string
}

export interface RealModelOptions {
  world: Pick<AssistantWorld, 'client' | 'stopped'>
  model: ModelClient
  /** Which model of the settings: its area and its role. */
  areaId: string
  role: string
}

export function realModel({ world, model, areaId, role }: RealModelOptions): RealModel {
  const chats = new Map<string, ModelMessage[]>()
  const ends = new Map<string, PromiseWithResolvers<void>>()
  const problems = new Map<string, string>()
  const proposals = new Map<string, Proposal[]>()
  const used: Used = { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, isPriceUnknown: false, models: [] }
  let tools: Promise<ModelTool[]> | undefined
  const endOf = (id: string) => {
    const end = ends.get(id) ?? Promise.withResolvers<void>()
    ends.set(id, end)
    return end
  }

  /** The same for every answer. Asked by a client of its own: one that has read the list checks the results against it. */
  async function toolsOf(turn: ModelTurn): Promise<ModelTool[]> {
    const list = await (await world.client(turn.req.mcp!.token)).listTools()
    return list.tools.map(({ name, description = '', inputSchema }) => ({ name, description, input: inputSchema as JsonObject }))
  }

  async function play(turn: ModelTurn): Promise<void> {
    try {
      await answer(turn)
    } catch (error) {
      problems.set(turn.req.messageId, error instanceof Error ? error.message : String(error))
      turn.push({ kind: 'error', error: 'turn_failed' })
    } finally {
      endOf(turn.req.messageId).resolve()
    }
  }

  async function answer(turn: ModelTurn): Promise<void> {
    const { chatId, messageId, prompt, followUp, maxCostUsd } = turn.req
    const messages = chats.get(chatId) ?? []
    messages.push({ role: 'user', text: messages.length === 0 ? prompt : followUp })
    chats.set(chatId, messages)
    const mine = { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, toolCalls: 0, model: undefined as string | undefined }
    const usage = () => ({ inputTokens: mine.inputTokens, outputTokens: mine.outputTokens, costUsd: mine.costUsd, toolCalls: mine.toolCalls, ...(mine.model && { model: mine.model }) })
    const give = (error: 'turn_failed' | 'cost_limit' | 'context_full', why: string) => {
      problems.set(messageId, why)
      turn.push({ kind: 'error', error, usage: usage() })
    }
    const texts: string[] = []

    while (!world.stopped.includes(messageId)) {
      if (mine.calls >= MOST_CALLS) return give('turn_failed', `The model was not through after ${MOST_CALLS} answers.`)
      const said = await model.call({ areaId, role, releaseDigest: '', instructions: '', messages, tools: await (tools ??= toolsOf(turn)), maxOutputTokens: MOST_OUTPUT_TOKENS })
      mine.calls++
      count(said, mine)
      if (said.kind === 'failed') return give(said.code === 'too_long' ? 'context_full' : 'turn_failed', `${said.code}: ${said.message}`)
      messages.push(said.message)
      if (said.message.text.trim()) texts.push(said.message.text.trim())
      const { toolCalls } = said.message
      if (toolCalls.length === 0) {
        if (said.ended === 'length') return give('turn_failed', `The answer was longer than ${MOST_OUTPUT_TOKENS} tokens.`)
        return turn.done(texts.join('\n\n'), { usage: usage() })
      }
      let hasAsked = false
      for (const call of toolCalls) {
        // the runner ends the answer when the person was asked
        const result: ToolResult = hasAsked ? { text: 'Your answer has ended with the questions.', isError: true } : said.ended === 'length' ? { text: 'Your answer was too long and was cut, so this call was not made. Do less at once.', isError: true } : await callTool(turn, call)
        mine.toolCalls++
        messages.push({ role: 'tool', callId: call.callId, name: call.name, ...result })
        if (call.name === 'propose_package_change') proposals.set(messageId, [...(proposals.get(messageId) ?? []), { input: call.input, text: result.text }])
        hasAsked ||= call.name === 'ask_questions' && !result.isError
      }
      if (hasAsked) return turn.done(texts.join('\n\n') || 'I have some questions first.', { usage: usage() })
      if (mine.costUsd >= maxCostUsd) return give('cost_limit', `The answer cost ${mine.costUsd.toFixed(2)} US dollars.`)
    }
  }

  function count(said: ModelAnswer, mine: { inputTokens: number; outputTokens: number; costUsd: number; model: string | undefined }): void {
    used.calls++
    const name = said.model && (said.model.version ?? said.model.model)
    if (name && !used.models.includes(name)) used.models.push(name)
    mine.model = name ?? mine.model
    if (said.costUsd === null) used.isPriceUnknown = true
    for (const one of [used, mine]) {
      one.inputTokens += said.usage ? said.usage.input + said.usage.cacheRead + said.usage.cacheWrite : 0
      one.outputTokens += said.usage?.output ?? 0
      one.costUsd += Number(said.costUsd ?? 0)
    }
  }

  return { play, used, problems, proposals, finished: (id) => endOf(id).promise }
}

type ToolResult = Pick<Extract<ModelMessage, { role: 'tool' }>, 'text' | 'isError'>

async function callTool(turn: ModelTurn, { name, input, inputProblem }: ModelToolCall): Promise<ToolResult> {
  if (inputProblem !== undefined) return { text: `The call was not made: ${inputProblem}`, isError: true }
  try {
    const { text, isError } = await turn.call(name, input)
    return { text, isError }
  } catch (error) {
    // such as a tool that there is not
    return { text: error instanceof Error ? error.message : String(error), isError: true }
  }
}
