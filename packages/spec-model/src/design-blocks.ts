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
 * DSI-3 adds the ```integration fence: one sheet for a system of somebody else that ours calls or is called by (a
 * payment provider, a partner's interface), often without documentation of its own. Its keys are fixed, so that what
 * nobody has asked yet shows as a question (`integrationMissing`) instead of being found out in production:
 *
 * ```integration
 * name: Cardway
 * purpose: Takes the card payments.
 * owner: Payments team
 * contact: Partner support
 * contract: https://docs.cardway.test/v2
 * sign_in: An API key for each environment
 * limits:
 *   - 100 calls a minute
 * when_down: The order waits and we try again for an hour.
 * found:
 *   - date: 2026-12-20
 *     note: A refund shows after two minutes.
 * ```
 *
 * A component of ours names it in `depends_on` like any other. The sheet says the kind of sign-in, never a key: a block
 * that holds something like a credential is not read where the caller can check for one (`options.secrets`), and the
 * contact is a role, not a person's address or number.
 *
 * MAP-1: a component can also say what it is on the map of the system (docs/specs/design-documents.md#the-map-of-the-system):
 *
 * ```component
 * name: CheckoutService
 * title: Checkout service
 * kind: service
 * responsibility: Basket, prices and orders
 * code: services/checkout
 * depends_on:
 *   - OrdersDb
 *   - PaymentGateway: takes the money
 * ```
 *
 * `title` is the name people use, with spaces; `kind` makes it a part that runs (`PART_KINDS`), without it the component is a
 * piece (in the overview, a service: a piece that several parts share says `kind: piece` there); `part_of` names the part a piece belongs to; `code` the folders and files it is in; and an entry of `depends_on`
 * may say in a word or two what for. All of them may be left out, and a block without them reads as before.
 *
 * DGN-1: `concluded_from` lists the places that made an agent conclude that there is such a part, where no build file says it
 * (`db/jobs.sql:12`). A part that has it is a conclusion until somebody confirms it, which takes the key away.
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

export const DESIGN_BLOCK_KINDS = ['component', 'model', 'integration'] as const;
export type DesignBlockKind = (typeof DESIGN_BLOCK_KINDS)[number];

export const DESIGN_BLOCK_LIMITS = {
  /** Characters of one block's text; a longer block is not read (`tooLarge`). */
  sourceChars: 20_000,
  /** Characters of a component's or model's name (a mention's reference holds at most 64). */
  nameChars: 64,
  /** Characters of one text value (responsibility, owner, an interface, a field's type or note). */
  textChars: 2_000,
  /** Entries of one list (interfaces, depends on, limits, personal data, what was found out). */
  listItems: 100,
  /** Fields of one model. */
  fields: 200,
  /** Characters of a component's `title` and `part_of` (MAP-1). */
  titleChars: 80,
  /** Characters of the words that say what a component depends on another for (MAP-1). */
  wordChars: 80,
  /** Characters of an integration's `sign_in`: the kind of sign-in, one short line. */
  signInChars: 200,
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

/** MAP-1: what a part of the system is: somebody who uses it, what runs by itself, keeps data, or belongs to others; or a piece of a part. */
export const PART_KINDS = ['person', 'application', 'service', 'job', 'store', 'outside', 'piece'] as const;
export type PartKind = (typeof PART_KINDS)[number];

export interface ComponentBlock {
  kind: 'component';
  name: string;
  responsibility: string | null;
  interfaces: string[];
  /** The names it depends on, also those that say what for (`dependsFor`). */
  dependsOn: string[];
  owner: string | null;
  // MAP-1: only there when the block says them, so that a block without them is stored and read as it was
  /** The name people use, with spaces. */
  title?: string;
  /** What it is as a part that runs; not there for a piece. */
  part?: PartKind;
  /** The part it belongs to, by name or title. */
  partOf?: string;
  /** The folders and files it is in: a path of the document's repository, or `owner/name//path`. */
  code?: string[];
  /** What it depends on some of `dependsOn` for. */
  dependsFor?: Array<{ on: string; word: string }>;
  /** DGN-1: the places an agent concluded the part from; not there once somebody confirmed it, nor for a part that the code shows. */
  concludedFrom?: string[];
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

/** Something the team found out by trying the outside system, and when: such a fact grows old. */
export interface IntegrationFinding {
  /** The day, `YYYY-MM-DD`. */
  date: string;
  note: string;
}

/** DSI-3: the sheet of an outside system. */
export interface IntegrationBlock {
  kind: 'integration';
  name: string;
  /** What we use it for. */
  purpose: string | null;
  /** Who looks after it on our side. */
  owner: string | null;
  /** Whom to ask on their side: a role. */
  contact: string | null;
  /** Its contract or description: an address, or where it is kept. */
  contract: string | null;
  /** The kind of sign-in, never a secret. */
  signIn: string | null;
  testSystem: string | null;
  testData: string | null;
  limits: string[];
  /** What we send of personal data. */
  personalData: string[];
  whenSlow: string | null;
  whenWrong: string | null;
  whenDown: string | null;
  costs: string | null;
  contractEnd: string | null;
  found: IntegrationFinding[];
}

