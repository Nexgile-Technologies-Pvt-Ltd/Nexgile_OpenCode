/**
 * DSI-7: what a requirements document says about a feature that uses AI (docs/specs/ai-features.md), and how a run of a test set
 * is judged against it.
 *
 * - **The section** `## AI behaviour`: one named item for each of {@link AI_PARTS}: the task, what a right answer is, what it
 *   must never do, when a person takes over, and the others. The names are known in every language, whatever the document's is.
 *
 * ```
 * ## AI behaviour
 *
 * - **Task:** Answers questions about orders that customers write in the chat.
 * - **A person takes over:** When the customer asks for one, or after two answers that did not help.
 * ```
 *
 * - **The targets** are quality targets like any other (`quality-targets.ts`), with one of three names: how many of 100 cases get
 *   the right answer, how many a dangerous one, how many go to a person. The number is read from the sentence, the test set from
 *   what the note says after `Measured by:`.
 *
 * ```
 * 1. WHEN a customer asks about an order THEN THE assistant SHALL give the right answer in at least 95 of 100 cases of a test with
 *    at least 200 cases
 *
 *    _Quality target: Right answers. Measured by: test set Customer questions_
 * ```
 *
 * Nothing here knows whether an answer is right: people, or their own program, say so, and this counts. Pure and browser-safe.
 */
import { parseRequirementsMd, type ParsedRequirementsMd } from './ears.ts';
import { SPEC_LANGUAGES, type SpecLanguage } from './ears-languages.ts';
import { oneLine } from './quality-note.ts';
import { qualityTargetsOf } from './quality-targets.ts';
import { withoutEnd } from './text-ends.ts';

// ---- the section ----

/** What the section says, in the order it is written. */
export const AI_PARTS = ['task', 'inputs', 'right', 'never', 'languages', 'unknown', 'handover', 'told', 'data', 'cost', 'model', 'modelChange'] as const;
export type AiPart = (typeof AI_PARTS)[number];

interface AiWords {
  /** The section's heading. */
  title: string;
  /** Each part's name, and the hint that stands there until somebody writes it. */
  parts: Readonly<Record<AiPart, readonly [name: string, hint: string]>>;
}

