/**
 * The state of feature flags (DBR-5): whether a flag is on, off, on for a part, or chosen by a rule in an environment, which
 * of its two paths is live for the customers, and which lines of a feature document say a rule of a flag.
 *
 * A path that is off for every customer is no behaviour of today: its rules go under the heading **Not live** of the
 * feature document, which holds no rules of the feature (`feature-rules.ts`). A state that nobody knows is a question.
 *
 * Pure and browser-safe: the web app, platform-api and the checks of the skills share it.
 */
import { isNotLiveHeading, parseFeatureRules, plainRuleText } from './feature-rules.ts';
import { OF_A_WORD } from './word-edges.ts';

/** The columns of an imported list of flags, in this order. The first two tell its rows apart. */
export const FLAG_COLUMNS = ['flag', 'environment', 'state', 'since', 'detail'] as const;
export type FlagColumn = (typeof FLAG_COLUMNS)[number];

/** A state as the column `state` holds it: `on`, `off`, `20 %`, `share` (of an unknown size), `rule` or `unknown`. */
export type FlagState = { state: 'on' | 'off' | 'rule' | 'unknown' } | { state: 'share'; percent: number | null };

export const FLAG_STATE_NAMES = ['on', 'off', 'share', 'rule', 'unknown'] as const;
export type FlagStateName = (typeof FLAG_STATE_NAMES)[number];

/** Everybody is on, and nobody is off: what is left is a part. */
export function shareOf(percent: number): FlagState {
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) return { state: 'unknown' };
  if (percent === 0) return { state: 'off' };
  return percent === 100 ? { state: 'on' } : { state: 'share', percent: Math.round(percent * 1000) / 1000 || 0.001 };
}

export const flagCell = (state: FlagState): string => (state.state === 'share' && state.percent !== null ? `${state.percent} %` : state.state);

/** A cell of the column `state`; anything that is not written as `flagCell` does is unknown. */
export function flagStateOf(cell: string): FlagState {
  if (cell === 'on' || cell === 'off' || cell === 'rule') return { state: cell };
  if (cell === 'share') return { state: 'share', percent: null };
  const share = /^(\d+(?:\.\d+)?) %$/.exec(cell);
  return share ? shareOf(Number(share[1])) : { state: 'unknown' };
}

const CUSTOMERS = /(?<!\p{L})(?:prod|production|prd|live|produktion|produktiv|produktivumgebung)(?!\p{L})/iu;
const BEFORE_CUSTOMERS = /(?<!\p{L})(?:pre|non|not|vor|nicht)[\s_-]*(?:prod|production|prd|live|produktion|produktiv)/iu;
/** Whether an environment is called like one that customers use: `production`, `prod-eu`, `EU live`; not `pre-prod`. */
export const isCustomersEnvironment = (name: string): boolean => {
  const words = name.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2');
  return CUSTOMERS.test(words) && !BEFORE_CUSTOMERS.test(words);
};

/**
 * Which path of the code customers go through: the one behind the flag (`on`), the one without it (`off`), each a part of
 * them (`both`), or `unknown` as soon as one of these environments has a state that nobody knows. Without a state: unknown.
 */
export type LivePath = 'on' | 'off' | 'both' | 'unknown';
export function livePathOf(states: readonly FlagState[]): LivePath {
  if (states.length === 0 || states.some((s) => s.state === 'unknown')) return 'unknown';
  if (states.every((s) => s.state === 'on')) return 'on';
  return states.every((s) => s.state === 'off') ? 'off' : 'both';
}

const HEADING = /^\s{0,3}(#{1,6})[ \t]+(?![ \t])(|.*?(?![ \t]).)(?:[ \t]+#+)?[ \t]*$/;
const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])[ \t]+(?![ \t])(.*)$/;

export interface NotLiveLine {
  text: string;
  /** 0-based first line in the Markdown, and the line after its last. */
  line: number;
  endLine: number;
}

/** The list items under the headings **Not live** of a document. */
export function parseNotLive(markdown: string): NotLiveLine[] {
  const lines = markdown.split(/\r?\n/);
  const out: NotLiveLine[] = [];
  let level = 0;
  let fence: string | null = null;
  let item: NotLiveLine | null = null;
  for (const [at, line] of lines.entries()) {
    const f = FENCE.exec(line);
    if (fence) {
      if (f && f[1]![0] === fence[0] && f[1]!.length >= fence.length && line.trim() === f[1]) fence = null;
      continue;
    }
    if (f) {
      fence = f[1]!;
      item = null;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      const of = heading[1]!.length;
      if (isNotLiveHeading(plainRuleText(heading[2]!))) level = level === 0 ? of : Math.min(level, of);
      else if (of <= level) level = 0;
      item = null;
      continue;
    }
    if (level === 0) continue;
    const found = ITEM.exec(line);
    if (found) {
      item = { text: plainRuleText(found[1]!), line: at, endLine: at + 1 };
      if (item.text) out.push(item);
      else item = null;
    } else if (item && line.trim() !== '') {
      item.text = plainRuleText(`${item.text} ${line}`);
      item.endLine = at + 1;
    } else item = null;
  }
  return out;
}

/** A name that is also a word of the language is one only between marks: `checkout` is the flag, checkout is not. */
const isPlainWord = (name: string) => /^\p{L}+$/u.test(name) && !/\p{Ll}\p{Lu}/u.test(name);
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Finds which of these flags a text names. Names are compared as they are written, capitals included. */
export function flagNamer(names: readonly string[]): (text: string) => string[] {
  const tests = names.map((name) => {
    const it = escaped(name);
    return { name, test: new RegExp(isPlainWord(name) ? `(?:\`|"|'|“|‘|„|«)${it}(?:\`|"|'|”|’|“|»)` : `(?<!${OF_A_WORD}|[_-]|[\\p{L}\\p{N}][.:/])${it}(?!${OF_A_WORD}|[_-]|[.:/][\\p{L}\\p{N}])`, 'u') };
  });
  return (text) => tests.filter(({ name, test }) => text.includes(name) && test.test(text)).map(({ name }) => name);
}

export interface RuleOfFlag {
  flags: string[];
  /** The rule's id, when its line begins with one; never of a line under **Not live**. */
  ref: string | null;
  text: string;
  /** False: it stands under **Not live**. */
  live: boolean;
}

/**
 * The rules of a feature document that name one of these flags, those of today first, then those under **Not live**.
 * `resting`: the flags that rules rest on by their ids, whether their words name them or not.
 */
export function rulesOfFlags(markdown: string, names: readonly string[], resting: ReadonlyMap<string, readonly string[]> = new Map()): RuleOfFlag[] {
  if (resting.size === 0 && !names.some((name) => markdown.includes(name))) return [];
  const named = flagNamer(names);
  const lines = markdown.split(/\r?\n/);
  const source = (one: { line: number; endLine: number }) => lines.slice(one.line, one.endLine).join('\n');
  const rules = parseFeatureRules(markdown).map((rule) => {
    const rests = rule.ref === null ? [] : (resting.get(rule.ref) ?? []);
    return { flags: [...new Set([...named(source(rule)), ...rests])], ref: rule.ref, text: rule.text, live: true };
  });
  const others = parseNotLive(markdown).map((line) => ({ flags: named(source(line)), ref: null, text: line.text, live: false }));
  return [...rules, ...others].filter((rule) => rule.flags.length > 0);
}
