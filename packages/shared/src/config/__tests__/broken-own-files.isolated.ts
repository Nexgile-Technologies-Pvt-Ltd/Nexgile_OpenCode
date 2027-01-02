/**
 * Every file that the app keeps, broken one at a time in the ways that a power cut, a full disk and a person's hand break it (#2305). The app goes on, what
 * stands beside the broken one is still there, the file is named in `brokenFiles()`, and it is kept beside itself before the next save takes its place.
 *
 * In a process of its own: the folder of the app is chosen when `paths.ts` is loaded.
 */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';

const base = mkdtempSync(join(tmpdir(), 'broken-own-files-'));
const home = join(base, 'config');
const seed = join(base, 'seed');
process.env.NEXGILE_CONFIG_DIR = home;
mkdirSync(home, { recursive: true });
afterAll(() => rmSync(base, { recursive: true, force: true }));

const { brokenFiles, forgetBrokenFiles } = await import('../../utils/broken-files.ts');
const { addWorkspace, ensureConfigDir, getWorkspaces, loadStoredConfig, saveConfig, getSessionDraft, setSessionDraft } = await import('../storage.ts');
const { createWorkspaceAtPath, loadWorkspaceConfig, saveWorkspaceConfig } = await import('../../workspaces/storage.ts');
const { createLabel } = await import('../../labels/crud.ts');
const { listLabels } = await import('../../labels/storage.ts');
const { createStatus } = await import('../../statuses/crud.ts');
const { listStatuses } = await import('../../statuses/storage.ts');
const { listViews, saveViews } = await import('../../views/storage.ts');
const { loadPreferences, updatePreferences } = await import('../preferences.ts');
const { addTrustedFolder, listTrustedFolders } = await import('../trusted-folders.ts');
const { createProject, loadWorkspaceProjects, saveProjectConfig } = await import('../../projects/storage.ts');
const { loadWorkspaceSources, saveSourceConfig } = await import('../../sources/storage.ts');
const { createPage, loadWorkspacePages, savePageConfig } = await import('../../pages/storage.ts');
const { approveHookFingerprints, getApprovalStateByFingerprint } = await import('../../hooks/trust.ts');

// What the app keeps, twice of each, so that the other one can be looked for
ensureConfigDir();
saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null });
const [root, other] = ['first', 'second'].map(slug => {
  const rootPath = join(home, 'workspaces', slug);
  createWorkspaceAtPath(rootPath, slug);
  addWorkspace({ name: slug, rootPath });
  return rootPath;
}) as [string, string];
const source = (slug: string) => ({ id: slug, slug, name: slug, type: 'mcp', enabled: true, provider: slug, mcp: { url: `https://${slug}.test/mcp`, authType: 'none' }, createdAt: 1, updatedAt: 1 }) as never;
createLabel(root, { name: 'Urgent' });
createStatus(root, { label: 'Waiting', category: 'open' } as never);
saveViews(root, [{ id: 'mine', name: 'Mine', expression: 'true' } as never]);
updatePreferences({ name: 'Ada' });
addTrustedFolder('/srv/one');
setSessionDraft('chat-1', { text: 'half a sentence', attachments: [] } as never);
for (const slug of ['one', 'two']) { createProject(root, { name: slug } as never); saveSourceConfig(root, source(slug)); createPage(root, { name: slug } as never); }
approveHookFingerprints('/srv/one', [{ id: 'hook', fingerprint: 'abc' }]);
const wsConfig = loadWorkspaceConfig(root)!;
saveWorkspaceConfig(root, { ...wsConfig, defaults: { ...wsConfig.defaults, permissionMode: 'allow-all' } });
cpSync(home, seed, { recursive: true });

const names = (list: Array<{ config: { name: string } }>): string => list.map(({ config }) => config.name).sort().join(' ');
const projects = () => names(loadWorkspaceProjects(root));
const sources = () => names(loadWorkspaceSources(root));
const pages = () => names(loadWorkspacePages(root));
const approval = () => getApprovalStateByFingerprint('/srv/one', 'hook', () => 'abc');

