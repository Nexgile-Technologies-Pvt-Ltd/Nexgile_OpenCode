/** The files of an export, as somebody gets them: of an organisation, or (without one) of a person. The registration of the parts that are looked at is the caller's. */
import { strFromU8, unzipSync } from 'fflate'
import { auditMetricsFor } from '../../src/audit/sink.ts'
import { MetricsRegistry } from '../../src/observability/metrics.ts'
import { runExport } from '../../src/privacy/export-job.ts'
import { privacyMetricsFor } from '../../src/privacy/metrics.ts'
import type { OrgsWorld } from './two-orgs.ts'

export async function exported(w: Pick<OrgsWorld, 't' | 'deps'>, userId: string, orgId: string | null = null): Promise<Record<string, string>> {
  const { auditSink, logger, config, runnerCalls, runners, objects: stored } = w.deps
  const registry = new MetricsRegistry()
  const id = Bun.randomUUIDv7()
  await w.t.admin`insert into data_exports (id, kind, org_id, owner_user_id, requested_by, status, created_at) values (${id}, ${orgId ? 'org' : 'personal'}, ${orgId}, ${orgId ? null : userId}, ${userId}, 'queued', now())`
  let zip: Uint8Array | null = null
  const putFromServer = async ({ body }: { body: ReadableStream<Uint8Array> }) => {
    zip = new Uint8Array(await new Response(body).arrayBuffer())
    return { id: Bun.randomUUIDv7(), sizeBytes: zip.byteLength, createdAt: new Date(), expiresAt: null }
  }
  const objects = Object.assign(Object.create(stored) as typeof stored, { putFromServer })
  await runExport(
    { db: w.t.db, config, logger, auditSink, auditMetrics: auditMetricsFor(registry), now: w.deps.now, objects, runnerCalls, runners, metrics: privacyMetricsFor(registry) },
    { export_id: id, ...(!orgId && { user_id: userId }) }, { orgId, attempt: 1, maxAttempts: 3, log: logger, signal: new AbortController().signal },
  )
  return Object.fromEntries(Object.entries(unzipSync(zip!)).map(([name, bytes]) => [name, strFromU8(bytes)]))
}
export const rowsIn = (files: Record<string, string>, table: string): Array<Record<string, unknown>> => (files[`tables/${table}.jsonl`] ?? '').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line))
