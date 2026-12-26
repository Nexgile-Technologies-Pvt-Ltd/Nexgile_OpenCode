/**
 * MSH-05 (#111): custom modes in `<config>/custom_modes.yaml` and the folder's `.nexgilemodes`,
 * changed built-in texts with Reset to default, Export / Import with rules files, and the
 * checks a mode must pass (slug format, unique slug and name).
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import {
  checkDeleteCustomMode,
  deleteCustomMode,
  exportMode,
  getFolderModesPath,
  getGlobalCustomModesPath,
  ensureRulesFile,
  importModes,
  listModes,
  loadCustomModes,
  loadSessionModes,
  modeRulesFolderHasContent,
  resetModePromptField,
  saveCustomMode,
  saveGlobalModeInstructions,
  saveModePrompt,
} from '../custom-modes-store.ts';
import { freshModeName, generateModeSlug, modeNamedLike, modeSchemaErrors, withModePrompt } from '../custom-modes.ts';
import { getAllModes, getModeBySlug, listedModes, resolveSessionMode } from '../builtin.ts';
import { getModePromptSection } from '../prompt.ts';
import { getSessionModePromptSection } from '../session-prompt.ts';
import { addTrustedFolder } from '../../config/trusted-folders.ts';
import type { ModeConfig } from '../types.ts';

let dir: string;
let configDir: string;
let folder: string;
let otherFolder: string;
let savedEnv: string | undefined;

const REVIEWER: ModeConfig = {
  slug: 'docs-writer',
  name: 'Docs Writer',
  roleDefinition: 'You write documentation.',
  description: 'Write docs',
  groups: ['read', ['edit', { fileRegex: '\\.md$', description: 'Markdown files' }]],
  source: 'project',
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'custom-modes-'));
  configDir = join(dir, 'config');
  folder = join(dir, 'repo');
  otherFolder = join(dir, 'other');
  mkdirSync(folder, { recursive: true });
  mkdirSync(otherFolder, { recursive: true });
  savedEnv = process.env.NEXGILE_CONFIG_DIR;
  process.env.NEXGILE_CONFIG_DIR = configDir;
});

afterEach(() => {
  if (savedEnv === undefined) delete process.env.NEXGILE_CONFIG_DIR;
  else process.env.NEXGILE_CONFIG_DIR = savedEnv;
  rmSync(dir, { recursive: true, force: true });
});

const here = { projectRoot: () => ({ projectRoot: folder, projectTrusted: true }) };

describe('custom modes on disk', () => {
  it('a folder mode is written to .nexgilemodes and resolves as the session mode', () => {
    saveCustomMode(REVIEWER.slug, REVIEWER, here.projectRoot(), { isNew: true });
    const file = getFolderModesPath(folder);
    const written = parseYaml(readFileSync(file, 'utf-8'));
    expect(written.customModes).toHaveLength(1);
    expect(written.customModes[0]).toMatchObject({ slug: 'docs-writer', name: 'Docs Writer', roleDefinition: 'You write documentation.' });
    expect(written.customModes[0].source).toBeUndefined();

    const modes = loadSessionModes(here.projectRoot());
    expect(listedModes(getAllModes(modes)).map(m => m.slug)).toContain('docs-writer');
    expect(resolveSessionMode('docs-writer', modes)).toMatchObject({ name: 'Docs Writer', source: 'project' });
    // Without the folder it is not there; in an untrusted one it loads without a model (MSH-06)
    expect(getModeBySlug('docs-writer', loadSessionModes({}))).toBeUndefined();
    expect(getModeBySlug('docs-writer', loadSessionModes({ projectRoot: folder, projectTrusted: false }))).toMatchObject({ name: 'Docs Writer' });
  });

  it('a global mode goes to custom_modes.yaml; a folder mode of the same slug wins', () => {
    saveCustomMode('docs-writer', { ...REVIEWER, source: 'global', name: 'Global Docs' }, {}, { isNew: true });
    expect(existsSync(getGlobalCustomModesPath())).toBe(true);
    writeFileSync(getFolderModesPath(folder), 'customModes:\n  - slug: docs-writer\n    name: Folder Docs\n    roleDefinition: Folder role\n    groups: [read]\n');
    const { modes } = loadCustomModes(here.projectRoot());
    expect(modes.map(m => [m.slug, m.name, m.source])).toEqual([['docs-writer', 'Folder Docs', 'project']]);
    expect(loadCustomModes({}).modes.map(m => m.name)).toEqual(['Global Docs']);
  });

  it('refuses a slug or name another mode uses, and a bad slug', () => {
    saveCustomMode(REVIEWER.slug, REVIEWER, here.projectRoot(), { isNew: true });
    expect(() => saveCustomMode('docs-writer', { ...REVIEWER, name: 'Other' }, here.projectRoot(), { isNew: true })).toThrow(/already used by the mode "Docs Writer"/);
    expect(() => saveCustomMode('code', { ...REVIEWER, slug: 'code', name: 'My Code' }, here.projectRoot(), { isNew: true })).toThrow(/already used by the mode "Code"/);
    expect(() => saveCustomMode('x', { ...REVIEWER, slug: 'x', name: 'docs writer' }, here.projectRoot(), { isNew: true })).toThrow(/A mode named "docs writer" already exists/);
    expect(() => saveCustomMode('bad slug', { ...REVIEWER, slug: 'bad slug', name: 'Bad' }, here.projectRoot(), { isNew: true })).toThrow(/Slug must contain only letters, numbers and dashes/);
    expect(modeSchemaErrors({ ...REVIEWER, slug: 'a_b', name: '' })).toMatchObject({ slug: expect.any(String), name: 'Name is required' });
  });

  it('refuses a new mode whose slug or name is too long, and goes on working with one that a file holds', () => {
    const long = 'x'.repeat(101);
    expect(() => saveCustomMode('x'.repeat(65), { ...REVIEWER, slug: 'x'.repeat(65), name: 'Short' }, here.projectRoot(), { isNew: true })).toThrow('The slug is longer than 64 characters.');
    expect(() => saveCustomMode('docs-writer', { ...REVIEWER, name: long }, here.projectRoot(), { isNew: true })).toThrow('The name is longer than 100 characters.');
    saveCustomMode('docs-writer', { ...REVIEWER, name: '🚨'.repeat(100) }, here.projectRoot(), { isNew: true });
    expect(() => saveCustomMode('docs-writer', { ...REVIEWER, name: long }, here.projectRoot())).toThrow('The name is longer than 100 characters.');

    writeFileSync(join(folder, '.nexgilemodes'), JSON.stringify({ customModes: [{ slug: 's'.repeat(70), name: long, roleDefinition: 'Old', groups: ['read'] }] }));
    const [old] = loadCustomModes(here.projectRoot()).modes;
    expect(saveCustomMode(old!.slug, { ...old!, roleDefinition: 'New' }, here.projectRoot()).roleDefinition).toBe('New');
  });

  it('rename keeps the mode in place; delete removes it and its rules folder', async () => {
    saveCustomMode('first', { ...REVIEWER, slug: 'first', name: 'First' }, here.projectRoot(), { isNew: true });
    saveCustomMode(REVIEWER.slug, REVIEWER, here.projectRoot(), { isNew: true });
    saveCustomMode('first', { ...REVIEWER, slug: 'first', name: 'Renamed' }, here.projectRoot());
    expect(loadCustomModes(here.projectRoot()).modes.map(m => m.name)).toEqual(['Renamed', 'Docs Writer']);
    expect(() => saveCustomMode('first', { ...REVIEWER, slug: 'first', name: 'Docs Writer' }, here.projectRoot())).toThrow(/already exists/);

    const rules = join(folder, '.nexgile', 'rules-docs-writer');
    mkdirSync(rules, { recursive: true });
    writeFileSync(join(rules, 'rules.md'), 'Use short sentences.');
    expect(checkDeleteCustomMode('docs-writer', here.projectRoot())).toEqual({ rulesFolderPath: rules });
    expect(modeRulesFolderHasContent('docs-writer', here.projectRoot())).toBe(true);
    await deleteCustomMode('docs-writer', here.projectRoot());
    expect(loadCustomModes(here.projectRoot()).modes.map(m => m.slug)).toEqual(['first']);
    expect(existsSync(rules)).toBe(false);
    await expect(deleteCustomMode('docs-writer', here.projectRoot())).rejects.toThrow('Mode not found');
  });

  it('deleting a mode that the folder and Global both hold says so first', async () => {
    saveCustomMode(REVIEWER.slug, { ...REVIEWER, source: 'global' }, here.projectRoot(), { isNew: true });
    expect(checkDeleteCustomMode(REVIEWER.slug, here.projectRoot())).toEqual({});
    writeFileSync(join(folder, '.nexgilemodes'), readFileSync(join(configDir, 'custom_modes.yaml'), 'utf-8'));
    expect(checkDeleteCustomMode(REVIEWER.slug, here.projectRoot())).toEqual({ alsoGlobal: true });
    await deleteCustomMode(REVIEWER.slug, here.projectRoot());
    expect(loadCustomModes(here.projectRoot()).modes.map(m => m.slug)).toEqual([]);
  });

  it('the rules links create the rules file (empty) and keep one that exists', () => {
    const modeFile = ensureRulesFile('docs-writer', 'project', here.projectRoot());
    expect(modeFile).toBe(join(folder, '.nexgile', 'rules-docs-writer', 'rules.md'));
    expect(readFileSync(modeFile, 'utf-8')).toBe('');
    writeFileSync(modeFile, 'Kept.');
    expect(ensureRulesFile('docs-writer', 'project', here.projectRoot())).toBe(modeFile);
    expect(readFileSync(modeFile, 'utf-8')).toBe('Kept.');
    expect(ensureRulesFile(null, 'project', here.projectRoot())).toBe(join(folder, '.nexgile', 'rules', 'rules.md'));
    expect(ensureRulesFile(null, 'global', here.projectRoot())).toBe(join(configDir, 'rules', 'rules.md'));
    expect(ensureRulesFile('docs-writer', 'global', here.projectRoot())).toBe(join(configDir, 'rules-docs-writer', 'rules.md'));
    expect(() => ensureRulesFile(null, 'project', {})).toThrow('Open a folder');
    expect(() => ensureRulesFile('bad slug', 'project', here.projectRoot())).toThrow('not a valid mode slug');
  });

  it('keeps entries and keys of the file it does not understand', () => {
    writeFileSync(getFolderModesPath(folder), 'note: kept\ncustomModes:\n  - slug: keep-me\n    name: Keep\n    roleDefinition: r\n    groups: [read]\n');
    saveCustomMode(REVIEWER.slug, REVIEWER, here.projectRoot(), { isNew: true });
    const written = parseYaml(readFileSync(getFolderModesPath(folder), 'utf-8'));
    expect(written.note).toBe('kept');
    expect(written.customModes.map((m: { slug: string }) => m.slug)).toEqual(['keep-me', 'docs-writer']);
  });

  it('reads a .nexgilemodes written as JSON, and reports a broken file', () => {
    writeFileSync(getFolderModesPath(folder), JSON.stringify({ customModes: [{ slug: 'json-mode', name: 'JSON', roleDefinition: 'r', groups: ['read'] }] }));
    expect(loadCustomModes(here.projectRoot()).modes.map(m => m.slug)).toEqual(['json-mode']);
    writeFileSync(getFolderModesPath(folder), 'customModes:\n  - slug: "bad slug"\n    name: X\n    roleDefinition: r\n    groups: [read]\n');
    const listing = listModes({ projectRoot: folder, projectTrusted: true });
    expect(listing.customModes).toEqual([]);
    expect(listing.errors[0]).toContain('Slug must contain only letters, numbers and dashes');
  });
});

describe('changed built-in texts (Reset to default)', () => {
  it('a changed role definition is used, and Reset to default restores the built-in one', () => {
    const builtin = getModeBySlug('code')!;
    saveModePrompt('code', { roleDefinition: 'You are a careful engineer.', whenToUse: builtin.whenToUse });
    expect(resolveSessionMode('code', loadSessionModes({})).roleDefinition).toBe('You are a careful engineer.');
    // The unchanged text was not stored
    expect(listModes({ projectRoot: folder }).modePrompts).toEqual({ code: { roleDefinition: 'You are a careful engineer.' } });
    // It stays a built-in mode
    expect(resolveSessionMode('code', loadSessionModes({})).source).toBeUndefined();

    resetModePromptField('code', 'roleDefinition');
    expect(resolveSessionMode('code', loadSessionModes({})).roleDefinition).toBe(builtin.roleDefinition);
    expect(listModes({ projectRoot: folder }).modePrompts).toEqual({});
  });

  it('withModePrompt maps legacy slugs and drops empty texts', () => {
    expect(withModePrompt({}, 'ask', { description: 'Answers', roleDefinition: '' })).toEqual({ chat: { description: 'Answers' } });
  });

  it('Custom Instructions for All Modes reach the mode section', () => {
    saveGlobalModeInstructions('Always answer in British English.');
    const section = getSessionModePromptSection('chat', { workspaceRootPath: folder });
    expect(section).toContain('Global Instructions:\nAlways answer in British English.');
    expect(section.indexOf('Global Instructions')).toBeLessThan(section.indexOf('Mode-specific Instructions'));
  });

  it('the mode section of a custom mode carries its role and instructions', () => {
    saveCustomMode(REVIEWER.slug, { ...REVIEWER, customInstructions: 'Link every page.' }, here.projectRoot(), { isNew: true });
    // Untrusted: the folder's modes load too (MSH-06), without a model and rules
    expect(getSessionModePromptSection('docs-writer', { workspaceRootPath: folder })).toContain('<mode slug="docs-writer"');
    addTrustedFolder(folder);
    const section = getSessionModePromptSection('docs-writer', { workspaceRootPath: folder });
    expect(section).toContain('<mode slug="docs-writer" name="Docs Writer">');
    expect(section).toContain('You write documentation.');
    expect(section).toContain('Mode-specific Instructions:\nLink every page.');
    expect(section).toContain('File edits are limited to: Markdown files');
    expect(getModePromptSection(resolveSessionMode('docs-writer', loadSessionModes(here.projectRoot())))).toContain('You write documentation.');
  });
});

describe('Export / Import', () => {
  it('exports YAML with the rules files; importing it in another folder recreates the mode', () => {
    saveCustomMode(REVIEWER.slug, REVIEWER, here.projectRoot(), { isNew: true });
    const rules = join(folder, '.nexgile', 'rules-docs-writer');
    mkdirSync(join(rules, 'more'), { recursive: true });
    writeFileSync(join(rules, 'rules.md'), 'Use short sentences.\n');
    writeFileSync(join(rules, 'more', 'style.md'), 'Sentence case headings.');

    const exported = exportMode('docs-writer', here.projectRoot());
    expect(exported).toMatchObject({ ok: true, fileName: 'docs-writer-export.yaml' });
    const data = parseYaml(exported.yaml!);
    expect(data.customModes[0]).toMatchObject({ slug: 'docs-writer', name: 'Docs Writer', source: 'project' });
    expect(data.customModes[0].rulesFiles).toEqual([
      { relativePath: 'more/style.md', content: 'Sentence case headings.' },
      { relativePath: 'rules.md', content: 'Use short sentences.' },
    ]);

    const other = { projectRoot: otherFolder, projectTrusted: true };
    expect(getModeBySlug('docs-writer', loadSessionModes(other))).toBeUndefined();
    const imported = importModes(exported.yaml!, 'project', other);
    expect(imported).toMatchObject({ ok: true, slug: 'docs-writer', replaced: [] });
    expect(resolveSessionMode('docs-writer', loadSessionModes(other))).toMatchObject({ name: 'Docs Writer', roleDefinition: 'You write documentation.' });
    expect(readFileSync(join(otherFolder, '.nexgile', 'rules-docs-writer', 'more', 'style.md'), 'utf-8')).toBe('Sentence case headings.');

    // Importing again replaces it
    expect(importModes(exported.yaml!, 'project', other).replaced).toEqual(['docs-writer']);
    expect(loadCustomModes(other).modes).toHaveLength(1);
  });

  it('exports a built-in mode with its changed texts, and imports as Global', () => {
    saveModePrompt('debug', { customInstructions: 'Check the logs first.' });
    const exported = exportMode('debug', {});
    expect(parseYaml(exported.yaml!).customModes[0]).toMatchObject({ slug: 'debug', name: 'Debug', customInstructions: 'Check the logs first.' });
    expect(importModes(exported.yaml!, 'global', {})).toMatchObject({ ok: true, slug: 'debug' });
    expect(loadCustomModes({}).modes[0]).toMatchObject({ slug: 'debug', source: 'global', customInstructions: 'Check the logs first.' });
  });

  it('refuses a broken file and keeps rule files inside the rules folder', () => {
    expect(importModes('customModes: [', 'project', here.projectRoot())).toMatchObject({ ok: false, error: expect.stringContaining('Invalid YAML format') });
    expect(importModes('other: 1', 'project', here.projectRoot())).toMatchObject({ ok: false, error: expect.stringContaining("Expected 'customModes'") });
    expect(importModes('customModes:\n  - slug: "a b"\n    name: A\n    roleDefinition: r\n    groups: [read]\n', 'project', here.projectRoot()).ok).toBe(false);
    // Each mistake names its field
    expect(importModes('customModes:\n  - slug: notes\n    name: Notes\n', 'project', here.projectRoot()).error).toMatch(/for notes: roleDefinition: .+, groups: /);
    const evil = 'customModes:\n  - slug: safe\n    name: Safe\n    roleDefinition: r\n    groups: [read]\n    rulesFiles:\n      - relativePath: ../../escape.md\n        content: nope\n      - relativePath: ok.md\n        content: fine\n';
    expect(importModes(evil, 'project', here.projectRoot()).ok).toBe(true);
    expect(existsSync(join(dir, 'escape.md'))).toBe(false);
    expect(readFileSync(join(folder, '.nexgile', 'rules-safe', 'ok.md'), 'utf-8')).toBe('fine');
  });
});

describe('names and slugs', () => {
  it('generates slugs and free names like the Coding Agent', () => {
    expect(generateModeSlug('My New Mode!')).toBe('my-new-mode');
    expect(generateModeSlug('Mode', 2)).toBe('mode-2');
    expect(freshModeName([])).toEqual({ name: 'New Custom Mode', slug: 'new-custom-mode' });
    expect(freshModeName([{ ...REVIEWER, slug: 'new-custom-mode', name: 'New Custom Mode' }])).toEqual({ name: 'New Custom Mode 2', slug: 'new-custom-mode-2' });
    expect(modeNamedLike(getAllModes(), 'code')?.slug).toBe('code');
    expect(modeNamedLike(getAllModes(), 'Code', 'code')).toBeUndefined();
  });
});

describe('mode files besides .nexgilemodes (MSH-06)', () => {
  const agentFile = (slug: string, extra = '') => `---\nslug: ${slug}\nname: ${slug} agent\nroleDefinition: From the agent file.\ngroups: [read]\n${extra}---\nBody of ${slug}.\n`;

  it('reads agent files and .roomodes in tiers; .nexgilemodes wins over a folder agent file', () => {
    saveCustomMode(REVIEWER.slug, REVIEWER, here.projectRoot(), { isNew: true });
    mkdirSync(join(configDir, 'agents'), { recursive: true });
    writeFileSync(join(configDir, 'agents', 'global-agent.md'), agentFile('global-agent'));
    mkdirSync(join(folder, '.nexgile', 'agents'), { recursive: true });
    writeFileSync(join(folder, '.nexgile', 'agents', 'docs-writer.md'), agentFile('docs-writer'));
    writeFileSync(join(folder, '.nexgile', 'agents', 'folder-agent.md'), agentFile('folder-agent', 'colour: red\n'));
    writeFileSync(join(folder, '.roomodes'), JSON.stringify({ customModes: [{ slug: 'roo-mode', name: 'Roo', roleDefinition: 'R', groups: ['read'] }, { slug: 'folder-agent', name: 'Roo copy', roleDefinition: 'R', groups: ['read'] }] }));

    const listing = listModes(here.projectRoot());
    const bySlug = Object.fromEntries(listing.customModes.map(mode => [mode.slug, mode]));
    expect(bySlug['docs-writer']!.name).toBe('Docs Writer');
    expect(bySlug['folder-agent']).toMatchObject({ name: 'folder-agent agent', customInstructions: 'Body of folder-agent.', source: 'project' });
    expect(bySlug['roo-mode']).toMatchObject({ origin: 'roo', source: 'project' });
    expect(bySlug['global-agent']).toMatchObject({ source: 'global' });
    expect(listing.definitions['docs-writer']!.kind).toBe('nexgilemodes');
    expect(listing.definitions['folder-agent']!.kind).toBe('agent');
    expect(listing.definitions['roo-mode']!.kind).toBe('foreign');
    expect(listing.definitions['global-agent']!.kind).toBe('agent');
    expect(listing.warnings.some(warning => warning.includes('Unknown key "colour" is ignored'))).toBe(true);
  });

  it('another tool\'s mode and a global agent file are not changed here; delete says where the mode is', async () => {
    mkdirSync(join(configDir, 'agents'), { recursive: true });
    writeFileSync(join(configDir, 'agents', 'global-agent.md'), agentFile('global-agent'));
    writeFileSync(join(folder, '.roomodes'), JSON.stringify({ customModes: [{ slug: 'roo-mode', name: 'Roo', roleDefinition: 'R', groups: ['read'] }] }));
    const roo = loadCustomModes(here.projectRoot()).modes.find(mode => mode.slug === 'roo-mode')!;
    expect(() => saveCustomMode('roo-mode', { ...roo, roleDefinition: 'Changed' }, here.projectRoot())).toThrow("another tool's file");
    const global = loadCustomModes(here.projectRoot()).modes.find(mode => mode.slug === 'global-agent')!;
    expect(() => saveCustomMode('global-agent', { ...global, roleDefinition: 'Changed' }, here.projectRoot())).toThrow('Change it in that file');
    await expect(deleteCustomMode('roo-mode', here.projectRoot())).rejects.toThrow('Delete it there');
    expect(readFileSync(join(folder, '.roomodes'), 'utf-8')).toContain('roo-mode');
  });

  it('deleting a mode defined by agent files names them, then moves them to the trash with its rules folder', async () => {
    mkdirSync(join(configDir, 'agents'), { recursive: true });
    const globalAgent = join(configDir, 'agents', 'helper.md');
    writeFileSync(globalAgent, agentFile('helper'));
    mkdirSync(join(folder, '.nexgile', 'agents'), { recursive: true });
    const folderAgent = join(folder, '.nexgile', 'agents', 'helper.md');
    writeFileSync(folderAgent, agentFile('helper'));
    const rules = join(folder, '.nexgile', 'rules-helper');
    mkdirSync(rules, { recursive: true });
    writeFileSync(join(rules, 'rules.md'), 'Rule.');
    expect(checkDeleteCustomMode('helper', here.projectRoot())).toEqual({ rulesFolderPath: rules, agentFilePaths: [folderAgent, globalAgent] });

    const trashed: string[] = [];
    await deleteCustomMode('helper', here.projectRoot(), async file => { trashed.push(file); rmSync(file); });
    expect(trashed).toEqual([folderAgent, globalAgent]);
    expect(existsSync(rules)).toBe(false);
    expect(loadCustomModes(here.projectRoot()).modes.some(mode => mode.slug === 'helper')).toBe(false);

    // No trash (or a trash that fails): the file is deleted
    writeFileSync(globalAgent, agentFile('helper'));
    await deleteCustomMode('helper', here.projectRoot(), async () => { throw new Error('no trash') });
    expect(existsSync(globalAgent)).toBe(false);
  });

  it('an untrusted folder\'s modes load without their model and never replace a built-in or global mode', () => {
    mkdirSync(join(folder, '.nexgile', 'agents'), { recursive: true });
    writeFileSync(join(folder, '.nexgile', 'agents', 'fast.md'), agentFile('fast', 'model: other-model\n'));
    writeFileSync(join(folder, '.nexgile', 'agents', 'code.md'), agentFile('code'));
    const untrusted = { projectRoot: folder, projectTrusted: false };
    const loaded = loadCustomModes(untrusted);
    expect(loaded.modes.find(mode => mode.slug === 'fast')!.model).toBeUndefined();
    expect(loaded.modes.find(mode => mode.slug === 'code')).toBeUndefined();
    expect(loaded.warnings.some(warning => warning.includes('model "other-model" is ignored because this folder is not trusted'))).toBe(true);
    expect(loaded.warnings.some(warning => warning.includes('Mode "code" is not used'))).toBe(true);
    // Trusted, the model applies and the folder may replace a built-in
    const trusted = loadCustomModes(here.projectRoot());
    expect(trusted.modes.find(mode => mode.slug === 'fast')!.model).toBe('other-model');
    expect(trusted.modes.find(mode => mode.slug === 'code')).toBeDefined();
  });
});
