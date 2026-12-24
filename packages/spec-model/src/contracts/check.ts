/**
 * The checks of an API contract (DSI-1), shown in the Checks tab each at its line: the text can be read, the file
 * follows its standard (`standard.ts`), every `$ref` leads somewhere allowed, and what the standards say in words
 * only: each path parameter is declared, and no route, operation name or parameter is there twice.
 */
import { CONTRACT_VERSIONS, checkStandard, standardKey } from './standard.ts';
import { contractResolver, refsOf, type ContractResolver, type ContractTexts, type RefFailure } from './refs.ts';
import { contractLanguage } from './files.ts';
import { notJsonAt } from './json-text.ts';
import { HTTP_METHODS, pathTemplate } from './routes.ts';
import { field, listOf, objectOf, readContract, textOf, type ContractProblem, type ContractProblemCode, type ContractSource, type Json, type JsonObject } from './source.ts';

/** The most problems of one contract (`omitted` counts the rest). */
export const MAX_CONTRACT_PROBLEMS = 500;

export interface ContractCheck {
  source: ContractSource;
  problems: ContractProblem[];
  omitted: number;
}

const REF_CODES: Record<RefFailure, ContractProblemCode> = {
  network: 'CONTRACT_REF_NETWORK',
  file: 'CONTRACT_REF_FILE',
  missing: 'CONTRACT_REF_MISSING',
  loop: 'CONTRACT_REF_LOOP',
  invalid: 'CONTRACT_REF_INVALID',
};
const REF_WORDS: Record<RefFailure, string> = {
  network: 'A reference to an address on the network is not allowed; nothing was fetched. Refer to this file or to another contract of the project.',
  file: 'The project has no contract with this file name.',
  missing: 'Nothing stands at this reference.',
  loop: 'This reference leads back to itself.',
  invalid: 'This reference cannot be read.',
};

const short = (text: string) => (text.length > 120 ? `${text.slice(0, 119)}…` : text);

export function checkContract(path: string, text: string, others: ContractTexts = new Map()): ContractCheck {
  const source = readContract(text);
  const problems = [...source.problems];
  const say = (code: ContractProblemCode, line: number, message: string, values: Record<string, string | number> = {}, severity: 'error' | 'warning' = 'error') => {
    problems.push({ code, severity, line, message, values });
  };

  if (source.root) {
    const mistake = contractLanguage(path) === 'json' ? notJsonAt(text) : null;
    if (mistake !== null) {
      problems.push({ code: 'CONTRACT_JSON', severity: 'error', ...source.placeOf(mistake), message: 'This is not JSON from here on, and the file name ends in .json.', values: {} });
    }
    if (!source.format) {
      const swagger = field(source.root, 'swagger');
      if (swagger !== undefined) say('CONTRACT_VERSION', source.lineAt(source.root, 'swagger'), `Swagger ${short(String(swagger))} is not supported. Use OpenAPI, one of: ${CONTRACT_VERSIONS.openapi}.`, { name: 'Swagger', version: short(String(swagger)), allowed: CONTRACT_VERSIONS.openapi });
      else say('CONTRACT_FORMAT', 1, 'The file does not describe an API: it has no "openapi" or "asyncapi" line.');
    } else {
      const key = standardKey(source.format, source.version ?? '');
      if (!key) {
        const name = source.format === 'openapi' ? 'OpenAPI' : 'AsyncAPI';
        say('CONTRACT_VERSION', source.lineAt(source.root, source.format), `${name} ${short(source.version ?? '')} is not supported. Use one of: ${CONTRACT_VERSIONS[source.format]}.`, { name, version: short(source.version ?? ''), allowed: CONTRACT_VERSIONS[source.format] });
      } else problems.push(...checkStandard(source));
      const resolver = contractResolver(path, source, others);
      checkRefs(resolver, say);
      if (source.format === 'openapi') checkRoutes(resolver, say, key !== '3.0');
    }
  }

  const seen = new Set<string>();
  const sorted = problems
    .filter((p) => {
      const id = `${p.code} ${p.line} ${p.column ?? ''} ${p.message}`;
      return seen.has(id) ? false : (seen.add(id), true);
    })
    .sort((a, b) => a.line - b.line || (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1) || a.code.localeCompare(b.code));
  return { source, problems: sorted.slice(0, MAX_CONTRACT_PROBLEMS), omitted: Math.max(0, sorted.length - MAX_CONTRACT_PROBLEMS) };
}

