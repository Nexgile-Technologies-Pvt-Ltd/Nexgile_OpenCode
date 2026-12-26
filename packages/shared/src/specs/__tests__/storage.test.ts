import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  createSpec,
  deleteSpec,
  getSpecDir,
  isValidSpecName,
  listSpecs,
  loadSpec,
  nextAvailableSpecName,
  slugifySpecName,
  specExists,
  approveSpecPhase,
  bindSpecSession,
  findSpecForSession,
  getSpecWorkflow,
  reopenSpecPhase,
} from '../storage.ts';
import { SpecGateError } from '@nexgile/spec-model/flows';

const dirs: string[] = [];
function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-specs-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('slugifySpecName', () => {
  it('makes kebab-case folder names', () => {
    expect(slugifySpecName('Dark mode toggle!')).toBe('dark-mode-toggle');
    expect(slugifySpecName('  Crème brûlée / v2  ')).toBe('creme-brulee-v2');
    expect(slugifySpecName('!!!')).toBe('');
    expect(slugifySpecName('a'.repeat(100)).length).toBe(64);
  });
});

describe('isValidSpecName / getSpecDir', () => {
  it('rejects paths and hidden names', () => {
    expect(isValidSpecName('dark-mode')).toBe(true);
    expect(isValidSpecName('../x')).toBe(false);
    expect(isValidSpecName('a/b')).toBe(false);
    expect(isValidSpecName('.hidden')).toBe(false);
    expect(isValidSpecName('')).toBe(false);
    const root = tmp();
    expect(getSpecDir(root, 'x')).toBe(join(root, '.nexgile', 'specs', 'x'));
    expect(() => getSpecDir(root, '..')).toThrow();
  });
});

describe('createSpec', () => {
  it('creates a feature spec with requirements.md, design.md and tasks.md (KR-65)', () => {
    const root = tmp();
    const spec = createSpec(root, 'Dark Mode', 'feature', { description: 'Let users switch to a dark theme.' });
    expect(spec.name).toBe('dark-mode');
    expect(spec.type).toBe('feature');
    expect(spec.path).toBe(join(root, '.nexgile', 'specs', 'dark-mode'));
    expect(spec.docs.map(d => d.fileName)).toEqual(['requirements.md', 'design.md', 'tasks.md']);
    expect(spec.docs.every(d => d.exists)).toBe(true);
    expect(existsSync(join(spec.path, 'bugfix.md'))).toBe(false);
    expect(readFileSync(join(spec.path, 'requirements.md'), 'utf-8')).toContain('Let users switch to a dark theme.');
    expect(spec.description).toBe('Let users switch to a dark theme.');
    expect(spec.taskProgress).toEqual({ done: 0, total: 0 });
  });

  it('creates a bugfix spec with bugfix.md instead of requirements.md', () => {
    const root = tmp();
    const spec = createSpec(root, 'login crash', 'bugfix');
    expect(spec.type).toBe('bugfix');
    expect(spec.docs.map(d => d.fileName)).toEqual(['bugfix.md', 'design.md', 'tasks.md']);
    expect(existsSync(join(spec.path, 'requirements.md'))).toBe(false);
    const bugfix = readFileSync(join(spec.path, 'bugfix.md'), 'utf-8');
    for (const section of ['Current Behaviour', 'Expected Behaviour', 'Unchanged Behaviour', 'Root Cause']) {
      expect(bugfix).toContain(`## ${section}`);
    }
    // Placeholders are not a description
    expect(spec.description).toBeUndefined();
  });

  it('takes a name whose letters are not Latin: the folder is spec, spec-2, the title is the name', () => {
    const root = tmp();
    const first = createSpec(root, '分转元工具 😀', 'feature');
    expect(first.name).toBe('spec');
    expect(readFileSync(join(first.path, 'requirements.md'), 'utf-8')).toContain('分转元工具 😀');
    expect(createSpec(root, 'כניסה', 'bugfix').name).toBe('spec-2');
  });

  it('refuses empty names and existing specs', () => {
    const root = tmp();
    expect(() => createSpec(root, '***', 'feature')).toThrow();
    createSpec(root, 'one', 'feature');
    expect(() => createSpec(root, 'One', 'bugfix')).toThrow(/already exists/);
  });
});

