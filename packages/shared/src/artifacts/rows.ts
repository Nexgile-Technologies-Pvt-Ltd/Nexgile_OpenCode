/**
 * The rows a page keeps (ART-46, #279): JSON documents outside the page's HTML, in named
 * collections, that the page reads and writes through `window.nexgile.db` (ART-45's bridge) and
 * the agent through `read_rows` and `write_rows`. A tracker, a sign-up sheet or a log grows row by
 * row: a row change makes no version of the page, and every open view of it gets the change.
 *
 * Kept beside the versions, in the artifact's own folder (outside every repository and worktree):
 *
 * ```
 * {workspace}/artifacts/{id}/db.json
 *   { rowsVersion, rev, next, collections: { <collection>: { <id>: { n, data, updatedAt, by } } } }
 * ```
 *
 * - Every write is a batch, applied all or none, after every earlier write to the artifact
 *   (`serializeArtifactWrite`), as one atomic write of the file. `rev` goes up by one per batch
 *   that changed something.
 * - JSON values only, within `ARTIFACT_ROW_LIMITS`; a refusal names the limit and writes nothing.
 *
 * Node-only (fs). Messages are read by a page or by the agent, so English.
 */

import { randomBytes } from 'crypto';
import { promises as fs } from 'fs';
import nodePath from 'path';
import type { ArtifactAuthor } from '@nexgile/core/types';
import { artifactPaths, serializeArtifactWrite, writeFileAtomic, type StoreWriteOptions } from './store.ts';

export const ARTIFACT_ROWS_FILENAME = 'db.json';
/** The file's own format: one a newer build wrote is never rewritten by an older one. */
export const ARTIFACT_ROWS_VERSION = 1;

/** What one artifact's rows may hold. The guide and the errors state them. */
export const ARTIFACT_ROW_LIMITS = {
  /** A collection's name and a row's id: 1 to 64 letters, digits, `_`, `-` or `.`, not starting with `.`. */
  name: 64,
  /** One row's data, as JSON. */
  rowBytes: 64 * 1024,
  /** All of an artifact's rows, as JSON. */
  totalBytes: 4 * 1024 * 1024,
  collections: 64,
  /** How deep a row's data nests. */
  depth: 32,
  /** Writes in one batch. */
  writes: 100,
} as const;

const NAME = /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,63}$/;

export type ArtifactRowsProblem = 'bad_request' | 'too_large' | 'not_found' | 'unreadable' | 'newer';

/** Why rows were not read or written. Nothing was written. */
export class ArtifactRowsError extends Error {
  constructor(
    readonly code: ArtifactRowsProblem,
    message: string,
  ) {
    super(message);
    this.name = 'ArtifactRowsError';
  }
}

/** One row, as it is read. `by` is who wrote it last. */
export interface ArtifactRow {
  id: string;
  data: unknown;
  updatedAt: string;
  by: ArtifactAuthor;
}

/**
 * One write of a batch. `update` merges the given top-level fields into the row's data (a row
 * that is not there is refused, unless `create`); `delete` of a row that is not there changes nothing.
 */
export type ArtifactRowWrite =
  | { op: 'add'; collection: string; data: unknown }
  | { op: 'set'; collection: string; id: string; data: unknown }
  | { op: 'update'; collection: string; id: string; data: unknown; create?: boolean }
  | { op: 'delete'; collection: string; id: string };

/** A batch written: the rows' `rev` after it, the ids `add` gave (in order), the collections it changed. */
export interface ArtifactRowsWritten {
  rev: number;
  added: string[];
  collections: string[];
}

interface StoredRow {
  n: number;
  data: unknown;
  updatedAt: string;
  by: ArtifactAuthor;
}

interface RowsFile {
  rev: number;
  next: number;
  collections: Map<string, Map<string, StoredRow>>;
}

export interface RowsWriteOptions extends StoreWriteOptions {
  /** A new row's id; a test gives its own. */
  random?: () => string;
}

