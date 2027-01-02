/**
 * The command language of `browser_tool` and `phone_tool`: one line with commands that a `;` parts, each of them words with quotes and escapes. Split from
 * `browser-tool-runtime.ts` for the phones of a cloud workspace (MCH-8).
 */

/**
 * Opens the output of a fill into a password field, followed by the ref. The session layer
 * finds the ref after it to redact the value from the stored tool input (browser-tool-redaction.ts).
 */
export const PASSWORD_FILL_MARKER = 'Filled password field';

/**
 * Opens the output of a `type` or `paste` that went into a password field. These name no ref, so
 * the session layer redacts the text of every type/paste in that call.
 */
export const PASSWORD_TEXT_MARKER = 'Entered text into a password field';

function decodeEscapes(input: string): string {
  return input.replace(/\\(.)/g, (_match, ch: string) => {
    if (ch === 'n') return '\n';
    if (ch === 't') return '\t';
    if (ch === 'r') return '\r';
    if (ch === '"') return '"';
    if (ch === "'") return "'";
    if (ch === '\\') return '\\';
    if (ch === ';') return ';';
    return `\\${ch}`;
  });
}

const WINDOWS_PATH = /^(?:[A-Za-z]:\\|\\\\)/;

/** Whether the word behind these is the path of a file: each one of `upload`, and the one behind `--path` of `drop`. */
function isPathNext(words: readonly string[]): boolean {
  const name = words[0]?.toLowerCase();
  return name === 'upload' || (name === 'drop' && words.at(-1) === '--path');
}

/**
 * A path as Windows writes it. Its `\` stand between folders: `C:\new\report.pdf` holds no line break, no tab and no carriage
 * return. One whose `\` are doubled is the same path.
 */
function readWindowsPath(word: string): string {
  const server = /^\\\\(?!\\)/.test(word) ? 2 : 0; // `\\server\share`, with its two in front as they are
  return word.slice(0, server) + word.slice(server).replace(/\\([\\;])/g, '$1');
}

const UNCLOSED_QUOTE_ERROR = 'Parse error: unclosed quote in browser_tool command. '
  + 'An argument that starts with a quote must end with the same quote (escape inner quotes with \\, or use array mode).';

/**
 * Quote rule shared by splitBatchCommands and tokenizeCommand, so plain-text
 * apostrophes (`fill @e5 Don't do this`) stay literal:
 * - A quote at the start of a token (start of input, after whitespace or a `;`
 *   separator) opens a span that closes only at the same quote followed by
 *   whitespace, `;` or the end of input. The tokenizer strips these quotes.
 * - Any other quote is literal and kept. When the same quote recurs before the
 *   token ends, the span between still protects `;` from batch splitting, so
 *   unquoted selectors like `div[data-x='a;b']` survive.
 *
 * Returns the index of the closing quote, or -1: unclosed at a token start,
 * literal elsewhere.
 */
function findClosingQuote(input: string, openIndex: number, atTokenStart: boolean): number {
  const quote = input[openIndex];
  for (let i = openIndex + 1; i < input.length; i += 1) {
    const ch = input[i]!;
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (!atTokenStart && /\s/.test(ch)) return -1;
    if (ch !== quote) continue;
    if (!atTokenStart) return i;
    const next = input[i + 1];
    if (next === undefined || next === ';' || /\s/.test(next)) return i;
  }
  return -1;
}

/**
 * `evaluate` takes JavaScript, and in a command line its script is taken as written: from after the
 * word to the first `;` outside the script's strings, template literals, regular expressions,
 * comments and brackets (or to the end). Only the command language's `\;` becomes `;`. The argument
 * quote rule above is not applied to a script: it removed the quotes of `' | '` and `' => '`, broke
 * `'\n'` and split `(() => { a; b })()` at its own `;`, so such scripts never ran.
 */
const EVALUATE_WORD = 'evaluate';

/** Whether an `evaluate` command starts at `index` (the word, then a space or the end). */
function evaluateAt(input: string, index: number): boolean {
  if (input.slice(index, index + EVALUATE_WORD.length).toLowerCase() !== EVALUATE_WORD) return false;
  const after = input[index + EVALUATE_WORD.length];
  return after === undefined || /\s/.test(after);
}

/** Characters after which a `/` starts a regular expression rather than dividing. */
const REGEX_AFTER_CHARS = new Set('(,=:[!&|?{};+-*%<>~^'.split(''));
const REGEX_AFTER_WORDS = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);

/** Whether the `/` at `index` starts a regular expression: what comes before it decides. */
function regexCanStart(input: string, index: number, start: number): boolean {
  let i = index - 1;
  while (i >= start && /\s/.test(input[i]!)) i -= 1;
  if (i < start) return true;
  const previous = input[i]!;
  if (REGEX_AFTER_CHARS.has(previous)) return true;
  if (!/[A-Za-z0-9_$]/.test(previous)) return false;
  let wordStart = i;
  while (wordStart > start && /[A-Za-z0-9_$]/.test(input[wordStart - 1]!)) wordStart -= 1;
  return REGEX_AFTER_WORDS.has(input.slice(wordStart, i + 1));
}

/** Index of the `/` that closes the regular expression opening at `open`, or `open` when it is a division. */
function endOfRegex(input: string, open: number): number {
  let inClass = false;
  for (let i = open + 1; i < input.length; i += 1) {
    const ch = input[i]!;
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (ch === '\n') return open;
    if (inClass) {
      if (ch === ']') inClass = false;
      continue;
    }
    if (ch === '[') inClass = true;
    else if (ch === '/') return i;
  }
  return open;
}

