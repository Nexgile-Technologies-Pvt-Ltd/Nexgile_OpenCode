/**
 * An API contract as a page to read (DSI-1): its routes or channels, and for each what goes in, what comes out and an
 * example. The list is made at once (`contractOutline`); what one route holds is made when a person opens it
 * (`contractRoute`), so a file of a thousand routes opens as fast as one of ten.
 *
 * A schema is written out as rows, each with its depth. A schema that is inside itself is named and not written out
 * again, and a tree has limits ({@link MAX_SCHEMA_ROWS}, {@link MAX_SCHEMA_DEPTH}).
 */
import { asyncOperations, type AsyncOperation } from './compare.ts';
import type { ContractFormat } from './files.ts';
import { contractResolver, type ContractResolver, type ContractTexts } from './refs.ts';
import { HTTP_METHODS } from './routes.ts';
import { schemaName, shapeOf, type SchemaParts, type Shape } from './schema-shape.ts';
import { field, listOf, objectOf, textOf, type ContractSource, type Json, type JsonObject } from './source.ts';

/** The routes a list holds (`omitted` counts the rest). */
export const MAX_OUTLINE_ROUTES = 2000;
export const MAX_SCHEMA_ROWS = 300;
export const MAX_SCHEMA_DEPTH = 8;
/** The characters of an example, and of a description. */
export const MAX_EXAMPLE_CHARS = 8000;
const MAX_TEXT_CHARS = 8000;
/** The description of one field: a body can hold {@link MAX_SCHEMA_ROWS} of them. */
const MAX_FIELD_TEXT_CHARS = 2000;

export interface ContractRouteSummary {
  /** `GET /orders/{id}`, `sends orders.created`: unique in the file. */
  id: string;
  method: string;
  path: string;
  summary: string | null;
  tag: string | null;
  deprecated: boolean;
  /** The requirements the route is for (`x-requirements`). */
  requirements: string[];
  line: number;
}

export interface ContractOutline {
  format: ContractFormat;
  formatVersion: string;
  title: string;
  version: string;
  description: string | null;
  servers: string[];
  routes: ContractRouteSummary[];
  omitted: number;
}

export interface SchemaRow {
  depth: number;
  /** The field; `[]` for an entry of a list, `*` for a free field; empty for the value itself. */
  name: string;
  type: string;
  required: boolean;
  /** The name of its schema, when it has one. */
  schema: string | null;
  description: string | null;
  /** Allowed values and limits: `open, paid`, `1 – 100`. */
  limits: string | null;
  /** The schema stands above already: it is not written out again. */
  again?: boolean;
}

export interface ContractBody {
  /** `application/json`; empty for a parameter. */
  type: string;
  rows: SchemaRow[];
  /** Rows were left out. */
  cut: boolean;
  example: string | null;
  /** The file has no example: this one is made from the schema. */
  exampleMade: boolean;
}

export interface ContractInput {
  in: string;
  name: string;
  required: boolean;
  type: string;
  limits: string | null;
  description: string | null;
}

export interface ContractRouteDetails extends ContractRouteSummary {
  description: string | null;
  inputs: ContractInput[];
  body: { required: boolean; description: string | null; content: ContractBody[] } | null;
  /** The answers of a route by status, or the messages of a channel by name. */
  outputs: Array<{ name: string; description: string | null; headers: ContractInput[]; content: ContractBody[] }>;
  access: string[];
}

const cut = (text: string | null, max = MAX_TEXT_CHARS) => (text !== null && text.length > max ? `${text.slice(0, max - 1)}…` : text);

function open(resolver: ContractResolver, value: Json | undefined, path: string): { value: JsonObject; path: string } | null {
  if (value === undefined) return null;
  const found = resolver.resolve(value, path);
  const object = found.ok ? objectOf(found.value) : null;
  return object && found.ok ? { value: object, path: found.path } : null;
}

