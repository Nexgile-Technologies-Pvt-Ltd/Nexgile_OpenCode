/**
 * DOC-7: the specification of a product in parts. A project's specs and its product and system design documents go into folders,
 * folders go into folders, and together they are one specification with one index: numbered chapters in an order that the
 * team chose (docs/specs/spec-folders.md, docs/adr/0035-specification-in-folders.md).
 *
 * - Folders and what is in them share one order: an "Introduction" can stand before the sub-folders of its folder.
 * - What is in no folder has no number. It comes after the folders, by title.
 * - `planContentsMove` says what a move changes, or why it cannot be made. The service writes what it says, and the web app
 *   shows it before the service has answered.
 *
 * Pure and browser-safe.
 */
import { isOrderKey, keysBetween, spreadKeys } from './order-key.ts';

/** The levels folders go; one at the top is level 1. */
export const SPEC_FOLDER_MAX_DEPTH = 5;
export const MAX_SPEC_FOLDERS_PER_PROJECT = 300;
export const SPEC_FOLDER_NAME_MAX_CHARS = 120;
export const SPEC_FOLDER_DESCRIPTION_MAX_CHARS = 1_000;

/** The documents of the project itself that go into a folder. A feature has its own tree, a contract its spec. */
export const CONTENTS_DOCUMENT_KINDS = ['product', 'steering', 'system_design'] as const;
export type ContentsDocumentKind = (typeof CONTENTS_DOCUMENT_KINDS)[number];

export type ContentsKind = 'folder' | 'spec' | 'document';
export interface ContentsRef {
  kind: ContentsKind;
  id: string;
}

export interface ContentsFolder {
  id: string;
  parentId: string | null;
  position: string;
  name: string;
}

export interface ContentsItem {
  kind: Exclude<ContentsKind, 'folder'>;
  id: string;
  /** Null: in no folder. */
  folderId: string | null;
  position: string | null;
  title: string;
}

export interface ContentsRow<F extends ContentsFolder, I extends ContentsItem> {
  /** `2.1.3`; empty for what is in no folder. */
  number: string;
  /** 1 at the top. */
  level: number;
  /** The folder it is in. */
  parentId: string | null;
  folder?: F;
  item?: I;
}

export const contentsKey = (ref: ContentsRef): string => `${ref.kind}:${ref.id}`;

/** One for all: `localeCompare` with a language and options makes a new one for each pair, 70 ms instead of 5 for a list of 2,000. */
const TITLES = new Intl.Collator('en', { sensitivity: 'base', numeric: true });
const byTitle = (a: string, b: string): number => TITLES.compare(a, b);

interface Child<F, I> {
  key: string;
  position: string | null;
  title: string;
  folder?: F;
  item?: I;
}

/** By position (without one last), then title and key, so that two people see one order whatever the database says first. */
function compareChildren(a: Child<unknown, unknown>, b: Child<unknown, unknown>): number {
  if (a.position !== b.position) {
    if (a.position === null) return 1;
    if (b.position === null) return -1;
    return a.position < b.position ? -1 : 1;
  }
  return byTitle(a.title, b.title) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
}

/** What is right in each folder, in order; `null` is the top, which holds folders only. */
function childrenByFolder<F extends ContentsFolder, I extends ContentsItem>(folders: readonly F[], items: readonly I[]): Map<string | null, Child<F, I>[]> {
  const ids = new Set(folders.map((f) => f.id));
  const out = new Map<string | null, Child<F, I>[]>();
  const add = (parent: string | null, child: Child<F, I>) => {
    const list = out.get(parent);
    if (list) list.push(child);
    else out.set(parent, [child]);
  };
  for (const folder of folders) {
    const parent = folder.parentId !== null && folder.parentId !== folder.id && ids.has(folder.parentId) ? folder.parentId : null;
    add(parent, { key: contentsKey({ kind: 'folder', id: folder.id }), position: folder.position, title: folder.name, folder });
  }
  for (const item of items) {
    if (item.folderId === null || !ids.has(item.folderId)) continue;
    add(item.folderId, { key: contentsKey(item), position: item.position, title: item.title, item });
  }
  for (const list of out.values()) list.sort(compareChildren);
  return out;
}

/** The items that are in no folder, by title; the documents of the project before its specs. */
export function looseItems<I extends ContentsItem>(folders: readonly ContentsFolder[], items: readonly I[]): I[] {
  const ids = new Set(folders.map((f) => f.id));
  return items
    .filter((i) => i.folderId === null || !ids.has(i.folderId))
    .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'document' ? -1 : 1) || byTitle(a.title, b.title) || (a.id < b.id ? -1 : 1));
}

