/**
 * Two versions of an API contract compared (DSI-1): the changes that break a client (`rules.ts`), and a few notes.
 *
 * - A path is one route whatever its parameters are called, and a schema counts as what it means, not how it is
 *   written: `$ref`, `allOf`, `nullable` and `type: [x, "null"]` are followed and put together (`schema-shape.ts`).
 * - A change in a schema several routes use is one change with its routes, so a person answers for it once.
 * - A value that cannot be compared (`not`, `if`, an Avro schema) is a note when it changed, never a breaking change
 *   that may not be one.
 * - Circles of references end at the pair of schemas that was seen before; the whole work has a limit
 *   ({@link MAX_COMPARISONS}), past which the result says that it is not complete.
 */
import { contractResolver, refOf, type ContractResolver, type ContractTexts, type Resolved } from './refs.ts';
import { HTTP_METHODS, pathTemplate } from './routes.ts';
import type { BreakingRule, NoteRule } from './rules.ts';
import { schemaName, shapeOf, type SchemaParts, type Shape } from './schema-shape.ts';
import { field, listOf, objectOf, readContract, textOf, type ContractSource, type Json, type JsonObject } from './source.ts';

/** The most pairs of schemas one comparison looks at. */
export const MAX_COMPARISONS = 200_000;
/** The most changes one comparison lists (`omitted` counts the rest). */
export const MAX_CONTRACT_CHANGES = 500;
/** The routes named with a change (`routeCount` counts them all). */
export const MAX_CHANGE_ROUTES = 20;
/** The routes of `moreRoutes`, of all changes together. */
const MAX_MORE_ROUTES = 20_000;

export interface ContractChange {
  /** The same change of the same two files has the same id: what a given reason is kept under. */
  id: string;
  rule: BreakingRule | NoteRule;
  breaking: boolean;
  /** `GET /orders/{id}`, `receives orders.created`: where it is felt. */
  routes: string[];
  routeCount: number;
  /** What it is about: a part of the route, or a schema by its name when several routes may use it. */
  where: ChangePlace;
  /** The way from there to the value: `items[].price`; empty for the part itself. */
  trail: string;
  /** Both in English: `answer 200 · items[].price`, `Order.state`, `query state`. */
  place: string;
  /** In English. */
  message: string;
  /** For the web app's own words: a key of `specs.contracts.changes.*` and its values. */
  messageKey: ChangeKey;
  values: Record<string, string | number>;
  /** Lines in the two files; null for a place in another contract. */
  beforeLine: number | null;
  afterLine: number | null;
}

export interface ChangePlace {
  part: 'route' | 'access' | 'query' | 'path' | 'header' | 'cookie' | 'body' | 'answer' | 'answerHeader' | 'message' | 'messageHeaders' | 'schema';
  /** The parameter, header, message or schema. */
  name?: string;
  /** The status of an answer. */
  status?: string;
}

/** The place of a change in English. */
export function placeText(where: ChangePlace, trail: string): string {
  const name = where.name ?? '';
  if (where.part === 'schema') return trail === '' || trail.startsWith('[') ? `${name}${trail}` : `${name}.${trail}`;
  const base =
    where.part === 'answer' ? `answer ${where.status}` : where.part === 'answerHeader' ? `answer ${where.status} · header ${name}` : where.part === 'messageHeaders' ? `message ${name} · headers` : name === '' ? where.part : `${where.part} ${name}`;
  return trail === '' ? base : `${base} · ${trail}`;
}

export type ChangeKey =
  | 'routeRemoved'
  | 'messageRemoved'
  | 'statusRemoved'
  | 'contentTypeRemoved'
  | 'bodyRemoved'
  | 'fieldRemoved'
  | 'fieldRenamed'
  | 'headerRemoved'
  | 'fieldOptional'
  | 'typeChanged'
  | 'typeNull'
  | 'formatChanged'
  | 'styleChanged'
  | 'contentTypeChanged'
  | 'parameterRequired'
  | 'parameterNowRequired'
  | 'bodyRequired'
  | 'fieldRequired'
  | 'fieldNowRequired'
  | 'valuesRemoved'
  | 'valuesOnly'
  | 'narrowed'
  | 'typeNarrowed'
  | 'fieldRefused'
  | 'variantRemoved'
  | 'accessRequired'
  | 'accessChanged'
  | 'valuesAdded'
  | 'widened'
  | 'variantAdded'
  | 'inputIgnored'
  | 'notCompared';

const MESSAGES: Record<ChangeKey, string> = {
  routeRemoved: 'The route is gone.',
  messageRemoved: 'The message "{name}" is gone.',
  statusRemoved: 'The answer {status} is no longer given.',
  contentTypeRemoved: '{type} is no longer taken or given.',
  bodyRemoved: 'The answer no longer has a body.',
  fieldRemoved: 'The field "{name}" is gone.',
  fieldRenamed: 'The field "{name}" is now called "{to}".',
  headerRemoved: 'The header "{name}" is gone.',
  fieldOptional: 'The field "{name}" can be missing now.',
  typeChanged: 'The type was {before} and is now {after}.',
  typeNull: 'The value can be null now.',
  formatChanged: 'The format was {before} and is now {after}.',
  styleChanged: 'The value is written in another way: it was {before} and is now {after}.',
  contentTypeChanged: 'The format was {before} and is now {after}.',
  parameterRequired: 'The new parameter "{name}" must be sent.',
  parameterNowRequired: 'The parameter "{name}" must be sent now.',
  bodyRequired: 'A body must be sent now.',
  fieldRequired: 'The new field "{name}" must be sent.',
  fieldNowRequired: 'The field "{name}" must be sent now.',
  valuesRemoved: 'These values are no longer taken: {values}.',
  valuesOnly: 'Only these values are taken now: {values}.',
  narrowed: 'Fewer values are taken: {limit} was {before} and is now {after}.',
  typeNarrowed: 'The type {type} is no longer taken.',
  fieldRefused: 'The field "{name}" is no longer taken.',
  variantRemoved: 'One of the forms is no longer taken: {name}.',
  accessRequired: 'A client must sign in now: {after}.',
  accessChanged: 'The access was {before} and is now {after}.',
  valuesAdded: 'An answer can hold new values: {values}.',
  widened: 'An answer can hold more values: {limit} was {before} and is now {after}.',
  variantAdded: 'An answer can have a new form: {name}.',
  inputIgnored: '"{name}" is no longer read.',
  notCompared: 'This changed in a way that is not compared: {what}.',
};

/** The English sentence of a change. */
export function changeMessage(key: ChangeKey, values: Record<string, string | number>): string {
  return MESSAGES[key].replace(/\{(\w+)\}/g, (whole, name: string) => (Object.hasOwn(values, name) ? String(values[name]) : whole));
}

export type ComparisonFailure = 'before_unreadable' | 'after_unreadable' | 'other_format';

export type ContractComparison =
  | { ok: true; breaking: ContractChange[]; notes: ContractChange[]; /** Of all changes, also those left out of the two lists. */ counts: { breaking: number; notes: number }; omitted: number; /** False when the limit was reached: there may be more. */ complete: boolean; routes: { before: number; after: number; added: string[] }; /** All routes of a breaking change that names not all of them, by its id. */ moreRoutes: Record<string, string[]> }
  | { ok: false; failure: ComparisonFailure };

