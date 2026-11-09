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
} from '../storage.ts';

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
    expect(specs[1]!.taskProgress).toEqual({ done: 3, total: 4 });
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
