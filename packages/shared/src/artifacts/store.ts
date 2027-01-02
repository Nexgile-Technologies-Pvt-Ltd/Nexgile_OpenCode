/**
 * Artifact store (ART-07, #240). Ported from the Coding Agent's
 * `src/services/artifacts/artifactStore.ts` (feat/artifacts), laid out as
 * OpenCode's issue asks:
 *
 * ```
 * {workspaceRootPath}/artifacts/{id}/
 *   artifact.json              ArtifactConfig, written LAST on every change
 *   versions/0001/content      a version's content, never modified once written
 *   versions/0001/version.json ArtifactVersion
 *   data/                      page data (html and data types)
 *   built/v1.html              an app version's built page (ART-65 reserves it, ART-67 writes it)
 *   thumbnail.jpg              gallery poster
 * ```
 *
 * The workspace data folder is already outside the person's project, so
 * nothing here writes into a repository.
 *
 * Crash safety: a version is written to a temporary folder and renamed into
 * `versions/{nnnn}` whole; `artifact.json` is then written atomically (temp +
 * rename) and only then names it as current. A crash between the two leaves
 * the previous version current and readable; the orphan folder is not a
 * version (the record does not name it) and the next update replaces it. A
 * folder with no `artifact.json` is an artifact that was never finished: it
 * is not listed.
 *
 * Writes to one artifact run one after another in this process (`serialize`),
 * so of two updates built on one version the second is refused as stale.
 */

import { createHash, randomBytes } from 'crypto';
import * as fs from 'fs/promises';
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'fs';
import * as nodePath from 'path';
import {
  ARTIFACT_LIMITS,
  type ArtifactAuthor,
  type ArtifactConfig,
  type ArtifactOwner,
  type ArtifactProvenance,
  type ArtifactSavedFrom,
  type ArtifactType,
  type ArtifactVersion,
  type ArtifactVersionCheck,
  type ArtifactRenderCheck,
  type ArtifactVersionContent,
  type MessageAuthor,
} from '@nexgile/core/types';
import {
  isArtifactId,
  newArtifactId,
  validateArtifactContentSize,
  validateArtifactDescription,
  validateArtifactIcon,
  validateArtifactMeta,
  validateArtifactName,
  type ArtifactFieldProblem,
} from './validation.ts';
import { ARTIFACT_BUILT_DIRECTORY, builtPageFileName, pageContentOf } from './page-types.ts';
import { noteBrokenFile } from '../utils/broken-files.ts';
import { createLogger } from '../utils/debug.ts';

const log = createLogger('artifacts');

export const ARTIFACTS_DIRECTORY_NAME = 'artifacts';
export const ARTIFACT_CONFIG_FILENAME = 'artifact.json';
export const ARTIFACT_VERSIONS_DIRECTORY = 'versions';
export const ARTIFACT_VERSION_CONTENT_FILENAME = 'content';
export const ARTIFACT_VERSION_META_FILENAME = 'version.json';
export const ARTIFACT_DATA_DIRECTORY = 'data';
export const ARTIFACT_THUMBNAIL_FILENAME = 'thumbnail.jpg';

/** A path module: `path` by default, `path.win32`/`path.posix` in tests. */
export type PathModule = Pick<typeof nodePath, 'join' | 'resolve' | 'basename' | 'dirname'>;

// ============================================================
// Paths
// ============================================================

/** `{workspaceRootPath}/artifacts`. */
export function getWorkspaceArtifactsPath(workspaceRootPath: string, p: PathModule = nodePath): string {
  return p.join(workspaceRootPath, ARTIFACTS_DIRECTORY_NAME);
}

/** The version folder name: four digits from 0001, more digits past 9999. */
export function versionFolderName(n: number): string {
  return String(n).padStart(4, '0');
}

/** Every path of artifact `id`. Refuses an id that is not one (no `..`, no separators). */
export function artifactPaths(workspaceRootPath: string, id: string, p: PathModule = nodePath) {
  if (!isArtifactId(id)) {
    throw new ArtifactStoreError('bad_id', `"${id}" is not an artifact id.`);
  }
  const folder = p.join(getWorkspaceArtifactsPath(workspaceRootPath, p), id);
  const versions = p.join(folder, ARTIFACT_VERSIONS_DIRECTORY);
  return {
    folder,
    config: p.join(folder, ARTIFACT_CONFIG_FILENAME),
    versions,
    data: p.join(folder, ARTIFACT_DATA_DIRECTORY),
    thumbnail: p.join(folder, ARTIFACT_THUMBNAIL_FILENAME),
    /** An app's built pages, one per version (ART-65). */
    built: p.join(folder, ARTIFACT_BUILT_DIRECTORY),
    builtPage: (n: number) => p.join(folder, ARTIFACT_BUILT_DIRECTORY, builtPageFileName(n)),
    version: (n: number) => {
      const dir = p.join(versions, versionFolderName(n));
      return {
        dir,
        content: p.join(dir, ARTIFACT_VERSION_CONTENT_FILENAME),
        meta: p.join(dir, ARTIFACT_VERSION_META_FILENAME),
      };
    },
  };
}

// ============================================================
// Errors
// ============================================================

export type ArtifactStoreProblem =
  | 'bad_id'
  | 'invalid'
  | 'not_found'
  | 'unreadable'
  | 'version_unreadable'
  | 'no_such_version'
  | 'stale_base'
  | 'edit_mismatch'
  | 'too_large'
  /** ART-23: the write holds what looks like a credential (`secret-check.ts`). */
  | 'secret';

/** Why the store could not do what it was asked. `message` is written for the agent. */
export class ArtifactStoreError extends Error {
  constructor(
    readonly problem: ArtifactStoreProblem,
    message: string,
    readonly field?: ArtifactFieldProblem['field'],
  ) {
    super(message);
    this.name = 'ArtifactStoreError';
  }
}

/**
 * An update built on a version that is no longer current: nothing is written,
 * and the current version and its content come with the refusal so the
 * caller merges onto them and updates again with the right `base`.
 */
