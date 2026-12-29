/**
 * No text makes a reader of this package slow (#1865). The server reads documents for everybody in one thread: a heading with 2,000
 * spaces and a line separator behind them took two seconds, one with 10,000 minutes, and whoever may write into a document could have
 * stopped all of Specs with it. The cause is always the same, an expression that looks over a run of signs again from each of them.
 *
 * When a test here fails: `src/text-ends.ts` says what to write instead, and has readers of code marks, links, comments and fences that
 * look at each sign once. Texts that are cut to a small size before they are read need nothing.
 */
import { describe, expect, setDefaultTimeout, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

setDefaultTimeout(120_000);

const SRC = join(import.meta.dir, '..');
const FILES = (readdirSync(SRC, { recursive: true }) as string[]).filter((f) => /\.ts$/.test(f) && !/__tests__|\.generated\.|rubric-checks|\.d\.ts$/.test(f)).sort();

/** The time of the fastest of some calls: another program on the machine does not count. */
function msOf(call: () => void, times = 2): number {
  let best = Infinity;
  for (let i = 0; i < times; i++) {
    const from = performance.now();
    call();
    best = Math.min(best, performance.now() - from);
  }
  return best;
}
const run = (pattern: string, length: number): string => pattern.repeat(Math.ceil(length / pattern.length)).slice(0, length);

describe('a text of one sign or word, again and again', () => {
  const PATTERNS = ['[', '![', '[a](', '[a](<', '*', ' **a', ' _a', '`', '``a', '\\"', '> ', '<a ', '<!--', '|', '\\', ' ', '\t', '\n', ' \n', 'a@', 'www.', '#', ' #', '(', ' ~~a', '"', "'", '{', '1. ', 'as a I want ', 'A-', '- [ ] ', '```', '```\n', '1,', '../', '0', 'a', 'a.', '#[[file:', ']]', '/*', '--', ', ', ': ', ';', '一', '…', '```a\n', '~~~a\n', '```\na\n', '# a\n', '- a\n', '1. a\n', '| a |\n', '> a\n', '<!--\n', '/*\n', '**a\n', '"a\n', 'a:\n', '### Requirement 1: a\n', '- THE a SHALL b\n', '  a\n\n', '---\n', '{"a":\n'];
  const AROUND: readonly (readonly [before: string, after: string])[] = [['', 'x'], ['# a', '\u2028x'], ['## Requirements\n\n- a', ': x']];
  /** Front matter of more than FRONT_MATTER_EDIT_MAX_BYTES is not read; up to there the YAML library takes a quarter of a second at most. */
  const SHORT_TEXTS = new Set(['frontMatterProblem', 'readFrontMatter', 'setSkillFrontMatterFields', 'setSkillFrontMatterModel', 'setSkillFrontMatterName', 'setSkillFrontMatterRules']);
  const byPart = new Map<string, string[]>();
  for (const file of FILES) byPart.set(file.includes('/') ? file.slice(0, file.indexOf('/')) : file[0]!, [...(byPart.get(file.includes('/') ? file.slice(0, file.indexOf('/')) : file[0]!) ?? []), file]);

  for (const [part, files] of byPart)
    test(`every reader of one text in ${part.length === 1 ? `the files that begin with "${part}"` : `${part}/`} takes twice as long for twice the text, not four times`, async () => {
      const slow: string[] = [];
      const seen = new Set<unknown>();
      for (const file of files) {
        for (const [name, read] of Object.entries((await import(join(SRC, file))) as Record<string, unknown>)) {
          if (seen.has(read)) continue;
          seen.add(read);
          if (typeof read !== 'function' || read.length < 1 || read.length > 2 || SHORT_TEXTS.has(name)) continue;
          const call = (text: string) => {
            try {
              return (read as (text: string) => unknown)(text);
            } catch {
              return null; // it does not take a text, or says that this one is wrong
            }
          };
          if (call('# a\n\nb') instanceof Promise) continue;
          search: for (const pattern of PATTERNS)
            for (const [before, after] of AROUND) {
              const text = (length: number) => before + run(pattern, length) + after;
              // a short one first: a reader that tries every way to divide a text would never come back from a longer one
              const short = msOf(() => call(text(120)));
              if (short > 10) {
                slow.push(`${name} (${file}): ${Math.round(short)} ms for ${JSON.stringify(before)} and 120 signs of ${JSON.stringify(pattern)}`);
                break search;
              }
              const from = performance.now();
              call(text(1_500));
              if (performance.now() - from < 3) continue;
              // four times the text: 4 times the time, 16 times where each sign looks at all others
              const times = (tries: number) => [msOf(() => call(text(1_500)), tries), msOf(() => call(text(6_000)), tries)] as const;
              if (times(2)[1] < 40) continue;
              const [one, four] = times(6);
              if (four < 40 || four < one * 9) continue;
              slow.push(`${name} (${file}): ${Math.round(four)} ms for ${JSON.stringify(before)} and 6,000 signs of ${JSON.stringify(pattern)}`);
              break search;
            }
        }
      }
      expect(slow).toEqual([]);
    });
});

/** The words and signs that an expression itself asks for. */
function wordsOf(source: string): string[] {
  const plain = source.replace(/\(\?<?[=!:]|\(\?<\w+>/g, '(').replace(/\\p\{[^}]*\}|\\[bBdDwWsS]/g, ' ').replace(/\\(.)/g, '$1');
  return [...new Set(plain.split(/[()|?*+^$]|\[[^\]]*\]|\{\d+,?\d*\}/).filter((w) => w.trim() !== '' && w.length < 30))].slice(0, 10);
}

test('no expression looks over a run of signs from each of them, and then again', () => {
  const found = new Map<string, string>();
  for (const file of FILES) {
    const source = ts.createSourceFile(file, readFileSync(join(SRC, file), 'utf8'), ts.ScriptTarget.Latest, false);
    const visit = (node: ts.Node) => {
      if (node.kind === ts.SyntaxKind.RegularExpressionLiteral) found.set((node as ts.RegularExpressionLiteral).text, file);
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  expect(found.size).toBeGreaterThan(1_000);
  const slow: string[] = [];
  for (const [literal, file] of found) {
    const end = literal.lastIndexOf('/');
    const expression = new RegExp(literal.slice(1, end), literal.slice(end + 1));
    const words = wordsOf(expression.source);
    const search = (text: string) => (expression.global ? text.replace(expression, '') : expression.test(text));
    find: for (const before of ['', 'a', '# ', '- ', ...words])
      for (const pattern of [' ', '\t', 'a', 'A', '0', '-', '*', '`', '"', '#', ...words])
        for (const after of ['x', '\u2028x']) {
          const text = before + run(pattern, 400) + after;
          const from = performance.now();
          search(text);
          if (performance.now() - from < 4) continue;
          // 400 signs: 160,000 looks where each sign looks at all others, 64 million where each pair does
          const ms = msOf(() => search(text));
          if (ms < 4) continue;
          slow.push(`${file}: ${Math.round(ms)} ms for ${JSON.stringify(before)} and 400 signs of ${JSON.stringify(pattern)}: ${literal.slice(0, 120)}`);
          break find;
        }
  }
  expect(slow).toEqual([]);
});
