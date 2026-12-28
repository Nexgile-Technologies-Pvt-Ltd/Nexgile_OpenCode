/** The archive of an export (OPS-07) as the person who asked for it gets it: asked for through the route, its job run, unpacked. */
import { expect } from 'bun:test'
import { strFromU8, unzipSync } from 'fflate'
import { auditMetricsFor } from '../../../audit/sink.ts'
import { MetricsRegistry } from '../../../observability/metrics.ts'
import { runExport } from '../../../privacy/export-job.ts'
import { EXPORT_JOB } from '../../../privacy/exports.ts'
import { privacyMetricsFor } from '../../../privacy/metrics.ts'
import type { PrivateWorld, Who } from './world.ts'

/** The files by their names. `path`: the route that asks for it; `tmp`: a folder of the test, for the archive while it is made. */
export async function archiveOf(p: PrivateWorld, who: Who, path: string, tmp: string): Promise<Record<string, string>> {
  const asked = await p.app.call(p.P[who], 'POST', path)
  expect(asked.status).toBe(202)
  const id = (asked.body as { exportId: string }).exportId
  const [job] = (await p.w.t.admin`select org_id as "orgId", payload from jobs where kind = ${EXPORT_JOB} and dedupe_key = ${`${EXPORT_JOB}:${id}`}`) as [{ orgId: string | null; payload: Record<string, unknown> }]
  const { config, logger, auditSink, objects, runnerCalls, runners } = p.app.deps
  const registry = new MetricsRegistry()
  const done = await runExport(
    { db: p.w.t.db, config, logger, auditSink, auditMetrics: auditMetricsFor(registry), now: () => p.w.clock.now, objects, runnerCalls, runners, metrics: privacyMetricsFor(registry), tmpDir: tmp },
    job.payload,
    { orgId: job.orgId, attempt: 1, maxAttempts: 1, log: logger, signal: new AbortController().signal },
  )
  expect(done).toMatchObject({ status: 'ready' })
  const got = await p.app.call(p.P[who], 'GET', `${path}/${id}`)
  const res = await p.w.fetch((got.body as { url: string }).url)
  expect(res.status).toBe(200)
  return Object.fromEntries(Object.entries(unzipSync(new Uint8Array(await res.arrayBuffer()))).map(([name, bytes]) => [name, strFromU8(bytes)]))
}