/** `x-requirements: [1.2, "3"]`, also written as one text (`1.2, 3`). */
export function requirementsOf(operation: JsonObject | null | undefined): string[] {
  return [...new Set(requirementEntries(operation).map((entry) => entry.id))].slice(0, 50);
}

/** What `x-requirements` holds, entry by entry; `index` is its place in the list, null for a text or a single value. */
export function requirementEntries(operation: JsonObject | null | undefined): Array<{ id: string; index: number | null }> {
  const value = field(operation, 'x-requirements');
  const list = listOf(value);
  const written = list ?? (typeof value === 'string' ? value.split(',') : value === undefined || value === null ? [] : [value]);
  return written.flatMap((v, i) => {
    const id = typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '';
    return id === '' || id.length > 64 ? [] : [{ id, index: list ? i : null }];
  });
}

interface HttpRoute {
  summary: ContractRouteSummary;
  item: { value: JsonObject; path: string };
  operation: JsonObject;
  /** The mapping the operation is a field of, and its name there. */
  at: JsonObject;
  key: string;
}

function httpRoutes(resolver: ContractResolver): HttpRoute[] {
  const { source } = resolver;
  const routes: HttpRoute[] = [];
  const add = (label: string, holder: JsonObject, key: string) => {
    const item = open(resolver, holder[key], resolver.path);
    if (!item) return;
    const entries: Array<[string, Json, JsonObject]> = HTTP_METHODS.flatMap((method) => (Object.hasOwn(item.value, method) ? [[method, item.value[method]!, item.value] as [string, Json, JsonObject]] : []));
    const more = objectOf(field(item.value, 'additionalOperations'));
    for (const [method, operation] of Object.entries(more ?? {})) entries.push([method, operation, more!]);
    for (const [method, value, at] of entries) {
      const operation = objectOf(value);
      if (!operation) continue;
      const name = method.toUpperCase();
      routes.push({
        summary: {
          id: `${name} ${label}`,
          method: name,
          path: label,
          summary: cut(textOf(field(operation, 'summary')) ?? textOf(field(item.value, 'summary')) ?? textOf(field(operation, 'operationId')), 300),
          tag: textOf(listOf(field(operation, 'tags'))?.[0]),
          deprecated: field(operation, 'deprecated') === true,
          requirements: requirementsOf(operation),
          line: item.path === resolver.path ? source.lineAt(at, method) : source.lineAt(holder, key),
        },
        item,
        operation,
        at,
        key: method,
      });
    }
  };
  for (const [key, prefix] of [['paths', ''], ['webhooks', 'webhook ']] as const) {
    const map = objectOf(field(source.root, key));
    for (const path of Object.keys(map ?? {})) if (key === 'webhooks' || path.startsWith('/')) add(`${prefix}${path}`, map!, path);
  }
  return routes;
}

const eventSummary = (resolver: ContractResolver, one: AsyncOperation): ContractRouteSummary => ({
  id: one.label,
  method: one.direction === 'out' ? 'SEND' : 'RECEIVE',
  path: one.address,
  summary: cut(textOf(field(one.operation?.value, 'summary')) ?? textOf(field(one.operation?.value, 'title')) ?? textOf(field(one.channel.value, 'title')) ?? one.id, 300),
  tag: textOf(field(objectOf(listOf(field(one.operation?.value, 'tags'))?.[0]), 'name')),
  deprecated: false,
  requirements: requirementsOf(one.operation?.value ?? one.channel.value),
  line: resolver.source.lineAt(one.holder, one.holderKey),
});

/** Where the file itself describes each route (by its id): the mapping that holds it, and its name there. */
export function routePlaces(resolver: ContractResolver): Map<string, { holder: JsonObject; key: string }> {
  const places = new Map<string, { holder: JsonObject; key: string }>();
  const put = (id: string, holder: JsonObject, key: string) => {
    if (!places.has(id)) places.set(id, { holder, key });
  };
  if (resolver.source.format === 'asyncapi') for (const one of asyncOperations(resolver)) put(one.label, one.holder as JsonObject, String(one.holderKey));
  else for (const route of httpRoutes(resolver)) if (route.item.path === resolver.path) put(route.summary.id, route.at, route.key);
  return places;
}

