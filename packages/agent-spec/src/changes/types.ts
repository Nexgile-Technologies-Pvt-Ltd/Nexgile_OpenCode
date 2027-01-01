import type { PartName } from '../schema/package.ts'
import type { Json } from '../schema/values.ts'

/**
 * `riskier`: the package may do more than before, or fewer people and checks look at it. `safer`: the opposite. `unclear`: something that
 * guards an action is different, and nobody can say from the file whether it is more or less: 5,000 yen became 5,000 euros. A page shows
 * `unclear` beside `riskier`. `neutral`: it gives nothing and takes nothing.
 */
export const RISKS = ['riskier', 'unclear', 'neutral', 'safer'] as const
export type Risk = (typeof RISKS)[number]

export const CHANGE_KINDS = ['added', 'removed', 'changed', 'moved', 'renamed'] as const
export type ChangeKind = (typeof CHANGE_KINDS)[number]

/** What stands inside a file. Studio and the Console have a name for each of them. `source`: where a thing of the map lies. */
export const THING_KINDS = ['step', 'trigger', 'branch', 'class', 'row', 'variant', 'form_field', 'connection', 'model', 'kept', 'statement', 'thing', 'fact', 'source', 'field', 'input', 'output', 'items'] as const

/** Something inside a file that has a name of its own: a step, a branch, a row of a table, a field. */
export interface Thing {
  what: (typeof THING_KINDS)[number]
  id?: string
  title?: string
}

export type ValuePath = (string | number)[]

/** Where a step or a row stands: in which list, and behind which other one. Nothing in `behind`: it is the first. */
export interface Standing {
  /** The step or branch that holds the list. Not there for the list of the file itself. */
  in?: Thing
  /** Which list of it, when it has several. */
  list?: 'on_failure' | 'otherwise'
  behind?: Thing
}

/** One thing that means something else than before. The page makes a sentence of it: nothing here is a sentence. */
export interface Change {
  /** What is different: `step.deadline`, `action.limit`. `CHANGE_KEYS` names all that are possible, each with its kinds. */
  key: string
  kind: ChangeKind
  risk: Risk
  /** The file: as it is now, or as it was when it is gone. */
  file: string
  part: PartName
  /** The agent, the workflow, the rule. Not there for a file that a package has once. */
  id?: string
  title?: string
  /** Inside the file, from the outside to the inside: the step, then the field of its form. */
  inside: Thing[]
  /** The place of the value in each of the two files, for `placeIn` of `@nexgile/agent-spec/files`. */
  path: { before?: ValuePath; after?: ValuePath }
  /**
   * The value on each side, as it stands in the file. What holds when a field is left out stands here too: `people` goes from 1 to 2, also
   * when the 1 was never written. Something that was renamed has its new name on both sides, so that only what is different looks
   * different. For `renamed` the two ids, and for `moved` a `Standing`.
   */
  before?: Json
  after?: Json
}

export interface PackageChanges {
  /** The first ones of each risk, at most `MOST_OF_A_RISK`. */
  changes: Change[]
  /** How many there are of each risk, also those that are not in the list. */
  total: Record<Risk, number>
  /** Files that say the same in another way: comments, spaces, the order of fields, a default that is written out. */
  form: string[]
  /** Files that cannot be read in one of the two versions, so that nobody can say what changed in them. */
  unreadable: { file: string; before: boolean; after: boolean }[]
}
