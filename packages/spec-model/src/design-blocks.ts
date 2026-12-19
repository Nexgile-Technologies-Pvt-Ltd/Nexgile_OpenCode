/**
 * DOC-3: the structured blocks of design documents. A ```component fence describes one component (its name,
 * responsibility, interfaces, what it depends on and its owner) and a ```model fence one data model (its name and its
 * fields with their types and notes), in YAML inside the fence:
 *
 * ```component
 * name: BillingService
 * responsibility: Makes and sends the invoices.
 * interfaces:
 *   - POST /invoices
 *   - invoice.sent event
 * depends_on:
 *   - Ledger
 * owner: Payments team
 * ```
 *
 * ```model
 * name: Invoice
 * fields:
 *   - name: id
 *     type: uuid
 *   - name: total
 *     type: decimal(12,2)
 *     note: Tax included.
 * ```
 *
 * `parseDesignBlock` reads one block and says what is wrong with it, by code (the editor shows the error under the
 * card, as it does a Mermaid error) with the line of the block it is on. The fence's text is never changed: a block
 * with an error is stored exactly as typed. `designBlocksOfMarkdown` finds the blocks of a document (outside other
 * fences and front matter), which the service indexes into the project's component registry: one name per project
 * (compared without case), a second block with the same name is a warning on both, never refused.
 *
 * The YAML is read as YAML 1.2's core schema, with no aliases (an alias could expand without bound), and only these
 * keys: anything else is an error, so a typo (`depends-on`) is caught rather than lost.
 */
import { isAlias, isMap, isScalar, isSeq, LineCounter, parseDocument, type Node as YamlNode, type Pair } from 'yaml';

export const DESIGN_BLOCK_KINDS = ['component', 'model'] as const;
export type DesignBlockKind = (typeof DESIGN_BLOCK_KINDS)[number];

export const DESIGN_BLOCK_LIMITS = {
  /** Characters of one block's text; a longer block is not read (`tooLarge`). */
  sourceChars: 20_000,
  /** Characters of a component's or model's name (a mention's reference holds at most 64). */
  nameChars: 64,
  /** Characters of one text value (responsibility, owner, an interface, a field's type or note). */
  textChars: 2_000,
  /** Entries of one list (interfaces, depends on). */
  listItems: 100,
  /** Fields of one model. */
  fields: 200,
  /** Blocks of one document the registry indexes (the rest are still shown and checked in the editor). */
  blocksPerDocument: 200,
} as const;

/**
 * A component's or model's name: a letter, then letters, digits, `_`, `.` or `-` (so `#BillingService` reads as one
 * word in a sentence), at most 64 characters.
 */
export const DESIGN_BLOCK_NAME_PATTERN = /^\p{L}[\p{L}\p{N}_.-]{0,63}$/u;

/** The key two names are compared by: the same name in another case is the same component. */
export function designBlockNameKey(name: string): string {
  return name.normalize('NFC').toLowerCase();
}

export interface ComponentBlock {
  kind: 'component';
  name: string;
  responsibility: string | null;
  interfaces: string[];
  dependsOn: string[];
  owner: string | null;
}

export interface ModelField {
  name: string;
  type: string;
  note: string | null;
}

export interface ModelBlock {
  kind: 'model';
  name: string;
  fields: ModelField[];
}

export type DesignBlock = ComponentBlock | ModelBlock;

