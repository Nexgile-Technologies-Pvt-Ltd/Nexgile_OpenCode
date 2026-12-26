import { describe, expect, it } from 'bun:test';
import {
  approvePhase,
  buildApprovalMessage,
  buildDesignTemplate,
  buildPhasePrompt,
  buildQuickSpecPrompt,
  canWritePhase,
  createWorkflowState,
  currentPhase,
  describeWorkflow,
  flowPhases,
  isApprovalReply,
  isApprovalWithChanges,
  parseWorkflowState,
  reopenPhase,
  SpecGateError,
} from '../flows.ts';

const T = '2026-11-09T00:00:00.000Z';

describe('flows', () => {
  it('orders phases per flow', () => {
    expect(flowPhases('requirements-first')).toEqual(['requirements', 'design', 'tasks']);
    expect(flowPhases('design-first')).toEqual(['design', 'requirements', 'tasks']);
    expect(flowPhases('bugfix')).toEqual(['bugfix', 'design', 'tasks']);
  });

  it('gates requirements-first: no design before requirements are approved', () => {
    let s = createWorkflowState('requirements-first', { now: T });
    expect(currentPhase(s)).toBe('requirements');
    expect(canWritePhase(s, 'requirements')).toBe(true);
    expect(canWritePhase(s, 'design')).toBe(false);
    expect(canWritePhase(s, 'tasks')).toBe(false);
    expect(() => approvePhase(s, 'design', T)).toThrow(SpecGateError);
    s = approvePhase(s, 'requirements', T);
    expect(currentPhase(s)).toBe('design');
    expect(canWritePhase(s, 'design')).toBe(true);
    expect(canWritePhase(s, 'requirements')).toBe(true); // revising an earlier document stays allowed
    expect(canWritePhase(s, 'tasks')).toBe(false);
    s = approvePhase(approvePhase(s, 'design', T), 'tasks', T);
    expect(currentPhase(s)).toBeNull();
    expect(canWritePhase(s, 'tasks')).toBe(true);
    expect(() => approvePhase(s, 'tasks', T)).toThrow('already approved');
    expect(describeWorkflow(s)).toBe('Requirements-First: all phases approved');
  });

  it('gates design-first with a design level', () => {
    const s = createWorkflowState('design-first', { now: T, designLevel: 'low-level' });
    expect(s.designLevel).toBe('low-level');
    expect(currentPhase(s)).toBe('design');
    expect(canWritePhase(s, 'requirements')).toBe(false);
    expect(createWorkflowState('design-first').designLevel).toBe('high-level');
    expect(describeWorkflow(s)).toBe('Design-First (Low-Level Design): waiting for design.md approval');
  });

  it('reopening withdraws later approvals', () => {
    let s = createWorkflowState('requirements-first', { now: T });
    s = approvePhase(approvePhase(s, 'requirements', T), 'design', T);
    s = reopenPhase(s, 'requirements', T);
    expect(s.approvals).toEqual({});
    expect(canWritePhase(s, 'design')).toBe(false);
  });

  it('quick specs have no gates', () => {
    const s = createWorkflowState('quick');
    expect(currentPhase(s)).toBeNull();
    expect(canWritePhase(s, 'tasks')).toBe(true);
    expect(() => approvePhase(s, 'requirements')).toThrow(SpecGateError);
  });

  it('round-trips through JSON and rejects junk', () => {
    const s = approvePhase(createWorkflowState('bugfix', { now: T }), 'bugfix', T);
    expect(parseWorkflowState(JSON.parse(JSON.stringify(s)))).toEqual(s);
    expect(parseWorkflowState({ flow: 'nope' })).toBeNull();
    expect(parseWorkflowState({ flow: 'quick', approvals: { evil: { approvedAt: 'x' } } })!.approvals).toEqual({});
  });

  it('builds phase prompts', () => {
    const s = createWorkflowState('design-first', { now: T, designLevel: 'low-level' });
    const p = buildPhasePrompt({ specName: 'sign-in', specDir: '.nexgile/specs/sign-in', state: s, request: 'Email sign-in' }, 'design');
    expect(p).toContain('Write .nexgile/specs/sign-in/design.md');
    expect(p).toContain('Low-Level Design');
    expect(p).toContain('Do not start requirements.md until they approve');
    const approved = approvePhase(s, 'design', T);
    const msg = buildApprovalMessage({ specName: 'sign-in', specDir: '.nexgile/specs/sign-in', state: approved }, 'design');
    expect(msg.startsWith('I approve design.md.')).toBe(true);
    expect(msg).toContain('Base it on the approved .nexgile/specs/sign-in/design.md');
    expect(msg).toContain('EARS');
    const q = buildQuickSpecPrompt({ specName: 'x', specDir: '.nexgile/specs/x' });
    expect(q).toContain('without stopping for approval');
    expect(q).toContain('tasks.md');
  });

  it('has HLD and LLD templates', () => {
    expect(buildDesignTemplate('X', 'high-level')).toContain('## Architecture');
    expect(buildDesignTemplate('X', 'low-level')).toContain('## Interfaces');
  });
});

describe('isApprovalReply', () => {
  it('reads short approvals as approvals', () => {
    for (const t of ['Looks good', 'approved', 'LGTM, go ahead', 'yes', 'ok thanks', 'I approve.', 'Sounds good, proceed']) {
      expect(isApprovalReply(t)).toBe(true);
    }
  });
  it('does not read feedback, questions or long replies as approvals', () => {
    for (const t of ['Looks good but change 2.1', 'no', 'not yet', 'Is this approved?', 'wait', 'approve after you fix the typo', `looks good ${'x'.repeat(130)}`, 'Add a requirement for offline mode']) {
      expect(isApprovalReply(t)).toBe(false);
    }
  });
});

describe('isApprovalWithChanges', () => {
  it('reads an approval that names its changes and says to go on', () => {
    for (const t of [
      'Approved with one change: keep at most ten searches, not five. Then go on with the design.',
      'OK, approved. Rename "slot" to "place" everywhere and continue.',
      'LGTM, but drop requirement 4 — then write the design.md',
      `Approved. ${'Add what we said about the footer. '.repeat(20)}Go ahead.`,
    ]) {
      expect([t, isApprovalWithChanges(t)]).toEqual([t, true]);
    }
  });
  it('is not one without the word to go on, when it asks to see the document again, or when it withholds the approval', () => {
    for (const t of [
      'Approved with one change: keep at most ten searches, not five.',
      'Approved with one change, then show me the document again before you continue',
      "Approved in principle, but don't go on yet",
      'Approved for requirement 1 only. Do not write the design, continue with requirement 2',
      'Approved? Then why go on with five',
      'Change it to ten, then go on with the design',
      "It isn't approved, go on with the changes",
      'go on',
      `Approved, ${'x'.repeat(1_500)} go on`,
      '',
    ]) {
      expect([t.slice(0, 80), isApprovalWithChanges(t)]).toEqual([t.slice(0, 80), false]);
    }
  });
});
