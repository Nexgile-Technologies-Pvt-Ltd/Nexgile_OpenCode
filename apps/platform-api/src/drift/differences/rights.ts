/** DFT-1: what an answer to a difference needs, and who of a project may answer. */
import type { OrgTx } from '@nexgile/db'
import type { DecideDifferenceBody } from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { allowedSpecsActions, findLiveProject, projectPeople, type ProjectPerson, type SpecsAction, type SpecsActor } from '../../specs/authz.ts'

export type Answer = z.output<typeof DecideDifferenceBody>

/** "The code is wrong" makes work, "a text is wrong" and "no difference" are about the documents, and for all else either is enough. */
export const RIGHT_FOR: Readonly<Record<Answer['answer'], readonly SpecsAction[]>> = {
  code_wrong: ['workItem.write'],
  text_wrong: ['suggestion.decide'],
  not_a_difference: ['suggestion.decide'],
  asked: ['workItem.write', 'suggestion.decide'],
}
/** For what is no answer yet: either of the two rights. */
export const EITHER: readonly SpecsAction[] = RIGHT_FOR.asked

/**
 * The people of a project who can be asked, by id: members with a role on the whole project who may answer. Never a Viewer, a guest, or
 * somebody with a role on a part of it, who might not see every side.
 */
export async function decidersOf(tx: OrgTx, projectId: string): Promise<Map<string, ProjectPerson>> {
  const project = await findLiveProject(tx, projectId)
  const people = project ? await projectPeople(tx, project) : new Map<string, ProjectPerson>()
  return new Map([...people].filter(([, person]) => EITHER.some((action) => person.actions.has(action))))
}

/** What the actor may do on the project now. */
export async function actionsOf(tx: OrgTx, actor: SpecsActor, projectId: string): Promise<{ actions: ReadonlySet<SpecsAction>; isForParts: boolean; isGuest: boolean }> {
  const project = await findLiveProject(tx, projectId)
  if (!project) throw new ApiError('not_found')
  const { allowed, areas, guest } = await allowedSpecsActions(tx, actor, project)
  return { actions: new Set(allowed), isForParts: areas === true, isGuest: guest === true }
}

/** Whom somebody can ask, give a difference to or choose for a page: a person of the project who may answer. */
export async function refuseUnlessMayDecide(tx: OrgTx, projectId: string, userId: string): Promise<void> {
  if (!(await decidersOf(tx, projectId)).has(userId.toLowerCase())) {
    throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.userId', message: 'must be a member of the project who may decide' }] })
  }
}
