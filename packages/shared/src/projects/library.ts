/**
 * Project Library (PRJ-05): the project's context files.
 *
 * The files live where project assets always have (`projects/{slug}/assets/`), so every
 * session's `<project_assets>` manifest keeps working. `library.json`, next to config.json,
 * records where each one came from:
 *
 * - **Add files…**: up to 100 files at a time, 1 GB each and 2 GB in all.
 * - **Add folder…**: the folder's first 100 files, 200 MB at most, leaving out hidden files
 *   and folders, files over 30 MB and `node_modules`; how many were left out is kept on the
 *   row. A project holds up to 10 folders.
 * - A file a session saves as its output (`project_library_save`) is copied in with the
 *   session's id and name; the same session saving the same file again adds a version (ART-03),
 *   and a thread's repeated delivery of a file does the same. Earlier versions are kept (at most
 *   20 per item), under `projects/{slug}/library-versions/{id}/v{n}/`.
 * - A file or folder added by the person remembers its original: when the original changed
 *   since it was copied, or is gone, the row says so and **Replace** copies it again (or
 *   another file or folder in its place).
 * - Anything put in assets/ another way (the old upload, a file copied by hand) is listed
 *   as added, with no original to compare.
 *
 * Nothing here follows a symbolic link, and nothing is written outside the project folder.
 * The functions are synchronous, so two changes to one project never interleave.
 *
 * Limits and messages follow the Nexgile Coding Agent's Library (`library.ts`).
 */

import { createHash, randomUUID } from 'crypto';
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, renameSync, rmSync, writeFileSync, type Dirent } from '../utils/guarded-fs.ts';
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from 'path';
import { isClosedInCloud } from '../agent/core/cloud-path-guard.ts';
import { copyProjectFile, type IsClosed } from '../agent/core/project-files.ts';
import { realPlace } from '../utils/file-place.ts';
import { atomicWriteFileSync, getMimeType, readJsonFileSync } from '../utils/files.ts';
import { ensureProjectAssetsDir, getProjectAssetsPath, getProjectPath, projectExists } from './storage.ts';
import {
  LIBRARY_FILE_LIMITS,
  LIBRARY_FOLDER_LIMITS,
  libraryFileTooBigMessage,
  libraryPickTooBigMessage,
  libraryTooManyFilesMessage,
} from './library-limits.ts';
import { isWorkspaceUpload, releaseWorkspaceUpload } from './workspace-uploads.ts';

const MB = 1024 * 1024;

// The pick limits and their words, shared with the web app's check before an upload (WEB-14)
export { LIBRARY_FILE_LIMITS, LIBRARY_FOLDER_LIMITS } from './library-limits.ts';

export type LibraryItemKind = 'file' | 'folder';
/** `added`: the person added it; `produced`: a session saved it as its output, or a thread delivered it (THR-19). */
export type LibraryItemOrigin = 'added' | 'produced';

/** One row of library.json. */
export interface LibraryItem {
  id: string;
  /** Name of the copy in assets/. */
  name: string;
  kind: LibraryItemKind;
  origin: LibraryItemOrigin;
  /** Absolute path of the original (added) or of the file the session saved (produced). */
  source?: string;
  /** A file's original, when copied: compared to tell "the original changed". */
  sourceSize?: number;
  sourceMtimeMs?: number;
  /** A folder's original, when copied (see folderStamp). */
  sourceStamp?: string;
  /** A folder: how many files it gave, and how many its limits left out. */
  files?: number;
  leftOut?: number;
  /** A session's output: the session, and its name when it saved the file. */
  sessionId?: string;
  sessionName?: string;
  /** THR-19: a file a thread delivered in its report: the thread, and its title then. */
  threadId?: string;
  threadTitle?: string;
  /** ART-36: an artifact export: the artifact, its version and the format it was exported to. */
  artifact?: LibraryArtifactSource;
  copiedAt: number;
  /**
   * ART-03: a produced file's versions, oldest first; the last is the copy in assets/. Absent on
   * an item written before versions (it is version 1).
   */
  versions?: LibraryVersion[];
}

/** ART-36: the artifact a Library copy was exported from. */
export interface LibraryArtifactSource {
  id: string;
  /** The artifact's name when it was exported. */
  name: string;
  version: number;
  format: string;
}

/** ART-03: one version of a Library file. */
export interface LibraryVersion {
  n: number;
  copiedAt: number;
  size: number;
  /** sha256 of the content: saving the same content again adds no version. */
  digest: string;
  sessionId?: string;
  threadId?: string;
  /** Made by Restore from this version. */
  restoredFrom?: number;
  /** ART-36: the artifact version it was exported from. */
  artifactVersion?: number;
}

/** ART-03: the most versions an item keeps; beyond it the oldest goes, never the first or the current. */
export const LIBRARY_VERSIONS_KEPT = 20;

/** ART-03: a version as the Files list shows it, with the file that opens it. */
export interface ProjectLibraryVersionEntry {
  n: number;
  copiedAt: number;
  size: number;
  /** The file of this version: the copy in assets/ for the current one. */
  path: string;
  current: boolean;
  restoredFrom?: number;
}

interface LibraryFile {
  version: 1;
  items: LibraryItem[];
}

/** A row of the Files list. */
export interface ProjectLibraryEntry extends LibraryItem {
  /** Bytes of the copy (a folder: all its files). */
  sizeBytes: number;
  /** How many files the copy holds: 1 for a file, all of a folder's files for a folder. */
  fileCount: number;
  /** A file's MIME type. */
  mimeType?: string;
  /** Absolute path of the copy, for Open and Reveal in folder. */
  absolutePath: string;
  /** The original changed since it was copied. */
  changed?: boolean;
  /** The original is no longer there. */
  sourceGone?: boolean;
  /** ART-03: the current version's number (1 for a file with no other version). */
  version: number;
  /** ART-03: every version kept, oldest first (files only). */
  versionList?: ProjectLibraryVersionEntry[];
}

/** Error with a reason the Files list shows as it is. */
export class LibraryError extends Error {
  constructor(
    readonly code:
      | 'tooManyFiles'
      | 'fileTooBig'
      | 'pickTooBig'
      | 'notAFile'
      | 'notAFolder'
      | 'folderEmpty'
      | 'tooManyFolders'
      | 'unknownEntry'
      | 'noOriginal'
      | 'originalGone'
      | 'producedReplace'
      | 'outsideSession'
      | 'projectNotFound'
      | 'unknownVersion',
    message: string,
  ) {
    super(message);
    this.name = 'LibraryError';
  }
}