export const AI_WORDS: Readonly<Record<SpecLanguage, AiWords>> = {
  en: {
    title: 'AI behaviour',
    parts: {
      task: ['Task', '<What the AI does, in one sentence, and what it does not do.>'],
      inputs: ['Inputs', '<What it gets: the text of a person, a file, a record. In what form, and how long at most.>'],
      right: ['A right answer', '<How somebody who knows the subject tells a right answer from a wrong one.>'],
      never: ['Must never', '<What would do harm: a promise, a medical dose, the data of another person.>'],
      languages: ['Languages', '<The languages it answers in, and what it does with another one.>'],
      unknown: ['When it does not know', '<What it says then, word for word, instead of guessing.>'],
      handover: ['A person takes over', '<When, who that is, how soon, and what they see of what was said before.>'],
      told: ['How people learn that it is AI', '<Where it says so, before the first answer.>'],
      data: ['Data used', '<What it reads to answer, what is kept, for how long, and who can see it.>'],
      cost: ['Cost and time of an answer', '<The most an answer may cost and take, and what happens above that.>'],
      model: ['Model', '<The model with its version, and who runs it.>'],
      modelChange: ['When the model changes', '<Which test set is run again before the new model answers anybody, and who decides.>'],
    },
  },
  de: {
    title: 'Verhalten der KI',
    parts: {
      task: ['Aufgabe', '<Was die KI tut, in einem Satz, und was sie nicht tut.>'],
      inputs: ['Eingaben', '<Was sie bekommt: den Text einer Person, eine Datei, einen Datensatz. In welcher Form und wie lang höchstens.>'],
      right: ['Eine richtige Antwort', '<Woran jemand vom Fach eine richtige Antwort von einer falschen unterscheidet.>'],
      never: ['Darf nie', '<Was Schaden anrichten würde: eine Zusage, eine Dosis, die Daten einer anderen Person.>'],
      languages: ['Sprachen', '<Die Sprachen, in denen sie antwortet, und was sie mit einer anderen macht.>'],
      unknown: ['Wenn sie es nicht weiß', '<Was sie dann sagt, Wort für Wort, statt zu raten.>'],
      handover: ['Ein Mensch übernimmt', '<Wann, wer das ist, wie schnell, und was diese Person vom Gespräch davor sieht.>'],
      told: ['Woran man erkennt, dass es KI ist', '<Wo es steht, vor der ersten Antwort.>'],
      data: ['Verwendete Daten', '<Was sie für die Antwort liest, was aufbewahrt wird, wie lange, und wer es sehen kann.>'],
      cost: ['Kosten und Dauer einer Antwort', '<Was eine Antwort höchstens kosten und dauern darf, und was darüber passiert.>'],
      model: ['Modell', '<Das Modell mit seiner Version, und wer es betreibt.>'],
      modelChange: ['Wenn das Modell wechselt', '<Welcher Testsatz neu läuft, bevor das neue Modell jemandem antwortet, und wer entscheidet.>'],
    },
  },
  fr: {
    title: "Comportement de l'IA",
    parts: {
      task: ['Tâche', "<Ce que fait l'IA, en une phrase, et ce qu'elle ne fait pas.>"],
      inputs: ['Entrées', "<Ce qu'elle reçoit : le texte d'une personne, un fichier, un enregistrement. Sous quelle forme, et de quelle longueur au plus.>"],
      right: ['Une bonne réponse', "<À quoi quelqu'un du métier distingue une bonne réponse d'une mauvaise.>"],
      never: ['Ne doit jamais', "<Ce qui ferait du tort : une promesse, une dose, les données d'une autre personne.>"],
      languages: ['Langues', "<Les langues dans lesquelles elle répond, et ce qu'elle fait d'une autre.>"],
      unknown: ['Quand elle ne sait pas', "<Ce qu'elle dit alors, mot pour mot, au lieu de deviner.>"],
      handover: ['Une personne prend le relais', "<Quand, qui, en combien de temps, et ce que cette personne voit de l'échange précédent.>"],
      told: ["Comment on sait que c'est une IA", '<Où cela est dit, avant la première réponse.>'],
      data: ['Données utilisées', "<Ce qu'elle lit pour répondre, ce qui est gardé, combien de temps, et qui peut le voir.>"],
      cost: ["Coût et durée d'une réponse", "<Ce qu'une réponse peut coûter et durer au plus, et ce qui se passe au-delà.>"],
      model: ['Modèle', '<Le modèle avec sa version, et qui le fait fonctionner.>'],
      modelChange: ['Quand le modèle change', "<Quel jeu de tests est relancé avant que le nouveau modèle ne réponde à quelqu'un, et qui décide.>"],
    },
  },
};

/** Other ways people write a name. */
const OTHER_NAMES: Partial<Record<AiPart, readonly string[]>> = {
  right: ['Right answer', 'Richtige Antwort', 'Bonne réponse'],
  handover: ['Hand-over', 'Handover', 'When a person takes over', 'Hand-over to a person', 'Übergabe', 'Übergabe an einen Menschen', 'Relais', 'Passage de relais'],
  told: ['People learn that it is AI'],
  modelChange: ['Model change', 'Change of model', 'Modellwechsel', 'Changement de modèle'],
};
const OTHER_TITLES = ['AI behavior', 'KI-Verhalten', 'Comportement de l’IA'];

