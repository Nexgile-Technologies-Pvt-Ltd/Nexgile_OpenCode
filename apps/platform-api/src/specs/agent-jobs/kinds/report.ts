/**
 * What SAG-08's two check kinds share: the fields a check refuses, and the job's report (`agent_jobs.result`), changed
 * under the job's row lock and kept under 256 KB.
 */
import { ApiError } from '../../../http/errors.ts'
import type { AgentJobsEnv, CreateAgentJobInput } from '../service.ts'
import type { AgentJobRow } from '../store.ts'

/** The largest report stored (the column's check is 262,144 bytes; this leaves room for the JSON's own changes). */
export const REPORT_MAX_BYTES = 250_000

/** 400 for a field of SAG-01's create body that a check does not take. */
export function refuseOtherFields(input: CreateAgentJobInput, fields: ReadonlyArray<keyof CreateAgentJobInput>): void {
  const given = fields.find((f) => input[f] !== undefined)
  if (given) throw new ApiError('validation_failed', undefined, { details: [{ path: `body.${String(given)}`, message: `is not taken by ${input.kind}` }] })
}

/**
 * The report's size as stored. The column's check measures `result::text`, and PostgreSQL prints jsonb with ", "
 * between items and ": " after each key, so it is longer than `JSON.stringify`'s text: about 14 KB more for 1,000
 * findings, enough for a report `JSON.stringify` puts at 249 KB to be refused at 263 KB (a 500 on the job's create).
 */
export const reportBytes = (report: unknown): number => jsonbTextBytes(report)

/** The bytes of `value` as PostgreSQL prints it as jsonb (what `JSON.stringify` keeps: undefined and functions left out). */
export function jsonbTextBytes(value: unknown): number {
  if (value !== null && typeof value === 'object' && typeof (value as { toJSON?: unknown }).toJSON === 'function') {
    return jsonbTextBytes((value as { toJSON(): unknown }).toJSON())
  }
  if (Array.isArray(value)) {
    let bytes = 2 + Math.max(0, value.length - 1) * 2
    for (const item of value) bytes += item === undefined || typeof item === 'function' ? 4 : jsonbTextBytes(item)
    return bytes
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined && typeof v !== 'function')
    let bytes = 2 + Math.max(0, entries.length - 1) * 2
    for (const [key, v] of entries) bytes += Buffer.byteLength(JSON.stringify(key), 'utf8') + 2 + jsonbTextBytes(v)
    return bytes
  }
  return Buffer.byteLength(JSON.stringify(value) ?? 'null', 'utf8')
}

/**
 * The report cut to `REPORT_MAX_BYTES`: the longer list of findings loses its last tenth until the report fits (the
 * counts stay whole); `truncated` says how many findings went.
 */
export function fitReport(report: Record<string, unknown>): Record<string, unknown> {
  if (reportBytes(report) <= REPORT_MAX_BYTES) return report
  const out = structuredClone(report) as { deterministic?: { findings?: unknown[] }; agent?: { findings?: unknown[] }; truncated?: number }
  const lists = [out.deterministic?.findings, out.agent?.findings].filter((l): l is unknown[] => Array.isArray(l))
  let dropped = 0
  while (reportBytes(out) > REPORT_MAX_BYTES) {
    const longest = lists.reduce<unknown[] | null>((a, l) => (l.length > (a?.length ?? 0) ? l : a), null)
    if (!longest || longest.length === 0) break
    const cut = Math.ceil(longest.length / 10)
    longest.splice(longest.length - cut, cut)
    dropped += cut
  }
  out.truncated = (typeof report.truncated === 'number' ? report.truncated : 0) + dropped
  return out as Record<string, unknown>
}

/** Changes the job's report under its row lock (a job ended meanwhile keeps its report as it is). */
export async function saveReport(env: Pick<AgentJobsEnv, 'db'>, job: Pick<AgentJobRow, 'id' | 'orgId'>, change: (report: Record<string, unknown>) => Record<string, unknown>): Promise<void> {
  await env.db.withOrg(
    job.orgId,
    async (tx) => {
      const rows = await tx.named('specs.agent_jobs.report_lock')<{ result: Record<string, unknown> | null }>`
        select result from agent_jobs where id = ${job.id} and org_id = ${tx.orgId} for no key update`
      if (!rows[0]) return
      const next = fitReport(change(rows[0].result ?? {}))
      await tx.named('specs.agent_jobs.report')`update agent_jobs set result = ${next}::jsonb where id = ${job.id} and org_id = ${tx.orgId}`
    },
    { name: 'specs.agent_jobs.report' },
  )
}