export type DesignBlock = ComponentBlock | ModelBlock | IntegrationBlock;

/** The keys of an integration every sheet should answer, in the order they are asked (`found` comes with time). */
export const INTEGRATION_QUESTIONS = [
  'purpose',
  'owner',
  'contact',
  'contract',
  'sign_in',
  'test_system',
  'test_data',
  'limits',
  'personal_data',
  'when_slow',
  'when_wrong',
  'when_down',
  'costs',
  'contract_end',
] as const;
export type IntegrationQuestion = (typeof INTEGRATION_QUESTIONS)[number];

/** The questions an integration's sheet does not answer yet, in their order. */
export function integrationMissing(block: Omit<IntegrationBlock, 'kind' | 'name'>): IntegrationQuestion[] {
  const answers: Record<IntegrationQuestion, string | null | readonly string[]> = {
    purpose: block.purpose,
    owner: block.owner,
    contact: block.contact,
    contract: block.contract,
    sign_in: block.signIn,
    test_system: block.testSystem,
    test_data: block.testData,
    limits: block.limits,
    personal_data: block.personalData,
    when_slow: block.whenSlow,
    when_wrong: block.whenWrong,
    when_down: block.whenDown,
    costs: block.costs,
    contract_end: block.contractEnd,
  };
  return INTEGRATION_QUESTIONS.filter((key) => !answers[key]?.length);
}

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
  /** MAP-1: a component's `kind` that is not one of `PART_KINDS`. */
  'partKind',
  /** An alias (`*x`): not allowed. */
  'alias',
  /** A block over `DESIGN_BLOCK_LIMITS.sourceChars`: not read. */
  'tooLarge',
  /** An entry of an integration's `found` that is not a mapping of `date` and `note` (`index`). */
  'findingNotMapping',
  /** An entry of `found` without `date` or `note` (`field`, `index`). */
  'findingIncomplete',
  /** A `date` of `found` that is not a day written `YYYY-MM-DD` (`index`). */
  'findingDate',
  /** An integration's `contact` with an e-mail address or a telephone number: it names a role. */
  'contactPrivate',
  /** An integration with something that looks like a credential (`message`: what it looks like, never the value). */
  'secret',
] as const;
export type DesignBlockErrorCode = (typeof DESIGN_BLOCK_ERROR_CODES)[number];

export interface DesignBlockError {
  code: DesignBlockErrorCode;
  /** The line of the block's text it is on, from 1; null when it is about the whole block. */
  line: number | null;
  field?: string;
  /** The place of a model's field or of an entry of `found`, from 1. */
  index?: number;
  /** The YAML parser's words (`yaml`), or what the text looks like (`secret`). */
  message?: string;
  /** `tooLong`: how long it may be, where that is not `DESIGN_BLOCK_LIMITS.textChars`. */
  max?: number;
}

export type DesignBlockParse =
  | { ok: true; block: DesignBlock }
  /** `name`: the block's name when it could be read, so a card can still say which block is wrong. */
  | { ok: false; kind: DesignBlockKind; name: string | null; errors: DesignBlockError[] };

/** The block kind a fence's info string names (its first word, any case), or null for any other fence. */
export function designBlockKindOf(info: string | null | undefined): DesignBlockKind | null {
  const word = String(info ?? '').trim().split(/\s+/)[0]?.toLowerCase();
  return DESIGN_BLOCK_KINDS.find((kind) => kind === word) ?? null;
}

const KEYS: Record<DesignBlockKind, readonly string[]> = {
  component: ['name', 'title', 'kind', 'part_of', 'responsibility', 'interfaces', 'depends_on', 'owner', 'code', 'concluded_from'],
  model: ['name', 'fields'],
  integration: ['name', ...INTEGRATION_QUESTIONS, 'found'],
};
const FIELD_KEYS = ['name', 'type', 'note'] as const;
const FINDING_KEYS = ['date', 'note'] as const;

/** An e-mail address, or a telephone number (nine digits or more, with the signs people write between them). */
const PRIVATE_CONTACT = /(?<![^\s@])[^\s@]+@[^\s@]+\.[^\s@]+|\+?\d(?:[ ()/.-]{0,2}\d){8,}/u;

/** A real day written `YYYY-MM-DD`. */
function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const at = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(value);
}

/** What looks like a credential in a text, as `findSecretsInContent` of `@nexgile/shared` finds it. */
export interface DesignBlockSecretHit {
  line?: number | null;
  label: string;
}

