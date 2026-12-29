/**
 * The phase text of a spec in the project's spec list (SPC-16 step 7): what `describeWorkflow`
 * (`@nexgile/spec-model/flows`, English only) says, built from the stored workflow with `currentPhase` and translated
 * keys: "Waiting for requirements.md approval" (`specs.project.phaseWaiting`), every phase approved
 * (`specs.project.allApproved`), or a Quick spec's no approval steps (`specs.project.noGates`). The flow and design
 * level labels reuse the desktop's words (`specs.flow.*`, `specs.designLevel.*`, FND-08's `SHARED_SPECS_KEYS`).
 */
import type { Spec } from '@nexgile/platform-client'
import { currentPhase, flowPhases, isGatedFlow, type SpecWorkflowState } from '@nexgile/spec-model/flows'
import { SPEC_DOC_FILE_NAMES, type SpecDocKind } from '@nexgile/spec-model/types'

export interface Words {
  key: string
  values?: Record<string, string | number>
}

/** The phase filter's values: a document waiting for approval, all approved, or no gates. */
export type PhaseFilter = SpecDocKind | 'allApproved' | 'noGates'

export const FLOW_KEYS = {
  'requirements-first': 'specs.flow.requirementsFirst',
  'design-first': 'specs.flow.designFirst',
  bugfix: 'specs.flow.bugfix',
  quick: 'specs.flow.quick',
} as const satisfies Record<Spec['workflow']['flow'], string>

export const DESIGN_LEVEL_KEYS = {
  'high-level': 'specs.designLevel.highLevel',
  'low-level': 'specs.designLevel.lowLevel',
} as const

export const TYPE_KEYS = {
  feature: 'specs.type.feature',
  bugfix: 'specs.type.bugfix',
} as const satisfies Record<Spec['type'], string>

/** The documents as people call them: the steps of a spec's header. */
export const DOCUMENT_NAME_KEYS = {
  requirements: 'specs.approvals.document.requirements',
  bugfix: 'specs.approvals.document.bugfix',
  design: 'specs.approvals.document.design',
  tasks: 'specs.approvals.document.tasks',
} as const satisfies Record<SpecDocKind, string>

/** What a sentence calls a document of a spec. On the new screens it is the name on its tab (`hooks/useDocumentNames.ts`). */
export type DocumentName = (kind: SpecDocKind) => string
export const documentFileName: DocumentName = (kind) => SPEC_DOC_FILE_NAMES[kind]

/** The workflow as `@nexgile/spec-model` reads it (the API's has the same fields). */
export function workflowState(spec: Pick<Spec, 'workflow'>): SpecWorkflowState {
  return spec.workflow as SpecWorkflowState
}

/** Where the spec stands: the phase filter's value. */
export function phaseOf(spec: Pick<Spec, 'workflow'>): PhaseFilter {
  const state = workflowState(spec)
  if (!isGatedFlow(state.flow)) return 'noGates'
  return currentPhase(state) ?? 'allApproved'
}

/** The phase's words: "Waiting for requirements.md approval", "All documents approved", "No approval steps". */
export function phaseWords(spec: Pick<Spec, 'workflow'>, documentName: DocumentName = documentFileName): Words {
  return phaseFilterWords(phaseOf(spec), documentName)
}

/** The flow's words, with the design level for Design-First ("Design-First (High-Level Design)"). */
export function flowWords(spec: Pick<Spec, 'workflow'>): { flow: string; designLevel: string | null } {
  const state = workflowState(spec)
  return {
    flow: FLOW_KEYS[state.flow],
    designLevel: state.flow === 'design-first' && state.designLevel ? DESIGN_LEVEL_KEYS[state.designLevel] : null,
  }
}

/** Every phase that the filter can be set to, in workflow order. */
export const PHASE_FILTERS: readonly PhaseFilter[] = [...new Set<PhaseFilter>([...flowPhases('requirements-first'), ...flowPhases('bugfix'), ...flowPhases('design-first')]), 'allApproved', 'noGates']

/** The phase filter's choices for the specs shown: every phase some spec is in, and the one that is chosen, which a link can name after its last spec went on. */
export function phaseChoices(specs: readonly Pick<Spec, 'workflow'>[], chosen?: string): PhaseFilter[] {
  const seen = new Set(specs.map(phaseOf))
  return PHASE_FILTERS.filter(choice => seen.has(choice) || choice === chosen)
}

/** A choice of the phase filter, in the words that the list says beside each spec (`phaseWords`). */
export function phaseFilterWords(choice: PhaseFilter, documentName: DocumentName = documentFileName): Words {
  if (choice === 'noGates') return { key: 'specs.project.noGates' }
  if (choice === 'allApproved') return { key: 'specs.project.allApproved' }
  return { key: 'specs.project.phaseWaiting', values: { file: documentName(choice) } }
}
