/**
 * An agent of a runner whose model does what the test wrote: one step for each of the model's requests, with the names under which the
 * runner offered the tools.
 */
import { lastUserText, offeredToolName, type FakeTurn } from '../../../../electron/e2e/support/fake-llm-server.ts'
import type { StartScriptedModel } from '../../support/fixtures.ts'

export type Call = [tool: string, args: Record<string, unknown>]
export interface Step {
  text?: string
  calls?: Call[]
  turn?: Omit<FakeTurn, 'content' | 'toolCalls'>
}

/** How many of its steps with tool calls the model did since the person's last words. */
function stepOf(body: unknown): number {
  const messages = (body as { messages?: Array<{ role?: string; tool_calls?: unknown[] }> })?.messages ?? []
  return messages.slice(messages.map((m) => m?.role).lastIndexOf('user') + 1).filter((m) => m?.role === 'assistant' && (m.tool_calls?.length ?? 0) > 0).length
}

/** A model that does `script.turn`, one step for each of its requests; `seen` holds what it was asked and offered. `others` answers for the other agents that work with the same model, first. */
export async function agentThat(scriptedModel: StartScriptedModel, others?: (body: unknown) => FakeTurn | undefined) {
  const script: { turn: Step[]; seen: string[]; offered: Set<string> } = { turn: [], seen: [], offered: new Set() }
  const model = await scriptedModel((body) => {
    const other = others?.(body)
    if (other) return other
    const tools = (body as { tools?: Array<{ function?: { name?: string } }> })?.tools ?? []
    // the name of a chat is asked for without tools
    if (tools.length === 0) return undefined
    for (const tool of tools) script.offered.add(tool.function?.name ?? '')
    if (stepOf(body) === 0) script.seen.push(lastUserText(body))
    const step = script.turn[stepOf(body)]
    if (!step) return { content: 'Done.' }
    const calls = (step.calls ?? []).map(([tool, args]) => ({ tool, name: offeredToolName(body, new RegExp(`__${tool}$`)), arguments: args }))
    const missing = calls.filter((one) => !one.name).map((one) => one.tool)
    if (missing.length > 0) return { content: `Not offered: ${missing.join(', ')}` }
    return { ...step.turn, ...(step.text ? { content: step.text } : {}), ...(calls.length > 0 ? { toolCalls: calls.map((one) => ({ name: one.name!, arguments: one.arguments })) } : {}) }
  }, { reply: 'ok' })
  return { model, script }
}