/** What the file writes about each route (by its id): its operation, and what its path or its channel says of it. */
export function routeParts(resolver: ContractResolver): Map<string, Json[]> {
  const parts = new Map<string, Json[]>();
  const put = (id: string, ...of: Json[]) => {
    if (!parts.has(id)) parts.set(id, of);
  };
  if (resolver.source.format === 'asyncapi') for (const one of asyncOperations(resolver)) put(one.label, ...(one.operation ? [one.operation.value] : []), one.channel.value);
  else
    for (const { summary, item, operation } of httpRoutes(resolver)) {
      const shared = Object.fromEntries(['summary', 'description', 'parameters'].flatMap((key) => (field(item.value, key) === undefined ? [] : [[key, field(item.value, key)!]])));
      put(summary.id, operation, shared);
    }
  return parts;
}

/** The list of a contract's routes; null for a file that cannot be read. */
export function contractOutline(path: string, source: ContractSource, others: ContractTexts = new Map()): ContractOutline | null {
  if (!source.root || !source.format) return null;
  const resolver = contractResolver(path, source, others);
  const info = objectOf(field(source.root, 'info'));
  const routes = source.format === 'openapi' ? httpRoutes(resolver).map((route) => route.summary) : asyncOperations(resolver).map((one) => eventSummary(resolver, one));
  const servers = field(source.root, 'servers');
  const addresses = (listOf(servers) ?? Object.values(objectOf(servers) ?? {})).flatMap((server) => {
    const at = objectOf(server);
    const address = textOf(field(at, 'url')) ?? (textOf(field(at, 'host')) !== null ? `${textOf(field(at, 'host'))}${textOf(field(at, 'pathname')) ?? ''}` : null);
    return address === null ? [] : [cut(address, 300)!];
  });
  return {
    format: source.format,
    formatVersion: source.version ?? '',
    title: cut(textOf(field(info, 'title')) ?? '', 300)!,
    version: String(field(info, 'version') ?? '').slice(0, 100),
    description: cut(textOf(field(info, 'description'))),
    servers: addresses.slice(0, 20),
    routes: routes.slice(0, MAX_OUTLINE_ROUTES),
    omitted: Math.max(0, routes.length - MAX_OUTLINE_ROUTES),
  };
}

// ---- a schema as rows ----

const LISTED = 12;
function limitsOf(shape: Shape): string | null {
  const parts: string[] = [];
  const { bounds } = shape;
  if (shape.values) parts.push(shape.values.slice(0, LISTED).map((v) => (typeof v === 'string' ? v : JSON.stringify(v))).join(', ') + (shape.values.length > LISTED ? ` … (${shape.values.length})` : ''));
  if (bounds.min !== null || bounds.max !== null) {
    const low = bounds.min === null ? '' : `${bounds.minOpen ? '> ' : '≥ '}${bounds.min}`;
    const high = bounds.max === null ? '' : `${bounds.maxOpen ? '< ' : '≤ '}${bounds.max}`;
    parts.push([low, high].filter(Boolean).join(', '));
  }
  const range = (low: number | null, high: number | null, what: string) => {
    if (low === null && high === null) return;
    parts.push(`${what} ${low ?? 0}${high === null ? '+' : ` – ${high}`}`);
  };
  range(bounds.minLength, bounds.maxLength, 'length');
  range(bounds.minItems, bounds.maxItems, 'items');
  if (bounds.multipleOf !== null) parts.push(`× ${bounds.multipleOf}`);
  if (shape.pattern !== null) parts.push(shape.pattern);
  return parts.length > 0 ? cut(parts.join('; '), 400) : null;
}

