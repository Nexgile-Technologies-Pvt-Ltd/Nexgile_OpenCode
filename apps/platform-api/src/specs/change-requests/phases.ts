/**
 * SCP-3: which phases of a spec a change opens again. Pure, and apart from the effect so that the approvals can use it.
 */
import type { SpecPhase } from '@nexgile/platform-client'
import { flowPhases, isGatedFlow, type SpecWorkflowState } from '@nexgile/spec-model/flows'

/** The phase a document belongs to: an API contract is approved with the Design (DSI-1). */
export const phaseOfKind = (kind: string): SpecPhase | null => (kind === 'contract' ? 'design' : kind === 'requirements' || kind === 'bugfix' || kind === 'design' || kind === 'tasks' ? kind : null)

type Workflow = Pick<SpecWorkflowState, 'flow' | 'approvals'>

/** The phases a change of documents of these kinds concerns: the earliest one's and every later one, in the spec's order. */
export function phasesOfChange(workflow: Workflow, kinds: readonly string[]): SpecPhase[] {
  if (!isGatedFlow(workflow.flow)) return []
  const phases = flowPhases(workflow.flow) as SpecPhase[]
  const first = Math.min(...kinds.map((k) => phases.indexOf(phaseOfKind(k)!)).filter((i) => i >= 0))
  return Number.isFinite(first) ? phases.slice(first) : []
}

/** Those of them that are approved, and so have to be opened again. */
export const phasesToReopen = (workflow: Workflow, kinds: readonly string[]): SpecPhase[] => phasesOfChange(workflow, kinds).filter((p) => workflow.approvals[p] !== undefined)
