/**
 * The teams, channels and chats of the made-up Teams as Microsoft Graph sees them: who may look into which one, and how often. They are the
 * same places as those of the bot service, `../teams.ts`.
 *
 * - https://learn.microsoft.com/en-us/graph/throttling-limits#microsoft-teams-service-limits
 */
import type { Person } from '../core.ts'
import type { Message, Place, Team, TeamsService } from '../teams.ts'
import { GraphError, tooMany, type GraphBase, type GraphCall } from './graph.ts'

export const failure = (status: number, code: string, message: string) => new GraphError(status, code, message)
export const timeText = (at: number) => new Date(at).toISOString()
/** Before the made-up company began to work. */
export const FIRST_DAY = Date.parse('2026-01-01T00:00:00Z')

export type Places = ReturnType<typeof createPlaces>
export function createPlaces(base: GraphBase) {
  const { around } = base
  const rooms = () => around.service<TeamsService>('teams').rooms
  const isIn = (place: Place, person: Person | null) => person === null || place.members.some(m => m.person?.key === person.key)
  const everybody = (team: Team): Place => team.channels.find(p => !p.kind)!
  const seenBy = (team: Team, person: Person | null) => team.channels.filter(p => isIn(p, person))

  function teamOf(c: GraphCall): Team {
    const team = rooms().teams().find(t => t.groupId === c.at.team)
    if (!team) throw failure(404, 'NotFound', `No team found with Group Id ${c.at.team!.slice(0, 40)}`)
    // whoever is only in a shared channel is not in its team
    if (!isIn(everybody(team), c.person)) throw failure(403, 'Forbidden', "Failed to execute Teams backend request: the user isn't a member of the team.")
    return team
  }
  function channelOf(c: GraphCall): Place {
    const team = rooms().teams().find(t => t.groupId === c.at.team)
    const found = team?.channels.find(p => p.id === c.at.channel)
    if (found?.kind === 'shared' && isIn(found, c.person)) return found
    const place = teamOf(c).channels.find(p => p.id === c.at.channel)
    if (!place) throw failure(404, 'NotFound', 'NotFound: the channel is not in this team.')
    if (!isIn(place, c.person)) throw failure(403, 'Forbidden', "Failed to execute Teams backend request: the user isn't a member of the channel.")
    return place
  }
  function chatOf(c: GraphCall): Place {
    const found = rooms().chats().find(p => p.id === c.at.chat)
    if (!found) throw failure(404, 'NotFound', 'NotFound: the chat does not exist.')
    if (!isIn(found, c.person)) throw failure(403, 'Forbidden', 'InsufficientPrivileges: the user is not in this chat.')
    return found
  }
  const placeOf = (c: GraphCall): Place => (c.at.chat === undefined ? channelOf(c) : chatOf(c))
  function open(team: Team | null): void {
    if (team?.isArchived) throw failure(403, 'Forbidden', 'The team is archived: nothing in it can be changed.')
  }
  function ownerOnly(place: Place, person: Person | null): void {
    if (person !== null && !place.members.some(m => m.owner && m.person?.key === person.key)) throw failure(403, 'Forbidden', 'Only an owner may do this.')
  }

  /** So many requests at once and in each second, for one place or one person. */
  function slow(c: GraphCall, what: string, most: number, perSecond: number): void {
    // each row of the tables has a limit of its own, so a question and a change count for themselves
    const row = `${c.call.method} ${c.path.replace(/\/(teams|channels|chats|messages|replies|hostedContents|members|operations|users)\/[^/]+/g, '/$1')}`
    const wait = around.limits.take(`graph/teams/${row}/${what}`, most, perSecond)
    if (wait !== null) throw tooMany(wait)
  }
  const onceASecond = (c: GraphCall, place: Place, person: Person | null) => {
    slow(c, place.id, 1, 1)
    if (person) slow(c, person.key, 1, 1)
  }
  /** The last change of a message, of those that somebody may see. */
  const changedAt = (m: Message) => m.changedAt ?? m.at

  return { rooms, isIn, everybody, seenBy, teamOf, channelOf, chatOf, placeOf, open, ownerOnly, slow, onceASecond, changedAt }
}
