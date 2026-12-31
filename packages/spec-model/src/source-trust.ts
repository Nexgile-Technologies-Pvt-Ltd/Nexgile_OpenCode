/**
 * SOU-1: in which order a source is believed, the same in a long run, in the chat and in a flag (docs/specs/recovery-runs.md).
 *
 * There are two questions, and no source answers both:
 *
 * - *What does the product do today?* Only the code says so.
 * - *What should it do?* A handbook, a ticket, a meeting and a person say so. The one that counts is the one that nobody took back,
 *   then the one with the higher level (`approved`, `working`, `conversation`), then the newer one.
 *
 * So a page says what the code does, and what the other side says is a flag (`settle`): no agent picks one of the two in silence.
 * What only a handbook promises is no criterion, for the product does not do it. Pure.
 */

/** How much what people wrote or said counts, as the organisation says it of a file or its source (SRC-16). */
export const SOURCE_LEVELS = ['approved', 'working', 'conversation'] as const;
export type SourceLevel = (typeof SOURCE_LEVELS)[number];

/** What says how the product should be. The code is none of these. */
export interface ToldSource {
  kind: 'file' | 'ticket' | 'person';
  /** Absent: `working`, as a file without a level. What a person answers counts as said by them: `conversation`. */
  level?: SourceLevel;
  /** A person said, or the file itself says, that it is a draft. */
  draft?: boolean;
  /** Another file counts instead of it. */
  replaced?: boolean;
  withdrawn?: boolean;
  /** Whether it holds on the day the work is done; absent: it says nothing about days. */
  holds?: 'now' | 'ended' | 'not_yet';
  /** The day it is from, as `YYYY-MM-DD` or an ISO time; null: nobody knows. */
  date?: string | null;
  /** Of a ticket: whether it was built. One that is open asks for something that nobody promised yet; one that was dropped asks for nothing. */
  ticket?: 'open' | 'done' | 'dropped';
}

/**
 * `counts`: it says what should be. `asks`: a draft or an open ticket, which only says what somebody would like. `set_aside`: replaced,
 * withdrawn, over, not begun yet, or a dropped ticket: it says nothing about now, and is named only where that helps.
 */
export type SourceStanding = 'counts' | 'asks' | 'set_aside';
const STANDINGS: readonly SourceStanding[] = ['counts', 'asks', 'set_aside'];

export function standingOf(source: ToldSource): SourceStanding {
  if (source.replaced || source.withdrawn || source.holds === 'ended' || source.holds === 'not_yet' || source.ticket === 'dropped') return 'set_aside';
  return source.draft || source.ticket === 'open' ? 'asks' : 'counts';
}

const levelOf = (source: ToldSource): SourceLevel => source.level ?? (source.kind === 'person' ? 'conversation' : 'working');
const dayOf = (source: ToldSource): string => source.date?.slice(0, 10) ?? '';

/** Below 0: `a` is believed before `b`. 0: neither is, so when they differ a person decides. */
export function compareSources(a: ToldSource, b: ToldSource): number {
  const by = STANDINGS.indexOf(standingOf(a)) - STANDINGS.indexOf(standingOf(b)) || SOURCE_LEVELS.indexOf(levelOf(a)) - SOURCE_LEVELS.indexOf(levelOf(b));
  if (by !== 0) return by;
  const [x, y] = [dayOf(a), dayOf(b)];
  // one whose day nobody knows comes after one that says its day
  return x === y ? 0 : x > y ? -1 : 1;
}

/** What one source says about one point; two that say the same have the same words here. */
export interface Told {
  source: ToldSource;
  says: string;
}

export interface Settled {
  /**
   * - `agree`: the code does what the sources say. - `code_only`: nothing but the code says it. - `differs`: the code does something else.
   * - `only_on_paper`: the code does nothing of the kind. - `nothing`: nobody says anything that counts.
   */
  verdict: 'agree' | 'code_only' | 'differs' | 'only_on_paper' | 'nothing';
  /** What the page says: what the code does, or nothing. */
  page: string | null;
  /** What should be, by the source that is believed first; null: none counts. */
  should: string | null;
  /** The place of that source in what was given; -1: none. */
  by: number;
  /** The places of the others that say something else: they are named with their day, never dropped in silence. */
  others: number[];
  /** Sources that count say different things and no level decides: a person does. The newer one stands until then. */
  disputed: boolean;
}

