/**
 * LIV-5: which documents the agent writes at this moment, from the steps of its answer (LIV-2). A change is written in a moment and
 * the next one follows, so a document counts as being written until the agent, or the helper that wrote it, begins something else.
 */
import type { AgentChatMessage, AgentChatStep, AgentChatStepTarget } from '@nexgile/platform-client'
import type { AnswerSteps } from './progress'

export type WrittenDocument = Extract<AgentChatStepTarget, { kind: 'document' }>

type Step = Pick<AgentChatStep, 'position' | 'kind' | 'state' | 'target' | 'helper'>

const written = (step: Step) => (step.kind === 'write' && step.state !== 'failed' && step.target?.kind === 'document' ? step.target : null)

export function writtenNow(steps: readonly Step[]): WrittenDocument[] {
  const last = new Map<string, Step>()
  for (const step of steps) if ((last.get(step.helper ?? '')?.position ?? 0) < step.position) last.set(step.helper ?? '', step)
  const found = new Map<string, WrittenDocument>()
  for (const step of [...steps.filter((s) => s.state === 'running'), ...last.values()]) {
    const document = written(step)
    if (document && !found.has(document.id)) found.set(document.id, document)
  }
  return [...found.values()]
}

/** Of the chat's answers: what is written now, and how many changes were written, so that the box reads them at once. */
export function writtenOf(messages: ReadonlyArray<Pick<AgentChatMessage, 'id' | 'status'>>, steps: Readonly<Record<string, AnswerSteps>> | undefined): { now: WrittenDocument[]; count: number } {
  const streaming = messages.findLast((m) => m.status === 'streaming')
  const items = streaming ? (steps?.[streaming.id]?.items ?? []) : []
  return { now: writtenNow(items), count: items.filter((s) => written(s) && s.state === 'done').length }
}