/** The Coding Agent's words for a file over the per-file limit. */
function fileTooBig(file: string): LibraryError {
  return new LibraryError('fileTooBig', libraryFileTooBigMessage(file));
}

const LIBRARY_FILENAME = 'library.json';

export function getProjectLibraryPath(workspaceRootPath: string, projectSlug: string): string {
  return join(getProjectPath(workspaceRootPath, projectSlug), LIBRARY_FILENAME);
}

const hidden = (name: string) => name.startsWith('.');
/** UTF-16 order, the same on every machine. */
const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function readLibrary(workspaceRootPath: string, projectSlug: string): LibraryFile {
  const path = getProjectLibraryPath(workspaceRootPath, projectSlug);
  if (!existsSync(path)) return { version: 1, items: [] };
  try {
    const parsed = readJsonFileSync<LibraryFile>(path);
    return Array.isArray(parsed?.items) ? { version: 1, items: parsed.items.filter(isItem) } : { version: 1, items: [] };
  } catch {
    // An unreadable record loses only the provenance: the files are still listed (as added).
    return { version: 1, items: [] };
  }
}

function isItem(value: unknown): value is LibraryItem {
  const item = value as LibraryItem | null;
  return !!item && typeof item.id === 'string' && typeof item.name === 'string'
    && (item.kind === 'file' || item.kind === 'folder') && (item.origin === 'added' || item.origin === 'produced');
}

function writeLibrary(workspaceRootPath: string, projectSlug: string, library: LibraryFile): void {
  atomicWriteFileSync(getProjectLibraryPath(workspaceRootPath, projectSlug), JSON.stringify(library, null, 2));
}

function requireProject(workspaceRootPath: string, projectSlug: string): string {
  if (!projectExists(workspaceRootPath, projectSlug)) {
    throw new LibraryError('projectNotFound', `Project not found: ${projectSlug}`);
  }
  ensureProjectAssetsDir(workspaceRootPath, projectSlug);
  return getProjectAssetsPath(workspaceRootPath, projectSlug);
}

/**
 * The record as assets/ holds it now: a row whose copy is gone is dropped, and a file or
 * folder put there some other way becomes the person's, with no original to compare.
 */
function settled(workspaceRootPath: string, projectSlug: string): { dir: string; library: LibraryFile } {
  const dir = requireProject(workspaceRootPath, projectSlug);
  const { library, changed } = settle(workspaceRootPath, projectSlug, dir);
  if (changed) writeLibrary(workspaceRootPath, projectSlug, library);
  return { dir, library };
}

/** The settled record of `dir` (see settled), without writing it; `changed` = it differs from library.json. */
function settle(workspaceRootPath: string, projectSlug: string, dir: string): { library: LibraryFile; changed: boolean } {
  const library = readLibrary(workspaceRootPath, projectSlug);
  const there = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => !hidden(entry.name) && (entry.isFile() || entry.isDirectory()));
  const kinds = new Map(there.map((entry) => [entry.name, entry.isDirectory() ? 'folder' : 'file'] as const));
  const kept = library.items.filter((item) => kinds.get(item.name) === item.kind);
  const known = new Set(kept.map((item) => item.name));
  const found: LibraryItem[] = there
    .filter((entry) => !known.has(entry.name))
    .map((entry) => ({
      id: newId(),
      name: entry.name,
      kind: entry.isDirectory() ? 'folder' as const : 'file' as const,
      origin: 'added' as const,
      copiedAt: lstatSync(join(dir, entry.name)).mtimeMs,
    }));
  const next: LibraryFile = { version: 1, items: [...kept, ...found] };
  return { library: next, changed: found.length > 0 || kept.length !== library.items.length };
}

