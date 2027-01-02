/**
 * No text makes a reader of this package slow (#1865). The server reads documents for everybody in one thread: a heading with 2,000
 * spaces and a line separator behind them took two seconds, one with 10,000 minutes, and whoever may write into a document could have
 * stopped all of Specs with it. The cause is always the same, an expression that looks over a run of signs again from each of them.
 *
 * When a test here fails: `src/text-ends.ts` says what to write instead, and has readers of code marks, links, comments and fences that
 * look at each sign once. Texts that are cut to a small size before they are read need nothing. The expressions themselves are tried in
 * `scripts/__tests__/slow-expressions.test.ts`.
 */
import { describe, expect, setDefaultTimeout, test } from 'bun:test';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { withAdditions } from '../change-requirements.ts';
import { whereWords } from '../product-odd.ts';
import { changedInMore, whatChanged } from '../what-changed.ts';
import { writingLanguageOf } from '../writing-language.ts';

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

/**
 * What a call does with a text that grows, in words; null when nothing is wrong. A document has lines of half a million signs: what takes 40 ms
 * for 24,000 of them and looks at all others from each takes 20 seconds for such a line.
 */
function slowFor(call: (text: string) => unknown, text: (length: number) => string): string | null {
  // short ones first: what tries every way to divide a text would never come back from a longer one
  for (const length of [80, 160, 240, 320, 480, 1_500]) {
    const most = length < 1_000 ? 80 : 150;
    if (msOf(() => call(text(length)), 1) <= most) continue;
    const ms = msOf(() => call(text(length)));
    if (ms > most) return `${Math.round(ms)} ms for ${length} signs`;
  }
  if (msOf(() => call(text(6_000)), 1) < 1.5 || msOf(() => call(text(24_000)), 1) < 30) return null;
  // four times the text: 4 times the time, 16 times where each sign looks at all others
  const [one, four] = [msOf(() => call(text(6_000)), 5), msOf(() => call(text(24_000)), 3)];
  return four >= 30 && four > one * 9 ? `${Math.round(four)} ms for 24,000 signs, ${one.toFixed(1)} ms for 6,000` : null;
}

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

describe('a long line of a page, as a reader of it finds one', () => {
  const PLACES: readonly (readonly [before: string, pattern: string, after: string])[] = [
    ...[' ', '\t', 'a ', ', ', '- ', '_', '[', '[a](', '<!--', 'AC-', '...', '{"a":1.500},'].map((pattern) => ['', pattern, 'x'] as const),
    ...[' ', '[', '#'].map((pattern) => ['## a', pattern, 'x'] as const),
    ...[' ', '[open: '].map((pattern) => ['# a\n\n## Open questions\n\n- ', pattern, 'x'] as const),
    ...['_Requirements:', '  - _Files: a'].map((before) => [`- [ ] 1. a\n${before}`, ' ', 'x'] as const),
    ['| a |\n| --', ' ', 'x |'],
    ['(', 'A-1', 'x'],
    ['continue', ' then please', ' x'],
    ['a-', '\n', '1'],
    ['', '## A\n\ntext\n\n', ''],
  ];
  /** What a reader of two things may want beside the text. */
  const OTHERS: readonly unknown[] = [undefined, 'a', [], {}];

  const PARTS = 6;
  for (let part = 0; part < PARTS; part++)
    test(`every reader of one text or two takes twice as long for twice the text, not four times (${part + 1} of ${PARTS})`, async () => {
      const slow: string[] = [];
      const seen = new Set<unknown>();
      for (const file of FILES.filter((_, i) => i % PARTS === part)) {
        for (const [name, read] of Object.entries((await import(join(SRC, file))) as Record<string, unknown>)) {
          if (typeof read !== 'function' || read.length < 1 || read.length > 2 || seen.has(read)) continue;
          seen.add(read);
          const is = (...given: unknown[]): unknown => (read as (...given: unknown[]) => unknown)(...given);
          const takes = (...given: unknown[]): boolean => {
            try {
              return !(is(...given) instanceof Promise);
            } catch {
              return false;
            }
          };
          const ways: Array<[words: string, call: (text: string) => unknown]> = [];
          const beside = OTHERS.findIndex((other) => takes('# a\n\nb', ...(read.length === 2 ? [other] : [])));
          if (beside >= 0) ways.push(['', (text) => is(text, ...(read.length === 2 ? [OTHERS[beside]] : []))]);
          if (read.length === 2 && takes('a b c', '# a\n\nb')) ways.push([' as the second', (text) => is('a b c', text)]);
          for (const [words, call] of ways)
            for (const [before, pattern, after] of PLACES) {
              let found: string | null = null;
              try {
                found = slowFor(call, (length) => before + run(pattern, length) + after);
              } catch {
                continue; // it says that this text is wrong
              }
              if (found) slow.push(`${name} (${file})${words}: ${found}, of ${JSON.stringify(pattern)} behind ${JSON.stringify(before)}`);
            }
        }
      }
      expect(slow).toEqual([]);
    });
});

describe('readers that need more than a text', () => {
  const other = (text: string): string => text.replaceAll('5', '6');
  const READERS: Record<string, (text: string) => unknown> = {
    'whatChanged, each number another one': (t) => whatChanged(`# A\n\n${t}`, `# A\n\n${other(t)}`, { kind: 'design' }),
    'changedInMore, each number another one': (t) => changedInMore(`# A\n\n${t}`, `# A\n\n${other(t)}`, { kind: 'feature' }),
    'writingLanguageOf, a heading': (t) => writingLanguageOf({ kind: 'feature', markdown: `# a\n\n## a${t}a` }, [], 'en'),
    'whereWords, a line of a file': (t) => whereWords(`${t}x`, 'words that stand nowhere'),
    'withAdditions, a page': (t) => withAdditions(`# a\n\n## a${t}a\n`, [], [], new Map(), 'en'),
  };
  const PATTERNS = ['{"id":1,"price":1.500},', '{"id":1,"price":1.500},\n', '- a 5 b\n', ' ', '#', ' #', '*', '[', '- '];
  for (const [name, call] of Object.entries(READERS))
    test(name, () => {
      expect(PATTERNS.flatMap((pattern) => slowFor(call, (length) => run(pattern, length)) ?? [])).toEqual([]);
    });
});
