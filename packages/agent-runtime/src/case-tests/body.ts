/** What a test out of a case holds until it is in Studio, as it lies in the database: encrypted with the key of its case, and bound to its place. */
import type { CheckFinding, JsonObject } from '../contracts/index.ts'
import { CannotDecrypt } from '../record/case-keys.ts'
import { closePrivate, openPrivate, PrivatePartLost } from '../record/private-part.ts'
import type { ObjectStore } from '../store/index.ts'
import type { NoteOfTest } from './build.ts'
import type { MadeUpCase, Right } from './made-up-case.ts'

type Place = { areaId: string; runId: string }

/** A server of the company, or a rule of the area, wants that a person looks at it. */
export type AskedFor = Pick<CheckFinding, 'check' | 'reason'>
export interface Body {
  made: MadeUpCase
  notes: NoteOfTest[]
  /** Those that found something wrong. `of`: the step at which such a judge looks in the test. */
  judges: Array<{ judge: string; title: string; of?: string }>
  /** With marks. Null: nobody has said it yet. */
  right: Right | null
  /** Why it came back. */
  why: string | null
  asks: AskedFor[]
  /** All that goes to Studio, as soon as somebody asked for the second look. */
  file: string | null
}

/** No event of the record has such a name. */
const nameOf = (id: string): string => `case_test ${id}`

export const closeBody = ({ objects }: { objects: ObjectStore }, { areaId, runId }: Place, id: string, key: Uint8Array, body: Body): Promise<Uint8Array> =>
  closePrivate(objects, { areaId, runId }, nameOf(id), key, body as unknown as JsonObject)

/** Null: nobody can read it any more. */
export async function openBody({ objects }: { objects: ObjectStore }, { areaId, runId }: Place, id: string, key: Uint8Array | null, bytes: Uint8Array | null): Promise<Body | null> {
  if (key === null || bytes === null) return null
  try {
    return (await openPrivate(objects, { areaId, runId }, nameOf(id), key, bytes)) as unknown as Body
  } catch (error) {
    if (error instanceof CannotDecrypt || error instanceof PrivatePartLost) return null
    throw error
  }
}
