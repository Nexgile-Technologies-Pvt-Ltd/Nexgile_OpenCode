import { afterEach, beforeEach, describe, expect, it, beforeAll, afterAll } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  createSteeringFile,
  deleteSteeringFile,
  findSteeringFile,
  getFolderInstructionsPath,
  isValidSteeringName,
  listSteeringFiles,
  loadEffectiveSteeringFiles,
  parseSteeringContent,
  saveSteeringFile,
  serializeSteeringFile,
  updateFolderInstructions,
} from '../storage.ts';
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts';

// Project folders under the temp folder are trusted here: project hooks and steering load only
// from trusted folders (issue #15, KR-130). The untrusted case has its own tests.
beforeAll(() => { addTrustedFolder(tmpdir()); });
afterAll(() => { removeTrustedFolder(tmpdir()); });

let tmp: string;
let projectRoot: string;
let globalDir: string;
let workspaceDir: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'steering-storage-'));
  projectRoot = join(tmp, 'project');
  globalDir = join(tmp, 'global', 'steering');
  workspaceDir = join(projectRoot, '.nexgile', 'steering');
  mkdirSync(workspaceDir, { recursive: true });
  mkdirSync(globalDir, { recursive: true });
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

describe('parseSteeringContent', () => {
  it('defaults to always and keeps the body raw', () => {
    const parsed = parseSteeringContent('# Tech\n\nUse Bun.\n#[[file:docs/api.md]]\n');
    expect(parsed.inclusion).toBe('always');
    expect(parsed.body).toBe('# Tech\n\nUse Bun.\n#[[file:docs/api.md]]\n');
  });

  it('reads inclusion, a quoted pattern, name and description', () => {
    const parsed = parseSteeringContent('---\ninclusion: fileMatch\nfileMatchPattern: "src/**/*.ts"\nname: ts\ndescription: TypeScript rules\n---\nBody\n');
    expect(parsed).toMatchObject({ inclusion: 'fileMatch', fileMatchPattern: ['src/**/*.ts'], name: 'ts', description: 'TypeScript rules', body: 'Body\n' });
  });

  it('accepts a list of patterns', () => {
    const parsed = parseSteeringContent('---\ninclusion: fileMatch\nfileMatchPattern:\n  - "*.tsx"\n  - "*.css"\n---\nx');
    expect(parsed.fileMatchPattern).toEqual(['*.tsx', '*.css']);
  });

  it('reads an unquoted glob that is not valid YAML leniently', () => {
    const parsed = parseSteeringContent('---\ninclusion: fileMatch\nfileMatchPattern: **/*.py\n---\nPython\n');
    expect(parsed.inclusion).toBe('fileMatch');
    expect(parsed.fileMatchPattern).toEqual(['**/*.py']);
    expect(parsed.warning).toContain('not valid YAML');
    expect(parsed.body).toBe('Python\n');
  });

  it('reads a description of several lines whole when another line is not valid YAML', () => {
    // two people chose an inclusion at the same moment: both lines are kept, and the web app offers the fields it could read
    const twice = (scalar: string) => parseSteeringContent(`---\ninclusion: auto\ninclusion: manual\n${scalar}\nname: pay\n---\nx`);
    expect(twice('description: |-\n  First "line": a\n    second\n\n  third').description).toBe('First "line": a\n  second\n\nthird');
    expect(twice('description: >-\n  one\n  two\n\n  three').description).toBe('one two\nthree');
    expect(twice('description: |-\n  First\n  name: not a key').name).toBe('pay');
    expect(twice('description: |-').description).toBeUndefined();
  });

  it('falls back to always for an unknown inclusion', () => {
    expect(parseSteeringContent('---\ninclusion: sometimes\n---\nx').inclusion).toBe('always');
  });
});

describe('serializeSteeringFile', () => {
  it('round-trips through the parser', () => {
    const text = serializeSteeringFile({ name: 'api', inclusion: 'fileMatch', fileMatchPattern: ['api/**/*.ts', '*.yaml'], description: 'API "rules"', body: 'Use REST.\n' }, 'api');
    expect(text).not.toContain('name:');
    const parsed = parseSteeringContent(text);
    expect(parsed).toMatchObject({ inclusion: 'fileMatch', fileMatchPattern: ['api/**/*.ts', '*.yaml'], description: 'API "rules"', body: 'Use REST.\n' });
  });

  it('writes name only when it differs from the file name', () => {
    const text = serializeSteeringFile({ name: 'renamed', inclusion: 'manual', body: 'x' }, 'original');
    expect(parseSteeringContent(text).name).toBe('renamed');
  });
});

describe('listing and overrides', () => {
  it('lists workspace then global files, and the workspace file wins on a name clash', () => {
    writeFileSync(join(workspaceDir, 'tech.md'), '---\ninclusion: always\n---\nworkspace tech');
    writeFileSync(join(globalDir, 'tech.md'), 'global tech');
    writeFileSync(join(globalDir, 'style.md'), '---\ninclusion: manual\n---\nglobal style');
    writeFileSync(join(workspaceDir, 'notes.txt'), 'ignored');

    const list = listSteeringFiles({ projectRoot, globalDir });
    expect(list.files.map(f => `${f.scope}:${f.name}${f.overridden ? ':overridden' : ''}`)).toEqual([
      'workspace:tech',
      'global:style',
      'global:tech:overridden',
    ]);
    const effective = loadEffectiveSteeringFiles({ projectRoot, globalDir });
    expect(effective.map(f => f.body)).toEqual(['workspace tech', 'global style']);
    expect(findSteeringFile({ projectRoot, globalDir }, 'global', 'STYLE')?.inclusion).toBe('manual');
  });

  it('returns nothing for missing folders', () => {
    expect(listSteeringFiles({ projectRoot: join(tmp, 'nowhere'), globalDir: join(tmp, 'none') }).files).toEqual([]);
  });
});

