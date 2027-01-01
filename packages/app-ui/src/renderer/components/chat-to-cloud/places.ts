/** Where the card of a move stands in the chat, and which workspace is chosen first (CLI-5). */
import type { ChatMoveMark } from '@nexgile/core/types'
import type { MoveOrganisation, MoveTarget } from '@nexgile/shared/chat-moves/to-cloud'

/**
 * After the last message that both sides have. `index` is the turn before it, -1 before the first one. What went before the
 * first turn that is shown is not shown either, while there are earlier ones.
 */
export function placesOfMoves(
  moves: readonly ChatMoveMark[] | undefined,
  messages: ReadonlyArray<{ id: string; timestamp: number }>,
  turns: ReadonlyArray<{ timestamp: number }>,
  hasEarlier: boolean,
): Map<number, ChatMoveMark[]> {
  const places = new Map<number, ChatMoveMark[]>()
  for (const move of moves ?? []) {
    const last = messages.findLast(message => message.id === move.lastMessageId)?.timestamp ?? move.at
    const index = turns.findLastIndex(turn => turn.timestamp <= last)
    if (index < 0 && hasEarlier) continue
    places.set(index, [...(places.get(index) ?? []), move])
  }
  return places
}

/** `new:<organisation>` or `<organisation>/<workspace>`: what the list of places is chosen by. */
export const placeOf = (target: Pick<MoveTarget, 'orgId' | 'workspaceId'>): string => `${target.orgId}/${target.workspaceId}`
export const newPlaceOf = (orgId: string): string => `new:${orgId}`

export const targetsOf = (organisations: readonly MoveOrganisation[]): MoveTarget[] =>
  organisations.flatMap(({ id, slug, name, workspaces }) => workspaces.map(workspace => ({ orgId: id, orgSlug: slug, organisation: name, workspaceId: workspace.id, workspace: workspace.name })))

/** The one that has the repository, then the one where a new one can have it, then any. */
export function firstPlace(organisations: readonly MoveOrganisation[]): string | null {
  for (const { id, workspaces } of organisations) {
    const has = workspaces.find(workspace => workspace.hasRepository)
    if (has) return placeOf({ orgId: id, workspaceId: has.id })
  }
  const knows = organisations.find(one => one.repository && one.newWorkspaceUrl)
  if (knows) return newPlaceOf(knows.id)
  const some = organisations.find(one => one.workspaces.length)
  if (some) return placeOf({ orgId: some.id, workspaceId: some.workspaces[0]!.id })
  const make = organisations.find(one => one.newWorkspaceUrl)
  return make ? newPlaceOf(make.id) : null
}
