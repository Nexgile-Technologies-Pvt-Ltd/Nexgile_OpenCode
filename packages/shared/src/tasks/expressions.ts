/**
 * Control-flow expressions for task.yaml workflows (`when`, `routes[].when`, `loop.until`, `keep`).
 *
 * An expression is a Filtrex expression (the engine the session Views use) in which `${…}`
 * references from the task reference grammar (refs.ts) may appear anywhere:
 *
 *   when: ${params.mode} == "fast"
 *   routes: [{ when: 'contains(${nodes.triage.output}, "bug")', to: fix }]
 *   loop: { until: 'contains(output, "ALL TESTS PASS")', max: 5 }
 *
 * Rules (deterministic, so the Conductor's behaviour is testable without a model):
 *  - A reference OUTSIDE a string literal becomes a value: a node's output text (trimmed; numeric
 *    text becomes a number), a structured output field, or a param's raw value.
 *  - A reference INSIDE a double-quoted string literal is spliced into the string as text.
 *  - Bare variables: `output` (the value being tested: a loop iteration's reply, an aggregate
 *    input), `iteration` (1-based loop iteration), `item` / `index` (map item, 1-based index),
 *    `params` (all task params: `params.mode`).
 *  - Functions: contains(text, part) and matches(text, regex) are case-insensitive;
 *    startsWith, endsWith, lower, upper, trim, len, number, lines(text) (non-empty line count).
 *    Filtrex built-ins (and, or, not, ==, <, ~=, if…then…else, exists, empty, …) work as usual.
 *  - `true` / `false` are boolean constants. An unknown reference evaluates to undefined.
 *  - The result is read as a boolean by truthiness (non-zero number, non-empty string, true).
 */
import { compileExpression, useDotAccessOperatorAndOptionalChaining } from 'filtrex';
import type { NodeOutput } from './refs.ts';

// nodes.<id>.output[.field] | params.<name> — same grammar as refs.ts
const REF_RE =
  /\$\{\s*(?:nodes\.([a-z0-9][a-z0-9-]*)\.output(?:\.([a-zA-Z0-9_-]+))?|params\.([a-zA-Z_][a-zA-Z0-9_]*))\s*\}/g;

export interface ExpressionContext {
  nodeOutputs: Record<string, NodeOutput>;
  params?: Record<string, unknown>;
  /** Bare variables (output, iteration, item, index, previous, …). */
  locals?: Record<string, unknown>;
}

const EXPRESSION_FUNCTIONS: Record<string, (...args: never[]) => unknown> = {
  contains: (text: unknown, part: unknown) => toText(text).toLowerCase().includes(toText(part).toLowerCase()),
  matches: (text: unknown, pattern: unknown) => {
    try {
      return new RegExp(toText(pattern), 'i').test(toText(text));
    } catch {
      return false;
    }
  },
  startsWith: (text: unknown, part: unknown) => toText(text).trim().toLowerCase().startsWith(toText(part).toLowerCase()),
  endsWith: (text: unknown, part: unknown) => toText(text).trim().toLowerCase().endsWith(toText(part).toLowerCase()),
  lower: (text: unknown) => toText(text).toLowerCase(),
  upper: (text: unknown) => toText(text).toUpperCase(),
  trim: (text: unknown) => toText(text).trim(),
  len: (value: unknown) => (Array.isArray(value) ? value.length : toText(value).length),
  number: (value: unknown) => {
    const n = Number(toText(value).trim());
    return Number.isFinite(n) ? n : 0;
  },
  lines: (text: unknown) => toText(text).split('\n').filter((l) => l.trim() !== '').length,
};