export const DESIGN_BLOCK_ERROR_CODES = [
  /** The block is not YAML (`message`: the parser's words). */
  'yaml',
  /** The block is empty. */
  'empty',
  /** The block is not a mapping of keys to values. */
  'notMapping',
  /** No `name`. */
  'nameMissing',
  /** A name that breaks `DESIGN_BLOCK_NAME_PATTERN`. */
  'nameRule',
  /** A key this kind of block does not have (`field`). */
  'unknownField',
  /** A value that must be text is not (`field`). */
  'notText',
  /** A value that must be a list is not (`field`). */
  'notList',
  /** A text over `DESIGN_BLOCK_LIMITS.textChars` (`field`). */
  'tooLong',
  /** A list over its limit (`field`). */
  'tooMany',
  /** A model's field without `name` or `type` (`field`: `name` or `type`; `index`: the field's place from 1). */
  'fieldIncomplete',
  /** A model's field that is not a mapping (`index`). */
  'fieldNotMapping',
  /** A model's field name given twice (`index`). */
  'fieldTwice',
  /** An alias (`*x`): not allowed. */
  'alias',
  /** A block over `DESIGN_BLOCK_LIMITS.sourceChars`: not read. */
  'tooLarge',
] as const;
export type DesignBlockErrorCode = (typeof DESIGN_BLOCK_ERROR_CODES)[number];

export interface DesignBlockError {
  code: DesignBlockErrorCode;
  /** The line of the block's text it is on, from 1; null when it is about the whole block. */
  line: number | null;
  field?: string;
  /** A model field's place, from 1. */
  index?: number;
  /** The YAML parser's words (`yaml` only). */
  message?: string;
}

export type DesignBlockParse =
  | { ok: true; block: DesignBlock }
  /** `name`: the block's name when it could be read, so a card can still say which block is wrong. */
  | { ok: false; kind: DesignBlockKind; name: string | null; errors: DesignBlockError[] };

/** The block kind a fence's info string names (its first word, any case), or null for any other fence. */
export function designBlockKindOf(info: string | null | undefined): DesignBlockKind | null {
  const word = String(info ?? '').trim().split(/\s+/)[0]?.toLowerCase();
  return word === 'component' || word === 'model' ? word : null;
}

const KEYS: Record<DesignBlockKind, readonly string[]> = {
  component: ['name', 'responsibility', 'interfaces', 'depends_on', 'owner'],
  model: ['name', 'fields'],
};
const FIELD_KEYS = ['name', 'type', 'note'] as const;

/** The value of a scalar as text: a string as written, a number or boolean as YAML wrote it; null for null or a non-scalar. */
function scalarText(node: unknown): string | null {
  if (!isScalar(node) || node.value === null || node.value === undefined) return null;
  if (typeof node.value === 'string') return node.value;
  if (typeof node.value === 'number' || typeof node.value === 'boolean' || typeof node.value === 'bigint') return node.source !== undefined ? String(node.source) : String(node.value);
  return null;
}

