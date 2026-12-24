/**
 * An API as those who call it see it (IMP-4): its routes, its addresses and the names of its fields, which is what is
 * looked for in the code of other systems; and what a change of the description means for one of them.
 */
import { asyncOperations, type ContractChange } from './compare.ts';
import { contractResolver, type ContractResolver, type ContractTexts } from './refs.ts';
import { HTTP_METHODS, pathTemplate } from './routes.ts';
import { field, listOf, objectOf, readContract, textOf, type Json, type JsonObject } from './source.ts';

/** The most of each that is answered; `omitted` counts the routes past it. */
export const SURFACE_LIMITS = { routes: 2000, fields: 5000, servers: 20, nameChars: 200, pathChars: 1000 } as const;

export interface SurfaceRoute {
  /** `GET /orders/{id}`, `sends orders.created`: as the description has it. */
  id: string;
  /** The same for a route whose parameters have other names: `GET /orders/{}`. */
  key: string;
  /** Lower case; null for a channel. */
  method: string | null;
  path: string;
  operationId: string | null;
  deprecated: boolean;
  /** Places in the surface's `fields`: what the route takes and answers. Null where that is not known. */
  fields: number[] | null;
  /** The parameters of its path that take only numbers, where there are any: a word in their place is another route. */
  numbers?: string[];
}

export interface ApiSurface {
  title: string;
  servers: string[];
  routes: SurfaceRoute[];
  omitted: number;
  /** Names of fields, parameters and headers. */
  fields: string[];
}

const names = (text: string | null, max: number): text is string => text !== null && text.trim() !== '' && text.length <= max && !/\p{Cc}/u.test(text);

/** Every name under `properties`, and of every parameter and header, wherever in the file it stands. */
function fieldsIn(root: JsonObject, into: Set<string>): void {
  const seen = new Set<object>();
  const waiting: Json[] = [root];
  const add = (name: string | null) => {
    if (into.size < SURFACE_LIMITS.fields && names(name, SURFACE_LIMITS.nameChars)) into.add(name);
  };
  while (waiting.length > 0) {
    const value = waiting.pop()!;
    if (value === null || typeof value !== 'object' || seen.has(value)) continue;
    seen.add(value);
    const object = objectOf(value);
    for (const key of ['properties', 'headers']) for (const name of Object.keys(objectOf(field(object, key)) ?? {})) add(name);
    if (textOf(field(object, 'in')) !== null) add(textOf(field(object, 'name')));
    waiting.push(...Object.values(value));
  }
}

/** What is read of the values below one route, and of those below all routes together. */
const ROUTE_VALUES = 20_000;
const ALL_VALUES = 1_000_000;

/** The same names of one route: those of its own parameters, body and answers, also where these are referred to. Null past the limits. */
function fieldsOfRoute(resolver: ContractResolver, parts: readonly Json[], from: string, left: { values: number }): Set<string> | null {
  const into = new Set<string>();
  const seen = new Set<object>();
  const waiting = parts.map((value) => ({ value, path: from }));
  let read = 0;
  while (waiting.length > 0) {
    const next = waiting.pop()!;
    if (next.value === null || typeof next.value !== 'object') continue;
    const found = resolver.resolve(next.value, next.path);
    if (!found.ok || found.value === null || typeof found.value !== 'object' || seen.has(found.value)) continue;
    if (++read > ROUTE_VALUES || --left.values < 0) return null;
    seen.add(found.value);
    const object = objectOf(found.value);
    for (const key of ['properties', 'headers']) for (const name of Object.keys(objectOf(field(object, key)) ?? {})) into.add(name);
    const parameter = textOf(field(object, 'in')) === null ? null : textOf(field(object, 'name'));
    if (parameter !== null) into.add(parameter);
    for (const value of Object.values(found.value)) waiting.push({ value, path: found.path });
  }
  return into;
}

const NUMBER_TYPES: ReadonlySet<string> = new Set(['integer', 'number']);

/** The parameters of a route's path that take only numbers. OpenAPI 3.1 can say `["integer", "string"]` with a pattern of digits. */
function numbersOf(resolver: ContractResolver, lists: readonly (Json | undefined)[], from: string): string[] {
  const out = new Map<string, boolean>();
  for (const list of lists) {
    for (const one of listOf(list) ?? []) {
      const found = resolver.resolve(one, from);
      const parameter = found.ok ? objectOf(found.value) : null;
      const name = textOf(field(parameter, 'name'));
      if (!found.ok || name === null || textOf(field(parameter, 'in')) !== 'path') continue;
      const type = resolver.resolve(field(parameter, 'schema') ?? parameter, found.path);
      const schema = type.ok ? objectOf(type.value) : null;
      const written = field(schema, 'type');
      const types = (listOf(written) ?? [written]).flatMap((t) => textOf(t) ?? []);
      out.set(name, types.some((t) => NUMBER_TYPES.has(t)) && (!types.includes('string') || textOf(field(schema, 'pattern')) !== null));
    }
  }
  return [...out].flatMap(([name, isNumber]) => (isNumber ? [name] : []));
}