describe('listSpecs / loadSpec', () => {
  it('returns [] for a project without specs', () => {
    expect(listSpecs(tmp())).toEqual([]);
  });

  it('lists spec folders by name with type, docs and task progress', () => {
    const root = tmp();
    createSpec(root, 'zeta', 'feature');
    createSpec(root, 'alpha', 'bugfix');
    const zeta = join(root, '.nexgile', 'specs', 'zeta');
    writeFileSync(join(zeta, 'tasks.md'), [
      '# Plan',
      '- [x] 1. Model',
      '  - [x] 1.1 Types',
      '  - [ ] 1.2 Storage',
      '* [X] 2. API',
      '```md',
      '- [ ] not a task (code block)',
      '```',
      '- [] not a checkbox',
    ].join('\n'));
    // Hidden folders and files are not specs
    mkdirSync(join(root, '.nexgile', 'specs', '.trash'), { recursive: true });
    writeFileSync(join(root, '.nexgile', 'specs', 'README.md'), 'x');

    const specs = listSpecs(root);
    expect(specs.map(s => s.name)).toEqual(['alpha', 'zeta']);
    expect(specs[0]!.type).toBe('bugfix');
    // The tasks that run (required leaves): 1.1 done, 1.2 to do, 2 done; parent 1 is not one
    expect(specs[1]!.taskProgress).toEqual({ done: 2, total: 3 });
    expect(specs[1]!.updatedAt).toBeGreaterThan(0);
  });

  it('detects the type from the files and reports missing docs', () => {
    const root = tmp();
    const dir = join(root, '.nexgile', 'specs', 'hand-made');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'bugfix.md'), '# Bug\n\nThe save button does nothing.\n');
    const spec = loadSpec(root, 'hand-made')!;
    expect(spec.type).toBe('bugfix');
    expect(spec.docs.map(d => [d.kind, d.exists])).toEqual([['bugfix', true], ['design', false], ['tasks', false]]);
    expect(spec.contents).toEqual({ bugfix: '# Bug\n\nThe save button does nothing.\n' });
    expect(spec.description).toBe('The save button does nothing.');
  });

  it('reads the description without the marks of code, bold and links', () => {
    const spec = createSpec(tmp(), 'Shop hours', 'feature', { description: 'A **small** function `is_open(opens, closes)`, see [the rules](https://example.test/a_b).' });
    expect(spec.description).toBe('A small function is_open(opens, closes), see the rules.');
  });

  it('returns null for unknown or invalid names', () => {
    const root = tmp();
    expect(loadSpec(root, 'nope')).toBeNull();
    expect(loadSpec(root, '../etc')).toBeNull();
  });
});

describe('nextAvailableSpecName / deleteSpec', () => {
  it('finds a free name and deletes specs', () => {
    const root = tmp();
    expect(nextAvailableSpecName(root, 'My Feature')).toBe('my-feature');
    createSpec(root, 'my feature', 'feature');
    expect(nextAvailableSpecName(root, 'My Feature')).toBe('my-feature-2');
    expect(nextAvailableSpecName(root, '???')).toBe('spec');
    expect(deleteSpec(root, 'my-feature')).toBe(true);
    expect(specExists(root, 'my-feature')).toBe(false);
    expect(deleteSpec(root, 'my-feature')).toBe(false);
  });
});

describe('spec workflows (E5-2)', () => {
  it('records the flow on creation; Design-First lists design.md first with the chosen design layout', () => {
    const root = tmp();
    const feature = createSpec(root, 'Sign in', 'feature', { sessionId: 'chat-1' });
    expect(feature.workflow).toMatchObject({ flow: 'requirements-first', sessionId: 'chat-1', approvals: {} });
    expect(feature.docs.map(d => d.kind)).toEqual(['requirements', 'design', 'tasks']);

    const design = createSpec(root, 'Payments', 'feature', { flow: 'design-first', designLevel: 'low-level' });
    expect(design.workflow).toMatchObject({ flow: 'design-first', designLevel: 'low-level' });
    expect(design.docs.map(d => d.kind)).toEqual(['design', 'requirements', 'tasks']);
    expect(readFileSync(join(design.path, 'design.md'), 'utf-8')).toContain('Low-Level Design');

    const bug = createSpec(root, 'Crash', 'bugfix', { flow: 'design-first' });
    expect(bug.workflow?.flow).toBe('bugfix');
  });

  it('approves only the current document, reopens and binds sessions', () => {
    const root = tmp();
    createSpec(root, 'sign-in', 'feature');
    expect(() => approveSpecPhase(root, 'sign-in', 'design')).toThrow(SpecGateError);
    expect(approveSpecPhase(root, 'sign-in', 'requirements').approvals.requirements).toBeDefined();
    expect(loadSpec(root, 'sign-in')?.workflow?.approvals.requirements).toBeDefined();
    approveSpecPhase(root, 'sign-in', 'design');
    expect(reopenSpecPhase(root, 'sign-in', 'requirements').approvals).toEqual({});

    expect(findSpecForSession(root, 'chat-9')).toBeNull();
    bindSpecSession(root, 'sign-in', 'chat-9');
    expect(findSpecForSession(root, 'chat-9')?.name).toBe('sign-in');
  });

  it('gives specs made before workflows their type\'s default flow', () => {
    const root = tmp();
    const spec = createSpec(root, 'old', 'bugfix');
    rmSync(join(spec.path, 'workflow.json'));
    expect(loadSpec(root, 'old')?.workflow).toBeUndefined();
    expect(getSpecWorkflow(root, 'old')?.flow).toBe('bugfix');
    approveSpecPhase(root, 'old', 'bugfix');
    expect(loadSpec(root, 'old')?.workflow?.approvals.bugfix).toBeDefined();
  });
});
