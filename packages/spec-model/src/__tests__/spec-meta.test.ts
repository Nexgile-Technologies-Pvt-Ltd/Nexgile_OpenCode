import { describe, expect, it } from 'bun:test';
import { SPEC_FLOWS, createWorkflowState, parseWorkflowState } from '../flows.ts';
import { specFlowFromMeta, specMetaFromWorkflowState } from '../spec-meta.ts';
import { specMetaSchema } from '../grammar/index.ts';

describe('workflow.json and spec.json', () => {
  it('maps every flow to a SpecMeta and back to the same flow', () => {
    for (const flow of SPEC_FLOWS) {
      const state = createWorkflowState(flow, { now: '2026-11-29T00:00:00.000Z' });
      const meta = specMetaFromWorkflowState(state);
      expect(specMetaSchema.parse(meta)).toEqual(meta);
      expect(meta.createdAt).toBe('2026-11-29T00:00:00.000Z');
      expect(specFlowFromMeta(meta)).toBe(flow);
    }
  });

  it('records a bugfix as type bugfix with the requirements-first workflow, as the agent does', () => {
    expect(specMetaFromWorkflowState(createWorkflowState('bugfix', { now: 'x' }))).toEqual({ version: 1, type: 'bugfix', workflow: 'requirements-first', createdAt: 'x' });
    expect(specMetaFromWorkflowState(createWorkflowState('quick', { now: 'x' }))).toEqual({ version: 1, type: 'feature', workflow: 'quick', createdAt: 'x' });
    expect(specMetaFromWorkflowState(createWorkflowState('design-first', { now: 'x' }))).toEqual({ version: 1, type: 'feature', workflow: 'design-first', createdAt: 'x' });
  });

  it('reads every combination the agent can write', () => {
    expect(specFlowFromMeta({ type: 'feature', workflow: 'requirements-first' })).toBe('requirements-first');
    expect(specFlowFromMeta({ type: 'feature', workflow: 'design-first' })).toBe('design-first');
    expect(specFlowFromMeta({ type: 'feature', workflow: 'quick' })).toBe('quick');
    expect(specFlowFromMeta({ type: 'bugfix', workflow: 'requirements-first' })).toBe('bugfix');
    expect(specFlowFromMeta({ type: 'bugfix', workflow: 'design-first' })).toBe('bugfix');
    // A quick spec is quick whatever its type says
    expect(specFlowFromMeta({ type: 'bugfix', workflow: 'quick' })).toBe('quick');
  });

  it('maps a workflow.json written by the current app (with approvals, session and design level)', () => {
    const stored = parseWorkflowState({
      version: 1, flow: 'design-first', designLevel: 'low-level', sessionId: 's1',
      approvals: { design: { approvedAt: '2026-11-01T00:00:00.000Z' } },
      createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z',
    });
    expect(stored).not.toBeNull();
    expect(specMetaFromWorkflowState(stored!)).toEqual({ version: 1, type: 'feature', workflow: 'design-first', createdAt: '2026-10-01T00:00:00.000Z' });
  });
});