function newId(): string {
  return `lib_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

/** `name`, or "name (2).ext", "name (3).ext"…: the first `dir` does not have. */
function freeName(dir: string, name: string): string {
  const { name: stem, ext } = parse(name);
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? name : `${stem} (${n})${ext}`;
    if (!existsSync(join(dir, candidate))) return candidate;
  }
}

/** A name for a copy: the original's base name, without path separators or control characters. */
function copyName(source: string): string {
  const base = basename(source).replace(/[\\/\x00-\x1f\x7f]+/g, '').replace(/^\.+/, '');
  return (base || `file_${randomUUID().slice(0, 8)}`).slice(0, 255);
}

/** Copies a file over `target` whole or not at all: a copy beside it, then a rename. */
function copyOver(source: string, target: string): void {
  const temporary = join(dirname(target), `.replacing-${randomUUID()}`);
  try {
    copyProjectFile(source, temporary);
    renameSync(temporary, target);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

// ============================================================
// Versions (ART-03)
// ============================================================

/** Where an item's earlier versions are kept: beside assets/, so no session lists them. */
export function getLibraryVersionsPath(workspaceRootPath: string, projectSlug: string, id: string): string {
  return join(getProjectPath(workspaceRootPath, projectSlug), 'library-versions', id);
}

function versionFile(workspaceRootPath: string, projectSlug: string, item: LibraryItem, n: number): string {
  return join(getLibraryVersionsPath(workspaceRootPath, projectSlug, item.id), `v${n}`, item.name);
}

/** sha256 of a file, read in pieces (a Library file may be 1 GB). */
export function fileDigest(path: string): string {
  const hash = createHash('sha256');
  const fd = openSync(path, 'r');
  try {
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    for (;;) {
      const read = readSync(fd, buffer, 0, buffer.length, null);
      if (read <= 0) break;
      hash.update(buffer.subarray(0, read));
    }
  } finally {
    closeSync(fd);
  }
  return hash.digest('hex');
}

/** An item's versions; one written before versions is version 1, read from its copy. */
function versionsOf(item: LibraryItem, copy: string): LibraryVersion[] {
  if (item.versions?.length) return item.versions;
  if (item.kind !== 'file' || !existsSync(copy)) return [];
  return [{
    n: 1,
    copiedAt: item.copiedAt,
    size: lstatSync(copy).size,
    digest: fileDigest(copy),
    ...(item.sessionId ? { sessionId: item.sessionId } : {}),
    ...(item.threadId ? { threadId: item.threadId } : {}),
  }];
}

/** The current version's number, without reading the file. */
function currentVersion(item: LibraryItem): number {
  return item.versions?.length ? item.versions[item.versions.length - 1]!.n : 1;
}

interface NewVersion {
  sessionId?: string;
  threadId?: string;
  restoredFrom?: number;
  /** ART-36: the artifact version this Library version was exported from. */
  artifactVersion?: number;
}

/**
 * ART-03: `source` becomes the item's next version. The current copy moves to its version's
 * folder and `source` is copied into assets/ in its place, whole or not at all. Content equal
 * to the current version adds nothing (`added: false`). Beyond LIBRARY_VERSIONS_KEPT the oldest
 * version goes, never the first or the current. Mutates `item`; the caller writes library.json.
 */
function addVersion(
  workspaceRootPath: string,
  projectSlug: string,
  dir: string,
  item: LibraryItem,
  source: string,
  meta: NewVersion,
  isClosed?: IsClosed,
): { added: boolean } {
  const copy = join(dir, item.name);
  const versions = versionsOf(item, copy);
  const digest = fileDigest(source);
  const last = versions[versions.length - 1];
  if (last && last.digest === digest && existsSync(copy)) {
    item.versions = versions;
    return { added: false };
  }
  const size = lstatSync(source).size;
  const temporary = join(dir, `.replacing-${randomUUID()}`);
  copyProjectFile(source, temporary, isClosed);
  try {
    if (last && existsSync(copy)) {
      const kept = versionFile(workspaceRootPath, projectSlug, item, last.n);
      mkdirSync(dirname(kept), { recursive: true });
      renameSync(copy, kept);
    }
    renameSync(temporary, copy);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
  const now = Date.now();
  const next: LibraryVersion = {
    n: last ? last.n + 1 : 1,
    copiedAt: now,
    size,
    digest,
    ...(meta.sessionId ? { sessionId: meta.sessionId } : {}),
    ...(meta.threadId ? { threadId: meta.threadId } : {}),
    ...(meta.restoredFrom !== undefined ? { restoredFrom: meta.restoredFrom } : {}),
    ...(meta.artifactVersion !== undefined ? { artifactVersion: meta.artifactVersion } : {}),
  };
  versions.push(next);
  while (versions.length > LIBRARY_VERSIONS_KEPT) {
    const [pruned] = versions.splice(1, 1);
    rmSync(dirname(versionFile(workspaceRootPath, projectSlug, item, pruned!.n)), { recursive: true, force: true });
  }
  item.versions = versions;
  item.copiedAt = now;
  return { added: true };
}

/**
 * MCH-2: every version of every file of the Library, with its file: what a thread's own machine compares, to find what the thread put there.
 */
export function libraryVersionFiles(workspaceRootPath: string, projectSlug: string): Array<{ item: LibraryItem; version: LibraryVersion; file: string }> {
  if (!projectExists(workspaceRootPath, projectSlug)) return [];
  const { dir, library } = settled(workspaceRootPath, projectSlug);
  return library.items.flatMap((item) => {
    const copy = join(dir, item.name);
    const versions = versionsOf(item, copy);
    return versions.map((version, index) => ({
      item, version, file: index === versions.length - 1 ? copy : versionFile(workspaceRootPath, projectSlug, item, version.n),
    }));
  });
}

/**
 * MCH-2: puts one version of a file that a thread saved on its own machine into this Library. An item that is not here comes with its id, so
 * that the thread's report still names it, and gets a free name; one that is here gets the version as its next. The same content is there once.
 */
export function adoptLibraryVersion(workspaceRootPath: string, projectSlug: string, given: LibraryItem, version: LibraryVersion, file: string): LibraryItem {
  const { dir, library } = settled(workspaceRootPath, projectSlug);
  const known = library.items.find((item) => item.id === given.id);
  if (known) {
    const copy = join(dir, known.name);
    if (!versionsOf(known, copy).some((v) => v.digest === version.digest)) {
      addVersion(workspaceRootPath, projectSlug, dir, known, file, version);
      writeLibrary(workspaceRootPath, projectSlug, library);
    }
    return known;
  }
  const item: LibraryItem = { ...given, name: freeName(dir, copyName(given.name)), versions: [version] };
  copyOver(file, join(dir, item.name));
  library.items.push(item);
  writeLibrary(workspaceRootPath, projectSlug, library);
  return item;
}

/** ART-03: an item's versions with the file of each, oldest first (empty for a folder). */
function versionEntries(workspaceRootPath: string, projectSlug: string, item: LibraryItem, copy: string): ProjectLibraryVersionEntry[] {
  if (item.kind !== 'file') return [];
  const versions = item.versions?.length
    ? item.versions
    : [{ n: 1, copiedAt: item.copiedAt, size: existsSync(copy) ? lstatSync(copy).size : 0 }];
  const current = versions[versions.length - 1]!.n;
  return versions.map((version) => ({
    n: version.n,
    copiedAt: version.copiedAt,
    size: version.size,
    path: version.n === current ? copy : versionFile(workspaceRootPath, projectSlug, item, version.n),
    current: version.n === current,
    ...('restoredFrom' in version && version.restoredFrom !== undefined ? { restoredFrom: version.restoredFrom } : {}),
  }));
}

/**
 * ART-03: **Restore** an earlier version: a new version equal to it (history is never
 * rewritten). Restoring a version equal to the current one adds nothing.
 */
export function restoreProjectLibraryVersion(
  workspaceRootPath: string,
  projectSlug: string,
  id: string,
  n: number,
): { entry: ProjectLibraryEntry; added: boolean } {
  const { dir, library } = settled(workspaceRootPath, projectSlug);
  const item = library.items.find((candidate) => candidate.id === id);
  if (!item || item.kind !== 'file') throw new LibraryError('unknownEntry', 'That item is no longer in the Library.');
  const copy = join(dir, item.name);
  const versions = versionsOf(item, copy);
  const chosen = versions.find((version) => version.n === n);
  if (!chosen) throw new LibraryError('unknownVersion', `Version ${n} of ${item.name} is no longer kept.`);
  const current = versions[versions.length - 1]!;
  if (chosen.n === current.n) return { entry: listProjectLibrary(workspaceRootPath, projectSlug).find((e) => e.id === id)!, added: false };
  const source = versionFile(workspaceRootPath, projectSlug, item, chosen.n);
  if (!existsSync(source)) throw new LibraryError('unknownVersion', `Version ${n} of ${item.name} is no longer kept.`);
  // Restoring reads its source from the versions folder, which addVersion may prune: copy it aside first.
  const aside = join(dir, `.restoring-${randomUUID()}`);
  copyProjectFile(source, aside);
  try {
    item.versions = versions;
    const { added } = addVersion(workspaceRootPath, projectSlug, dir, item, aside, { restoredFrom: chosen.n });
    writeLibrary(workspaceRootPath, projectSlug, library);
    return { entry: listProjectLibrary(workspaceRootPath, projectSlug).find((e) => e.id === id)!, added };
  } finally {
    rmSync(aside, { force: true });
  }
}

// ============================================================
// Folders
// ============================================================

interface FolderFile {
  relative: string;
  size: number;
  mtimeMs: number;
}

/** What a folder gives within its limits, and how many files those left out. */
export interface FolderPick {
  files: FolderFile[];
  bytes: number;
  leftOut: number;
}

/**
 * The files a folder gives: files before sub-folders, each by name, never a hidden file
 * or folder, `node_modules` or a symbolic link; a file over 30 MB is left out, and so is
 * every file once 100 are taken or the next would pass 200 MB.
 */
export function pickFolderFiles(folder: string): FolderPick {
  const pick: FolderPick = { files: [], bytes: 0, leftOut: 0 };
  let seen = 0;
  const walk = (rel: string): void => {
    let entries: Dirent[];
    try {
      entries = readdirSync(join(folder, rel), { withFileTypes: true });
    } catch {
      return;
    }
    const shown = entries.filter((entry) => !hidden(entry.name)).sort((a, b) => byName(a.name, b.name));
    for (const entry of shown.filter((candidate) => candidate.isFile())) {
      if (++seen > LIBRARY_FOLDER_LIMITS.walk) return;
      let stat;
      try {
        stat = lstatSync(join(folder, rel, entry.name));
      } catch {
        continue;
      }
      if (!stat.isFile()) continue;
      const full = pick.files.length >= LIBRARY_FOLDER_LIMITS.files || pick.bytes + stat.size > LIBRARY_FOLDER_LIMITS.bytes;
      if (stat.size > LIBRARY_FOLDER_LIMITS.fileBytes || full) {
        pick.leftOut++;
        continue;
      }
      pick.files.push({ relative: join(rel, entry.name), size: stat.size, mtimeMs: stat.mtimeMs });
      pick.bytes += stat.size;
    }
    for (const entry of shown.filter((candidate) => candidate.isDirectory() && candidate.name !== 'node_modules')) {
      if (++seen > LIBRARY_FOLDER_LIMITS.walk) return;
      walk(join(rel, entry.name));
    }
  };
  walk('');
  return pick;
}

/** What a folder gave, as one digest: it changes when a file it gave changes, goes or comes. */
export function folderStamp(pick: FolderPick): string {
  const hash = createHash('sha256');
  for (const file of pick.files) hash.update(`${file.relative}\u0000${file.size}\u0000${Math.trunc(file.mtimeMs)}\n`);
  hash.update(`left out ${pick.leftOut}`);
  return hash.digest('hex');
}

/** Copies a folder's pick into `target`, which must not exist; nothing is left of a failed copy. */
function copyPick(folder: string, pick: FolderPick, target: string): void {
  mkdirSync(target);
  try {
    for (const file of pick.files) {
      mkdirSync(dirname(join(target, file.relative)), { recursive: true });
      copyProjectFile(join(folder, file.relative), join(target, file.relative));
    }
  } catch (error) {
    rmSync(target, { recursive: true, force: true });
    throw error;
  }
}

/** The files of a copied folder, relative to it (for the size and the prompt manifest). */
export function listFolderCopy(folder: string): { relative: string; size: number }[] {
  const out: { relative: string; size: number }[] = [];
  const walk = (rel: string) => {
    let entries: Dirent[];
    try {
      entries = readdirSync(join(folder, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => byName(a.name, b.name))) {
      const childRel = join(rel, entry.name);
      if (entry.isDirectory()) walk(childRel);
      else if (entry.isFile()) {
        try {
          out.push({ relative: childRel, size: lstatSync(join(folder, childRel)).size });
        } catch {
          // Gone meanwhile.
        }
      }
    }
  };
  walk('');
  return out;
}

function folderNotice(name: string, pick: FolderPick): string | undefined {
  if (!pick.leftOut) return undefined;
  return `${pick.files.length} files of "${name}" were copied; ${pick.leftOut} were left out (a folder gives at most `
    + `${LIBRARY_FOLDER_LIMITS.files} files and ${LIBRARY_FOLDER_LIMITS.bytes / MB} MB, without hidden files, `
    + `node_modules and files over ${LIBRARY_FOLDER_LIMITS.fileBytes / MB} MB).`;
}

function folderPickOf(folder: string): FolderPick {
  let stat;
  try {
    stat = lstatSync(folder);
  } catch {
    stat = undefined;
  }
  if (!stat?.isDirectory()) throw new LibraryError('notAFolder', `${folder} is not a folder.`);
  const pick = pickFolderFiles(folder);
  if (pick.files.length === 0) {
    throw new LibraryError(
      'folderEmpty',
      `${basename(folder)} has no files to copy: hidden files, files over ${LIBRARY_FOLDER_LIMITS.fileBytes / MB} MB and node_modules are left out.`,
    );
  }
  return pick;
}

// ============================================================
// Listing
// ============================================================

function originalNow(item: LibraryItem): Pick<ProjectLibraryEntry, 'changed' | 'sourceGone'> {
  if (item.origin !== 'added' || !item.source) return {};
  let stat;
  try {
    stat = lstatSync(item.source);
  } catch {
    return { sourceGone: true };
  }
  if (item.kind === 'file') {
    if (!stat.isFile()) return { sourceGone: true };
    const same = stat.size === item.sourceSize && Math.trunc(stat.mtimeMs) === Math.trunc(item.sourceMtimeMs ?? -1);
    return same ? {} : { changed: true };
  }
  if (!stat.isDirectory()) return { sourceGone: true };
  return folderStamp(pickFolderFiles(item.source)) === item.sourceStamp ? {} : { changed: true };
}

/** The Files list: every file and folder of the Library, newest first, each checked against its original. */
export function listProjectLibrary(workspaceRootPath: string, projectSlug: string): ProjectLibraryEntry[] {
  const { dir, library } = settled(workspaceRootPath, projectSlug);
  return library.items
    .map((item): ProjectLibraryEntry => {
      const absolutePath = join(dir, item.name);
      let sizeBytes = 0;
      let fileCount = item.kind === 'folder' ? 0 : 1;
      try {
        if (item.kind === 'folder') {
          const files = listFolderCopy(absolutePath);
          sizeBytes = files.reduce((sum, file) => sum + file.size, 0);
          fileCount = files.length;
        } else {
          sizeBytes = lstatSync(absolutePath).size;
        }
      } catch {
        // Gone meanwhile: listed with no size until the next settle drops it.
      }
      const versionList = versionEntries(workspaceRootPath, projectSlug, item, absolutePath);
      return {
        ...item,
        sizeBytes,
        fileCount,
        absolutePath,
        version: currentVersion(item),
        ...(item.kind === 'file' ? { mimeType: getMimeType(absolutePath), versionList } : {}),
        ...originalNow(item),
      };
    })
    .sort((a, b) => b.copiedAt - a.copiedAt || byName(a.name, b.name));
}

// ============================================================
// Adding
// ============================================================

/** Checks a pick of files against the pick limits; refuses the whole pick in words. */
function checkFilePick(paths: readonly string[]): { path: string; size: number; mtimeMs: number }[] {
  if (paths.length > LIBRARY_FILE_LIMITS.files) {
    throw new LibraryError('tooManyFiles', libraryTooManyFilesMessage());
  }
  let total = 0;
  const files = paths.map((raw) => {
    const path = resolve(raw);
    let stat;
    try {
      stat = lstatSync(path);
    } catch {
      stat = undefined;
    }
    if (!stat?.isFile()) throw new LibraryError('notAFile', `${path} is not a file.`);
    if (stat.size > LIBRARY_FILE_LIMITS.fileBytes) throw fileTooBig(path);
    total += stat.size;
    return { path, size: stat.size, mtimeMs: stat.mtimeMs };
  });
  if (total > LIBRARY_FILE_LIMITS.totalBytes) {
    throw new LibraryError('pickTooBig', libraryPickTooBigMessage());
  }
  return files;
}

export interface AddLibraryFilesResult {
  added: ProjectLibraryEntry[];
  /** Files that could not be copied, with the reason. */
  failed: { name: string; reason: string }[];
}

/** What a file's entry remembers of its original. An upload has none: the original is on the person's own computer. */
function originalOf(
  workspaceRootPath: string,
  file: { path: string; size: number; mtimeMs: number },
): Pick<LibraryItem, 'source' | 'sourceSize' | 'sourceMtimeMs'> {
  if (isWorkspaceUpload(workspaceRootPath, file.path)) return {};
  return { source: file.path, sourceSize: file.size, sourceMtimeMs: file.mtimeMs };
}

/**
 * **Add files…**: copies each picked file in under a free name, remembering its original. A file
 * uploaded from the browser is given up once it is copied, unless `keepUploads` says that the
 * caller may still fail and be asked again with the same files.
 */
export function addProjectLibraryFiles(
  workspaceRootPath: string,
  projectSlug: string,
  paths: readonly string[],
  options: { keepUploads?: boolean } = {},
): AddLibraryFilesResult {
  const files = checkFilePick(paths);
  const { dir, library } = settled(workspaceRootPath, projectSlug);
  const addedIds: string[] = [];
  const copied: string[] = [];
  const failed: { name: string; reason: string }[] = [];
  for (const file of files) {
    try {
      const name = freeName(dir, copyName(file.path));
      copyProjectFile(file.path, join(dir, name));
      const item: LibraryItem = {
        id: newId(), name, kind: 'file', origin: 'added',
        ...originalOf(workspaceRootPath, file), copiedAt: Date.now(),
      };
      library.items.push(item);
      addedIds.push(item.id);
      copied.push(file.path);
    } catch (error) {
      failed.push({ name: basename(file.path), reason: error instanceof Error ? error.message : String(error) });
    }
  }
  writeLibrary(workspaceRootPath, projectSlug, library);
  if (!options.keepUploads) for (const path of copied) releaseWorkspaceUpload(workspaceRootPath, path);
  const entries = listProjectLibrary(workspaceRootPath, projectSlug);
  return { added: entries.filter((entry) => addedIds.includes(entry.id)), failed };
}

export interface AddLibraryFolderResult {
  entry: ProjectLibraryEntry;
  /** Files the folder's limits left out. */
  leftOut: number;
  /** A sentence saying how many files were left out, when any were. */
  notice?: string;
}

/** **Add folder…**: copies the folder's first files in, within the folder limits. */
export function addProjectLibraryFolder(
  workspaceRootPath: string,
  projectSlug: string,
  folderPath: string,
): AddLibraryFolderResult {
  const folder = resolve(folderPath);
  const { dir, library } = settled(workspaceRootPath, projectSlug);
  if (library.items.filter((item) => item.kind === 'folder').length >= LIBRARY_FOLDER_LIMITS.folders) {
    throw new LibraryError('tooManyFolders', `A project's Library holds at most ${LIBRARY_FOLDER_LIMITS.folders} folders.`);
  }
  const pick = folderPickOf(folder);
  const name = freeName(dir, copyName(folder));
  copyPick(folder, pick, join(dir, name));
  const item: LibraryItem = {
    id: newId(), name, kind: 'folder', origin: 'added', source: folder,
    sourceStamp: folderStamp(pick), files: pick.files.length,
    ...(pick.leftOut ? { leftOut: pick.leftOut } : {}),
    copiedAt: Date.now(),
  };
  library.items.push(item);
  writeLibrary(workspaceRootPath, projectSlug, library);
  const entry = listProjectLibrary(workspaceRootPath, projectSlug).find((e) => e.id === item.id)!;
  return { entry, leftOut: pick.leftOut, ...(pick.leftOut ? { notice: folderNotice(basename(folder), pick) } : {}) };
}

