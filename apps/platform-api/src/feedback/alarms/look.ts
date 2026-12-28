/**
 * The job `feedback.alarm_look` (BTN-4): some seconds after an alarm began, or came back, it looks up what was merged in the day before
 * and touches its service (merges.ts), and lets the alarm's theme be looked at again, whose agent reads that too. It takes
 * all the alarms of the project that nobody looked at yet, and a project is looked at every five minutes at most, so neither
 * a storm nor an alarm that comes and goes asks the hosts again and again. A host that is down is asked three times; after that
 * the alarms go on with what is known.
 */
import type { Db } from '@nexgile/db'
import { FEEDBACK_ALARM_LIMITS, type AlarmMerge } from '@nexgile/platform-client'
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { Logger } from '../../observability/logger.ts'
import { ALARMS_FLAG } from './receive.ts'
import { queueThemeVerdicts } from '../verdict-queue.ts'
import { ALARM_LOOK_JOB, queueAlarmLook } from './look-queue.ts'
import { mergeHosts, mergesOfProject, type MergeHosts } from './merges.ts'
import { codeOfServices, serviceKey, type Place } from './parts.ts'

const L = FEEDBACK_ALARM_LIMITS
/** Alarms one job looks at: a project gets at most 50 new ones an hour, besides those that come back. */
const AT_ONCE = 200
export const LOOK_GAP_MS = 5 * 60_000

export interface AlarmLookEnv {
  db: Db
  hosts: MergeHosts
  enabled: (orgId: string) => boolean
  logger: Pick<Logger, 'info' | 'warn'>
}

export const alarmLookEnvOf = (deps: AppDeps): AlarmLookEnv => ({ db: deps.db, hosts: mergeHosts(deps), enabled: (orgId) => deps.flags.firstDisabled(['specs.enabled', ALARMS_FLAG], { orgId }) === null, logger: deps.logger })

interface Unseen {
  itemId: string
  themeId: string | null
  service: string | null
  beganAt: Date
}

/** Looks at the project's alarms that nobody looked at yet; answers how many. */
export async function lookAtAlarms(env: AlarmLookEnv, orgId: string, projectId: string, at: { now: Date; isLast: boolean }): Promise<number> {
  if (!env.enabled(orgId)) return 0
  const { alarms, code } = await env.db.withOrg(
    orgId,
    async (tx): Promise<{ alarms: Unseen[]; code: Map<string, Place[]> }> => {
      const alarms = await tx.named('feedback.alarms_unseen')<Unseen>`
        select a.item_id as "itemId", i.theme_id as "themeId", a.service, a.began_at as "beganAt" from feedback_alarms a
          join feedback_items i on i.org_id = a.org_id and i.id = a.item_id
        where a.org_id = ${tx.orgId} and a.project_id = ${projectId} and a.looked_at is null order by a.began_at desc, a.item_id limit ${AT_ONCE}`
      if (alarms.length === 0) return { alarms, code: new Map() }
      const [last] = await tx.named('feedback.alarms_last_look')<{ at: Date | null }>`
        select max(looked_at) as at from feedback_alarms where org_id = ${tx.orgId} and project_id = ${projectId}`
      const next = last?.at ? new Date(last.at).getTime() + LOOK_GAP_MS : 0
      if (next > at.now.getTime()) {
        await queueAlarmLook(tx, projectId, at.now.getTime(), next - at.now.getTime())
        return { alarms: [], code: new Map() }
      }
      const keys = new Set(alarms.flatMap((a) => (a.service ? [serviceKey(a.service)] : [])))
      return { alarms: alarms.map((a) => ({ ...a, beganAt: new Date(a.beganAt) })), code: keys.size > 0 ? await codeOfServices(tx, projectId, keys) : new Map() }
    },
    { name: 'feedback.alarms_unseen' },
  )
  if (alarms.length === 0) return 0
  const withinMs = L.mergedWithinHours * 3_600_000
  const since = new Date(Math.min(...alarms.map((a) => a.beganAt.getTime())) - withinMs)
  const isNamed = alarms.some((a) => a.service)
  const merges = isNamed
    ? await mergesOfProject(env.db, env.hosts, { orgId, projectId, since, isLast: at.isLast }, { withinMs, most: L.merges }, (err) =>
        env.logger.warn('What was merged before an alarm could not be read', { event: 'feedback.alarm_look_failed', org_id: orgId, project_id: projectId, error: err instanceof Error ? err.name : 'unknown' }),
      )
    : null
  const found: Array<{ id: string; began: string; merges: AlarmMerge[] | null }> = []
  for (const a of alarms) found.push({ id: a.itemId, began: a.beganAt.toISOString(), merges: (await merges?.before(a.service, a.beganAt, (a.service && code.get(serviceKey(a.service))) || [])) ?? null })
  await env.db.withOrg(
    orgId,
    async (tx) => {
      // one that came back meanwhile has another beginning, and is looked at by its own job
      const seen = await tx.named('feedback.alarms_seen')<{ id: string; themeId: string | null }>`
        update feedback_alarms a set merges = nullif(w.merges, 'null'::jsonb), looked_at = ${at.now}
        from jsonb_to_recordset((${{ v: found }}::jsonb) -> 'v') as w(id uuid, began timestamptz, merges jsonb), feedback_items i
        where a.org_id = ${tx.orgId} and a.item_id = w.id and a.began_at = w.began and i.org_id = a.org_id and i.id = a.item_id
        returning a.item_id as id, i.theme_id as "themeId"`
      await queueThemeVerdicts(tx, seen.map((s) => s.themeId), at.now.getTime())
    },
    { name: 'feedback.alarms_seen' },
  )
  env.logger.info('Alarms were looked at', { event: 'feedback.alarms_looked_at', org_id: orgId, project_id: projectId, alarms: alarms.length, with_merges: found.filter((f) => f.merges?.length).length })
  return alarms.length
}

export function registerAlarmLookJob(registry: JobRegistry, envOf: () => AlarmLookEnv): void {
  if (registry.has(ALARM_LOOK_JOB)) return
  registry.register(ALARM_LOOK_JOB, {
    samplePayload: { projectId: '0190c8a1-7b2e-7c31-9a51-3f1f0a6f2b11' },
    maxAttempts: 3,
    async handler(payload, ctx) {
      if (!ctx.orgId || typeof payload.projectId !== 'string') return
      await lookAtAlarms(envOf(), ctx.orgId, payload.projectId, { now: ctx.now(), isLast: ctx.attempt >= ctx.maxAttempts })
    },
  })
}