export interface ContractVersion {
  /** Its path among the project's contracts (`checkout/api/orders.openapi.yaml`). */
  path: string;
  text: string;
  /** The project's other contracts at that time. */
  others?: ContractTexts;
}

type Direction = 'in' | 'out';

interface Found {
  change: Omit<ContractChange, 'routes' | 'routeCount'>;
}
/** Changes found once and felt in every route that reaches them: a route's own part, or a schema with a name. */
interface Group {
  key: string;
  found: Found[];
  uses: Set<Group>;
  /** The pairs without a name looked at in it. */
  pairs: Set<string>;
}
interface Spot {
  group: Group;
  where: ChangePlace;
  /** `items[].price` under it. */
  trail: string;
  before: { holder: object | null; key?: string };
  after: { holder: object | null; key?: string };
}

const short = (text: string, max = 80) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const LISTED_VALUES = 8;
const listed = (values: readonly Json[]) => {
  const shown = values.slice(0, LISTED_VALUES).map((v) => short(typeof v === 'string' ? v : JSON.stringify(v), 40));
  return values.length > LISTED_VALUES ? `${shown.join(', ')} … (${values.length})` : shown.join(', ');
};
const typesText = (types: ReadonlySet<string> | null) => (types === null ? 'any' : [...types].sort((a, b) => (a === 'null' ? 1 : b === 'null' ? -1 : a.localeCompare(b))).join(' | ') || 'none');
const same = (a: Json | undefined, b: Json | undefined) => JSON.stringify(a) === JSON.stringify(b);

/** A short stable number of a text, for an id that would be too long. */
function hash(text: string): string {
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < text.length; i++) h = BigInt.asUintN(64, (h ^ BigInt(text.charCodeAt(i))) * 0x100000001b3n);
  return h.toString(16).padStart(16, '0');
}

/** Formats that a wider one takes in: `int32` fits where `int64` is meant. */
const WIDER: Record<string, string> = { int32: 'int64', float: 'double' };
/** Formats that say how a value is kept, not which values are taken: adding one where there was none takes nothing away. */
const LOOSE_FORMATS = new Set(['int64', 'float', 'double', 'byte', 'binary', 'base64']);
/** Formats a server usually checks, so that adding one takes fewer values. Others are only a hint for a reader. */
const CHECKED_FORMATS = new Set(['date', 'date-time', 'time', 'duration', 'email', 'idn-email', 'hostname', 'ipv4', 'ipv6', 'uri', 'uri-reference', 'uuid', 'int32', 'int64', 'float', 'double', 'byte', 'binary', 'base64']);

class Comparer {
  readonly changes = new Map<string, { change: Omit<ContractChange, 'routes' | 'routeCount'>; routes: string[] }>();
  complete = true;
  private readonly groups = new Map<string, Group>();

  constructor(
    readonly before: ContractResolver,
    readonly after: ContractResolver,
    /** What a trial shares with the comparison it belongs to, so that a circle ends and the limit holds for both. */
    private readonly shared = { count: 0, nextId: 1, ids: new WeakMap<object, number>(), fits: new Map<string, boolean>() },
  ) {}

  // ---- places and groups ----

  private idOf(value: Json): string {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    let id = this.shared.ids.get(value);
    if (id === undefined) this.shared.ids.set(value, (id = this.shared.nextId++));
    return `#${id}`;
  }

  private pairKey(before: SchemaParts, after: SchemaParts, direction: Direction): string {
    return `${direction} ${before.map((p) => this.idOf(p.schema)).join('+')} ${after.map((p) => this.idOf(p.schema)).join('+')}`;
  }

  /** What the references of a schema lead to: two places that refer to one schema are one pair. */
  private followed(parts: SchemaParts, resolver: ContractResolver): SchemaParts {
    return parts.map((part) => {
      const found = refOf(part.schema) === null ? null : resolver.resolve(part.schema, part.path);
      return found?.ok ? { schema: found.value, path: found.path } : part;
    });
  }

  private line(resolver: ContractResolver, at: Spot['before'] | undefined, path: string | null): number | null {
    if (!at?.holder || (path !== null && path !== resolver.path)) return null;
    return resolver.source.lineAt(at.holder, at.key);
  }

  say(spot: Spot, rule: BreakingRule | NoteRule, key: ChangeKey, values: Record<string, string | number> = {}, at: { before?: Spot['before']; after?: Spot['after'] } = {}): void {
    const breaking = rule !== 'answer-widened' && rule !== 'input-ignored' && rule !== 'not-compared';
    const place = placeText(spot.where, spot.trail);
    const text = `${rule} ${spot.group.key} ${place} ${key} ${String(values.name ?? values.status ?? values.type ?? values.limit ?? values.what ?? '')}`;
    const id = `${rule}:${hash(text)}`;
    if (spot.group.found.some((f) => f.change.id === id)) return;
    spot.group.found.push({
      change: {
        id,
        rule,
        breaking,
        where: spot.where,
        trail: spot.trail,
        place,
        message: changeMessage(key, values),
        messageKey: key,
        values,
        beforeLine: this.line(this.before, at.before ?? spot.before, null),
        afterLine: this.line(this.after, at.after ?? spot.after, null),
      },
    });
  }

  route(key: string): Group {
    return { key: `route ${key}`, found: [], uses: new Set(), pairs: new Set() };
  }

  /** Hands a route's changes over: its own, and those of every schema it reaches. */
  finish(route: string, group: Group): void {
    const seen = new Set<Group>();
    const waiting = [group];
    while (waiting.length > 0) {
      const next = waiting.pop()!;
      if (seen.has(next)) continue;
      seen.add(next);
      for (const { change } of next.found) {
        const known = this.changes.get(change.id);
        if (!known) this.changes.set(change.id, { change, routes: [route] });
        else if (!known.routes.includes(route)) known.routes.push(route);
      }
      waiting.push(...next.uses);
    }
  }

  // ---- schemas ----

  schemas(before: SchemaParts, after: SchemaParts, direction: Direction, spot: Spot): void {
    if (++this.shared.count > MAX_COMPARISONS) {
      this.complete = false;
      return;
    }
    const pair = this.pairKey(this.followed(before, this.before), this.followed(after, this.after), direction);
    const name = schemaName(before);
    if (name !== null) {
      // a schema with a name is compared once; every place that uses it takes its changes over
      const known = this.groups.get(pair);
      if (known) {
        spot.group.uses.add(known);
        return;
      }
      // one change of a schema that is taken and given is one change, not two
      const group: Group = { key: `schema ${refOf(before[0]!.schema)}`, found: [], uses: new Set(), pairs: new Set() };
      this.groups.set(pair, group);
      spot.group.uses.add(group);
      this.shapes(before, after, direction, { group, where: { part: 'schema', name: short(name) }, trail: '', before: spot.before, after: spot.after });
      return;
    }
    // a circle through schemas without a name (aliases cannot make one, a chain of references can)
    if (spot.group.pairs.has(pair)) return;
    spot.group.pairs.add(pair);
    this.shapes(before, after, direction, spot);
  }