/**
 * The index: every folder and what is in it, depth first, numbered; then what is in no folder, without a number. A folder
 * whose parent is not there is at the top, and one that a fault put into a circle is not lost.
 */
export function arrangeContents<F extends ContentsFolder, I extends ContentsItem>(folders: readonly F[], items: readonly I[]): ContentsRow<F, I>[] {
  const children = childrenByFolder(folders, items);
  const out: ContentsRow<F, I>[] = [];
  const seen = new Set<string>();
  const walk = (child: Child<F, I>, number: string, level: number, parentId: string | null) => {
    if (child.item) {
      out.push({ number, level, parentId, item: child.item });
      return;
    }
    const folder = child.folder!;
    if (seen.has(folder.id)) return;
    seen.add(folder.id);
    out.push({ number, level, parentId, folder });
    (children.get(folder.id) ?? []).forEach((c, i) => walk(c, `${number}.${i + 1}`, level + 1, folder.id));
  };
  let top = 0;
  for (const child of children.get(null) ?? []) walk(child, `${++top}`, 1, null);
  for (const folder of folders) if (!seen.has(folder.id)) walk({ key: '', position: null, title: folder.name, folder }, `${++top}`, 1, null);
  for (const item of looseItems(folders, items)) out.push({ number: '', level: 1, parentId: null, item });
  return out;
}

/** The folders from the top down to `folderId`, itself the last; empty for none. */
export function folderPath<F extends ContentsFolder>(folders: readonly F[], folderId: string | null): F[] {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const out: F[] = [];
  const seen = new Set<string>();
  for (let at = folderId; at !== null && !seen.has(at); ) {
    seen.add(at);
    const folder = byId.get(at);
    if (!folder) break;
    out.unshift(folder);
    at = folder.parentId;
  }
  return out;
}

/** `folderId` and every folder below it. */
export function foldersWithin(folders: readonly ContentsFolder[], folderId: string): Set<string> {
  const out = new Set([folderId]);
  for (let grown = true; grown; ) {
    grown = false;
    for (const f of folders)
      if (f.parentId !== null && out.has(f.parentId) && !out.has(f.id)) {
        out.add(f.id);
        grown = true;
      }
  }
  return out;
}

/** How many levels a folder and the folders in it take; 1 without any. */
export function folderHeight(folders: readonly ContentsFolder[], folderId: string, seen: Set<string> = new Set()): number {
  if (seen.has(folderId)) return 0;
  seen.add(folderId);
  let below = 0;
  for (const f of folders) if (f.parentId === folderId) below = Math.max(below, folderHeight(folders, f.id, seen));
  return 1 + below;
}

/** Whether two folders side by side would have one name: in any case, and however an accent is written. */
export const sameFolderName = (a: string, b: string): boolean => a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase();

/** `name`, or `name (2)`, `name (3)`… when it is taken. */
export function freeFolderName(name: string, taken: readonly string[]): string {
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? '' : ` (${n})`;
    const candidate = `${Array.from(name).slice(0, SPEC_FOLDER_NAME_MAX_CHARS - suffix.length).join('').trimEnd()}${suffix}`;
    if (!taken.some((t) => sameFolderName(t, candidate))) return candidate;
  }
}

export interface ContentsMove {
  entries: readonly ContentsRef[];
  /** The folder they go to; null is the top for a folder, and out of its folder for a spec or a document. */
  to: string | null;
  /** The one of `to` they go before or after; neither: last. */
  before?: ContentsRef;
  after?: ContentsRef;
}

/** What a move writes. Only what changes is in it. */
export interface ContentsChanges {
  folders: Map<string, { parentId: string | null; position: string }>;
  /** By `contentsKey`; null takes the item out of its folder. */
  items: Map<string, { folderId: string; position: string } | null>;
}

export const CONTENTS_MOVE_REFUSALS = ['not_found', 'cycle', 'too_deep', 'not_sibling', 'name_taken'] as const;
export type ContentsMoveRefusal = (typeof CONTENTS_MOVE_REFUSALS)[number];
export type ContentsMovePlan = ({ ok: true } & ContentsChanges) | { ok: false; reason: ContentsMoveRefusal; ref?: ContentsRef };

/**
 * What moving `entries` changes. They keep the order they are given in; what lies in a folder that moves too goes with it and
 * is not moved by itself. Where there is no room between two neighbours, everything in the folder gets a new position.
 */