/** Whether `name` may name a collection or a row. */
export function isRowName(name: unknown): name is string {
  return typeof name === 'string' && NAME.test(name);
}

function checkName(name: unknown, what: 'collection' | 'row id'): string {
  if (!isRowName(name)) {
    throw new ArtifactRowsError(
      'bad_request',
      `${JSON.stringify(name) ?? String(name)} is not a ${what}: use 1 to ${ARTIFACT_ROW_LIMITS.name} letters, digits, "_", "-" or "." (not first).`,
    );
  }
  return name;
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** True for a JSON value: null, a boolean, a string, a finite number, or an array or plain object of them. */
function isJson(value: unknown, depth = 0): boolean {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'object' || depth >= ARTIFACT_ROW_LIMITS.depth) return false;
  if (Array.isArray(value)) return value.every((item) => isJson(item, depth + 1));
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  return Object.values(value as Record<string, unknown>).every((item) => item !== undefined && isJson(item, depth + 1));
}

const bytesOf = (value: unknown) => Buffer.byteLength(JSON.stringify(value), 'utf8');

function checkData(data: unknown, where: string): unknown {
  if (data === undefined || !isJson(data)) {
    throw new ArtifactRowsError(
      'bad_request',
      `The data of ${where} is not a JSON value (objects, arrays, strings, finite numbers, true, false, null; at most ${ARTIFACT_ROW_LIMITS.depth} levels deep).`,
    );
  }
  if (bytesOf(data) > ARTIFACT_ROW_LIMITS.rowBytes) {
    throw new ArtifactRowsError(
      'too_large',
      `The data of ${where} is over ${ARTIFACT_ROW_LIMITS.rowBytes / 1024} KB as JSON; a row holds at most ${ARTIFACT_ROW_LIMITS.rowBytes / 1024} KB. Nothing was written.`,
    );
  }
  return data;
}

/** The rows file of artifact `id`. */
export function artifactRowsFile(workspaceRootPath: string, id: string): string {
  return nodePath.join(artifactPaths(workspaceRootPath, id).folder, ARTIFACT_ROWS_FILENAME);
}

const empty = (): RowsFile => ({ rev: 0, next: 1, collections: new Map() });

/** Reads the rows file; none yet is no rows. */
async function load(workspaceRootPath: string, id: string): Promise<RowsFile> {
  const file = artifactRowsFile(workspaceRootPath, id);
  let text: string;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return empty();
    throw error;
  }
  const unreadable = () => new ArtifactRowsError('unreadable', `The rows of artifact "${id}" cannot be read.`);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw unreadable();
  }
  if (!isPlainObject(value) || !isPlainObject(value.collections)) throw unreadable();
  if (typeof value.rowsVersion === 'number' && value.rowsVersion > ARTIFACT_ROWS_VERSION) {
    throw new ArtifactRowsError('newer', `The rows of artifact "${id}" were written by a newer version of the app; update it to change them.`);
  }
  const rows: RowsFile = {
    rev: Number.isSafeInteger(value.rev) ? (value.rev as number) : 0,
    next: Number.isSafeInteger(value.next) ? (value.next as number) : 1,
    collections: new Map(),
  };
  for (const [name, docs] of Object.entries(value.collections)) {
    if (!isRowName(name) || !isPlainObject(docs)) continue;
    const collection = new Map<string, StoredRow>();
    for (const [rowId, row] of Object.entries(docs)) {
      if (!isRowName(rowId) || !isPlainObject(row) || !('data' in row)) continue;
      const n = Number.isSafeInteger(row.n) ? (row.n as number) : 0;
      collection.set(rowId, {
        n,
        data: row.data,
        updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : '',
        by: row.by === 'agent' ? 'agent' : 'user',
      });
      if (n >= rows.next) rows.next = n + 1;
    }
    rows.collections.set(name, collection);
  }
  return rows;
}

