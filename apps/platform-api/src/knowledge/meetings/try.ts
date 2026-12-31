/** SWI-2 (#2272): the try of meetings that arrive by themselves, with a real account of Microsoft Teams, Zoom or Google Meet (specs/connection-tries/plan.ts). */
import { type ArrivingMeetingRefusal, MEETING_CONNECTION_KINDS, type MeetingConnectionKind, type TryWrong } from '@nexgile/platform-client'
import { speakersIn } from '@nexgile/file-readers/transcript-text'
import { failed, lasted, type Look, numbersOf, passed, type TryAt, type TryPlan, waiting } from '../../specs/connection-tries/plan.ts'
import { connectStep, orNotLetIn, wrongOf } from '../connections/try.ts'

interface SignedIn {
  signedIn: number
  ended: number
  /** The newest look at the place, by anybody's sign-in, and why it did not work. */
  lookedAt: Date | null
  problem: string | null
}
const signedInAt = (at: TryAt, kind: MeetingConnectionKind): Promise<SignedIn> =>
  at.read('signed_in', async (tx) => {
    const [row] = await tx.named('specs.connection_tries.meeting_people')<SignedIn>`
      select count(*) filter (where p.tokens_encrypted is not null)::int as "signedIn", count(*) filter (where p.tokens_encrypted is null)::int as ended, max(p.looked_at) as "lookedAt",
        (array_agg(p.look_problem order by p.looked_at desc nulls last) filter (where p.looked_at is not null))[1] as problem
      from connected_system_people p join knowledge_connections c on c.org_id = p.org_id and c.id = p.connection_id where p.org_id = ${at.orgId} and c.kind = ${kind}`
    return row!
  })

async function signIn(at: TryAt, kind: MeetingConnectionKind): Promise<Look> {
  const { signedIn, ended } = await signedInAt(at, kind)
  if (signedIn > 0) return passed({ people: signedIn })
  return ended > 0 ? failed('sign_in_ended') : waiting('nobody_signed_in')
}

const choose = (at: TryAt, kind: MeetingConnectionKind): Promise<Look> =>
  at.read('chosen', async (tx) => {
    const [row] = await tx.named('specs.connection_tries.meeting_choices')<{ n: number }>`
      select count(*)::int as n from meeting_choices m join knowledge_connections c on c.org_id = m.org_id and c.id = m.connection_id where m.org_id = ${at.orgId} and c.kind = ${kind}`
    return Number(row?.n) > 0 ? passed({ choices: Number(row!.n) }) : waiting('nothing_chosen')
  })

const REFUSED: Readonly<Record<ArrivingMeetingRefusal, TryWrong>> = {
  may_not_add: 'may_not_add',
  project_full: 'project_full',
  too_many: 'too_many_today',
  deleted_for_good: 'deleted_for_good',
  gone: 'transcript_gone',
  connection_paused: 'connection_paused',
  not_allowed_there: 'transcripts_not_allowed',
  closed_there: 'transcript_closed',
  unreadable: 'transcript_unreadable',
}

interface Arrived {
  state: string
  reason: string | null
  fileId: string | null
  /** `null`: no file yet. */
  status: string | null
  after: number
}