function toText(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(toText).join('\n');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/** A reference's value for comparison: trimmed text, numeric text as a number, raw params as-is. */
function normalizeValue(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (trimmed !== '' && /^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  return trimmed;
}

/** The raw value of one reference, or undefined when it cannot be resolved (yet). */
function refValue(
  nodeId: string | undefined,
  field: string | undefined,
  paramName: string | undefined,
  ctx: Pick<ExpressionContext, 'nodeOutputs' | 'params'>,
): unknown {
  if (nodeId) {
    const out = ctx.nodeOutputs[nodeId];
    if (!out) return undefined;
    return field ? out.params?.[field] : out.text;
  }
  if (paramName) return ctx.params?.[paramName];
  return undefined;
}

interface PreparedExpression {
  source: string;
  /** Symbol name → the reference it stands for. */
  refs: Array<{ symbol: string; nodeId?: string; field?: string; paramName?: string }>;
  /** References that sit inside string literals (spliced at evaluation time). */
  inString: boolean;
}

/**
 * Rewrite `${…}` references: outside string literals → a generated symbol (`__ref0`); inside
 * a double-quoted literal → a placeholder spliced with the escaped text at evaluation.
 */
function prepare(expression: string): PreparedExpression {
  const refs: PreparedExpression['refs'] = [];
  let out = '';
  let inString = false;
  let hasStringRefs = false;
  let i = 0;
  while (i < expression.length) {
    const ch = expression[i]!;
    if (ch === '\\' && inString) {
      out += expression.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '$' && expression[i + 1] === '{') {
      const sticky = new RegExp(REF_RE.source, 'y');
      sticky.lastIndex = i;
      const m = sticky.exec(expression);
      if (m) {
        const [raw, nodeId, field, paramName] = m;
        const symbol = `__ref${refs.length}`;
        refs.push({ symbol, nodeId, field, paramName });
        if (inString) {
          hasStringRefs = true;
          out += `\u0000${symbol}\u0000`;
        } else {
          out += symbol;
        }
        i += raw.length;
        continue;
      }
    }
    out += ch;
    i += 1;
  }
  return { source: out, refs, inString: hasStringRefs };
}

function escapeForString(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function compile(source: string): (data: Record<string, unknown>) => unknown {
  return compileExpression(source, {
    customProp: useDotAccessOperatorAndOptionalChaining,
    extraFunctions: EXPRESSION_FUNCTIONS as never,
    constants: { true: true, false: false },
  }) as (data: Record<string, unknown>) => unknown;
}

/** Compile-check an expression (references replaced by placeholders). Returns an error message or null. */
export function checkExpression(expression: string): string | null {
  if (!expression || expression.trim() === '') return 'Expression is empty';
  const prepared = prepare(expression);
  const source = prepared.source.replace(/\u0000__ref\d+\u0000/g, '');
  try {
    compile(source);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

/** Evaluate an expression to its raw value. Throws on a compile or runtime error. */
export function evaluateExpressionValue(expression: string, ctx: ExpressionContext): unknown {
  const prepared = prepare(expression);
  let source = prepared.source;
  const data: Record<string, unknown> = { params: ctx.params ?? {}, ...(ctx.locals ?? {}) };
  for (const ref of prepared.refs) {
    const value = refValue(ref.nodeId, ref.field, ref.paramName, ctx);
    if (prepared.inString && source.includes(`\u0000${ref.symbol}\u0000`)) {
      source = source.split(`\u0000${ref.symbol}\u0000`).join(escapeForString(toText(value)));
    }
    data[ref.symbol] = normalizeValue(value);
  }
  const fn = compile(source);
  const result = fn(data);
  if (result instanceof Error) throw result;
  return result;
}

/** Evaluate an expression as a condition (truthiness). Throws on a compile or runtime error. */
export function evaluateCondition(expression: string, ctx: ExpressionContext): boolean {
  const value = evaluateExpressionValue(expression, ctx);
  if (Array.isArray(value)) return value.length > 0;
  return Boolean(value);
}

// ---------------------------------------------------------------------------
// Template locals and list values
// ---------------------------------------------------------------------------

const LOCAL_RE = /\$\{\s*(item|index|iteration|previous)\s*\}/g;

/** Replace `${item}`, `${index}`, `${iteration}` and `${previous}` tokens in a prompt template. */
export function interpolateLocals(template: string, locals: Record<string, unknown>): string {
  return template.replace(LOCAL_RE, (raw, name: string) => (name in locals ? toText(locals[name]) : raw));
}

/** Upper bound on the items one `map` node fans out to. */
export const MAX_MAP_ITEMS = 50;

/**
 * Resolve a `for_each` value into its items.
 *  - A value that is a single reference resolves to that raw value; otherwise the string is
 *    interpolated as text.
 *  - An array is used as-is (items stringified). A string holding a JSON array is parsed.
 *  - Other text is split into lines (list bullets "- ", "* ", "1. " are stripped); a single line
 *    is split on commas. Empty items are dropped.
 */
export function resolveListValue(forEach: string, ctx: Pick<ExpressionContext, 'nodeOutputs' | 'params'>): string[] {
  const single = forEach.trim().match(new RegExp(`^${REF_RE.source}$`));
  let value: unknown;
  if (single) {
    value = refValue(single[1], single[2], single[3], ctx);
  } else {
    value = forEach.replace(new RegExp(REF_RE.source, 'g'), (_raw, nodeId?: string, field?: string, paramName?: string) =>
      toText(refValue(nodeId, field, paramName, ctx)),
    );
  }
  return toList(value);
}

/** Turn a raw value into list items (see resolveListValue). */
export function toList(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (Array.isArray(value)) return value.map((v) => toText(v).trim()).filter(Boolean);
  const text = toText(value).trim();
  if (text === '') return [];
  if (text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) return toList(parsed);
    } catch {
      // not JSON — fall through to line splitting
    }
  }
  const lines = text
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim())
    .filter(Boolean);
  if (lines.length === 1) {
    return lines[0]!.split(',').map((s) => s.trim()).filter(Boolean);
  }
  return lines;
}
