/**
 * PRJ-01: New project the Cowork way — create with starting context, and
 * "Import from project" (instructions, files and links; never sessions or memory).
 */
import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  addProjectLibraryFiles,
  addProjectLibraryFolder,
  getProjectLibraryPath,
  listProjectLibrary,
  replaceProjectLibraryItem,
  saveSessionOutputToLibrary,
} from '../library.ts';
import {
  addProjectContextUrl,
  appendProjectMemoryEntry,
  copyProjectContext,
  createProject,
  createProjectWithContext,
  getProjectAssetsPath,
  getProjectMemoryPath,
  getProjectPath,
  listProjectAssets,
  listProjectContextUrls,
  loadProjectConfig,
  loadWorkspaceProjects,
  uploadProjectAsset,
} from '../storage.ts';

let tempDir: string;
let workspaceRoot: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'projects-create-'));
  workspaceRoot = join(tempDir, 'workspace');
});

afterEach(() => {
  if (tempDir && existsSync(tempDir)) rmSync(tempDir, { recursive: true, force: true });
});

/** A source project with instructions, two files, two links, memory and a session folder. */
function makeSource() {
  const source = createProject(workspaceRoot, { name: 'Source', details: 'Always answer in French.', color: '#6366f1' });
  uploadProjectAsset(workspaceRoot, source.slug, { filename: 'brief.md', text: '# Brief' });
  uploadProjectAsset(workspaceRoot, source.slug, { filename: 'logo.png', base64: Buffer.from([1, 2, 3]).toString('base64') });
  addProjectContextUrl(workspaceRoot, source.slug, { url: 'https://example.com/spec', title: 'Spec', note: 'read first' });
  addProjectContextUrl(workspaceRoot, source.slug, { url: 'https://example.com/faq' });
  appendProjectMemoryEntry(workspaceRoot, source.slug, 'note', 'The user prefers tabs.');
  return source;
}

function snapshotProjectFolder(slug: string): Record<string, string> {
  const root = getProjectPath(workspaceRoot, slug);
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      else out[p.slice(root.length)] = readFileSync(p, 'base64');
    }
  };
  walk(root);
  return out;
}

describe('createProject', () => {
  it('keeps the colour it was given (the RPC used to drop it)', () => {
    const project = createProject(workspaceRoot, { name: 'Coloured', color: '#ff0000' });
    expect(loadProjectConfig(workspaceRoot, project.slug)?.color).toBe('#ff0000');
  });

  it('keeps "Threads open pull requests on GitHub" when the form sends it (THR-02)', () => {
    const off = createProjectWithContext(workspaceRoot, { name: 'No PRs', threadsOpenPullRequests: false });
    expect(loadProjectConfig(workspaceRoot, off.slug)?.threadsOpenPullRequests).toBe(false);
    const on = createProjectWithContext(workspaceRoot, { name: 'PRs', threadsOpenPullRequests: true });
    expect(loadProjectConfig(workspaceRoot, on.slug)?.threadsOpenPullRequests).toBe(true);
    // Absent (Threads off): nothing stored, which reads as on.
    const unset = createProject(workspaceRoot, { name: 'Plain' });
    expect('threadsOpenPullRequests' in (loadProjectConfig(workspaceRoot, unset.slug) ?? {})).toBe(false);
  });
});