  private shapes(beforeParts: SchemaParts, afterParts: SchemaParts, direction: Direction, spot: Spot): void {
    const b = shapeOf(beforeParts, this.before);
    const a = shapeOf(afterParts, this.after);
    // the checks say where a reference leads nowhere
    if (b.broken !== null || a.broken !== null) return;
    const here: Spot = { ...spot, before: b.holder ? { holder: b.holder } : spot.before, after: a.holder ? { holder: a.holder } : spot.after };
    if (b.variants || a.variants) {
      this.variants(beforeParts, b, afterParts, a, direction, here);
      return;
    }
    if (!this.types(b, a, direction, here)) return;
    this.values(b, a, direction, here);
    this.limits(b, a, direction, here);
    this.fields(b, a, direction, here);
    if (b.items || a.items) this.schemas(b.items ?? ANY, a.items ?? ANY, direction, { ...here, trail: `${here.trail}[]` });
    for (const what of new Set([...Object.keys(b.other), ...Object.keys(a.other)])) {
      if (!same(b.other[what], a.other[what])) this.say(here, 'not-compared', 'notCompared', { what });
    }
  }

  /** False when the types have nothing in common: nothing inside is worth comparing. */
  private types(b: Shape, a: Shape, direction: Direction, spot: Spot): boolean {
    const covers = (wide: ReadonlySet<string> | null, type: string) => wide === null || wide.has(type) || (type === 'integer' && wide.has('number'));
    const [from, to] = direction === 'in' ? [b.types, a.types] : [a.types, b.types];
    if (to === null || (from !== null && [...from].every((type) => covers(to, type)))) return true;
    const values = { before: typesText(b.types), after: typesText(a.types) };
    const lost = from === null ? null : [...from].filter((type) => !covers(to, type));
    const kept = from === null ? [] : [...from].filter((type) => type !== 'null' && covers(to, type));
    const at = { before: this.keyed(spot.before, 'type'), after: this.keyed(spot.after, 'type') };
    if (lost !== null && kept.length > 0) {
      const onlyNull = lost.length === 1 && lost[0] === 'null';
      if (direction === 'in') this.say(spot, 'input-narrowed', 'typeNarrowed', { type: lost.join(' | ') }, at);
      else this.say(spot, 'type-changed', onlyNull ? 'typeNull' : 'typeChanged', onlyNull ? {} : values, at);
      return true;
    }
    this.say(spot, 'type-changed', 'typeChanged', values, at);
    return false;
  }

  private keyed(at: Spot['before'], key: string): Spot['before'] {
    const holder = objectOf(at.holder);
    return holder && Object.hasOwn(holder, key) ? { holder, key } : at;
  }

  private values(b: Shape, a: Shape, direction: Direction, spot: Spot): void {
    if (direction === 'in') {
      if (a.values === null) return;
      const at = { before: this.keyed(spot.before, 'enum'), after: this.keyed(spot.after, 'enum') };
      if (b.values === null) {
        // a list of both truth values says no more than the type
        if (a.values.length === 2 && a.values.every((v) => typeof v === 'boolean')) return;
        this.say(spot, 'input-narrowed', 'valuesOnly', { values: listed(a.values) }, at);
        return;
      }
      const lost = b.values.filter((v) => !a.values!.some((w) => same(v, w)));
      if (lost.length > 0) this.say(spot, 'input-narrowed', 'valuesRemoved', { values: listed(lost) }, at);
      return;
    }
    if (b.values === null) return;
    const at = { before: this.keyed(spot.before, 'enum'), after: this.keyed(spot.after, 'enum') };
    if (a.values === null) {
      this.say(spot, 'answer-widened', 'widened', { limit: 'enum', before: listed(b.values), after: typesText(a.types) }, at);
      return;
    }
    const added = a.values.filter((v) => !b.values!.some((w) => same(v, w)));
    if (added.length > 0) this.say(spot, 'answer-widened', 'valuesAdded', { values: listed(added) }, at);
  }

  private limits(b: Shape, a: Shape, direction: Direction, spot: Spot): void {
    const rule = direction === 'in' ? 'input-narrowed' : 'answer-widened';
    const key = direction === 'in' ? 'narrowed' : 'widened';
    // for an answer the two change places: what is tighter for a sender is wider for a reader the other way round
    const [from, to] = direction === 'in' ? [b, a] : [a, b];
    const say = (limit: string, before: string | number | null, after: string | number | null) => {
      this.say(spot, rule, key, { limit, before: short(String(before ?? 'none')), after: short(String(after ?? 'none')) }, { before: this.keyed(spot.before, limit), after: this.keyed(spot.after, limit) });
    };
    // a list of values says more than a limit beside it
    if (!(from.values !== null)) {
      const low = (s: Shape) => (s.bounds.min === null ? null : `${s.bounds.minOpen ? '> ' : ''}${s.bounds.min}`);
      const high = (s: Shape) => (s.bounds.max === null ? null : `${s.bounds.maxOpen ? '< ' : ''}${s.bounds.max}`);
      if (to.bounds.min !== null && (from.bounds.min === null || to.bounds.min > from.bounds.min || (to.bounds.min === from.bounds.min && to.bounds.minOpen && !from.bounds.minOpen))) say('minimum', low(b), low(a));
      if (to.bounds.max !== null && (from.bounds.max === null || to.bounds.max < from.bounds.max || (to.bounds.max === from.bounds.max && to.bounds.maxOpen && !from.bounds.maxOpen))) say('maximum', high(b), high(a));
      for (const limit of ['minLength', 'minItems'] as const) if ((to.bounds[limit] ?? 0) > (from.bounds[limit] ?? 0)) say(limit, b.bounds[limit], a.bounds[limit]);
      for (const limit of ['maxLength', 'maxItems'] as const) if (to.bounds[limit] !== null && (from.bounds[limit] === null || to.bounds[limit]! < from.bounds[limit]!)) say(limit, b.bounds[limit], a.bounds[limit]);
      if (to.bounds.unique && !from.bounds.unique) say('uniqueItems', String(b.bounds.unique), String(a.bounds.unique));
      const step = to.bounds.multipleOf;
      if (step !== null && step > 0 && (from.bounds.multipleOf === null || Math.abs(from.bounds.multipleOf / step - Math.round(from.bounds.multipleOf / step)) > 1e-9)) say('multipleOf', b.bounds.multipleOf, a.bounds.multipleOf);
      if (to.pattern !== null && to.pattern !== from.pattern) say('pattern', b.pattern, a.pattern);
    }
    if (b.format === a.format) return;
    if (b.format !== null && a.format !== null) {
      if (from.format !== null && WIDER[from.format] === to.format) return;
      if (to.format !== null && WIDER[to.format] === from.format) {
        say('format', b.format, a.format);
        return;
      }
      if (CHECKED_FORMATS.has(b.format) && CHECKED_FORMATS.has(a.format)) {
        this.say(spot, 'type-changed', 'formatChanged', { before: b.format, after: a.format }, { before: this.keyed(spot.before, 'format'), after: this.keyed(spot.after, 'format') });
        return;
      }
    }
    if (to.format !== null && CHECKED_FORMATS.has(to.format) && !(from.format === null && LOOSE_FORMATS.has(to.format)) && from.values === null) say('format', b.format, a.format);
  }

