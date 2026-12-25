/** A model that plays Studio's assistant (STU-3): what it does and says is written by the test, and all that it does goes through the real tools. */
import { lastMessageRole, lastUserText, offeredToolName, toolResultTexts, type FakeResponder, type FakeToolCall, type FakeTurn } from '../../../../electron/e2e/support/fake-llm-server.ts'

/** One turn: a call of a tool by its short name, or the last words. */
export type AssistantTurn = FakeTurn & { call?: FakeToolCall }
/** Written before, or made out of what the tools have said so far in this conversation. */
export type AssistantStep = AssistantTurn | ((read: readonly string[]) => AssistantTurn)

/**
 * `steps`: by a word of the person's last message what the model does, one turn after the other. `reader` answers the questions about a
 * piece of a document.
 */
export function assistant(steps: Record<string, AssistantStep[]>, reader?: (text: string) => FakeTurn): FakeResponder {
  return (body) => {
    // A document is read by sessions without a tool, before the answer begins
    const [, piece] = lastUserText(body).split('# What you read')
    if (reader && piece !== undefined) return reader(piece)
    if (!offeredToolName(body, /propose_package_change$/)) return undefined
    const said = lastUserText(body)
    const step = Object.entries(steps).findLast(([word]) => said.includes(word))?.[1]
    if (!step) return { content: 'I did not understand that.' }
    // How far this answer is: the results of tools since the person wrote
    const messages = (body as { messages: { role: string }[] }).messages
    const done = lastMessageRole(body) === 'user' ? 0 : messages.slice(messages.findLastIndex(({ role }) => role === 'user')).filter(({ role }) => role === 'tool').length
    const next = step[Math.min(done, step.length - 1)]!
    const { call, ...turn } = typeof next === 'function' ? next(toolResultTexts(body)) : next
    return call ? { ...turn, toolCalls: [{ ...call, name: offeredToolName(body, new RegExp(`${call.name}$`)) ?? call.name }] } : turn
  }
}

export const propose = (summary: string, files: { path: string; content: string }[], more: object = {}): { call: FakeToolCall } => ({ call: { name: 'propose_package_change', arguments: { summary, files, ...more } } })
