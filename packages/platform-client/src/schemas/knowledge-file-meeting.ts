/**
 * KNW-6: what stands at a knowledge file that came of a meeting (docs/specs/meetings-arrive.md), and where such meetings are. On its own, for
 * the file's own shape (`schemas/specs-knowledge.ts`) and the connections (`schemas/knowledge-connections.ts`) both need it.
 */
import { z } from 'zod'
import { Id, Timestamp } from './common.ts'

/** Where people have their meetings: kinds of connection where each person signs in with their own account. */
export const MEETING_CONNECTION_KINDS = ['teams_meetings', 'zoom_meetings', 'google_meet'] as const
export type MeetingConnectionKind = (typeof MEETING_CONNECTION_KINDS)[number]
export const isMeetingKind = (kind: string): kind is MeetingConnectionKind => (MEETING_CONNECTION_KINDS as readonly string[]).includes(kind)

/** What stands at a file that came of a meeting. */
export const KnowledgeFileMeeting = z.strictObject({
  kind: z.enum(MEETING_CONNECTION_KINDS),
  startedAt: Timestamp,
  endedAt: Timestamp,
  /** Whose word it was that everybody in it knows; null: their account is gone. */
  agreedBy: Id.nullable(),
  agreedAt: Timestamp,
  /** Somebody from outside the organisation was in it, and that person said that they know too. */
  outsideKnew: z.boolean(),
})
export type KnowledgeFileMeeting = z.infer<typeof KnowledgeFileMeeting>