describe('create, save, delete', () => {
  it('creates a file in the chosen scope, saves changes, and deletes it', () => {
    const dirs = { projectRoot, globalDir };
    const created = createSteeringFile(dirs, 'workspace', { name: 'testing', inclusion: 'auto', description: 'How we write unit tests', body: 'Use bun:test.' });
    expect(created.path).toBe(join(workspaceDir, 'testing.md'));
    expect(created.inclusion).toBe('auto');

    expect(() => createSteeringFile(dirs, 'workspace', { name: 'testing', inclusion: 'always', body: '' })).toThrow('already exists');

    const saved = saveSteeringFile(created, { name: 'testing', inclusion: 'fileMatch', fileMatchPattern: '**/*.test.ts', body: 'Colocate tests.' });
    expect(saved.inclusion).toBe('fileMatch');
    expect(saved.fileMatchPattern).toEqual(['**/*.test.ts']);
    expect(saved.body).toBe('Colocate tests.\n');

    // A repository with `con.md` cannot be checked out on Windows
    for (const name of ['con', 'NUL.v2']) expect(() => createSteeringFile(dirs, 'workspace', { name, inclusion: 'always', body: '' })).toThrow('Windows keeps the name');

    const global = createSteeringFile(dirs, 'global', { name: 'tone', inclusion: 'manual', body: 'Be brief.' });
    expect(global.path).toBe(join(globalDir, 'tone.md'));

    deleteSteeringFile(dirs, saved);
    expect(existsSync(saved.path)).toBe(false);
    expect(() => deleteSteeringFile(dirs, { path: join(tmp, 'elsewhere.md'), scope: 'workspace' })).toThrow('outside');
  });

  it('validates names, patterns and descriptions', () => {
    const dirs = { projectRoot, globalDir };
    expect(isValidSteeringName('api-style_2.v1')).toBe(true);
    expect(isValidSteeringName('has space')).toBe(false);
    expect(isValidSteeringName('../escape')).toBe(false);
    expect(() => createSteeringFile(dirs, 'workspace', { name: 'bad name', inclusion: 'always', body: '' })).toThrow('Invalid steering name');
    expect(() => createSteeringFile(dirs, 'workspace', { name: 'fm', inclusion: 'fileMatch', body: '' })).toThrow('fileMatchPattern');
    expect(() => createSteeringFile(dirs, 'workspace', { name: 'au', inclusion: 'auto', body: '' })).toThrow('description');
  });
});

describe('updateFolderInstructions', () => {
  it('creates an always steering file and appends to sections', () => {
    const first = updateFolderInstructions(projectRoot, { content: '- Run tests with `bun test`.' });
    expect(first.action).toBe('created');
    expect(first.path).toBe(getFolderInstructionsPath(projectRoot));

    const second = updateFolderInstructions(projectRoot, { content: '- Never edit dist/.' });
    expect(second.action).toBe('appended');
    updateFolderInstructions(projectRoot, { section: 'Build', content: 'Use `bun run build`.' });

    const text = readFileSync(first.path, 'utf-8');
    const parsed = parseSteeringContent(text);
    expect(parsed.inclusion).toBe('always');
    expect(parsed.description).toBeTruthy();
    expect(text).toContain('## Learned facts\n\n- Run tests with `bun test`.\n- Never edit dist/.\n');
    expect(text).toContain('## Build\n\nUse `bun run build`.');
  });

  it('replaces and removes a section, keeping the others and user edits to the front matter', () => {
    updateFolderInstructions(projectRoot, { section: 'Build', content: 'OLD-BUILD' });
    updateFolderInstructions(projectRoot, { section: 'Style', content: 'tabs' });
    const path = getFolderInstructionsPath(projectRoot);
    writeFileSync(path, readFileSync(path, 'utf-8').replace('inclusion: always', 'inclusion: always\nname: folder-instructions'));

    expect(updateFolderInstructions(projectRoot, { section: 'build', content: 'new', mode: 'replace' }).action).toBe('replaced');
    let text = readFileSync(path, 'utf-8');
    expect(text).toContain('## Build\n\nnew\n');
    expect(text).not.toContain('OLD-BUILD');
    expect(text).toContain('name: folder-instructions');

    expect(updateFolderInstructions(projectRoot, { section: 'Build', content: '', mode: 'replace' }).action).toBe('removed');
    text = readFileSync(path, 'utf-8');
    expect(text).not.toContain('## Build');
    expect(text).toContain('## Style\n\ntabs');
  });

  it('rejects an empty append', () => {
    expect(() => updateFolderInstructions(projectRoot, { content: '   ' })).toThrow('content is required');
  });
});
