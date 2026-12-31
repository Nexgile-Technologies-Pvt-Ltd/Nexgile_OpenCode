/**
 * What the record of an area shows for the rules of a standard, for whoever checks it (GRD-1, #2179): how often something happened in a time, what of it was
 * not as the rule says, and who changed what. Studio tells the numbers for the whole organisation and links here, because no case and no run leaves this
 * program. docs/agents/rules-for-laws.md is the page.
 */
import { hasExceptions, PROOF_IDS, PROOFS_WITH_EXCEPTIONS, type ProofWithExceptions } from '@nexgile/agent-spec/content-rules'
import { CHANGE_GROUP_IDS, CHANGE_GROUPS, CHANGE_KINDS, evidenceArchive, shownChange, spanOf, wordsAbout } from '@nexgile/agent-runtime/evidence'
import { dayAfter, dayOf } from '@nexgile/agent-runtime/ledger'
import { type AreaTx, countProofDays, getArea, listAreaChanges, listExceptions, listRuns, type ProofException } from '@nexgile/agent-runtime/store'
import { CSV_LANGUAGES, CSV_SEPARATORS } from '@nexgile/agent-runtime/usage'
import { z } from 'zod'
import { Cursor, cursorOf, Day, RunNames, runNames, Time } from '../http/fields.ts'
import { HttpError } from '../http/errors.ts'
import { route } from '../http/routes.ts'

const FEATURE = 'organization_rules'
/** The names of people stand in it: whoever sees who has which role. */
const READS = { kind: 'roles', roles: ['administrator', 'auditor'] } as const
/** A year and what is left of a month, as in the reports of Studio. */
const MOST_DAYS = 400
const PAGE = 200

const DAYS = {
  /** The first day, in the time zone of the area. Without it, the first one of the month of `to`. */
  from: Day.optional(),
  /** The last day, which is in it too. Without it, today. */
  to: Day.optional(),
}

interface AskedTime {
  timeZone: string
  from: string
  to: string
}
async function timeOf(tx: AreaTx, { from, to }: { from?: string | undefined; to?: string | undefined }, now: Date): Promise<AskedTime & { name: string }> {
  const { timeZone, name } = (await getArea(tx))!
  const last = to ?? dayOf(now, timeZone)
  const first = from ?? `${last.slice(0, 7)}-01`
  const wrong = (field: string, message: string): HttpError => new HttpError('bad_request', `${field} ${message}.`, { fields: [{ field, message }] })
  if (first > last) throw wrong('from', 'is after the last day')
  if (dayAfter(first, MOST_DAYS - 1) < last) throw wrong('from', `is more than ${MOST_DAYS} days before the last day`)
  return { timeZone, name, from: first, to: last }
}

/** Where a page of exceptions ends: the kind, the event and the run. */
const placeOf = ({ at, kind, number, runId }: ProofException): string => cursorOf(at, `${kind}/${number ?? ''}/${runId ?? ''}`)
const PLACE = new RegExp(`^(${PROOFS_WITH_EXCEPTIONS.join('|')})/(\\d{0,9})/(.*)$`)
const Place = Cursor.transform(({ at, id }, ctx) => {
  const [, kind, number, runId] = PLACE.exec(id) ?? []
  if (kind !== undefined) return { at, kind: kind as ProofWithExceptions, number: number === '' ? null : Number(number), runId: runId || null }
  ctx.addIssue({ code: 'custom', message: 'is not one that a list has given' })
  return z.NEVER
})
const ChangePlace = Cursor.transform(({ at, id }, ctx) => {
  if (/^\d{1,9}$/.test(id)) return { at, number: Number(id) }
  ctx.addIssue({ code: 'custom', message: 'is not one that a list has given' })
  return z.NEVER
})
const Limit = z.coerce.number().int().min(1).max(PAGE).default(50)