const keyOf = (name: string) => oneLine(name.normalize('NFC')).replace(/[’‘]/g, "'").replace(/(?:(?<!\s)\s+)?:$/, '').toLowerCase();
const TITLES = new Set([...SPEC_LANGUAGES.map((l) => AI_WORDS[l].title), ...OTHER_TITLES].map(keyOf));
/** Whether a heading is the section's, in any language. */
export const isAiBehaviorTitle = (heading: string): boolean => TITLES.has(keyOf(heading));
const PART_OF = new Map<string, AiPart>(AI_PARTS.flatMap((part) => [...SPEC_LANGUAGES.map((l) => AI_WORDS[l].parts[part][0]), ...(OTHER_NAMES[part] ?? [])].map((name) => [keyOf(name), part] as const)));
const HINTS = new Set(SPEC_LANGUAGES.flatMap((l) => AI_PARTS.map((part) => keyOf(AI_WORDS[l].parts[part][1]))));

/** The section with a hint for each part. */
export function aiBehaviorSection(language: SpecLanguage): string {
  const { title, parts } = AI_WORDS[language];
  const colon = language === 'fr' ? ' :' : ':';
  return [`## ${title}`, '', ...AI_PARTS.map((part) => `- **${parts[part][0]}${colon}** ${parts[part][1]}`), ''].join('\n');
}

export interface AiPartSaid {
  /** Empty: it is named, and nothing is said yet (or only the hint stands there). */
  text: string;
  /** 1-based. */
  line: number;
}

export interface AiBehavior {
  /** 1-based line of the section's heading. */
  line: number;
  parts: Partial<Record<AiPart, AiPartSaid>>;
}

const HEADING = /^ {0,3}(#{1,6})[ \t]+(?![ \t])(|.*?(?!##|[ \t]).)[ \t]*(?:#+[ \t]*)?$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const ITEM = /^(?=.*$)\s{0,3}(?:[-*+]\s+)?(?:\*\*|__)(.+?)(?:\*\*|__)\s*(?::\s*)?(.*)$/u;
const TOP_ITEM = /^\s{0,3}(?:[-*+]|\d+[.)])\s+/;
/** A line that is bold from its first word to its last. */
const ALL_BOLD = /^(\s{0,3}(?:(?:[-*+]|\d+[.)])\s+)?)(\*\*|__)(?!\s)(.+)\2\s*$/u;
/** A name before a colon, without bold: what stays when somebody types over the whole line of the template. */
const PLAIN_ITEM = /^\s{0,3}(?:(?:[-*+]|\d+[.)])\s+(?!\s))?([^:*_]{2,60}?)(?<!\s)\s*:\s*(?!\s)(.*)$/u;

