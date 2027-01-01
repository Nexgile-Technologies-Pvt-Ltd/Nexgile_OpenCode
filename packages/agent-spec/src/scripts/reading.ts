/**
 * What the check knows of a script without running it: whether it can be read, what it takes from outside, whether the function "run" is
 * there (of a judge: "judge"), which fields of its input it uses, and the results that stand in it word for word.
 */

/** A place in the text, counted in characters from 0. */
interface Placed {
  at: number
}

export interface ScriptProblem extends Placed {
  /** What is wrong, as one sentence without its point: `A bracket is not closed`. */
  says: string
}

/** A value that stands in the text of a script. What is worked out while the script runs is `unknown`. */
export type Written =
  | ({ is: 'object'; fields: ReadonlyMap<string, Written>; /** More fields can come that nobody sees here. */ isOpen: boolean } & Placed)
  | ({ is: 'list'; items: readonly Written[] } & Placed)
  | ({ is: 'text'; value: string } & Placed)
  | ({ is: 'number'; value: number } & Placed)
  | ({ is: 'boolean' | 'null' | 'unknown' } & Placed)

export interface RunFunction extends Placed {
  /** Whether it can be called with one value. Null: nobody sees it here. */
  takesOne: boolean | null
  /** What it gives back, for each `return`. */
  results: readonly Written[]
  /** It ends without a result on some way, as far as it can be seen: it has no `return` with a value at all. */
  givesNothing: boolean
  /** It is written with `yield`, so it gives many values one after the other and no result. */
  isGenerator: boolean
  /** The values that it takes by their names beside the first one. Null: nobody sees it here. */
  named: NamedValues | null
}

/** `def judge(seen, tolerance="0.01")` and `function judge(seen, { tolerance = '0.01' })`. */
export interface NamedValues {
  values: ReadonlyArray<{ name: string; /** It works without this one. */ hasDefault: boolean } & Placed>
  /** It takes any others too: `**values`, `...values`. */
  isOpen: boolean
}

/** What a function is called that a step runs, and one that judges. */
export const FUNCTIONS = ['run', 'judge'] as const
export type FunctionName = (typeof FUNCTIONS)[number]

/** A field of the input that the script uses: `["customer", "name"]`. */
export interface UsedField extends Placed {
  path: readonly string[]
}

export interface ScriptReading {
  /** Why the text cannot be read as a program: the first place, because those behind it mostly follow from it. With it, the rest says nothing. */
  problem: ScriptProblem | null
  imports: ReadonlyArray<{ module: string } & Placed>
  /** The function that was looked for, "run" of a step or "judge" of a judge. Null: there is none. */
  run: RunFunction | null
  uses: readonly UsedField[]
}

export const unread = (problem: ScriptProblem): ScriptReading => ({ problem, imports: [], run: null, uses: [] })
/** Values in values deeper than this are not looked at. */
export const DEEPEST = 20
