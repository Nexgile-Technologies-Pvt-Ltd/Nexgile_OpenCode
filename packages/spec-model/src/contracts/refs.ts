/**
 * Following the `$ref`s of an API contract (DSI-1): inside the same file, and into other contracts of the project the
 * caller hands over. A reference to an address on the network is refused and nothing is fetched; there is no code
 * here that could.
 *
 * `resolve` follows a chain of references one after another and stops at a circle, so a reference that leads back to
 * itself costs no more than its chain. A walk that goes on into the value it answers keeps its own guard
 * (`model.ts`, `compare.ts`).
 */
import { pointerKeys, readContractRef } from './files.ts';
import { field, listOf, objectOf, readContract, textOf, type ContractSource, type Json, type JsonObject } from './source.ts';

/** The most references that may lead to one another before a value. */
const MAX_REF_CHAIN = 64;

/** The texts of the project's contracts by path (`checkout/api/orders.openapi.yaml`); read once each, on first use. */
export type ContractTexts = ReadonlyMap<string, string>;

export type RefFailure = 'network' | 'file' | 'missing' | 'loop' | 'invalid';

export type Resolved =
  | { ok: true; value: Json; /** The file and the reference it was found under; null for a value that was no reference. */ at: string | null; path: string }
  | { ok: false; failure: RefFailure; ref: string; path: string };

export interface ContractResolver {
  readonly path: string;
  readonly source: ContractSource;
  /** The value itself, or what its `$ref` leads to; `path` is the file `value` stands in. */
  resolve(value: Json | undefined, path?: string): Resolved;
  /** The reading of another contract; null when the project has none at this path. */
  sourceOf(path: string): ContractSource | null;
}

/** The `$ref` of a value, or null. */
export function refOf(value: unknown): string | null {
  return textOf(field(objectOf(value), '$ref'));
}

function follow(root: JsonObject | null, keys: readonly string[]): Json | undefined {
  let value: Json | undefined = root ?? undefined;
  for (const key of keys) {
    const list = listOf(value);
    if (list) value = /^\d+$/.test(key) ? list[Number(key)] : undefined;
    else value = field(objectOf(value), key);
    if (value === undefined) return undefined;
  }
  return value;
}

/** The mappings with an `$anchor`, by its name. */
function anchorsIn(root: JsonObject | null): Map<string, JsonObject> {
  const named = new Map<string, JsonObject>();
  const seen = new Set<object>();
  const walk = (value: Json): void => {
    if (value === null || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    const anchor = textOf(field(objectOf(value), '$anchor'));
    if (anchor !== null && !named.has(anchor)) named.set(anchor, value as JsonObject);
    for (const child of Object.values(value)) walk(child);
  };
  if (root) walk(root);
  return named;
}

export function contractResolver(path: string, source: ContractSource, others: ContractTexts = new Map()): ContractResolver {
  const read = new Map<string, ContractSource>([[path, source]]);
  const sourceOf = (at: string): ContractSource | null => {
    const known = read.get(at);
    if (known) return known;
    const text = others.get(at);
    if (text === undefined) return null;
    const made = readContract(text);
    read.set(at, made);
    return made;
  };

  const anchors = new Map<ContractSource, Map<string, JsonObject>>();
  const anchorOf = (other: ContractSource, name: string): JsonObject | undefined => {
    let named = anchors.get(other);
    if (!named) anchors.set(other, (named = anchorsIn(other.root)));
    return named.get(name);
  };

  return {
    path,
    source,
    sourceOf,
    resolve(value, from = path) {
      let current = value ?? null;
      let at: string | null = null;
      let where = from;
      const seen = new Set<string>();
      for (let step = 0; ; step++) {
        const ref = refOf(current);
        if (ref === null) return { ok: true, value: current, at, path: where };
        const target = readContractRef(ref, where);
        if (target.kind === 'network' || target.kind === 'invalid') return { ok: false, failure: target.kind, ref, path: where };
        const file = target.kind === 'file' ? target.path : where;
        const key = `${file}#${target.pointer}`;
        if (seen.has(key) || step >= MAX_REF_CHAIN) return { ok: false, failure: 'loop', ref, path: where };
        seen.add(key);
        const other = sourceOf(file);
        if (!other) return { ok: false, failure: 'file', ref, path: where };
        const keys = pointerKeys(target.pointer);
        // `#name` is an `$anchor` of JSON Schema
        const found = keys === null ? anchorOf(other, target.pointer) : follow(other.root, keys);
        if (found === undefined) return { ok: false, failure: 'missing', ref, path: where };
        current = found;
        at = key;
        where = file;
      }
    },
  };
}

/** Fields whose value is data, not a part of the description: a `$ref` in an example is only text. */
const DATA_FIELDS = new Set(['example', 'examples', 'default', 'enum', 'const', 'value', 'payloadExample']);
/** Mappings whose keys are names, so a field called `$ref`, `default` or `example` there is an entry, not a keyword. */
const NAMED_FIELDS = new Set(['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas', 'schemas', 'responses', 'parameters', 'headers', 'messages', 'channels', 'operations', 'paths', 'webhooks', 'callbacks', 'content', 'encoding', 'links', 'requestBodies', 'securitySchemes', 'pathItems', 'servers', 'variables']);

export interface FoundRef {
  /** The mapping that holds the `$ref`. */
  holder: JsonObject;
  ref: string;
}

/** Every `$ref` of a document that is a reference; each value once, however many aliases stand for it. */
export function refsOf(root: JsonObject | null): FoundRef[] {
  const found: FoundRef[] = [];
  const seen = new Set<object>();
  const walk = (value: Json, names: boolean): void => {
    if (value === null || typeof value !== 'object') return;
    if (seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      for (const item of value) walk(item, false);
      return;
    }
    if (!names) {
      const ref = field(value, '$ref');
      if (typeof ref === 'string') found.push({ holder: value, ref });
    }
    for (const [key, child] of Object.entries(value)) {
      if (!names && (DATA_FIELDS.has(key) || key.startsWith('x-'))) continue;
      // the named fields of a mapping of names (`properties: { properties: {...} }`) are values again
      walk(child, !names && NAMED_FIELDS.has(key) && objectOf(child) !== null);
    }
  };
  if (root) walk(root, false);
  return found;
}

/** The other contracts a text refers to, by path (whether or not the project has them): what a reader loads. */
export function contractFilesIn(path: string, source: ContractSource): string[] {
  const files = new Set<string>();
  for (const { ref } of refsOf(source.root)) {
    const target = readContractRef(ref, path);
    if (target.kind === 'file') files.add(target.path);
  }
  return [...files].sort();
}
