import { describe, expect, it } from 'bun:test';
import {
  checkTaskDependencies,
  clearTransientStatuses,
  computeWaves,
  effectiveStatus,
  leafDependencies,
  parseTasksMd,
  selectRunnableTasks,
  setTaskStatuses,
  taskNodeId,
  tasksProgress,
} from '../tasks-md.ts';

const PLAN = `# Implementation Plan

- [ ] 1. Set up the project structure
  - Create the folders
  - _Requirements: 1.1, 2.3_
- [ ] 2. Implement the data models
  - [x] 2.1 Create the User model
    - _Requirements: 1.2_
  - [ ]* 2.2 Write unit tests for the User model
- [-] 3. Wire the API
`;

describe('parseTasksMd', () => {
  it('reads tasks, nesting, status, optional flag and metadata', () => {
    const p = parseTasksMd(PLAN);
    expect(p.tasks.map((t) => t.id)).toEqual(['1', '2', '2.1', '2.2', '3']);
    const t1 = p.byId.get('1')!;
    expect(t1.details).toEqual(['Create the folders']);
    expect(t1.requirements).toEqual(['1.1', '2.3']);
    expect(p.byId.get('2')!.childIds).toEqual(['2.1', '2.2']);
    expect(p.byId.get('2.1')!.status).toBe('done');
    expect(p.byId.get('2.2')!.optional).toBe(true);
    expect(p.byId.get('3')!.status).toBe('in_progress');
    expect(effectiveStatus(p, '2')).toBe('done'); // optional 2.2 does not hold the parent back
    expect(tasksProgress(p)).toEqual({ total: 3, done: 1, inProgress: 1, queued: 0, optional: 1 });
  });

  it('nests flat numbered sub-tasks and generates ids for unnumbered tasks', () => {
    const p = parseTasksMd('- [ ] 1. A\n- [ ] 1.1 B\n- [ ] Unnumbered\n');
    expect(p.byId.get('1.1')!.parentId).toBe('1');
    expect(p.tasks[2]!.id).toBe('t3');
  });

  it('ignores checkboxes inside code fences', () => {
    const p = parseTasksMd('- [ ] 1. A\n  ```\n  - [ ] not a task\n  ```\n');
    expect(p.tasks).toHaveLength(1);
  });
});

describe('dependencies and waves', () => {
  it('is sequential without explicit deps', () => {
    const p = parseTasksMd(PLAN);
    expect(Object.fromEntries(leafDependencies(p))).toEqual({ '1': [], '2.1': ['1'], '2.2': ['2.1'], '3': ['2.2'] });
  });

  it('builds parallel waves from _Depends_', () => {
    const p = parseTasksMd(`- [ ] 1. Models
- [ ] 2. API
  - _Depends: 1_
- [ ] 3. UI
  - [ ] 3.1 Screens
    - _Depends: 1_
  - [ ] 3.2 Wiring
    - _Depends: 2, 3.1_
- [ ] 4. Docs
- [ ] 5. Release
  - _Depends: 3, 4_
`);
    expect(computeWaves(p)).toEqual([['1', '4'], ['2', '3.1'], ['3.2'], ['5']]);
    expect(checkTaskDependencies(p)).toEqual([]);
    // Deps outside the selection are ignored (already done / not selected).
    expect(computeWaves(p, ['3.2', '5'])).toEqual([['3.2'], ['5']]);
  });

  it('reports unknown refs and cycles', () => {
    const p = parseTasksMd('- [ ] 1. A\n  - _Depends: 2_\n- [ ] 2. B\n  - _Depends: 1, 9_\n');
    const msgs = checkTaskDependencies(p).map((x) => x.message);
    expect(msgs.some((m) => m.includes('unknown task "9"'))).toBe(true);
    expect(msgs.some((m) => m.startsWith('Dependency cycle'))).toBe(true);
    expect(computeWaves(p).flat().sort()).toEqual(['1', '2']);
  });
});

describe('status rewrite', () => {
  it('changes only the markers and rolls parents up', () => {
    let md = setTaskStatuses(PLAN, { '1': 'in_progress' });
    expect(md.split('\n')[2]).toBe('- [-] 1. Set up the project structure');
    md = setTaskStatuses(md, { '1': 'done', '3': 'done' });
    expect(parseTasksMd(md).tasks.map((t) => t.status)).toEqual(['done', 'not_started', 'done', 'not_started', 'done']);
    // Everything except the three markers is untouched.
    expect(md.replace(/\[[ x~-]\]/g, '[]')).toBe(PLAN.replace(/\[[ x~-]\]/g, '[]'));
  });

  it('marks a parent in progress when a child starts', () => {
    const md = setTaskStatuses('- [ ] 1. P\n  - [ ] 1.1 A\n  - [ ] 1.2 B\n', { '1.1': 'in_progress' });
    expect(md).toBe('- [-] 1. P\n  - [-] 1.1 A\n  - [ ] 1.2 B\n');
  });

  it('keeps CRLF line endings', () => {
    expect(setTaskStatuses('- [ ] 1. A\r\n- [ ] 2. B\r\n', { '2': 'done' })).toBe('- [ ] 1. A\r\n- [x] 2. B\r\n');
  });

  it('clears queued and in-progress markers', () => {
    expect(clearTransientStatuses('- [~] 1. A\n- [-] 2. B\n- [x] 3. C\n')).toBe('- [ ] 1. A\n- [ ] 2. B\n- [x] 3. C\n');
  });
});

describe('selection', () => {
  it('runs all unfinished required leaves, or one task', () => {
    const p = parseTasksMd(PLAN);
    expect(selectRunnableTasks(p).map((t) => t.id)).toEqual(['1', '3']);
    expect(selectRunnableTasks(p, { includeOptional: true }).map((t) => t.id)).toEqual(['1', '2.2', '3']);
    expect(selectRunnableTasks(p, { taskId: '2' }).map((t) => t.id)).toEqual(['2.2']);
    expect(taskNodeId('2.1')).toBe('task-2-1');
  });
});

describe('bugfix tasks template waves', () => {
  it('runs the fix and the regression guards in parallel after the failing test', async () => {
    const { buildBugfixTasksTemplate } = await import('../bugfix.ts');
    const { computeWaves: waves, parseTasksMd: parse } = await import('../tasks-md.ts');
    expect(waves(parse(buildBugfixTasksTemplate()))).toEqual([['1'], ['2', '3'], ['4']]);
  });
});
