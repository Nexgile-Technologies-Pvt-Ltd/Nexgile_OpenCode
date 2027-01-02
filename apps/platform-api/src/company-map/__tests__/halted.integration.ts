/**
 * What was ordered for an organisation a moment before it was suspended, deleted or lost its own key: no job of the company map, of Cowork's databases or of the
 * words in Specs begins with it. The lists by the clock, which leave such organisations out, have their tests beside each of them (`whileShut`).
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { whileShut } from '../../../test/helpers/shut-organisation.ts'
import { registerDataJobs } from '../../data-connections/jobs.ts'
import { type JobContext, JobRegistry } from '../../jobs/registry.ts'
import { registerMapReadJobs } from '../../specs/map-words/jobs.ts'
import { registerDraftJobs } from '../drafting/jobs.ts'
import { registerHomeJobs } from '../files/home/jobs.ts'
import { registerMatchJobs } from '../matches/jobs.ts'
import { registerCompanyNoteJobs } from '../notes/jobs.ts'
import { registerQualityJobs } from '../quality/jobs.ts'
import { registerCompanySourceJobs } from '../sources/jobs.ts'
import { registerCompanyMapTellJob } from '../versions/tell.ts'
import { registerMapWatchJobs } from '../watch/jobs.ts'
import { registerWatchedNumberJobs } from '../watched-numbers/clock.ts'
import { registerWrongJobs } from '../wrong/jobs.ts'
import { type CompanyWorld, companyWorld } from './company-world.ts'

const ALL = [
  registerDataJobs, registerMapReadJobs, registerDraftJobs, registerHomeJobs, registerMatchJobs, registerCompanyNoteJobs, registerQualityJobs, registerCompanySourceJobs,
  registerCompanyMapTellJob, registerMapWatchJobs, registerWatchedNumberJobs, registerWrongJobs,
]
let m: CompanyWorld
beforeAll(async () => { m = await companyWorld('halted') }, 60_000)
afterAll(async () => { await m?.w.close() }, 60_000)

test('each job that works for one organisation does nothing while that one is shut', async () => {
  const registry = new JobRegistry()
  // whatever a job does, it takes its tools first
  let begun = 0
  const tools = (): never => { begun++; throw new Error('It has begun.') }
  for (const register of ALL) register(registry, tools)

  // no job of these folders is missing here
  const folders = ['company-map', 'data-connections', 'specs/map-words']
  const files = folders.flatMap((folder) => [...new Bun.Glob(`${folder}/**/*.ts`).scanSync(`${import.meta.dir}/../..`)]).filter((file) => !file.includes('__tests__'))
  const written = (await Promise.all(files.map((file) => Bun.file(`${import.meta.dir}/../../${file}`).text()))).flatMap((text) => text.match(/\bregistry\.register\(/g) ?? [])
  expect(written).toHaveLength(registry.names.length)

  const ofOne = registry.entries().filter(([, { schedule }]) => !schedule)
  expect(ofOne.length).toBeGreaterThan(8)
  const begins = async (): Promise<string[]> => {
    const those: string[] = []
    for (const [kind, { handler, samplePayload }] of ofOne) {
      begun = 0
      const ctx = { jobId: crypto.randomUUID(), kind, orgId: m.c.orgA.id, attempt: 1, maxAttempts: 3, log: m.w.deps.logger, signal: AbortSignal.timeout(10_000), db: m.w.t.db, now: () => new Date(m.w.clock.now) } as unknown as JobContext
      await handler(samplePayload, ctx).catch((error: Error) => { if (error.message !== 'It has begun.') throw error })
      if (begun > 0) those.push(kind)
    }
    return those
  }
  await whileShut(m.w.t.admin, m.c.orgA.id, async (state) => expect([state, await begins()]).toEqual([state, []]))
  expect(await begins()).toEqual(ofOne.map(([kind]) => kind))
})
