/**
 * A contract in a `.json` file has to be JSON (DSI-1): `source.ts` reads every contract as YAML, which also takes a
 * comma too many, a comment, single quotes and names without quotes. The tools that read the exported file do not.
 *
 * Works on a text that `readContract` could read, so its nesting is within `MAX_CONTRACT_DEPTH`.
 */

/** Where a text stops being JSON: the offset of the first thing JSON does not know. Null when all of it is JSON. */
export function notJsonAt(text: string): number | null {
  // a byte order mark is no part of the text for the tools that read a file
  const from = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  try {
    JSON.parse(from ? text.slice(from) : text);
    return null;
  } catch {
    // JSON.parse says where in some engines only, and in words of its own
    return firstMistake(text, from);
  }
}

const SPACE = /[ \t\n\r]*/y;
const ESCAPE = /\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4})/y;
const SCALAR = /(?:-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?|true|false|null)(?![\w.+-])/y;

class Mistake extends Error {
  readonly at: number;
  constructor(at: number) {
    super('not JSON');
    this.at = at;
  }
}

function firstMistake(text: string, from: number): number {
  let at = from;
  const take = (pattern: RegExp): boolean => {
    pattern.lastIndex = at;
    if (!pattern.test(text)) return false;
    at = pattern.lastIndex;
    return true;
  };
  const space = () => void take(SPACE);
  const sign = (wanted: string): boolean => (text[at] === wanted ? ((at += 1), true) : false);
  const need = (found: boolean): void => {
    if (!found) throw new Mistake(at);
  };
  /** A text in double quotes; a mistake in it is said where it stands. Character by character: one text can be the whole file. */
  const string = (): boolean => {
    if (!sign('"')) return false;
    for (;;) {
      const code = text.charCodeAt(at);
      if (code === 0x22) return sign('"');
      if (code === 0x5c) need(take(ESCAPE));
      else if (code >= 0x20) at += 1;
      else throw new Mistake(at);
    }
  };
  const value = (): void => {
    space();
    if (sign('{')) {
      space();
      if (sign('}')) return;
      do {
        space();
        need(string());
        space();
        need(sign(':'));
        value();
        space();
      } while (sign(','));
      need(sign('}'));
    } else if (sign('[')) {
      space();
      if (sign(']')) return;
      do {
        value();
        space();
      } while (sign(','));
      need(sign(']'));
    } else need(string() || take(SCALAR));
  };
  try {
    value();
    space();
    return at;
  } catch (error) {
    if (error instanceof Mistake) return Math.min(error.at, Math.max(0, text.length - 1));
    throw error;
  }
}
