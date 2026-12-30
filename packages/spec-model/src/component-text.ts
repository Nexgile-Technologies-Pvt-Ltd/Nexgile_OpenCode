/**
 * MAP-1: the text of a ```component block, written by a program: a new one ("Update from the code", the forms of the map),
 * and an existing one with something added. What people wrote in a block stays as they wrote it: only the lines that change
 * are written again.
 */
import { isMap, isScalar, isSeq, parseDocument, Document, type YAMLMap, type YAMLSeq } from 'yaml';
import { DESIGN_BLOCK_LIMITS, designBlockNameKey, parseDesignBlock, type PartKind } from './design-blocks.ts';

/** What a component depends on, and what for. */
export interface ComponentUse {
  on: string;
  word?: string | null;
}

export interface NewComponent {
  name: string;
  title?: string | null;
  part?: PartKind | null;
  partOf?: string | null;
  responsibility?: string | null;
  code?: readonly string[];
  dependsOn?: readonly ComponentUse[];
  /** The places it was concluded from (DGN-1). */
  concludedFrom?: readonly string[];
}

const WRITE = { lineWidth: 0, flowCollectionPadding: false } as const;
/** The keys at the start of a block, as a new one has them. */
const ORDER = ['name', 'title', 'kind', 'part_of', 'responsibility'];

/**
 * A component's name made from what people call it: `Payment gateway` is `PaymentGateway`. Null when no letter is left to
 * begin with, as in a name of signs only.
 */
export function componentNameOf(title: string): string | null {
  const words = title.normalize('NFC').split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w !== '');
  // combining marks are no letters of a name (`DESIGN_BLOCK_NAME_PATTERN`)
  const joined = words.map((w) => [...w][0]!.toUpperCase() + [...w].slice(1).join('')).join('').replace(/\p{M}/gu, '');
  const name = [...joined.replace(/^[^\p{L}]+/u, '')].slice(0, DESIGN_BLOCK_LIMITS.nameChars).join('');
  return name === '' ? null : name;
}

const useItem = (use: ComponentUse): string | Record<string, string> => (use.word ? { [use.on]: use.word } : use.on);

/** The YAML of a new block. */
export function componentSource(c: NewComponent): string {
  const value: Record<string, unknown> = { name: c.name };
  if (c.title && c.title !== c.name) value.title = c.title;
  if (c.part) value.kind = c.part;
  if (c.partOf) value.part_of = c.partOf;
  if (c.responsibility) value.responsibility = c.responsibility;
  if (c.code && c.code.length > 0) value.code = c.code.length === 1 ? c.code[0] : [...c.code];
  if (c.dependsOn && c.dependsOn.length > 0) value.depends_on = c.dependsOn.map(useItem);
  if (c.concludedFrom && c.concludedFrom.length > 0) value.concluded_from = c.concludedFrom.length === 1 ? c.concludedFrom[0] : [...c.concludedFrom];
  return new Document(value).toString(WRITE).trimEnd();
}

/** A key of `ORDER` that is not there comes after the ones before it. */
function insert(doc: Document.Parsed, map: YAMLMap, key: string, value: string): void {
  const at = map.items.findLastIndex((pair) => ORDER.slice(0, ORDER.indexOf(key)).includes(String(isScalar(pair.key) ? pair.key.value : pair.key)));
  map.items.splice(at + 1, 0, doc.createPair(key, value) as (typeof map.items)[number]);
}

/**
 * A block's YAML with more in it: what it depends on, the places of its code, and its kind and what it is for where it says none. Null when the
 * block does not read, or when all of it is there already.
 */
export function addToComponentSource(source: string, add: { part?: PartKind | null; responsibility?: string | null; code?: readonly string[]; dependsOn?: readonly ComponentUse[] }): string | null {
  const read = parseDesignBlock('component', source);
  if (!read.ok || read.block.kind !== 'component') return null;
  const block = read.block;
  const doc = parseDocument(source, { version: '1.2', schema: 'core' });
  if (!isMap(doc.contents)) return null;
  const has = new Set(block.dependsOn.map((d) => designBlockNameKey(d)));
  const uses = (add.dependsOn ?? []).filter((u) => !has.has(designBlockNameKey(u.on)));
  const code = (add.code ?? []).filter((p) => !(block.code ?? []).includes(p));
  let changed = false;
  /** The list at `key`, made from the one value or from nothing. */
  const listAt = (key: string): YAMLSeq => {
    const at = doc.get(key, true) as unknown;
    if (isSeq(at)) return at;
    const one = isScalar(at) && at.value !== null ? [at.value] : [];
    doc.set(key, doc.createNode(one));
    return doc.get(key, true) as unknown as YAMLSeq;
  };
  if (add.part && !block.part) {
    doc.set('kind', add.part);
    changed = true;
  }
  if (add.responsibility && block.responsibility === null) {
    if (doc.has('responsibility')) doc.set('responsibility', add.responsibility);
    else insert(doc, doc.contents, 'responsibility', add.responsibility);
    changed = true;
  }
  if (code.length > 0) {
    const list = listAt('code');
    for (const path of code) list.add(doc.createNode(path));
    changed = true;
  }
  if (uses.length > 0) {
    const list = listAt('depends_on');
    for (const use of uses) list.add(doc.createNode(useItem(use)));
    changed = true;
  }
  if (!changed) return null;
  const out = doc.toString(WRITE).trimEnd();
  // a block that would no longer read (a list over its limit) is left alone
  return parseDesignBlock('component', out).ok ? out : null;
}

/**
 * A block's YAML with another title or another line for what it does (MAP-2, the forms of the map); null takes one away, and
 * what is not given stays. Null when the block does not read, would not read any more, or says all of it already.
 */
export function changeComponentSource(source: string, to: { title?: string; responsibility?: string | null }): string | null {
  const read = parseDesignBlock('component', source);
  if (!read.ok || read.block.kind !== 'component') return null;
  const { name, title, responsibility } = read.block;
  const doc = parseDocument(source, { version: '1.2', schema: 'core' });
  if (!isMap(doc.contents)) return null;
  const map = doc.contents;
  const write = (key: 'title' | 'responsibility', value: string | null) => {
    if (value === null) return void doc.delete(key);
    if (doc.has(key)) return doc.set(key, value);
    insert(doc, map, key, value);
  };
  let changed = false;
  if (to.title !== undefined && to.title !== (title ?? name)) {
    write('title', to.title === name ? null : to.title);
    changed = true;
  }
  if (to.responsibility !== undefined && (to.responsibility || null) !== responsibility) {
    write('responsibility', to.responsibility || null);
    changed = true;
  }
  if (!changed) return null;
  const out = doc.toString(WRITE).trimEnd();
  return parseDesignBlock('component', out).ok ? out : null;
}

/** A block's YAML once somebody confirmed that there is such a part (DGN-1): without the places it was concluded from. Null when it is no conclusion, or does not read. */
export function confirmComponentSource(source: string): string | null {
  const read = parseDesignBlock('component', source);
  if (!read.ok || read.block.kind !== 'component' || read.block.concludedFrom === undefined) return null;
  const doc = parseDocument(source, { version: '1.2', schema: 'core' });
  if (!isMap(doc.contents)) return null;
  doc.delete('concluded_from');
  return doc.toString(WRITE).trimEnd();
}
