import { describe, expect, it } from 'bun:test';
import {
  checkTaskDependencies,
  clearTransientStatuses,
  computeWaves,
  effectiveStatus,
  leafDependencies,
  parseTasksMd,
  plainTaskMetaLines,
  selectRunnableTasks,
  setTaskStatuses,
  taskNodeId,
  tasksProgress,
} from '../tasks-md.ts';
import { parseTasks } from '../grammar/spec/tasks.ts';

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

describe('plainTaskMetaLines', () => {
  it('unwraps metadata lines in backticks, and leaves other code and fenced blocks as written', () => {
    const written = [
      '- [ ] 1. Match the typed code',
      '  - Fold `code` and call `_private: 1_` the same way',
      '  - `_Requirements: 2.1, 2.2_`',
      '  - `_Depends: 3_`  ',
      '  - ``_Files: src/a.ts_``',
      '  ```',
      '  `_Requirements: 9.9_`',
      '  ```',
      '- [ ] 2. Say why a code was refused',
      '  `_Requirements: 5.1_`',
      '',
    ].join('\n');
    const plain = plainTaskMetaLines(written);
    expect(plain.split('\n').slice(1, 5)).toEqual(['  - Fold `code` and call `_private: 1_` the same way', '  - _Requirements: 2.1, 2.2_', '  - _Depends: 3_', '  - _Files: src/a.ts_']);
    expect(plain).toContain('  `_Requirements: 9.9_`');
    const [first, second] = parseTasksMd(plain).tasks;
    expect(first!.requirements).toEqual(['2.1', '2.2']);
    expect(first!.dependsOn).toEqual(['3']);
    expect(first!.files).toEqual(['src/a.ts']);
    expect(second!.requirements).toEqual(['5.1']);
    expect(plainTaskMetaLines(plain)).toBe(plain);
  });

  it('puts metadata lines that stand at the margin under the task before them', () => {
    const written = [
      '# Implementation Plan',
      '',
      '_Requirements: 9.9_',
      '',
      '- [ ] 1. Read the certificates',
      '  - Read every file of the folder.',
      '_Requirements: 2.1, 2.2_',
      '',
      '- [ ] 2. Send the warnings',
      '  - [ ] 2.1 Send one',
      '    - Post it.',
      '',
      '_Requirements: 1.6_',
      '- _Depends: 1_',
      '  - [ ] 2.2 Try again',
      '    - _Requirements: 1.7_',
      '  - _Depends: 1_',
      '',
      'What follows is not part of a task.',
      '_Requirements: 8.8_',
      '',
    ].join('\n');
    const plain = plainTaskMetaLines(written);
    const lines = plain.split('\n');
    expect(lines[2]).toBe('_Requirements: 9.9_');
    expect(lines[6]).toBe('  - _Requirements: 2.1, 2.2_');
    expect(lines.slice(12, 14)).toEqual(['    - _Requirements: 1.6_', '    - _Depends: 1_']);
    expect(lines[16]).toBe('  - _Depends: 1_');
    expect(lines[19]).toBe('_Requirements: 8.8_');
    for (const tasks of [parseTasksMd(plain).tasks.map((t) => [t.id, t.requirements, t.dependsOn]), parseTasks(plain).tasks.map((t) => [t.id, t.requirements, t.depends])]) {
      expect(tasks).toEqual([
        ['1', ['2.1', '2.2'], []],
        ['2', [], ['1']],
        ['2.1', ['1.6'], ['1']],
        ['2.2', ['1.7'], []],
      ]);
    }
    expect(plainTaskMetaLines(plain)).toBe(plain);
    expect(plainTaskMetaLines(PLAN)).toBe(PLAN);
  });
});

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

  // Quick Spec wrote each task's _Requirements_ and _Depends_ under the task, after its sub-tasks;
  // they went to the last sub-task, and the plan ran 2.1 and 3.1 in wave 1 beside task 1
  it("reads a parent's metadata written after its sub-tasks as the parent's", () => {
    const p = parseTasksMd(`# Implementation Plan

- [ ] 1. Extend addTodo with an optional due date
  - [ ] 1.1 Add the normaliseDueDate helper
  - [ ] 1.2 Add the dueDate field
  - _Requirements: 1.1, 1.2_

- [ ] 2. Implement listOverdue(now)
  - [ ] 2.1 Write listOverdue
  - [ ] 2.2 Export listOverdue
  - _Requirements: 2.1_
  - _Depends: 1_

- [ ] 3. Add tests
  - [ ] 3.1 Due-date cases
  - [ ] 3.2 listOverdue cases
  - _Depends: 2_
`);
    expect(p.byId.get('2')!.dependsOn).toEqual(['1']);
    expect(p.byId.get('2.2')!.dependsOn).toEqual([]);
    expect(p.byId.get('1')!.requirements).toEqual(['1.1', '1.2']);
    expect(p.byId.get('1.2')!.requirements).toEqual([]);
    expect(computeWaves(p)).toEqual([['1.1', '1.2'], ['2.1', '2.2'], ['3.1', '3.2']]);
    // A sub-task of an optional task is optional, so "Run all Tasks" leaves both out
    const optional = parseTasksMd('- [ ] 1. Code\n- [ ]* 2. Update the README\n  - [ ] 2.1 Document the new function\n');
    expect(optional.byId.get('2.1')!.optional).toBe(true);
    expect(selectRunnableTasks(optional).map((t) => t.id)).toEqual(['1']);
    expect(tasksProgress(optional)).toMatchObject({ total: 1, optional: 1 });
    // A line indented under no task still goes with the task before it
    expect(parseTasksMd('- [ ] 1. A\n- _Requirements: 1.1_\n- [ ] 2. B\n').byId.get('1')!.requirements).toEqual(['1.1']);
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

describe('a line that says there are none', () => {
  it('names no criterion and no task, and a plan that says so of its tasks is no list in order', () => {
    const none = parseTasksMd('- [ ] 1. Project\n  - _Requirements: none of its own: it starts task 2_\n  - _Depends: none_\n- [ ] 2. Page\n  - _Requirements: 1.1_\n  - _Depends: none_\n');
    expect(none.tasks.map((task) => [task.requirements, task.dependsOn])).toEqual([[[], []], [['1.1'], []]]);
    expect(none.hasExplicitDeps).toBe(true);
    expect(computeWaves(none)).toEqual([['1', '2']]);
    expect(parseTasksMd('- [ ] 1. A\n- [ ] 2. B\n').hasExplicitDeps).toBe(false);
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
