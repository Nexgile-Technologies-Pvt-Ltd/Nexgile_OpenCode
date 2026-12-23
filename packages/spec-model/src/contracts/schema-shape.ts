/**
 * A schema of an API contract as its comparison and its reading view look at it (DSI-1): `$ref`s followed, `allOf`
 * put together, and what OpenAPI 3.0, OpenAPI 3.1 and AsyncAPI write in different ways written in one (`nullable`,
 * `const`, `exclusiveMinimum: true`, `anyOf` with a `null`).
 *
 * One level at a time: the fields and items of a shape are parts again, so a schema that refers to itself is no
 * circle here; who walks on keeps a guard.
 */
import type { ContractResolver } from './refs.ts';
import { field, listOf, objectOf, textOf, type Json, type JsonObject } from './source.ts';

/** A schema as written, and the file it stands in. */
export interface SchemaPart {
  schema: Json;
  path: string;
}
/** Schemas that hold together (`allOf`); usually one. */
export type SchemaParts = readonly SchemaPart[];

export interface Shape {
  /** The types a value can have (`integer` beside `number`), or null for any. */
  types: ReadonlySet<string> | null;
  /** `false`: no value at all. */
  never: boolean;
  values: Json[] | null;
  fields: Map<string, SchemaParts>;
  required: Set<string>;
  /** What other fields may be: anything (null when not said), nothing (false), or a schema. */
  others: true | false | SchemaParts | null;
  items: SchemaParts | null;
  /** `oneOf` or `anyOf`, without a `null` among them. */
  variants: SchemaParts[] | null;
  format: string | null;
  pattern: string | null;
  bounds: { min: number | null; minOpen: boolean; max: number | null; maxOpen: boolean; minLength: number | null; maxLength: number | null; minItems: number | null; maxItems: number | null; multipleOf: number | null; unique: boolean };
  readOnly: boolean;
  writeOnly: boolean;
  /** Keywords that are not looked into (`not`, `if`), as written. */
  other: JsonObject;
  description: string | null;
  example: Json | undefined;
  fallback: Json | undefined;
  /** The part that says most, for its line. */
  holder: JsonObject | null;
  /** A reference that leads nowhere. */
  broken: string | null;
}

const NOT_READ = ['not', 'if', 'then', 'else', 'patternProperties', 'propertyNames', 'contains', 'dependentRequired', 'dependentSchemas', 'dependencies', 'prefixItems', 'minProperties', 'maxProperties', 'unevaluatedItems', 'contentEncoding', 'contentMediaType'] as const;

const numberOf = (value: Json | undefined): number | null => (typeof value === 'number' ? value : null);
const higher = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : Math.max(a, b));
const lower = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : Math.min(a, b));

function emptyShape(): Shape {
  return {
    types: null,
    never: false,
    values: null,
    fields: new Map(),
    required: new Set(),
    others: null,
    items: null,
    variants: null,
    format: null,
    pattern: null,
    bounds: { min: null, minOpen: false, max: null, maxOpen: false, minLength: null, maxLength: null, minItems: null, maxItems: null, multipleOf: null, unique: false },
    readOnly: false,
    writeOnly: false,
    other: {},
    description: null,
    example: undefined,
    fallback: undefined,
    holder: null,
    broken: null,
  };
}

/** The types two schemas allow together. */
function meet(a: ReadonlySet<string> | null, b: ReadonlySet<string> | null): ReadonlySet<string> | null {
  if (a === null) return b;
  if (b === null) return a;
  const both = new Set<string>();
  for (const type of a) {
    if (b.has(type)) both.add(type);
    else if (type === 'integer' && b.has('number')) both.add(type);
  }
  if (a.has('number') && b.has('integer')) both.add('integer');
  return both;
}

const sameJson = (a: Json | undefined, b: Json | undefined) => JSON.stringify(a) === JSON.stringify(b);

/** The name a schema is known by: the last part of the `$ref` it was written as, or null. */
export function schemaName(parts: SchemaParts): string | null {
  if (parts.length !== 1) return null;
  const ref = textOf(field(objectOf(parts[0]!.schema), '$ref'));
  if (ref === null) return null;
  const last = ref.slice(ref.lastIndexOf('/') + 1).replace(/~1/g, '/').replace(/~0/g, '~');
  return last === '' || last.includes('#') ? null : last;
}

