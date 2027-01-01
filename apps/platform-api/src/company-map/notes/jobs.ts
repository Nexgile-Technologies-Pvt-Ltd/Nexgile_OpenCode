/**
 * CMP-6 (#2438): `company_map.notes_due` looks once a minute in which organisations somebody wrote or changed a note on a database or a term of Specs, and `company_map.read_notes` reads them for
 * one organisation (read.ts). With `cloud.company_map` off for an organisation nothing is read there and nothing is written.
 */
import type { DraftModel } from '@nexgile/agent-ontology/from-sql'
import { createJobQueue, type Db, type JobQueue } from '@nexgile/db'
import { unlessHalted } from '../../authz/halted.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { wikiModels, type WikiModels } from '../../wiki/model.ts'
import { MAP_ASK_SOURCE } from '../ask/answer.ts'
import { COMPANY_MAP_FLAG } from '../sources/env.ts'
import { type NotesEnv, readNotes } from './read.ts'
import { isOnItsWay, organisationsToRead } from './store.ts'

export const NOTES_DUE_JOB = 'company_map.notes_due'
export const READ_NOTES_JOB = 'company_map.read_notes'
const DUE_EVERY_SECONDS = 60
/** Most models think before they write, and that counts as written. */
const THINKING_TOKENS = 8_000

export interface NotesJobEnv extends NotesEnv {
  queue: JobQueue
  isOn: (orgId: string) => boolean
}

/** The model that the organisation has chosen, within its budgets, as work that nobody asked for. Without one the programs read alone. */
async function modelFor(models: WikiModels, orgId: string): Promise<DraftModel | null> {
  const model = await models.of(orgId, null)
  return model && {
    async ask({ instructions, text, answer, maxOutputTokens }) {
      const said = await model.ask({ instructions: `${instructions}\n\nThe JSON Schema of your answer:\n${JSON.stringify(answer)}`, message: text }, { signal: AbortSignal.timeout(300_000), maxTokens: maxOutputTokens + THINKING_TOKENS })
      return { text: said.text, model: model.name, usage: { input: said.tokensIn, output: said.tokensOut } }
    },
  }
}
export function notesEnv(deps: AppDeps): NotesJobEnv {
  const models = wikiModels(deps, { work: 'other', source: MAP_ASK_SOURCE, fakeModel: 'nexgile-fake-notes' })
  return { db: deps.db, now: deps.now, audit: deps.auditSink, queue: createJobQueue(deps.db), isOn: (orgId) => deps.flags.isEnabled(COMPANY_MAP_FLAG, { orgId }), modelOf: (orgId) => modelFor(models, orgId) }
}

export async function orderReading({ db, queue, now, isOn }: { db: Db } & Pick<NotesJobEnv, 'queue' | 'now' | 'isOn'>): Promise<number> {
  const at = new Date(now())
  const orgs = (await db.system('company_map.notes_due', (tx) => organisationsToRead(tx, at), { name: 'company_notes.due' })).filter(isOn)
  let ordered = 0
  for (const orgId of orgs) {
    await db.withOrg(orgId, async (tx) => {
      // a model takes minutes: beside one that waits or runs, a second one would ask it the same
      if (await isOnItsWay(tx, READ_NOTES_JOB)) return
      await queue.enqueue({ kind: READ_NOTES_JOB, orgId, payload: {}, dedupeKey: `${READ_NOTES_JOB}:${orgId}:${Math.floor(at.getTime() / 60_000)}` }, tx)
      ordered += 1
    }, { name: 'company_notes.order' })
  }
  return ordered
}

export function registerCompanyNoteJobs(registry: JobRegistry, envOf: () => NotesJobEnv): void {
  if (registry.has(READ_NOTES_JOB)) return
  registry.register(READ_NOTES_JOB, {
    samplePayload: {},
    maxAttempts: 2,
    handler: unlessHalted(async (_payload, ctx) => {
      const env = envOf()
      if (!ctx.orgId || !env.isOn(ctx.orgId)) return
      const { run, ...read } = await readNotes(env, ctx.orgId, ctx.signal)
      if (read.read + read.again > 0) ctx.log.info('Notes and terms were read for the company map', { event: READ_NOTES_JOB, ...read, questions: run?.questions ?? 0, without_model: run?.why ?? null })
    }),
  })
  registry.register(NOTES_DUE_JOB, {
    samplePayload: {},
    schedule: { everySeconds: DUE_EVERY_SECONDS },
    maxAttempts: 1,
    async handler() {
      await orderReading(envOf())
    },
  })
}