  private fields(b: Shape, a: Shape, direction: Direction, spot: Spot): void {
    const skipped = (parts: SchemaParts, resolver: ContractResolver) => {
      const shape = shapeOf(parts, resolver);
      return direction === 'in' ? shape.readOnly : shape.writeOnly;
    };
    const inside = (name: string): Spot => ({ ...spot, trail: spot.trail === '' ? name : `${spot.trail}.${name}` });
    const fieldAt = (at: Spot['before'], name: string): Spot['before'] => {
      const fields = objectOf(field(objectOf(at.holder), 'properties'));
      return fields && Object.hasOwn(fields, name) ? { holder: fields, key: name } : at;
    };
    const gone: string[] = [];
    for (const [name, parts] of b.fields) {
      if (skipped(parts, this.before)) continue;
      const now = a.fields.get(name);
      const at = { before: fieldAt(spot.before, name), after: fieldAt(spot.after, name) };
      if (now) {
        // a field that only the other side may set now is gone from this one
        if (skipped(now, this.after)) {
          if (direction === 'out') this.say(spot, 'answer-field-removed', 'fieldRemoved', { name: short(name) }, at);
          continue;
        }
        this.schemas(parts, now, direction, { ...inside(name), ...at });
        if (direction === 'out' && b.required.has(name) && !a.required.has(name)) this.say(spot, 'answer-field-optional', 'fieldOptional', { name: short(name) }, at);
        if (direction === 'in' && !b.required.has(name) && a.required.has(name)) this.say(spot, 'input-required', 'fieldNowRequired', { name: short(name) }, at);
      } else gone.push(name);
    }
    const added = [...a.fields.keys()].filter((name) => !b.fields.has(name) && !skipped(a.fields.get(name)!, this.after));
    for (const name of gone) {
      const parts = b.fields.get(name)!;
      const at = { before: fieldAt(spot.before, name), after: spot.after };
      if (direction === 'out') {
        const to = this.renamed(parts, gone, added, a);
        if (to !== null) this.say(spot, 'answer-field-removed', 'fieldRenamed', { name: short(name), to: short(to) }, { ...at, after: fieldAt(spot.after, to) });
        else this.say(spot, 'answer-field-removed', 'fieldRemoved', { name: short(name) }, at);
      } else if (a.others === false) this.say(spot, 'input-narrowed', 'fieldRefused', { name: short(name) }, at);
      else this.say(spot, 'input-ignored', 'inputIgnored', { name: short(name) }, at);
    }
    if (direction === 'in') {
      for (const name of a.required) {
        if (b.required.has(name) || b.fields.has(name)) continue;
        const parts = a.fields.get(name);
        if (parts && skipped(parts, this.after)) continue;
        this.say(spot, 'input-required', 'fieldRequired', { name: short(name) }, { before: spot.before, after: fieldAt(spot.after, name) });
      }
    }
    // free fields (`additionalProperties`), when the file said what they may be
    const [open, now] = [b.others, a.others];
    if (direction === 'in' && open !== null && open !== false && now === false) this.say(spot, 'input-narrowed', 'fieldRefused', { name: '*' });
    else if ((Array.isArray(open) || Array.isArray(now)) && open !== false && now !== false) {
      this.schemas(Array.isArray(open) ? open : ANY, Array.isArray(now) ? now : ANY, direction, inside('*'));
    }
  }

  /** The one new field that is the old one under another name: written the same, or the only one gone and the only one new, of one type. */
  private renamed(parts: SchemaParts, gone: readonly string[], added: readonly string[], a: Shape): string | null {
    const written = (p: SchemaParts) => JSON.stringify(p.map((one) => one.schema));
    const alike = added.filter((name) => written(a.fields.get(name)!) === written(parts));
    if (alike.length === 1 && gone.length === 1) return alike[0]!;
    if (gone.length !== 1 || added.length !== 1) return null;
    const before = shapeOf(parts, this.before).types;
    const after = shapeOf(a.fields.get(added[0]!)!, this.after).types;
    return before !== null && after !== null && typesText(before) === typesText(after) ? added[0]! : null;
  }

  // ---- one of several schemas ----

  private variants(beforeParts: SchemaParts, b: Shape, afterParts: SchemaParts, a: Shape, direction: Direction, spot: Spot): void {
    const before = b.variants ?? [beforeParts];
    const after = a.variants ?? [afterParts];
    const label = (parts: SchemaParts, index: number) => schemaName(parts) ?? (typesText(shapeOf(parts, b.variants?.includes(parts) || parts === beforeParts ? this.before : this.after).types) || String(index + 1));
    const left = new Set(after);
    const open: Array<{ parts: SchemaParts; index: number }> = [];
    before.forEach((parts, index) => {
      const name = schemaName(parts);
      // the same name is the same variant: what changed in it is said there
      const twin = name === null ? undefined : [...left].find((other) => schemaName(other) === name);
      if (twin) {
        left.delete(twin);
        this.schemas(parts, twin, direction, spot);
      } else open.push({ parts, index });
    });
    // for an input every old form must still be taken; for an answer every new form must be a known one
    if (direction === 'in') {
      for (const { parts, index } of open) {
        const fit = after.find((other) => this.fit(parts, other, direction));
        if (fit) {
          left.delete(fit);
          continue;
        }
        const only = open.length === 1 && left.size === 1 ? [...left][0]! : null;
        if (only) {
          left.delete(only);
          this.schemas(parts, only, direction, spot);
        } else this.say(spot, 'input-narrowed', 'variantRemoved', { name: short(label(parts, index)) });
      }
      return;
    }
    for (const parts of [...left]) {
      if (before.some((other) => this.fit(other, parts, direction))) {
        left.delete(parts);
        continue;
      }
      if (open.length === 1 && left.size === 1 && (b.variants === null || a.variants === null || before.length === after.length)) {
        this.schemas(open[0]!.parts, parts, direction, spot);
        return;
      }
      this.say(spot, 'answer-widened', 'variantAdded', { name: short(label(parts, after.indexOf(parts))) });
    }
  }

  /** Whether one schema can stand where the other stood without breaking anyone. */
  private fit(before: SchemaParts, after: SchemaParts, direction: Direction): boolean {
    const key = this.pairKey(this.followed(before, this.before), this.followed(after, this.after), direction);
    const known = this.shared.fits.get(key);
    if (known !== undefined) return known;
    // a circle holds as long as nothing on it breaks
    this.shared.fits.set(key, true);
    const trial = new Comparer(this.before, this.after, this.shared);
    const group = trial.route('trial');
    trial.schemas(before, after, direction, { group, where: { part: 'body' }, trail: '', before: { holder: null }, after: { holder: null } });
    trial.finish('trial', group);
    if (!trial.complete) this.complete = false;
    const fits = [...trial.changes.values()].every(({ change }) => !change.breaking);
    this.shared.fits.set(key, fits);
    return fits;
  }
}

const ANY: SchemaParts = [{ schema: true, path: '' }];