export function planContentsMove(folders: readonly ContentsFolder[], items: readonly ContentsItem[], move: ContentsMove): ContentsMovePlan {
  const folderById = new Map(folders.map((f) => [f.id, f]));
  const itemByKey = new Map(items.map((i) => [contentsKey(i), i]));
  if (move.to !== null && !folderById.has(move.to)) return { ok: false, reason: 'not_found', ref: { kind: 'folder', id: move.to } };
  const wanted = new Map<string, ContentsRef>();
  for (const ref of move.entries) {
    if (ref.kind === 'folder' ? !folderById.has(ref.id) : !itemByKey.has(contentsKey(ref))) return { ok: false, reason: 'not_found', ref };
    wanted.set(contentsKey(ref), ref);
  }
  const movedFolders = [...wanted.values()].filter((r) => r.kind === 'folder');
  const carried = new Set<string>();
  for (const ref of movedFolders) for (const id of foldersWithin(folders, ref.id)) if (id !== ref.id) carried.add(id);
  const inMoved = (id: string | null) => id !== null && (carried.has(id) || movedFolders.some((r) => r.id === id));
  const moving = [...wanted.values()].filter((r) => (r.kind === 'folder' ? !carried.has(r.id) : !inMoved(itemByKey.get(contentsKey(r))!.folderId)));

  const changes: ContentsChanges = { folders: new Map(), items: new Map() };
  const target = move.to === null ? moving.filter((r) => r.kind === 'folder') : moving;
  if (move.to === null) for (const ref of moving) if (ref.kind !== 'folder' && itemByKey.get(contentsKey(ref))!.folderId !== null) changes.items.set(contentsKey(ref), null);
  if (target.length === 0) return { ok: true, ...changes };

  const above = folderPath(folders, move.to);
  for (const ref of target) {
    if (ref.kind !== 'folder') continue;
    if (above.some((f) => f.id === ref.id)) return { ok: false, reason: 'cycle', ref };
    if (above.length + folderHeight(folders, ref.id) > SPEC_FOLDER_MAX_DEPTH) return { ok: false, reason: 'too_deep', ref };
  }
  const movingKeys = new Set(target.map(contentsKey));
  const now = childrenByFolder(folders, items).get(move.to) ?? [];
  const siblings = now.filter((c) => !movingKeys.has(c.key));
  const beside = siblings.flatMap((c) => (c.folder ? [c.folder] : []));
  for (const ref of target) {
    if (ref.kind !== 'folder') continue;
    const folder = folderById.get(ref.id)!;
    const there = beside.find((f) => sameFolderName(f.name, folder.name));
    // the one that has the name: a new folder is not there yet, so its own id would name nothing
    if (there) return { ok: false, reason: 'name_taken', ref: { kind: 'folder', id: there.id } };
    beside.push(folder);
  }
  let at = siblings.length;
  const anchor = move.before ?? move.after;
  if (anchor) {
    const i = siblings.findIndex((c) => c.key === contentsKey(anchor));
    if (i < 0) return { ok: false, reason: 'not_sibling', ref: anchor };
    at = move.before ? i : i + 1;
  }
  const order = [...siblings.slice(0, at).map((c) => c.key), ...target.map(contentsKey), ...siblings.slice(at).map((c) => c.key)];
  // where they are already: nothing changes
  const there = target.every((ref) => (ref.kind === 'folder' ? folderById.get(ref.id)!.parentId : itemByKey.get(contentsKey(ref))!.folderId) === move.to);
  if (there && order.every((key, i) => now[i]!.key === key) && now.every((c) => c.position !== null)) return { ok: true, ...changes };

  const keyed = positionsFor(siblings.map((c) => c.position), at, target.length);
  const positionOf = new Map(now.map((c) => [c.key, c.position]));
  order.forEach((key, i) => {
    const position = keyed.all ? keyed.all[i]! : movingKeys.has(key) ? keyed.moved![i - at]! : null;
    if (position === null || (!movingKeys.has(key) && positionOf.get(key) === position)) return;
    const id = key.slice(key.indexOf(':') + 1);
    if (key.startsWith('folder:')) changes.folders.set(id, { parentId: move.to, position });
    else changes.items.set(key, { folderId: move.to!, position });
  });
  return { ok: true, ...changes };
}

/** What putting a new folder there changes, its own place among it (`folders`, by its id). */
export function planNewFolder(folders: readonly ContentsFolder[], items: readonly ContentsItem[], folder: { id: string; name: string }, at: Omit<ContentsMove, 'entries'>): ContentsMovePlan {
  // a folder that is in itself is in no folder that there is
  return planContentsMove([...folders, { ...folder, parentId: folder.id, position: '' }], items, { ...at, entries: [{ kind: 'folder', id: folder.id }] });
}

