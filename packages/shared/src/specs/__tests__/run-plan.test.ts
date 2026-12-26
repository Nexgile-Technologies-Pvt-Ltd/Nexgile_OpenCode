import { describe, expect, it } from 'bun:test';
import { buildSpecRunPlan, specDocPath, specRunSlug } from '../run-plan.ts';
import { parseTasksMd } from '@nexgile/spec-model/tasks-md';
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
    // A deletion asks at every permission level: `rm -rf "$tmp"` after a test stopped the run until somebody looked
    expect(plan.spec.nodes[0]!.prompt).toContain('do not delete the temporary files you make');
    expect(plan.spec.cwd).toBe('/p');
    expect(TaskSpecSchema.safeParse(plan.spec).success).toBe(true);
    expect(validateTaskInput(plan.spec).valid).toBe(true);
  });

  it('runs one task, and optional ones on request', () => {
    expect(buildSpecRunPlan({ ...base, taskId: '4' }).spec.nodes.map((n) => n.id)).toEqual(['task-4']);
    expect(buildSpecRunPlan({ ...base, includeOptional: true }).spec.nodes.map((n) => n.id)).toContain('task-5');
    expect(() => buildSpecRunPlan({ ...base, taskId: '1' })).toThrow('already done');
  });

  it('says why there is nothing to run: no tasks, an unknown task, only optional ones, or all done', () => {
    const run = (md: string, taskId?: string) => () => buildSpecRunPlan({ ...base, parsed: parseTasksMd(md), taskId });
    expect(run('# Implementation Plan\n')).toThrow('tasks.md has no tasks yet.');
    expect(run(MD, '9')).toThrow('tasks.md has no task 9.');
    expect(run('- [x] 1. Models\n- [ ]* 2. Docs\n')).toThrow('Only optional tasks in tasks.md are left.');
    expect(run('- [x] 1. Models\n')).toThrow('Every task in tasks.md is already done.');
  });

  it('names the spec documents relative to the project root, in backticks', () => {
    const prompt = buildSpecRunPlan(base).spec.nodes[0]!.prompt;
    expect(prompt).toContain('`.nexgile/specs/notes-app/requirements.md`, `.nexgile/specs/notes-app/design.md` and `.nexgile/specs/notes-app/tasks.md`');
    expect(prompt).toContain('relative to your working directory');
    expect(prompt).toContain('Acceptance criteria it covers: 1.1 in `.nexgile/specs/notes-app/requirements.md`');
    expect(buildSpecRunPlan(base).spec.goal).toContain('`.nexgile/specs/notes-app/tasks.md`');
  });

  // QA 2026-11-10 (Windows): the prompt read `C:\NexgileQA\project.nexgile\specs\…`. The path was
  // right, but chat bubbles render Markdown, where `\.` is an escape for `.`.
  it('never puts a backslash path in a Windows task prompt', () => {
    const win = {
      ...base,
      projectRoot: 'C:\\NexgileQA\\project',
      specDir: 'C:\\NexgileQA\\project\\.nexgile\\specs\\qa-greet-endpoint',
    };
    const plan = buildSpecRunPlan(win);
    const prompt = plan.spec.nodes[0]!.prompt;
    expect(prompt).toContain('`.nexgile/specs/qa-greet-endpoint/tasks.md`');
    expect(prompt).not.toContain('\\');
    expect(plan.spec.goal).not.toContain('\\');
    expect(plan.spec.acceptance_criteria).not.toContain('\\');
    expect(plan.spec.cwd).toBe('C:\\NexgileQA\\project');
  });

  it('specDocPath: relative inside the project, absolute with / outside it', () => {
    expect(specDocPath('/p', '/p/.nexgile/specs/a', 'tasks.md')).toBe('.nexgile/specs/a/tasks.md');
    expect(specDocPath('/p/', '/p/.nexgile/specs/a', 'tasks.md')).toBe('.nexgile/specs/a/tasks.md');
    expect(specDocPath('/q', '/p/.nexgile/specs/a', 'tasks.md')).toBe('/p/.nexgile/specs/a/tasks.md');
    expect(specDocPath('C:\\p', 'C:\\p\\.nexgile\\specs\\a', 'tasks.md')).toBe('.nexgile/specs/a/tasks.md');
    // Drive letters compare case-insensitively on Windows
    expect(specDocPath('c:\\P', 'C:\\p\\.nexgile\\specs\\a', 'tasks.md')).toBe('.nexgile/specs/a/tasks.md');
    expect(specDocPath('C:/p', 'C:/p/.nexgile/specs/a', 'design.md')).toBe('.nexgile/specs/a/design.md');
    expect(specDocPath('D:\\other', 'C:\\p\\.nexgile\\specs\\a', 'tasks.md')).toBe('C:/p/.nexgile/specs/a/tasks.md');
    expect(specDocPath('\\\\srv\\share\\p', '\\\\srv\\share\\p\\.nexgile\\specs\\a', 'tasks.md')).toBe('.nexgile/specs/a/tasks.md');
  });

  it('says nothing about relative paths when the spec is outside the project', () => {
    const prompt = buildSpecRunPlan({ ...base, projectRoot: '/elsewhere' }).spec.nodes[0]!.prompt;
    expect(prompt).toContain('`/p/.nexgile/specs/notes-app/tasks.md`');
    expect(prompt).not.toContain('relative to your working directory');
  });

  it('slugs spec names', () => {
    expect(specRunSlug('Sign In!')).toBe('spec-sign-in');
  });
});
