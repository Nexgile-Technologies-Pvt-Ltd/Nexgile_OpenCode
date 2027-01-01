/** KNW-6 (#1945): the person's meetings at a connection, whichever place it is, and with whose account they are asked for. */
import type { MeetingConnectionKind } from '@nexgile/platform-client'
import type { ConnectionDeps } from '../connections/service.ts'
import type { ConnectionSession } from '../connections/session.ts'
import { asPerson } from '../systems/people.ts'
import { googleMeetings } from './meet.ts'
import type { MeetingsOfPerson } from './place.ts'
import { teamsMeetings } from './teams.ts'
import { zoomMeetings } from './zoom.ts'

const PLACES: Readonly<Record<MeetingConnectionKind, (session: ConnectionSession, now: () => number) => MeetingsOfPerson>> = { teams_meetings: teamsMeetings, zoom_meetings: zoomMeetings, google_meet: googleMeetings }

/** Works there as the person; `SignInNeeded` when they have to sign in. */
export const withMeetingsOf = <T>(deps: ConnectionDeps, at: { orgId: string; connectionId: string; userId: string; kind: MeetingConnectionKind }, signal: AbortSignal, work: (meetings: MeetingsOfPerson) => Promise<T>): Promise<T> =>
  asPerson(deps, at.orgId, at.connectionId, at.userId, signal, (session) => work(PLACES[at.kind](session, deps.now)))
