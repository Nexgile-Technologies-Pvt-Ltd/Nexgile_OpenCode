/**
 * Project Library (PRJ-05, issue #207): Add files / Add folder with limits, session outputs
 * named after the session, "original changed" with Replace, and the prompt manifest.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { randomUUID } from 'crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  LIBRARY_FOLDER_LIMITS,
  addProjectLibraryFiles,
  addProjectLibraryFolder,
  listProjectLibrary,
  pickFolderFiles,
  LIBRARY_VERSIONS_KEPT,
  copyProjectLibrary,
  getLibraryVersionsPath,
  removeProjectLibraryItem,
  replaceProjectLibraryItem,
  restoreProjectLibraryVersion,
  saveArtifactExportToLibrary,
  saveSessionOutputToLibrary,
  saveThreadDeliveriesToLibrary,
  saveThreadScreenshotsToLibrary,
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

// The web app uploads a picked file into the workspace first. The Library's copy is the only one
// anybody opens afterwards, so the upload must not take the file's size a second time for good.
describe('a file uploaded from the browser', () => {
  const uploaded = (name: string, content: string): string =>
    write(join(workspaceRoot, '.nexgile', 'uploads', randomUUID(), name), content);

  it('is kept once: in the Library, with no original to compare', () => {
    const { slug } = createProject(workspaceRoot, { name: 'Acme' });
    const a = uploaded('data.csv', 'a,b');
    const b = uploaded('data.csv', 'c,d');
    const { added, failed } = addProjectLibraryFiles(workspaceRoot, slug, [a, b]);
    expect(failed).toEqual([]);
    expect(added.map(e => readFileSync(e.absolutePath, 'utf-8')).sort()).toEqual(['a,b', 'c,d']);
    expect(readdirSync(join(workspaceRoot, '.nexgile', 'uploads'))).toEqual([]);
    for (const entry of listProjectLibrary(workspaceRoot, slug)) {
      expect(entry.source).toBeUndefined();
      expect(entry.sourceGone).toBeUndefined();
      expect(entry.changed).toBeUndefined();
    }
  });

  it('is given up when it replaces a file, too', () => {
    const { slug } = createProject(workspaceRoot, { name: 'Acme' });
    const [entry] = addProjectLibraryFiles(workspaceRoot, slug, [uploaded('spec.md', 'v1')]).added;
    const next = uploaded('spec-2.md', 'v2');
    const replaced = replaceProjectLibraryItem(workspaceRoot, slug, entry!.id, next);
    expect(readFileSync(replaced.entry.absolutePath, 'utf-8')).toBe('v2');
    expect(replaced.entry.sourceGone).toBeUndefined();
    expect(existsSync(join(next, '..'))).toBe(false);
  });

  it('leaves every other file alone: an original outside, and what lies beside or below an upload', () => {
    const { slug } = createProject(workspaceRoot, { name: 'Acme' });
    const original = write(join(outside, 'mine.md'), 'mine');
    const beside = write(join(workspaceRoot, '.nexgile', 'uploads', 'by-hand.md'), 'by hand');
    const named = write(join(workspaceRoot, '.nexgile', 'uploads', 'my folder', 'kept.md'), 'kept');
    const below = write(join(workspaceRoot, '.nexgile', 'uploads', randomUUID(), 'sub', 'deep.md'), 'deep');
    addProjectLibraryFiles(workspaceRoot, slug, [original, beside, named, below]);
    for (const path of [original, beside, named, below]) expect(existsSync(path), path).toBe(true);

    const upload = uploaded('one.md', 'one');
    const neighbour = write(join(upload, '..', 'two.md'), 'two');
    addProjectLibraryFiles(workspaceRoot, slug, [upload]);
    expect(existsSync(neighbour)).toBe(true);
  });

  it.skipIf(process.platform === 'win32')('is not deleted through a folder that is a link', () => {
    const { slug } = createProject(workspaceRoot, { name: 'Acme' });
    const elsewhere = write(join(outside, 'photos', 'cat.png'), 'cat');
    const uploads = join(workspaceRoot, '.nexgile', 'uploads');
    mkdirSync(uploads, { recursive: true });
    const linked = join(uploads, randomUUID());
    symlinkSync(join(outside, 'photos'), linked, 'dir');
    addProjectLibraryFiles(workspaceRoot, slug, [join(linked, 'cat.png')]);
    expect(existsSync(elsewhere)).toBe(true);
  });
});

describe('a session output', () => {
  it('appears with the session name; saving again adds a version', () => {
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
    expect(() => replaceProjectLibraryItem(workspaceRoot, slug, first.entry.id)).toThrow('report.csv came from a session: the session adds a new version when it saves it again, and earlier versions are kept.');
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
  it('copies them in with the thread, and its next report of the same file adds a version', () => {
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
    expect(() => replaceProjectLibraryItem(workspaceRoot, slug, report.id)).toThrow('report.pdf was delivered by a thread: its next report of the file adds a new version, and earlier versions are kept.');
  });

  // Live, a thread saved its two screenshots with project_library_save and listed them in its report:
  // each picture was in the Library twice. Another thread took one picture twice, as desktop and phone.
  it('keeps one copy of a file the thread or its session already has, under any name', () => {
    const { slug } = createProject(workspaceRoot, { name: 'Acme' });
    const shots = join(tempDir, 'browser', 'screenshots');
    const sessionDir = join(tempDir, 'sessions', 's1');
    write(join(shots, '2026-desktop.jpg'), 'desktop-picture');
    write(join(sessionDir, 'data', 'desktop.jpg'), 'desktop-picture');
    const saved = saveSessionOutputToLibrary(workspaceRoot, slug, { path: 'data/desktop.jpg', baseDir: sessionDir, allowedRoots: [sessionDir], sessionId: 's1', sessionName: 'Verify' });

    const result = saveThreadScreenshotsToLibrary(workspaceRoot, slug, { threadId: 'thr_aaa', threadTitle: 'Verify', sessionId: 's1', where: shots, files: ['2026-desktop.jpg'] });
    expect(result.copied).toEqual([{ file: '2026-desktop.jpg', copy: saved.entry.absolutePath }]);
    expect(listProjectLibrary(workspaceRoot, slug)).toHaveLength(1);

    // The same picture twice from one thread: one copy
    write(join(shots, 'phone.jpg'), 'same-picture');
    write(join(shots, 'desktop-again.jpg'), 'same-picture');
    const twice = saveThreadScreenshotsToLibrary(workspaceRoot, slug, { threadId: 'thr_bbb', threadTitle: 'UI', where: shots, files: ['desktop-again.jpg', 'phone.jpg'] });
    expect(twice.copied.map(c => c.copy)).toEqual([join(getProjectAssetsPath(workspaceRoot, slug), 'desktop-again.jpg'), join(getProjectAssetsPath(workspaceRoot, slug), 'desktop-again.jpg')]);
    expect(listProjectLibrary(workspaceRoot, slug)).toHaveLength(2);

    // Another thread's identical file is its own copy (the row names the thread that made it)
    const other = saveThreadScreenshotsToLibrary(workspaceRoot, slug, { threadId: 'thr_ccc', threadTitle: 'Other', where: shots, files: ['phone.jpg'] });
    expect(other.copied[0]!.copy).not.toBe(twice.copied[0]!.copy);
    expect(listProjectLibrary(workspaceRoot, slug)).toHaveLength(3);
  });

  // Live, a thread saved its recording to the Library, named the Library's file in its report, and the card said "File no longer available"
  it('a path of the Library itself is the copy that is there', () => {
    const { slug } = createProject(workspaceRoot, { name: 'Acme' });
    const work = join(tempDir, 'worktree');
    mkdirSync(work, { recursive: true });
    const assets = getProjectAssetsPath(workspaceRoot, slug);
    uploadProjectAsset(workspaceRoot, slug, { filename: 'sign-in.webm', text: 'video' });
    const [entry] = listProjectLibrary(workspaceRoot, slug);
    const files = [join(assets, 'sign-in.webm'), join(assets, 'library.json'), join(assets, 'gone.webm')];
    const result = saveThreadDeliveriesToLibrary(workspaceRoot, slug, { threadId: 'thr_aaa', threadTitle: 'T', where: work, files });
    expect(result.files.map(f => [f.file, f.item.id])).toEqual([[files[0]!, entry!.id]]);
    expect(result.skipped.map(s => s.file)).toEqual(files.slice(1));
    expect(listProjectLibrary(workspaceRoot, slug)).toHaveLength(1);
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

describe('ART-03: versions', () => {
  function threadSetup() {
    const { slug } = createProject(workspaceRoot, { name: 'Acme' });
    const work = join(tempDir, 'worktree');
    const input = { threadId: 'thr_aaa', threadTitle: 'Report', where: work, files: ['report.md'] };
    const deliver = (text: string) => {
      write(join(work, 'report.md'), text);
      return saveThreadDeliveriesToLibrary(workspaceRoot, slug, input).copied[0]!;
    };
    const row = () => listProjectLibrary(workspaceRoot, slug).find(e => e.name === 'report.md')!;
    return { slug, deliver, row };
  }

  it('a thread delivering report.md twice with different text keeps one row with two versions', () => {
    const { slug, deliver, row } = threadSetup();
    deliver('# First');
    deliver('# Second');
    const entry = row();
    expect(listProjectLibrary(workspaceRoot, slug)).toHaveLength(1);
    expect(entry.version).toBe(2);
    expect(entry.versionList!.map(v => [v.n, v.current])).toEqual([[1, false], [2, true]]);
    expect(readFileSync(entry.versionList![0]!.path, 'utf-8')).toBe('# First');
    expect(readFileSync(entry.versionList![1]!.path, 'utf-8')).toBe('# Second');
    expect(entry.versionList![1]!.path).toBe(entry.absolutePath);
    expect(entry.versionList![0]!.size).toBe(Buffer.byteLength('# First'));
    // Earlier versions are kept outside assets/, so no session's file list names them.
    expect(entry.versionList![0]!.path.startsWith(getLibraryVersionsPath(workspaceRoot, slug, entry.id))).toBe(true);
    expect(buildProjectPromptContext(workspaceRoot, loadProject(workspaceRoot, slug)!).assets.map(a => a.filename)).toEqual(['report.md']);
  });

  it('identical content adds no version', () => {
    const { deliver, row } = threadSetup();
    deliver('# Same');
    const again = deliver('# Same');
    expect(again.versions).toHaveLength(1);
    expect(row().version).toBe(1);
    expect(row().versionList).toHaveLength(1);
  });

  it('a session saving the same file again adds a version, and the same content none', () => {
    const { slug } = createProject(workspaceRoot, { name: 'Acme' });
    const work = join(tempDir, 'work');
    write(join(work, 'out.csv'), 'a\n');
    const input = { path: 'out.csv', baseDir: work, allowedRoots: [work], sessionId: 's1', sessionName: 'S' };
    expect(saveSessionOutputToLibrary(workspaceRoot, slug, input)).toMatchObject({ replaced: false, version: 1, unchanged: false });
    expect(saveSessionOutputToLibrary(workspaceRoot, slug, input)).toMatchObject({ replaced: true, version: 1, unchanged: true });
    write(join(work, 'out.csv'), 'a\nb\n');
    const second = saveSessionOutputToLibrary(workspaceRoot, slug, input);
    expect(second).toMatchObject({ replaced: true, version: 2, unchanged: false });
    expect(second.entry.versionList!.map(v => v.n)).toEqual([1, 2]);
  });

  it('Restore v1 creates v3 equal to v1', () => {
    const { slug, deliver, row } = threadSetup();
    deliver('# First');
    deliver('# Second');
    const { entry, added } = restoreProjectLibraryVersion(workspaceRoot, slug, row().id, 1);
    expect(added).toBe(true);
    expect(entry.version).toBe(3);
    expect(entry.versionList!.map(v => v.n)).toEqual([1, 2, 3]);
    expect(entry.versionList![2]!.restoredFrom).toBe(1);
    expect(readFileSync(entry.absolutePath, 'utf-8')).toBe('# First');
    expect(readFileSync(entry.versionList![1]!.path, 'utf-8')).toBe('# Second');
    // Restoring the current version adds nothing; an unknown one is refused.
    expect(restoreProjectLibraryVersion(workspaceRoot, slug, row().id, 3).added).toBe(false);
    expect(() => restoreProjectLibraryVersion(workspaceRoot, slug, row().id, 9)).toThrow('Version 9 of report.md is no longer kept.');
  });

  it('the 21st version prunes v2, keeping v1 and v21', () => {
    const { deliver, row } = threadSetup();
    for (let n = 1; n <= LIBRARY_VERSIONS_KEPT + 1; n++) deliver(`# Version ${n}`);
    const entry = row();
    const numbers = entry.versionList!.map(v => v.n);
    expect(numbers).toHaveLength(LIBRARY_VERSIONS_KEPT);
    expect(numbers[0]).toBe(1);
    expect(numbers).not.toContain(2);
    expect(numbers.at(-1)).toBe(21);
    expect(readFileSync(entry.versionList![0]!.path, 'utf-8')).toBe('# Version 1');
    expect(existsSync(join(entry.versionList![0]!.path, '..', '..', 'v2'))).toBe(false);
    expect(readFileSync(entry.absolutePath, 'utf-8')).toBe('# Version 21');
  });

  it('a library written before versions loads with every item at v1 and nothing lost', () => {
    const { slug } = createProject(workspaceRoot, { name: 'Acme' });
    const assets = getProjectAssetsPath(workspaceRoot, slug);
    write(join(assets, 'report.md'), '# Old');
    write(join(assets, 'notes.txt'), 'notes');
    mkdirSync(join(assets, 'docs'), { recursive: true });
    write(join(assets, 'docs', 'a.md'), 'a');
    const fixture = {
      version: 1,
      items: [
        { id: 'lib_report', name: 'report.md', kind: 'file', origin: 'produced', source: join(tempDir, 'wt', 'report.md'), threadId: 'thr_aaa', threadTitle: 'T', copiedAt: 1000 },
        { id: 'lib_notes', name: 'notes.txt', kind: 'file', origin: 'added', source: join(outside, 'notes.txt'), sourceSize: 5, sourceMtimeMs: 1, copiedAt: 2000 },
        { id: 'lib_docs', name: 'docs', kind: 'folder', origin: 'added', source: join(outside, 'docs'), files: 1, copiedAt: 3000 },
      ],
    };
    writeFileSync(join(assets, '..', 'library.json'), JSON.stringify(fixture));
    const entries = listProjectLibrary(workspaceRoot, slug);
    expect(entries.map(e => [e.id, e.name, e.version])).toEqual([
      ['lib_docs', 'docs', 1], ['lib_notes', 'notes.txt', 1], ['lib_report', 'report.md', 1],
    ]);
    const report = entries.find(e => e.id === 'lib_report')!;
    expect(report.versionList).toEqual([{ n: 1, copiedAt: 1000, size: 5, path: report.absolutePath, current: true }]);
    expect(entries.find(e => e.id === 'lib_docs')!.versionList).toBeUndefined();
    // The thread's next report of the file makes it v2, keeping the old copy as v1.
    write(join(tempDir, 'wt', 'report.md'), '# New');
    saveThreadDeliveriesToLibrary(workspaceRoot, slug, { threadId: 'thr_aaa', threadTitle: 'T', where: join(tempDir, 'wt'), files: ['report.md'] });
    const after = listProjectLibrary(workspaceRoot, slug).find(e => e.id === 'lib_report')!;
    expect(after.version).toBe(2);
    expect(readFileSync(after.versionList![0]!.path, 'utf-8')).toBe('# Old');
    expect(readFileSync(after.absolutePath, 'utf-8')).toBe('# New');
  });

  it('Remove deletes the versions; Import from project copies the current version only', () => {
    const { slug, deliver, row } = threadSetup();
    deliver('# First');
    deliver('# Second');
    const { slug: other } = createProject(workspaceRoot, { name: 'Other' });
    expect(copyProjectLibrary(workspaceRoot, slug, other)).toBe(1);
    const copied = listProjectLibrary(workspaceRoot, other)[0]!;
    expect(copied.version).toBe(1);
    expect(readFileSync(copied.absolutePath, 'utf-8')).toBe('# Second');
    const id = row().id;
    removeProjectLibraryItem(workspaceRoot, slug, id);
    expect(existsSync(getLibraryVersionsPath(workspaceRoot, slug, id))).toBe(false);
  });
});


describe('ART-36: an artifact export', () => {
  const bytes = (text: string) => new TextEncoder().encode(text);

  it('is a copy that names its artifact and version; exporting again adds a version', () => {
    const { slug } = createProject(workspaceRoot, { name: 'Acme' });
    const first = saveArtifactExportToLibrary(workspaceRoot, slug, {
      fileName: 'Q3 review.pdf',
      bytes: bytes('%PDF-1 one'),
      artifact: { id: 'art_1', name: 'Q3 review', version: 2, format: 'pdf' },
    });
    expect(first.replaced).toBe(false);
    expect(first.entry.name).toBe('Q3 review.pdf');
    expect(first.entry.origin).toBe('produced');
    expect(first.entry.artifact).toEqual({ id: 'art_1', name: 'Q3 review', version: 2, format: 'pdf' });
    expect(readFileSync(join(getProjectAssetsPath(workspaceRoot, slug), 'Q3 review.pdf'), 'utf8')).toBe('%PDF-1 one');

    // The same bytes again add nothing; a new artifact version adds a Library version
    expect(saveArtifactExportToLibrary(workspaceRoot, slug, {
      fileName: 'Q3 review.pdf', bytes: bytes('%PDF-1 one'), artifact: { id: 'art_1', name: 'Q3 review', version: 2, format: 'pdf' },
    }).unchanged).toBe(true);
    const second = saveArtifactExportToLibrary(workspaceRoot, slug, {
      fileName: 'Q3 review.pdf', bytes: bytes('%PDF-1 two'), artifact: { id: 'art_1', name: 'Q3 review', version: 3, format: 'pdf' },
    });
    expect(second.replaced).toBe(true);
    expect(second.version).toBe(2);
    expect(second.entry.artifact?.version).toBe(3);
    expect(second.entry.versionList?.map((v) => v.n)).toEqual([1, 2]);
    expect(listProjectLibrary(workspaceRoot, slug)).toHaveLength(1);

    // Another format is its own copy, and a file of the same name is not overwritten
    write(join(getProjectAssetsPath(workspaceRoot, slug), 'Q3 review.md'), 'mine');
    const md = saveArtifactExportToLibrary(workspaceRoot, slug, {
      fileName: 'Q3 review.md', bytes: bytes('# Q3'), artifact: { id: 'art_1', name: 'Q3 review', version: 3, format: 'md' },
    });
    expect(md.entry.name).toBe('Q3 review (2).md');
    expect(readFileSync(join(getProjectAssetsPath(workspaceRoot, slug), 'Q3 review.md'), 'utf8')).toBe('mine');
    // No staging file is left behind
    expect(listProjectLibrary(workspaceRoot, slug).map((e) => e.name).sort()).toEqual(['Q3 review (2).md', 'Q3 review.md', 'Q3 review.pdf']);
  });
});
