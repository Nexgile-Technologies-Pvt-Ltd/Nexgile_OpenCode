/**
 * USE-5: `specs.map_reads_due` looks once a minute in which organisations a document of Specs, a term or the company map changed, and `specs.read_map_words` reads the documents of one of them for the
 * words of the map (reads.ts). With `cloud.company_map` off for an organisation nothing is read there and nothing is written. No model is asked.
 */
import { createJobQueue, type Db, type JobQueue } from '@nexgile/db'
import { unlessHalted } from '../../authz/halted.ts'
import { COMPANY_MAP_FLAG } from '../../company-map/flag.ts'
import { isOnItsWay } from '../../company-map/notes/store.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { isSomethingDue, organisationsWithMap, readDocuments, type ReadsEnv } from './reads.ts'

export const MAP_READS_DUE_JOB = 'specs.map_reads_due'
export const READ_MAP_WORDS_JOB = 'specs.read_map_words'
const DUE_EVERY_SECONDS = 60

export interface MapReadsJobEnv extends ReadsEnv {
  db: Db
  queue: JobQueue
}
export const mapReadsEnv = (deps: AppDeps): MapReadsJobEnv => ({ db: deps.db, now: deps.now, queue: createJobQueue(deps.db), flagEnabled: (key, ctx) => deps.flags.isEnabled(key, ctx) })

const isOn = (env: ReadsEnv, orgId: string): boolean => env.flagEnabled(COMPANY_MAP_FLAG, { orgId })

export async function orderMapReads(env: MapReadsJobEnv): Promise<number> {
  const minute = Math.floor(env.now() / 60_000)
  const orgs = (await env.db.system('specs.map_reads_due', (tx) => organisationsWithMap(tx), { name: 'spec_map_reads.orgs' })).filter((orgId) => isOn(env, orgId))
  let ordered = 0
  for (const orgId of orgs) {
    await env.db.withOrg(orgId, async (tx) => {
      if (!(await isSomethingDue(tx)) || (await isOnItsWay(tx, READ_MAP_WORDS_JOB))) return
      await env.queue.enqueue({ kind: READ_MAP_WORDS_JOB, orgId, payload: {}, dedupeKey: `${READ_MAP_WORDS_JOB}:${orgId}:${minute}` }, tx)
      ordered += 1
    }, { name: 'spec_map_reads.order' })
  }
  return ordered
}

export function registerMapReadJobs(registry: JobRegistry, envOf: () => MapReadsJobEnv): void {
  if (registry.has(READ_MAP_WORDS_JOB)) return
  registry.register(READ_MAP_WORDS_JOB, {
    samplePayload: {},
    maxAttempts: 2,
    handler: unlessHalted(async (_payload, ctx) => {
      const env = envOf()
      const orgId = ctx.orgId
      if (!orgId || !isOn(env, orgId)) return
      const { read, using } = await readDocuments(env, (run) => env.db.withOrg(orgId, run, { name: 'spec_map_reads.read' }), ctx.signal)
      if (read > 0) ctx.log.info('Documents were read for the words of the company map', { event: READ_MAP_WORDS_JOB, read, using })
    }),
  })
  registry.register(MAP_READS_DUE_JOB, {
    samplePayload: {},
    schedule: { everySeconds: DUE_EVERY_SECONDS },
    maxAttempts: 1,
    async handler() {
      await orderMapReads(envOf())
    },
  })
}