export interface ParseDesignBlockOptions {
  /**
   * The caller's credential check (it lives in `@nexgile/shared`, which this package may not import). Used for an
   * integration, whose sheet speaks of signing in: one that holds a credential is not read.
   */
  secrets?: (text: string) => readonly DesignBlockSecretHit[];
}

/** The value of a scalar as text: a string as written, a number or boolean as YAML wrote it; null for null or a non-scalar. */
function scalarText(node: unknown): string | null {
  if (!isScalar(node) || node.value === null || node.value === undefined) return null;
  if (typeof node.value === 'string') return node.value;
  if (typeof node.value === 'number' || typeof node.value === 'boolean' || typeof node.value === 'bigint') return node.source !== undefined ? String(node.source) : String(node.value);
  return null;
}

/** Reads one block's text (see the file comment). */
export function parseDesignBlock(kind: DesignBlockKind, source: string, options: ParseDesignBlockOptions = {}): DesignBlockParse {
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

  const text = (field: string, required = false, max: number = DESIGN_BLOCK_LIMITS.textChars): string | null => {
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
    if (trimmed.length > max) {
      errors.push({ code: 'tooLong', line: lineOf(pair.value as YamlNode), field, ...(max === DESIGN_BLOCK_LIMITS.textChars ? {} : { max }) });
      return null;
    }
    return trimmed === '' ? null : trimmed;
  };

  /** `words`: takes `- Name: what for` too, one name with a few words, and keeps the words there. */
  const list = (field: string, words?: Array<{ on: string; word: string }>): string[] => {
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
      let value = scalarText(item);
      let word: string | null = null;
      if (words && isMap(item) && item.items.length === 1 && noAlias(item.items[0]!.value)) {
        value = scalarText(item.items[0]!.key);
        word = item.items[0]!.value === null ? '' : scalarText(item.items[0]!.value);
        // `- Ledger:` with nothing after it is the name alone
        if (word === null && isScalar(item.items[0]!.value) && item.items[0]!.value.value === null) word = '';
        if (word === null) value = null;
      }
      if (value === null) {
        errors.push({ code: 'notText', line: lineOf(item as YamlNode), field });
        continue;
      }
      if (word !== null && word.trim().length > DESIGN_BLOCK_LIMITS.wordChars) {
        errors.push({ code: 'tooLong', line: lineOf(item as YamlNode), field, max: DESIGN_BLOCK_LIMITS.wordChars });
        continue;
      }
      if (value.trim().length > DESIGN_BLOCK_LIMITS.textChars) {
        errors.push({ code: 'tooLong', line: lineOf(item as YamlNode), field });
        continue;
      }
      if (!value.trim()) continue;
      out.push(value.trim());
      if (words && word?.trim()) words.push({ on: value.trim(), word: word.trim() });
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
    const dependsFor: Array<{ on: string; word: string }> = [];
    const dependsOn = list('depends_on', dependsFor);
    const owner = text('owner');
    const title = text('title', false, DESIGN_BLOCK_LIMITS.titleChars);
    const said = text('kind');
    const part = PART_KINDS.find((k) => k === said?.toLowerCase());
    if (said !== null && part === undefined) errors.push({ code: 'partKind', line: lineOf(pairs.get('kind')?.value as YamlNode), field: 'kind' });
    const partOf = text('part_of', false, DESIGN_BLOCK_LIMITS.titleChars);
    const code = list('code');
    const concludedFrom = list('concluded_from');
    block = {
      kind,
      name: name ?? '',
      responsibility,
      interfaces,
      dependsOn,
      owner,
      ...(title !== null ? { title } : {}),
      ...(part ? { part } : {}),
      ...(partOf !== null ? { partOf } : {}),
      ...(code.length > 0 ? { code } : {}),
      ...(dependsFor.length > 0 ? { dependsFor } : {}),
      ...(concludedFrom.length > 0 ? { concludedFrom } : {}),
    };
  } else if (kind === 'integration') {
    const contact = text('contact');
    if (contact !== null && PRIVATE_CONTACT.test(contact)) errors.push({ code: 'contactPrivate', line: lineOf(pairs.get('contact')?.value as YamlNode), field: 'contact' });
    block = {
      kind,
      name: name ?? '',
      purpose: text('purpose'),
      owner: text('owner'),
      contact,
      contract: text('contract'),
      signIn: text('sign_in', false, DESIGN_BLOCK_LIMITS.signInChars),
      testSystem: text('test_system'),
      testData: text('test_data'),
      limits: list('limits'),
      personalData: list('personal_data'),
      whenSlow: text('when_slow'),
      whenWrong: text('when_wrong'),
      whenDown: text('when_down'),
      costs: text('costs'),
      contractEnd: text('contract_end'),
      found: findings(pairs.get('found'), errors, lineOf, noAlias),
    };
    // one value that looks like two kinds of credential is one thing to take out: its line is said once
    const said = new Set<number | null>();
    for (const hit of options.secrets?.(source) ?? []) {
      const line = hit.line ?? null;
      if (said.has(line)) continue;
      said.add(line);
      errors.push({ code: 'secret', line, message: hit.label });
    }
  } else {
    block = { kind, name: name ?? '', fields: modelFields(pairs.get('fields'), errors, lineOf, noAlias) };
  }
  // in the order of the lines, as one reads the block; what has no line first
  if (errors.length > 0) return { ok: false, kind, name: nameOk ? name : null, errors: errors.sort((a, b) => (a.line ?? 0) - (b.line ?? 0)) };
  return { ok: true, block };
}