/** Copies a copied folder (every file in it, no symbolic links) into `target`, which must not exist. */
function copyFolderCopy(folder: string, target: string): void {
  mkdirSync(target);
  try {
    for (const file of listFolderCopy(folder)) {
      mkdirSync(dirname(join(target, file.relative)), { recursive: true });
      copyProjectFile(join(folder, file.relative), join(target, file.relative));
    }
  } catch (error) {
    rmSync(target, { recursive: true, force: true });
    throw error;
  }
}

/**
 * **Import from project** (PRJ-01): copies every file and folder of one project's Library into
 * another. Each row keeps where it came from, so an added file or folder still says when its
 * original changed and can be replaced, and a session's output still names its session. A
 * name the target already has gets " (2)". The source project is only read (its library.json
 * is never rewritten). Returns how many files and folders were copied.
 */
export function copyProjectLibrary(workspaceRootPath: string, sourceSlug: string, targetSlug: string): number {
  if (!projectExists(workspaceRootPath, sourceSlug)) {
    throw new LibraryError('projectNotFound', `Project not found: ${sourceSlug}`);
  }
  const sourceDir = getProjectAssetsPath(workspaceRootPath, sourceSlug);
  if (!existsSync(sourceDir)) return 0;
  const { library: source } = settle(workspaceRootPath, sourceSlug, sourceDir);
  const { dir, library } = settled(workspaceRootPath, targetSlug);
  const copiedAt = Date.now();
  let copied = 0;
  // Oldest first, so the target lists them in the source's order.
  for (const item of [...source.items].sort((a, b) => a.copiedAt - b.copiedAt)) {
    const from = join(sourceDir, item.name);
    const name = freeName(dir, item.name);
    if (item.kind === 'folder') copyFolderCopy(from, join(dir, name));
    else copyProjectFile(from, join(dir, name));
    // ART-03: the current version only; the source project keeps its history.
    const { versions: _history, ...current } = item;
    library.items.push({ ...current, id: newId(), name, copiedAt: copiedAt + copied });
    copied++;
  }
  if (copied > 0) writeLibrary(workspaceRootPath, targetSlug, library);
  return copied;
}

