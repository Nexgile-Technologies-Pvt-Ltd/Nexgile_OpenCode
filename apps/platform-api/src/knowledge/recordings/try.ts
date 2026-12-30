/** SWI-2 (#2272): the try of a recorded meeting that our own speech models write down (specs/connection-tries/plan.ts). It needs no account elsewhere: a machine of ours, and a recording. */
import type { KnowledgeRecordingReason, TryWrong } from '@nexgile/platform-client'
import { failed, type Look, numbersOf, passed, type TryAt, type TryPlan, waiting } from '../../specs/connection-tries/plan.ts'
import { keepsRecordings } from './store.ts'

interface Newest {
  n: number
  megabytes: number
  minutes: number
  /** How long it took from the upload until its text could be read. */
  tookMinutes: number
  finished: boolean
  isGone: boolean
  status: string
  reason: string | null
}

/** The newest recording since the try began. */
const newest = (at: TryAt): Promise<Newest | null> =>
  at.read('recordings', async (tx) => {
    const [row] = await tx.named('specs.connection_tries.recordings')<Newest>`
      select count(*) over ()::int as n, (r.size_bytes / 1e6)::float8 as megabytes, (coalesce(r.seconds, 0) / 60)::float8 as minutes, (coalesce(extract(epoch from r.finished_at - r.created_at), 0) / 60)::float8 as "tookMinutes",
        r.finished_at is not null as finished, r.deleted_at is not null as "isGone", f.status, f.failed_reason as reason
      from knowledge_recordings r join knowledge_files f on f.org_id = r.org_id and f.id = r.file_id where r.org_id = ${at.orgId} and r.created_at >= ${at.began} order by r.created_at desc limit 1`
    return row ?? null
  })

const REASONS: Readonly<Record<KnowledgeRecordingReason, TryWrong>> = { no_speech: 'no_speech', too_long: 'recording_too_long', recording_deleted: 'recording_waited_too_long' }

const hasModel = async (at: TryAt): Promise<Look> => ((await at.deps.knowledgeTranscriber.isReady()) ? passed() : failed('no_speech_model'))

async function uploaded(at: TryAt): Promise<Look> {
  const last = await newest(at)
  return last ? passed({ recordings: last.n, megabytes: last.megabytes }) : waiting('nothing_uploaded')
}

async function written(at: TryAt): Promise<Look> {
  const last = await newest(at)
  if (!last) return waiting('nothing_uploaded')
  if (last.finished && last.status === 'ready') return passed({ sound_minutes: last.minutes, took_minutes: last.tookMinutes })
  if (last.status === 'failed' || last.status === 'refused') return failed(REASONS[last.reason as KnowledgeRecordingReason] ?? 'file_failed')
  return (await at.deps.knowledgeTranscriber.isReady()) ? waiting('being_written') : failed('no_speech_model')
}

async function deleted(at: TryAt): Promise<Look> {
  const last = await newest(at)
  if (!last) return waiting('nothing_uploaded')
  if (!last.finished) return waiting('being_written')
  if (last.isGone) return passed({ recordings_deleted: 1 })
  // an Owner or Admin wanted it so
  return (await at.read('keeps', keepsRecordings)) ? passed({ recordings_kept: 1 }) : failed('recording_not_deleted')
}

export const RECORDINGS_TRY: TryPlan = {
  place: 'recordings',
  minutes: 20,
  cost: 'our_machine',
  needs: ['speech_model', 'a_recording'],
  steps: [{ id: 'model', check: hasModel }, { id: 'upload', check: uploaded }, { id: 'written', check: written }, { id: 'deleted', check: deleted }, { id: 'right_words' }],
  // slow: it took longer to write down than to say
  numbers: async (tx, orgId, since) => {
    const [row] = await tx.named('specs.connection_tries.recording_numbers')`
      select count(*) filter (where r.finished_at is not null)::int as arrived, count(*) filter (where r.finished_at is null and f.status in ('failed', 'refused'))::int as failed,
        count(*) filter (where r.finished_at > r.created_at + make_interval(secs => greatest(600, coalesce(r.seconds, 0))))::int as slow
      from knowledge_recordings r join knowledge_files f on f.org_id = r.org_id and f.id = r.file_id where r.created_at >= ${since} and (${orgId}::uuid is null or r.org_id = ${orgId}::uuid)`
    return numbersOf(row)
  },
}
