/**
 * An API contract against the published schema of its standard (DSI-1): OpenAPI 3.0, 3.1 and
 * 3.2 (`@readme/openapi-schemas`) and AsyncAPI 2.6, 3.0 and 3.1 (`@asyncapi/specs`), read by `@cfworker/json-schema`.
 *
 * Why these and not `@scalar/openapi-parser`, `@apidevtools/swagger-parser` or `@asyncapi/parser`: all three build
 * their validator with `new Function` (Ajv), which the web app's content security policy refuses, and the last one is
 * 3 MB with a client for the network. The schemas are the same files those readers use, and this validator interprets
 * them.
 *
 * A JSON Schema validator lists every way a value could have been right; `reduce` keeps what a person has to change:
 * the branch the value was meant for, each unknown or missing field once, and the allowed values together.
 *
 * This module holds 400 KB of schemas. Only the checks import it (`checks.ts`), never the reading view or the
 * comparison.
 */
import { dereference, format, Validator, type OutputUnit, type Schema, type SchemaDraft } from '@cfworker/json-schema';
import { openapi } from '@readme/openapi-schemas';
import asyncapi26 from '@asyncapi/specs/schemas/2.6.0.json';
import asyncapi30 from '@asyncapi/specs/schemas/3.0.0.json';
import asyncapi31 from '@asyncapi/specs/schemas/3.1.0.json';
import { pointerKeys, type ContractFormat } from './files.ts';
import { field, listOf, objectOf, type ContractProblem, type ContractProblemCode, type ContractSource, type Json, type JsonObject } from './source.ts';

/** The errors of the validator looked at, and the problems listed. */
const MAX_ERRORS_READ = 4000;
const MAX_STANDARD_PROBLEMS = 200;

interface Standard {
  schema: unknown;
  draft: SchemaDraft;
}

/** `major.minor` to its schema. */
const STANDARDS: Record<ContractFormat, Record<string, Standard>> = {
  openapi: { '3.0': { schema: openapi.v3, draft: '4' }, '3.1': { schema: openapi.v31, draft: '2020-12' }, '3.2': { schema: openapi.v32, draft: '2020-12' } },
  asyncapi: { '2': { schema: asyncapi26, draft: '7' }, '3.0': { schema: asyncapi30, draft: '7' }, '3.1': { schema: asyncapi31, draft: '7' } },
};

/**
 * Whether JavaScript reads a `pattern`. The validator asks with the `u` flag, which refuses a backslash that is not needed:
 * `^\d{4}\-\d{2}$` stands in many contracts that programs in other languages check. Such a sign is itself. A letter that has no meaning
 * after a backslash is refused all the same, since the `\Z` of Python would be a `Z` here.
 */
function isPattern(text: string): boolean {
  const plain = text.replace(/\\(.)/gsu, (escape, sign: string) => (/[\w^$\\.*+?()[\]{}|/]/u.test(sign) ? escape : sign === '-' ? '\\x2d' : sign));
  try {
    new RegExp(plain, 'u');
    return true;
  } catch {
    return false;
  }
}
format.regex = isPattern;

/** Keywords whose value `checkRefs` reads itself: the published schema only knows the form of an address. */
const CHECKED_ELSEWHERE = new Set(['$ref']);

/** The versions the checks know, as the messages name them. */
export const CONTRACT_VERSIONS: Record<ContractFormat, string> = { openapi: '3.0, 3.1, 3.2', asyncapi: '2.0 – 2.6, 3.0, 3.1' };

interface Loaded {
  validator: Validator;
  schema: Schema;
  lookup: Record<string, Schema | boolean>;
}
const loaded = new Map<Standard, Loaded>();

function load(standard: Standard): Loaded {
  let made = loaded.get(standard);
  if (!made) {
    const schema = standard.schema as Schema;
    const lookup = dereference(schema);
    made = { validator: new Validator(schema, standard.draft, false), schema, lookup };
    loaded.set(standard, made);
  }
  return made;
}

/** The key of {@link STANDARDS} for a version, or null for one the checks do not know. */
export function standardKey(format: ContractFormat, version: string): string | null {
  const match = /^(\d+)\.(\d+)(?:\.\d+)?(?:-[0-9A-Za-z.-]+)?$/.exec(version.trim());
  if (!match) return null;
  const key = format === 'asyncapi' && match[1] === '2' && Number(match[2]) <= 6 ? '2' : `${match[1]}.${match[2]}`;
  return Object.hasOwn(STANDARDS[format], key) ? key : null;
}