describe('createProjectWithContext', () => {
  it('"Use an existing folder": stores the folder, instructions, files and links in one step', () => {
    const folder = join(tempDir, 'my-app');
    mkdirSync(folder);
    const file = join(tempDir, 'notes.txt');
    writeFileSync(file, 'hello');

    const project = createProjectWithContext(workspaceRoot, {
      name: 'My app',
      workingDirectory: folder,
      details: 'Use bun.',
      assets: [{ filename: 'notes.txt', sourcePath: file }],
      contextUrls: [{ url: 'docs.example.com/guide', title: 'Guide' }],
    });

    const config = loadProjectConfig(workspaceRoot, project.slug)!;
    expect(config.workingDirectory).toBe(folder);
    expect(config.details).toBe('Use bun.');
    expect(listProjectAssets(workspaceRoot, project.slug).map(a => a.filename)).toEqual(['notes.txt']);
    expect(readFileSync(join(getProjectAssetsPath(workspaceRoot, project.slug), 'notes.txt'), 'utf-8')).toBe('hello');
    expect(listProjectContextUrls(workspaceRoot, project.slug).map(u => u.url)).toEqual(['https://docs.example.com/guide']);
    // The picked file itself is copied, never moved.
    expect(readFileSync(file, 'utf-8')).toBe('hello');
  });

  it('gives up a file uploaded from the browser only when the project stands, so a failed creation can be tried again', () => {
    const folder = join(workspaceRoot, '.nexgile', 'uploads', '3f1c9a52-7c1e-4d0b-9a55-0c6f2d9f4b11');
    mkdirSync(folder, { recursive: true });
    const upload = join(folder, 'brief.txt');
    writeFileSync(upload, 'the brief');
    const picked = { filename: 'brief.txt', sourcePath: upload };

    expect(() => createProjectWithContext(workspaceRoot, { name: 'My app', assets: [picked, { filename: 'empty.txt' }] })).toThrow();
    expect(readFileSync(upload, 'utf-8')).toBe('the brief');

    const project = createProjectWithContext(workspaceRoot, { name: 'My app', assets: [picked] });
    expect(readFileSync(join(getProjectAssetsPath(workspaceRoot, project.slug), 'brief.txt'), 'utf-8')).toBe('the brief');
    expect(existsSync(folder)).toBe(false);
    expect(listProjectLibrary(workspaceRoot, project.slug)[0]!.sourceGone).toBeUndefined();
  });

  it('"Import from project": copies instructions, files and links, not memory or sessions, and leaves the source unchanged', () => {
    const source = makeSource();
    // Something session-like next to the project that must never travel along.
    writeFileSync(join(getProjectPath(workspaceRoot, source.slug), 'sessions.json'), '[]');
    const before = snapshotProjectFolder(source.slug);
    const sourceConfigBefore = loadProjectConfig(workspaceRoot, source.slug);

    const copy = createProjectWithContext(workspaceRoot, { name: 'Copy', copyFromProjectId: source.id });

    const config = loadProjectConfig(workspaceRoot, copy.slug)!;
    expect(config.details).toBe('Always answer in French.');
    expect(listProjectAssets(workspaceRoot, copy.slug).map(a => a.filename).sort()).toEqual(['brief.md', 'logo.png']);
    expect(readFileSync(join(getProjectAssetsPath(workspaceRoot, copy.slug), 'logo.png'))).toEqual(Buffer.from([1, 2, 3]));
    expect(listProjectContextUrls(workspaceRoot, copy.slug).map(u => ({ url: u.url, title: u.title, note: u.note }))).toEqual([
      { url: 'https://example.com/spec', title: 'Spec', note: 'read first' },
      { url: 'https://example.com/faq', title: undefined, note: undefined },
    ]);
    // Not copied: memory, session data, settings such as the colour (the copy starts with one of its own).
    expect(existsSync(getProjectMemoryPath(workspaceRoot, copy.slug))).toBe(false);
    expect(existsSync(join(getProjectPath(workspaceRoot, copy.slug), 'sessions.json'))).toBe(false);
    expect(config.color).toBeTruthy();
    expect(config.color).not.toBe(sourceConfigBefore!.color);
    expect(config.id).not.toBe(source.id);

    // Source unchanged, byte for byte.
    expect(snapshotProjectFolder(source.slug)).toEqual(before);
    expect(loadProjectConfig(workspaceRoot, source.slug)).toEqual(sourceConfigBefore);
  });

  it('instructions typed in the form win over the imported ones', () => {
    const source = makeSource();
    const copy = createProjectWithContext(workspaceRoot, { name: 'Copy', details: 'Edited', copyFromProjectId: source.id });
    expect(loadProjectConfig(workspaceRoot, copy.slug)?.details).toBe('Edited');
  });

  it('an unknown project to import from fails before anything is written', () => {
    expect(() => createProjectWithContext(workspaceRoot, { name: 'Copy', copyFromProjectId: 'proj_missing' })).toThrow(/not found/);
    expect(loadWorkspaceProjects(workspaceRoot)).toHaveLength(0);
  });

  it('a bad link fails before anything is written', () => {
    expect(() => createProjectWithContext(workspaceRoot, { name: 'X', contextUrls: [{ url: 'ftp://nope' }] })).toThrow();
    expect(loadWorkspaceProjects(workspaceRoot)).toHaveLength(0);
  });

  it('a file that cannot be copied removes the half-made project', () => {
    expect(() =>
      createProjectWithContext(workspaceRoot, { name: 'X', assets: [{ filename: 'a.txt', sourcePath: join(tempDir, 'missing.txt') }] }),
    ).toThrow(/is not a file/);
    expect(loadWorkspaceProjects(workspaceRoot)).toHaveLength(0);
  });
});

describe('copyProjectContext', () => {
  it('does not add a link the target already has, and numbers clashing file names', () => {
    const source = makeSource();
    const target = createProject(workspaceRoot, { name: 'Target' });
    uploadProjectAsset(workspaceRoot, target.slug, { filename: 'brief.md', text: 'mine' });
    addProjectContextUrl(workspaceRoot, target.slug, { url: 'https://example.com/faq' });

    const result = copyProjectContext(workspaceRoot, source.slug, target.slug);

    expect(result).toEqual({ assetsCopied: 2, urlsCopied: 1, detailsCopied: true });
    expect(listProjectAssets(workspaceRoot, target.slug).map(a => a.filename).sort()).toEqual(['brief (2).md', 'brief.md', 'logo.png']);
    expect(readFileSync(join(getProjectAssetsPath(workspaceRoot, target.slug), 'brief.md'), 'utf-8')).toBe('mine');
    expect(listProjectContextUrls(workspaceRoot, target.slug)).toHaveLength(2);
  });

  it('refuses to copy a project into itself', () => {
    const source = makeSource();
    expect(() => copyProjectContext(workspaceRoot, source.slug, source.slug)).toThrow(/itself/);
  });
});