/**
 * What deleting a folder changes: what is in it takes its place, in its order. A folder whose name is taken there gets another
 * (`names`). At the top there are folders only, so its specs and documents are in no folder then.
 */
export function planFolderDeletion(folders: readonly ContentsFolder[], items: readonly ContentsItem[], folderId: string): (ContentsChanges & { names: Map<string, string> }) | null {
  const folder = folders.find((f) => f.id === folderId);
  if (!folder) return null;
  const parent = folder.parentId !== null && folders.some((f) => f.id === folder.parentId) ? folder.parentId : null;
  const inside = childrenByFolder(folders, items).get(folderId) ?? [];
  const names = new Map<string, string>();
  const beside = folders.filter((f) => f.id !== folderId && f.parentId === folder.parentId).map((f) => f.name);
  const own = inside.flatMap((c) => (c.folder ? [c.folder] : []));
  for (const child of own) {
    if (!beside.some((n) => sameFolderName(n, child.name))) continue;
    names.set(child.id, freeFolderName(child.name, [...beside, ...own.map((f) => names.get(f.id) ?? f.name)]));
  }
  const renamed = folders.map((f) => (f.id === folderId ? { ...f, name: folderId } : { ...f, name: names.get(f.id) ?? f.name }));
  const entries = inside.map((c): ContentsRef => (c.folder ? { kind: 'folder', id: c.folder.id } : { kind: c.item!.kind, id: c.item!.id }));
  const plan = planContentsMove(renamed, items, { entries, to: parent, after: { kind: 'folder', id: folderId } });
  return plan.ok ? { folders: plan.folders, items: plan.items, names } : null;
}

/** Positions for `n` that go in at `at`: only theirs where there is room, else new ones for all. */
function positionsFor(siblings: readonly (string | null)[], at: number, n: number): { moved?: string[]; all?: string[] } {
  const prev = at > 0 ? siblings[at - 1]! : null;
  const next = at < siblings.length ? siblings[at]! : null;
  const known = (at === 0 || (prev !== null && isOrderKey(prev))) && (at === siblings.length || (next !== null && isOrderKey(next)));
  const moved = known ? keysBetween(prev, next, n) : null;
  return moved ? { moved } : { all: spreadKeys(siblings.length + n) };
}

/** The contents after a move. */
export function applyContentsChanges<F extends ContentsFolder, I extends ContentsItem>(folders: readonly F[], items: readonly I[], changes: ContentsChanges): { folders: F[]; items: I[] } {
  return {
    folders: folders.map((f) => {
      const to = changes.folders.get(f.id);
      return to ? { ...f, ...to } : f;
    }),
    items: items.map((i) => {
      const to = changes.items.get(contentsKey(i));
      return to === undefined ? i : { ...i, folderId: to?.folderId ?? null, position: to?.position ?? null };
    }),
  };
}

/** How far the specs of a folder are, with those of the folders in it. */
export interface ContentsTotals {
  specs: number;
  documents: number;
  /** Specs whose phases are all approved, the finished ones among them. */
  approved: number;
  finished: number;
  /** Work items of the specs: those that count, and those that are done. */
  items: number;
  done: number;
}

export interface CountedItem extends ContentsItem {
  /** Of a spec: where it stands and what is done. */
  approved?: boolean;
  finished?: boolean;
  workItems?: { total: number; done: number };
}

const noTotals = (): ContentsTotals => ({ specs: 0, documents: 0, approved: 0, finished: 0, items: 0, done: 0 });

/** The totals of every folder by its id, and of everything under `null`. */
export function contentsTotals(folders: readonly ContentsFolder[], items: readonly CountedItem[]): Map<string | null, ContentsTotals> {
  const out = new Map<string | null, ContentsTotals>([[null, noTotals()]]);
  for (const f of folders) out.set(f.id, noTotals());
  const paths = new Map<string, string[]>();
  for (const item of items) {
    const at = item.folderId !== null && out.has(item.folderId) ? item.folderId : null;
    if (at !== null && !paths.has(at)) paths.set(at, folderPath(folders, at).map((f) => f.id));
    for (const id of [null, ...(at === null ? [] : paths.get(at)!)]) {
      const t = out.get(id)!;
      if (item.kind === 'document') t.documents++;
      else {
        t.specs++;
        if (item.approved || item.finished) t.approved++;
        if (item.finished) t.finished++;
        t.items += item.workItems?.total ?? 0;
        t.done += item.workItems?.done ?? 0;
      }
    }
  }
  return out;
}