/** The surface of the description at `path`; null when it cannot be read. */
export function apiSurface(path: string, text: string, others: ContractTexts = new Map()): ApiSurface | null {
  const source = readContract(text);
  if (!source.root || !source.format) return null;
  const resolver = contractResolver(path, source, others);
  const { root } = source;
  const routes: SurfaceRoute[] = [];
  const keys = new Set<string>();
  const own = new Map<SurfaceRoute, Set<string>>();
  const left = { values: ALL_VALUES };
  const add = (route: Omit<SurfaceRoute, 'fields'>, parts: readonly Json[] = [], from = path) => {
    if (keys.has(route.key) || route.path.length > SURFACE_LIMITS.pathChars) return;
    keys.add(route.key);
    const kept: SurfaceRoute = { ...route, fields: null };
    routes.push(kept);
    const names = parts.length > 0 && routes.length <= SURFACE_LIMITS.routes ? fieldsOfRoute(resolver, parts, from, left) : null;
    if (names) own.set(kept, names);
  };
  if (source.format === 'openapi') {
    for (const [at, entry] of Object.entries(objectOf(field(root, 'paths')) ?? {})) {
      const found = at.startsWith('/') ? resolver.resolve(entry) : null;
      const item = found?.ok ? objectOf(found.value) : null;
      for (const method of HTTP_METHODS) {
        const operation = objectOf(field(item, method));
        if (!operation) continue;
        const name = method.toUpperCase();
        // what the operation says of a parameter counts before what its path says
        const numbers = at.includes('{') ? numbersOf(resolver, [field(item, 'parameters'), field(operation, 'parameters')], found!.path) : [];
        add({ id: `${name} ${at}`, key: `${name} ${pathTemplate(at)}`, method, path: at, operationId: textOf(field(operation, 'operationId')), deprecated: field(operation, 'deprecated') === true, ...(numbers.length > 0 ? { numbers } : {}) }, [operation, field(item, 'parameters') ?? null], found!.path);
      }
    }
  } else for (const one of asyncOperations(resolver)) add({ id: one.label, key: pathTemplate(one.label), method: null, path: one.address, operationId: null, deprecated: false });
  const fields = new Set<string>();
  fieldsIn(root, fields);
  for (const other of others.keys()) {
    const read = resolver.sourceOf(other)?.root;
    if (read) fieldsIn(read, fields);
  }
  const places = new Map([...fields].map((name, i) => [name, i]));
  for (const [route, names] of own) route.fields = [...names].flatMap((name) => places.get(name) ?? []);
  const servers = field(root, 'servers');
  return {
    title: (textOf(field(objectOf(field(root, 'info')), 'title')) ?? '').slice(0, 300),
    servers: (listOf(servers) ?? [])
      .map((s) => textOf(field(objectOf(s), 'url')))
      .filter((s) => names(s, 300))
      .slice(0, SURFACE_LIMITS.servers),
    routes: routes.slice(0, SURFACE_LIMITS.routes),
    omitted: Math.max(0, routes.length - SURFACE_LIMITS.routes),
    fields: [...fields],
  };
}

/** The key of the route a change names: without the names of its parameters, and for a callback the route it belongs to. */
export const routeKeyOf = (route: string): string => pathTemplate(route.split(' → ', 1)[0]!);

/**
 * What a change means for a program that calls its route: `route`, it is touched whatever it reads; `field`, it is touched
 * when it reads the field `name`; `send`, it is touched until it sends `name`.
 */
export type ChangeReach = { kind: 'route' } | { kind: 'field' | 'send'; name: string };

/** The field a place ends with: `items[].price` is `price`. */
const lastOf = (trail: string): string | null => trail.replace(/(?:\[\])+$/, '').split('.').at(-1)!.replace(/(?:\[\])+$/, '') || null;

export function reachOf(change: Pick<ContractChange, 'rule' | 'messageKey' | 'values' | 'where' | 'trail'>): ChangeReach {
  const { rule, messageKey, where, trail } = change;
  const named = typeof change.values.name === 'string' && change.values.name !== '*' ? change.values.name : null;
  if (rule === 'input-required') return named ? { kind: 'send', name: named } : { kind: 'route' };
  if (where.part === 'route' || where.part === 'access' || rule === 'status-removed' || rule === 'content-type-removed' || messageKey === 'variantRemoved' || messageKey === 'variantAdded') return { kind: 'route' };
  const name = named ?? lastOf(trail) ?? (['query', 'path', 'header', 'cookie', 'answerHeader'].includes(where.part) ? (where.name ?? null) : null);
  return name === null || name === '*' ? { kind: 'route' } : { kind: 'field', name };
}

/** Whether a caller has to change: `yes`, or `maybe` where its code does not say. `reads`: whether it names the field near its call. */
export const isTouched = (reach: ChangeReach, reads: boolean): 'yes' | 'maybe' => (reach.kind === 'route' || (reach.kind === 'field') === reads ? 'yes' : 'maybe');