interface Issue {
  keys: string[];
  /** The field of the value at `keys` it is about (a missing or unknown one). */
  code: ContractProblemCode;
  message: string;
  values: Record<string, string | number>;
  /** A field of the value: the line is its key's. */
  key?: string;
}

const COMPOSITE = new Set(['oneOf', 'anyOf', 'allOf', 'if', 'not', '$ref', '$dynamicRef', '$recursiveRef', 'dependentSchemas', 'properties', 'patternProperties', 'items', 'prefixItems', 'contains', 'additionalItems', 'propertyNames', 'false']);
const NAMED = /[Pp]roperty "((?:[^"\\]|\\.|"(?! (?:does|matches|is))(?!\.$))*)"/;

const locationKeys = (location: string): string[] => {
  const keys = pointerKeys(location.replace(/^#/, '')) ?? [];
  return keys.map((key) => {
    try {
      return decodeURIComponent(key);
    } catch {
      return key;
    }
  });
};

const short = (text: string) => (text.length > 120 ? `${text.slice(0, 119)}…` : text);
const shown = (value: unknown) => short(typeof value === 'string' ? value : JSON.stringify(value));

/** The schema an error's `keywordLocation` stands for, without its last part (the keyword). */
function schemaAt(standard: Loaded, location: string): JsonObject | null {
  let schema: unknown = standard.schema;
  for (const key of locationKeys(location).slice(0, -1)) {
    if (key === '$ref' || key === '$dynamicRef') {
      const ref: unknown = (schema as Schema)?.__absolute_ref__ ?? (schema as Schema)?.[key];
      schema = typeof ref === 'string' ? standard.lookup[ref] : null;
    } else if (key === 'then' || key === 'else' || schema === null || typeof schema !== 'object') schema = (schema as Record<string, unknown> | null)?.[key];
    else schema = (schema as Record<string, unknown>)[key];
    if (schema === null || schema === undefined || typeof schema !== 'object') return null;
  }
  return schema as JsonObject;
}

const isUnder = (location: string, parent: string) => location === parent || location.startsWith(`${parent}/`);

/** How badly a branch of `oneOf`/`anyOf` fits, worst part first: not this branch at all, other names, another kind of value. */
function misfit(branch: readonly OutputUnit[], at: string): [number, number, number, number] {
  let demands = 0;
  let names = 0;
  let kinds = 0;
  let here = 0;
  for (const error of branch) {
    if (error.instanceLocation === at) {
      if (error.keyword === 'required' && /property "(?:\$ref|oneOf)"/.test(error.error)) demands++;
      if (error.keyword === 'type') kinds++;
      if (!COMPOSITE.has(error.keyword)) here++;
    } else if ((error.keyword === 'enum' || error.keyword === 'const') && !error.instanceLocation.slice(at.length + 1).includes('/')) names++;
  }
  // a branch meant for another value (`in: query` where the value says something else) is not measured by what it lacks
  return names > 0 ? [demands, kinds, 1, 0] : [demands, kinds, 0, here];
}

const less = (a: readonly number[], b: readonly number[]): number => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
  return 0;
};

/** The errors that say what to change (see the head of this file). */
function reduce(standard: Loaded, errors: readonly OutputUnit[], root: JsonObject): Issue[] {
  const dropped = new Set<OutputUnit>();
  /** Errors of branches that fit equally well: one of them holds, not all. */
  const either = new Map<OutputUnit, string>();
  // the innermost first: what is left of a branch says how well it fits
  for (let i = errors.length - 1; i >= 0; i--) {
    const composite = errors[i]!;
    if (dropped.has(composite) || (composite.keyword !== 'oneOf' && composite.keyword !== 'anyOf')) continue;
    const branches = new Map<string, OutputUnit[]>();
    // an error follows the composite it belongs to
    for (let j = i + 1; j < errors.length; j++) {
      const error = errors[j]!;
      if (dropped.has(error) || error.keyword === 'false' || !error.keywordLocation.startsWith(`${composite.keywordLocation}/`)) continue;
      if (!isUnder(error.instanceLocation, composite.instanceLocation)) continue;
      const index = error.keywordLocation.slice(composite.keywordLocation.length + 1).split('/', 1)[0]!;
      const list = branches.get(index);
      if (list) list.push(error);
      else branches.set(index, [error]);
    }
    if (branches.size === 0) continue;
    const ranked = [...branches.values()].map((branch) => ({ branch, score: misfit(branch, composite.instanceLocation) }));
    const best = ranked.reduce((a, b) => (less(b.score, a.score) < 0 ? b : a)).score;
    for (const { branch, score } of ranked) {
      if (less(score, best) > 0) for (const error of branch) dropped.add(error);
      else if (best[2] > 0) {
        if (ranked.length > 1) for (const error of branch) if (error.instanceLocation === composite.instanceLocation && !COMPOSITE.has(error.keyword)) dropped.add(error);
      } else if (ranked.length > 1) for (const error of branch) either.set(error, `${composite.keywordLocation} ${composite.instanceLocation}`);
    }
  }

  const issues: Issue[] = [];
  const said = new Map<string, Issue>();
  const add = (id: string, issue: Issue) => {
    if (said.has(id)) return;
    said.set(id, issue);
    issues.push(issue);
  };
  const valueAt = (keys: readonly string[]): Json | undefined => {
    let value: Json | undefined = root;
    for (const key of keys) value = listOf(value) ? listOf(value)![Number(key)] : field(objectOf(value), key);
    return value;
  };

  for (const error of errors) {
    if (dropped.has(error) || (COMPOSITE.has(error.keyword) && error.keyword !== 'not')) continue;
    const keys = locationKeys(error.instanceLocation);
    const at = error.instanceLocation;
    const schema = schemaAt(standard, error.keywordLocation);
    if (error.keyword === 'required') {
      const name = NAMED.exec(error.error)?.[1] ?? '';
      if (name === '' || (name === '$ref' && objectOf(valueAt(keys)) === null)) continue;
      if (name === 'default' && keys.at(-1) === 'responses') {
        // OpenAPI 3.1 and 3.2 write "at least one answer" as "a default when there is no status"
        add(`other ${at}`, { keys, code: 'CONTRACT_STANDARD', message: 'This does not follow the standard (minProperties).', values: { rule: 'minProperties', name: 'responses' } });
        continue;
      }
      const group = either.get(error);
      const known = group ? said.get(`required ${group}`) : undefined;
      if (known) {
        // one of several is missing: they are named together
        const names = String(known.values.name).split(', ');
        if (!names.includes(name)) known.values = { ...known.values, name: [...names, name].join(', ') };
        known.message = `One of these is missing here: ${known.values.name}.`;
        known.values.oneOf = 1;
      } else add(group ? `required ${group}` : `required ${at} ${name}`, { keys, code: 'CONTRACT_REQUIRED', message: `"${name}" is missing here.`, values: { name } });
      continue;
    }
    if (error.keyword === 'additionalProperties' || error.keyword === 'unevaluatedProperties') {
      if (schema?.[error.keyword] !== false) continue;
      const name = NAMED.exec(error.error)?.[1] ?? '';
      const value = objectOf(valueAt(keys));
      if (!value || !Object.hasOwn(value, name)) continue;
      // `unevaluatedProperties` also lists fields the schema knows when something else is wrong in them or beside them
      if (error.keyword === 'unevaluatedProperties' && isKnown(schema, name)) continue;
      if (keys.length === 1 && keys[0] === 'paths') {
        if (name.startsWith('/')) continue;
        add(`path ${name}`, { keys, key: name, code: 'CONTRACT_PATTERN', message: `A path starts with "/": "${short(name)}".`, values: { value: short(name), path: 1 } });
        continue;
      }
      add(`unknown ${at} ${name}`, { keys, key: name, code: 'CONTRACT_UNKNOWN', message: `"${short(name)}" is not known here.`, values: { name: short(name) } });
      continue;
    }
    if (error.keyword === 'type') {
      const type = schema?.type;
      const wanted = (Array.isArray(type) ? type : [type]).filter((t): t is string => typeof t === 'string').join(', ');
      if (said.has(`value ${at}`)) continue;
      add(`type ${at}`, { keys, code: 'CONTRACT_TYPE', message: `This must be: ${wanted}.`, values: { type: wanted } });
      continue;
    }
    if (error.keyword === 'enum' || error.keyword === 'const') {
      const allowed = (error.keyword === 'const' ? [schema?.const] : (listOf(schema?.enum) ?? [])).map(shown);
      const known = said.get(`value ${at}`);
      if (known) {
        const values = [...new Set([...String(known.values.allowed).split(', '), ...allowed])];
        known.values = { ...known.values, allowed: values.join(', ') };
        known.message = `"${known.values.value}" is not one of: ${values.join(', ')}.`;
      } else {
        const value = shown(valueAt(keys));
        add(`value ${at}`, { keys, code: 'CONTRACT_VALUE', message: `"${value}" is not one of: ${allowed.join(', ')}.`, values: { value, allowed: allowed.join(', ') } });
      }
      continue;
    }
    if (error.keyword === 'pattern' || error.keyword === 'format') {
      if (CHECKED_ELSEWHERE.has(keys.at(-1) ?? '')) continue;
      if (said.has(`value ${at}`)) continue;
      const value = shown(valueAt(keys));
      add(`value ${at}`, { keys, code: 'CONTRACT_PATTERN', message: `"${value}" does not have the form that is needed here.`, values: { value } });
      continue;
    }
    add(`other ${at}`, { keys, code: 'CONTRACT_STANDARD', message: `This does not follow the standard (${error.keyword}).`, values: { rule: error.keyword, name: short(keys.findLast((key) => !/^\d+$/.test(key)) ?? 'openapi') } });
  }

  // a count (`minProperties`) beside a missing field says the same thing again
  const plain = (issue: Issue) => issue.keys.map((key) => `/${key}`).join('');
  const missing = new Set(issues.filter((issue) => issue.code === 'CONTRACT_REQUIRED').map(plain));
  issues.splice(0, issues.length, ...issues.filter((issue) => issue.code !== 'CONTRACT_STANDARD' || !missing.has(plain(issue))));

  // a composite no part of which was said (`not`, a branch with nothing to name)
  const saidAt = issues.map((issue) => `#${issue.keys.map((key) => `/${key}`).join('')}${issue.key === undefined ? '' : `/${issue.key}`}`);
  if (issues.length === 0 && errors.length > 0) {
    const last = errors.reduce((a, b) => (b.instanceLocation.length > a.instanceLocation.length ? b : a));
    issues.push({ keys: locationKeys(last.instanceLocation), code: 'CONTRACT_STANDARD', message: `This does not follow the standard (${last.keyword}).`, values: { rule: last.keyword } });
  } else {
    for (const error of errors) {
      if (dropped.has(error) || (error.keyword !== 'oneOf' && error.keyword !== 'anyOf')) continue;
      const at = `#${locationKeys(error.instanceLocation).map((key) => `/${key}`).join('')}`;
      if (saidAt.some((said) => isUnder(said, at))) continue;
      saidAt.push(at);
      issues.push({ keys: locationKeys(error.instanceLocation), code: 'CONTRACT_STANDARD', message: `This does not follow the standard (${error.keyword}).`, values: { rule: error.keyword } });
    }
  }
  return issues;
}

/** A field an object of the OpenAPI 3.1 schema names itself, or takes from a schema it includes. */
function isKnown(schema: JsonObject, name: string, depth = 0): boolean {
  if (objectOf(schema.properties) && Object.hasOwn(schema.properties as JsonObject, name)) return true;
  for (const pattern of Object.keys(objectOf(schema.patternProperties) ?? {})) if (new RegExp(pattern, 'u').test(name)) return true;
  if (depth > 3) return false;
  const included: Json[] = [schema.then, schema.else, ...(listOf(schema.allOf) ?? []), ...Object.values(objectOf(schema.dependentSchemas) ?? {}), ...Object.values(objectOf(schema.$defs) ?? {})].filter((v): v is Json => v !== undefined);
  return included.some((part) => objectOf(part) !== null && isKnown(part as JsonObject, name, depth + 1));
}

/** The problems of a contract against its standard, each at its line; empty for a version `standardKey` does not know. */
export function checkStandard(source: ContractSource): ContractProblem[] {
  if (!source.root || !source.format || !source.version) return [];
  const key = standardKey(source.format, source.version);
  if (!key) return [];
  const standard = load(STANDARDS[source.format][key]!);
  // the 2.6 schema reads every 2.x file (each minor version only added to the one before); it accepts its own number only
  const instance = source.format === 'asyncapi' && key === '2' ? { ...source.root, asyncapi: '2.6.0' } : source.root;
  const result = standard.validator.validate(instance);
  if (result.valid) return [];
  const problems: ContractProblem[] = [];
  for (const issue of reduce(standard, result.errors.slice(0, MAX_ERRORS_READ), source.root).slice(0, MAX_STANDARD_PROBLEMS)) {
    problems.push({ code: issue.code, severity: 'error', line: source.lineOf(issue.key === undefined ? issue.keys : [...issue.keys, issue.key]), message: issue.message, values: issue.values });
  }
  return problems;
}