// ============================================================
// Replace, remove, session outputs
// ============================================================

/**
 * **Replace**: the copy made again from its original, or, with `picked`, from another file
 * or folder, which is its original from then on. A session's output is replaced by that
 * session saving it again, not here. Returns a notice when a folder's limits left files out.
 */
export function replaceProjectLibraryItem(
  workspaceRootPath: string,
  projectSlug: string,
  id: string,
  picked?: string,
): { entry: ProjectLibraryEntry; notice?: string } {
  const { dir, library } = settled(workspaceRootPath, projectSlug);
  const index = library.items.findIndex((item) => item.id === id);
  const item = library.items[index];
  if (!item) throw new LibraryError('unknownEntry', 'That item is no longer in the Library.');
  if (item.origin === 'produced' && !picked) {
    throw new LibraryError('producedReplace', item.threadId
      ? `${item.name} was delivered by a thread: its next report of the file adds a new version, and earlier versions are kept.`
      : `${item.name} came from a session: the session adds a new version when it saves it again, and earlier versions are kept.`);
  }
  const source = picked ? resolve(picked) : item.source;
  if (!source) throw new LibraryError('noOriginal', `${item.name} has no original to copy again.`);
  const copy = join(dir, item.name);
  let notice: string | undefined;

  if (item.kind === 'file') {
    let stat;
    try {
      stat = lstatSync(source);
    } catch {
      stat = undefined;
    }
    if (!stat?.isFile()) throw new LibraryError('originalGone', `The original of ${item.name} is gone (${source}).`);
    if (stat.size > LIBRARY_FILE_LIMITS.fileBytes) throw fileTooBig(source);
    copyOver(source, copy);
    library.items[index] = {
      id: item.id, name: item.name, kind: 'file', origin: 'added',
      ...originalOf(workspaceRootPath, { path: source, size: stat.size, mtimeMs: stat.mtimeMs }), copiedAt: Date.now(),
    };
  } else {
    let pick: FolderPick;
    try {
      pick = folderPickOf(source);
    } catch (error) {
      if (error instanceof LibraryError && error.code === 'notAFolder' && !picked) {
        throw new LibraryError('originalGone', `The original of ${item.name} is gone (${source}).`);
      }
      throw error;
    }
    // The new copy beside the old, then in its place: a failed copy leaves the old one.
    const temporary = join(dir, `.replacing-${randomUUID()}`);
    copyPick(source, pick, temporary);
    rmSync(copy, { recursive: true, force: true });
    renameSync(temporary, copy);
    library.items[index] = {
      id: item.id, name: item.name, kind: 'folder', origin: 'added', source,
      sourceStamp: folderStamp(pick), files: pick.files.length,
      ...(pick.leftOut ? { leftOut: pick.leftOut } : {}),
      copiedAt: Date.now(),
    };
    notice = folderNotice(item.name, pick);
  }
  writeLibrary(workspaceRootPath, projectSlug, library);
  if (item.kind === 'file') releaseWorkspaceUpload(workspaceRootPath, source);
  const entry = listProjectLibrary(workspaceRootPath, projectSlug).find((e) => e.id === id)!;
  return { entry, ...(notice ? { notice } : {}) };
}

