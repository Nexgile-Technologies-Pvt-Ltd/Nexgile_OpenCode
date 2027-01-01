/**
 * SOU-5: which tickets and change requests may be the reason of a rule, found without a model
 * (docs/specs/rule-evidence.md#why-the-rules-are-as-they-are).
 *
 * Everything that somebody asked for is a **wish**: a ticket, an entry in a list of change requests, or a change of the code whose
 * text says why. For each rule the wishes are put in an order by four things, and the best five are read by an agent afterwards
 * (rule-reasons-prompt.ts):
 *
 * - **the same lines**: the commits that wrote the lines of the rule belong to it, which says most, or its work changed the
 *   same file, which says the more the fewer others changed that file;
 * - **the same words and numbers**, a rare one counting more than one that every ticket has, and one in a title more than one below;
 * - **the same time**: its work came into the code when the rule did. What was asked for after the lines were written is no reason;
 * - **the same feature**: its epic, labels or components name the feature.
 *
 * The number that comes out only orders the candidates. It is nobody's opinion about how well they fit. Pure and browser-safe.
 */
import { sameWord, wordsOf, type Word } from './rule-comparison.ts';

export const RULE_REASON_LIMITS = {
  /** Wishes that an agent reads for one rule. */
  candidates: 5,
  /** Characters of a wish that are compared. */
  wishChars: 20_000,
  /** Words, files and commits that are named for a pair. */
  words: 8,
  files: 5,
} as const;
const L = RULE_REASON_LIMITS;

/** What became of a wish. `dropped`: somebody decided against it. */
export type WishOutcome = 'done' | 'open' | 'dropped';

export interface Wish {
  id: string;
  title: string;
  text: string;
  /** What it belongs to: its epic, labels and components. */
  group?: string;
  outcome: WishOutcome;
  /** The day on which it was asked for, and the day on which its work came into the code, else on which it was closed (`2025-05-20`). */
  on: string | null;
  done: string | null;
  /** The commits that name it, and the files that they changed (`repository:path`). */
  commits: readonly string[];
  files: readonly string[];
}

export interface RuleToExplain {
  id: string;
  text: string;
  /** The title of its feature. */
  feature: string;
  /** The files that its lines are in (`repository:path`). */
  files: readonly string[];
  /** The commits that wrote its lines; null: nobody asked yet, or the history does not say. */
  commits: readonly string[] | null;
  /** The day of the newest of them. */
  since: string | null;
}

export interface Candidate {
  wish: string;
  /** 0 to 1, for the order only. */
  score: number;
  /** The words and numbers that both have, as the wish writes them, those that say most first. */
  words: string[];
  /** The rule's files that the work on the wish changed. */
  files: string[];
  /** A commit of the wish wrote lines of the rule. */
  lines: boolean;
  /** Days from the work on the wish to the lines of the rule; negative: the lines were there before it. Null: not known. */
  days: number | null;
}

/** What each thing counts in the order. */
const WEIGHTS = { lines: 0.55, files: 0.3, words: 0.6, time: 0.05, group: 0.05 } as const;
/** A word in a text counts this much of one in a title, and a word of the feature or of a file's name this much of one of the rule. */
const IN_TEXT = 0.7;
const AROUND = 0.3;
/** With less than this a wish is no candidate. */
const LEAST = 0.1;
/** By words alone it needs two of them, which are this much of what the rule says. */
const LEAST_WORDS = 0.12;
/** What was decided against comes after what is as near. */
const DROPPED = 0.08;
const DAY_MS = 86_400_000;
/** So many days between the work and the lines are the same time. */
const SAME_TIME = 14;

/** Words that are looked up together: `sameWord` takes no two with other beginnings for forms of one, but for `mail` and `email`. */
const bucketOf = (w: Word): string => (w.number ? `#${w.text}` : w.text.slice(0, 3));

const days = (from: string | null, to: string | null): number | null => {
  if (from === null || to === null) return null;
  const n = (Date.parse(to) - Date.parse(from)) / DAY_MS;
  return Number.isFinite(n) ? Math.round(n) : null;
};

/** The signs that `wordsOf` keeps units by, as people write them. */
const UNITS: Readonly<Record<string, string>> = { '€uro': '€', $ollar: '$', '£ound': '£', '%ercent': '%', '¥uan': '¥' };
const written = (word: string): string => UNITS[word] ?? word;

/** `apps/shop/src/cancelOrder.ts`: cancel order. */
const nameWords = (file: string): string => {
  const name = file.split(/[/\\:]/).at(-1)!.replace(/\.[A-Za-z0-9]{1,8}$/, '');
  return name.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').replace(/[-_.]+/g, ' ');
};

interface Said {
  word: Word;
  weight: number;
}

/** The words of a text, each once, with what it counts. */
function saidOf(texts: ReadonlyArray<[string, number]>): Said[] {
  const out = new Map<string, Said>();
  for (const [text, weight] of texts) {
    for (const word of wordsOf(text)) {
      const key = `${word.number ? '#' : ''}${word.text}`;
      const known = out.get(key);
      if (!known) out.set(key, { word, weight });
      else if (known.weight < weight) known.weight = weight;
    }
  }
  return [...out.values()];
}

interface Entry {
  word: Word;
  /** Places of the wishes that have it, with what it counts there. */
  in: Array<[wish: number, weight: number]>;
}

export interface WishIndex {
  /** The wishes that may be the reason of a rule, the best first. `among`: only these ids (a second time only what is new is looked at). */
  candidatesOf(rule: RuleToExplain, opts?: { most?: number; among?: ReadonlySet<string> }): Candidate[];
}