interface Kept {
  file: string;
  /** What the app reads from it, in a word. */
  read: () => unknown;
  whole: unknown;
  /** What it reads while the file is broken. */
  without: unknown;
  /** Something that the person does next, which writes the file. */
  save: () => void;
}
const KEPT: Kept[] = [
  { file: 'workspaces/first/labels/config.json', read: () => listLabels(root).some(({ name }) => name === 'Urgent'), whole: true, without: false, save: () => { createLabel(root, { name: 'New' }); } },
  { file: 'workspaces/first/statuses/config.json', read: () => listStatuses(root).some(({ label }) => label === 'Waiting'), whole: true, without: false, save: () => { createStatus(root, { label: 'New', category: 'open' } as never); } },
  { file: 'workspaces/first/views.json', read: () => listViews(root).some(({ id }) => id === 'mine'), whole: true, without: false, save: () => saveViews(root, []) },
  { file: 'preferences.json', read: () => loadPreferences().name, whole: 'Ada', without: undefined, save: () => { updatePreferences({ timezone: 'UTC' }); } },
  { file: 'trusted-folders.json', read: () => listTrustedFolders().length, whole: 1, without: 0, save: () => { addTrustedFolder('/srv/two'); } },
  { file: 'drafts.json', read: () => getSessionDraft('chat-1')?.text, whole: 'half a sentence', without: undefined, save: () => setSessionDraft('chat-2', { text: 'x', attachments: [] } as never) },
  { file: 'hook-approvals.json', read: approval, whole: 'approved', without: 'pending', save: () => approveHookFingerprints('/srv/two', [{ id: 'h', fingerprint: 'x' }]) },
  { file: 'workspaces/first/projects/one/config.json', read: projects, whole: 'one two', without: 'two', save: () => saveProjectConfig(root, { ...loadWorkspaceProjects(root)[0]!.config, slug: 'one' }) },
  { file: 'workspaces/first/sources/one/config.json', read: sources, whole: 'one two', without: 'two', save: () => saveSourceConfig(root, source('one')) },
  { file: 'workspaces/first/artifacts/one/page.json', read: pages, whole: 'one two', without: 'two', save: () => savePageConfig(root, { ...loadWorkspacePages(root)[0]!.config, slug: 'one' }) },
];

const WAYS: Array<[string, (text: string) => string]> = [
  ['empty', () => ''],
  ['full of zeros', text => '\0'.repeat(text.length)],
  ['cut off', text => text.slice(0, 12)],
  ['with a mistake', text => text.replace(':', '=')],
  ['null', () => 'null'],
  ['a list', () => '[]'],
  ['a word', () => '"x"'],
];

const copiesOf = (file: string): string[] => readdirSync(dirname(file)).filter(name => name.startsWith(`${basename(file)}.broken-`)).map(name => readFileSync(join(dirname(file), name), 'utf-8'));

beforeEach(() => {
  rmSync(home, { recursive: true, force: true });
  cpSync(seed, home, { recursive: true });
  forgetBrokenFiles();
});

describe.each(KEPT.map(kept => [kept.file, kept] as const))('%s', (name, { read, whole, without, save }) => {
  const file = () => join(home, name);

  test('whole: it is read, nothing is noted, and a save leaves no copy', () => {
    expect(read()).toBe(whole);
    save();
    expect(brokenFiles()).toEqual([]);
    expect(copiesOf(file())).toEqual([]);
  });

  test.each(WAYS)('%s', (_, broken) => {
    const text = broken(readFileSync(file(), 'utf-8'));
    writeFileSync(file(), text);
    expect(read()).toBe(without);
    const isJson = ['null', '[]', '"x"'].includes(text);
    // The approvals are read by themselves: what is valid JSON there holds nothing that anybody could miss
    if (!(name === 'hook-approvals.json')) expect(brokenFiles().map(({ file: f, copy }) => [f, copy])).toEqual([[file(), undefined]]);
    save();
    if (name === 'hook-approvals.json' && isJson) return;
    expect(copiesOf(file())).toEqual([text]);
    expect(brokenFiles()).toMatchObject([{ file: file(), copy: expect.stringContaining('.broken-') }]);
    // Once is enough, and what stands there now is whole
    save();
    expect(copiesOf(file())).toHaveLength(1);
  });
});

describe('one wrong entry in a list', () => {
  const lists: [string, string, () => unknown[]][] = [
    ['workspaces/first/labels/config.json', 'labels', () => listLabels(root)],
    ['workspaces/first/statuses/config.json', 'statuses', () => listStatuses(root)],
    ['workspaces/first/views.json', 'views', () => listViews(root)],
  ];
  test.each(lists)('%s: the others stay, and the file is kept before the next change', (name, list, read) => {
    const file = join(home, name);
    const before = read();
    const config = JSON.parse(readFileSync(file, 'utf-8')) as Record<string, unknown[]>;
    for (const odd of [null, 5, 'x', [], {}, { id: 'no-name' }, { ...(config[list]![0] as object), id: 7 }]) {
      const text = JSON.stringify({ ...config, [list]: [odd, ...config[list]!] });
      writeFileSync(file, text);
      expect(read()).toEqual(before);
      expect(brokenFiles().map(one => one.file)).toEqual([file]);
      KEPT.find(one => one.file === name)!.save();
      expect(copiesOf(file)).toEqual([text]);
      rmSync(home, { recursive: true, force: true });
      cpSync(seed, home, { recursive: true });
      forgetBrokenFiles();
    }
  });

  test('also among the labels below a label', () => {
    const file = join(home, 'workspaces/first/labels/config.json');
    const config = JSON.parse(readFileSync(file, 'utf-8')) as { labels: { id: string; children?: unknown[] }[] };
    const names = () => listLabels(root).map(({ id, children }) => [id, children?.map(child => child.id)]);
    const before = names();
    for (const label of config.labels) if (label.children) label.children = [null, ...label.children, { id: 'x' }];
    writeFileSync(file, JSON.stringify(config));
    expect(names()).toEqual(before);
    expect(brokenFiles()).toHaveLength(1);
    config.labels[0]!.children = 'x' as never;
    writeFileSync(file, JSON.stringify(config));
    expect(names()).toEqual([[before[0]![0], []], ...before.slice(1)]);
  });
});