/** Index of the quote or backtick that closes the string opening at `open`, or the input's length. */
function endOfQuoted(input: string, open: number): number {
  const quote = input[open];
  for (let i = open + 1; i < input.length; i += 1) {
    const ch = input[i]!;
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (quote === '`' && ch === '$' && input[i + 1] === '{') {
      i = scanScript(input, i + 2, '}');
      continue;
    }
    if (ch === quote) return i;
  }
  return input.length;
}

/**
 * Where JavaScript that starts at `start` ends: the index of `closer` (`;` for a script, `}` for a
 * template literal's `${…}`) outside its strings, template literals, regular expressions, comments
 * and brackets, or the input's length.
 */
function scanScript(input: string, start: number, closer: ';' | '}'): number {
  let depth = 0;
  for (let i = start; i < input.length; i += 1) {
    const ch = input[i]!;
    if (ch === '\\') {
      // An escape outside a string (the command language's `\;`) keeps its character
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      i = endOfQuoted(input, i);
      continue;
    }
    if (ch === '/') {
      const next = input[i + 1];
      if (next === '/') {
        const lineEnd = input.indexOf('\n', i);
        if (lineEnd === -1) return input.length;
        i = lineEnd;
      } else if (next === '*') {
        const close = input.indexOf('*/', i + 2);
        if (close === -1) return input.length;
        i = close + 1;
      } else if (regexCanStart(input, i, start)) {
        i = endOfRegex(input, i);
      }
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') {
      depth += 1;
    } else if (ch === ')' || ch === ']' || ch === '}') {
      if (depth === 0 && ch === closer) return i;
      depth = Math.max(0, depth - 1);
    } else if (ch === ';' && closer === ';' && depth === 0) {
      return i;
    }
  }
  return input.length;
}

/** The script of an `evaluate` command line, from the text after the word. */
function evaluateScript(rest: string): string {
  const text = rest.trim();
  if (!text) return '';
  // One quoted argument holding the whole script (`evaluate "document.title + ';' + location.href"`)
  // is read as before: its quotes go and the escapes inside are read
  if ((text[0] === '"' || text[0] === "'") && findClosingQuote(text, 0, true) === text.length - 1) {
    return tokenizeArguments(text)[0] ?? '';
  }
  // The command language's `\;` is a `;`; every other character is the script's own
  return text.replace(/\\[\\;]/g, pair => (pair === '\\;' ? ';' : pair));
}

export function splitBatchCommands(input: string): string[] {
  const commands: string[] = [];
  let current = '';
  let atTokenStart = true;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;

    // An `evaluate` command runs to the first `;` outside its script's own strings and brackets
    if (current.trim() === '' && evaluateAt(input, i)) {
      const end = scanScript(input, i + EVALUATE_WORD.length, ';');
      commands.push(input.slice(i, end).trim());
      current = '';
      atTokenStart = true;
      i = end; // the separator: the loop steps past it
      continue;
    }

    if (ch === '\\') {
      // Keep escapes verbatim; tokenizeCommand decodes them.
      current += input.slice(i, i + 2);
      i += 1;
      atTokenStart = false;
      continue;
    }

    if (ch === '"' || ch === "'") {
      const close = findClosingQuote(input, i, atTokenStart);
      if (close === -1 && atTokenStart) throw new Error(UNCLOSED_QUOTE_ERROR);
      const end = close === -1 ? i : close;
      current += input.slice(i, end + 1);
      i = end;
      atTokenStart = false;
      continue;
    }

    if (ch === ';') {
      const trimmed = current.trim();
      if (trimmed.length > 0) commands.push(trimmed);
      current = '';
      atTokenStart = true;
      continue;
    }

    current += ch;
    atTokenStart = /\s/.test(ch);
  }

  const trimmed = current.trim();
  if (trimmed.length > 0) commands.push(trimmed);
  return commands;
}

export function tokenizeCommand(input: string): string[] {
  // `evaluate <script>`: the script is one part, as written (see evaluateScript)
  const start = input.length - input.trimStart().length;
  if (evaluateAt(input, start)) {
    const name = input.slice(start, start + EVALUATE_WORD.length);
    const script = evaluateScript(input.slice(start + EVALUATE_WORD.length));
    return script ? [name, script] : [name];
  }
  return tokenizeArguments(input);
}

/** A command line's words under the quote rule of findClosingQuote, escapes read. */
function tokenizeArguments(input: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let tokenStarted = false;

  const pushCurrent = () => {
    if (!tokenStarted) return;
    tokens.push(WINDOWS_PATH.test(current) && isPathNext(tokens) ? readWindowsPath(current) : decodeEscapes(current));
    current = '';
    tokenStarted = false;
  };

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;

    if (ch === '\\') {
      // Keep the escape pair; decodeEscapes resolves it when the token ends.
      current += input.slice(i, i + 2);
      i += 1;
      tokenStarted = true;
      continue;
    }

    if (ch === '"' || ch === "'") {
      if (tokenStarted) {
        // Mid-token quotes are literal (their `;` protection only matters when splitting).
        current += ch;
        continue;
      }
      const close = findClosingQuote(input, i, true);
      if (close === -1) throw new Error(UNCLOSED_QUOTE_ERROR);
      current += input.slice(i + 1, close);
      i = close;
      tokenStarted = true;
      continue;
    }

    if (/\s/.test(ch)) {
      pushCurrent();
      continue;
    }

    current += ch;
    tokenStarted = true;
  }

  pushCurrent();
  return tokens;
}