/** A reference followed to a mapping; null for one that leads nowhere (the checks say so). */
function open(resolver: ContractResolver, value: Json | undefined, path: string): { value: JsonObject; path: string } | null {
  if (value === undefined) return null;
  const found: Resolved = resolver.resolve(value, path);
  const object = found.ok ? objectOf(found.value) : null;
  return object && found.ok ? { value: object, path: found.path } : null;
}

/** A schema field as parts: the reference stays, so that the schema keeps its name. */
const partsOf = (value: Json | undefined, path: string): SchemaParts => (value === undefined ? ANY : [{ schema: value, path }]);

// ---- OpenAPI ----

interface Route {
  key: string;
  label: string;
  item: { value: JsonObject; path: string };
  operation: { value: JsonObject; path: string };
  direction: Direction;
  holder: object;
  holderKey: string;
  names: string[];
}

const flip = (direction: Direction): Direction => (direction === 'in' ? 'out' : 'in');

function routesOf(resolver: ContractResolver): Map<string, Route> {
  const routes = new Map<string, Route>();
  const root = resolver.source.root!;
  const add = (label: string, key: string, entry: Json, path: string, direction: Direction, depth: number): void => {
    const item = open(resolver, entry, path);
    if (!item) return;
    const methods: Array<[string, Json, object]> = HTTP_METHODS.flatMap((method) => (Object.hasOwn(item.value, method) ? [[method, item.value[method]!, item.value] as [string, Json, object]] : []));
    // OpenAPI 3.2: methods outside the list
    const more = objectOf(field(item.value, 'additionalOperations'));
    for (const [method, operation] of Object.entries(more ?? {})) methods.push([method, operation, more!]);
    for (const [method, operation, holder] of methods) {
      const value = objectOf(operation);
      if (!value) continue;
      const name = method.toUpperCase();
      const id = `${name} ${key}`;
      if (routes.has(id)) continue;
      routes.set(id, { key: id, label: `${name} ${label}`, item, operation: { value, path: item.path }, direction, holder, holderKey: method, names: [...label.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]!) });
      if (depth > 0) continue;
      for (const [callback, expressions] of Object.entries(objectOf(field(value, 'callbacks')) ?? {})) {
        const at = open(resolver, expressions, item.path);
        for (const [expression, one] of Object.entries(at?.value ?? {})) {
          if (!expression.startsWith('x-')) add(`${label} → ${callback} ${expression}`, `${key} → ${callback} ${expression}`, one, at!.path, flip(direction), depth + 1);
        }
      }
    }
  };
  for (const [path, item] of Object.entries(objectOf(field(root, 'paths')) ?? {})) if (path.startsWith('/')) add(path, pathTemplate(path), item, resolver.path, 'in', 0);
  // a webhook is called by the API: what it sends there is an answer to the one who listens
  for (const [name, item] of Object.entries(objectOf(field(root, 'webhooks')) ?? {})) add(`webhook ${name}`, `webhook ${name}`, item, resolver.path, 'out', 0);
  return routes;
}

interface Parameter {
  name: string;
  in: string;
  required: boolean;
  schema: SchemaParts;
  style: string;
  holder: { holder: object; key?: string };
}

const PARAMETER_PARTS = ['query', 'path', 'header', 'cookie'] as const;
const STYLES: Record<string, string> = { query: 'form', cookie: 'form', path: 'simple', header: 'simple', querystring: 'form' };
/** Headers OpenAPI describes in other places and tells readers to ignore here. */
const OTHER_HEADERS = new Set(['accept', 'content-type', 'authorization']);

function parametersOf(resolver: ContractResolver, route: Route): Map<string, Parameter> {
  const found = new Map<string, Parameter>();
  for (const { value, path } of [route.item, route.operation]) {
    for (const entry of listOf(field(value, 'parameters')) ?? []) {
      const at = open(resolver, entry, path);
      const name = textOf(field(at?.value, 'name'));
      const where = textOf(field(at?.value, 'in'));
      if (!at || name === null || where === null) continue;
      if (where === 'header' && OTHER_HEADERS.has(name.toLowerCase())) continue;
      const position = where === 'path' ? route.names.indexOf(name) : -1;
      const key = where === 'path' ? `path ${position >= 0 ? position : name}` : `${where} ${where === 'header' ? name.toLowerCase() : name}`;
      const content = Object.values(objectOf(field(at.value, 'content')) ?? {})[0];
      const style = textOf(field(at.value, 'style')) ?? STYLES[where] ?? 'form';
      const explode = field(at.value, 'explode') ?? style === 'form';
      found.set(key, {
        name,
        in: where,
        required: where === 'path' || field(at.value, 'required') === true,
        schema: partsOf(content === undefined ? field(at.value, 'schema') : field(objectOf(content), 'schema'), at.path),
        style: `${style}${explode === true ? ', explode' : ''}`,
        holder: { holder: at.value },
      });
    }
  }
  return found;
}

/** Media types a list holds, without their parameters: `application/json; charset=utf-8` is `application/json`. */
function contentOf(value: JsonObject | null | undefined): Map<string, { media: JsonObject; holder: JsonObject; key: string }> {
  const content = objectOf(field(value, 'content'));
  const found = new Map<string, { media: JsonObject; holder: JsonObject; key: string }>();
  for (const [type, media] of Object.entries(content ?? {})) {
    const key = type.split(';', 1)[0]!.trim().toLowerCase();
    if (!found.has(key)) found.set(key, { media: objectOf(media) ?? {}, holder: content!, key: type });
  }
  return found;
}

function mediaFor<T>(content: ReadonlyMap<string, T>, type: string): T | undefined {
  return content.get(type) ?? content.get(`${type.split('/', 1)[0]}/*`) ?? content.get('*/*');
}

/** `http bearer`, `apiKey header X-Key`: a way to sign in by what it is, not by its name in the file. */
function schemeText(resolver: ContractResolver, name: string): string {
  const schemes = objectOf(field(objectOf(field(resolver.source.root, 'components')), 'securitySchemes'));
  const at = open(resolver, field(schemes, name), resolver.path);
  if (!at) return name;
  const type = textOf(field(at.value, 'type')) ?? '';
  const parts = type === 'http' ? [type, (textOf(field(at.value, 'scheme')) ?? '').toLowerCase()] : type === 'apiKey' ? [type, textOf(field(at.value, 'in')) ?? '', textOf(field(at.value, 'name')) ?? ''] : [type];
  return parts.filter(Boolean).join(' ') || name;
}

/** The ways to be let in, each a set of schemes with their scopes; an empty one lets everyone in. */
function accessOf(resolver: ContractResolver, operation: JsonObject): Array<Map<string, Set<string>>> {
  const list = listOf(field(operation, 'security')) ?? listOf(field(resolver.source.root, 'security')) ?? [];
  const ways = list.flatMap((entry) => {
    const object = objectOf(entry);
    if (!object) return [];
    return [new Map(Object.entries(object).map(([name, scopes]) => [schemeText(resolver, name), new Set((listOf(scopes) ?? []).filter((s): s is string => typeof s === 'string'))]))];
  });
  return ways.length > 0 ? ways : [new Map()];
}