/** Remove a file or folder from the Library (its copy; the original is never touched). */
export function removeProjectLibraryItem(workspaceRootPath: string, projectSlug: string, id: string): boolean {
  const { dir, library } = settled(workspaceRootPath, projectSlug);
  const item = library.items.find((candidate) => candidate.id === id);
  if (!item) return false;
  rmSync(join(dir, item.name), { recursive: item.kind === 'folder', force: true });
  rmSync(getLibraryVersionsPath(workspaceRootPath, projectSlug, item.id), { recursive: true, force: true });
  writeLibrary(workspaceRootPath, projectSlug, { version: 1, items: library.items.filter((candidate) => candidate !== item) });
  return true;
}

/** Whether `file` lies strictly inside `dir`. */
function inside(dir: string, file: string): boolean {
  const rel = relative(dir, file);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

export interface SaveSessionOutputInput {
  /** The file, absolute or relative to `baseDir`. */
  path: string;
  /** The folder a relative path is read from (the session's working directory). */
  baseDir: string;
  /** Folders the file may come from: where the session works and its own folder. */
  allowedRoots: string[];
  sessionId: string;
  sessionName: string;
}

/**
 * A file a session saves as its output (`project_library_save`): copied into the Library
 * with the session's id and name. The same session saving the same file again adds a new
 * version (ART-03); earlier versions are kept, and the same content again adds none. Only a
 * regular file of at most 1 GB from where the session works (or the session's own folder)
 * is copied.
 */
export function saveSessionOutputToLibrary(
  workspaceRootPath: string,
  projectSlug: string,
  input: SaveSessionOutputInput,
): { entry: ProjectLibraryEntry; replaced: boolean; version: number; unchanged: boolean } {
  const file = resolve(input.baseDir, input.path);
  const roots = input.allowedRoots.filter(Boolean).map((root) => resolve(root));
  if (!roots.some((root) => inside(root, file))) {
    throw new LibraryError('outsideSession', `${file} is not in this session's working directory or session folder.`);
  }
  let stat;
  try {
    stat = lstatSync(file);
  } catch {
    stat = undefined;
  }
  if (!stat?.isFile()) throw new LibraryError('notAFile', `${file} is not a file.`);
  if (stat.size > LIBRARY_FILE_LIMITS.fileBytes) throw fileTooBig(file);
  const { dir, library } = settled(workspaceRootPath, projectSlug);
  const earlier = library.items.find(
    (item) => item.origin === 'produced' && item.sessionId === input.sessionId && item.source === file,
  );
  const item: LibraryItem = earlier ?? {
    id: newId(),
    name: freeName(dir, copyName(file)),
    kind: 'file',
    origin: 'produced',
    source: file,
    sessionId: input.sessionId,
    sessionName: input.sessionName,
    copiedAt: Date.now(),
  };
  item.sessionName = input.sessionName;
  const { added } = addVersion(workspaceRootPath, projectSlug, dir, item, file, { sessionId: input.sessionId });
  if (!earlier) library.items.push(item);
  writeLibrary(workspaceRootPath, projectSlug, library);
  const entry = listProjectLibrary(workspaceRootPath, projectSlug).find((e) => e.id === item.id)!;
  return { entry, replaced: !!earlier, version: currentVersion(item), unchanged: !added };
}

export interface ArtifactExportToLibraryInput {
  /** The file's name (`Q3 review.pdf`). */
  fileName: string;
  bytes: Uint8Array;
  artifact: LibraryArtifactSource;
  /** The session that exported it (the agent's `export_artifact`), if any. */
  sessionId?: string;
  sessionName?: string;
}

/**
 * ART-36: an artifact export added to the project's Library: a copy that names its artifact
 * and version. The same artifact exported again to the same format and file name adds a version
 * of that copy (ART-03; the same bytes again add none), whichever version of the artifact it is.
 */
export function saveArtifactExportToLibrary(
  workspaceRootPath: string,
  projectSlug: string,
  input: ArtifactExportToLibraryInput,
): { entry: ProjectLibraryEntry; replaced: boolean; version: number; unchanged: boolean } {
  if (input.bytes.byteLength > LIBRARY_FILE_LIMITS.fileBytes) throw fileTooBig(input.fileName);
  const { dir, library } = settled(workspaceRootPath, projectSlug);
  const name = copyName(input.fileName);
  const earlier = library.items.find(
    (item) => item.kind === 'file' && item.artifact?.id === input.artifact.id && item.artifact.format === input.artifact.format
      && basename(item.source ?? '') === name,
  );
  const staging = join(dir, `.export-${randomUUID()}`);
  writeFileSync(staging, input.bytes);
  try {
    const item: LibraryItem = earlier ?? {
      id: newId(),
      name: freeName(dir, name),
      kind: 'file',
      origin: 'produced',
      // Not a path anyone reads: the artifact is the original. Kept so a re-export finds its copy by name.
      source: `artifact:${input.artifact.id}/${name}`,
      ...(input.sessionId ? { sessionId: input.sessionId, sessionName: input.sessionName ?? '' } : {}),
      artifact: input.artifact,
      copiedAt: Date.now(),
    };
    item.artifact = input.artifact;
    const { added } = addVersion(workspaceRootPath, projectSlug, dir, item, staging, {
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
      artifactVersion: input.artifact.version,
    });
    if (!earlier) library.items.push(item);
    writeLibrary(workspaceRootPath, projectSlug, library);
    const entry = listProjectLibrary(workspaceRootPath, projectSlug).find((e) => e.id === item.id)!;
    return { entry, replaced: !!earlier, version: currentVersion(item), unchanged: !added };
  } finally {
    rmSync(staging, { force: true });
  }
}

export interface ThreadDeliveriesInput {
  threadId: string;
  threadTitle: string;
  /** Where the thread works (its worktree, or the folder): the files must lie inside it. */
  where: string;
  /** The report's `delivered`: paths where it works, absolute or relative to it. */
  files: readonly string[];
  /** THR-14: the folders the files may lie in (default: `where` alone). */
  roots?: readonly string[];
  /** One of `roots` that holds what the thread's own browser kept. In a cloud workspace it lies among what the app keeps to itself, and no command writes there. */
  browser?: string;
  /** THR-14: the files it takes (others are skipped), and why one is not taken. */
  accept?: { pattern: RegExp; reason: string };
  /** The thread's session: what it already saved to the Library (`project_library_save`) is not copied again. */
  sessionId?: string;
}

/**
 * The copy of the thread's (or its session's) that already holds exactly this file, under any
 * name: live, a thread saved its two screenshots with project_library_save and listed them in its
 * report too, and the Library showed each picture twice.
 */
function sameContentCopy(dir: string, items: readonly LibraryItem[], file: string, size: number, owner: { threadId: string; sessionId?: string }): LibraryItem | undefined {
  let digest: string | undefined;
  for (const item of items) {
    if (item.kind !== 'file' || item.origin !== 'produced') continue;
    if (item.threadId !== owner.threadId && !(owner.sessionId && item.sessionId === owner.sessionId)) continue;
    const copy = join(dir, item.name);
    const current = item.versions?.[item.versions.length - 1];
    let copySize: number;
    try {
      copySize = current?.size ?? lstatSync(copy).size;
    } catch {
      continue;
    }
    if (copySize !== size || !existsSync(copy)) continue;
    digest ??= fileDigest(file);
    if ((current?.digest ?? fileDigest(copy)) === digest) return item;
  }
  return undefined;
}

/**
 * THR-19: the files a thread delivered in its report (`report_to_project` `delivered`), copied into
 * the Library with the thread's id and title. The thread's next report of the same file adds a
 * new version of that copy (ART-03), and the same content again adds none. A file the thread or its
 * session already has in the Library, byte for byte, keeps that copy (`files` names it), and so does a
 * path of the Library itself: a thread that saved its file there may report where it is now. A file
 * outside where it works, a link, or one over 1 GB is skipped, with why.
 */
export function saveThreadDeliveriesToLibrary(
  workspaceRootPath: string,
  projectSlug: string,
  input: ThreadDeliveriesInput,
): { copied: LibraryItem[]; files: { file: string; item: LibraryItem }[]; skipped: { file: string; reason: string }[] } {
  const where = resolve(input.where);
  const roots = (input.roots?.length ? input.roots : [input.where]).map((root) => resolve(root));
  const files = [...new Set(input.files.map((file) => resolve(where, file)))];
  const copied: LibraryItem[] = [];
  // Each file taken, by its full path, with the copy that holds it
  const kept: { file: string; item: LibraryItem }[] = [];
  const skipped: { file: string; reason: string }[] = [];
  if (files.length === 0) return { copied, files: kept, skipped };
  const browser = input.browser && realPlace(resolve(input.browser));
  const isClosed: IsClosed = (place) => !(browser && inside(browser, place)) && isClosedInCloud(place);
  const { dir, library } = settled(workspaceRootPath, projectSlug);
  for (const file of files) {
    const there = library.items.find((item) => item.kind === 'file' && join(dir, item.name) === file);
    if (there) {
      kept.push({ file, item: there });
      continue;
    }
    if (!roots.some((root) => inside(root, file))) {
      skipped.push({ file, reason: 'it is not where the thread works' });
      continue;
    }
    if (input.accept && !input.accept.pattern.test(file)) {
      skipped.push({ file, reason: input.accept.reason });
      continue;
    }
    let stat;
    try {
      stat = lstatSync(file);
    } catch {
      stat = undefined;
    }
    if (!stat?.isFile()) {
      skipped.push({ file, reason: 'it is not a file' });
      continue;
    }
    if (stat.size > LIBRARY_FILE_LIMITS.fileBytes) {
      skipped.push({ file, reason: fileTooBig(file).message });
      continue;
    }
    try {
      const earlier = library.items.find(
        (item) => item.origin === 'produced' && item.threadId === input.threadId && item.source === file,
      );
      const same = earlier ? undefined : sameContentCopy(dir, library.items, file, stat.size, input);
      if (same) {
        kept.push({ file, item: same });
        continue;
      }
      const item: LibraryItem = earlier ?? {
        id: newId(),
        name: freeName(dir, copyName(file)),
        kind: 'file',
        origin: 'produced',
        source: file,
        threadId: input.threadId,
        threadTitle: input.threadTitle,
        copiedAt: Date.now(),
      };
      item.threadTitle = input.threadTitle;
      addVersion(workspaceRootPath, projectSlug, dir, item, file, { threadId: input.threadId }, isClosed);
      if (!earlier) library.items.push(item);
      copied.push(item);
      kept.push({ file, item });
    } catch (error) {
      skipped.push({ file, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  if (copied.length > 0) writeLibrary(workspaceRootPath, projectSlug, library);
  return { copied, files: kept, skipped };
}

/** THR-14: the files a thread's report may list as screenshots, and its recordings' videos. */
const SCREENSHOT_FILES = /\.(?:png|jpe?g|webp|gif)$/i;
const VIDEO_FILES = /\.(?:webm|mp4|gif)$/i;

/**
 * THR-14: a thread's screenshots (images the browser saved, where it works or in the app's own
 * folders) or its recordings' videos (`videos`), copied into the Library with the thread, as
 * delivered files are. Returns each copy by the file it came from.
 */
export function saveThreadScreenshotsToLibrary(
  workspaceRootPath: string,
  projectSlug: string,
  input: Omit<ThreadDeliveriesInput, 'accept'> & { videos?: boolean },
): { copied: { file: string; copy: string }[]; skipped: { file: string; reason: string }[] } {
  const accept = input.videos
    ? { pattern: VIDEO_FILES, reason: 'it is not a video' }
    : { pattern: SCREENSHOT_FILES, reason: 'it is not a picture' };
  const { files, skipped } = saveThreadDeliveriesToLibrary(workspaceRootPath, projectSlug, { ...input, accept });
  const dir = getProjectAssetsPath(workspaceRootPath, projectSlug);
  const where = resolve(input.where);
  const byResolved = new Map(input.files.map((file) => [resolve(where, file), file]));
  return {
    copied: files.map(({ file, item }) => ({ file: byResolved.get(file) ?? file, copy: join(dir, item.name) })),
    skipped,
  };
}

/**
 * Every file of the Library for the prompt manifest: top-level files by name, and the
 * files of each copied folder as `folder/relative/path`. At most `max` entries.
 */
export function listProjectLibraryFilesForPrompt(
  workspaceRootPath: string,
  projectSlug: string,
  max = 200,
): { filename: string; mimeType: string; sizeBytes: number }[] {
  const dir = getProjectAssetsPath(workspaceRootPath, projectSlug);
  if (!existsSync(dir)) return [];
  let entries: Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const folders = entries.filter((entry) => entry.isDirectory() && !hidden(entry.name)).sort((a, b) => byName(a.name, b.name));
  const out: { filename: string; mimeType: string; sizeBytes: number }[] = [];
  for (const folder of folders) {
    for (const file of listFolderCopy(join(dir, folder.name))) {
      if (out.length >= max) return out;
      const filename = join(folder.name, file.relative).split(sep).join('/');
      out.push({ filename, mimeType: getMimeType(filename), sizeBytes: file.size });
    }
  }
  return out;
}