function typeText(shape: Shape, resolver: ContractResolver): string {
  if (shape.broken !== null) return '?';
  if (shape.never) return 'none';
  if (shape.variants) return shape.variants.slice(0, 6).map((parts) => schemaName(parts) ?? typeText(shapeOf(parts, resolver), resolver)).join(' | ') + (shape.variants.length > 6 ? ' | …' : '');
  if (shape.types === null) return 'any';
  return [...shape.types]
    .sort((a, b) => (a === 'null' ? 1 : b === 'null' ? -1 : 0))
    .map((type) => (type === 'array' && shape.items ? `${schemaName(shape.items) ?? (typesOnly(shapeOf(shape.items, resolver)) || 'any')}[]` : shape.format && (type === 'string' || type === 'number' || type === 'integer') ? `${type} (${shape.format})` : type))
    .join(' | ');
}
const typesOnly = (shape: Shape) => (shape.variants ? '' : [...(shape.types ?? [])].join(' | '));

function schemaRows(parts: SchemaParts, resolver: ContractResolver): { rows: SchemaRow[]; cut: boolean } {
  const rows: SchemaRow[] = [];
  let left = false;
  const walk = (at: SchemaParts, name: string, depth: number, required: boolean, above: ReadonlySet<object>): void => {
    if (rows.length >= MAX_SCHEMA_ROWS) {
      left = true;
      return;
    }
    const shape = shapeOf(at, resolver);
    const again = shape.holder !== null && above.has(shape.holder);
    rows.push({ depth, name, type: typeText(shape, resolver), required, schema: schemaName(at), description: cut(shape.description, MAX_FIELD_TEXT_CHARS), limits: limitsOf(shape), ...(again ? { again: true } : {}) });
    if (again || shape.broken !== null) return;
    if (depth >= MAX_SCHEMA_DEPTH) {
      if (shape.fields.size > 0 || shape.items || shape.variants) left = true;
      return;
    }
    const inner = shape.holder ? new Set([...above, shape.holder]) : above;
    inside(shape, depth, inner);
  };
  const inside = (shape: Shape, depth: number, above: ReadonlySet<object>): void => {
    for (const [name, parts] of shape.fields) walk(parts, name, depth + 1, shape.required.has(name), above);
    if (Array.isArray(shape.others)) walk(shape.others as SchemaParts, '*', depth + 1, false, above);
    if (shape.items) {
      // a list of objects shows the fields of its entries; a list of texts says so in its type
      const item = shapeOf(shape.items, resolver);
      if (item.fields.size > 0 || item.items || item.variants || item.values || Array.isArray(item.others)) walk(shape.items, '[]', depth + 1, false, above);
    }
    for (const [index, variant] of (shape.variants ?? []).entries()) walk(variant, `${index + 1}.`, depth + 1, false, above);
  };
  walk(parts, '', 0, false, new Set());
  return { rows, cut: left };
}

// ---- examples ----

/** A value a schema allows: its own example or default where it has one. */
function sampleOf(parts: SchemaParts, resolver: ContractResolver, above: ReadonlySet<object>, budget: { left: number }, depth = 0): Json | undefined {
  if (budget.left-- <= 0 || depth > MAX_SCHEMA_DEPTH) return undefined;
  const shape = shapeOf(parts, resolver);
  if (shape.example !== undefined) return shape.example;
  if (shape.fallback !== undefined) return shape.fallback;
  if (shape.values && shape.values.length > 0) return shape.values[0];
  if (shape.holder && above.has(shape.holder)) return undefined;
  const inner = shape.holder ? new Set([...above, shape.holder]) : above;
  if (shape.variants) return sampleOf(shape.variants[0]!, resolver, inner, budget, depth + 1);
  const type = shape.types === null ? null : ([...shape.types].find((t) => t !== 'null') ?? 'null');
  switch (type) {
    case 'object': {
      const made: JsonObject = {};
      for (const [name, one] of shape.fields) {
        const value = sampleOf(one, resolver, inner, budget, depth + 1);
        if (value !== undefined && name !== '__proto__') made[name] = value;
      }
      return made;
    }
    case 'array': {
      const item = shape.items ? sampleOf(shape.items, resolver, inner, budget, depth + 1) : undefined;
      return item === undefined ? [] : [item];
    }
    case 'integer':
    case 'number':
      return shape.bounds.min === null ? (shape.bounds.max === null || shape.bounds.max >= 1 ? 1 : shape.bounds.max) : shape.bounds.minOpen ? shape.bounds.min + 1 : shape.bounds.min;
    case 'boolean':
      return true;
    case 'null':
      return null;
    case 'string':
      return SAMPLES[shape.format ?? ''] ?? 'text';
    default:
      return undefined;
  }
}