export const evidenceRoutes = [
  route({
    id: 'evidence.get',
    method: 'GET',
    path: '/api/v1/areas/:area/evidence',
    who: READS,
    feature: FEATURE,
    summary: 'How often the record of the area shows each kind of thing that proves a rule of a standard, in a time of at most 400 days, and how many of them were not as the rule says. A day that is over keeps its numbers, also when its runs are deleted.',
    query: z.object(DAYS),
    answer: z.object({
      timeZone: z.string(),
      from: Day,
      to: Day,
      /** In the area, now. */
      today: Day,
      counts: z.array(z.object({ kind: z.enum(PROOF_IDS), count: z.int(), /** Null: nothing in the record could be one. */ exceptions: z.int().nullable() })),
    }),
    handle: async ({ runtime: { store, clock }, area, query }) => {
      const now = clock.now()
      return await store.inArea(area, async (tx) => {
        const { timeZone, from, to } = await timeOf(tx, query, now)
        const counts = await countProofDays(tx, { from, to })
        return { timeZone, from, to, today: dayOf(now, timeZone), counts: PROOF_IDS.map((kind) => ({ kind, count: counts[kind]![0], exceptions: hasExceptions(kind) ? counts[kind]![1] : null })) }
      }, 'evidence.get')
    },
  }),
  route({
    id: 'evidence.exceptions',
    method: 'GET',
    path: '/api/v1/areas/:area/evidence/exceptions',
    who: READS,
    feature: FEATURE,
    summary: 'What was not as a rule of a standard says, the newest first, each with its run and its entry in the record.',
    query: z.object({ ...DAYS, /** Only of this kind. */ kind: z.enum(PROOFS_WITH_EXCEPTIONS).optional(), /** `next` of the page before. */ before: Place.optional(), limit: Limit }),
    answer: z.object({
      exceptions: z.array(z.object({
        kind: z.enum(PROOFS_WITH_EXCEPTIONS),
        at: Time,
        /** Null: it belongs to no run, or the run is deleted since. */
        run: z.object({ id: z.string(), ...RunNames }).nullable(),
        /** Of the entry, in the record of the run, or without one in that of the area. */
        number: z.int().nullable(),
        /** Names and codes as the record has them, such as what a check could not look at. Empty: there is nothing more to say. */
        about: z.string(),
      })),
      next: z.string().nullable(),
    }),
    handle: async ({ runtime: { store, clock }, area, query: { kind, before, limit, ...query } }) =>
      await store.inArea(area, async (tx) => {
        const { timeZone, from, to } = await timeOf(tx, query, clock.now())
        const found = await listExceptions(tx, spanOf({ from, to }, timeZone), { limit: limit + 1, ...(kind !== undefined && { kind }), ...(before !== undefined && { before }) })
        const page = found.slice(0, limit)
        const ids = [...new Set(page.flatMap(({ runId }) => (runId === null ? [] : [runId])))]
        const runs = new Map((ids.length === 0 ? [] : await listRuns(tx, { ids, limit: ids.length })).map((run) => [run.id, run]))
        return {
          exceptions: page.map(({ kind: of, at, runId, number, about }) => ({ kind: of, at, run: runId !== null && runs.has(runId) ? { id: runId, ...runNames(runs.get(runId)) } : null, number, about: wordsAbout(about) })),
          next: found.length > limit ? placeOf(page.at(-1)!) : null,
        }
      }, 'evidence.exceptions'),
  }),
  route({
    id: 'evidence.changes',
    method: 'GET',
    path: '/api/v1/areas/:area/evidence/changes',
    who: READS,
    feature: FEATURE,
    summary: 'Who changed a setting, a key, a password, a role or a release in a time, when and why, the newest first. Names alone, never a value.',
    query: z.object({ ...DAYS, /** Only these. */ group: z.enum(CHANGE_GROUP_IDS).optional(), /** `next` of the page before. */ before: ChangePlace.optional(), limit: Limit }),
    answer: z.object({
      changes: z.array(z.object({
        /** Of the entry in the record of the area. */
        number: z.int(),
        at: Time,
        kind: z.enum(CHANGE_KINDS),
        /** `studio`, `server`: who brought in the rules of the organisation. `program`: the Runtime itself, such as at a start with another settings file. */
        by: z.object({ kind: z.enum(['person', 'access_key', 'studio', 'server', 'program']), /** Null: nobody here has this name any more. */ name: z.string().nullable() }),
        /** The setting, the person, the key, the system or the package. */
        about: z.string().nullable(),
        /** The role, the version, the number of the change, or what in the settings file is another one. */
        more: z.string().nullable(),
        reason: z.string().nullable(),
      })),
      next: z.string().nullable(),
    }),
    handle: async ({ runtime: { store, clock }, area, query: { group, before, limit, ...query } }) =>
      await store.inArea(area, async (tx) => {
        const { timeZone, from, to } = await timeOf(tx, query, clock.now())
        const types = group === undefined ? Object.values(CHANGE_GROUPS).flat() : CHANGE_GROUPS[group]
        const found = await listAreaChanges(tx, spanOf({ from, to }, timeZone), { types, limit: limit + 1, ...(before !== undefined && { before }) })
        const page = found.slice(0, limit)
        const last = page.at(-1)
        return { changes: page.map(shownChange), next: found.length > limit && last ? cursorOf(last.at, String(last.number)) : null }
      }, 'evidence.changes'),
  }),
  route({
    id: 'evidence.files',
    method: 'GET',
    path: '/api/v1/areas/:area/evidence/files',
    who: READS,
    feature: FEATURE,
    summary: 'The same as files for an auditor, in one archive: the counts, the exceptions with links to their runs, who changed what, who had which role, the access keys, each day, and the digest of each file. No text of a case and no secret is in them.',
    query: z.object({
      ...DAYS,
      language: z.enum(CSV_LANGUAGES).default('en'),
      /** What the spreadsheet of the person takes between two cells, by the region of their computer. */
      separator: z.enum(CSV_SEPARATORS).default('comma'),
    }),
    answer: { own: 'A ZIP archive with README.txt, counts.csv, exceptions.csv, changes.csv, roles.csv, keys.csv, days.csv, requests.csv and SHA256SUMS' },
    async handle({ runtime: { store, clock, settings, log }, area, caller, query: { language, separator, ...query } }) {
      const at = clock.now()
      const { timeZone, name, from, to } = await store.inArea(area, (tx) => timeOf(tx, query, at), 'evidence.time')
      const { origin, path } = settings.address
      const archive = evidenceArchive(store, {
        area: { id: area, name, timeZone }, from, to, at, by: caller.kind === 'nobody' ? null : caller.name, language, separator,
        runPage: (run) => `${origin}${path}/areas/${encodeURIComponent(area)}/runs/${encodeURIComponent(run)}`,
      })
      log.info('evidence_saved', { area, from, to, by: caller.kind === 'nobody' ? null : caller.id })
      return new Response(streamOf(archive), { headers: { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="evidence-${area}-${from}-${to}.zip"` } })
    },
  }),
]

/** Each piece is made when somebody takes it. */
function streamOf(pieces: AsyncGenerator<Uint8Array>): ReadableStream<Uint8Array> {
  return new ReadableStream({
    async pull(stream) {
      const next = await pieces.next()
      if (next.done) stream.close()
      else stream.enqueue(next.value)
    },
    async cancel() {
      await pieces.return(undefined)
    },
  })
}