async function arrive(at: TryAt, kind: MeetingConnectionKind): Promise<Look> {
  const rows = await at.read('arrived', (tx) => tx.named('specs.connection_tries.meetings')<Arrived>`
    select a.state, a.reason, f.id as "fileId", f.status, greatest(0, extract(epoch from a.changed_at - a.ended_at))::float8 as after
    from meeting_arrivals a join knowledge_connections c on c.org_id = a.org_id and c.id = a.connection_id
      left join lateral (select f.id, f.status from knowledge_files f where f.org_id = a.org_id and f.status <> 'deleted'
        and (f.id = a.file_id or (not a.is_private and f.external_id = a.external_id and f.source_id in (select s.id from knowledge_sources s where s.org_id = a.org_id and s.connection_id = a.connection_id and s.project_id = a.project_id))) limit 1) f on true
    where a.org_id = ${at.orgId} and c.kind = ${kind} and a.changed_at >= ${at.began} order by a.changed_at desc, a.id desc limit 50`)
  const ready = rows.filter((r) => r.state === 'taken' && r.status === 'ready')
  if (ready.length > 0) {
    const speakers = await at.read('speakers', async (tx) => {
      const chunks = await tx.named('specs.connection_tries.speakers')<{ heading: string; text: string }>`
        select coalesce(k.heading_path[cardinality(k.heading_path)], '') as heading, k.text from knowledge_chunks k join knowledge_files f on f.org_id = k.org_id and f.id = k.file_id and f.current_version = k.version
        where k.org_id = ${at.orgId} and k.file_id = ${ready[0]!.fileId} order by k.ordinal limit 200`
      return new Set(speakersIn(chunks.map((c) => `## ${c.heading}\n\n${c.text}`).join('\n\n')).map((s) => s.label)).size
    })
    const seen = { meetings: ready.length, ...lasted('after', ready[0]!.after), speakers }
    return speakers > 0 ? passed(seen) : failed('nobody_named', seen)
  }
  const [last] = rows
  if (last?.state === 'taken') return last.status === 'failed' || last.status === 'refused' ? failed('file_failed') : waiting('being_read')
  if (last?.state === 'refused') return failed(REFUSED[last.reason as ArrivingMeetingRefusal] ?? 'other')
  if (last?.state === 'none') return failed('no_transcript')
  if (last?.state === 'waiting') return waiting('transcript_not_there', lasted('after', (at.now.getTime() - at.began.getTime()) / 1000))
  if (last?.state === 'asked' || last?.state === 'outside') return waiting('waits_for_you')
  const { signedIn, ended, lookedAt, problem } = await signedInAt(at, kind)
  if (signedIn === 0) return ended > 0 ? failed('sign_in_ended') : waiting('nobody_signed_in')
  if (problem) return failed(wrongOf(problem))
  return orNotLetIn(at, kind, waiting(!lookedAt || lookedAt < at.began ? 'not_looked_yet' : 'no_meeting_yet'))
}

/** The person took the right away there. The next look is refused, and what came stays. */
async function takeAway(at: TryAt, kind: MeetingConnectionKind): Promise<Look> {
  const { signedIn, ended, problem } = await signedInAt(at, kind)
  if (ended > 0 && signedIn === 0) return passed({ signed_out: ended })
  if (signedIn === 0) return waiting('nobody_signed_in')
  if (problem && problem !== 'sign_in') return failed(wrongOf(problem))
  return waiting('still_signed_in')
}

const plan = (place: MeetingConnectionKind, minutes: number, cost: TryPlan['cost'], needs: TryPlan['needs']): TryPlan => ({
  place, minutes, cost, needs,
  steps: [
    connectStep(place),
    { id: 'sign_in', check: (at) => signIn(at, place) },
    { id: 'choose', check: (at) => choose(at, place) },
    { id: 'arrive', check: (at) => arrive(at, place) },
    { id: 'not_chosen' },
    { id: 'take_away', check: (at) => takeAway(at, place) },
  ],
  // a place that needs hours for its transcript is not ours to hasten, and a person has to know it all the same
  numbers: async (tx, orgId, since) => {
    const [row] = await tx.named('specs.connection_tries.meeting_numbers')`
      select count(*) filter (where a.state = 'taken')::int as arrived, count(*) filter (where a.state in ('refused', 'none'))::int as failed,
        count(*) filter (where a.state = 'taken' and a.changed_at > a.ended_at + interval '1 hour')::int as slow
      from meeting_arrivals a join knowledge_connections c on c.org_id = a.org_id and c.id = a.connection_id
      where c.kind = ${place} and a.changed_at >= ${since} and (${orgId}::uuid is null or a.org_id = ${orgId}::uuid)`
    return numbersOf(row)
  },
})

export const MEETING_TRIES: readonly TryPlan[] = MEETING_CONNECTION_KINDS.map(
  (place) =>
    ({
      teams_meetings: () => plan('teams_meetings', 40, 'paid_plan', ['microsoft_tenant', 'microsoft_admin', 'second_person']),
      zoom_meetings: () => plan('zoom_meetings', 30, 'paid_plan', ['zoom_cloud', 'second_person']),
      google_meet: () => plan('google_meet', 35, 'paid_plan', ['google_transcripts', 'second_person']),
    })[place](),
)
