/**
 * Letters that may say that somebody was hurt, or can be (#2215, docs/agents/danger-in-a-letter.md): who reads them, who looks after one and says that it is done or none,
 * and which packages are not read for it.
 */
import { DANGERS } from '@nexgile/agent-spec/danger'
import type { ShownDanger } from '@nexgile/agent-runtime/danger'
import { todayIn } from '@nexgile/agent-runtime/person-requests'
import { DANGER_STATES, getActiveRelease, listActiveReleases, talkersOfRuns } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import type { Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { cursorOf, Day, Id, reason, Time, UuidCursor } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { DANGER_READERS } from '../inbox/danger.ts'
import type { Runtime } from '../runtime.ts'
import { WORDS, wordsForAll } from '../runs/others-data.ts'
import { packagesForTitles, titlesIn } from '../runs/workflow-titles.ts'
import { fileView, InFile } from '../runs/letter-file.ts'
import { ChangedBy, namesIn, personOf } from './people.ts'

const FEATURE = 'organization_rules'
const LIMIT = 50
/** Article 33 of the GDPR counts from the moment in which a company knows of it. That is the letter at the earliest. */
const HOURS_FOR_DATA = 72
const READERS = { kind: 'roles', roles: DANGER_READERS } as const

const Report = {
  id: z.uuid(),
  /** What it may say, the worst in front. `could`: nothing has happened yet, as its words go. `data`: data of somebody came into the wrong hands. */
  says: z.array(z.enum(DANGERS)),
  /** The sentences. Null: this caller may not read what stands there (`words`), or the data of its case is deleted. */
  sentences: z.array(z.string()).nullable(),
  /** Who has written it, where the letter says so and the area does not hide it. */
  name: z.string().nullable(),
  contact: z.string().nullable(),
  words: z.enum(WORDS),
  /** Whose conversation it is, or with whose own access it was read, when this caller may not read it: they can be asked. */
  person: ChangedBy.nullable(),
  /** The day on which the letter came, and its moment: the list is in this order. */
  came: Day,
  cameAt: Time,
  /** When the program has found it. */
  foundAt: Time,
  /** 72 hours after it came, when it may say that data is in the wrong hands. Where the GDPR holds, an authority has to hear of most of these by then. Null: it says nothing of data. */
  tellBy: Time.nullable(),
  by: z.enum(['email', 'page']),
  file: InFile,
  run: z.object({ id: z.string(), package: z.string(), /** Null: nobody knows its title now. */ packageTitle: z.string().nullable(), workflow: z.string() }),
  state: z.enum(DANGER_STATES),
  /** What whoever looks after it has done. Null: nothing stands there, or this caller may not read it (`isNoteHidden`). */
  note: z.string().nullable(),
  isNoteHidden: z.boolean(),
  decidedBy: ChangedBy.nullable(),
  decidedAt: Time.nullable(),
}
/** What somebody has said to an agent, or what was read with their own access, is for them alone: here stands only that there is something. */
async function reportsOf(runtime: Runtime, area: string, caller: Caller, reports: readonly ShownDanger[]) {
  const runs = reports.map(({ runId }) => runId)
  const [words, talkers] = [await wordsForAll(runtime, area, runs, caller), await runtime.store.inArea(area, (tx) => talkersOfRuns(tx, runs), 'danger.talkers')]
  const whose = ({ runId, forPerson }: ShownDanger): string | null => (words.get(runId) === 'others_data' ? (talkers.get(runId) ?? forPerson) : null)
  const names = await namesIn(runtime, area, reports.flatMap((one) => [whose(one), one.decidedBy].flatMap((id) => id ?? [])))
  const personOfId = (id: string | null) => (id === null ? null : { id, name: names.get(id) ?? null })
  const zone = zoneOf(runtime, area)
  const titles = titlesIn(reports.length === 0 ? [] : await packagesForTitles(runtime, area))
  return reports.map((one) => {
    const { id, kinds, said, note, cameAt, foundAt, cameBy, file, runId, package: pkg, workflow, state, decidedBy, decidedAt } = one
    const may = words.get(runId)!
    // whoever has written it reads it, also of a letter that only somebody else can read
    const mayNote = may === 'shown' || (caller.kind === 'person' && caller.id === decidedBy)
    const { sentences = null, name = null, contact = null } = (may === 'shown' && said) || {}
    return { id, says: kinds, sentences, name, contact, words: may, person: personOfId(whose(one)), came: todayIn(zone, cameAt), cameAt, foundAt, tellBy: kinds.includes('data') ? new Date(cameAt.getTime() + HOURS_FOR_DATA * 3_600_000) : null, by: cameBy, file: fileView(file, may), run: { id: runId, package: pkg, packageTitle: titles.package(pkg), workflow }, state, note: mayNote ? note : null, isNoteHidden: note !== null && !mayNote, decidedBy: personOfId(decidedBy), decidedAt }
  })
}
const zoneOf = (runtime: Runtime, area: string): string => runtime.settings.areas.find(({ id }) => id === area)!.timeZone

const REPORTS = '/api/v1/areas/:area/danger-reports'
const params = z.object({ area: z.string(), report: z.uuid() })
const NO_REPORT = 'There is no such letter in this area.'

export const dangerRoutes = [
  route({
    id: 'danger_reports.list',
    method: 'GET',
    path: REPORTS,
    who: READERS,
    feature: FEATURE,
    summary: 'Letters, messages and forms that may say that somebody was hurt or can be, or that data is in the wrong hands. A program has found them, and a person looks after each. Of those that are open the oldest letter in front, of the others the newest, 50 at a time.',
    query: z.object({ state: z.enum(DANGER_STATES).default('open'), after: UuidCursor.optional() }),
    answer: z.object({
      reports: z.array(z.object(Report)),
      next: z.string().nullable(),
      /** So many wait for a person. */
      open: z.number().int(),
      /** The packages whose letters are not read for it, because their work is about such things. */
      notRead: z.array(z.object({ package: z.string(), title: z.string().nullable(), reason: z.string(), by: ChangedBy, at: Time })),
      /** The packages at work here, for whoever leaves one out. */
      packages: z.array(z.object({ package: z.string(), title: z.string().nullable() })),
    }),
    async handle({ runtime, area, caller, query: { state, after } }) {
      const { reports, open, notRead } = await runtime.dangers.list(area, { state, after: after ?? null, limit: LIMIT })
      const page = reports.slice(0, LIMIT)
      const last = page.at(-1)
      const [names, found, atWork] = await Promise.all([namesIn(runtime, area, notRead.map(({ by }) => by)), packagesForTitles(runtime, area), runtime.store.inArea(area, listActiveReleases, 'danger.packages')])
      const titles = titlesIn(found)
      return {
        reports: await reportsOf(runtime, area, caller, page), next: last && reports.length > LIMIT ? cursorOf(last.cameAt, last.id) : null, open,
        notRead: notRead.map(({ by, ...one }) => ({ ...one, title: titles.package(one.package), by: { id: by, name: names.get(by) ?? null } })),
        packages: atWork.map((one) => ({ package: one.package, title: titles.package(one.package) })),
      }
    },
  }),
  route({
    id: 'danger_reports.get',
    method: 'GET',
    path: `${REPORTS}/:report`,
    who: READERS,
    feature: FEATURE,
    summary: 'One of these letters.',
    params,
    answer: z.object(Report),
    async handle({ runtime, area, caller, params: { report } }) {
      const found = await runtime.dangers.get(area, report)
      if (!found) throw new HttpError('not_found', NO_REPORT)
      return (await reportsOf(runtime, area, caller, [found]))[0]!
    },
  }),
  route({
    id: 'danger_reports.decide',
    method: 'PUT',
    path: `${REPORTS}/:report/state`,
    who: { kind: 'roles', roles: ['operator'], people: true },
    feature: FEATURE,
    summary: 'Somebody looks after it (`looked_after`), it is done (`done`), or it says nothing of the kind (`none`), or that is taken back (`open`). Until it is done or none, what an agent sends, pays or orders because of it waits for a yes. The record gets what was decided, and no word of the letter or of the note.',
    params,
    body: z.strictObject({ /** As it stood when this person read it. It stands in another way by now: `changed`. */ was: z.enum(DANGER_STATES), state: z.enum(DANGER_STATES), /** What was done about it: for `looked_after` and `done`. Without it, what stands there stays. Null: nothing stands there any more. */ note: z.string().trim().min(1, 'is empty').max(500, 'is longer than 500 characters').nullable().optional() })
      .refine(({ state, note }) => note == null || state === 'looked_after' || state === 'done', { path: ['note'], message: 'belongs to "looked_after" or "done"' }),
    errors: ['conflict'],
    answer: null,
    async handle({ runtime, area, caller, params: { report }, body }) {
      const became = await runtime.dangers.decide(area, report, body, personOf(caller))
      if (became === 'not_there') throw new HttpError('not_found', NO_REPORT)
      if (became === 'changed') throw new HttpError('conflict', 'Somebody else has done something with it meanwhile.', { reason: 'changed' })
    },
  }),
  route({
    id: 'danger_reports.read_package',
    method: 'PUT',
    path: '/api/v1/areas/:area/danger-not-read/:package',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    feature: FEATURE,
    summary: 'The letters to this package are not read for it any more, because its work is about such things, or are read for it again (`isRead`). The record says who and why. What stands before people already stays there.',
    params: z.object({ area: z.string(), package: Id }),
    body: z.discriminatedUnion('isRead', [z.strictObject({ isRead: z.literal(true) }), z.strictObject({ isRead: z.literal(false), reason: reason('says nothing: write why, for the record') })]),
    answer: null,
    async handle({ runtime, area, caller, params: { package: pkg }, body }) {
      if (!body.isRead && (await runtime.store.inArea(area, (tx) => getActiveRelease(tx, pkg), 'danger.package')) === null) throw new HttpError('not_found', 'There is no such package at work in this area.')
      await runtime.dangers.read(area, pkg, body.isRead ? null : body.reason, personOf(caller))
    },
  }),
] as const