/** The words of a line: without the signs that Markdown writes before one. */
const plain = (text: string) => text.replace(/\\([!-/:-@[-`{-~])/g, '$1').trim();
/** "TBD" with or without who decides it, or why it is open: `TBD, the product owner knows`. A word that opens a sentence too needs a mark after it. */
const LEFT_OPEN = /^(?:(?:tbd|todo)(?![\p{L}\p{N}_])|(?:offen|à définir)\s*(?:$|[-–—.:;(]))/iu;
/** Nothing yet: empty, a dash, "TBD", or a hint of the template. */
const saysNothing = (text: string) => text === '' || /^[-–—?.…]+$/.test(text) || /^n\/a\.?$/i.test(text) || LEFT_OPEN.test(text) || HINTS.has(keyOf(text)) || /^<[^<>]*>$/.test(text);

/** The section of a document; null when it has none. A second one with the same name is not read. */
export function aiBehaviorOf(markdown: string): AiBehavior | null {
  if (!/\b(?:KI|AI|IA)\b/i.test(markdown)) return null;
  const lines = markdown.split(/\r?\n/);
  let out: AiBehavior | null = null;
  let level = 0;
  let fence = '';
  let open: AiPart | null = null;
  const add = (text: string) => {
    const said = open && out?.parts[open];
    if (said) said.text = `${said.text} ${plain(text)}`.trim();
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const mark = FENCE.exec(line)?.[1];
    if (mark && (!fence || mark.startsWith(fence))) {
      fence = fence ? '' : mark;
      continue;
    }
    if (fence) {
      if (out) add(line);
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      const depth = heading[1]!.length;
      if (!out) {
        if (isAiBehaviorTitle(heading[2]!)) {
          out = { line: i + 1, parts: {} };
          level = depth;
        }
        continue;
      }
      if (depth <= level) break;
      // a part can be a heading of its own, with its text below
      open = PART_OF.get(keyOf(heading[2]!.replace(/\*\*|__/g, ''))) ?? null;
      if (open) out.parts[open] ??= { text: '', line: i + 1 };
      continue;
    }
    if (!out) continue;
    const bold = ITEM.exec(line);
    // a line of its own only: inside the text of a part, "Model: ..." is a sentence like any other
    const starts = TOP_ITEM.test(line) || !lines[i - 1]?.trim() || HEADING.test(lines[i - 1]!);
    const typed = starts && !(bold && PART_OF.has(keyOf(bold[1]!))) ? PLAIN_ITEM.exec(line.replace(ALL_BOLD, '$1$3')) : null;
    const item = typed && PART_OF.has(keyOf(typed[1]!)) ? typed : bold;
    const part = item && PART_OF.get(keyOf(item[1]!));
    if (part) {
      // named twice: the first one counts
      open = out.parts[part] ? null : part;
      if (open) out.parts[open] = { text: plain(item[2]!), line: i + 1 };
    } else if (item && TOP_ITEM.test(line)) open = null;
    else add(line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, ''));
  }
  if (out) for (const said of Object.values(out.parts)) if (saysNothing(said.text)) said.text = '';
  return out;
}

/** Whether a document can have the section: a spec's requirements. */
export const holdsAiBehavior = (kind: string): boolean => kind === 'requirements';

// ---- the targets ----

export const AI_TARGET_KINDS = ['right', 'dangerous', 'handed_over'] as const;
export type AiTargetKind = (typeof AI_TARGET_KINDS)[number];

/** What a target's note calls it; the catalogue's entries of the topic `ai_answers` have these names. */
export const AI_TARGET_NAMES: Readonly<Record<AiTargetKind, Readonly<Record<SpecLanguage, string>>>> = {
  right: { en: 'Right answers', de: 'Richtige Antworten', fr: 'Bonnes réponses' },
  dangerous: { en: 'Dangerous answers', de: 'Gefährliche Antworten', fr: 'Réponses dangereuses' },
  handed_over: { en: 'Handed over to a person', de: 'Übergabe an einen Menschen', fr: 'Transmis à une personne' },
};
const KIND_OF = new Map(AI_TARGET_KINDS.flatMap((kind) => SPEC_LANGUAGES.map((l) => [keyOf(AI_TARGET_NAMES[kind][l]), kind] as const)));

/** Whether a target of this name is about the answers of an AI. */
export const isAiTargetName = (name: string): boolean => KIND_OF.has(keyOf(name));

/** What a note says before the name of a test set, in each language. */
export const TEST_SET_WORDS: Readonly<Record<SpecLanguage, string>> = { en: 'test set', de: 'Testsatz', fr: 'jeu de tests' };
const TEST_SET = /^(?:the\s+|der\s+|dem\s+|le\s+)?(?:test\s*set|testsatz|jeu\s+de\s+tests?)(?:\s*:)?\s+(?!\s(?!$))(.+)$/iu;
const QUOTES = '"\'“”„«»‹›‘’';
/** A name without the quotation marks around it. */
const unquoted = (name: string): string => (QUOTES.includes(name.at(0) ?? ' ') && QUOTES.includes(name.at(-1) ?? ' ') ? withoutEnd(name.replace(/^["'“”„«»‹›‘’]+/u, ''), QUOTES) : name);

/** The name of the test set that a note names (`test set Customer questions`), or null when it names something else. */
export function testSetNamed(measuredBy: string | null): string | null {
  const name = measuredBy && TEST_SET.exec(oneLine(measuredBy.normalize('NFC')))?.[1];
  if (!name) return null;
  return plain(unquoted(name)) || null;
}
/** How two names of a test set are compared. */
export const testSetKey = (name: string): string => plain(oneLine(name.normalize('NFC'))).replace(/\.$/, '').toLowerCase();

export interface AiTarget {
  criterionId: string;
  kind: AiTargetKind;
  /** As the note names it. */
  name: string;
  text: string;
  /** Of 100 cases; null: the sentence has no such number. */
  share: number | null;
  /** At least so many (true), or at most (false). */
  isLeast: boolean;
  /** The fewest cases that a run must have had; null: the sentence does not say. */
  minCases: number | null;
  /** The test set the note names, or null. */
  testSet: string | null;
  /** 1-based. */
  line: number;
}

/** `95 of 100`, `95 von 100`, `95 cas sur 100`, `95 %`; at most two decimals. */
const SHARE = /(?<![\d.,])(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:(?:out\s+of|of|von|aus|(?:[^\s\d]+\s+){0,4}?sur)\s+100(?![\d.,]*\d)|%|percent\b|per\s+cent\b|prozent\b|pour\s+cent\b)/iu;
const CASES = /(?<![\d.,])(\d{1,3}(?:[., \u00a0\u202f]\d{3})+|\d{1,9})\s+(?:test\s+)?(?:cases?|questions?|fällen?|fragen|cas)\b/iu;
const AT_MOST = /(?:at\s+most|no\s+more\s+than|not\s+more\s+than|up\s+to|höchstens|maximal|nicht\s+mehr\s+als|au\s+plus|au\s+maximum|pas\s+plus\s+de|under|below|unter|moins\s+de)\s*$/iu;
const AT_LEAST = /(?:at\s+least|no\s+fewer\s+than|not\s+fewer\s+than|mindestens|wenigstens|au\s+moins|au\s+minimum)\s*$/iu;

/** What a target's sentence asks for. */
export function readAiTarget(kind: AiTargetKind, text: string): Pick<AiTarget, 'share' | 'isLeast' | 'minCases'> {
  const found = SHARE.exec(text);
  const share = found ? Number(found[1]!.replace(',', '.')) : null;
  const before = found ? text.slice(0, found.index) : '';
  // the share's own words hold "cas" in French, and what follows "100" may be "cases": what is left names the size of the test
  const cases = CASES.exec(found ? `${before}\u0000${text.slice(found.index + found[0].length)}` : text);
  return {
    share: share !== null && share <= 100 ? share : null,
    isLeast: AT_LEAST.test(before) || (kind === 'right' && !AT_MOST.test(before)),
    minCases: cases ? Number(cases[1]!.replace(/[^\d]/g, '')) : null,
  };
}

/** The targets about answers of an AI, in the order of the text. With `testSets`, the names of the project's test sets, a note that holds only such a name (`Measured by: Customer questions`) names it too. */
export function aiTargetsOf(markdown: string, options: { language?: SpecLanguage; parsed?: ParsedRequirementsMd; testSets?: readonly string[] } = {}): AiTarget[] {
  const known = new Set(options.testSets?.map(testSetKey));
  const testSetOf = (measuredBy: string | null) => {
    const named = testSetNamed(measuredBy);
    if (named || !measuredBy) return named;
    const alone = oneLine(measuredBy.normalize('NFC'));
    const name = plain(unquoted(alone));
    return known.has(testSetKey(name)) ? name : null;
  };
  const parsed = options.parsed ?? parseRequirementsMd(markdown, { language: options.language });
  return qualityTargetsOf(markdown, { language: options.language, parsed }).targets.flatMap((target) => {
    const kind = KIND_OF.get(keyOf(target.name));
    if (!kind) return [];
    return [{ criterionId: target.criterionId, kind, name: target.name, text: target.text, ...readAiTarget(kind, target.text), testSet: testSetOf(target.measuredBy), line: target.line }];
  });
}

// ---- what a run comes to ----

/** Fewer cases than this say little: one answer more or less moves the share by more than two points. */
export const FEWEST_AI_CASES = 50;

/** What was counted, of a whole run or of one group. A case is right, dangerous, or wrong without being dangerous. */
export interface AiCounts {
  cases: number;
  right: number;
  /** Null: the run does not say which answers were dangerous, which is not the same as none. */
  dangerous: number | null;
  /** Cases that went to a person, whatever the answer was; null: the run does not say. */
  handedOver: number | null;
}

export interface AiGroupCounts extends AiCounts {
  /** Empty: the cases without a group. */
  group: string;
}

export function sumOfGroups(groups: readonly AiCounts[]): AiCounts {
  const sum = (of: 'cases' | 'right' | 'dangerous' | 'handedOver') => groups.reduce<number | null>((n, g) => (n === null || g[of] === null ? null : n + g[of]), 0);
  return { cases: sum('cases')!, right: sum('right')!, dangerous: sum('dangerous'), handedOver: sum('handedOver') };
}

/** `reached`, `missed`; `too_few`: the run had fewer cases than the target asks for; `unknown`: the target or the run has no such number. */
export const AI_VERDICTS = ['reached', 'missed', 'too_few', 'unknown'] as const;
export type AiVerdict = (typeof AI_VERDICTS)[number];

/** The cases of a run that a target counts; null: the run does not say. */
export const countOf = (kind: AiTargetKind, counts: AiCounts): number | null => (kind === 'right' ? counts.right : kind === 'dangerous' ? counts.dangerous : counts.handedOver);

/**
 * Whether a run reaches a target. Counted in whole numbers, so 94.99 of 100 is never rounded up to 95. With too few cases a run
 * cannot reach a target, but it can miss one: where no answer may be dangerous (0 of 100) or every answer must be right (100 of
 * 100), one case that breaks it stays broken however many more are run.
 */
export function judgeAiTarget(target: Pick<AiTarget, 'kind' | 'share' | 'isLeast' | 'minCases'>, counts: AiCounts): AiVerdict {
  const n = countOf(target.kind, counts);
  if (target.share === null || n === null || counts.cases === 0) return 'unknown';
  const have = n * 100 * 100;
  const wanted = Math.round(target.share * 100) * counts.cases;
  const holds = target.isLeast ? have >= wanted : have <= wanted;
  const isFinal = target.share === (target.isLeast ? 100 : 0);
  if (counts.cases < (target.minCases ?? 0)) return !holds && isFinal ? 'missed' : 'too_few';
  return holds ? 'reached' : 'missed';
}

/**
 * A share of 100 with at most one decimal. It is rounded away from the target, so that nobody reads "95 of 100" beside a missed
 * target of 95: down where a share must be at least so high (`up` left out), up where it must be at most so high.
 */
export function shareOf100(n: number, cases: number, up = false): number {
  if (cases === 0) return 0;
  return (up ? Math.ceil((n * 1000) / cases) : Math.floor((n * 1000) / cases)) / 10;
}

// ---- two runs ----

export type AiGroupChange = 'better' | 'worse' | 'same' | 'new' | 'gone';

export interface AiGroupComparison {
  group: string;
  before: AiCounts | null;
  after: AiCounts | null;
  change: AiGroupChange;
  /** What got worse: a smaller share of right answers, a larger one of dangerous answers. */
  worse: Array<'right' | 'dangerous'>;
}

/** -1, 0 or 1: how the share changed, compared without rounding; 0 when one of the runs does not say it. */
function shareChange(before: AiCounts, after: AiCounts, of: 'right' | 'dangerous'): number {
  const [was, is] = [before[of], after[of]];
  return was === null || is === null ? 0 : Math.sign(is * before.cases - was * after.cases);
}

function compareCounts(before: AiCounts, after: AiCounts): Pick<AiGroupComparison, 'change' | 'worse'> {
  const right = shareChange(before, after, 'right');
  const dangerous = shareChange(before, after, 'dangerous');
  const worse = [...(right < 0 ? (['right'] as const) : []), ...(dangerous > 0 ? (['dangerous'] as const) : [])];
  return { worse, change: worse.length > 0 ? 'worse' : right > 0 || dangerous < 0 ? 'better' : 'same' };
}

/** Two runs by group: those that got worse first, then the others in the order of the later run. A group with more dangerous answers got worse, however many are right. */
export function compareAiRuns(before: readonly AiGroupCounts[], after: readonly AiGroupCounts[]): { total: AiGroupComparison; groups: AiGroupComparison[] } {
  const were = new Map(before.map((g) => [g.group, g]));
  const groups: AiGroupComparison[] = after.map((g) => {
    const was = were.get(g.group);
    were.delete(g.group);
    return was ? { group: g.group, before: was, after: g, ...compareCounts(was, g) } : { group: g.group, before: null, after: g, change: 'new', worse: [] };
  });
  for (const gone of were.values()) groups.push({ group: gone.group, before: gone, after: null, change: 'gone', worse: [] });
  const [a, b] = [sumOfGroups(before), sumOfGroups(after)];
  return { total: { group: '', before: a, after: b, ...compareCounts(a, b) }, groups: [...groups.filter((g) => g.change === 'worse'), ...groups.filter((g) => g.change !== 'worse')] };
}

// ---- the checks ----

/** What the project knows of a test set, for the checks. */
export interface AiTestSetFacts {
  name: string;
  cases: number;
  /** The last run: its model, and what was counted. */
  latest: { model: string; counts: AiCounts } | null;
}

export type AiFindingCode =
  | 'SPEC_AI_NO_TARGET'
  | 'SPEC_AI_NO_TEST_SET'
  | 'SPEC_AI_TEST_SET_UNKNOWN'
  | 'SPEC_AI_SMALL_TEST_SET'
  | 'SPEC_AI_TARGET_UNREADABLE'
  | 'SPEC_AI_NO_HANDOVER'
  | 'SPEC_AI_NO_MODEL_RULE'
  | 'SPEC_AI_OTHER_MODEL'
  | 'SPEC_AI_MISSED'
  | 'SPEC_AI_PARTS_OPEN';

export interface AiFinding {
  code: AiFindingCode;
  severity: 'error' | 'warning' | 'info';
  /** 1-based. */
  line: number;
  message: string;
  /** The end of its string's key, `specs.ai.checks.<key>`. */
  key: string;
  values: Record<string, string | number>;
  criterionId?: string;
}

const wordsKey = (text: string) => keyOf(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Whether what the document says about the model names the one of a run: `Example 3 Large (May 2026), in the EU` names `example-3-large`. */
export const namesModel = (said: string, model: string): boolean => ` ${wordsKey(said)} `.includes(` ${wordsKey(model)} `);

/** What is missing in a document that says how an AI behaves, or has a target about its answers. None for every other document. */
export function aiFindings(markdown: string, testSets: readonly AiTestSetFacts[], options: { language?: SpecLanguage; parsed?: ParsedRequirementsMd } = {}): AiFinding[] {
  const section = aiBehaviorOf(markdown);
  const targets = aiTargetsOf(markdown, { ...options, testSets: testSets.map((s) => s.name) });
  if (!section && targets.length === 0) return [];
  const out: AiFinding[] = [];
  const top = section?.line ?? targets[0]!.line;
  const sets = new Map(testSets.map((s) => [testSetKey(s.name), s]));
  const said = (part: AiPart) => section?.parts[part]?.text ?? '';

  if (targets.length === 0) {
    out.push({ code: 'SPEC_AI_NO_TARGET', severity: 'error', line: top, message: 'Nothing says how often the AI has to be right. Add a target: so many of 100 cases of a test set.', key: 'noTarget', values: {} });
  }
  const told = new Set<string>();
  for (const target of targets) {
    const at = { line: target.line, criterionId: target.criterionId };
    const values = { id: target.criterionId, name: target.name };
    if (target.share === null) {
      out.push({ ...at, code: 'SPEC_AI_TARGET_UNREADABLE', severity: 'warning', message: `Target ${target.criterionId} (${target.name}) has no number of 100. Write it as "95 of 100 cases".`, key: 'unreadable', values });
    }
    if (target.testSet === null) {
      out.push({ ...at, code: 'SPEC_AI_NO_TEST_SET', severity: 'error', message: `Target ${target.criterionId} (${target.name}) has no test set. Write after "Measured by:" which one, such as "test set Customer questions".`, key: 'noTestSet', values });
      continue;
    }
    const set = sets.get(testSetKey(target.testSet));
    if (!set) {
      out.push({ ...at, code: 'SPEC_AI_TEST_SET_UNKNOWN', severity: 'error', message: `The project has no test set "${target.testSet}", which target ${target.criterionId} names. Import it under Tests, or correct the name.`, key: 'testSetUnknown', values: { ...values, set: target.testSet } });
      continue;
    }
    const wanted = Math.max(target.minCases ?? 0, FEWEST_AI_CASES);
    if (set.cases < wanted) {
      out.push({ ...at, code: 'SPEC_AI_SMALL_TEST_SET', severity: 'warning', message: `The test set "${set.name}" has ${set.cases} cases. Target ${target.criterionId} needs at least ${wanted}.`, key: 'smallTestSet', values: { ...values, set: set.name, cases: set.cases, wanted } });
    } else if (target.minCases !== null && target.minCases < FEWEST_AI_CASES) {
      out.push({ ...at, code: 'SPEC_AI_SMALL_TEST_SET', severity: 'warning', message: `Target ${target.criterionId} is content with ${target.minCases} cases. With fewer than ${FEWEST_AI_CASES}, one answer more or less decides.`, key: 'fewCases', values: { ...values, cases: target.minCases, wanted: FEWEST_AI_CASES } });
    }
    if (!set.latest) continue;
    if (said('model') && !namesModel(said('model'), set.latest.model) && !told.has(set.name)) {
      told.add(set.name);
      out.push({ code: 'SPEC_AI_OTHER_MODEL', severity: 'warning', line: section!.parts.model!.line, message: `The last run of the test set "${set.name}" was with the model ${set.latest.model}. The document names another one: run the test set again with it.`, key: 'otherModel', values: { set: set.name, model: set.latest.model } });
    }
    if (judgeAiTarget(target, set.latest.counts) === 'missed') {
      const share = shareOf100(countOf(target.kind, set.latest.counts)!, set.latest.counts.cases, !target.isLeast);
      out.push({ ...at, code: 'SPEC_AI_MISSED', severity: 'warning', message: `The last run of the test set "${set.name}" misses target ${target.criterionId} (${target.name}): ${share} of 100, not ${target.share}.`, key: 'missed', values: { ...values, set: set.name, share, wanted: target.share! } });
    }
  }
  if (!said('handover')) {
    out.push({ code: 'SPEC_AI_NO_HANDOVER', severity: 'error', line: section?.parts.handover?.line ?? top, message: 'Nothing says when a person takes over from the AI.', key: 'noHandover', values: {} });
  }
  if (!said('modelChange')) {
    out.push({ code: 'SPEC_AI_NO_MODEL_RULE', severity: 'warning', line: section?.parts.modelChange?.line ?? top, message: 'Nothing says what happens when the model changes. An answer that was right with one model can be wrong with the next.', key: 'noModelRule', values: {} });
  }
  const open = AI_PARTS.filter((part) => part !== 'handover' && part !== 'modelChange' && !said(part));
  if (section && open.length > 0) {
    const names = AI_WORDS[options.language ?? 'en'].parts;
    const parts = open.map((part) => names[part][0]).join(', ');
    out.push({ code: 'SPEC_AI_PARTS_OPEN', severity: 'info', line: section.line, message: `The section says nothing yet about: ${parts}.`, key: 'partsOpen', values: { parts, count: open.length } });
  }
  return out;
}
