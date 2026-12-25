/** Why a command changed nothing, and where that is. The code stays the same between versions, the sentence may get better. */
import type { StepPath } from '../schema/workflows.ts'

export type EditCode =
  /** There is no such file, step or list any more. */
  | 'not_there'
  /** The file cannot be read, so it is not written over. */
  | 'unreadable'
  | 'bad_id'
  | 'id_taken'
  /** A step cannot stand inside itself. */
  | 'into_itself'
  /** The step would begin before something is finished that it uses, or the other way round. */
  | 'too_early'
  /** Others use what would be taken away. With `anyway` it is done. */
  | 'is_used'
  | 'too_large'
  /** A step from another project that is none. */
  | 'bad_clip'
  /** The file is written in a way that only a person can change. */
  | 'by_hand'

/** One place that uses something. */
export interface PlaceOfUse {
  file: string
  path: StepPath
  /** The step in which it stands. */
  step?: { id: string; title: string }
  /** What is used there: the id of a step or of a thing, or `${item}` for the item of a loop. */
  uses: string
}

export interface EditProblem {
  code: EditCode
  /** One or two sentences that say what is wrong and what helps. */
  message: string
  /** For `too_early` and `is_used`: every place. */
  places?: PlaceOfUse[]
}

/** Thrown inside this folder only. `edit` catches it and gives the problem back as a value. */
export class EditError extends Error {
  readonly problem: EditProblem

  constructor(code: EditCode, message: string, places?: PlaceOfUse[]) {
    super(message)
    this.problem = { code, message, ...(places && { places }) }
    this.name = 'EditError'
  }
}