export class ArtifactStaleError extends ArtifactStoreError {
  constructor(
    readonly base: number,
    readonly current: ArtifactVersion,
    readonly content: string,
  ) {
    super(
      'stale_base',
      `stale_base: version ${base} is not the current version; version ${current.n} was written after it, so nothing was written. Apply your change to version ${current.n} and update again with base ${current.n}.`,
    );
    this.name = 'ArtifactStaleError';
  }
}

/**
 * Old/new pairs that do not fit the version they apply to: pair `index`
 * (from 0) has an `old` text found `found` times where it must be found
 * exactly once. Nothing is written.
 */
export class ArtifactEditError extends ArtifactStoreError {
  constructor(
    readonly index: number,
    readonly found: number,
    readonly version: number,
  ) {
    super(
      'edit_mismatch',
      found === 0
        ? `Edit ${index + 1}: its old text is not in version ${version}, so nothing was written.`
        : `Edit ${index + 1}: its old text is in version ${version} ${found} times; it must match exactly once, so nothing was written.`,
    );
    this.name = 'ArtifactEditError';
  }
}

function invalid(problems: ArtifactFieldProblem[]): ArtifactStoreError {
  const first = problems[0]!;
  return new ArtifactStoreError(
    first.field === 'content' ? 'too_large' : 'invalid',
    problems.map((problem) => problem.message).join(' '),
    first.field,
  );
}

// ============================================================
// Atomic writes (with a crash seam for tests)
// ============================================================

export interface StoreWriteOptions {
  /** Called just before each rename that makes a write visible; a test throws here to simulate a crash. */
  beforeCommit?: (target: string) => void | Promise<void>;
  /** ISO time; a test gives a clock. */
  now?: () => string;
  /** The id's random part; a test gives its own. */
  random?: () => string;
  /** The most versions kept (ART-35 Keep versions), at most the store's limit; unset: the limit. */
  maxVersions?: number;
}

