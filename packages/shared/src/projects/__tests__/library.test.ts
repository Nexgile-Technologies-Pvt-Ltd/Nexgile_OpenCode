/**
 * Project Library (PRJ-05, issue #207): Add files / Add folder with limits, session outputs
 * named after the session, "original changed" with Replace, and the prompt manifest.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  LIBRARY_FOLDER_LIMITS,
  addProjectLibraryFiles,
  addProjectLibraryFolder,
  listProjectLibrary,
  pickFolderFiles,
  removeProjectLibraryItem,
  replaceProjectLibraryItem,
  saveSessionOutputToLibrary,
  saveThreadDeliveriesToLibrary,
} from '../library.ts';
import { buildProjectPromptContext, createProject, getProjectAssetsPath, loadProject, uploadProjectAsset } from '../storage.ts';

let tempDir: string;
let workspaceRoot: string;
let outside: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'project-library-'));
  workspaceRoot = join(tempDir, 'workspace');
  outside = join(tempDir, 'outside');
  mkdirSync(outside, { recursive: true });
});

afterEach(() => {
  if (tempDir && existsSync(tempDir)) rmSync(tempDir, { recursive: true, force: true });
});

function write(path: string, content: string | Buffer): string {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, content);
  return path;
}

/** Make an original look edited later (mtime one minute on, new content). */
function touch(path: string, content: string): void {
  writeFileSync(path, content);
  const later = new Date(Date.now() + 60_000);
  utimesSync(path, later, later);
}

describe('Add files', () => {
  it('copies files in under free names and remembers their originals', () => {
    const { slug } = createProject(workspaceRoot, { name: 'Acme' });
    const a = write(join(outside, 'notes.md'), '# notes');
    const b = write(join(outside, 'sub', 'notes.md'), '# other notes');
    const result = addProjectLibraryFiles(workspaceRoot, slug, [a, b]);
    expect(result.failed).toEqual([]);
    expect(result.added.map(e => e.name).sort()).toEqual(['notes (2).md', 'notes.md']);
    const entries = listProjectLibrary(workspaceRoot, slug);
    expect(entries.every(e => e.origin === 'added' && e.kind === 'file' && !e.changed && !e.sourceGone)).toBe(true);
    expect(readFileSync(join(getProjectAssetsPath(workspaceRoot, slug), 'notes (2).md'), 'utf-8')).toMatch(/notes/);
  });

  // PRJ-05-15: names that differ only in case. On a case-insensitive disk (macOS, Windows) the
  // second finds the first taken and becomes "logo (2).png"; on a case-sensitive one both names
  // are free. Either way both files are kept and neither is overwritten.
  it('keeps Logo.png and logo.png both, overwriting neither', () => {
    const { slug } = createProject(workspaceRoot, { name: 'Acme' });
    const upper = write(join(outside, 'a', 'Logo.png'), 'UPPER');
    const lower = write(join(outside, 'b', 'logo.png'), 'lower');
    const result = addProjectLibraryFiles(workspaceRoot, slug, [upper, lower]);
    expect(result.failed).toEqual([]);
    expect(result.added).toHaveLength(2);
    const assets = getProjectAssetsPath(workspaceRoot, slug);
    const contents = result.added.map(e => readFileSync(join(assets, e.name), 'utf-8')).sort();
    expect(contents).toEqual(['UPPER', 'lower']);
    expect(new Set(result.added.map(e => e.name)).size).toBe(2);
  });

  it('refuses a pick of more than 100 files, or a folder in a file pick', () => {
    const { slug } = createProject(workspaceRoot, { name: 'Acme' });
    const many = Array.from({ length: 101 }, (_, i) => write(join(outside, `f${i}.txt`), 'x'));
    expect(() => addProjectLibraryFiles(workspaceRoot, slug, many)).toThrow('Pick at most 100 files at a time.');
    expect(() => addProjectLibraryFiles(workspaceRoot, slug, [outside])).toThrow('is not a file');
    expect(listProjectLibrary(workspaceRoot, slug)).toEqual([]);
  });
});