/** Reads the wishes once; each rule is then looked up in what they say. */
export function wishIndex(wishes: readonly Wish[]): WishIndex {
  const buckets = new Map<string, Map<string, Entry>>();
  const byFile = new Map<string, number[]>();
  const byCommit = new Map<string, number[]>();
  /** How many words a title has, to know how much of it a rule says. */
  const titles: number[] = [];
  const groups: Word[][] = [];
  const sizes: number[] = [];
  wishes.forEach((wish, at) => {
    const said = saidOf([[wish.title, 1], [wish.text.slice(0, L.wishChars), IN_TEXT], [wish.group ?? '', AROUND]]);
    titles.push(said.filter((s) => s.weight === 1).length);
    groups.push(wish.group ? wordsOf(wish.group) : []);
    sizes.push(said.length);
    for (const { word, weight } of said) {
      const bucket = bucketOf(word);
      const words = buckets.get(bucket) ?? new Map<string, Entry>();
      if (words.size === 0) buckets.set(bucket, words);
      const entry = words.get(word.text);
      if (entry) entry.in.push([at, weight]);
      else words.set(word.text, { word, in: [[at, weight]] });
    }
    for (const file of new Set(wish.files)) byFile.set(file, [...(byFile.get(file) ?? []), at]);
    for (const commit of new Set(wish.commits)) byCommit.set(commit, [...(byCommit.get(commit) ?? []), at]);
  });
  const all = Math.max(1, wishes.length);
  const usual = sizes.reduce((n, s) => n + s, 0) / all || 1;
  const rarity = (having: number) => Math.log(1 + (all + 1) / (1 + having));
  const entriesOf = (word: Word): Entry[] => {
    const words = buckets.get(bucketOf(word));
    if (!words) return [];
    const same = words.get(word.text);
    if (word.number || word.run) return same ? [same] : [];
    return [...words.values()].filter((e) => e === same || sameWord(e.word, word));
  };

  return {
    candidatesOf(rule, { most: limit = L.candidates, among } = {}) {
      const found = new Map<number, { words: Array<{ text: string; weight: number; own: boolean }>; said: number; ofTitle: number; files: string[]; near: number; lines: boolean }>();
      const at = (i: number) => {
        const known = found.get(i);
        if (known) return known;
        const fresh = { words: [], said: 0, ofTitle: 0, files: [], near: 0, lines: false };
        found.set(i, fresh);
        return fresh;
      };
      const taken = (i: number) => among === undefined || among.has(wishes[i]!.id);

      const said = saidOf([[rule.text, 1], [rule.feature, AROUND], ...rule.files.map((f): [string, number] => [nameWords(f), AROUND])]);
      let whole = 0;
      for (const { word, weight } of said) {
        const entries = entriesOf(word);
        /** One rule word counts once in a wish, however many forms of it are there. */
        const best = new Map<number, { weight: number; text: string }>();
        for (const e of entries) for (const [i, w] of e.in) if ((best.get(i)?.weight ?? 0) < w) best.set(i, { weight: w, text: e.word.text });
        const counts = rarity(best.size) * (word.number ? 1.5 : 1) * weight;
        // two characters of a writing without spaces share one of them with the next two
        whole += word.run ? counts / 2 : counts;
        for (const [i, b] of best) {
          if (!taken(i)) continue;
          const own = at(i);
          const gives = (word.run ? counts / 2 : counts) * b.weight;
          own.said += gives;
          if (weight === 1 && b.weight === 1) own.ofTitle++;
          own.words.push({ text: b.text, weight: gives, own: weight === 1 });
        }
      }

      const files = [...new Set(rule.files)];
      for (const file of files) {
        const having = byFile.get(file) ?? [];
        for (const i of having) {
          if (!taken(i)) continue;
          const own = at(i);
          own.files.push(file);
          // a file that everybody changed says nothing
          own.near = Math.max(own.near, 1 / Math.sqrt(having.length));
        }
      }
      for (const commit of rule.commits ?? []) for (const i of byCommit.get(commit) ?? []) if (taken(i)) at(i).lines = true;

      const feature = saidOf([[rule.feature, 1]]);
      const out: Candidate[] = [];
      for (const [i, own] of found) {
        const wish = wishes[i]!;
        const ofRule = whole === 0 ? 0 : own.said / whole;
        const ofTitle = titles[i] === 0 ? 0 : Math.min(1, own.ofTitle / titles[i]!);
        // many words have some of every rule
        const words = (0.65 * ofRule + 0.35 * ofTitle) / (0.75 + 0.25 * Math.min(8, sizes[i]! / usual));
        const meant = own.words.filter((w) => w.own);
        const enough = meant.length >= 2 && ofRule >= LEAST_WORDS;
        if (!own.lines && own.files.length === 0 && !enough) continue;
        const apart = days(wish.done ?? wish.on, rule.since);
        const asked = days(wish.on, rule.since);
        const time = apart !== null && Math.abs(apart) <= SAME_TIME ? 1 : asked !== null && asked < 0 && !own.lines ? -1 : 0;
        const near = feature.some((f) => groups[i]!.some((g) => sameWord(f.word, g))) ? 1 : 0;
        const score = WEIGHTS.words * words + (own.lines ? WEIGHTS.lines : WEIGHTS.files * own.near) + WEIGHTS.time * time + WEIGHTS.group * near - (wish.outcome === 'dropped' ? DROPPED : 0);
        if (score < LEAST) continue;
        out.push({
          wish: wish.id,
          score: Math.round(Math.min(1, score) * 1000) / 1000,
          words: [...new Set(meant.sort((a, b) => b.weight - a.weight).map((w) => written(w.text)))].slice(0, L.words),
          files: own.files.slice(0, L.files),
          lines: own.lines,
          days: apart,
        });
      }
      return out.sort((a, b) => b.score - a.score || (a.wish < b.wish ? -1 : 1)).slice(0, limit);
    },
  };
}