/** What a page says about one point, and what becomes a flag. `code`: what the code does; null: it says nothing about it. */
export function settle(code: string | null, told: readonly Told[]): Settled {
  const order = told
    .map((t, at) => ({ ...t, at }))
    .filter((t) => standingOf(t.source) !== 'set_aside')
    .sort((a, b) => compareSources(a.source, b.source) || a.at - b.at);
  const first = order[0];
  // what is only asked for is no promise that the code could break, while it does what it does
  const counts = first !== undefined && (standingOf(first.source) === 'counts' || code === null || first.says === code);
  const should = counts ? first.says : null;
  const verdict = should === null ? (code === null ? 'nothing' : 'code_only') : code === null ? 'only_on_paper' : should === code ? 'agree' : 'differs';
  const others = told.flatMap((t, at) => (should !== null && t.says !== should ? [at] : []));
  const disputed = should !== null && order.some((t) => t.says !== should && standingOf(t.source) === standingOf(first!.source) && levelOf(t.source) === levelOf(first!.source));
  return { verdict, page: code, should, by: should === null ? -1 : first!.at, others, disputed };
}

/** What a criterion rests on. */
export type CriterionBasis = 'code' | 'code_and_told' | 'told' | 'concluded' | 'nothing';

/** `code`: lines of it, or a value of a configuration table; `told`: a file, a ticket, an answer; `concluded`: the agent followed it from several places. */
export function basisOf(rests: { code: boolean; told: boolean; concluded: boolean }): CriterionBasis {
  if (rests.code) return rests.told ? 'code_and_told' : 'code';
  return rests.told ? 'told' : rests.concluded ? 'concluded' : 'nothing';
}

const BETWEEN_TOLD =
  'a file that was replaced, withdrawn or does not hold today says nothing about now; a draft and an open ticket only ask for something; an approved file counts before working material, and that before a conversation; at the same level the newer one stands for now, the older one is named with its day, and a person decides.';

/** SOU-1: that order for an agent, in every prompt where it writes what a product does from code and from what people wrote. */
export const SOURCE_ORDER_RULES =
  'Whom to believe: what the code does today is what the product does. What a handbook, a ticket, a meeting or a person says is what it should do. Never mix the two, and never choose between them in silence. Where they differ, the text says what the code does, and the other side is named with its source as a difference that a person decides. Where the code says nothing about a promise, the product does not do it: write no criterion as if it did. Between two sources that say what should be: ' + BETWEEN_TOLD;

/** WHL-7: the same of a product that nobody built yet: there is no code, and what people wrote is all there is. */
export const NEW_PRODUCT_ORDER_RULES = `Whom to believe: nothing of the product is built, so it shall do what people wrote and said, and nothing else. Never choose between two of them in silence: ${BETWEEN_TOLD}`;

/**
 * SOU-2: what becomes of a difference and of an open question, for an agent, in every prompt where it writes a page. `comments`: the tool that
 * starts a comment is there, for a document that is there already.
 */
export const flagRules = (opts: { comments: boolean }): string[] => [
  '- Every difference between your sources, and every question that nobody answers, is a flag of the page: give it in `flags` of propose_document, at the criterion it is about. A page that says one side only, with the other side named in your answer or nowhere, is wrong: an answer is read once by one person, and a flag stands at its line for whoever opens the page.',
  '- The criterion itself says one thing, without "or", without a note in brackets and without the words of the flag: what the code does today, and where there is no code what the source says that counts more. The flag says the rest: `kind`, `says` (what the other place says, with where), `other` with its exact words, `wrote` (what you wrote for now and why), and one question that a person can answer with a press.',
  '- `answers` are what the person can choose from, the shortest that decide it: one that keeps your text (change keep), one that takes the other side, with the new words for `quote`, and a third only when there is one. `quote` stands in the flag, beside `answers` and not in one of them: the few words that would change, such as "15 minutes". Name in `recommended` the one you would take, or leave it out when nothing speaks for one.',
  '- An open question is a flag of the kind missing (nobody says it) or unclear (two readings), with the likely answers. A question that belongs to no line, and that you cannot go on without, is still asked.',
  '- One difference is one flag, at the line that is most about it, also when two criteria touch it. A page that says the same thing as another one has its own. Do not say it a second time with another tool (an open point, a reported difference, a question).',
  ...(opts.comments ? ['- In a document that is there already, comment_on_document takes the same: quote, kind, other, question and answers.'] : []),
  '- In your answer say only how many flags the page has, the three that matter most in a line each, and that the others stand at their lines. Do not list the rest.',
]