const accessText = (ways: ReadonlyArray<ReadonlyMap<string, ReadonlySet<string>>>) =>
  short(ways.map((way) => (way.size === 0 ? 'none' : [...way].map(([scheme, scopes]) => (scopes.size > 0 ? `${scheme} (${[...scopes].join(', ')})` : scheme)).join(' + '))).join(' / '), 200);

function compareRoute(comparer: Comparer, before: Route, after: Route): void {
  const group = comparer.route(before.key);
  const { direction } = before;
  const at = { before: { holder: before.holder, key: before.holderKey }, after: { holder: after.holder, key: after.holderKey } };
  const spot = (where: ChangePlace, more: Partial<Spot> = {}): Spot => ({ group, where, trail: '', ...at, ...more });
  const parameterPlace = (parameter: Parameter): ChangePlace => ({ part: (PARAMETER_PARTS as readonly string[]).includes(parameter.in) ? (parameter.in as ChangePlace['part']) : 'query', name: short(parameter.name) });

  // parameters
  const old = parametersOf(comparer.before, before);
  const now = parametersOf(comparer.after, after);
  for (const [key, parameter] of old) {
    const next = now.get(key);
    const base = parameterPlace(parameter);
    if (!next) {
      if (parameter.in !== 'path') comparer.say(spot(base, { before: parameter.holder }), direction === 'in' ? 'input-ignored' : 'answer-field-removed', direction === 'in' ? 'inputIgnored' : 'fieldRemoved', { name: short(parameter.name) });
      continue;
    }
    const place = spot(base, { before: parameter.holder, after: next.holder });
    if (direction === 'in' && !parameter.required && next.required) comparer.say(place, 'input-required', 'parameterNowRequired', { name: short(next.name) });
    if (direction === 'out' && parameter.required && !next.required) comparer.say(place, 'answer-field-optional', 'fieldOptional', { name: short(next.name) });
    const types = shapeOf(parameter.schema, comparer.before).types;
    if (parameter.style !== next.style && types !== null && (types.has('array') || types.has('object'))) comparer.say(place, 'type-changed', 'styleChanged', { before: parameter.style, after: next.style });
    comparer.schemas(parameter.schema, next.schema, direction, place);
  }
  for (const [key, parameter] of now) {
    if (old.has(key) || !parameter.required || direction === 'out') continue;
    // a path of the same form with a parameter nobody declared before: the route asks for no more than it did
    if (parameter.in === 'path') continue;
    comparer.say(spot(parameterPlace(parameter), { after: parameter.holder }), 'input-required', 'parameterRequired', { name: short(parameter.name) });
  }

  // the body
  const body = open(comparer.before, field(before.operation.value, 'requestBody'), before.operation.path);
  const nextBody = open(comparer.after, field(after.operation.value, 'requestBody'), after.operation.path);
  const place = spot({ part: 'body' }, { ...(body ? { before: { holder: body.value } } : {}), ...(nextBody ? { after: { holder: nextBody.value } } : {}) });
  if (nextBody && direction === 'in' && field(nextBody.value, 'required') === true && !(body && field(body.value, 'required') === true)) comparer.say(place, 'input-required', 'bodyRequired');
  if (body && !nextBody) comparer.say(place, direction === 'in' ? 'input-ignored' : 'content-type-removed', direction === 'in' ? 'inputIgnored' : 'bodyRemoved', direction === 'in' ? { name: 'body' } : {});
  if (body && nextBody) compareContent(comparer, body, nextBody, direction, place);

  // the answers
  const answers = open(comparer.before, field(before.operation.value, 'responses'), before.operation.path);
  const nextAnswers = open(comparer.after, field(after.operation.value, 'responses'), after.operation.path);
  for (const [status, entry] of Object.entries(answers?.value ?? {})) {
    if (status.startsWith('x-')) continue;
    const code = status === 'default' ? status : status.toUpperCase();
    const list = nextAnswers?.value ?? {};
    const listed = [status, code, code.toLowerCase(), `${status[0]}XX`, `${status[0]}xx`].find((key) => Object.hasOwn(list, key));
    // `default` is the answer nobody listed; where a file lists other good answers it means the errors
    const covered = Object.hasOwn(list, 'default') && !(/^[123]/.test(status) && Object.keys(list).some((key) => /^2/.test(key)));
    const match = listed ?? (covered ? 'default' : undefined);
    const holder = { holder: answers!.value, key: status };
    if (match === undefined) {
      // `default` stands for the statuses nobody listed: without it there is nothing a client could wait for
      if (status !== 'default' && direction === 'in') comparer.say(spot({ part: 'answer', status: code }, { before: holder }), 'status-removed', 'statusRemoved', { status: code });
      continue;
    }
    const answer = open(comparer.before, entry, answers!.path);
    const next = open(comparer.after, list[match], nextAnswers!.path);
    if (!answer || !next) continue;
    const here = spot({ part: 'answer', status: code }, { before: holder, after: { holder: list, key: match } });
    compareContent(comparer, answer, next, flip(direction), here);
    if (direction !== 'in') continue;
    const headers = objectOf(field(answer.value, 'headers'));
    const nextHeaders = objectOf(field(next.value, 'headers'));
    const names = new Map(Object.keys(nextHeaders ?? {}).map((name) => [name.toLowerCase(), name]));
    for (const [name, value] of Object.entries(headers ?? {})) {
      const to = names.get(name.toLowerCase());
      const headerSpot = { ...here, where: { part: 'answerHeader', status: code, name: short(name) } as ChangePlace, before: { holder: headers!, key: name } };
      if (to === undefined) {
        comparer.say(headerSpot, 'answer-field-removed', 'headerRemoved', { name: short(name) });
        continue;
      }
      const header = open(comparer.before, value, answer.path);
      const nextHeader = open(comparer.after, nextHeaders![to], next.path);
      if (!header || !nextHeader) continue;
      const both = { ...headerSpot, after: { holder: nextHeaders!, key: to } };
      if (field(header.value, 'required') === true && field(nextHeader.value, 'required') !== true) comparer.say(both, 'answer-field-optional', 'fieldOptional', { name: short(name) });
      comparer.schemas(partsOf(field(header.value, 'schema'), header.path), partsOf(field(nextHeader.value, 'schema'), nextHeader.path), 'out', both);
    }
  }

  // who is let in
  if (direction === 'in') {
    const was = accessOf(comparer.before, before.operation.value);
    const is = accessOf(comparer.after, after.operation.value);
    const letsIn = (way: ReadonlyMap<string, ReadonlySet<string>>) => is.some((next) => [...next].every(([scheme, scopes]) => way.has(scheme) && [...scopes].every((scope) => way.get(scheme)!.has(scope))));
    if (!was.every(letsIn)) {
      const open = was.some((way) => way.size === 0);
      comparer.say(spot({ part: 'access' }, { after: comparerKey(after.operation.value, 'security') ?? at.after }), 'access-required', open ? 'accessRequired' : 'accessChanged', open ? { after: accessText(is) } : { before: accessText(was), after: accessText(is) });
    }
  }
  comparer.finish(before.label, group);
}