const SAMPLES: Record<string, string> = {
  date: '2026-01-31',
  'date-time': '2026-01-31T09:30:00Z',
  time: '09:30:00Z',
  duration: 'PT1H',
  email: 'person@example.test',
  uuid: '018f3c5e-7b1a-7c3d-9e2f-0a1b2c3d4e5f',
  uri: 'https://example.test/orders/1',
  'uri-reference': '/orders/1',
  hostname: 'example.test',
  ipv4: '192.0.2.1',
  ipv6: '2001:db8::1',
};

function exampleText(value: Json): string {
  if (typeof value === 'string') return cut(value, MAX_EXAMPLE_CHARS)!;
  let text: string;
  try {
    text = JSON.stringify(value, null, 2);
  } catch {
    return '';
  }
  return cut(text, MAX_EXAMPLE_CHARS)!;
}

function givenExample(media: JsonObject, resolver: ContractResolver, path: string): Json | undefined {
  const one = field(media, 'example');
  if (one !== undefined) return one;
  const examples = field(media, 'examples');
  const first = listOf(examples)?.[0] ?? Object.values(objectOf(examples) ?? {})[0];
  if (first === undefined) return undefined;
  const at = open(resolver, first, path);
  if (!at) return first;
  // an Example Object, or (AsyncAPI) `{ headers, payload }`
  return field(at.value, 'value') ?? field(at.value, 'dataValue') ?? field(at.value, 'payload') ?? (Object.hasOwn(at.value, 'externalValue') ? undefined : first);
}

function bodyOf(type: string, schema: Json | undefined, media: JsonObject, resolver: ContractResolver, path: string): ContractBody {
  const parts: SchemaParts | null = schema === undefined ? null : [{ schema, path }];
  const { rows, cut: left } = parts ? schemaRows(parts, resolver) : { rows: [], cut: false };
  const given = givenExample(media, resolver, path);
  const shaped = given === undefined && parts ? shapeOf(parts, resolver) : null;
  const made = given === undefined && parts ? sampleOf(parts, resolver, new Set(), { left: 400 }) : undefined;
  const example = given ?? made;
  return { type, rows, cut: left, example: example === undefined ? null : exampleText(example), exampleMade: given === undefined && made !== undefined && shaped?.example === undefined };
}

function contentBodies(holder: { value: JsonObject; path: string }, resolver: ContractResolver): ContractBody[] {
  return Object.entries(objectOf(field(holder.value, 'content')) ?? {})
    .slice(0, 20)
    .map(([type, entry]) => {
      const media = objectOf(entry) ?? {};
      return bodyOf(type, field(media, 'schema') ?? field(media, 'itemSchema'), media, resolver, holder.path);
    });
}

function inputOf(where: string, name: string, value: JsonObject, path: string, resolver: ContractResolver, required: boolean): ContractInput {
  const content = objectOf(Object.values(objectOf(field(value, 'content')) ?? {})[0]);
  const schema = field(value, 'schema') ?? field(content, 'schema');
  const shape = schema === undefined ? null : shapeOf([{ schema, path }], resolver);
  return { in: where, name, required, type: shape ? typeText(shape, resolver) : 'any', limits: shape ? limitsOf(shape) : null, description: cut(textOf(field(value, 'description')) ?? shape?.description ?? null) };
}

