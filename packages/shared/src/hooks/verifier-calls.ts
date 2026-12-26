/**
 * What a model that looks before it answers wrote in one reply: the looks it asked for (`grep`, `glob`, `read`) and its
 * verdict. The reply asked for is one JSON object, but models also write their own forms: several objects in one reply,
 * the tool's name under `function`, the arguments in an object of their own, or a call in tags. DeepSeek used all of
 * them in five reviews of one change (#1111), and a call that is not read costs the model one of its turns.
 */

/** One look: a call of a read-only tool of `verifier-tools.ts`. */
export type VerifierCall =
  | { tool: 'grep'; pattern: string; path?: string }
  | { tool: 'glob'; pattern: string }
  | { tool: 'read'; path: string; start?: number; end?: number };

export interface VerifierReply {
  /** The looks it asks for, in their order, at most `VERIFIER_CALLS_PER_REPLY`. */
  calls: VerifierCall[];
  /** What it wrote down for its next turn: it does not see its own thinking again. */
  notes?: string;
  /** The object of its verdict; who asked decides whether it is in the form asked for. */
  verdict?: Record<string, unknown>;
}

/** Looks one reply may ask for; the rest is not run. */
export const VERIFIER_CALLS_PER_REPLY = 4;
/** The longest notes of one reply; the rest is cut. */
export const VERIFIER_NOTES_MAX_CHARS = 2_000;

type Fields = Record<string, unknown>;

const isObject = (value: unknown): value is Fields => !!value && typeof value === 'object' && !Array.isArray(value);

function parsed(text: string): Fields | undefined {
  // `{"read", "path": "a.ts"}`: the tool's name without its key
  for (const attempt of [text, text.replace(/^\{\s*"(grep|glob|read|verdict)"\s*,/, '{"tool": "$1",')]) {
    try {
      const value: unknown = JSON.parse(attempt);
      if (isObject(value)) return value;
    } catch {
      // the next attempt, or none
    }
  }
  return undefined;
}

/** Where the object that begins at `start` ends (its closing bracket), or -1. */
function objectEnd(text: string, start: number): number {
  let depth = 0;
  let quoted = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '\\') i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i;
  }
  return -1;
}

/** The JSON objects of a reply with where each begins, whatever is written around them. */
function objectsIn(reply: string): { at: number; value: Fields }[] {
  const found: { at: number; value: Fields }[] = [];
  let at = reply.indexOf('{');
  while (at !== -1) {
    const end = objectEnd(reply, at);
    const value = end === -1 ? undefined : parsed(reply.slice(at, end + 1));
    if (value) found.push({ at, value });
    at = reply.indexOf('{', value ? end + 1 : at + 1);
  }
  return found;
}

function callOf(tool: unknown, args: Fields): VerifierCall | undefined {
  const str = (key: string) => (typeof args[key] === 'string' && args[key] ? (args[key] as string) : undefined);
  const num = (key: string) => (typeof args[key] === 'number' && Number.isFinite(args[key]) ? (args[key] as number) : undefined);
  const pattern = str('pattern');
  const path = str('path');
  if (tool === 'grep' && pattern) return { tool, pattern, ...(path ? { path } : {}) };
  if (tool === 'glob' && pattern) return { tool, pattern };
  if (tool === 'read' && path) return { tool, path, ...(num('start') !== undefined ? { start: num('start')! } : {}), ...(num('end') !== undefined ? { end: num('end')! } : {}) };
  return undefined;
}

/** The tool of a call that names none, where its arguments leave no doubt: only a search of contents takes both. */
function toolOfArguments(args: Fields): 'grep' | 'read' | undefined {
  if (typeof args.path !== 'string') return undefined;
  return typeof args.pattern === 'string' ? 'grep' : Object.keys(args).every(key => ['path', 'start', 'end'].includes(key)) ? 'read' : undefined;
}

/** The tag right before an object that names the tool: `<tool_call name="glob"> {"pattern": "…"}`. */
function tagBefore(reply: string, at: number): string | undefined {
  const tag = /<(?:[^<>]*\bname="(\w+)"[^<>]*|(grep|glob|read))>\s*$/.exec(reply.slice(Math.max(0, at - 200), at));
  return tag?.[1] ?? tag?.[2];
}

/** A value written in tags: `<path>a.ts</path>`, or `<parameter name="path">a.ts</parameter>` with whatever is put before `parameter`. */
const tagged = (text: string, key: string) => new RegExp(`<(?:[^<>]*\\bname="${key}"[^<>]*|${key})>([^<]*)</`).exec(text)?.[1]?.trim();

/** The calls written in tags: `<read><path>a.ts</path></read>` or `<invoke name="read"><parameter name="path">a.ts</parameter>`. */
function taggedCalls(reply: string): { at: number; call: VerifierCall }[] {
  const opened = [...reply.matchAll(/<(?:[^<>]*\bname="(read|grep|glob)"|(read|grep|glob)>)/g)];
  return opened.flatMap((tag, i) => {
    const text = reply.slice(tag.index, opened[i + 1]?.index);
    const value = (key: string) => tagged(text, key);
    const line = (key: string) => (/^\d+$/.test(value(key) ?? '') ? Number(value(key)) : undefined);
    const call = callOf(tag[1] ?? tag[2], { pattern: value('pattern'), path: value('path'), start: line('start'), end: line('end') });
    return call ? [{ at: tag.index, call }] : [];
  });
}

/** Reads one reply: no call and no verdict when it holds neither. */
export function readVerifierReply(reply: string): VerifierReply {
  const calls = taggedCalls(reply);
  let notes = tagged(reply, 'notes');
  let verdict: Fields | undefined;
  for (const { at, value } of objectsIn(reply)) {
    // The call may lie in an object of its own: {"type": "function", "function": {…}} or {"call": {…}}
    const written = [value.function, value.call].find(isObject) ?? value;
    const own = written.arguments ?? written.parameters ?? written.input;
    const args = isObject(own) ? own : typeof own === 'string' ? parsed(own) : undefined;
    const name = written.tool ?? written.function ?? written.name ?? tagBefore(reply, at) ?? toolOfArguments(args ?? written);
    if (name === undefined || name === 'verdict') {
      // A verdict that says so comes before an object that only may be one
      if (name === 'verdict' || verdict?.tool !== 'verdict') verdict = args ? { ...args, tool: 'verdict' } : value;
      continue;
    }
    const call = callOf(name, args ?? written);
    if (call) calls.push({ at, call });
    const noted = value.notes ?? args?.notes;
    if (typeof noted === 'string') notes = noted.trim();
  }
  // An answer that repeats itself asks for one look again and again: it is run once
  const asked = new Map(calls.sort((a, b) => a.at - b.at).map(({ call }) => [JSON.stringify(call), call]));
  return {
    calls: [...asked.values()].slice(0, VERIFIER_CALLS_PER_REPLY),
    ...(notes ? { notes: notes.slice(0, VERIFIER_NOTES_MAX_CHARS) } : {}),
    ...(verdict ? { verdict } : {}),
  };
}