const comparerKey = (holder: JsonObject, key: string) => (Object.hasOwn(holder, key) ? { holder, key } : null);

function compareContent(comparer: Comparer, before: { value: JsonObject; path: string }, after: { value: JsonObject; path: string }, direction: Direction, spot: Spot): void {
  const content = contentOf(before.value);
  const next = contentOf(after.value);
  if (content.size > 0 && next.size === 0) {
    comparer.say(spot, direction === 'out' ? 'content-type-removed' : 'input-ignored', direction === 'out' ? 'bodyRemoved' : 'inputIgnored', direction === 'out' ? {} : { name: 'body' });
    return;
  }
  for (const [type, { media, holder, key }] of content) {
    const now = mediaFor(next, type);
    const here = { ...spot, before: { holder, key } };
    if (!now) {
      comparer.say(here, 'content-type-removed', 'contentTypeRemoved', { type: short(type) });
      continue;
    }
    comparer.schemas(partsOf(field(media, 'schema') ?? field(media, 'itemSchema'), before.path), partsOf(field(now.media, 'schema') ?? field(now.media, 'itemSchema'), after.path), direction, { ...here, after: { holder: now.holder, key: now.key } });
  }
}

// ---- AsyncAPI ----

export interface AsyncMessage {
  name: string;
  value: JsonObject;
  path: string;
  payload: Json | undefined;
  headers: Json | undefined;
  /** The format of the payload when it is not JSON Schema (`application/vnd.apache.avro...`). */
  schemaFormat: string | null;
  contentType: string | null;
}
export interface AsyncOperation {
  /** `sends orders.created`, `receives orders.paid`: from the side of the API the file describes. */
  label: string;
  key: string;
  direction: Direction;
  address: string;
  id: string | null;
  operation: { value: JsonObject; path: string } | null;
  channel: { value: JsonObject; path: string };
  messages: AsyncMessage[];
  holder: object;
  holderKey: string;
}

const JSON_SCHEMA_FORMATS = /^application\/(?:vnd\.aai\.asyncapi|schema)(?:\+json|\+yaml)?(?:;|$)/;

function messageOf(resolver: ContractResolver, entry: Json, path: string, fallback: string): AsyncMessage | null {
  const at = open(resolver, entry, path);
  if (!at) return null;
  const ref = refOf(entry);
  let payload = field(at.value, 'payload');
  let schemaFormat = textOf(field(at.value, 'schemaFormat'));
  let headers = field(at.value, 'headers');
  // AsyncAPI 3: a payload may be `{ schemaFormat, schema }`
  const multi = objectOf(payload);
  if (multi && Object.hasOwn(multi, 'schemaFormat') && Object.hasOwn(multi, 'schema')) {
    schemaFormat = textOf(multi.schemaFormat);
    payload = multi.schema;
  }
  const multiHeaders = objectOf(headers);
  if (multiHeaders && Object.hasOwn(multiHeaders, 'schemaFormat') && Object.hasOwn(multiHeaders, 'schema')) headers = multiHeaders.schema;
  const contentType = textOf(field(at.value, 'contentType')) ?? textOf(field(resolver.source.root, 'defaultContentType'));
  return {
    name: textOf(field(at.value, 'name')) ?? (ref ? ref.slice(ref.lastIndexOf('/') + 1) : null) ?? textOf(field(at.value, 'messageId')) ?? fallback,
    value: at.value,
    path: at.path,
    payload,
    headers,
    schemaFormat: schemaFormat !== null && !JSON_SCHEMA_FORMATS.test(schemaFormat) ? schemaFormat : null,
    contentType: contentType?.split(';', 1)[0]!.trim().toLowerCase() ?? null,
  };
}

/** The operations of an AsyncAPI file, 2.x and 3.x in one form. */
export function asyncOperations(resolver: ContractResolver): AsyncOperation[] {
  const root = resolver.source.root!;
  const channels = objectOf(field(root, 'channels')) ?? {};
  const found: AsyncOperation[] = [];
  const add = (direction: Direction, address: string, rest: Omit<AsyncOperation, 'label' | 'key' | 'direction' | 'address'>) => {
    const label = `${direction === 'out' ? 'sends' : 'receives'} ${address}`;
    const key = `${direction} ${pathTemplate(address)}`;
    const known = found.find((one) => one.key === key);
    // two operations of one channel in one direction: what a client sees is their messages together
    if (known) {
      for (const message of rest.messages) if (!known.messages.some((m) => m.value === message.value)) known.messages.push(message);
    } else found.push({ label, key, direction, address, ...rest });
  };

  if ((resolver.source.version ?? '').startsWith('2')) {
    for (const [name, entry] of Object.entries(channels)) {
      const channel = open(resolver, entry, resolver.path);
      if (!channel) continue;
      // 2.x names an operation from the side of the client: what it subscribes to is what the API sends
      for (const [key, direction] of [['subscribe', 'out'], ['publish', 'in']] as const) {
        const operation = open(resolver, field(channel.value, key), channel.path);
        if (!operation) continue;
        const message = field(operation.value, 'message');
        const list = listOf(field(objectOf(message), 'oneOf')) ?? (message === undefined ? [] : [message]);
        const messages = list.map((one, index) => messageOf(resolver, one, operation.path, `message ${index + 1}`)).filter((m): m is AsyncMessage => m !== null);
        add(direction, name, { id: textOf(field(operation.value, 'operationId')), operation, channel, messages, holder: channel.value, holderKey: key });
      }
    }
    return found;
  }

  const channelMessages = (channel: { value: JsonObject; path: string }): AsyncMessage[] =>
    Object.entries(objectOf(field(channel.value, 'messages')) ?? {})
      .map(([name, entry]) => messageOf(resolver, entry, channel.path, name))
      .filter((m): m is AsyncMessage => m !== null);
  const addressOf = (channel: { value: JsonObject }, name: string) => textOf(field(channel.value, 'address')) ?? name;
  const nameOf = (ref: string | null, channel: JsonObject): string => Object.entries(channels).find(([, entry]) => entry === channel)?.[0] ?? (ref ? ref.slice(ref.lastIndexOf('/') + 1).replace(/~1/g, '/').replace(/~0/g, '~') : '');
  const messagesFor = (holder: { value: JsonObject; path: string }, channel: { value: JsonObject; path: string }): AsyncMessage[] => {
    const own = listOf(field(holder.value, 'messages'));
    if (!own) return channelMessages(channel);
    const named = new Map(Object.entries(objectOf(field(channel.value, 'messages')) ?? {}));
    return own
      .map((entry, index) => {
        const ref = refOf(entry);
        const name = ref ? ref.slice(ref.lastIndexOf('/') + 1).replace(/~1/g, '/').replace(/~0/g, '~') : `message ${index + 1}`;
        return messageOf(resolver, named.get(name) ?? entry, named.has(name) ? channel.path : holder.path, name);
      })
      .filter((m): m is AsyncMessage => m !== null);
  };

  const used = new Set<object>();
  const operations = objectOf(field(root, 'operations')) ?? {};
  for (const [id, entry] of Object.entries(operations)) {
    const operation = open(resolver, entry, resolver.path);
    const reference = field(operation?.value, 'channel');
    const channel = operation ? open(resolver, reference, operation.path) : null;
    if (!operation || !channel) continue;
    used.add(channel.value);
    const direction = textOf(field(operation.value, 'action')) === 'receive' ? 'in' : 'out';
    const address = addressOf(channel, nameOf(refOf(reference ?? null), channel.value));
    add(direction, address, { id, operation, channel, messages: messagesFor(operation, channel), holder: operations, holderKey: id });
    const reply = open(resolver, field(operation.value, 'reply'), operation.path);
    if (reply) {
      const replyChannel = open(resolver, field(reply.value, 'channel'), reply.path);
      if (replyChannel) used.add(replyChannel.value);
      const messages = replyChannel ? messagesFor(reply, replyChannel) : [];
      if (messages.length > 0) add(flip(direction), `${address} (reply)`, { id, operation, channel: replyChannel!, messages, holder: operation.value, holderKey: 'reply' });
    }
  }
  // a channel no operation names: a list of events the API sends
  for (const [name, entry] of Object.entries(channels)) {
    const channel = open(resolver, entry, resolver.path);
    if (!channel || used.has(channel.value)) continue;
    add('out', addressOf(channel, name), { id: null, operation: null, channel, messages: channelMessages(channel), holder: channels, holderKey: name });
  }
  return found;
}