describe('config.json of the app', () => {
  const file = join(home, 'config.json');

  test.each(WAYS)('%s: every workspace is still there, and the next save keeps the broken one', (_, broken) => {
    const text = broken(readFileSync(file, 'utf-8'));
    writeFileSync(file, text);
    expect(getWorkspaces().map(({ rootPath }) => rootPath)).toEqual(expect.arrayContaining([root, other]));
    saveConfig({ ...loadStoredConfig()!, notificationsEnabled: false });
    expect(copiesOf(file)).toEqual([text]);
    expect(loadStoredConfig()!.notificationsEnabled).toBe(false);
  });

  test('without what was last saved, the newest copy of the days before counts', () => {
    const before = readFileSync(file, 'utf-8');
    rmSync(`${file}.last-saved`);
    writeFileSync(`${file}.bak-2026-12-30`, '{"workspaces":[]}');
    writeFileSync(`${file}.bak-2026-12-31`, before);
    writeFileSync(file, '');
    expect(getWorkspaces().map(({ rootPath }) => rootPath)).toEqual(expect.arrayContaining([root, other]));
  });

  test('the second copy is as new as config.json, and nobody else may read it', () => {
    const copy = `${file}.last-saved`;
    chmodSync(file, 0o600);
    rmSync(copy);
    saveConfig(loadStoredConfig()!);
    expect(readFileSync(copy, 'utf-8')).toBe(readFileSync(file, 'utf-8'));
    if (process.platform !== 'win32') expect(statSync(copy).mode & 0o777).toBe(0o600);
  });

  test('one wrong entry does not take the others away', () => {
    const config = JSON.parse(readFileSync(file, 'utf-8'));
    writeFileSync(file, JSON.stringify({ ...config, workspaces: [null, 7, { id: 'x' }, ...config.workspaces], llmConnections: [null, { slug: 'kept', name: 'Kept', providerType: 'anthropic', authType: 'api_key' }] }));
    expect(loadStoredConfig()!.workspaces.map(({ rootPath }) => rootPath)).toEqual(expect.arrayContaining([root, other]));
    expect(loadStoredConfig()!.llmConnections!.map(({ slug }) => slug)).toEqual(['kept']);
    expect(brokenFiles().map(({ file: f }) => f)).toEqual([file]);
  });

  test('at the start it is written again before anybody reads it by themselves', async () => {
    const before = loadStoredConfig()!;
    const start = async () => {
      const started = Bun.spawn([process.execPath, '-e', `
      const { ensureConfigDir, getWorkspaces } = await import(${JSON.stringify(join(import.meta.dir, '../storage.ts'))});
      const { brokenFiles } = await import(${JSON.stringify(join(import.meta.dir, '../../utils/broken-files.ts'))});
      ensureConfigDir();
      console.log(JSON.stringify({ workspaces: getWorkspaces().length, broken: brokenFiles() }));
    `], { env: { ...process.env, NEXGILE_CONFIG_DIR: home }, stdout: 'pipe', stderr: 'inherit' });
      return JSON.parse((await new Response(started.stdout).text()).trim().split('\n').at(-1)!);
    };
    // Written by hand since the app saved it: the start takes that for the copy
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf-8')), notificationsEnabled: false }));
    expect(await start()).toEqual({ workspaces: before.workspaces.length, broken: [] });
    writeFileSync(file, '\0'.repeat(400));
    const said = await start();
    expect(JSON.parse(readFileSync(file, 'utf-8')).notificationsEnabled).toBe(false);
    expect(said).toMatchObject({ workspaces: before.workspaces.length, broken: [{ file, copy: expect.stringContaining('config.json.broken-') }] });
    expect(JSON.parse(readFileSync(file, 'utf-8')).workspaces).toHaveLength(before.workspaces.length);
    expect(copiesOf(file)).toEqual(['\0'.repeat(400)]);
  });
});

describe('config.json of a workspace', () => {
  const file = join(root, 'config.json');

  test.each(WAYS)('%s: the workspace has its settings again, and they can be changed', (_, broken) => {
    const text = broken(readFileSync(file, 'utf-8'));
    writeFileSync(file, text);
    const config = loadWorkspaceConfig(root)!;
    expect(config).toMatchObject({ id: expect.any(String), name: expect.any(String), slug: expect.any(String) });
    // What a person had opened for every chat is not taken for granted
    expect(config.defaults?.permissionMode).not.toBe('allow-all');
    saveWorkspaceConfig(root, config);
    expect(copiesOf(file)).toEqual([text]);
    expect(loadWorkspaceConfig(other)!.name).toBe('second');
  });

  test('cut off near its end: what stands before that counts', () => {
    const text = readFileSync(file, 'utf-8');
    writeFileSync(file, text.slice(0, -4));
    expect(loadWorkspaceConfig(root)).toMatchObject({ id: wsConfig.id, name: 'first', defaults: { permissionMode: 'allow-all' } });
  });
});