function headersOf(holder: { value: JsonObject; path: string }, resolver: ContractResolver): ContractInput[] {
  return Object.entries(objectOf(field(holder.value, 'headers')) ?? {}).flatMap(([name, entry]) => {
    const at = open(resolver, entry, holder.path);
    return at ? [inputOf('header', name, at.value, at.path, resolver, field(at.value, 'required') === true)] : [];
  });
}

/** What one route of the list holds; null for an id the file does not have. */
export function contractRoute(path: string, source: ContractSource, id: string, others: ContractTexts = new Map()): ContractRouteDetails | null {
  if (!source.root || !source.format) return null;
  const resolver = contractResolver(path, source, others);
  if (source.format === 'asyncapi') {
    const one = asyncOperations(resolver).find((operation) => operation.label === id);
    if (!one) return null;
    return {
      ...eventSummary(resolver, one),
      description: cut(textOf(field(one.operation?.value, 'description')) ?? textOf(field(one.channel.value, 'description'))),
      inputs: Object.entries(objectOf(field(one.channel.value, 'parameters')) ?? {}).flatMap(([name, entry]) => {
        const at = open(resolver, entry, one.channel.path);
        if (!at) return [];
        const values = listOf(field(at.value, 'enum'));
        return [{ ...inputOf('path', name, at.value, at.path, resolver, true), type: 'string', ...(values ? { limits: values.map(String).join(', ') } : {}) }];
      }),
      body: null,
      outputs: one.messages.slice(0, 50).map((message) => ({
        name: message.name,
        description: cut(textOf(field(message.value, 'summary')) ?? textOf(field(message.value, 'description')) ?? textOf(field(message.value, 'title'))),
        headers: Object.entries(objectOf(field(objectOf(message.headers), 'properties')) ?? {}).map(([name, schema]) => inputOf('header', name, { schema }, message.path, resolver, (listOf(field(objectOf(message.headers), 'required')) ?? []).includes(name))),
        content: [message.schemaFormat === null ? bodyOf(message.contentType ?? '', message.payload, message.value, resolver, message.path) : { type: message.schemaFormat, rows: [], cut: false, example: message.payload === undefined ? null : exampleText(message.payload), exampleMade: false }],
      })),
      access: [],
    };
  }
  const route = httpRoutes(resolver).find((one) => one.summary.id === id);
  if (!route) return null;
  const { item, operation, summary } = route;
  const inputs = new Map<string, ContractInput>();
  for (const holder of [item.value, operation]) {
    for (const entry of listOf(field(holder, 'parameters')) ?? []) {
      const at = open(resolver, entry, item.path);
      const name = textOf(field(at?.value, 'name'));
      const where = textOf(field(at?.value, 'in'));
      if (at && name !== null && where !== null) inputs.set(`${where} ${name}`, inputOf(where, name, at.value, at.path, resolver, where === 'path' || field(at.value, 'required') === true));
    }
  }
  const body = open(resolver, field(operation, 'requestBody'), item.path);
  const security = listOf(field(operation, 'security')) ?? listOf(field(source.root, 'security')) ?? [];
  return {
    ...summary,
    description: cut(textOf(field(operation, 'description')) ?? textOf(field(item.value, 'description'))),
    inputs: [...inputs.values()],
    body: body ? { required: field(body.value, 'required') === true, description: cut(textOf(field(body.value, 'description'))), content: contentBodies(body, resolver) } : null,
    outputs: Object.entries(objectOf(field(operation, 'responses')) ?? {})
      .filter(([status]) => !status.startsWith('x-'))
      .flatMap(([status, entry]) => {
        const at = open(resolver, entry, item.path);
        return at ? [{ name: status, description: cut(textOf(field(at.value, 'description')) ?? textOf(field(at.value, 'summary'))), headers: headersOf(at, resolver), content: contentBodies(at, resolver) }] : [{ name: status, description: null, headers: [], content: [] }];
      }),
    access: security.map((way) => Object.keys(objectOf(way) ?? {}).join(' + ')).filter((way) => way !== ''),
  };
}