describe('Add folder', () => {
  it('copies the folder and reports the files it left out', () => {
    const { slug } = createProject(workspaceRoot, { name: 'Acme' });
    const folder = join(outside, 'docs');
    write(join(folder, 'a.md'), 'a');
    write(join(folder, 'nested', 'b.md'), 'b');
    write(join(folder, '.secret'), 'hidden');
    write(join(folder, '.git', 'config'), 'hidden folder');
    write(join(folder, 'node_modules', 'pkg', 'index.js'), 'dep');
    write(join(folder, 'big.bin'), Buffer.alloc(LIBRARY_FOLDER_LIMITS.fileBytes + 1));

    const result = addProjectLibraryFolder(workspaceRoot, slug, folder);
    expect(result.leftOut).toBe(1); // big.bin; hidden files and node_modules are never offered
    expect(result.notice).toContain('1 were left out');
    expect(result.entry).toMatchObject({ name: 'docs', kind: 'folder', origin: 'added', files: 2, leftOut: 1 });
    const copy = join(getProjectAssetsPath(workspaceRoot, slug), 'docs');
    expect(readFileSync(join(copy, 'nested', 'b.md'), 'utf-8')).toBe('b');
    expect(existsSync(join(copy, '.secret'))).toBe(false);
    expect(existsSync(join(copy, 'node_modules'))).toBe(false);
    expect(existsSync(join(copy, 'big.bin'))).toBe(false);

    // Every session of the project sees the folder's files in its manifest.
    const ctx = buildProjectPromptContext(workspaceRoot, loadProject(workspaceRoot, slug)!);
    expect(ctx.assets.map(a => a.filename)).toEqual(expect.arrayContaining(['docs/a.md', 'docs/nested/b.md']));
  });

  it('stops at 100 files and refuses an empty folder or an 11th folder', () => {
    const { slug } = createProject(workspaceRoot, { name: 'Acme' });
    const big = join(outside, 'many');
    for (let i = 0; i < 105; i++) write(join(big, `f${String(i).padStart(3, '0')}.txt`), 'x');
    const pick = pickFolderFiles(big);
    expect(pick.files).toHaveLength(100);
    expect(pick.leftOut).toBe(5);
    expect(addProjectLibraryFolder(workspaceRoot, slug, big).leftOut).toBe(5);

    const empty = join(outside, 'empty');
    write(join(empty, '.only-hidden'), 'x');
    expect(() => addProjectLibraryFolder(workspaceRoot, slug, empty)).toThrow('has no files to copy: hidden files, files over 30 MB and node_modules are left out.');

    for (let i = 0; i < 9; i++) {
      const f = join(outside, `folder${i}`);
      write(join(f, 'x.txt'), 'x');
      addProjectLibraryFolder(workspaceRoot, slug, f);
    }
    const eleventh = join(outside, 'eleventh');
    write(join(eleventh, 'x.txt'), 'x');
    expect(() => addProjectLibraryFolder(workspaceRoot, slug, eleventh)).toThrow("A project's Library holds at most 10 folders.");
  });
});

describe('original changed, Replace', () => {
  it('notices a changed file and copies it again', () => {
    const { slug } = createProject(workspaceRoot, { name: 'Acme' });
    const original = write(join(outside, 'spec.md'), 'v1');
    const [entry] = addProjectLibraryFiles(workspaceRoot, slug, [original]).added;
    touch(original, 'version two');
    expect(listProjectLibrary(workspaceRoot, slug)[0]).toMatchObject({ id: entry!.id, changed: true });

    const replaced = replaceProjectLibraryItem(workspaceRoot, slug, entry!.id);
    expect(replaced.entry.changed).toBeUndefined();
    expect(readFileSync(replaced.entry.absolutePath, 'utf-8')).toBe('version two');
    expect(listProjectLibrary(workspaceRoot, slug)[0]!.changed).toBeUndefined();
  });

  it('notices a changed folder, and an original that is gone; Replace with a picked file', () => {
    const { slug } = createProject(workspaceRoot, { name: 'Acme' });
    const folder = join(outside, 'docs');
    write(join(folder, 'a.md'), 'a');
    const { entry } = addProjectLibraryFolder(workspaceRoot, slug, folder);
    write(join(folder, 'b.md'), 'new file');
    expect(listProjectLibrary(workspaceRoot, slug).find(e => e.id === entry.id)!.changed).toBe(true);
    replaceProjectLibraryItem(workspaceRoot, slug, entry.id);
    const after = listProjectLibrary(workspaceRoot, slug).find(e => e.id === entry.id)!;
    expect(after.changed).toBeUndefined();
    expect(after.files).toBe(2);
    expect(existsSync(join(after.absolutePath, 'b.md'))).toBe(true);

    const original = write(join(outside, 'gone.txt'), 'x');
    const [file] = addProjectLibraryFiles(workspaceRoot, slug, [original]).added;
    rmSync(original);
    expect(listProjectLibrary(workspaceRoot, slug).find(e => e.id === file!.id)!.sourceGone).toBe(true);
    expect(() => replaceProjectLibraryItem(workspaceRoot, slug, file!.id)).toThrow(`The original of ${file!.name} is gone (`);
    const other = write(join(outside, 'other.txt'), 'other');
    const replaced = replaceProjectLibraryItem(workspaceRoot, slug, file!.id, other);
    expect(replaced.entry).toMatchObject({ name: 'gone.txt', source: other });
    expect(replaced.entry.sourceGone).toBeUndefined();
    expect(readFileSync(replaced.entry.absolutePath, 'utf-8')).toBe('other');
  });
});

