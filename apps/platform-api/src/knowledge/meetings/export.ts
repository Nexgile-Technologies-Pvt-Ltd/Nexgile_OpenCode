/**
 * KNW-6 (#1945): what a person said about their meetings, in their personal export: the part `arriving_meetings` writes
 * `arriving-meetings.json`, organisation by organisation: which meetings they chose for which project, and what became of each. The
 * transcripts that came are the project's, or in the person's private area (../private/export.ts).
 *
 * The columns it carries are `EXPORTED_COLUMNS.personal` (privacy/export-tables.ts), held equal to the data inventory by
 * privacy/__tests__/export.test.ts. Who was there from outside is somebody else's name, and not in it.
 */
import type { MeetingChoiceKind } from '@nexgile/platform-client'
import { type ExportPartContext, registerExportPart } from '../../privacy/index.ts'

export const ARRIVING_MEETINGS_EXPORT_PART = 'arriving_meetings'

interface ChoiceExported {
  projectId: string
  kind: MeetingChoiceKind
  name: string | null
  isPrivate: boolean
  everyoneKnowsAt: Date | null
  outsideKnowAt: Date | null
  createdAt: Date
}
interface MeetingExported {
  projectId: string
  name: string
  series: string | null
  startedAt: Date
  endedAt: Date
  state: string
  reason: string | null
  isPrivate: boolean
  everyoneKnowsAt: Date | null
  outsideKnowAt: Date | null
}

export async function arrivingMeetingsPart(ctx: ExportPartContext): Promise<void> {
  const { userId } = ctx
  const orgs = await ctx.db.withUser(
    userId,
    (tx) => tx.named('knowledge.meetings.export_orgs')<{ orgId: string }>`
      select m.org_id as "orgId" from memberships m join organizations o on o.id = m.org_id
      where m.user_id = ${userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'knowledge.meetings.export_orgs' },
  )
  const all: Array<{ orgId: string; choices: ChoiceExported[]; meetings: MeetingExported[] }> = []
  for (const { orgId } of orgs) {
    const own = await ctx.db.withOrg(
      orgId,
      async (tx) => ({
        choices: await tx.named('knowledge.meetings.export_choices')<ChoiceExported>`
          select project_id as "projectId", kind, name, is_private as "isPrivate", agreed_at as "everyoneKnowsAt", outside_agreed_at as "outsideKnowAt", created_at as "createdAt"
          from meeting_choices where org_id = ${tx.orgId} and user_id = ${userId} order by created_at, id`,
        meetings: await tx.named('knowledge.meetings.export_meetings')<MeetingExported>`
          select project_id as "projectId", name, series, started_at as "startedAt", ended_at as "endedAt", state, reason, is_private as "isPrivate", agreed_at as "everyoneKnowsAt", outside_agreed_at as "outsideKnowAt"
          from meeting_arrivals where org_id = ${tx.orgId} and user_id = ${userId} order by started_at, id`,
      }),
      { name: 'knowledge.meetings.export', userId, files: { userId } },
    )
    if (own.choices.length + own.meetings.length > 0) all.push({ orgId, choices: [...own.choices], meetings: [...own.meetings] })
  }
  ctx.archive.addRedactedJson('arriving-meetings.json', all)
  ctx.count('meeting_choices', all.reduce((n, { choices }) => n + choices.length, 0))
  ctx.count('meeting_arrivals', all.reduce((n, { meetings }) => n + meetings.length, 0))
}

let registered = false

/** Adds the part to every personal export; once per process (main.ts, at startup of the worker role). */
export function registerArrivingMeetingsExportPart(): void {
  if (registered) return
  registerExportPart('personal', ARRIVING_MEETINGS_EXPORT_PART, arrivingMeetingsPart)
  registered = true
}