/** Reads one block's text (see the file comment). */
export function parseDesignBlock(kind: DesignBlockKind, source: string): DesignBlockParse {
  if (source.length > DESIGN_BLOCK_LIMITS.sourceChars) return { ok: false, kind, name: null, errors: [{ code: 'tooLarge', line: null }] };
  if (source.trim() === '') return { ok: false, kind, name: null, errors: [{ code: 'empty', line: null }] };
  const lines = new LineCounter();
  const doc = parseDocument(source, { lineCounter: lines, version: '1.2', schema: 'core', uniqueKeys: true, prettyErrors: false, strict: true });
  const lineOf = (node: { range?: readonly number[] | null } | null | undefined): number | null => (node?.range ? lines.linePos(node.range[0]!).line : null);
  if (doc.errors.length > 0) {
    const first = doc.errors[0]!;
    return { ok: false, kind, name: null, errors: [{ code: 'yaml', line: first.linePos?.[0]?.line ?? lines.linePos(first.pos[0]).line, message: first.message.split('\n')[0]!.slice(0, 300) }] };
  }
  const errors: DesignBlockError[] = [];
  let aliased = false;
  const noAlias = (node: unknown): boolean => {
    if (isAlias(node)) {
      if (!aliased) errors.push({ code: 'alias', line: lineOf(node as YamlNode) });
      aliased = true;
      return false;
    }
    return true;
  };
  const root = doc.contents;
  if (!isMap(root)) return { ok: false, kind, name: null, errors: [{ code: root === null ? 'empty' : 'notMapping', line: lineOf(root as YamlNode | null) }] };

  const pairs = new Map<string, Pair>();
  for (const pair of root.items) {
    const key = scalarText(pair.key);
    if (key === null || !KEYS[kind].includes(key)) {
      errors.push({ code: 'unknownField', line: lineOf(pair.key as YamlNode), field: (key ?? '?').slice(0, 64) });
      continue;
    }
    pairs.set(key, pair);
  }

  const text = (field: string, required = false): string | null => {
    const pair = pairs.get(field);
    if (!pair || !noAlias(pair.value)) {
      if (required && !pair) errors.push({ code: field === 'name' ? 'nameMissing' : 'notText', line: null, field });
      return null;
    }
    const value = scalarText(pair.value);
    if (value === null) {
      if (isScalar(pair.value) && pair.value.value === null) {
        if (required) errors.push({ code: field === 'name' ? 'nameMissing' : 'notText', line: lineOf(pair.key as YamlNode), field });
        return null;
      }
      errors.push({ code: 'notText', line: lineOf((pair.value as YamlNode) ?? (pair.key as YamlNode)), field });
      return null;
    }
    const trimmed = value.trim();
    if (trimmed.length > DESIGN_BLOCK_LIMITS.textChars) {
      errors.push({ code: 'tooLong', line: lineOf(pair.value as YamlNode), field });
      return null;
    }
    return trimmed === '' ? null : trimmed;
  };

  const list = (field: string): string[] => {
    const pair = pairs.get(field);
    if (!pair || !noAlias(pair.value)) return [];
    if (isScalar(pair.value) && pair.value.value === null) return [];
    // one value alone is a list of one
    if (isScalar(pair.value)) {
      const one = text(field);
      return one === null ? [] : [one];
    }
    if (!isSeq(pair.value)) {
      errors.push({ code: 'notList', line: lineOf(pair.value as YamlNode), field });
      return [];
    }
    if (pair.value.items.length > DESIGN_BLOCK_LIMITS.listItems) {
      errors.push({ code: 'tooMany', line: lineOf(pair.value as YamlNode), field });
      return [];
    }
    const out: string[] = [];
    for (const item of pair.value.items) {
      if (!noAlias(item)) continue;
      const value = scalarText(item);
      if (value === null) {
        errors.push({ code: 'notText', line: lineOf(item as YamlNode), field });
        continue;
      }
      if (value.trim().length > DESIGN_BLOCK_LIMITS.textChars) {
        errors.push({ code: 'tooLong', line: lineOf(item as YamlNode), field });
        continue;
      }
      if (value.trim()) out.push(value.trim());
    }
    return out;
  };

  // the name in NFC, so `Café` typed either way is one name (and one link)
  const name = text('name', true)?.normalize('NFC') ?? null;
  const nameOk = name !== null && DESIGN_BLOCK_NAME_PATTERN.test(name);
  if (name !== null && !nameOk) errors.push({ code: 'nameRule', line: lineOf(pairs.get('name')?.value as YamlNode), field: 'name' });

  let block: DesignBlock;
  if (kind === 'component') {
    const responsibility = text('responsibility');
    const interfaces = list('interfaces');
    const dependsOn = list('depends_on');
    const owner = text('owner');
    block = { kind, name: name ?? '', responsibility, interfaces, dependsOn, owner };
  } else {
    block = { kind, name: name ?? '', fields: modelFields(pairs.get('fields'), errors, lineOf, noAlias) };
  }
  if (errors.length > 0) return { ok: false, kind, name: nameOk ? name : null, errors };
  return { ok: true, block };
}

