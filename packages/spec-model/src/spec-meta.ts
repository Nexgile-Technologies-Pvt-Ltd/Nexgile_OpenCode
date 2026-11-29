/**
 * The mapping between this app's `workflow.json` (`SpecWorkflowState`, written by
 * `@nexgile/shared/specs`) and the Nexgile Coding Agent's `spec.json` (`SpecMeta`, read by the
 * grammar). `workflow.json` is the only metadata file this app writes and the exchange format of
 * repository export and import (SPC-13); `spec.json` is the agent's name, kept in the grammar for
 * parity. Moved from `packages/server-core/src/sessions/session-manager/spec-checkpoint.ts`
 * (`specMetaOf` without its file read, and `flowOf`) in FND-06.
 */

import type { SpecFlow, SpecWorkflowState } from './flows.ts';
import type { SpecMeta } from './grammar/index.ts';

/** The spec's workflow as the agent's spec.json records it, from this app's workflow.json. */
export function specMetaFromWorkflowState(state: SpecWorkflowState): SpecMeta {
  return {
    version: 1,
    type: state.flow === 'bugfix' ? 'bugfix' : 'feature',
    workflow: state.flow === 'bugfix' ? 'requirements-first' : state.flow,
    createdAt: state.createdAt,
  };
}

/** This app's flow for the agent's type and workflow. */
export function specFlowFromMeta(meta: Pick<SpecMeta, 'type' | 'workflow'>): SpecFlow {
  if (meta.workflow === 'quick') return 'quick';
  if (meta.type === 'bugfix') return 'bugfix';
  return meta.workflow;
}
