/**
 * One tool call of an answer (RTM-4). It goes to the gateway and nowhere else, and its result is saved as a durable
 * step. When the gateway waits for a person, the run waits in the engine.
 */

import {
  type ActionGateway,
  type ActionRequest,
  type ActionResult,
  approvalSignal,
  type DurableContext,
  type Json,
} from '../contracts/index.ts'
import { markAsData, shorten } from './data-text.ts'
import { TOOL_OPTIONS } from './steps.ts'

/** How often one call may go to a person, for example when the data changed after each approval. */
const MOST_APPROVALS = 5

/** What the model is told, and what the step needs to know about it. */
export type ToolOutcome =
  | { kind: 'told'; text: string; isError: boolean; receipt: string | null; ms: number }
  | { kind: 'unknown'; attemptId: string; ms: number }

type SavedAct = ToolOutcome | { kind: 'waiting'; approvalId: string; ms: number }

export interface ToolStepInput {
  ctx: DurableContext
  gateway: ActionGateway
  /** `requestKey` is also the key of the durable step. */
  request: ActionRequest
  /** When the time of the run is over: a person is not waited for any longer. */
  until?: Date | null
}

export async function callTool({ ctx, gateway, request, until }: ToolStepInput): Promise<ToolOutcome> {
  let asked = request
  let ms = 0
  for (let round = 0; round <= MOST_APPROVALS; round++) {
    const saved = await act(ctx, gateway, asked, round)
    ms += saved.ms
    if (saved.kind !== 'waiting') return { ...saved, ms }
    // What the person decided is read by the gateway and not taken from the signal: only the gateway may allow.
    const decided = await ctx.waitFor(approvalSignal(saved.approvalId), until ? { until } : {})
    if (decided.kind === 'deadline') return { kind: 'told', text: 'The time of the run was over before a person decided. Nothing happened.', isError: true, receipt: null, ms }
    asked = { ...request, approvalId: saved.approvalId }
  }
  const text = `Refused (approval_refused): people were asked ${MOST_APPROVALS} times and it could still not start.`
  return { kind: 'told', text, isError: true, receipt: null, ms }
}

async function act(ctx: DurableContext, gateway: ActionGateway, request: ActionRequest, round: number): Promise<SavedAct> {
  const saved = await ctx.step(
    round === 0 ? request.requestKey : `${request.requestKey}/approval-${round}`,
    async (_attempt, signal): Promise<Json> => {
      const started = performance.now()
      const result = await gateway.act(request, signal)
      const ms = Math.round(performance.now() - started)
      if (result.kind === 'unknown' || result.kind === 'waiting') return { ...result, ms }
      const receipt = result.kind === 'done' ? result.receipt : null
      return { kind: 'told', text: tell(result, request), isError: result.kind !== 'done', receipt, ms }
    },
    TOOL_OPTIONS,
  )
  return saved as SavedAct
}

/** The result as the model reads it. Whatever a business system wrote is marked as data. */
function tell(result: Exclude<ActionResult, { kind: 'unknown' | 'waiting' }>, request: ActionRequest): string {
  const source = `${request.tool.kind} ${request.tool.id}`
  switch (result.kind) {
    case 'done': {
      const text = typeof result.output === 'string' ? result.output : JSON.stringify(result.output, null, 2)
      const keptAs = `${request.tool.kind === 'read' ? 'observation' : 'receipt'} ${result.receipt}`
      return markAsData(source, shorten(text, `The full text is kept as ${keptAs}.`).text)
    }
    case 'refused':
      return `Refused (${result.code}): ${result.message}\nNothing happened.`
    case 'failed':
      return `Failed (${result.code}). Nothing happened. What the system said:\n${markAsData(source, shorten(result.message).text)}`
  }
}