/** Puts the parts together. `resolver` follows the references; a part met again on the way is left out. */
export function shapeOf(parts: SchemaParts, resolver: ContractResolver, old = resolver.source.format === 'openapi' && (resolver.source.version ?? '').startsWith('3.0')): Shape {
  const shape = emptyShape();
  const seen = new Set<object>();

  const add = (part: SchemaPart): void => {
    if (typeof part.schema === 'boolean') {
      if (!part.schema) shape.never = true;
      return;
    }
    const schema = objectOf(part.schema);
    if (!schema || seen.has(schema)) return;
    seen.add(schema);
    const ref = field(schema, '$ref');
    if (typeof ref === 'string') {
      const target = resolver.resolve(schema, part.path);
      if (target.ok) add({ schema: target.value, path: target.path });
      else shape.broken = ref;
      // beside a `$ref`, OpenAPI 3.0 reads nothing else
      if (old) return;
    }
    shape.holder ??= schema;
    const type = field(schema, 'type');
    if (type !== undefined) {
      const named = (listOf(type) ?? [type]).filter((t): t is string => typeof t === 'string');
      if (named.length > 0) {
        const types = new Set(named);
        if (field(schema, 'nullable') === true) types.add('null');
        shape.types = meet(shape.types, types);
      }
    }
    const values = Object.hasOwn(schema, 'const') ? [schema.const!] : listOf(field(schema, 'enum'));
    if (values) shape.values = shape.values ? shape.values.filter((v) => values.some((w) => sameJson(v, w))) : [...values];
    for (const [name, child] of Object.entries(objectOf(field(schema, 'properties')) ?? {})) {
      shape.fields.set(name, [...(shape.fields.get(name) ?? []), { schema: child, path: part.path }]);
    }
    for (const name of listOf(field(schema, 'required')) ?? []) if (typeof name === 'string') shape.required.add(name);
    const others = field(schema, 'additionalProperties') ?? field(schema, 'unevaluatedProperties');
    if (others !== undefined && shape.others !== false) {
      if (typeof others === 'boolean') shape.others = others ? (shape.others ?? true) : false;
      else shape.others = [...(Array.isArray(shape.others) ? shape.others : []), { schema: others, path: part.path }];
    }
    const items = field(schema, 'items');
    if (items !== undefined && !Array.isArray(items)) shape.items = [...(shape.items ?? []), { schema: items, path: part.path }];
    const bounds = shape.bounds;
    const minimum = numberOf(field(schema, 'minimum'));
    const maximum = numberOf(field(schema, 'maximum'));
    const above = field(schema, 'exclusiveMinimum');
    const below = field(schema, 'exclusiveMaximum');
    const setMin = (value: number, open: boolean) => {
      if (bounds.min === null || value > bounds.min || (value === bounds.min && open)) Object.assign(bounds, { min: value, minOpen: open });
    };
    const setMax = (value: number, open: boolean) => {
      if (bounds.max === null || value < bounds.max || (value === bounds.max && open)) Object.assign(bounds, { max: value, maxOpen: open });
    };
    if (minimum !== null) setMin(minimum, above === true);
    if (maximum !== null) setMax(maximum, below === true);
    if (typeof above === 'number') setMin(above, true);
    if (typeof below === 'number') setMax(below, true);
    bounds.minLength = higher(bounds.minLength, numberOf(field(schema, 'minLength')));
    bounds.maxLength = lower(bounds.maxLength, numberOf(field(schema, 'maxLength')));
    bounds.minItems = higher(bounds.minItems, numberOf(field(schema, 'minItems')));
    bounds.maxItems = lower(bounds.maxItems, numberOf(field(schema, 'maxItems')));
    bounds.multipleOf ??= numberOf(field(schema, 'multipleOf'));
    if (field(schema, 'uniqueItems') === true) bounds.unique = true;
    shape.format ??= textOf(field(schema, 'format'));
    shape.pattern ??= textOf(field(schema, 'pattern'));
    if (field(schema, 'readOnly') === true) shape.readOnly = true;
    if (field(schema, 'writeOnly') === true) shape.writeOnly = true;
    shape.description ??= textOf(field(schema, 'description')) ?? textOf(field(schema, 'title'));
    if (shape.example === undefined) shape.example = field(schema, 'example') ?? listOf(field(schema, 'examples'))?.[0];
    if (shape.fallback === undefined) shape.fallback = field(schema, 'default');
    for (const key of NOT_READ) if (Object.hasOwn(schema, key)) shape.other[key] = schema[key]!;
    for (const one of listOf(field(schema, 'allOf')) ?? []) add({ schema: one, path: part.path });
    const choices = listOf(field(schema, 'oneOf')) ?? listOf(field(schema, 'anyOf'));
    if (choices && choices.length > 0) {
      const nulls = choices.filter(isNullSchema);
      const rest = choices.filter((one) => !isNullSchema(one));
      if (rest.length === 1) {
        // `anyOf: [Order, null]` is an order that may be null
        const before = shape.types;
        shape.types = null;
        add({ schema: rest[0]!, path: part.path });
        if (nulls.length > 0 && shape.types !== null) shape.types = new Set([...(shape.types as ReadonlySet<string>), 'null']);
        shape.types = meet(before, shape.types);
      } else if (rest.length > 1 && shape.variants === null) {
        shape.variants = rest.map((one) => [{ schema: one, path: part.path }]);
        if (nulls.length > 0) shape.variants.push([{ schema: { type: 'null' }, path: part.path }]);
      }
    }
  };
  for (const part of parts) add(part);
  // a list of values says the type too; `null` among them needs no `nullable`
  if (shape.values && shape.types === null) shape.types = new Set(shape.values.map(jsonType));
  // fields without a type: an object, as every reader takes it
  if (shape.types === null && (shape.fields.size > 0 || shape.others !== null)) shape.types = new Set(['object']);
  if (shape.types === null && shape.items !== null) shape.types = new Set(['array']);
  return shape;
}

function isNullSchema(schema: Json): boolean {
  const object = objectOf(schema);
  if (!object) return false;
  const type = field(object, 'type');
  return type === 'null' || (Array.isArray(type) && type.length === 1 && type[0] === 'null') || (Object.hasOwn(object, 'const') && object.const === null) || (listOf(field(object, 'enum'))?.length === 1 && listOf(field(object, 'enum'))![0] === null);
}

export function jsonType(value: Json): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
}