describe('Import from project and the Library (PRJ-01 with PRJ-05)', () => {
  it('copies folders added to the Library, and every row keeps its original or its session', () => {
    const source = createProject(workspaceRoot, { name: 'Source', details: 'Read the docs folder.' });
    const docs = join(tempDir, 'docs');
    mkdirSync(join(docs, 'guides'), { recursive: true });
    writeFileSync(join(docs, 'readme.md'), 'readme');
    writeFileSync(join(docs, 'guides', 'setup.md'), 'setup');
    const brief = join(tempDir, 'brief.md');
    writeFileSync(brief, 'v1');
    addProjectLibraryFolder(workspaceRoot, source.slug, docs);
    addProjectLibraryFiles(workspaceRoot, source.slug, [brief]);
    const sessionDir = join(tempDir, 'session');
    mkdirSync(sessionDir);
    writeFileSync(join(sessionDir, 'report.csv'), 'a,b');
    saveSessionOutputToLibrary(workspaceRoot, source.slug, {
      sessionId: 'sess_1', sessionName: 'Weekly report', path: 'report.csv', baseDir: sessionDir, allowedRoots: [sessionDir],
    });
    const before = snapshotProjectFolder(source.slug);

    const copy = createProjectWithContext(workspaceRoot, { name: 'Copy', copyFromProjectId: source.id });

    const rows = listProjectLibrary(workspaceRoot, copy.slug);
    expect(rows.map(r => `${r.kind}:${r.name}:${r.origin}`).sort()).toEqual([
      'file:brief.md:added', 'file:report.csv:produced', 'folder:docs:added',
    ]);
    const folder = rows.find(r => r.kind === 'folder')!;
    expect(folder.fileCount).toBe(2);
    expect(readFileSync(join(folder.absolutePath, 'guides', 'setup.md'), 'utf-8')).toBe('setup');
    expect(folder.source).toBe(docs);
    expect(rows.find(r => r.name === 'report.csv')).toMatchObject({ sessionId: 'sess_1', sessionName: 'Weekly report' });
    // The imported file still knows its original: a change shows, and Replace copies it again.
    writeFileSync(brief, 'v2, longer');
    utimesSync(brief, new Date(), new Date(Date.now() + 5_000));
    const imported = listProjectLibrary(workspaceRoot, copy.slug).find(r => r.name === 'brief.md')!;
    expect(imported.changed).toBe(true);
    replaceProjectLibraryItem(workspaceRoot, copy.slug, imported.id);
    expect(readFileSync(join(getProjectAssetsPath(workspaceRoot, copy.slug), 'brief.md'), 'utf-8')).toBe('v2, longer');
    // The source is only read.
    expect(snapshotProjectFolder(source.slug)).toEqual(before);
  });

  it('never writes a library.json into a source that has none', () => {
    const source = makeSource();
    expect(existsSync(getProjectLibraryPath(workspaceRoot, source.slug))).toBe(false);
    createProjectWithContext(workspaceRoot, { name: 'Copy', copyFromProjectId: source.id });
    expect(existsSync(getProjectLibraryPath(workspaceRoot, source.slug))).toBe(false);
  });
});

describe('files picked in the New project form (PRJ-01 with PRJ-05)', () => {
  it('go into the Library with their original, so "original changed" and Replace work', () => {
    const file = join(tempDir, 'spec.md');
    writeFileSync(file, 'v1');
    const project = createProjectWithContext(workspaceRoot, { name: 'P', assets: [{ filename: 'spec.md', sourcePath: file }] });
    expect(listProjectLibrary(workspaceRoot, project.slug)[0]).toMatchObject({ name: 'spec.md', origin: 'added', source: file });
    writeFileSync(file, 'v2, longer');
    utimesSync(file, new Date(), new Date(Date.now() + 5_000));
    expect(listProjectLibrary(workspaceRoot, project.slug)[0]!.changed).toBe(true);
  });

  it('follow the Add files limits, and a refused pick leaves no project behind', () => {
    const assets = Array.from({ length: 101 }, (_, i) => {
      const path = join(tempDir, `f${i}.txt`);
      writeFileSync(path, 'x');
      return { filename: `f${i}.txt`, sourcePath: path };
    });
    expect(() => createProjectWithContext(workspaceRoot, { name: 'Too many', assets })).toThrow(/at most 100 files/);
    expect(loadWorkspaceProjects(workspaceRoot)).toHaveLength(0);
  });

  it('text and base64 contents are still stored as they are', () => {
    const project = createProjectWithContext(workspaceRoot, { name: 'P', assets: [{ filename: 'note.md', text: '# Note' }] });
    expect(readFileSync(join(getProjectAssetsPath(workspaceRoot, project.slug), 'note.md'), 'utf-8')).toBe('# Note');
  });
});
