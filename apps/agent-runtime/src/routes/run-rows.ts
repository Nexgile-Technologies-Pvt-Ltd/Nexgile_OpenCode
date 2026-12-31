/**
 * The runs that a filter finds, as the rows of a table (SEE-2, #2195): each run for itself, or those of a conversation or of a case together, in the order
 * of a number. The filter is that of `runs.list`, so the rows, the list and the numbers above them are of the same runs.
 */
import { SEVERITIES } from '@nexgile/agent-spec/content-rules'
import { countRunsOutsideTalks, findRunRows, listRuns, namesOfIds, pageOf, readRunRows, ROW_NUMBERS, type RowPlace, type RowsAsked, type RunRowFacts } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { choicesNow, titlesOfChoice } from '../area-settings/connection-choices.ts'
import type { Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Id, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { RunChoiceToSee } from '../runs/chosen.ts'
import type { Runtime } from '../runtime.ts'
import { ARRANGED, checkSort } from '../runs/columns.ts'
import { FINDER, STARTS } from '../runs/finder.ts'
import { maySeeValues, readerOf, seesAllRuns } from '../runs/may-see.ts'
import { packagesForTitles, titlesIn } from '../runs/workflow-titles.ts'
import { asking, Counted, counted } from './find-runs.ts'
import { described, Run } from './runs.ts'

/** Nobody has told it, or there is none. */
const Whole = z.int().nullable()
const Named = z.object({ id: z.string(), title: z.string().nullable() })
const NamedOfPackage = Named.extend({ package: z.string() })
export const RunRow = z.object({
  /** The id of the run, or that of the case. */
  id: Id,
  /** The case of these runs. Of one that is deleted, too. */
  caseId: Id,
  /** The newest run of the row. */
  run: Run.omit({ costUsd: true }),
  /** The newest run goes on with an earlier one that did not get to its end, with the same connections as that. */
  isAgain: z.boolean(),
  /** Null: it belongs to none, or that was deleted. `title`: only for the person whose conversation it is, because it can quote what was said. */
  conversation: z.object({ id: Id, package: z.string(), agent: z.string(), agentTitle: z.string(), title: z.string().nullable(), person: z.string().nullable(), isMine: z.boolean() }).nullable(),
  /** So many runs of the row fit the filter. All numbers are theirs. */
  runs: z.int(),
  /** So many there are in the case, of those that the caller may see. */
  of: z.int(),
  /** Failed, or not ready in time. */
  errors: z.int(),
  /** When the first and the newest one were made. */
  firstAt: Time,
  lastAt: Time,
  /** Sums, but for the time to the first word, which is the longest. The times in milliseconds: `worked` without `waited`, the time that people let it wait. `tokens_in` with what came from a cache, `tokens_out` with what was thought. */
  numbers: z.object({ worked: Whole, waited: Whole, first_word: Whole, tokens: Whole, tokens_in: Whole, tokens_cached: Whole, tokens_out: Whole, tokens_thinking: Whole, tool_calls: Whole }),
  /** Of the models, in US dollars. Null for whoever has only a role that a package names, as are the next four. */
  costUsd: z.string().nullable(),
  /** What caches saved. Below 0: writing into them has cost more. */
  savedUsd: z.string().nullable(),
  /** What judges gave, from 1 to 5. Of several runs that of the worst one. */
  score: z.number().nullable(),
  /** The worst that a rule for texts has found in them. Null: nothing. */
  severity: z.enum(SEVERITIES).nullable(),
  /** So many people think well of one of the runs, and so many do not. */
  marks: z.object({ good: z.int(), bad: z.int() }).nullable(),
  /** One run at least did not tell these numbers, so they are at least so large. */
  untold: z.array(z.enum(ROW_NUMBERS)),
  packages: z.array(Named),
  workflows: z.array(NamedOfPackage),
  versions: z.array(z.object({ package: z.string(), version: z.string() })),
  agents: z.array(NamedOfPackage),
  /** The one that took the longest comes first, with all of its calls together. */
  tools: z.array(NamedOfPackage.extend({ tookMs: z.int() })),
  models: z.array(z.string()),
  /** The codes of their errors. */
  errorCodes: z.array(z.string()),
  /** Whoever or whatever has started them, but for runs. Empty for whoever has only a role that a package names, as are the next three. */
  startedBy: z.array(z.object({ kind: z.enum(STARTS), id: z.string(), name: z.string().nullable() })),
  /** In whose name they work. */
  people: z.array(z.object({ id: z.string(), name: z.string().nullable() })),
  tags: z.array(z.string()),
  costCentres: z.array(Named),
  /** With which of several connections of the area they work (TOL-2). */
  choices: z.array(RunChoiceToSee.extend({ package: z.string() })),
  /** Of the messages that they answer. */
  channels: z.array(z.string()),
  languages: z.array(z.string()),
  /** So many came in with them, or were written in them. */
  files: z.int(),
})
export type ShownRow = z.input<typeof RunRow>

/** `<time of the first page>~<number>~<time>~<id>`: where a page ends. */
const Next = z.string().max(400).transform((text, ctx): { until: Date; after: RowPlace } => {
  const [until = '', value = '', at = '', ...id] = text.split('~')
  const [first, last] = [new Date(until), new Date(at)]
  if (Number.isNaN(first.getTime()) || Number.isNaN(last.getTime()) || !/^(?:-?\d{1,30}(?:\.\d{1,30})?(?:e[+-]\d{1,3})?)?$/.test(value) || !Id.safeParse(id.join('~')).success) {
    ctx.addIssue({ code: 'custom', message: 'is not one that a page of rows has given' })
    return z.NEVER
  }
  return { until: first, after: { value: value === '' ? null : value, at: last, id: id.join('~') } }
})
const nextOf = (until: Date, { value, at, id }: RowPlace): string => [until.toISOString(), value ?? '', at.toISOString(), id].join('~')

export type Words = Awaited<ReturnType<typeof wordsFor>>
/** What the packages and the settings call things. */
export async function wordsFor(runtime: Pick<Runtime, 'areaSettings' | 'releases' | 'log'> & { settings: Pick<Runtime['settings'], 'areas'> }, area: string) {
  // another copy of the Runtime may have changed the names of the cost centres a moment ago
  await runtime.areaSettings.look()
  return {
    titleOf: titlesIn(await packagesForTitles(runtime, area)), choices: choicesNow(runtime.settings, runtime.areaSettings)(area),
    centres: new Map(runtime.areaSettings.of(area, 'usage').costCentres.map(({ id, title }) => [id, title ?? null])),
  }
}

/** The facts of the rows as somebody may see them, with the names of what is in them. */
export function shownRow(facts: RunRowFacts, { titleOf, centres, choices }: Words, names: Awaited<ReturnType<typeof namesOfIds>>, seesAll: boolean): Omit<ShownRow, 'run' | 'isAgain' | 'conversation'> {
  const { key, caseId, runs, of, errors, firstAt, lastAt, numbers, untold, models, errorCodes, channels, languages, files } = facts
  const each = <T extends { package: string; id: string }>(title: (packageName: string, id: string) => string | null, all: readonly T[]) => all.map((one) => ({ ...one, title: title(one.package, one.id) }))
  const isShown = (name: string): boolean => seesAll || (name !== 'saved' && name !== 'cost')
  return {
    id: key, caseId, runs, of, errors, firstAt, lastAt, numbers, untold: untold.filter(isShown), models, errorCodes, channels, languages, files,
    costUsd: seesAll ? facts.costUsd : null, savedUsd: seesAll ? facts.savedUsd : null, score: seesAll ? facts.score : null, severity: seesAll ? facts.severity : null, marks: seesAll ? facts.marks : null,
    choices: facts.choices.map((one) => ({ ...one, ...titlesOfChoice(choices, { package: one.package, connection: one.name, key: one.key }) })),
    packages: facts.packages.map((id) => ({ id, title: titleOf.package(id) })), workflows: each(titleOf.workflow, facts.workflows), versions: facts.versions, agents: each(titleOf.agent, facts.agents), tools: each(titleOf.tool, facts.tools),
    startedBy: seesAll ? facts.starters.map(({ kind, id }) => ({ kind, id, name: (kind === 'person' ? names.people[id] : kind === 'api' ? names.keys[id] : undefined) ?? null })) : [],
    people: seesAll ? facts.people.map((id) => ({ id, name: names.people[id] ?? null })) : [], tags: seesAll ? facts.tags : [], costCentres: seesAll ? facts.costCentres.map((id) => ({ id, title: centres.get(id) ?? null })) : [],
  }
}
/** Whom the rows name. */
export const namedIn = (rows: readonly RunRowFacts[]): { people: string[]; keys: string[] } => {
  const starters = (kind: string): string[] => rows.flatMap((row) => row.starters.flatMap((one) => (one.kind === kind ? [one.id] : [])))
  return { people: [...new Set([...starters('person'), ...rows.flatMap(({ people }) => people)])], keys: [...new Set(starters('api'))] }
}

/** What somebody may see of the rows. */
export interface RowReader {
  /** Null: a program. */
  person: string | null
  seesAll: boolean
  /** Of the cases. */
  seesValues: boolean
}
export const rowReaderOf = (caller: Caller, area: string): RowReader => ({ person: readerOf(caller, area).person, seesAll: seesAllRuns(caller, area), seesValues: maySeeValues(caller, area) })

/** So many runs or conversations the store gives at once. */
const AT_ONCE = 200
const chunksOf = <T>(all: readonly T[]): T[][] => Array.from({ length: Math.ceil(all.length / AT_ONCE) }, (_, index) => all.slice(index * AT_ONCE, (index + 1) * AT_ONCE))

/** These rows with everything that they can show to this reader. One whose runs do not fit any more is not among them. */
export async function rowsOf(runtime: Pick<Runtime, 'store' | 'conversations'>, area: string, { by, finder, until, keys, reader: { person, seesAll, seesValues }, words }: Pick<RowsAsked, 'by' | 'finder' | 'until'> & { keys: readonly string[]; reader: RowReader; words: Words }): Promise<ShownRow[]> {
  const { found, shown, again, names } = await runtime.store.inArea(area, async (tx) => {
    const facts = await readRunRows(tx, { by, finder, until, keys })
    const runs = new Map<string, ShownRow['run']>()
    const again = new Set<string>()
    for (const ids of chunksOf(facts.map(({ runId }) => runId))) {
      const rows = await listRuns(tx, { ids, limit: ids.length })
      for (const { id, repeats } of rows) if (repeats) again.add(id)
      for (const { costUsd: _, ...run } of await described(tx, rows, seesValues, words.choices)) runs.set(run.id, seesAll ? run : { ...run, startedBy: { ...run.startedBy, id: '', name: null } })
    }
    return { found: facts, shown: runs, again, names: seesAll ? await namesOfIds(tx, namedIn(facts)) : { people: {}, keys: {} } }
  }, 'runs.rows.read')
  const talks = new Map((await Promise.all(chunksOf([...new Set(found.flatMap(({ conversationId }) => conversationId ?? []))]).map((ids) => runtime.conversations.named(area, person, ids)))).flat().map((talk) => [talk.id, talk]))
  const owners = seesAll && talks.size > 0 ? await runtime.store.inArea(area, (tx) => namesOfIds(tx, { people: [...new Set([...talks.values()].map(({ personId }) => personId))], keys: [] }), 'runs.rows.owners') : { people: {} as Record<string, string> }
  return found.flatMap((facts) => {
    const run = shown.get(facts.runId)
    const talk = facts.conversationId === null ? undefined : talks.get(facts.conversationId)
    const conversation = talk ? { id: talk.id, package: talk.package, agent: talk.agent, agentTitle: talk.agentTitle, title: talk.title, person: owners.people[talk.personId] ?? null, isMine: talk.personId === person } : null
    return run ? [{ ...shownRow(facts, words, names, seesAll), run, isAgain: again.has(run.id), conversation }] : []
  })
}

export const runRowRoutes = [
  route({
    id: 'runs.rows',
    feature: 'runs',
    method: 'GET',
    path: '/api/v1/areas/:area/runs/rows',
    who: { kind: 'any_role' },
    summary: 'The runs that a filter finds, as rows of a table: each for itself, or those of a conversation or of a case together with their sums, by time or by one of their numbers. The filter is that of `runs.list`. The pages show what there was when the first one was read, so none of them skips a row or shows it twice when new runs begin.',
    query: z.object({
      ...FINDER, ...ARRANGED,
      /** `next` of the page before, with the same filter, rows and order. */
      after: Next.optional(),
      limit: z.coerce.number().int().min(1).max(200).default(50),
    }),
    answer: z.object({
      rows: z.array(RunRow),
      next: z.string().nullable(),
      /** What began later is in none of these pages. */
      until: Time,
      /** By conversation, on the first page: so many of the runs belong to none. */
      outside: z.int().nullable(),
      /** The days of the filter begin and end in it. */
      timeZone: z.string(),
      ...Counted,
    }),
    async handle({ runtime, area, caller, query: { rows: by = 'run', sort = 'at', order = 'desc', after, limit, ...query } }) {
      checkSort(caller, area, sort)
      const words = await wordsFor(runtime, area)
      const until = after?.until ?? runtime.clock.now()
      if (until > runtime.clock.now()) throw new HttpError('bad_request', 'These rows cannot go on from here.', { fields: [{ field: 'after', message: 'is not one that a page of rows has given' }] })
      const [{ last, timeZone, finder, keys, ...whole }, outside] = await Promise.all([
        runtime.store.inArea(area, async (tx) => {
          // the last seven days are those of the first page, also when midnight has passed since then
          const { finder, timeZone } = await asking(tx, { runtime, caller, area, query, now: until })
          const { page, last } = pageOf(await findRunRows(tx, { by, sort, isRising: order === 'asc', finder, until, after: after?.after, limit: limit + 1 }), limit)
          return { finder, last, timeZone, keys: page.map(({ key }) => key), ...(await counted(tx, finder.from ?? new Date(0), true)) }
        }, 'runs.rows'),
        by !== 'conversation' || after ? null : runtime.store.inArea(area, async (tx) => countRunsOutsideTalks(tx, (await asking(tx, { runtime, caller, area, query, now: until })).finder, until), 'runs.rows.outside'),
      ])
      return { rows: await rowsOf(runtime, area, { by, finder, until, keys, reader: rowReaderOf(caller, area), words }), next: last ? nextOf(until, last) : null, until, outside, timeZone, ...whole }
    },
  }),
]
