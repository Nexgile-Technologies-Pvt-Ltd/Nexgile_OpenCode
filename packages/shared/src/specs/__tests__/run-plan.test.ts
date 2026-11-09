import { describe, expect, it } from 'bun:test';
import { buildSpecRunPlan, specRunSlug } from '../run-plan.ts';
import { parseTasksMd } from '../tasks-md.ts';
import { TaskSpecSchema } from '../../tasks/schema.ts';
import { validateTaskInput } from '../../tasks/validate.ts';

const MD = `# Implementation Plan

- [x] 1. Models
- [ ] 2. API
  - Add the /notes endpoint
  - _Requirements: 1.1_
  - _Depends: 1_
- [ ] 3. UI
  - _Depends: 1_
- [ ] 4. Wire up
  - _Depends: 2, 3_
- [ ]* 5. Docs
`;

describe('buildSpecRunPlan', () => {
  const base = { specName: 'Notes App', specDir: '/p/.nexgile/specs/notes-app', projectRoot: '/p', parsed: parseTasksMd(MD) };

  it('builds a valid Conductor graph with parallel waves for Run all Tasks', () => {
    const plan = buildSpecRunPlan(base);
    expect(plan.spec.id).toBe('spec-notes-app');
    expect(plan.waves).toEqual([['2', '3'], ['4']]);
    expect(plan.spec.nodes.map((n) => [n.id, n.depends_on ?? []])).toEqual([
      ['task-2', []],
      ['task-3', []],
      ['task-4', ['task-2', 'task-3']],
    ]);
    expect(plan.nodeToTask).toEqual({ 'task-2': '2', 'task-3': '3', 'task-4': '4' });
    expect(plan.spec.nodes[0]!.prompt).toContain('Add the /notes endpoint');
    expect(plan.spec.nodes[0]!.prompt).toContain('1.1');
    expect(plan.spec.cwd).toBe('/p');
    expect(TaskSpecSchema.safeParse(plan.spec).success).toBe(true);
    expect(validateTaskInput(plan.spec).valid).toBe(true);
  });

  it('runs one task, and optional ones on request', () => {
    expect(buildSpecRunPlan({ ...base, taskId: '4' }).spec.nodes.map((n) => n.id)).toEqual(['task-4']);
    expect(buildSpecRunPlan({ ...base, includeOptional: true }).spec.nodes.map((n) => n.id)).toContain('task-5');
    expect(() => buildSpecRunPlan({ ...base, taskId: '1' })).toThrow('already done');
  });

  it('slugs spec names', () => {
    expect(specRunSlug('Sign In!')).toBe('spec-sign-in');
  });
});
