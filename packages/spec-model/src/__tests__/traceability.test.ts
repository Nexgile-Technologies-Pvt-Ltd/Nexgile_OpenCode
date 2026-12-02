/**
 * SPC-08 step 7: `traceSpec`, and `runSpecChecks`'s `traceability`: each criterion with the tasks that name it; the
 * uncovered ones are exactly the `SPEC104` findings.
 */
import { describe, expect, it } from 'bun:test';
import { runSpecChecks } from '../checks.ts';
import { parseSpec } from '../grammar/spec/document.ts';
import { traceSpec } from '../traceability.ts';

/** Two requirements of seven criteria each: 1.1 to 1.7 and 2.1 to 2.7. */
const requirements = [
  '# Requirements Document',
  '',
  '## Introduction',
  '',
  'People sign in and see their work.',
  '',
  ...[1, 2].flatMap((r) => [
    `### Requirement ${r}: Part ${r}`,
    '',
    `**User Story:** As a user, I want part ${r}, so that I can work.`,
    '',
    '#### Acceptance Criteria',
    '',
    ...Array.from({ length: 7 }, (_, i) => `${i + 1}. WHEN the user does thing ${r}.${i + 1} THEN THE system SHALL answer ${r}.${i + 1}`),
    '',
  ]),
].join('\n');

/** Tasks naming every criterion but `skip`; task 1.1 names two, and 2 is a parent. */
function tasks(skip: string[]): string {
  const ids = [1, 2].flatMap((r) => Array.from({ length: 7 }, (_, i) => `${r}.${i + 1}`)).filter((id) => !skip.includes(id));
  const lines = ['# Implementation Plan', '', '- [x] 1. Sign in', '  - _Requirements: 1.1, 1.2_', ''];
  lines.push('- [ ] 2. The rest');
  ids
    .filter((id) => id !== '1.1' && id !== '1.2')
    .forEach((id, i) => lines.push(`  - [${i % 3 === 0 ? '-' : ' '}] 2.${i + 1} Build ${id}`, `    - _Requirements: ${id}_`));
  return lines.join('\n') + '\n';
}

const trace = (taskText: string | null) =>
  runSpecChecks([{ kind: 'requirements', markdown: requirements }, ...(taskText === null ? [] : [{ kind: 'tasks' as const, markdown: taskText }])], { name: 'auth' });

describe('traceability', () => {
  it('AC9: 14 criteria and tasks naming 12: 12 of 14 covered, the two others are the SPEC104 findings', () => {
    const result = trace(tasks(['1.5', '2.7']));
    const t = result.traceability!;
    expect(t.criteria).toHaveLength(14);
    expect(t.covered).toBe(12);
    const uncovered = t.criteria.filter((c) => c.tasks.length === 0);
    expect(uncovered.map((c) => c.id)).toEqual(['1.5', '2.7']);
    const spec104 = result.findings.filter((f) => f.code === 'SPEC104');
    expect(spec104.map((f) => `${f.file}:${f.line}`)).toEqual(uncovered.map((c) => `${c.file}:${c.line}`));
    expect(spec104.map((f) => f.message.match(/covers (\d+\.\d+)\./)?.[1])).toEqual(['1.5', '2.7']);
  });

  it('each criterion lists the tasks that name it with their state and line; a task naming two covers both', () => {
    const t = trace(tasks([])).traceability!;
    expect(t.covered).toBe(14);
    const one = t.criteria.find((c) => c.id === '1.1')!;
    expect(one).toEqual({ id: '1.1', file: 'requirements', line: one.line, tasks: [{ id: '1', title: 'Sign in', state: 'done', line: 3 }] });
    expect(t.criteria.find((c) => c.id === '1.2')!.tasks.map((task) => task.id)).toEqual(['1']);
    const three = t.criteria.find((c) => c.id === '1.3')!.tasks[0]!;
    expect(three).toEqual({ id: '2.1', title: 'Build 1.3', state: 'in_progress', line: 7 });
    expect(t.tasks).toBe(14);
  });

  it('no tasks.md yet: nothing covered and nothing reported as uncovered', () => {
    const result = trace(null);
    expect(result.traceability).toEqual(expect.objectContaining({ covered: 0, tasks: 0 }));
    expect(result.traceability!.criteria).toHaveLength(14);
    expect(result.findings.filter((f) => f.code === 'SPEC104')).toEqual([]);
  });

  it('a spec name prefix (`auth:1.5`) counts; a criterion named twice by one task counts once', () => {
    const text = tasks(['1.5']).replace('_Requirements: 1.1, 1.2_', '_Requirements: 1.1, 1.2, auth:1.5, 1.1_');
    const t = trace(text).traceability!;
    expect(t.covered).toBe(14);
    expect(t.criteria.find((c) => c.id === '1.1')!.tasks).toHaveLength(1);
  });

  it('a bugfix spec: the current behaviour (C) is not to cover; expected and unchanged behaviour are', () => {
    const bugfix = [
      '# Bugfix Requirements Document',
      '',
      '## Introduction',
      '',
      'The total is wrong.',
      '',
      '## Bug Analysis',
      '',
      '### Current Behavior (Defect)',
      '',
      '- C1: WHEN the cart has two items THEN the system shows the wrong total',
      '',
      '### Expected Behavior (Correct)',
      '',
      '- E1: WHEN the cart has two items THEN the system SHALL show the sum',
      '',
      '### Unchanged Behavior (Regression Prevention)',
      '',
      '- U1: WHEN the cart has one item THEN the system SHALL CONTINUE TO show its price',
      '',
    ].join('\n');
    const doc = parseSpec('cart', { bugfix, tasks: '# Implementation Plan\n\n- [ ] 1. Fix the sum\n  - _Requirements: E1_\n' }, { type: 'bugfix' } as Parameters<typeof parseSpec>[2]);
    const t = traceSpec(doc)!;
    expect(t.criteria.map((c) => `${c.file}:${c.id}:${c.tasks.length}`)).toEqual(['bugfix:E1:1', 'bugfix:U1:0']);
    expect(t.covered).toBe(1);
    // the uncovered one is the SPEC104 finding, and C1 is not
    const result = runSpecChecks([{ kind: 'bugfix', markdown: bugfix }, { kind: 'tasks', markdown: '# Implementation Plan\n\n- [ ] 1. Fix the sum\n  - _Requirements: E1_\n' }], { name: 'cart', type: 'bugfix' });
    expect(result.findings.filter((f) => f.code === 'SPEC104').map((f) => f.line)).toEqual([t.criteria[1]!.line]);
  });

  it('a spec without requirements.md or bugfix.md has no traceability; product documents neither', () => {
    expect(runSpecChecks([{ kind: 'design', markdown: '# Design\n' }]).traceability).toBeNull();
    expect(runSpecChecks([{ kind: 'steering', markdown: '---\ninclusion: always\n---\n\n# Tech\n' }]).traceability).toBeNull();
  });
});
