/**
 * What a search looks for in an API contract (SPC-14, DSI-1): not its JSON or YAML, but one passage for the file, one
 * for each route or channel and one for each component, each with the words that a person wrote there and the names of
 * its fields. A `$ref` counts with the name it leads to: what that name holds is told by the component's own passage,
 * so every word of the file is found where it is written.
 */

import { contractResolver } from './refs.ts';
import { field, listOf, objectOf, readContract, textOf, type Json, type JsonObject } from './source.ts';
import { routeParts } from './view.ts';

/** The most passages of one file, and the most characters and values read for them: aliases can write the same mapping a million times. */
export const PASSAGE_LIMITS = { passages: 5000, chars: 4_000_000, values: 1_000_000 } as const;

export interface ContractPassage {
  /** `GET /orders/{id}`, `sends orders.created`, `Order`; empty for the file itself. */
  heading: string;
  /** The route of the reading view that it is about. */
  route?: string;
  /** `schemas/Order`: the component it is about. */
  component?: string;
  /** The heading, one text a line, then the names. */
  text: string;
}

/** What people write about a part of the file. */
const WORDS: ReadonlySet<string> = new Set(['summary', 'title', 'description', 'operationId']);
/** Mappings whose keys are names that the API's callers use. */
const NAMED: ReadonlySet<string> = new Set(['properties', 'patternProperties', 'headers', 'messages', 'parameters']);
/** Values that only look like parts of the description. */
const SKIPPED: ReadonlySet<string> = new Set(['example', 'examples', 'default', 'security', 'bindings', 'servers']);

/** `#/components/schemas/Order`, `../api/items.yaml#/components/schemas/Item`: the name at its end. */
const refName = (ref: string): string => ref.slice(ref.lastIndexOf('/') + 1).replace(/~1/g, '/').replace(/~0/g, '~');

/** The headers of an AsyncAPI message are a schema, and no mapping of names as those of a response are. */
const isSchema = (value: Json): boolean => ['$ref', 'type'].some((key) => typeof field(objectOf(value), key) === 'string');

/** The texts and the names in `parts`, each once, in the order of the file. */
function wordsOf(parts: readonly Json[], left: { chars: number; values: number }): string {
  const texts = new Set<string>();
  const names = new Set<string>();
  const seen = new Set<object>();
  /** `names`: the keys of this mapping are names, whatever they are called. */
  const waiting: Array<{ value: Json; names: boolean }> = [...parts].reverse().map((value) => ({ value, names: false }));
  const put = (into: Set<string>, text: string | null) => {
    const words = text?.trim();
    if (!words || into.has(words) || left.chars < words.length) return;
    left.chars -= words.length;
    into.add(words);
  };
  while (waiting.length > 0) {
    const { value, names: named } = waiting.pop()!;
    if (value === null || typeof value !== 'object' || seen.has(value) || --left.values < 0) continue;
    seen.add(value);
    const inside: Array<{ value: Json; names: boolean }> = [];
    if (Array.isArray(value)) inside.push(...value.map((one) => ({ value: one, names: false })));
    else
      for (const [key, one] of Object.entries(value)) {
        if (named) {
          put(names, key);
          inside.push({ value: one, names: false });
        } else if (key === '$ref') put(names, typeof one === 'string' ? refName(one) : null);
        else if (key === 'name') put(names, textOf(one));
        else if (WORDS.has(key)) put(texts, textOf(one));
        else if (key === 'enum') for (const allowed of listOf(one) ?? []) put(names, textOf(allowed));
        else if (key === 'tags') for (const tag of listOf(one) ?? []) put(names, textOf(tag) ?? textOf(field(objectOf(tag), 'name')));
        else if (!SKIPPED.has(key)) inside.push({ value: one, names: NAMED.has(key) && !isSchema(one) });
      }
    waiting.push(...inside.reverse());
  }
  return [...texts, ...(names.size > 0 ? [[...names].join(', ')] : [])].join('\n');
}

/** What the file says of the whole API: its title and description, its addresses and what its groups of routes are about. */
function aboutFile(name: string, root: JsonObject): string {
  const info = objectOf(field(root, 'info'));
  const servers = field(root, 'servers');
  const version = field(info, 'version');
  return [
    name,
    textOf(field(info, 'title')),
    typeof version === 'number' ? String(version) : textOf(version),
    textOf(field(info, 'summary')),
    textOf(field(info, 'description')),
    ...(listOf(servers) ?? Object.values(objectOf(servers) ?? {})).flatMap((server) => ['url', 'host', 'description'].map((key) => textOf(field(objectOf(server), key)))),
    ...(listOf(field(root, 'tags')) ?? []).map((tag) => [textOf(field(objectOf(tag), 'name')), textOf(field(objectOf(tag), 'description'))].filter(Boolean).join(': ')),
  ]
    .map((line) => line?.trim())
    .filter(Boolean)
    .join('\n');
}

/** The passages of the contract `name` at `path`, the file's own first; null for a text that cannot be read as one. */
export function contractPassages(path: string, name: string, text: string): ContractPassage[] | null {
  const source = readContract(text);
  if (!source.root || !source.format) return null;
  const passages: ContractPassage[] = [{ heading: '', text: aboutFile(name, source.root) }];
  const left = { chars: PASSAGE_LIMITS.chars, values: PASSAGE_LIMITS.values };
  const room = () => passages.length < PASSAGE_LIMITS.passages && left.values > 0;
  for (const [id, parts] of routeParts(contractResolver(path, source))) {
    if (!room()) break;
    passages.push({ heading: id, route: id, text: [id, wordsOf(parts, left)].filter(Boolean).join('\n') });
  }
  for (const [kind, entries] of Object.entries(objectOf(field(source.root, 'components')) ?? {})) {
    // how one signs in: no part of what the API takes and answers
    if (kind === 'securitySchemes' || kind.startsWith('x-')) continue;
    for (const [entry, value] of Object.entries(objectOf(entries) ?? {})) {
      if (!room()) break;
      passages.push({ heading: entry, component: `${kind}/${entry}`, text: [entry, wordsOf([value], left)].filter(Boolean).join('\n') });
    }
  }
  return passages;
}
