/**
 * The files whose pages somebody looks at: those of a case (`given-file.ts`), and those of which a document of a knowledge base is made, for whoever may
 * read that document. Everywhere else, such as in a run and at the door for other agents, a file of a base is not for anybody.
 */
import { hasFeature } from '../features.ts'
import type { Caller } from '../http/caller.ts'
import { rolesOf } from '../runs/may-see.ts'
import type { Runtime } from '../runtime.ts'
import { type Found, givenFile } from './given-file.ts'

/** Null: there is no such file, or it is not this caller's business. */
export async function readableFile(runtime: Runtime, area: string, caller: Caller, id: string): Promise<Found | null> {
  const found = await givenFile(runtime, area, caller, id)
  // whoever has brought a document of a base has given its file too, and sees it as a file of that base
  if ((found && (found.kind === 'answer' || found.file.runId !== null)) || (caller.kind !== 'person' && caller.kind !== 'access_key') || !hasFeature(runtime.settings, area, 'knowledge')) return found
  const document = await runtime.bases.ofFile(area, { kind: caller.kind, id: caller.id, roles: rolesOf(caller, area) }, id)
  if (!document) return found
  const { file, ...ofBase } = document
  return { kind: 'start', file, ofBase }
}
