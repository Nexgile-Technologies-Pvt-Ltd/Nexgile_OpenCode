/**
 * Reading an API contract's text (DSI-1): YAML or JSON to plain values, each with its line, within limits that hold
 * for a hostile file.
 *
 * - Aliases (`*name`) share one value and are never copied, so a file of nested aliases takes no more memory than its
 *   text. What it would be written out is counted: past {@link MAX_CONTRACT_NODES} values the file is refused
 *   (`CONTRACT_TOO_COMPLEX`) before anything walks it. An alias inside its own value is refused (`CONTRACT_ALIAS_LOOP`).
 * - Values nested deeper than {@link MAX_CONTRACT_DEPTH} are refused (`CONTRACT_TOO_DEEP`).
 * - A `$ref` is not followed here (`refs.ts`), and nothing is ever fetched.
 *
 * The result is a graph without a circle, so a walk of it ends; a walk that must also follow `$ref`s keeps its own
 * count.
 */
import { isAlias, isMap, isPair, isScalar, isSeq, LineCounter, parseDocument, type Node, type Pair } from 'yaml';
import { sniffContractFormat, type ContractFormat } from './files.ts';

export { sniffContractFormat } from './files.ts';

/** The most values a contract may be, written out (every alias counted as the value it stands for). */
export const MAX_CONTRACT_NODES = 500_000;
/** The most levels of nesting. */
export const MAX_CONTRACT_DEPTH = 200;

export type Json = null | boolean | number | string | Json[] | JsonObject;
export interface JsonObject {
  [key: string]: Json;
}

export type ContractProblemCode =
  | 'CONTRACT_SYNTAX'
  | 'CONTRACT_JSON'
  | 'CONTRACT_DUPLICATE_KEY'
  | 'CONTRACT_ALIAS_LOOP'
  | 'CONTRACT_ALIAS_UNKNOWN'
  | 'CONTRACT_TOO_COMPLEX'
  | 'CONTRACT_TOO_DEEP'
  | 'CONTRACT_EMPTY'
  | 'CONTRACT_FORMAT'
  | 'CONTRACT_VERSION'
  | 'CONTRACT_REF_NETWORK'
  | 'CONTRACT_REF_FILE'
  | 'CONTRACT_REF_MISSING'
  | 'CONTRACT_REF_LOOP'
  | 'CONTRACT_REF_INVALID'
  | 'CONTRACT_REQUIRED'
  | 'CONTRACT_TYPE'
  | 'CONTRACT_VALUE'
  | 'CONTRACT_UNKNOWN'
  | 'CONTRACT_PATTERN'
  | 'CONTRACT_STANDARD'
  | 'CONTRACT_PATH_PARAMETER'
  | 'CONTRACT_DUPLICATE_ROUTE'
  | 'CONTRACT_DUPLICATE_OPERATION'
  | 'CONTRACT_DUPLICATE_PARAMETER'
  | 'CONTRACT_REQUIREMENT_UNKNOWN';

export interface ContractProblem {
  code: ContractProblemCode;
  severity: 'error' | 'warning';
  /** 1-based. */
  line: number;
  column?: number;
  length?: number;
  /** In English; the web app words `code` with `values` in the person's language. */
  message: string;
  values: Record<string, string | number>;
}

/** Where a value stands: the offsets of its key (a list entry has none) and of the value itself. */
interface Place {
  key: number;
  value: number;
}

export interface ContractSource {
  /** The document's root when it is a mapping, else null. */
  root: JsonObject | null;
  format: ContractFormat | null;
  /** The version the document names (`3.1.0`), or null. */
  version: string | null;
  problems: ContractProblem[];
  /** The 1-based line of `parent[key]`, of its key when it has one; of `parent` itself without `key`. */
  lineAt(parent: object, key?: string | number): number;
  /** The line of the value `keys` leads to, or of the last one on the way that exists. */
  lineOf(keys: readonly (string | number)[]): number;
  /** Where the value of `parent[key]` starts in the text; null when the reading did not find it there. */
  offsetAt(parent: object, key: string | number): number | null;
  /** Where the key of `parent[key]` starts in the text; null when the reading did not find it there. */
  keyOffsetAt(parent: object, key: string | number): number | null;
  /** The 1-based line and column of an offset of the text. */
  placeOf(offset: number): { line: number; column: number };
}

const SEVERITY = 'error' as const;
const short = (text: string) => (text.length > 120 ? `${text.slice(0, 119)}…` : text);

/** `value` as a mapping, or null. */
export function objectOf(value: unknown): JsonObject | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as JsonObject) : null;
}

export function listOf(value: unknown): Json[] | null {
  return Array.isArray(value) ? (value as Json[]) : null;
}