function modelFields(pair: Pair | undefined, errors: DesignBlockError[], lineOf: (node: YamlNode | null | undefined) => number | null, noAlias: (node: unknown) => boolean): ModelField[] {
  if (!pair || !noAlias(pair.value) || (isScalar(pair.value) && pair.value.value === null)) return [];
  if (!isSeq(pair.value)) {
    errors.push({ code: 'notList', line: lineOf(pair.value as YamlNode), field: 'fields' });
    return [];
  }
  if (pair.value.items.length > DESIGN_BLOCK_LIMITS.fields) {
    errors.push({ code: 'tooMany', line: lineOf(pair.value as YamlNode), field: 'fields' });
    return [];
  }
  const out: ModelField[] = [];
  const seen = new Set<string>();
  pair.value.items.forEach((item, i) => {
    const index = i + 1;
    if (!noAlias(item)) return;
    if (!isMap(item)) {
      errors.push({ code: 'fieldNotMapping', line: lineOf(item as YamlNode), index });
      return;
    }
    const values: Partial<Record<(typeof FIELD_KEYS)[number], string>> = {};
    for (const p of item.items) {
      const key = scalarText(p.key);
      if (key === null || !(FIELD_KEYS as readonly string[]).includes(key)) {
        errors.push({ code: 'unknownField', line: lineOf(p.key as YamlNode), field: (key ?? '?').slice(0, 64), index });
        continue;
      }
      if (!noAlias(p.value)) continue;
      if (isScalar(p.value) && p.value.value === null) continue;
      const value = scalarText(p.value);
      if (value === null) {
        errors.push({ code: 'notText', line: lineOf(p.value as YamlNode), field: key, index });
        continue;
      }
      if (value.trim().length > DESIGN_BLOCK_LIMITS.textChars) {
        errors.push({ code: 'tooLong', line: lineOf(p.value as YamlNode), field: key, index });
        continue;
      }
      if (value.trim()) values[key as (typeof FIELD_KEYS)[number]] = value.trim();
    }
    const line = lineOf(item as YamlNode);
    if (!values.name) return void errors.push({ code: 'fieldIncomplete', line, field: 'name', index });
    const key = values.name.toLowerCase();
    if (seen.has(key)) return void errors.push({ code: 'fieldTwice', line, index });
    seen.add(key);
    if (!values.type) return void errors.push({ code: 'fieldIncomplete', line, field: 'type', index });
    out.push({ name: values.name, type: values.type, note: values.note ?? null });
  });
  return out;
}

/** A ```component or ```model fence of a document. */
export interface DesignBlockFence {
  kind: DesignBlockKind;
  /** The fence's text, between its fences. */
  source: string;
  /** Its place among the document's design blocks, from 0. */
  index: number;
  /** The line of its opening fence in the document, from 1. */
  line: number;
}

/**
 * The ```component and ```model fences of a Markdown document, in order: CommonMark fences (three or more backticks
 * or tildes, indented at most three spaces, closed by a fence of the same character at least as long), outside front
 * matter. A fence never closed runs to the end, as CommonMark reads it.
 */
export function designBlocksOfMarkdown(markdown: string): DesignBlockFence[] {
  const lines = markdown.split(/\r?\n/);
  const out: DesignBlockFence[] = [];
  let start = 0;
  if (lines[0]?.replace(/^\uFEFF/, '') === '---') {
    const end = lines.findIndex((l, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(l));
    if (end > 0) start = end + 1;
  }
  let open: { char: string; length: number; kind: DesignBlockKind | null; from: number; line: number } | null = null;
  for (let i = start; i < lines.length; i++) {
    const line = lines[i]!;
    if (open === null) {
      const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (!m) continue;
      const fence = m[1]!;
      // a backtick fence's info string has no backtick
      if (fence[0] === '`' && m[2]!.includes('`')) continue;
      open = { char: fence[0]!, length: fence.length, kind: designBlockKindOf(m[2]), from: i + 1, line: i + 1 };
      continue;
    }
    const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
    if (close && close[1]![0] === open.char && close[1]!.length >= open.length) {
      if (open.kind) out.push({ kind: open.kind, source: lines.slice(open.from, i).join('\n'), index: out.length, line: open.line });
      open = null;
    }
  }
  if (open?.kind) out.push({ kind: open.kind, source: lines.slice(open.from).join('\n'), index: out.length, line: open.line });
  return out;
}