type Say = (code: ContractProblemCode, line: number, message: string, values?: Record<string, string | number>, severity?: 'error' | 'warning') => void;

function checkRefs(resolver: ContractResolver, say: Say): void {
  for (const { holder, ref } of refsOf(resolver.source.root)) {
    const found = resolver.resolve(holder);
    if (found.ok) continue;
    // a chain that breaks in another contract is that contract's problem, not this one's
    if (found.path !== resolver.path) continue;
    // a chain that breaks further on in this file is said there
    if (found.ref !== ref && found.failure !== 'loop') continue;
    say(REF_CODES[found.failure], resolver.source.lineAt(holder, '$ref'), REF_WORDS[found.failure], { ref: short(ref) });
  }
}

/** The names in `{…}` of a path, in order. */
function pathNames(path: string): string[] {
  return [...path.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]!);
}

const SCHEMA_TYPES = new Set(['array', 'boolean', 'integer', 'null', 'number', 'object', 'string']);

function checkRoutes(resolver: ContractResolver, say: Say, schemas: boolean): void {
  const { source } = resolver;
  const paths = objectOf(field(source.root, 'paths'));
  const operations = new Map<string, string>();
  const templates = new Map<string, string>();
  const parametersOf = (holder: JsonObject): Array<{ name: string; in: string; line: number }> => {
    const list = listOf(field(holder, 'parameters')) ?? [];
    const found: Array<{ name: string; in: string; line: number }> = [];
    list.forEach((entry, index) => {
      const parameter = resolver.resolve(entry);
      const value = parameter.ok ? objectOf(parameter.value) : null;
      const name = textOf(field(value, 'name'));
      const where = textOf(field(value, 'in'));
      if (name === null || where === null) return;
      const line = source.lineAt(list, index);
      if (found.some((p) => p.name === name && p.in === where)) say('CONTRACT_DUPLICATE_PARAMETER', line, `The parameter "${short(name)}" (${where}) is here twice.`, { name: short(name), in: where });
      else found.push({ name, in: where, line });
    });
    return found;
  };

  for (const [path, item] of Object.entries(paths ?? {})) {
    if (!path.startsWith('/')) continue;
    const template = pathTemplate(path);
    const first = templates.get(template);
    if (first !== undefined) say('CONTRACT_DUPLICATE_ROUTE', source.lineAt(paths!, path), `"${short(path)}" is the same route as "${short(first)}".`, { path: short(path), other: short(first) });
    else templates.set(template, path);
    const at = resolver.resolve(item);
    const value = at.ok ? objectOf(at.value) : null;
    // a path item of another contract is checked there
    if (!value || (at.ok && at.path !== resolver.path)) continue;
    const names = new Set(pathNames(path));
    const shared = parametersOf(value);
    for (const method of HTTP_METHODS) {
      const operation = objectOf(field(value, method));
      if (!operation) continue;
      const id = textOf(field(operation, 'operationId'));
      const route = `${method.toUpperCase()} ${path}`;
      if (id !== null) {
        const other = operations.get(id);
        if (other !== undefined) say('CONTRACT_DUPLICATE_OPERATION', source.lineAt(operation, 'operationId'), `The operationId "${short(id)}" is already the one of ${short(other)}.`, { id: short(id), other: short(other) });
        else operations.set(id, route);
      }
      const own = parametersOf(operation);
      const declared = new Set([...shared, ...own].filter((p) => p.in === 'path').map((p) => p.name));
      for (const name of names) {
        if (!declared.has(name)) say('CONTRACT_PATH_PARAMETER', source.lineAt(value, method), `The path has {${short(name)}}, but ${short(route)} declares no path parameter with this name.`, { name: short(name), route: short(route), declared: 0 });
      }
      for (const parameter of own) {
        if (parameter.in === 'path' && !names.has(parameter.name)) say('CONTRACT_PATH_PARAMETER', parameter.line, `The path parameter "${short(parameter.name)}" is not in the path "${short(path)}".`, { name: short(parameter.name), route: short(path), declared: 1 });
      }
    }
    for (const parameter of shared) {
      if (parameter.in === 'path' && !names.has(parameter.name)) say('CONTRACT_PATH_PARAMETER', parameter.line, `The path parameter "${short(parameter.name)}" is not in the path "${short(path)}".`, { name: short(parameter.name), route: short(path), declared: 1 });
    }
  }
  if (schemas) checkSchemas(source, say);
}

