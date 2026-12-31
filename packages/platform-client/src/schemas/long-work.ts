/**
 * TIM-3: the table that says which model takes which step of the agent's long work (docs/specs/recovery-runs.md, "Which model does what").
 *
 * A person says a word for the whole of it, **Recommended**, **Strong** or **Quick** (`model-words.ts`). Strong and Quick are one model for
 * every step. Recommended decides by the step: what has to be understood as a whole, and what is written, goes to the strong model; what is
 * much and simple goes to the quick one, which costs a part of it and is faster.
 *
 * This is the one place where a step has its model. Whoever adds a step to the work of a run adds it here first:
 * `recovery/__tests__/step-models.test.ts` fails for one that is missing.
 */
import type { ModelWord } from './model-words.ts'

export const LONG_WORK_STEPS = [
  /** The files of the code, sorted by what people do with them; many, and each by itself. */
  'read_code',
  /** What people wrote about the product: few pages, and all of the tree rests on them. */
  'read_documents',
  /** One tree of features of everything that was found, its corrections, and what a person says to the agent about it. */
  'tree',
  /** What the documents of a feature say, held against its code. */
  'compare',
  /** The parts of the system that no build file shows. */
  'map',
  /** The pages of a branch: features, requirements, criteria, designs. */
  'write',
  /** A second agent looks whether a page says everything, and writes what is missing (DPH-5). */
  'complete',
  /** What people wrote and no branch read. */
  'read_rest',
  /** Features of different branches that say the same. */
  'merge',
  /** The first look at a rule beside its code. */
  'check',
  /** A rule that is wrong, written again. */
  'rewrite',
  /** The last look: at a rule that was written again, and at one that the first look could not tell of. */
  'last_check',
  /** What of the report costs most. */
  'weigh',
  /** A page that is changed because of a line of the report. */
  'change_page',
  /** The code of a feature read again by an agent that does not know the rules (RUL-6). */
  'second_look',
  /** A whole repository, sorted into what matters to the rules and what does not. */
  'sort_code',
  /** Tickets and change requests beside the rules (SOU-5). */
  'match_tickets',
] as const
export type LongWorkStep = (typeof LONG_WORK_STEPS)[number]

/** The models of long work: there is none in the middle. */
export const LONG_WORK_KINDS = ['strong', 'quick'] as const
export type LongWorkKind = (typeof LONG_WORK_KINDS)[number]

export const LONG_WORK_KIND_OF_STEP = {
  read_code: 'quick',
  read_documents: 'strong',
  tree: 'strong',
  compare: 'quick',
  map: 'quick',
  write: 'strong',
  // a second agent that is not the writer, and that quotes the words it rests on
  complete: 'quick',
  read_rest: 'quick',
  merge: 'quick',
  // measured (bench/old-systems): the quick model finds as many of the wrong rules as the strong one, for a fifth of the money
  check: 'quick',
  rewrite: 'strong',
  last_check: 'strong',
  weigh: 'quick',
  change_page: 'strong',
  second_look: 'strong',
  sort_code: 'quick',
  match_tickets: 'quick',
} as const satisfies Record<LongWorkStep, LongWorkKind>

/** The kind of model for a step, by the word that a person chose for the whole work. */
export const longWorkKindFor = (word: ModelWord, step: LongWorkStep): LongWorkKind => (word === 'recommended' ? LONG_WORK_KIND_OF_STEP[step] : word)
