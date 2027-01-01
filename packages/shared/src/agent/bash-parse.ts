/**
 * The one entry point to `bash-parser` for safety checks.
 *
 * bash-parser removes quotes from a word and then runs JavaScript escape
 * processing (`unescape-js`) on it, which bash never does: `rm 'C:\a\test.js'`
 * came out as `C:\a<tab>est.js`, so a Windows path with `\t`, `\n`, `\b`, ... in it
 * was shown wrongly in permission prompts and could slip past path checks
 * (Windows QA run, item 8). `parseBash` re-reads every word without expansions
 * from the original text with bash's own quote removal, and parses `$(...)` and
 * backticks from their own text the same way.
 *
 * bash-parser counts whole characters, not UTF-16 units: an emoji before a word moves the word's
 * place in the text by one. Places are looked up in a list of the characters, or `echo 💳; rm -r x`
 * would read as the command ` r`, which no rule knows.
 *
 * The returned AST has the same shape as `bashParser(command)` (no `loc`).
 * Throws like bash-parser on input it cannot parse.
 */

/// <reference path="./bash-parser.d.ts" />
import bashParser from 'bash-parser';
import { isConflictMarkerSearch } from '@nexgile/core/utils';

interface AstNode {
  type?: string;
  text?: unknown;
  loc?: { start?: { char?: number }; end?: { char?: number } };
  expansion?: unknown;
  command?: unknown;
  commandAST?: unknown;
  [key: string]: unknown;
}

const ANSI_C_ESCAPES: Record<string, string> = {
  n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', v: '\v',
  '\\': '\\', "'": "'", '"': '"', '?': '?',
};

/** The text of `$'…'` between its quotes, as bash reads it: `\x2d`, `\055` and `\u002d` are signs too. */
export function ansiCText(raw: string): string {
  return raw.replace(/\\(?:x([0-9a-fA-F]{1,2})|u([0-9a-fA-F]{1,4})|U([0-9a-fA-F]{1,8})|([0-7]{1,3})|c([\s\S])|([\s\S]))/g, (whole, hex, short, long, octal, control, sign) => {
    const code = hex ?? short ?? long;
    if (code !== undefined) return codePoint(parseInt(code, 16));
    if (octal !== undefined) return codePoint(parseInt(octal, 8) & 0xff);
    if (control !== undefined) return codePoint(control.toUpperCase().charCodeAt(0) ^ 0x40);
    return ANSI_C_ESCAPES[sign] ?? whole;
  });
}
const codePoint = (code: number): string => (code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '');

/** Characters a backslash quotes inside double quotes. */
const DOUBLE_QUOTE_ESCAPABLE = '$`"\\\n';

/**
 * Bash quote removal for one word without expansions: `'…'` is literal, `"…"`
 * keeps a backslash unless it precedes `$`, `` ` ``, `"`, `\` or a newline, `$'…'`
 * takes C escapes, and an unquoted backslash quotes the next character
 * (backslash-newline is removed).
 */
export function bashQuoteRemoval(raw: string): string {
  let out = '';
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i]!;
    if (ch === "'") {
      const close = raw.indexOf("'", i + 1);
      if (close < 0) return out + raw.slice(i + 1);
      out += raw.slice(i + 1, close);
      i = close + 1;
    } else if (ch === '$' && raw[i + 1] === "'") {
      const start = (i += 2);
      while (i < raw.length && raw[i] !== "'") i += raw[i] === '\\' ? 2 : 1;
      out += ansiCText(raw.slice(start, i));
      i++;
    } else if (ch === '"') {
      i++;
      while (i < raw.length && raw[i] !== '"') {
        if (raw[i] === '\\' && i + 1 < raw.length && DOUBLE_QUOTE_ESCAPABLE.includes(raw[i + 1]!)) {
          if (raw[i + 1] !== '\n') out += raw[i + 1];
          i += 2;
        } else {
          out += raw[i];
          i++;
        }
      }
      i++;
    } else if (ch === '\\' && i + 1 < raw.length) {
      if (raw[i + 1] !== '\n') out += raw[i + 1];
      i += 2;
    } else {
      out += ch;
      i++;
    }
  }
  return out;
}