const tempSuffix = () => `.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;

/** Writes `file` whole or not at all (a temp file, synced, then renamed over it). */
export async function writeFileAtomic(file: string, data: string, options: StoreWriteOptions = {}): Promise<void> {
  await fs.mkdir(nodePath.dirname(file), { recursive: true });
  const temp = `${file}${tempSuffix()}`;
  const handle = await fs.open(temp, 'w');
  try {
    await handle.writeFile(data, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await options.beforeCommit?.(file);
    await renameOver(temp, file);
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}

/** Waits before asking Windows again to replace a file it refused to (`renameOver`) */
export const RENAME_RETRY_MS = [10, 20, 40, 80, 160, 320] as const;
const RENAME_REFUSED_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);

/**
 * Renames `temp` over `file`. Windows refuses to replace a file while anything has it open, such as
 * another read of the same artifact's config.json (the agent's update, the pages watcher, a
 * thumbnail): a comment's "sent" mark was lost that way, and the person saw no "Sent". It is asked
 * again a few times; anything else, or a refusal that lasts, is thrown.
 */
export async function renameOver(
  temp: string,
  file: string,
  deps: { platform?: NodeJS.Platform; rename?: (from: string, to: string) => Promise<void> } = {},
): Promise<void> {
  const rename = deps.rename ?? fs.rename;
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(temp, file);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      const retry = (deps.platform ?? process.platform) === 'win32' && !!code && RENAME_REFUSED_CODES.has(code) && attempt < RENAME_RETRY_MS.length;
      if (!retry) throw error;
      await new Promise((resolve) => setTimeout(resolve, RENAME_RETRY_MS[attempt]));
    }
  }
}

export function sha256Of(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

// ============================================================
// Text edits
// ============================================================

/** One exact old/new pair: `old` must be in the text exactly once; `new` takes its place. */
export interface ArtifactTextEdit {
  old: string;
  new: string;
}

/**
 * `content` with each pair applied in order, each `old` found exactly once in
 * the text as the pairs before it left it. Returns the new text, or the index
 * of the first pair that does not fit and how often its old text was found.
 */
export function applyTextEdits(
  content: string,
  edits: readonly ArtifactTextEdit[],
): { ok: true; content: string } | { ok: false; index: number; found: number } {
  let text = content;
  for (const [index, edit] of edits.entries()) {
    if (typeof edit.old !== 'string' || edit.old.length === 0) return { ok: false, index, found: 0 };
    const at = text.indexOf(edit.old);
    if (at < 0) return { ok: false, index, found: 0 };
    let found = 1;
    for (let next = text.indexOf(edit.old, at + 1); next >= 0; next = text.indexOf(edit.old, next + 1)) found++;
    if (found > 1) return { ok: false, index, found };
    text = text.slice(0, at) + String(edit.new ?? '') + text.slice(at + edit.old.length);
  }
  return { ok: true, content: text };
}

// ============================================================
// Serialization: one writer per artifact in this process
// ============================================================

const queues = new Map<string, Promise<unknown>>();

/** Runs `write` after every earlier write queued for the same artifact folder, in call order. */
export function serializeArtifactWrite<T>(folder: string, write: () => Promise<T>): Promise<T> {
  const resolved = nodePath.resolve(folder);
  const key = process.platform === 'win32' || process.platform === 'darwin' ? resolved.toLowerCase() : resolved;
  const previous = queues.get(key) ?? Promise.resolve();
  const run = previous.then(write, write);
  const settled = run.then(
    () => undefined,
    () => undefined,
  );
  queues.set(key, settled);
  void settled.then(() => {
    if (queues.get(key) === settled) queues.delete(key);
  });
  return run;
}

// ============================================================
// Reading
// ============================================================

async function readJson(file: string): Promise<unknown> {
  return JSON.parse(await fs.readFile(file, 'utf8'));
}

function isConfig(value: unknown, id: string): value is ArtifactConfig {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<ArtifactConfig>;
  return (
    v.id === id &&
    typeof v.type === 'string' &&
    typeof v.name === 'string' &&
    typeof v.currentVersion === 'number' &&
    Number.isInteger(v.currentVersion) &&
    v.currentVersion >= 1 &&
    !!v.provenance &&
    !!v.owner
  );
}

/** The record of artifact `id`. Throws `ArtifactStoreError` ('not_found', 'unreadable'). */
export async function readArtifactConfig(workspaceRootPath: string, id: string): Promise<ArtifactConfig> {
  const paths = artifactPaths(workspaceRootPath, id);
  let value: unknown;
  try {
    value = await readJson(paths.config);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new ArtifactStoreError('not_found', `There is no artifact "${id}".`);
    }
    if (error instanceof SyntaxError) noteBrokenFile(paths.config);
    throw new ArtifactStoreError('unreadable', `The record of artifact "${id}" cannot be read.`);
  }
  if (!isConfig(value, id)) {
    noteBrokenFile(paths.config);
    throw new ArtifactStoreError('unreadable', `The record of artifact "${id}" is not a valid record.`);
  }
  return value;
}

/** The record of artifact `id`, or null when there is none or it cannot be read. */
export async function loadArtifactConfig(workspaceRootPath: string, id: string): Promise<ArtifactConfig | null> {
  try {
    return await readArtifactConfig(workspaceRootPath, id);
  } catch {
    return null;
  }
}

/** Every finished artifact of the workspace (folders with a valid record), newest change first. */
export async function listArtifactConfigs(workspaceRootPath: string): Promise<ArtifactConfig[]> {
  const root = getWorkspaceArtifactsPath(workspaceRootPath);
  const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
  const configs = await Promise.all(
    entries.filter((entry) => entry.isDirectory() && isArtifactId(entry.name)).map((entry) => loadArtifactConfig(workspaceRootPath, entry.name)),
  );
  return configs
    .filter((config): config is ArtifactConfig => config !== null)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

async function readVersionMeta(workspaceRootPath: string, id: string, n: number): Promise<ArtifactVersion | null> {
  const { meta } = artifactPaths(workspaceRootPath, id).version(n);
  try {
    const value = (await readJson(meta)) as ArtifactVersion | null;
    if (value?.n === n) return value;
    noteBrokenFile(meta);
  } catch (error) {
    if (error instanceof SyntaxError) noteBrokenFile(meta);
  }
  return null;
}

/** The versions of artifact `id` that are still kept, oldest first. Pruned versions are not listed. */
export async function listArtifactVersions(workspaceRootPath: string, id: string): Promise<ArtifactVersion[]> {
  const config = await readArtifactConfig(workspaceRootPath, id);
  return versionsOf(workspaceRootPath, config);
}

async function keptVersionNumbers(workspaceRootPath: string, config: ArtifactConfig): Promise<number[]> {
  const dir = artifactPaths(workspaceRootPath, config.id).versions;
  const names = await fs.readdir(dir).catch(() => [] as string[]);
  return names
    .filter((name) => /^\d{4,}$/.test(name))
    .map(Number)
    .filter((n) => n >= 1 && n <= config.currentVersion)
    .sort((a, b) => a - b);
}

async function versionsOf(workspaceRootPath: string, config: ArtifactConfig): Promise<ArtifactVersion[]> {
  const numbers = await keptVersionNumbers(workspaceRootPath, config);
  const metas = await Promise.all(numbers.map(async (n): Promise<ArtifactVersion | null> => {
    const meta = await readVersionMeta(workspaceRootPath, config.id, n);
    if (!meta) return null;
    const { unreadable: _stored, ...version } = meta;
    // A version whose content is gone is still listed, marked (ART-38): it cannot be opened or restored
    const readable = await fs.stat(artifactPaths(workspaceRootPath, config.id).version(n).content).then((st) => st.isFile(), () => false);
    return readable ? version : { ...version, unreadable: true };
  }));
  return metas.filter((meta): meta is ArtifactVersion => meta !== null);
}

/**
 * Version `n` of artifact `id` with its content; the current version when `n`
 * is left out. A version past the current one is 'no_such_version'; a version
 * whose files are gone is 'version_unreadable' ("this version cannot be
 * read"), never "the artifact was removed".
 */
export async function readArtifactVersion(
  workspaceRootPath: string,
  id: string,
  n?: number,
): Promise<ArtifactVersionContent> {
  const config = await readArtifactConfig(workspaceRootPath, id);
  const wanted = n ?? config.currentVersion;
  if (!Number.isInteger(wanted) || wanted < 1 || wanted > config.currentVersion) {
    throw new ArtifactStoreError(
      'no_such_version',
      `Artifact "${id}" has no version ${wanted}; its versions are 1 to ${config.currentVersion}.`,
    );
  }
  const paths = artifactPaths(workspaceRootPath, id).version(wanted);
  const version = await readVersionMeta(workspaceRootPath, id, wanted);
  let content: string | null = null;
  try {
    content = await fs.readFile(paths.content, 'utf8');
  } catch {
    content = null;
  }
  if (!version || content === null) {
    throw new ArtifactStoreError('version_unreadable', `Version ${wanted} of artifact "${id}" cannot be read.`);
  }
  return { config, version, content };
}

// ============================================================
// Writing
// ============================================================

export interface CreateArtifactInput {
  type: ArtifactType;
  name: string;
  description: string;
  icon: string;
  language?: string;
  content: string;
  provenance: ArtifactProvenance;
  owner: ArtifactOwner;
  origin?: 'imported' | 'local';
  importedFrom?: string;
  /** Who wrote version 1; the provenance's `createdBy` when left out. */
  author?: ArtifactAuthor;
  /** The person who wrote it, in a shared workspace. */
  person?: MessageAuthor;
  changeNote?: string;
  /** The chat answer or block it was saved from (Save as artifact, ART-31). */
  savedFrom?: ArtifactSavedFrom;
  /** What the checks found for version 1 (the page contract lint, ART-19). */
  check?: ArtifactVersionCheck;
}

export interface UpdateArtifactInput {
  /** The version the writer read. Refused with `stale_base` unless it is still current. */
  base: number;
  /** The whole new content, or… */
  content?: string;
  /** …old/new pairs applied to the base content. */
  edits?: readonly ArtifactTextEdit[];
  author: ArtifactAuthor;
  /** The person who wrote it, in a shared workspace. */
  person?: MessageAuthor;
  sessionId?: string;
  turnId?: string;
  changeNote?: string;
  /** What the checks found for the new version (the page contract lint, ART-19). */
  check?: ArtifactVersionCheck;
  /**
   * Fold this write into the current version when that version is the same agent's write of the
   * same turn (same session and turn id; no comment made on it): one message makes one version, so
   * its fix passes and a deck written over several updates never show as versions 2 to 8. The
   * version keeps its number and `createdAt`, gets the new content and check, and counts the write
   * in `passes`. Otherwise (another author, turn or session) the next version is written as usual.
   */
  fold?: boolean;
  /**
   * The digest of the content the writer built on. A folded version keeps its number, so `base`
   * alone cannot tell two writes on it apart: when the current version's digest is not this one,
   * the write is refused as stale, as two writes on one base always were.
   */
  baseDigest?: string;
}

export interface ArtifactWriteResult {
  config: ArtifactConfig;
  version: ArtifactVersion;
  /** The write replaced the current version's content instead of making the next version (`fold`). */
  folded?: boolean;
}

/**
 * Writes version `n` (content + version.json) into a temp folder and renames
 * it into place. A folder already at `versions/{n}` is not a version (the
 * record does not name it: an interrupted write left it) and is replaced.
 */
async function writeVersionFolder(
  workspaceRootPath: string,
  id: string,
  version: ArtifactVersion,
  content: string,
  options: StoreWriteOptions,
): Promise<void> {
  const paths = artifactPaths(workspaceRootPath, id);
  const target = paths.version(version.n).dir;
  const temp = `${target}${tempSuffix()}`;
  await fs.mkdir(temp, { recursive: true });
  try {
    await writeFileAtomic(nodePath.join(temp, ARTIFACT_VERSION_CONTENT_FILENAME), content, {});
    await writeFileAtomic(nodePath.join(temp, ARTIFACT_VERSION_META_FILENAME), JSON.stringify(version, null, 2), {});
    await fs.rm(target, { recursive: true, force: true });
    await options.beforeCommit?.(target);
    // Windows refuses to rename a folder while a file in it is open elsewhere (a virus scan of the files just
    // written): retried as the config's rename is (DSK-06: an update_artifact failed in 6 ms there)
    await renameOver(temp, target);
  } catch (error) {
    await fs.rm(temp, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

async function writeConfig(workspaceRootPath: string, config: ArtifactConfig, options: StoreWriteOptions): Promise<void> {
  await writeFileAtomic(artifactPaths(workspaceRootPath, config.id).config, JSON.stringify(config, null, 2), options);
}

/** Reserves a new artifact folder named for `name` (`mkdir` without `recursive` fails on a taken name). */
async function reserveArtifactFolder(workspaceRootPath: string, name: string, options: StoreWriteOptions): Promise<string> {
  await fs.mkdir(getWorkspaceArtifactsPath(workspaceRootPath), { recursive: true });
  for (let attempt = 1; ; attempt++) {
    const id = newArtifactId(name, options.random);
    try {
      await fs.mkdir(artifactPaths(workspaceRootPath, id).folder);
      return id;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || attempt >= 20) throw error;
    }
  }
}

function makeVersion(n: number, content: string, fields: Omit<ArtifactVersion, 'n' | 'digest' | 'sizeBytes'>): ArtifactVersion {
  const version: ArtifactVersion = {
    n,
    createdAt: fields.createdAt,
    author: fields.author,
    digest: sha256Of(content),
    sizeBytes: Buffer.byteLength(content, 'utf8'),
  };
  if (fields.person) version.person = fields.person;
  if (fields.sessionId) version.sessionId = fields.sessionId;
  if (fields.turnId) version.turnId = fields.turnId;
  if (fields.changeNote) version.changeNote = fields.changeNote;
  if (fields.restoredFrom !== undefined) version.restoredFrom = fields.restoredFrom;
  if (fields.check) version.check = fields.check;
  return version;
}

/** Makes an artifact: its folder, version 1, then its record (last). */
export async function createArtifact(
  workspaceRootPath: string,
  input: CreateArtifactInput,
  options: StoreWriteOptions = {},
): Promise<ArtifactWriteResult> {
  const problems = validateArtifactMeta(input, input.author ?? input.provenance.createdBy);
  const size = typeof input.content === 'string' ? validateArtifactContentSize(input.content) : { field: 'content' as const, message: 'content is required.' };
  if (size) problems.push(size);
  if (problems.length > 0) throw invalid(problems);

  const now = options.now?.() ?? new Date().toISOString();
  const id = await reserveArtifactFolder(workspaceRootPath, input.name, options);
  const folder = artifactPaths(workspaceRootPath, id).folder;

  return serializeArtifactWrite(folder, async () => {
    const author = input.author ?? input.provenance.createdBy;
    const version = makeVersion(1, input.content, {
      createdAt: now,
      author,
      person: input.person,
      sessionId: input.provenance.sessionId || undefined,
      turnId: input.provenance.turnId || undefined,
      changeNote: input.changeNote,
      ...(input.check ? { check: input.check } : {}),
    });
    await writeVersionFolder(workspaceRootPath, id, version, input.content, options);

    const config: ArtifactConfig = {
      id,
      type: input.type,
      name: input.name.trim(),
      description: input.description.trim(),
      icon: input.icon.trim(),
      ...(input.language ? { language: input.language } : {}),
      createdAt: now,
      updatedAt: now,
      currentVersion: 1,
      provenance: input.provenance,
      owner: input.owner,
      origin: input.origin ?? 'local',
      ...(input.importedFrom ? { importedFrom: input.importedFrom } : {}),
      ...(input.savedFrom ? { savedFrom: input.savedFrom } : {}),
    };
    // Last: a folder with no record is one that was never finished.
    await writeConfig(workspaceRootPath, config, options);
    return { config, version };
  });
}

/** A record and version 1 written as they are, for content that already exists (pages, ART-10). */
export interface ImportArtifactInput {
  id: string;
  type: ArtifactType;
  name: string;
  description: string;
  icon: string;
  content: string;
  createdAt: string;
  updatedAt: string;
  provenance: ArtifactProvenance;
  owner: ArtifactOwner;
  author: ArtifactAuthor;
  changeNote?: string;
}

function writeFileAtomicSync(file: string, data: string): void {
  mkdirSync(nodePath.dirname(file), { recursive: true });
  const temp = `${file}${tempSuffix()}`;
  writeFileSync(temp, data, 'utf8');
  renameSync(temp, file);
}

/**
 * Gives a folder that already holds an artifact's files (a migrated page) its
 * record and version 1, synchronously. The name and description are kept as
 * they are (a page's name need not be 2 to 4 words); the id must be free of a
 * record. Version 1 first, the record last, as every write here.
 */
export function importArtifactSync(workspaceRootPath: string, input: ImportArtifactInput): ArtifactWriteResult {
  if (!isArtifactId(input.id)) {
    throw new ArtifactStoreError('bad_id', `"${input.id}" is not an artifact id: ids are lowercase words and digits joined by "-".`);
  }
  const paths = artifactPaths(workspaceRootPath, input.id);
  if (existsSync(paths.config)) throw new ArtifactStoreError('invalid', `Artifact "${input.id}" already has a record.`);
  const size = validateArtifactContentSize(input.content);
  if (size) throw invalid([size]);

  const version = makeVersion(1, input.content, {
    createdAt: input.createdAt,
    author: input.author,
    sessionId: input.provenance.sessionId || undefined,
    turnId: input.provenance.turnId || undefined,
    changeNote: input.changeNote,
  });
  const target = paths.version(1).dir;
  const temp = `${target}${tempSuffix()}`;
  mkdirSync(temp, { recursive: true });
  try {
    writeFileAtomicSync(nodePath.join(temp, ARTIFACT_VERSION_CONTENT_FILENAME), input.content);
    writeFileAtomicSync(nodePath.join(temp, ARTIFACT_VERSION_META_FILENAME), JSON.stringify(version, null, 2));
    rmSync(target, { recursive: true, force: true });
    renameSync(temp, target);
  } catch (error) {
    rmSync(temp, { recursive: true, force: true });
    throw error;
  }
  const config: ArtifactConfig = {
    id: input.id,
    type: input.type,
    name: input.name.trim(),
    description: input.description.trim(),
    icon: input.icon.trim(),
    createdAt: input.createdAt,
    updatedAt: input.updatedAt,
    currentVersion: 1,
    provenance: input.provenance,
    owner: input.owner,
    origin: 'local',
  };
  writeFileAtomicSync(paths.config, JSON.stringify(config, null, 2));
  return { config, version };
}

/** Removes the oldest versions beyond the limit, never v1, the current one, or a referenced one. */
async function pruneVersions(workspaceRootPath: string, config: ArtifactConfig, max: number = ARTIFACT_LIMITS.maxVersions): Promise<number[]> {
  const numbers = await keptVersionNumbers(workspaceRootPath, config);
  if (numbers.length <= max) return [];
  const keep = new Set<number>([1, config.currentVersion, ...Object.values(config.references ?? {})]);
  const removable = numbers.filter((n) => !keep.has(n));
  const removed: number[] = [];
  let count = numbers.length;
  for (const n of removable) {
    if (count <= max) break;
    const paths = artifactPaths(workspaceRootPath, config.id);
    await fs.rm(paths.version(n).dir, { recursive: true, force: true });
    // An app's built page goes with its version (ART-65)
    await fs.rm(paths.builtPage(n), { force: true });
    removed.push(n);
    count--;
  }
  return removed;
}

async function writeNextVersion(
  workspaceRootPath: string,
  config: ArtifactConfig,
  content: string,
  fields: { author: ArtifactAuthor; person?: MessageAuthor; sessionId?: string; turnId?: string; changeNote?: string; restoredFrom?: number; check?: ArtifactVersionCheck },
  options: StoreWriteOptions,
): Promise<ArtifactWriteResult> {
  const size = validateArtifactContentSize(content);
  if (size) throw invalid([size]);

  const now = options.now?.() ?? new Date().toISOString();
  const n = config.currentVersion + 1;
  const version = makeVersion(n, content, { createdAt: now, ...fields });
  await writeVersionFolder(workspaceRootPath, config.id, version, content, options);

  const next: ArtifactConfig = { ...config, currentVersion: n, updatedAt: now };
  // A new version has not been revised yet (`fold`)
  delete next.currentRevisedAt;
  await writeConfig(workspaceRootPath, next, options);
  await pruneVersions(workspaceRootPath, next, Math.min(options.maxVersions ?? ARTIFACT_LIMITS.maxVersions, ARTIFACT_LIMITS.maxVersions));
  return { config: next, version };
}

/** Whether `update` folds into `latest`, the current version: the same agent's write in the same turn. */
function foldsInto(config: ArtifactConfig, latest: ArtifactVersion | null, update: UpdateArtifactInput): latest is ArtifactVersion {
  if (!update.fold || update.author !== 'agent' || !update.sessionId || !update.turnId) return false;
  if (!latest || latest.n !== config.currentVersion || latest.author !== 'agent') return false;
  if (latest.sessionId !== update.sessionId || latest.turnId !== update.turnId) return false;
  // A comment pinned to this version (ART-40) was made on what it showed: keep that version as it is
  const comments = Array.isArray(config.comments) ? config.comments : [];
  return !comments.some((comment) => !!comment && typeof comment === 'object' && (comment as { version?: unknown }).version === latest.n);
}

/** The file of a person's unsaved edits (`drafts.ts`), and the folder with one per person of a shared workspace. */
export const ARTIFACT_DRAFT_FILENAME = 'draft.json';
export const ARTIFACT_DRAFTS_FOLDER = 'drafts';

/**
 * Whether somebody has unsaved edits made on version `n` (ART-39's drafts, read here, not
 * through drafts.ts, which imports this file): their editor holds that version's text, so it is
 * kept and the write becomes the next version, which the editor shows as a conflict to merge.
 */
async function personEditsVersion(workspaceRootPath: string, id: string, n: number): Promise<boolean> {
  const { folder } = artifactPaths(workspaceRootPath, id);
  const perPerson = await fs.readdir(nodePath.join(folder, ARTIFACT_DRAFTS_FOLDER)).catch(() => [] as string[]);
  const files = [ARTIFACT_DRAFT_FILENAME, ...perPerson.filter((name) => name.endsWith('.json')).map((name) => nodePath.join(ARTIFACT_DRAFTS_FOLDER, name))];
  const bases = await Promise.all(files.map(async (name) => {
    try {
      const draft: unknown = JSON.parse(await fs.readFile(nodePath.join(folder, name), 'utf8'));
      return draft && typeof draft === 'object' ? (draft as { base?: unknown }).base : undefined;
    } catch {
      return undefined;
    }
  }));
  return bases.includes(n);
}

/** Replaces version `latest.n`'s content and check in place (`fold`): its number and first time stay. */
async function foldIntoVersion(
  workspaceRootPath: string,
  config: ArtifactConfig,
  latest: ArtifactVersion,
  content: string,
  fields: { author: ArtifactAuthor; sessionId?: string; turnId?: string; changeNote?: string; check?: ArtifactVersionCheck },
  options: StoreWriteOptions,
): Promise<ArtifactWriteResult> {
  const size = validateArtifactContentSize(content);
  if (size) throw invalid([size]);
  const now = options.now?.() ?? new Date().toISOString();
  const version = makeVersion(latest.n, content, {
    createdAt: latest.createdAt,
    author: fields.author,
    sessionId: fields.sessionId,
    turnId: fields.turnId,
    // The version's own note says what it is; a fix pass's note says only what the pass fixed
    changeNote: latest.changeNote ?? fields.changeNote,
    ...(fields.check ? { check: fields.check } : {}),
  });
  version.passes = (latest.passes ?? 0) + 1;
  version.revisedAt = now;
  // The folder is written whole again: the earlier write's render check pictures go with it
  await writeVersionFolder(workspaceRootPath, config.id, version, content, options);
  const next: ArtifactConfig = { ...config, updatedAt: now, currentRevisedAt: now };
  await writeConfig(workspaceRootPath, next, options);
  return { config: next, version, folded: true };
}

async function currentContent(workspaceRootPath: string, config: ArtifactConfig): Promise<{ version: ArtifactVersion; content: string }> {
  const read = await readArtifactVersion(workspaceRootPath, config.id, config.currentVersion);
  return { version: read.version, content: read.content };
}

/**
 * Writes the next version of artifact `id`. `base` must be the current
 * version, checked as the update is written after every earlier write to the
 * artifact, so of two updates built on one version the second is refused
 * (`ArtifactStaleError`, with the current content). `edits` apply to the base
 * content, each `old` exactly once, or nothing is written (`ArtifactEditError`).
 * With `fold`, the same agent's later write in its turn replaces the current version instead.
 */
export async function updateArtifact(
  workspaceRootPath: string,
  id: string,
  update: UpdateArtifactInput,
  options: StoreWriteOptions = {},
): Promise<ArtifactWriteResult> {
  const folder = artifactPaths(workspaceRootPath, id).folder;
  if ((update.content === undefined) === (update.edits === undefined)) {
    throw new ArtifactStoreError('invalid', 'Give either content (the whole new version) or edits (old/new pairs), not both or neither.', 'content');
  }
  if (update.edits !== undefined && (!Array.isArray(update.edits) || update.edits.length === 0)) {
    throw new ArtifactStoreError('invalid', 'edits must be a non-empty list of {old, new} pairs.', 'content');
  }

  return serializeArtifactWrite(folder, async () => {
    const config = await readArtifactConfig(workspaceRootPath, id);
    if (!Number.isInteger(update.base) || update.base < 1 || update.base > config.currentVersion) {
      throw new ArtifactStoreError(
        'no_such_version',
        `Artifact "${id}" has no version ${update.base}; its current version is ${config.currentVersion}.`,
      );
    }
    if (update.base !== config.currentVersion) {
      const current = await currentContent(workspaceRootPath, config);
      throw new ArtifactStaleError(update.base, current.version, current.content);
    }
    if (update.baseDigest !== undefined) {
      const current = await currentContent(workspaceRootPath, config);
      if (current.version.digest !== update.baseDigest) throw new ArtifactStaleError(update.base, current.version, current.content);
    }

    let content: string;
    if (update.edits !== undefined) {
      const { content: before } = await currentContent(workspaceRootPath, config);
      const applied = applyTextEdits(before, update.edits);
      if (!applied.ok) throw new ArtifactEditError(applied.index, applied.found, config.currentVersion);
      content = applied.content;
    } else {
      content = update.content as string;
    }

    const fields = { author: update.author, person: update.person, sessionId: update.sessionId, turnId: update.turnId, changeNote: update.changeNote, ...(update.check ? { check: update.check } : {}) };
    if (update.fold) {
      const latest = await readVersionMeta(workspaceRootPath, id, config.currentVersion);
      if (foldsInto(config, latest, update) && !(await personEditsVersion(workspaceRootPath, id, latest.n))) {
        return foldIntoVersion(workspaceRootPath, config, latest, content, fields, options);
      }
    }
    return writeNextVersion(workspaceRootPath, config, content, fields, options);
  });
}

/**
 * Restore: a new version equal to version `n`, marked `restoredFrom: n`. No
 * version is deleted or rewritten. With `base` (an Undo), refused unless it is
 * still current. Restoring the current version writes nothing.
 */
export async function restoreArtifactVersion(
  workspaceRootPath: string,
  id: string,
  n: number,
  fields: { author: ArtifactAuthor; person?: MessageAuthor; sessionId?: string; turnId?: string; base?: number },
  options: StoreWriteOptions = {},
): Promise<ArtifactWriteResult & { restored: boolean }> {
  const folder = artifactPaths(workspaceRootPath, id).folder;
  return serializeArtifactWrite(folder, async () => {
    const config = await readArtifactConfig(workspaceRootPath, id);
    if (fields.base !== undefined && fields.base !== config.currentVersion) {
      const current = await currentContent(workspaceRootPath, config);
      throw new ArtifactStaleError(fields.base, current.version, current.content);
    }
    const chosen = await readArtifactVersion(workspaceRootPath, id, n);
    if (n === config.currentVersion) return { config, version: chosen.version, restored: false };
    const written = await writeNextVersion(
      workspaceRootPath,
      config,
      chosen.content,
      { author: fields.author, person: fields.person, sessionId: fields.sessionId, turnId: fields.turnId, changeNote: `Restored version ${n}`, restoredFrom: n },
      options,
    );
    return { ...written, restored: true };
  });
}

/** The fields of a record that may change without a new version. */
export interface ArtifactConfigPatch {
  name?: string;
  description?: string;
  icon?: string;
  pinned?: boolean;
}

/** Renames, re-describes or pins an artifact, for the person who asked for it. Writes no version. */
export async function patchArtifactConfig(
  workspaceRootPath: string,
  id: string,
  patch: ArtifactConfigPatch,
  options: StoreWriteOptions = {},
): Promise<ArtifactConfig> {
  const problems: ArtifactFieldProblem[] = [];
  if (patch.name !== undefined) {
    const problem = validateArtifactName(patch.name, 'user');
    if (problem) problems.push(problem);
  }
  if (patch.description !== undefined) {
    const problem = validateArtifactDescription(patch.description);
    if (problem) problems.push(problem);
  }
  if (patch.icon !== undefined) {
    const problem = validateArtifactIcon(patch.icon);
    if (problem) problems.push(problem);
  }
  if (problems.length > 0) throw invalid(problems);

  return changeArtifactConfig(
    workspaceRootPath,
    id,
    (config) => {
      const next: ArtifactConfig = { ...config };
      if (patch.name !== undefined) next.name = patch.name.trim();
      if (patch.description !== undefined) next.description = patch.description.trim();
      if (patch.icon !== undefined) next.icon = patch.icon.trim();
      if (patch.pinned !== undefined) {
        if (patch.pinned) next.pinned = true;
        else delete next.pinned;
      }
      // A favourite is the person's mark, not a change: the page says when it was last worked on, and the gallery sorts by it
      const worked = patch.name !== undefined || patch.description !== undefined || patch.icon !== undefined;
      if (worked) next.updatedAt = options.now?.() ?? new Date().toISOString();
      return next;
    },
    options,
  );
}

/**
 * Changes the record in place after every earlier write to the artifact and
 * writes no version. `change` gets the record as it is now. The id, type,
 * current version and provenance cannot be changed this way.
 */
export async function changeArtifactConfig(
  workspaceRootPath: string,
  id: string,
  change: (config: ArtifactConfig) => ArtifactConfig | Promise<ArtifactConfig>,
  options: StoreWriteOptions = {},
): Promise<ArtifactConfig> {
  const folder = artifactPaths(workspaceRootPath, id).folder;
  return serializeArtifactWrite(folder, async () => {
    const config = await readArtifactConfig(workspaceRootPath, id);
    const changed = await change(structuredClone(config));
    const next: ArtifactConfig = {
      ...changed,
      id: config.id,
      type: config.type,
      currentVersion: config.currentVersion,
      provenance: config.provenance,
      createdAt: config.createdAt,
    };
    await writeConfig(workspaceRootPath, next, options);
    return next;
  });
}

/**
 * Marks version `n` as shown by `referrer` (a chat card, ART-21): pruning
 * never removes it while the reference stands. `n` null drops the reference.
 */
export async function setArtifactVersionReference(
  workspaceRootPath: string,
  id: string,
  referrer: string,
  n: number | null,
  options: StoreWriteOptions = {},
): Promise<ArtifactConfig> {
  return changeArtifactConfig(
    workspaceRootPath,
    id,
    (config) => {
      const references = { ...(config.references ?? {}) };
      if (n === null) delete references[referrer];
      else references[referrer] = n;
      const next: ArtifactConfig = { ...config, references };
      if (Object.keys(references).length === 0) delete next.references;
      return next;
    },
    options,
  );
}

// ============================================================
// The render check's record (ART-20)
// ============================================================

/** The folder of version `n` that keeps the render check's pictures. */
export const ARTIFACT_CHECK_DIRECTORY = 'check';

/** A render check picture's file name: `390-light.jpg`. Nothing else is read from or written to `check/`. */
export function isRenderCheckPictureFile(name: string): boolean {
  return /^\d{2,5}-(?:light|dark)\.jpg$/.test(name);
}

/**
 * Records the render check of version `n` (ART-20): its pictures go to the version's `check/`
 * folder and the check to its `version.json`, beside the page contract lint the write kept.
 * `problems` are the findings' lines; `ok` holds only when neither check found anything. A version
 * no longer kept (pruned, or the artifact deleted) is left alone.
 */
export async function recordArtifactRenderCheck(
  workspaceRootPath: string,
  id: string,
  n: number,
  render: ArtifactRenderCheck,
  pictures: ReadonlyArray<{ file: string; bytes: Uint8Array }> = [],
): Promise<ArtifactVersion | null> {
  const paths = artifactPaths(workspaceRootPath, id);
  return serializeArtifactWrite(paths.folder, async () => {
    const meta = await readVersionMeta(workspaceRootPath, id, n);
    if (!meta) return null;
    const dir = nodePath.join(paths.version(n).dir, ARTIFACT_CHECK_DIRECTORY);
    await fs.rm(dir, { recursive: true, force: true });
    if (pictures.length > 0) {
      await fs.mkdir(dir, { recursive: true });
      for (const picture of pictures) {
        if (!isRenderCheckPictureFile(picture.file)) throw new ArtifactStoreError('invalid', `"${picture.file}" is not a render check picture.`);
        await fs.writeFile(nodePath.join(dir, picture.file), picture.bytes);
      }
    }
    const lint = meta.check?.lint;
    const check: ArtifactVersionCheck = {
      ...(meta.check ?? {}),
      ok: (lint?.length ?? 0) === 0 && render.findings.length === 0,
      checkedAt: render.checkedAt,
      problems: render.findings.map((finding) => finding.text),
      render,
    };
    if (render.findings.length === 0) delete check.problems;
    const next: ArtifactVersion = { ...meta, check };
    await writeFileAtomic(paths.version(n).meta, JSON.stringify(next, null, 2));
    return next;
  });
}

/**
 * Keeps on version `n` what the agent's passes left for the person to see (`ArtifactVersionCheck.left`:
 * contrast, cut-off or overflowing text, `fix-passes.ts`), which its card shows. Written after each
 * of the agent's writes, from that write's checks, so it always describes the content as it is now.
 * An empty list removes it. A version no longer kept is left alone.
 */
export async function recordArtifactCheckLeft(
  workspaceRootPath: string,
  id: string,
  n: number,
  left: ReadonlyArray<{ kind: string; text: string }>,
  now: () => string = () => new Date().toISOString(),
): Promise<ArtifactVersion | null> {
  const paths = artifactPaths(workspaceRootPath, id);
  return serializeArtifactWrite(paths.folder, async () => {
    const meta = await readVersionMeta(workspaceRootPath, id, n);
    if (!meta) return null;
    if (left.length === 0 && !meta.check?.left) return meta;
    const check: ArtifactVersionCheck = { ...(meta.check ?? { ok: true, checkedAt: now() }) };
    if (left.length > 0) {
      check.left = left.map((finding) => ({ kind: finding.kind, text: finding.text }));
      check.ok = false;
    } else {
      delete check.left;
    }
    const next: ArtifactVersion = { ...meta, check };
    await writeFileAtomic(paths.version(n).meta, JSON.stringify(next, null, 2));
    return next;
  });
}

/** A render check picture of version `n` (ART-20), or null when it is not there. */
export async function readArtifactRenderCheckPicture(workspaceRootPath: string, id: string, n: number, file: string): Promise<Uint8Array | null> {
  if (!isRenderCheckPictureFile(file) || !Number.isInteger(n) || n < 1) return null;
  const path = nodePath.join(artifactPaths(workspaceRootPath, id).version(n).dir, ARTIFACT_CHECK_DIRECTORY, file);
  return fs.readFile(path).then((bytes) => new Uint8Array(bytes), () => null);
}

/** The built page of version `n` of an app (`built/v<n>.html`, ART-65), or null when there is none. */
export async function readArtifactBuiltPage(workspaceRootPath: string, id: string, n: number): Promise<string | null> {
  if (!Number.isInteger(n) || n < 1) return null;
  return fs.readFile(artifactPaths(workspaceRootPath, id).builtPage(n), 'utf8').then((html) => html, () => null);
}

/**
 * Keeps the built page of version `n` of an app beside it (ART-67 calls this in the step that
 * writes the version). Written atomically; replaces an older build of the same version.
 */
export async function writeArtifactBuiltPage(workspaceRootPath: string, id: string, n: number, html: string, options: StoreWriteOptions = {}): Promise<void> {
  const paths = artifactPaths(workspaceRootPath, id);
  await fs.mkdir(paths.built, { recursive: true });
  await writeFileAtomic(paths.builtPage(n), html, options);
}

/** Builds an app's TSX into its page (ART-67), or answers null when it does not build. */
export type ArtifactPageBuilder = (source: string) => Promise<string | null>;

let pageBuilder: ArtifactPageBuilder | null = null;

/**
 * The compiler `readArtifactPageContent` uses for an app version whose built page is missing (an older
 * build, a restored backup, a pruned file). server-core installs it (ART-67); null removes it.
 */
export function setArtifactPageBuilder(builder: ArtifactPageBuilder | null): void {
  pageBuilder = builder;
}

/**
 * The page version `n` shows (ART-65): an html version's content, an app version's built page. An app
 * version whose built page is missing is built again and kept, when a builder is installed (ART-67).
 * Throws `ArtifactPageNotBuiltError` for an app version with no built page that cannot be built, and an
 * `Error` for a type that is not a page.
 */
export async function readArtifactPageContent(
  workspaceRootPath: string,
  config: Pick<ArtifactConfig, 'id' | 'type'>,
  version: { n: number; content: string },
): Promise<string> {
  let builtPage = config.type === 'app' ? await readArtifactBuiltPage(workspaceRootPath, config.id, version.n) : null;
  // An empty file (a copy cut off, a sync tool's placeholder) is no build: it is built again as a missing one is
  if (builtPage !== null && builtPage.trim() === '') builtPage = null;
  if (config.type === 'app' && builtPage === null && pageBuilder) {
    builtPage = await pageBuilder(version.content).catch(() => null);
    if (builtPage !== null) {
      log.info(`built page of ${config.id} version ${version.n} was missing; built it again`);
      await writeArtifactBuiltPage(workspaceRootPath, config.id, version.n, builtPage).catch(() => undefined);
    }
  }
  return pageContentOf(config, { ...version, builtPage });
}

/** Deletes artifact `id` and everything in its folder. */
export async function deleteArtifact(workspaceRootPath: string, id: string): Promise<void> {
  const paths = artifactPaths(workspaceRootPath, id);
  await serializeArtifactWrite(paths.folder, async () => {
    await readArtifactConfig(workspaceRootPath, id);
    // The record goes first, so a delete cut off part-way leaves an unlisted folder, never a broken artifact.
    await fs.rm(paths.config, { force: true });
    await fs.rm(paths.folder, { recursive: true, force: true });
  });
}

/** Test seam: prunes with a given limit. */
export const __testing = { pruneVersions };
