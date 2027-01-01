/**
 * Meetings that arrive by themselves (KNW-6) for a browser test: the local stack's made-up Microsoft Teams, Zoom and Google Meet
 * (`infra/dev/fake-meeting-places.ts`), a place of them connected for the test's organisation, a sign-in there in a window of the browser,
 * and a meeting that has just ended. The people there are the same for every test, so the names of the meetings are the test's own.
 */
import type { Locator, Page } from '@playwright/test'
import type { ArrivingMeetings, KnowledgeConnection, MeetingConnectionKind } from '@nexgile/platform-client'
import { setFlag } from '../../support/admin.ts'
import { stack } from '../../support/stack.ts'
import { literal, systemSql } from './chat-turns.ts'
import { clientOf, expect, type SpecsPerson, type SpecsTeam } from './specs-fixtures.ts'

/** Where the made-up places ask who somebody is. */
export const SIGN_IN_PAGE = new URL(stack.fakeDocuments).origin
export const PLACE_TITLES: Readonly<Record<MeetingConnectionKind, string>> = { teams_meetings: 'Microsoft Teams', zoom_meetings: 'Zoom', google_meet: 'Google Meet' }

async function atMeetings<T>(command: 'meeting' | 'meetingaccounts', body: Record<string, unknown>): Promise<T> {
  const answer = await fetch(`${stack.fakeDocuments}/_dev/${command}`, { method: 'POST', body: JSON.stringify(body) })
  if (!answer.ok) throw new Error(`the made-up places refused ${command}: ${answer.status} ${await answer.text()}`)
  return (await answer.json()) as T
}

export interface HeldMeeting {
  name: string
  /** The addresses of who made it and who was invited. */
  by?: string
  with?: Array<string | { name: string; address: string }>
  series?: string
  /** Speaker, words, and the second. Absent: nobody wrote it down. */
  lines?: Array<[string, string, number?]>
  endedMinutesAgo?: number
  /** Marked as private there. */
  isPrivate?: boolean
  /** The addresses of those who may not read its transcript. */
  closedTo?: string[]
}
/** Holds a meeting that ends now, if not said otherwise. What was chosen a moment ago is for it. */
export const holdMeeting = (kind: MeetingConnectionKind, { by = 'owner@acme.test', ...meeting }: HeldMeeting): Promise<{ id: string; startedAt: string; endedAt: string }> =>
  atMeetings('meeting', { place: kind, by, minutes: 1, endedMinutesAgo: 0, ...meeting })
/** Another part of its transcript, or it is deleted there. */
export const changeMeeting = (kind: MeetingConnectionKind, id: string, change: { lines?: Array<[string, string, number?]>; from?: number; forget?: boolean; isGone?: boolean }) =>
  atMeetings('meeting', { place: kind, id, ...change })
/** The place does not know the person's sign-in any more. */
export const endSignIn = (kind: MeetingConnectionKind, address: string) => atMeetings('meetingaccounts', { place: kind, signOut: address })

/** What the company there does from now on: a rule that keeps programs away from transcripts, or people whose account has no calendar. It holds for every test, so take it back. */
export const changePlace = (kind: MeetingConnectionKind, change: { rule?: 'GraphAccessToTranscriptsDisabled' | null; without?: string[] }) => atMeetings('meetingaccounts', { place: kind, ...change })

/** What was refused there is asked for again with the next look, not in ten minutes or more. */
export const askAgain = (team: SpecsTeam): Promise<string> =>
  systemSql([`update meeting_arrivals set next_try_at = now() where org_id = ${literal(team.orgId)} and next_try_at is not null`])

/** Both features are behind switches; the service reads them again every 10 seconds. */
export async function letMeetingsArrive(team: SpecsTeam, isOn = true): Promise<void> {
  const flags = ['specs.knowledge_connected_sources', 'specs.arriving_meetings'] as const
  if (isOn) await setFlag(flags[0], '--allow-org', team.orgSlug)
  await setFlag(flags[1], isOn ? '--allow-org' : '--deny-org', team.orgSlug)
  await expect.poll(async () => (await clientOf(team).call('flags.org', { params: { orgId: team.orgId } })).flags[flags[1]], { timeout: 30_000 }).toBe(isOn)
}

/** The app that an administrator made there, as the made-up places say it. All of it is made up and opens nothing else. */
export async function appAt(kind: MeetingConnectionKind): Promise<{ clientId: string; secret: string; tenant?: string }> {
  const answer = await fetch(`${stack.fakeDocuments}/_dev`)
  return ((await answer.json()) as { meetings: Record<MeetingConnectionKind, { clientId: string; secret: string; tenant?: string }> }).meetings[kind]
}

/** Connects a place as an Owner does in Settings, Connections. */
export async function connectPlace(team: SpecsTeam, kind: MeetingConnectionKind, name = PLACE_TITLES[kind]): Promise<KnowledgeConnection> {
  const { clientId, secret: clientSecret, tenant = '' } = await appAt(kind)
  const credential = { people: { clientId, clientSecret } }
  const body = kind === 'teams_meetings' ? { kind, name, tenant, credential } : { kind, name, credential }
  return (await clientOf(team).call('specs.knowledgeConnections.create', { params: { orgId: team.orgId }, body })).connection
}

/** What the server says to a person of their meetings in a project. */
export const arrivalsOf = (team: SpecsTeam, projectId: string, as?: Page | SpecsPerson): Promise<ArrivingMeetings> =>
  clientOf(team, as).call('specs.arrivals.get', { params: { orgId: team.orgId, projectId } })

/** The next look for everybody's meetings of the team is now, not in up to five minutes; the job that looks comes every minute. */
export const lookNow = (team: SpecsTeam): Promise<string> =>
  systemSql([`update connected_system_people set next_look_at = now() where org_id = ${literal(team.orgId)} and next_look_at is not null`])

/** Looks again until `there`, with a look brought forward each time that nothing came. */
export async function untilLooked(team: SpecsTeam, there: () => Promise<boolean>, what: string): Promise<void> {
  await lookNow(team)
  await expect
    .poll(async () => {
      if (await there()) return true
      await lookNow(team)
      return false
    }, { message: what, timeout: 200_000, intervals: [3_000] })
    .toBe(true)
}

// ---- the page ----

export const arrivalsPage = (page: Page): Locator => page.locator('[data-arrivals]')
export const placeOf = (page: Page, kind: MeetingConnectionKind): Locator => page.locator(`[data-arrivals-place="${kind}"]`)
export const waitingOf = (page: Page, name: string): Locator => page.locator('[data-arrivals-waiting]').filter({ has: page.getByRole('heading', { level: 3, name, exact: true }) })
export const recentOf = (page: Page, name: string): Locator => page.locator('[data-arrivals-meeting]').filter({ hasText: name })

/** Presses the button and answers in the window that opens; it closes by itself. Null: the person does not allow it. */
export async function signInAtPlace(page: Page, kind: MeetingConnectionKind, person: string | null): Promise<void> {
  const opened = page.waitForEvent('popup')
  await placeOf(page, kind).locator('[data-system-sign-in]').click()
  const window = await opened
  await expect(window.getByRole('heading', { level: 1 })).toHaveText(`Sign in to ${PLACE_TITLES[kind]}`)
  const closed = window.waitForEvent('close')
  await window.getByRole('link', { name: person ?? 'Do not allow it', exact: true }).click()
  await closed
}