function compareAsync(comparer: Comparer, before: AsyncOperation, after: AsyncOperation): void {
  const group = comparer.route(before.key);
  const at = { before: { holder: before.holder, key: before.holderKey }, after: { holder: after.holder, key: after.holderKey } };
  const left = [...after.messages];
  const take = (find: (message: AsyncMessage) => boolean): AsyncMessage | undefined => {
    const index = left.findIndex(find);
    return index === -1 ? undefined : left.splice(index, 1)[0];
  };
  const pairs: Array<[AsyncMessage, AsyncMessage | undefined]> = before.messages.map((message) => [message, take((m) => m.name === message.name)]);
  // a message under another name that says the same is the same message on the wire
  for (const pair of pairs) pair[1] ??= take((m) => same(m.payload, pair[0].payload) && same(m.headers, pair[0].headers));
  const open = pairs.filter(([, next]) => !next);
  if (open.length === 1 && left.length === 1) open[0]![1] = left.pop();
  for (const [message, next] of pairs) {
    const spot: Spot = { group, where: { part: 'message', name: short(message.name) }, trail: '', before: { holder: message.value }, after: next ? { holder: next.value } : at.after };
    if (!next) {
      comparer.say(spot, 'route-removed', 'messageRemoved', { name: short(message.name) });
      continue;
    }
    if (message.contentType !== null && next.contentType !== null && message.contentType !== next.contentType) comparer.say(spot, 'content-type-removed', 'contentTypeChanged', { before: message.contentType, after: next.contentType });
    if (message.schemaFormat !== null || next.schemaFormat !== null) {
      if (message.schemaFormat !== next.schemaFormat || !same(message.payload, next.payload)) comparer.say(spot, 'not-compared', 'notCompared', { what: short(next.schemaFormat ?? message.schemaFormat ?? 'payload') });
    } else comparer.schemas(partsOf(message.payload, message.path), partsOf(next.payload, next.path), before.direction, spot);
    if (message.headers !== undefined || next.headers !== undefined) comparer.schemas(partsOf(message.headers, message.path), partsOf(next.headers, next.path), before.direction, { ...spot, where: { part: 'messageHeaders', name: short(message.name) } });
  }
  if (before.direction === 'out') for (const message of left) comparer.say({ group, where: { part: 'message', name: short(message.name) }, trail: '', before: at.before, after: { holder: message.value } }, 'answer-widened', 'variantAdded', { name: short(message.name) });
  comparer.finish(before.label, group);
}

// ---- both ----

/** Compares two versions of a contract. The files are read here; nothing is fetched. */
export function compareContracts(before: ContractVersion, after: ContractVersion): ContractComparison {
  return compareSources(readContract(before.text), readContract(after.text), before, after);
}

/** {@link compareContracts} of files read before. */
export function compareSources(b: ContractSource, a: ContractSource, before: Omit<ContractVersion, 'text'>, after: Omit<ContractVersion, 'text'>): ContractComparison {
  if (!b.root || !b.format) return { ok: false, failure: 'before_unreadable' };
  if (!a.root || !a.format) return { ok: false, failure: 'after_unreadable' };
  if (b.format !== a.format) return { ok: false, failure: 'other_format' };
  const comparer = new Comparer(contractResolver(before.path, b, before.others), contractResolver(after.path, a, after.others));
  let count: { before: number; after: number; added: string[] };
  const removed = (key: string, label: string, holder: object, holderKey: string) => {
    const group = comparer.route(key);
    comparer.say({ group, where: { part: 'route' }, trail: '', before: { holder, key: holderKey }, after: { holder: null } }, 'route-removed', 'routeRemoved');
    comparer.finish(label, group);
  };
  if (b.format === 'openapi') {
    const old = routesOf(comparer.before);
    const now = routesOf(comparer.after);
    for (const [key, route] of old) {
      const next = now.get(key);
      if (next) compareRoute(comparer, route, next);
      else removed(key, route.label, route.holder, route.holderKey);
    }
    count = { before: old.size, after: now.size, added: [...now.values()].filter((r) => !old.has(r.key)).map((r) => r.label).slice(0, MAX_CONTRACT_CHANGES) };
  } else {
    const old = asyncOperations(comparer.before);
    const now = new Map(asyncOperations(comparer.after).map((o) => [o.key, o]));
    for (const operation of old) {
      const next = now.get(operation.key);
      if (next) compareAsync(comparer, operation, next);
      else removed(operation.key, operation.label, operation.holder, operation.holderKey);
    }
    const known = new Set(old.map((o) => o.key));
    count = { before: old.length, after: now.size, added: [...now.values()].filter((o) => !known.has(o.key)).map((o) => o.label).slice(0, MAX_CONTRACT_CHANGES) };
  }
  const all: ContractChange[] = [...comparer.changes.values()].map(({ change, routes }) => ({ ...change, routes: routes.slice(0, MAX_CHANGE_ROUTES), routeCount: routes.length }));
  const moreRoutes: Record<string, string[]> = {};
  let room = MAX_MORE_ROUTES;
  for (const { change, routes } of comparer.changes.values()) {
    if (!change.breaking || routes.length <= MAX_CHANGE_ROUTES || routes.length > room) continue;
    room -= routes.length;
    moreRoutes[change.id] = routes;
  }
  const breaking = all.filter((c) => c.breaking);
  const notes = all.filter((c) => !c.breaking);
  return {
    ok: true,
    breaking: breaking.slice(0, MAX_CONTRACT_CHANGES),
    notes: notes.slice(0, MAX_CONTRACT_CHANGES),
    counts: { breaking: breaking.length, notes: notes.length },
    omitted: Math.max(0, breaking.length - MAX_CONTRACT_CHANGES) + Math.max(0, notes.length - MAX_CONTRACT_CHANGES),
    complete: comparer.complete,
    routes: count,
    moreRoutes,
  };
}