/** `source` is the command's text as a list of characters: bash-parser's places count these. */
function fixWords(node: unknown, source: string[], depth: number): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const child of node) fixWords(child, source, depth);
    return;
  }
  const n = node as AstNode;
  // A word's `$(...)`/backticks: take the inner script from the word's own text,
  // because bash-parser drops backslashes from backtick scripts.
  if (n.type === 'Word' && typeof n.text === 'string' && Array.isArray(n.expansion)) {
    const text = Array.from(n.text);
    for (const exp of n.expansion as AstNode[]) {
      const loc = exp?.loc as unknown as { start?: unknown; end?: unknown } | undefined;
      if (exp?.type !== 'CommandExpansion' || typeof loc?.start !== 'number' || typeof loc.end !== 'number') continue;
      const raw = text.slice(loc.start, loc.end + 1).join('');
      if (raw.startsWith('$(') && raw.endsWith(')')) exp.command = raw.slice(2, -1);
      // Inside backticks a backslash quotes only `$`, a backtick or a backslash
      else if (raw.startsWith('`') && raw.endsWith('`') && raw.length >= 2) exp.command = raw.slice(1, -1).replace(/\\([$`\\])/g, '$1');
    }
  }
  if (n.type === 'CommandExpansion' && typeof n.command === 'string' && depth < 8) {
    try {
      n.commandAST = parseAt(n.command, depth + 1);
    } catch {
      // keep bash-parser's own AST for it
    }
    delete n.loc;
    return;
  }
  const start = n.loc?.start?.char;
  const end = n.loc?.end?.char;
  if (
    n.type === 'Word' && typeof n.text === 'string' && !n.expansion
    && typeof start === 'number' && typeof end === 'number' && start >= 0 && end >= start && end < source.length
  ) {
    n.text = bashQuoteRemoval(source.slice(start, end + 1).join(''));
  }
  delete n.loc;
  for (const [key, value] of Object.entries(n)) {
    if (key === 'text' || key === 'type') continue;
    fixWords(value, source, depth);
  }
}

/**
 * bash-parser does not know the `in` of a `case` that stands on the line of the `do`, `then`, `else` or `{` before it
 * (`for f in *; do case $f in …`), so such a line could not be checked and always asked a person. For the parser the
 * space before `case` becomes a line break there, which means the same to bash; nothing in quotes and no line with a
 * comment is touched. Every place in the text stays where it was.
 */
function caseOnItsOwnLine(command: string): string {
  if (!/\b(?:do|then|else)[ \t]+case[ \t]|\{[ \t]+case[ \t]/.test(command) || command.includes('#') || command.includes('<<')) return command;
  let out = '';
  let quote = '';
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]!;
    if (quote) {
      if (ch === '\\' && quote === '"') out += ch + (command[++i] ?? '');
      else {
        if (ch === quote) quote = '';
        out += ch;
      }
      continue;
    }
    if (ch === '\\') {
      out += ch + (command[++i] ?? '');
      continue;
    }
    if (ch === '\'' || ch === '"' || ch === '`') quote = ch;
    const before = (ch === ' ' || ch === '\t') && /^case[ \t]/.test(command.slice(i + 1, i + 6)) && /(?:^|[;&|(\n])[ \t]*(?:(?:do|then|else|\{)[ \t]+)*(?:do|then|else|\{)[ \t]*$/.test(out);
    out += before ? '\n' : ch;
  }
  return out;
}

function parseAt(command: string, depth: number): unknown {
  // bash-parser crashes on a literal trailing $ inside double quotes. For the
  // exact standalone marker probe only, use equivalent single quotes while
  // parsing. Length/locations stay identical; execution and all validators still
  // receive the original command. Never treat a parse error as permission.
  const parserInput = isConflictMarkerSearch(command)
    ? command.replace('"^=======$"', () => "'^=======$'")
    : caseOnItsOwnLine(command);
  const ast = bashParser(parserInput, { insertLOC: true });
  fixWords(ast, Array.from(command), depth);
  return ast;
}

/** `bashParser(command)` with bash's quote removal for words (see above). */
export function parseBash(command: string): unknown {
  return parseAt(command, 0);
}
