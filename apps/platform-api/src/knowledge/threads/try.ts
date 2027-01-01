/** SWI-2 (#2272): the try of threads that people send from Slack or Microsoft Teams, with a real workspace or tenant (specs/connection-tries/plan.ts). */
import type { ChatConnectionKind, TryWrong } from '@nexgile/platform-client'
import { failed, lasted, type Look, numbersOf, passed, type TryAt, type TryPlan, waiting } from '../../specs/connection-tries/plan.ts'
import { refusalsSince } from '../../specs/connection-tries/refusals.ts'
import { connectStep, orNotLetIn } from '../connections/try.ts'
import type { ThreadResult } from './receive.ts'

/** Why a message of a chat came to nothing. */
const REASONS: Readonly<Record<Exclude<ThreadResult, 'asked' | 'saved' | 'again' | 'ignored'>, TryWrong>> = {
  refused: 'chat_not_signed',
  dropped: 'too_many_requests',
  failed: 'chat_no_answer',
  not_a_member: 'chat_not_a_member',
  no_address: 'chat_no_address',
  other_workspace: 'other_workspace',
  no_project: 'may_not_add',
  may_not_add: 'may_not_add',
  direct_message: 'chat_is_private',
  not_in_channel: 'chat_app_not_in_channel',
  thread_gone: 'chat_thread_gone',
  connection_paused: 'connection_paused',
  connection_gone: 'no_connection',
  over_day: 'too_many_today',
  project_full: 'project_full',
  chat_full: 'project_full',
  deleted_for_good: 'deleted_for_good',
  switched_off: 'switched_off',
}
export const isRefusal = (result: ThreadResult): boolean => Object.hasOwn(REASONS, result)

interface Saved {
  threads: number
  ready: number
  /** Threads that were read again and had changed. */
  changed: number
  gone: number
  seconds: number
  broken: number
}
const saved = (at: TryAt, place: ChatConnectionKind): Promise<Saved> =>
  at.read('threads', async (tx) => {
    const [row] = await tx.named('specs.connection_tries.threads')<Saved>`
      with ours as (select s.id from knowledge_sources s where s.org_id = ${at.orgId} and s.kind = ${place}),
        files as (select f.status, f.current_version, f.created_at, t.saved_at from ours join knowledge_files f on f.org_id = ${at.orgId} and f.source_id = ours.id and f.status <> 'deleted'
          left join knowledge_threads t on t.org_id = f.org_id and t.source_id = f.source_id and t.external_id = f.external_id where f.updated_at >= ${at.began} or f.created_at >= ${at.began})
      select (select count(*)::int from knowledge_threads t join ours on ours.id = t.source_id where t.org_id = ${at.orgId} and t.saved_at >= ${at.began}) as threads,
        (select count(*)::int from files where status = 'ready') as ready, (select count(*)::int from files where status = 'ready' and current_version > 1) as changed,
        (select count(*)::int from files where status in ('failed', 'refused')) as broken,
        coalesce((select max(extract(epoch from created_at - saved_at))::float8 from files where created_at >= saved_at), 0) as seconds,
        coalesce((select sum(r.withdrawn)::int from knowledge_sync_runs r join ours on ours.id = r.source_id where r.org_id = ${at.orgId} and r.started_at >= ${at.began}), 0) as gone`
    return row!
  })

async function save(at: TryAt, place: ChatConnectionKind): Promise<Look> {
  const { threads, ready, broken, seconds } = await saved(at, place)
  if (ready > 0) return passed({ threads: ready, ...lasted('after', seconds) })
  if (broken > 0) return failed('file_failed')
  if (threads > 0) return waiting('being_read')
  const [last] = await at.read('refused', (tx) => refusalsSince(tx, place, at.began))
  return last ? failed(REASONS[last.reason as keyof typeof REASONS] ?? 'other', { refused: last.n }) : orNotLetIn(at, place, waiting('no_thread_yet'))
}
async function change(at: TryAt, place: ChatConnectionKind): Promise<Look> {
  const { ready, changed } = await saved(at, place)
  return changed > 0 ? passed({ threads: changed }) : orNotLetIn(at, place, waiting(ready > 0 ? 'nothing_changed_yet' : 'no_thread_yet'))
}
async function gone(at: TryAt, place: ChatConnectionKind): Promise<Look> {
  const { gone: n, ready } = await saved(at, place)
  return n > 0 ? passed({ threads: n }) : orNotLetIn(at, place, waiting(ready > 0 ? 'nothing_gone_yet' : 'no_thread_yet'))
}

const plan = (place: ChatConnectionKind, minutes: number, cost: TryPlan['cost'], needs: TryPlan['needs']): TryPlan => ({
  place, minutes, cost, needs,
  steps: [
    connectStep(place),
    { id: 'save', check: (at) => save(at, place) },
    { id: 'change', check: (at) => change(at, place) },
    { id: 'members_only' },
    { id: 'leave', check: (at) => gone(at, place) },
  ],
  numbers: async (tx, orgId, since) => {
    const [row] = await tx.named('specs.connection_tries.thread_numbers')`
      with saved as (select t.org_id, t.saved_at, (select f.created_at from knowledge_files f where f.org_id = t.org_id and f.source_id = t.source_id and f.external_id = t.external_id and f.status <> 'deleted' limit 1) as there
        from knowledge_threads t join knowledge_sources s on s.org_id = t.org_id and s.id = t.source_id where s.kind = ${place} and t.saved_at >= ${since} and (${orgId}::uuid is null or t.org_id = ${orgId}::uuid))
      select count(there)::int as arrived, count(*) filter (where there > saved_at + interval '5 minutes' or (there is null and saved_at < now() - interval '5 minutes'))::int as slow,
        (select coalesce(sum(r.n), 0)::int from connection_refusals r where r.place = ${place} and r.last_at >= ${since} and (${orgId}::uuid is null or r.org_id = ${orgId}::uuid)) as failed
      from saved`
    return numbersOf(row)
  },
})

export const THREAD_TRIES: readonly TryPlan[] = [plan('slack', 25, 'nothing', ['slack_workspace', 'public_address', 'second_person']), plan('teams', 45, 'paid_plan', ['microsoft_tenant', 'azure_bot', 'public_address', 'second_person'])]