/** The file as written: plain objects, so a name like `__proto__` stays a name. */
function serialized(rows: RowsFile): string {
  return JSON.stringify({
    rowsVersion: ARTIFACT_ROWS_VERSION,
    rev: rows.rev,
    next: rows.next,
    collections: Object.fromEntries([...rows.collections].map(([name, docs]) => [name, Object.fromEntries(docs)] as const)),
  });
}

const rowsOf = (docs: Map<string, StoredRow> | undefined): ArtifactRow[] =>
  [...(docs ?? new Map<string, StoredRow>())]
    .sort(([a, x], [b, y]) => x.n - y.n || (a < b ? -1 : a > b ? 1 : 0))
    .map(([id, row]) => ({ id, data: row.data, updatedAt: row.updatedAt, by: row.by }));

/** One collection's rows, oldest first, and the rows' `rev`. */
export async function readArtifactCollection(workspaceRootPath: string, id: string, collection: string): Promise<{ rev: number; rows: ArtifactRow[] }> {
  checkName(collection, 'collection');
  const rows = await load(workspaceRootPath, id);
  return { rev: rows.rev, rows: rowsOf(rows.collections.get(collection)) };
}

/** One row, or undefined when there is none. */
export async function readArtifactRow(workspaceRootPath: string, id: string, collection: string, rowId: string): Promise<ArtifactRow | undefined> {
  checkName(collection, 'collection');
  checkName(rowId, 'row id');
  const row = (await load(workspaceRootPath, id)).collections.get(collection)?.get(rowId);
  return row && { id: rowId, data: row.data, updatedAt: row.updatedAt, by: row.by };
}

/** Every collection, by name, each oldest row first, with the rows' `rev`. */
export async function readArtifactRows(
  workspaceRootPath: string,
  id: string,
): Promise<{ rev: number; collections: Array<{ name: string; rows: ArtifactRow[] }> }> {
  const rows = await load(workspaceRootPath, id);
  return {
    rev: rows.rev,
    collections: [...rows.collections]
      .filter(([, docs]) => docs.size > 0)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([name, docs]) => ({ name, rows: rowsOf(docs) })),
  };
}

/** The writes of a batch, checked: names, JSON data and each row's size. */
export function checkRowWrites(writes: unknown): ArtifactRowWrite[] {
  if (!Array.isArray(writes) || writes.length === 0) throw new ArtifactRowsError('bad_request', 'No write was given.');
  if (writes.length > ARTIFACT_ROW_LIMITS.writes) {
    throw new ArtifactRowsError('too_large', `${writes.length} writes were given; one batch takes at most ${ARTIFACT_ROW_LIMITS.writes}. Nothing was written.`);
  }
  return writes.map((value, index): ArtifactRowWrite => {
    const where = `write ${index + 1}`;
    if (!isPlainObject(value)) throw new ArtifactRowsError('bad_request', `${where} is not an object.`);
    const write = value as Record<string, unknown>;
    const collection = checkName(write.collection, 'collection');
    switch (write.op) {
      case 'add':
        return { op: 'add', collection, data: checkData(write.data, where) };
      case 'set':
        return { op: 'set', collection, id: checkName(write.id, 'row id'), data: checkData(write.data, where) };
      case 'update': {
        const data = checkData(write.data, where);
        if (!isPlainObject(data)) throw new ArtifactRowsError('bad_request', `The data of ${where} (update) must be an object of the fields to change.`);
        return { op: 'update', collection, id: checkName(write.id, 'row id'), data, ...(write.create === true ? { create: true } : {}) };
      }
      case 'delete':
        return { op: 'delete', collection, id: checkName(write.id, 'row id') };
      default:
        throw new ArtifactRowsError('bad_request', `${where} has no op: use "add", "set", "update" or "delete".`);
    }
  });
}