describe('a session output', () => {
  it('appears with the session name; saving again replaces its copy', () => {
    const { slug } = createProject(workspaceRoot, { name: 'Acme' });
    const work = join(tempDir, 'work');
    const sessionDir = join(tempDir, 'sessions', 's1');
    write(join(work, 'out', 'report.csv'), 'a,b\n1,2\n');
    const input = { path: 'out/report.csv', baseDir: work, allowedRoots: [work, sessionDir], sessionId: 's1', sessionName: 'Quarterly report' };

    const first = saveSessionOutputToLibrary(workspaceRoot, slug, input);
    expect(first.replaced).toBe(false);
    expect(first.entry).toMatchObject({ name: 'report.csv', origin: 'produced', sessionId: 's1', sessionName: 'Quarterly report' });
    expect(first.entry.changed).toBeUndefined();

    write(join(work, 'out', 'report.csv'), 'a,b\n1,2\n3,4\n');
    const second = saveSessionOutputToLibrary(workspaceRoot, slug, input);
    expect(second.replaced).toBe(true);
    expect(second.entry.id).toBe(first.entry.id);
    expect(readFileSync(second.entry.absolutePath, 'utf-8')).toContain('3,4');
    expect(listProjectLibrary(workspaceRoot, slug)).toHaveLength(1);

    // Another session saving a file of the same name gets its own copy.
    const other = saveSessionOutputToLibrary(workspaceRoot, slug, { ...input, sessionId: 's2', sessionName: 'Other' });
    expect(other.entry.name).toBe('report (2).csv');
    // A session's own folder counts as where it works.
    write(join(sessionDir, 'data', 'chart.png'), 'png');
    expect(saveSessionOutputToLibrary(workspaceRoot, slug, { ...input, path: join(sessionDir, 'data', 'chart.png') }).entry.name).toBe('chart.png');
    // Replace is for the person's own files.
    expect(() => replaceProjectLibraryItem(workspaceRoot, slug, first.entry.id)).toThrow('report.csv came from a session: the session replaces it when it saves it again.');
  });

  it('refuses a file outside where the session works', () => {
    const { slug } = createProject(workspaceRoot, { name: 'Acme' });
    const work = join(tempDir, 'work');
    mkdirSync(work, { recursive: true });
    const secret = write(join(outside, 'secret.txt'), 'x');
    const input = { baseDir: work, allowedRoots: [work], sessionId: 's1', sessionName: 'S' };
    expect(() => saveSessionOutputToLibrary(workspaceRoot, slug, { ...input, path: secret })).toThrow('not in this session');
    expect(() => saveSessionOutputToLibrary(workspaceRoot, slug, { ...input, path: '../outside/secret.txt' })).toThrow('not in this session');
    expect(listProjectLibrary(workspaceRoot, slug)).toEqual([]);
  });
});

/** A sparse file of `bytes` (nothing is written to disk). */
function sized(path: string, bytes: number): string {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, '');
  truncateSync(path, bytes);
  return path;
}

describe('THR-19: the limits, in the Coding Agent\'s words', () => {
  it('refuses a file over 480 MB and a pick over 2 GB, copying nothing', () => {
    const { slug } = createProject(workspaceRoot, { name: 'Acme' });
    const big = sized(join(outside, 'big.bin'), 480 * 1024 * 1024 + 1);
    expect(() => addProjectLibraryFiles(workspaceRoot, slug, [big])).toThrow(`${big} is larger than 480 MB, the most one file can be.`);
    const parts = Array.from({ length: 5 }, (_, i) => sized(join(outside, `part${i}.bin`), 450 * 1024 * 1024));
    expect(() => addProjectLibraryFiles(workspaceRoot, slug, parts)).toThrow('These files come to more than 2 GB, the most one pick can be.');
    expect(listProjectLibrary(workspaceRoot, slug)).toEqual([]);
  });
});

