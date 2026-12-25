/**
 * The requirements each route of a contract is for (DSI-1): written into the file (`withRequirements`), as
 * `x-requirements: ["1.2", "2.1"]` in the first field of the route's operation, where only these lines are added and
 * every other byte of the file stays; and held against the requirements the spec has (`strangeRequirements`).
 *
 * Pure: no Node imports, no `@nexgile/*` imports (see `package-boundary.test.ts`).
 */
import type { ContractTexts } from './refs.ts';
import { contractResolver } from './refs.ts';
import { field, listOf, objectOf, readContract, type ContractProblem, type ContractSource, type JsonObject } from './source.ts';
import { contractOutline, requirementEntries, requirementsOf, routePlaces } from './view.ts';

/** The most requirements of one contract that are named as unknown. */
const MAX_STRANGE = 100;

/**
 * The requirements the routes of this file name and the spec does not have, each at its line: a number somebody
 * mistyped, or one whose requirement was moved or deleted. `known` holds the ids of the spec's criteria (`1.2`) and of
 * its requirements (`1`); empty, the spec has none to hold them against, and nothing is said. A route that another
 * file describes is that file's.
 */
export function strangeRequirements(path: string, source: ContractSource, known: ReadonlySet<string>, others: ContractTexts = new Map()): ContractProblem[] {
  if (known.size === 0 || !source.root || !source.format) return [];
  const problems: ContractProblem[] = [];
  const said = new Set<string>();
  for (const [route, { holder, key }] of routePlaces(contractResolver(path, source, others))) {
    const operation = objectOf((holder as JsonObject)[key]);
    if (!operation) continue;
    const list = listOf(field(operation, 'x-requirements'));
    for (const { id, index } of requirementEntries(operation)) {
      if (known.has(id)) continue;
      const line = list && index !== null ? source.lineAt(list, index) : source.lineAt(operation, 'x-requirements');
      // two routes can share one mapping (an alias): it is written once, and said once
      if (said.has(`${line} ${id}`)) continue;
      said.add(`${line} ${id}`);
      if (problems.length >= MAX_STRANGE) return problems;
      problems.push({ code: 'CONTRACT_REQUIREMENT_UNKNOWN', severity: 'warning', line, message: `"${id}" is no requirement of this spec, and "${route}" says it is for it.`, values: { id, route } });
    }
  }
  return problems;
}

export interface RequirementsWritten {
  text: string;
  /** Routes that got their line. */
  written: string[];
  /** Routes that named these requirements already. */
  kept: string[];
  /** Routes the file does not have. */
  unknown: string[];
  /** Routes whose place in the file takes no line of its own: an alias, a merged mapping, a reference to another file. */
  skipped: string[];
}

/** `text` with the requirements `wanted` names for each route (`GET /orders/{id}`, `sends orders.created`). */
export function withRequirements(path: string, text: string, wanted: ReadonlyMap<string, readonly string[]>, others: ContractTexts = new Map()): RequirementsWritten {
  const source = readContract(text);
  const outline = contractOutline(path, source, others);
  const out: RequirementsWritten = { text, written: [], kept: [], unknown: [], skipped: [] };
  const known = new Map((outline?.routes ?? []).map((route) => [route.id, route.requirements]));
  const places = source.root ? routePlaces(contractResolver(path, source, others)) : new Map<string, { holder: object; key: string }>();
  const edits: Array<{ route: string; offset: number; insert: string }> = [];
  const used = new Set<number>();
  for (const [route, requirements] of wanted) {
    const has = known.get(route);
    if (!has) {
      out.unknown.push(route);
      continue;
    }
    if (requirements.every((r) => has.includes(r))) {
      out.kept.push(route);
      continue;
    }
    const place = places.get(route);
    const operation = place ? objectOf((place.holder as Record<string, unknown>)[place.key]) : null;
    const offset = place ? source.offsetAt(place.holder, place.key) : null;
    // a route that names other requirements already is the file's own word
    const insert = operation === null || offset === null || has.length > 0 || used.has(offset) || requirementsOf(operation).length > 0 ? null : insertAt(text, offset, requirements, Object.keys(operation).length === 0);
    if (!insert) {
      out.skipped.push(route);
      continue;
    }
    used.add(insert.offset);
    edits.push({ route, ...insert });
  }
  const apply = (some: typeof edits) => [...some].sort((a, b) => b.offset - a.offset).reduce((all, edit) => all.slice(0, edit.offset) + edit.insert + all.slice(edit.offset), text);
  // read again: a line that did not become the route's own (an anchor on it, a mapping merged from elsewhere) is not written
  const good = (some: typeof edits): boolean => {
    const again = contractOutline(path, readContract(apply(some)), others);
    if (!again || !outline || again.routes.length !== outline.routes.length) return false;
    const added = new Map(some.map((edit) => [edit.route, wanted.get(edit.route)!]));
    return again.routes.every((route, i) => {
      const before = outline.routes[i]!;
      const now = added.get(route.id) ?? before.requirements;
      return route.id === before.id && route.requirements.length === now.length && now.every((r) => route.requirements.includes(r));
    });
  };
  let kept = edits;
  if (edits.length > 0 && !good(edits)) kept = edits.filter((edit) => good([edit]));
  if (kept.length > 0 && kept.length < edits.length && !good(kept)) kept = [];
  for (const edit of edits) (kept.includes(edit) ? out.written : out.skipped).push(edit.route);
  if (kept.length > 0) out.text = apply(kept);
  return out;
}

/** The text to add at the start of the mapping at `offset`: a line of its own in block style, a field after a `{`. */
function insertAt(text: string, offset: number, requirements: readonly string[], empty: boolean): { offset: number; insert: string } | null {
  const list = `[${requirements.map((r) => JSON.stringify(r)).join(', ')}]`;
  const lineEnd = text.includes('\r\n') ? '\r\n' : '\n';
  if (text[offset] === '{') {
    const field = `"x-requirements": ${list}${empty ? '' : ','}`;
    const indent = /^\r?\n([ \t]*)(?=\S)/.exec(text.slice(offset + 1, offset + 400));
    return { offset: offset + 1, insert: indent && !empty ? `${lineEnd}${indent[1]}${field}` : empty ? field : `${field} ` };
  }
  const start = text.lastIndexOf('\n', offset - 1) + 1;
  const indent = text.slice(start, offset);
  return /^ +$/.test(indent) ? { offset, insert: `x-requirements: ${list}${lineEnd}${indent}` } : null;
}
