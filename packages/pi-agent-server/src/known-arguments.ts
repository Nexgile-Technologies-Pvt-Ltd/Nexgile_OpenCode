/**
 * What is allowed is what runs. A model can write names into a call that the tool does not have, such as a second name for the file, and the tool passes
 * over them in silence. The rules, the question for the person and the chat know several names for the same thing (`path` and `file_path`, `newText` and
 * `new_string`), and would look at the other one. So a call of our own tools keeps only what its tool knows, before anybody judges it, and what was
 * judged is what the tool gets.
 */

import { withPlainPaths } from '../../shared/src/utils/file-place.ts';

/** Words about the call, which no rule reads: what it is for. */
const ABOUT = new Set(['_intent', '_displayName', 'description']);
/** The tools whose file the rules call `file_path` */
const CHANGES_A_FILE = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function onlyKnown(value: unknown, schema: unknown, isCall: boolean): unknown {
  if (!isRecord(schema)) return value;
  if (Array.isArray(value)) return isRecord(schema.items) ? value.map((one) => onlyKnown(one, schema.items, false)) : value;
  const properties = schema.properties;
  if (!isRecord(value) || !isRecord(properties)) return value;
  return Object.fromEntries(Object.entries(value).flatMap(([name, one]) => {
    if (Object.hasOwn(properties, name)) return [[name, onlyKnown(one, properties[name], false)]];
    return isCall && ABOUT.has(name) ? [[name, one]] : [];
  }));
}

/** The call as it is judged: nothing but what the tool knows, its file by the path that the tool opens from `cwd`, and also under the name that the rules use. */
export function toJudge(toolName: string, input: Readonly<Record<string, unknown>>, schema: unknown, cwd: string): Record<string, unknown> {
  const known = withPlainPaths(toolName, onlyKnown(input, schema, true) as Record<string, unknown>, cwd);
  return CHANGES_A_FILE.has(toolName) && typeof known.path === 'string' ? { ...known, file_path: known.path } : known;
}

/** The call as it runs, from the answer of whoever judged it: a hook or a rule may have put another file there, under the name that it knows. */
export function asJudged(answer: Readonly<Record<string, unknown>>, schema: unknown): Record<string, unknown> {
  const properties = isRecord(schema) && isRecord(schema.properties) ? schema.properties : {};
  if (typeof answer.file_path !== 'string' || !Object.hasOwn(properties, 'path') || Object.hasOwn(properties, 'file_path')) return { ...answer };
  return { ...answer, path: answer.file_path };
}