/**
 * Writes a batch of rows of artifact `id`, by `by`, all or none, after every earlier write to the
 * artifact. Makes no version. Throws `ArtifactRowsError` (and writes nothing) when a write is not
 * one, an `update` names no row, or the rows would pass `ARTIFACT_ROW_LIMITS`.
 */
export async function writeArtifactRows(
  workspaceRootPath: string,
  id: string,
  writes: unknown,
  by: ArtifactAuthor,
  options: RowsWriteOptions = {},
): Promise<ArtifactRowsWritten> {
  const paths = artifactPaths(workspaceRootPath, id);
  const checked = checkRowWrites(writes);
  return serializeArtifactWrite(paths.folder, async () => {
    // Only an artifact that exists holds rows
    try {
      await fs.access(paths.config);
    } catch {
      throw new ArtifactRowsError('not_found', `There is no artifact "${id}".`);
    }
    const rows = await load(workspaceRootPath, id);
    const now = options.now?.() ?? new Date().toISOString();
    const added: string[] = [];
    const changed = new Set<string>();
    const collectionOf = (name: string) => {
      let docs = rows.collections.get(name);
      if (!docs) {
        docs = new Map();
        rows.collections.set(name, docs);
      }
      return docs;
    };
    const newId = (docs: Map<string, StoredRow>) => {
      for (;;) {
        const candidate = options.random?.() ?? randomBytes(6).toString('hex');
        if (!docs.has(candidate)) return candidate;
      }
    };

    for (const [index, write] of checked.entries()) {
      const docs = collectionOf(write.collection);
      switch (write.op) {
        case 'add': {
          const rowId = newId(docs);
          docs.set(rowId, { n: rows.next++, data: write.data, updatedAt: now, by });
          added.push(rowId);
          break;
        }
        case 'set': {
          const before = docs.get(write.id);
          docs.set(write.id, { n: before?.n ?? rows.next++, data: write.data, updatedAt: now, by });
          break;
        }
        case 'update': {
          const before = docs.get(write.id);
          if (!before && write.create) {
            docs.set(write.id, { n: rows.next++, data: write.data, updatedAt: now, by });
            break;
          }
          if (!before) {
            throw new ArtifactRowsError('not_found', `Write ${index + 1}: there is no row "${write.id}" in "${write.collection}" to update; set it instead. Nothing was written.`);
          }
          if (!isPlainObject(before.data)) {
            throw new ArtifactRowsError(
              'bad_request',
              `Write ${index + 1}: row "${write.id}" of "${write.collection}" is not an object, so its fields cannot be updated; set it instead. Nothing was written.`,
            );
          }
          const data = { ...before.data, ...(write.data as Record<string, unknown>) };
          checkData(data, `write ${index + 1}`);
          docs.set(write.id, { n: before.n, data, updatedAt: now, by });
          break;
        }
        case 'delete':
          if (!docs.delete(write.id)) continue;
          break;
      }
      changed.add(write.collection);
    }

    for (const [name, docs] of [...rows.collections]) if (docs.size === 0) rows.collections.delete(name);
    if (rows.collections.size > ARTIFACT_ROW_LIMITS.collections) {
      throw new ArtifactRowsError('too_large', `An artifact keeps at most ${ARTIFACT_ROW_LIMITS.collections} collections of rows. Nothing was written.`);
    }
    if (changed.size === 0) return { rev: rows.rev, added, collections: [] };

    rows.rev++;
    const text = serialized(rows);
    if (Buffer.byteLength(text, 'utf8') > ARTIFACT_ROW_LIMITS.totalBytes) {
      throw new ArtifactRowsError(
        'too_large',
        `These writes would take the rows of artifact "${id}" over ${ARTIFACT_ROW_LIMITS.totalBytes / (1024 * 1024)} MB; nothing was written. Delete rows that are no longer needed first.`,
      );
    }
    await writeFileAtomic(nodePath.join(paths.folder, ARTIFACT_ROWS_FILENAME), `${text}\n`, options);
    return { rev: rows.rev, added, collections: [...changed] };
  });
}