export function textOf(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/** Sets an own field whatever its name (`__proto__` too). */
function put(target: JsonObject, key: string, value: Json): void {
  if (key === '__proto__') Object.defineProperty(target, key, { value, enumerable: true, configurable: true, writable: true });
  else target[key] = value;
}

/** An own field of a mapping; never one a prototype has. */
export function field(target: JsonObject | null | undefined, key: string): Json | undefined {
  return target && Object.hasOwn(target, key) ? target[key] : undefined;
}

class Stop extends Error {}

/** Reads the text. Never throws for its content: what is wrong is in `problems`, and `root` is null when nothing can be read. */
export function readContract(text: string): ContractSource {
  const problems: ContractProblem[] = [];
  const lines = new LineCounter();
  const places = new WeakMap<object, { self: number; fields: Map<string | number, Place> }>();
  const lineAtOffset = (offset: number) => Math.max(1, lines.linePos(Math.max(0, offset)).line);
  const placeOf = (offset: number) => {
    const at = lines.linePos(Math.max(0, offset));
    return { line: Math.max(1, at.line), column: Math.max(1, at.col) };
  };
  const problem = (code: ContractProblemCode, offset: number, message: string, values: Record<string, string | number> = {}, length?: number) => {
    problems.push({ code, severity: SEVERITY, ...placeOf(offset), ...(length ? { length } : {}), message, values });
  };

  const source = (root: JsonObject | null): ContractSource => {
    const lineAt = (parent: object, key?: string | number): number => {
      const place = places.get(parent);
      if (!place) return 1;
      if (key === undefined) return lineAtOffset(place.self);
      const at = place.fields.get(key);
      return lineAtOffset(at ? at.key : place.self);
    };
    return {
      root,
      ...detect(root),
      problems,
      lineAt,
      lineOf(keys) {
        let parent: Json | undefined = root ?? undefined;
        let line = 1;
        for (const key of keys) {
          if (parent === null || typeof parent !== 'object') break;
          const next: Json | undefined = Array.isArray(parent) ? parent[Number(key)] : field(parent, String(key));
          if (next === undefined) break;
          line = lineAt(parent, Array.isArray(parent) ? Number(key) : String(key));
          parent = next;
        }
        return line;
      },
      offsetAt: (parent, key) => places.get(parent)?.fields.get(key)?.value ?? null,
      keyOffsetAt: (parent, key) => places.get(parent)?.fields.get(key)?.key ?? null,
      placeOf,
    };
  };

  let document: ReturnType<typeof parseDocument>;
  try {
    // duplicate keys are found below: the library compares every key with every other one
    document = parseDocument(text, { lineCounter: lines, prettyErrors: false, uniqueKeys: false, version: '1.2', logLevel: 'silent' });
  } catch (error) {
    // the library reads nested values by recursion
    if (error instanceof RangeError) problem('CONTRACT_TOO_DEEP', 0, `The file has more than ${MAX_CONTRACT_DEPTH} levels of nesting.`, { max: MAX_CONTRACT_DEPTH });
    else problem('CONTRACT_SYNTAX', 0, 'The file is not YAML or JSON.', { reason: 'unreadable' });
    return source(null);
  }
  // the first place only: one open bracket makes an error of nearly every line below it
  const deep = document.errors.find((error) => /call stack/i.test(error.message));
  const first = [...document.errors].sort((a, b) => a.pos[0] - b.pos[0])[0];
  if (deep) problem('CONTRACT_TOO_DEEP', deep.pos[0], `The file has more than ${MAX_CONTRACT_DEPTH} levels of nesting.`, { max: MAX_CONTRACT_DEPTH });
  else if (first) problem('CONTRACT_SYNTAX', first.pos[0], short(first.message), { reason: short(first.message) }, Math.max(1, Math.min(200, first.pos[1] - first.pos[0])));
  // YAML goes on after an error with what it could read; a half-read file would only add errors that are not there
  if (document.errors.length > 0) return source(null);
  if (document.contents === null || (isScalar(document.contents) && (document.contents.value === null || document.contents.value === ''))) {
    problem('CONTRACT_EMPTY', 0, 'The file is empty.');
    return source(null);
  }

  const anchors = new Map<string, { value: Json; nodes: number } | 'open'>();
  const offsetOf = (node: unknown): number => (node as { range?: [number, number, number] | null } | null)?.range?.[0] ?? 0;
  let total = 0;

  const convert = (node: unknown, depth: number): { value: Json; nodes: number } => {
    if (depth > MAX_CONTRACT_DEPTH) {
      problem('CONTRACT_TOO_DEEP', offsetOf(node), `The file has more than ${MAX_CONTRACT_DEPTH} levels of nesting.`, { max: MAX_CONTRACT_DEPTH });
      throw new Stop();
    }
    if (isAlias(node)) {
      const target = anchors.get(node.source);
      if (target === 'open') {
        problem('CONTRACT_ALIAS_LOOP', offsetOf(node), `The alias "*${short(node.source)}" stands inside its own value.`, { alias: short(node.source) }, node.source.length + 1);
        throw new Stop();
      }
      if (!target) {
        problem('CONTRACT_ALIAS_UNKNOWN', offsetOf(node), `Nothing is named "&${short(node.source)}" before this alias.`, { alias: short(node.source) }, node.source.length + 1);
        return { value: null, nodes: 1 };
      }
      return count(node, target.value, target.nodes);
    }
    const anchor = (node as { anchor?: string } | null)?.anchor;
    if (anchor) anchors.set(anchor, 'open');
    const made = convertPlain(node, depth);
    if (anchor) anchors.set(anchor, made);
    return made;
  };

  /** Counts a value as often as it is written out, and stops at the limit. */
  const count = (node: unknown, value: Json, nodes: number): { value: Json; nodes: number } => {
    if (nodes > MAX_CONTRACT_NODES || (total += 1) > MAX_CONTRACT_NODES) {
      problem('CONTRACT_TOO_COMPLEX', offsetOf(node), `The file is too large to read: with every alias written out it has more than ${MAX_CONTRACT_NODES} values.`, { max: MAX_CONTRACT_NODES });
      throw new Stop();
    }
    return { value, nodes };
  };

  const convertPlain = (node: unknown, depth: number): { value: Json; nodes: number } => {
    if (isSeq(node)) {
      const list: Json[] = [];
      const fields = new Map<string | number, Place>();
      places.set(list, { self: offsetOf(node), fields });
      let nodes = 1;
      for (const item of node.items) {
        const offset = offsetOf(item);
        const made = isPair(item) ? { value: null as Json, nodes: 1 } : convert(item, depth + 1);
        fields.set(list.length, { key: offset, value: offset });
        list.push(made.value);
        nodes += made.nodes;
      }
      return count(node, list, nodes);
    }
    if (isMap(node)) {
      const map: JsonObject = {};
      const fields = new Map<string | number, Place>();
      places.set(map, { self: offsetOf(node), fields });
      let nodes = 1;
      const merged: Array<{ pair: Pair<unknown, unknown>; from: JsonObject }> = [];
      for (const pair of node.items as Array<Pair<unknown, unknown>>) {
        const key = keyOf(pair.key);
        if (key === null) {
          problem('CONTRACT_SYNTAX', offsetOf(pair.key), 'A key must be plain text.', { reason: 'A key must be plain text.' });
          continue;
        }
        const made = pair.value === null || pair.value === undefined ? { value: null as Json, nodes: 1 } : convert(pair.value, depth + 1);
        nodes += made.nodes;
        // `<<: *base` (YAML 1.1) takes the fields of another mapping, as the usual readers of OpenAPI files do
        if (key === '<<' && isPlainKey(pair.key) && (objectOf(made.value) || listOf(made.value)?.every((v) => objectOf(v)))) {
          for (const from of listOf(made.value) ?? [made.value]) merged.push({ pair, from: from as JsonObject });
          continue;
        }
        if (Object.hasOwn(map, key)) {
          problem('CONTRACT_DUPLICATE_KEY', offsetOf(pair.key), `"${short(key)}" is here twice; the second one would hide the first.`, { key: short(key) }, Math.min(200, key.length || 1));
          continue;
        }
        put(map, key, made.value);
        fields.set(key, { key: offsetOf(pair.key), value: pair.value ? offsetOf(pair.value) : offsetOf(pair.key) });
      }
      for (const { pair, from } of merged) {
        for (const [key, value] of Object.entries(from)) {
          if (Object.hasOwn(map, key)) continue;
          put(map, key, value);
          fields.set(key, { key: offsetOf(pair.key), value: offsetOf(pair.key) });
        }
      }
      return count(node, map, nodes);
    }
    if (isScalar(node)) {
      const value = node.value;
      if (typeof value === 'bigint') return count(node, Number(value), 1);
      if (value === null || typeof value === 'string' || typeof value === 'boolean') return count(node, value, 1);
      // `.inf` and `.nan` are not JSON
      if (typeof value === 'number') return count(node, Number.isFinite(value) ? value : String(value), 1);
      // a date or a binary value of a tag: its text
      return count(node, node.source ?? String(value), 1);
    }
    return count(node, null, 1);
  };

  let root: Json;
  try {
    root = convert(document.contents as Node, 1).value;
  } catch (error) {
    if (error instanceof Stop) return source(null);
    if (error instanceof RangeError) {
      problem('CONTRACT_TOO_DEEP', 0, `The file has more than ${MAX_CONTRACT_DEPTH} levels of nesting.`, { max: MAX_CONTRACT_DEPTH });
      return source(null);
    }
    throw error;
  }
  const map = objectOf(root);
  if (!map) problem('CONTRACT_FORMAT', 0, 'The file does not describe an API: it has no "openapi" or "asyncapi" line.');
  return source(map);
}

function isPlainKey(node: unknown): boolean {
  return isScalar(node) && (node.type === undefined || node.type === 'PLAIN');
}

/** A key's text: `200` and `true` as written, null for a key that is a list or a mapping. */
function keyOf(node: unknown): string | null {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string') return node;
  if (!isScalar(node)) return null;
  if (typeof node.value === 'string') return node.value;
  if (node.value === null) return node.source ?? '';
  return node.source ?? String(node.value);
}

/** The format and version a root names; a number (`openapi: 3.1`) counts as its text. */
function detect(root: JsonObject | null): { format: ContractFormat | null; version: string | null } {
  for (const format of ['openapi', 'asyncapi'] as const) {
    const named = field(root, format);
    if (typeof named === 'string' || typeof named === 'number') return { format, version: String(named) };
  }
  return { format: null, version: null };
}