describe('THR-19: files a thread delivers', () => {
  it('copies them in with the thread, and its next report of the same file replaces the copy', () => {
    const { slug } = createProject(workspaceRoot, { name: 'Acme' });
    const work = join(tempDir, 'worktree');
    write(join(work, 'out', 'report.pdf'), 'v1');
    write(join(work, 'chart.png'), 'png');
    const input = { threadId: 'thr_aaa', threadTitle: 'Quarterly report', where: work, files: ['out/report.pdf', join(work, 'chart.png')] };
    const first = saveThreadDeliveriesToLibrary(workspaceRoot, slug, input);
    expect(first.skipped).toEqual([]);
    expect(first.copied.map(i => i.name)).toEqual(['report.pdf', 'chart.png']);
    const entries = listProjectLibrary(workspaceRoot, slug);
    expect(entries.map(e => [e.name, e.origin, e.threadId, e.threadTitle])).toEqual([
      ['chart.png', 'produced', 'thr_aaa', 'Quarterly report'],
      ['report.pdf', 'produced', 'thr_aaa', 'Quarterly report'],
    ]);
    const report = entries.find(e => e.name === 'report.pdf')!

    write(join(work, 'out', 'report.pdf'), 'v2');
    const again = saveThreadDeliveriesToLibrary(workspaceRoot, slug, { ...input, files: ['out/report.pdf'] });
    expect(again.copied[0]!.id).toBe(report.id);
    expect(listProjectLibrary(workspaceRoot, slug)).toHaveLength(2);
    expect(readFileSync(join(getProjectAssetsPath(workspaceRoot, slug), 'report.pdf'), 'utf-8')).toBe('v2');
    // Another thread's file of the same name gets its own copy.
    expect(saveThreadDeliveriesToLibrary(workspaceRoot, slug, { ...input, threadId: 'thr_bbb', files: ['out/report.pdf'] }).copied[0]!.name).toBe('report (2).pdf');
    // Replace is for the person's own files.
    expect(() => replaceProjectLibraryItem(workspaceRoot, slug, report.id)).toThrow('report.pdf was delivered by a thread: its next report of the file replaces it.');
  });

  it('skips a file outside where the thread works, a link, a folder and one over 480 MB', () => {
    const { slug } = createProject(workspaceRoot, { name: 'Acme' });
    const work = join(tempDir, 'worktree');
    const secret = write(join(outside, 'secret.txt'), 'x');
    mkdirSync(join(work, 'dir'), { recursive: true });
    symlinkSync(secret, join(work, 'link.txt'));
    sized(join(work, 'huge.bin'), 480 * 1024 * 1024 + 1);
    const result = saveThreadDeliveriesToLibrary(workspaceRoot, slug, {
      threadId: 'thr_aaa', threadTitle: 'T', where: work, files: [secret, '../outside/secret.txt', 'link.txt', 'dir', 'huge.bin', 'missing.txt'],
    });
    expect(result.copied).toEqual([]);
    // The two names of the secret are one file, skipped once.
    expect(result.skipped.map(s => s.reason)).toEqual([
      'it is not where the thread works', 'it is not a file', 'it is not a file',
      `${join(work, 'huge.bin')} is larger than 480 MB, the most one file can be.`, 'it is not a file',
    ]);
    expect(listProjectLibrary(workspaceRoot, slug)).toEqual([]);
  });
});

describe('files put in another way, and Remove', () => {
  it('lists an uploaded file as added with no original, and removes copies only', () => {
    const { slug } = createProject(workspaceRoot, { name: 'Acme' });
    uploadProjectAsset(workspaceRoot, slug, { filename: 'upload.txt', text: 'hi' });
    const [uploaded] = listProjectLibrary(workspaceRoot, slug);
    expect(uploaded).toMatchObject({ name: 'upload.txt', origin: 'added' });
    expect(uploaded!.source).toBeUndefined();
    expect(uploaded!.changed).toBeUndefined();

    const original = write(join(outside, 'keep.txt'), 'keep');
    const [added] = addProjectLibraryFiles(workspaceRoot, slug, [original]).added;
    expect(removeProjectLibraryItem(workspaceRoot, slug, added!.id)).toBe(true);
    expect(existsSync(original)).toBe(true);
    expect(existsSync(added!.absolutePath)).toBe(false);
    expect(removeProjectLibraryItem(workspaceRoot, slug, added!.id)).toBe(false);

    // A copy deleted by hand drops its row.
    rmSync(uploaded!.absolutePath);
    expect(listProjectLibrary(workspaceRoot, slug)).toEqual([]);
  });
});