type LineOf = (node: YamlNode | null | undefined) => number | null;

interface Entry<K extends string> {
  /** Its place, from 1. */
  index: number;
  line: number | null;
  values: Partial<Record<K, string>>;
  lines: Partial<Record<K, number | null>>;
}

/**
 * The entries of a list of mappings (a model's `fields`, an integration's `found`): each entry's texts by key, its line
 * and its place, one after the other, so that what the caller finds wrong with an entry comes before the next one. An
 * entry that is not a mapping, a key it does not have and a value that is not text are errors.
 */
function* entries<K extends string>(
  field: string,
  keys: readonly K[],
  max: number,
  notMapping: DesignBlockErrorCode,
  pair: Pair | undefined,
  errors: DesignBlockError[],
  lineOf: LineOf,
  noAlias: (node: unknown) => boolean,
): Generator<Entry<K>> {
  if (!pair || !noAlias(pair.value) || (isScalar(pair.value) && pair.value.value === null)) return;
  if (!isSeq(pair.value)) {
    errors.push({ code: 'notList', line: lineOf(pair.value as YamlNode), field });
    return;
  }
  if (pair.value.items.length > max) {
    errors.push({ code: 'tooMany', line: lineOf(pair.value as YamlNode), field });
    return;
  }
  for (const [i, item] of pair.value.items.entries()) {
    const index = i + 1;
    if (!noAlias(item)) continue;
    if (!isMap(item)) {
      errors.push({ code: notMapping, line: lineOf(item as YamlNode), index });
      continue;
    }
    const values: Partial<Record<K, string>> = {};
    const lines: Partial<Record<K, number | null>> = {};
    for (const p of item.items) {
      const key = scalarText(p.key);
      if (key === null || !(keys as readonly string[]).includes(key)) {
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
      if (!value.trim()) continue;
      values[key as K] = value.trim();
      lines[key as K] = lineOf(p.value as YamlNode);
    }
    yield { index, line: lineOf(item as YamlNode), values, lines };
  }
}

function modelFields(pair: Pair | undefined, errors: DesignBlockError[], lineOf: LineOf, noAlias: (node: unknown) => boolean): ModelField[] {
  const out: ModelField[] = [];
  const seen = new Set<string>();
  for (const { index, line, values } of entries('fields', FIELD_KEYS, DESIGN_BLOCK_LIMITS.fields, 'fieldNotMapping', pair, errors, lineOf, noAlias)) {
    if (!values.name) {
      errors.push({ code: 'fieldIncomplete', line, field: 'name', index });
      continue;
    }
    const key = values.name.toLowerCase();
    if (seen.has(key)) {
      errors.push({ code: 'fieldTwice', line, index });
      continue;
    }
    seen.add(key);
    if (!values.type) {
      errors.push({ code: 'fieldIncomplete', line, field: 'type', index });
      continue;
    }
    out.push({ name: values.name, type: values.type, note: values.note ?? null });
  }
  return out;
}

/** What was found out by trying, newest first: a later try counts more. */
function findings(pair: Pair | undefined, errors: DesignBlockError[], lineOf: LineOf, noAlias: (node: unknown) => boolean): IntegrationFinding[] {
  const out: IntegrationFinding[] = [];
  for (const { index, line, values, lines } of entries('found', FINDING_KEYS, DESIGN_BLOCK_LIMITS.listItems, 'findingNotMapping', pair, errors, lineOf, noAlias)) {
    const missing = FINDING_KEYS.find((key) => !values[key]);
    if (missing) errors.push({ code: 'findingIncomplete', line, field: missing, index });
    else if (!isDay(values.date!)) errors.push({ code: 'findingDate', line: lines.date ?? line, index });
    else out.push({ date: values.date!, note: values.note! });
  }
  return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

/** A ```component, ```model or ```integration fence of a document. */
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
 * The ```component, ```model and ```integration fences of a Markdown document, in order: CommonMark fences (three or more backticks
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
      const m = /^ {0,3}(`{3,}(?!`)|~{3,}(?!~))(.*)$/.exec(line);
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