/** Where OpenAPI 3.1 and later hold JSON Schemas: its published schema leaves them unread, so their `type`, `required` and `properties` are looked at here. */
function checkSchemas(source: ContractSource, say: Say): void {
  const seen = new Set<object>();
  const schema = (value: Json | undefined, parent: object, key: string | number): void => {
    if (value === undefined || typeof value === 'boolean') return;
    const object = objectOf(value);
    if (!object) {
      say('CONTRACT_TYPE', source.lineAt(parent, key), 'This must be: object, boolean.', { type: 'object, boolean' });
      return;
    }
    if (seen.has(object)) return;
    seen.add(object);
    const type = field(object, 'type');
    if (type !== undefined) {
      for (const one of listOf(type) ?? [type]) {
        if (typeof one === 'string' && SCHEMA_TYPES.has(one)) continue;
        const shown = short(typeof one === 'string' ? one : JSON.stringify(one));
        const allowed = [...SCHEMA_TYPES].join(', ');
        say('CONTRACT_VALUE', source.lineAt(object, 'type'), `"${shown}" is not one of: ${allowed}.`, { value: shown, allowed });
      }
    }
    const required = field(object, 'required');
    if (required !== undefined && !(listOf(required)?.every((name) => typeof name === 'string') ?? false)) {
      say('CONTRACT_TYPE', source.lineAt(object, 'required'), 'This must be: a list of field names.', { type: 'array' });
    }
    for (const key of ['properties', 'patternProperties', '$defs', 'dependentSchemas']) {
      const named = field(object, key);
      if (named === undefined) continue;
      const map = objectOf(named);
      if (!map) say('CONTRACT_TYPE', source.lineAt(object, key), 'This must be: object.', { type: 'object' });
      else for (const [name, child] of Object.entries(map)) schema(child, map, name);
    }
    for (const key of ['items', 'additionalProperties', 'not', 'if', 'then', 'else', 'contains', 'propertyNames', 'unevaluatedItems', 'unevaluatedProperties']) {
      if (Object.hasOwn(object, key)) schema(object[key], object, key);
    }
    for (const key of ['allOf', 'oneOf', 'anyOf', 'prefixItems']) {
      const list = field(object, key);
      if (list === undefined) continue;
      const parts = listOf(list);
      if (!parts) say('CONTRACT_TYPE', source.lineAt(object, key), 'This must be: array.', { type: 'array' });
      else parts.forEach((part, index) => schema(part, parts, index));
    }
  };
  const visited = new Set<object>();
  /** Every `schema` field and every entry of `components.schemas`. */
  const walk = (value: Json): void => {
    if (value === null || typeof value !== 'object' || visited.has(value)) return;
    visited.add(value);
    if (Array.isArray(value)) {
      value.forEach(walk);
      return;
    }
    for (const [key, child] of Object.entries(value)) {
      if (key === 'example' || key === 'examples' || key === 'default' || key.startsWith('x-')) continue;
      if (key === 'schema') schema(child, value, key);
      else walk(child);
    }
  };
  const root = source.root!;
  for (const [key, child] of Object.entries(root)) if (key !== 'components') walk(child);
  const components = objectOf(field(root, 'components'));
  for (const [key, child] of Object.entries(components ?? {})) {
    const named = objectOf(child);
    if (key === 'schemas' && named) for (const [name, one] of Object.entries(named)) schema(one, named, name);
    else walk(child);
  }
}
