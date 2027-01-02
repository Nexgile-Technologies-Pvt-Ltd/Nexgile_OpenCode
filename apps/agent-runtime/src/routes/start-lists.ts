/**
 * For each line of a table a run begins (#2215): somebody who may start a workflow by hand gives a table, sees which of its lines do not fit, and lets it go.
 * docs/agents/start-lists.md is the page. Who may start the workflow may do this, and nothing here begins a run in another way than `runs.start`.
 */
import { dayOf } from '@nexgile/agent-runtime/ledger'
import { addAreaEvent } from '@nexgile/agent-runtime/record'
import { isTable, type StartCell } from '@nexgile/agent-runtime/documents'
import {
  getArea, getStartList, listEndsOfRuns, listRuns, listStartLines, listStartLists, MOST_IN_START_LIST, pageOf, START_LINE_STATES, START_LIST_STATES, START_LIST_WHYS, type StartLineRow, type StartListRow, startListsOfRun,
} from '@nexgile/agent-runtime/store'
import { KEPT_MS, type TableAsked, type WrongLine } from '@nexgile/agent-runtime/start-lists'
import { noSuchWorkflow, type StartRefused } from '@nexgile/agent-runtime/triggers'
import { CSV_LANGUAGES, CSV_SEPARATORS, separatorFor } from '@nexgile/agent-runtime/usage'
import { INFORMATION_CLASSES } from '@nexgile/agent-spec/classes'
import { kindOfFile } from '@nexgile/agent-spec/file-kinds'
import { z } from 'zod'
import { actorOf, type Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { cursorOf, Id, Name, RunNames, runNames, Time, UuidCursor } from '../http/fields.ts'
import { route, type RouteContext } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'
import { MAY_START, rolesOf, runsOf, seesAllRuns } from '../runs/may-see.ts'
import { workflowTitles } from '../runs/workflow-titles.ts'
import { classStated } from './classes.ts'
import { ChangedBy, namesIn, personOf } from './people.ts'
import { isThere, noSuchRun, RunPath } from './runs.ts'
import { Connections, openFor, refusedStart } from './starts.ts'
import { COLUMNS, listFile } from './start-lists-file.ts'

const FEATURE = 'start_lists'
const PATH = '/api/v1/areas/:area/start-lists'
const ListPath = z.object({ area: z.string(), list: z.uuid() })
/** Whoever has a role in the area, for a start can be open to one that only a package names. Never an access key: a program starts its runs one by one. */
const PEOPLE = { kind: 'any_role', people: true } as const
/** What a spreadsheet of 2,000 lines has, with a lot of text in it. */
const MOST_BYTES = 12 * 1024 * 1024
const MOST_FILE_BYTES = 25 * 1024 * 1024
const LISTS_ON_A_PAGE = 50
const LINES_ON_A_PAGE = 100
const MOST_COLUMNS = 200
const LONGEST_CELL = 100_000
const LONGEST_HEADING = 250

const Cell = z.union([z.string().max(LONGEST_CELL), z.strictObject({ shown: z.string().max(1_000), is: z.string().max(1_000) })]) satisfies z.ZodType<StartCell>
const Line = z.strictObject({
  /** As the program counts it in which the person has the table. */
  line: z.int().min(1).max(10_000_000),
  /** One for each column. `is`: of a number or a day of a spreadsheet, beside what its cell shows. */
  cells: z.array(Cell).max(MOST_COLUMNS),
  /** Nobody sees it in the program with which the file was made, because of a filter for example. */
  isHidden: z.literal(true).optional(),
  /** Something stands behind the last heading, so its cells can stand in the wrong columns. Such a line does not begin. */
  isTooLong: z.literal(true).optional(),
})
const Columns = z.array(z.string().min(1).max(LONGEST_HEADING)).min(1).max(MOST_COLUMNS).refine((all) => new Set(all).size === all.length, 'has one name twice')
const Sheet = z.object({ name: z.string().nullable(), columns: z.array(z.string()), lines: z.array(Line), /** So many further lines are in the file. One list has no more than these. */ more: z.int() })

const DECIMALS = ['.', ','] as const
const DAYS = ['ymd', 'dmy', 'mdy'] as const
const Writing = z.object({ /** What stands before the cents. */ decimal: z.enum(DECIMALS), /** The order of day, month and year. */ days: z.enum(DAYS) })
const Taken = z.union([z.strictObject({ column: z.string().max(LONGEST_HEADING) }), z.strictObject({ always: z.unknown() })])
const Table = {
  /** The start of a workflow that people press, as `starts.list` names it: `refunds.refund.by-hand`. */
  start: Id,
  /** As `start_lists.read` gives them, without those lines that somebody does not want, and with the cells that they have put right. */
  columns: Columns,
  lines: z.array(Line).min(1).max(MOST_IN_START_LIST).refine((all) => new Set(all.map(({ line }) => line)).size === all.length, 'has one line twice'),
  /** Which field of the form gets what: a column, or the same for every line. Left out: whatever the headings say. */
  fields: z.record(z.string().min(1).max(500), Taken).optional(),
  /** How the texts in the table write numbers and days. Left out: as far as they show it. */
  writing: z.strictObject(Writing.shape).optional(),
}
const Field = z.object({
  /** `amount`, and for a field of a group `customer.country`. */
  id: z.string(),
  title: z.string(),
  required: z.boolean(),
  /** The type, or the format of a text, such as `decimal` or `date`. */
  type: z.string(),
  /** No column fills it: it is a file, or it has rows of its own. */
  isFile: z.boolean(),
  hasRows: z.boolean(),
})
const Problem = z.object({
  /** Empty: it is the whole line. */
  field: z.string(),
  /** What is wrong with the cell (`not_a_number`, `digits_lost`), or with the value (`missing`, `too_long`): docs/agents/start-lists.md. */
  code: z.string(),
})
const Wrong = z.object({ line: z.int(), problems: z.array(Problem) })
const Usd = z.string()
const Checked = z.object({
  fields: z.array(Field),
  taken: z.record(z.string(), Taken),
  /** `isSure`: false when it can also be meant in another way, such as `1.234` or `03/04/2026`. */
  writing: Writing.extend({ isSure: z.object({ decimal: z.boolean(), days: z.boolean() }) }),
  /** What does not go together in the form, the table and `fields`. With one of them nothing can begin. */
  problems: z.array(z.object({ field: z.string(), why: z.enum(['no_such_field', 'no_such_column', 'is_file', 'has_rows', 'missing']) })),
  /** So many lines can begin. */
  fits: z.int(),
  wrong: z.array(Wrong),
  /** The lines that belong to the same case. It has one run, and the other lines find it there. */
  twice: z.array(z.array(z.int())),
  /** Lines whose case has its run already. Nothing begins for them. */
  there: z.array(z.int()),
  /** What the runs of the first lines that fit would get. */
  first: z.array(z.object({ line: z.int(), input: z.record(z.string(), z.unknown()) })),
  /** What the last runs of this workflow have cost that came to a good end: `half` no more than that, and `highest` the most. Null: there were fewer than five in 90 days, or the caller does not see what runs cost. */
  cost: z.object({ runs: z.int(), halfUsd: Usd, highestUsd: Usd }).nullable(),
})

const MAY = ['hold', 'go_on', 'stop'] as const
const StartList = z.object({
  id: z.uuid(),
  name: z.string(),
  start: z.string(),
  package: z.string(), workflow: z.string(), workflowTitle: z.string().nullable(),
  by: ChangedBy,
  at: Time,
  /** Its runs work in the name of this person, with their own access. */
  inTheirName: z.boolean(),
  /** Which column has filled which field. */
  columns: z.array(z.object({ field: z.string(), column: z.string() })),
  /** So many lines are in it. */
  lines: z.int(),
  /** Of these, so many have runs that this caller may not see. They count in none of the numbers of `counts`. */
  hidden: z.int(),
  counts: z.object(Object.fromEntries(START_LINE_STATES.map((state) => [state, z.int()])) as Record<(typeof START_LINE_STATES)[number], z.ZodInt>),
  /** So many begin first, and then it waits until somebody has looked at them. Null: all of them begin. */
  first: z.int().nullable(),
  /** `held`: it waits for somebody. `over`: nothing of it begins any more, and its runs can still go on. */
  state: z.enum(START_LIST_STATES),
  /** Why it waits, or was over before its last line. Null: it goes on, or is through. */
  why: z.enum(START_LIST_WHYS).nullable(),
  /** With `refused`: what the start said, such as `release_revoked` or `budget_over`. */
  refusal: z.string().nullable(),
  since: Time,
  /** Who has held it, let it go on or stopped it. Null: the program, or nobody yet. */
  changedBy: ChangedBy.nullable(),
  /** When it is over by itself, because nobody has said anything. Only of one that waits. */
  endsAt: Time.nullable(),
  may: z.array(z.enum(MAY)),
})
const LineOfList = z.object({
  line: z.int(),
  /** `waits`: its run waits for a person or for something else. `refused`: no run began. `left_out`: somebody stopped the list before its turn. */
  state: z.enum(START_LINE_STATES),
  /** Null: it has none, or the caller may not see it. */
  run: Id.nullable(),
  ...RunNames,
  /** The newest run that repeats this one. The state is that of it. */
  repeat: Id.nullable(),
  /** Its case had this run before the list came to the line. */
  wasThere: z.boolean(),
  endedAt: Time.nullable(),
  /** Null: the caller does not see what runs cost, or nothing has. */
  costUsd: Usd.nullable(),
  /** Why no run began: `input_wrong`, `case_taken`, `content_refused` or another word of `runs.start`. */
  reason: z.string().nullable(),
  problems: z.array(Problem),
  /** What a check of the area has said, in its words. */
  says: z.string().nullable(),
})

const noSuch = () => new HttpError('not_found', 'There is no such list in this area.')
const isMine = (caller: Caller, { madeBy }: Pick<StartListRow, 'madeBy'>): boolean => caller.kind === 'person' && caller.id === madeBy

/** Whoever has begun it sees it, and whoever sees all runs of the area. */
async function oneOf(runtime: Runtime, area: string, id: string, caller: Caller): Promise<StartListRow> {
  const row = await runtime.store.inArea(area, (tx) => getStartList(tx, id), 'start_lists.get')
  if (!row || !(isMine(caller, row) || seesAllRuns(caller, area))) throw noSuch()
  return row
}
/** Whoever may start every workflow also looks after the lists of others. Only the person themselves lets runs go on that work in their name. */
function mayDo(caller: Caller, area: string, row: StartListRow): Array<(typeof MAY)[number]> {
  const isOwn = isMine(caller, row)
  if (row.state === 'over' || !(isOwn || MAY_START.some((role) => rolesOf(caller, area).has(role)))) return []
  return [...(row.state === 'going' ? (['hold'] as const) : []), ...(row.state === 'held' && (isOwn || !row.inTheirName) ? (['go_on'] as const) : []), 'stop']
}
async function shown(runtime: Runtime, area: string, rows: readonly StartListRow[], caller: Caller): Promise<Array<z.input<typeof StartList>>> {
  const [names, titleOf] = await Promise.all([namesIn(runtime, area, rows.flatMap(({ madeBy, changedBy }) => (changedBy === null ? [madeBy] : [madeBy, changedBy]))), workflowTitles(runtime, area)])
  const named = (id: string) => ({ id, name: names.get(id) ?? null })
  return rows.map((row) => {
    const { madeBy, madeAt, changedBy, wentOnAt: _, connections: _connections, class: _class, ...rest } = row
    return {
      ...rest, workflowTitle: titleOf(row.package, row.workflow), by: named(madeBy), at: madeAt, hidden: row.lines - Object.values(row.counts).reduce((sum, count) => sum + count, 0), changedBy: changedBy === null ? null : named(changedBy),
      endsAt: row.state === 'held' ? new Date(row.since.getTime() + KEPT_MS) : null, may: mayDo(caller, area, row),
    }
  })
}
const one = async (runtime: Runtime, area: string, id: string, caller: Caller): Promise<z.input<typeof StartList>> => (await shown(runtime, area, [await oneOf(runtime, area, id, caller)], caller))[0]!

/** Of each line what this caller sees: a run of somebody else has no name for whoever sees only their own. */
async function shownLines(runtime: Runtime, area: string, rows: readonly StartLineRow[], caller: Caller): Promise<Array<z.input<typeof LineOfList>>> {
  const ids = [...new Set(rows.flatMap(({ run }) => run ?? []))]
  const runs = new Map((ids.length === 0 ? [] : await runtime.store.inArea(area, (tx) => listRuns(tx, { ids, limit: ids.length, ...runsOf(caller, area) }), 'start_lists.named')).map((run) => [run.id, run]))
  const seesCost = seesAllRuns(caller, area)
  return rows.map(({ line, state, run, repeat, wasThere, endedAt, costUsd, reason, fields, says }) => {
    const is = run === null ? undefined : runs.get(run)
    return { line, state, run: is ? run : null, ...runNames(is), repeat: is ? repeat : null, wasThere, endedAt, costUsd: seesCost ? costUsd : null, reason, problems: fields, says }
  })
}

const WHY_NO_TABLE = {
  damaged: 'This file is damaged, or it is no table.',
  too_much: `This table is too large to be read here: take one with up to ${MOST_COLUMNS} columns and with less text.`,
  password: 'This file needs a password. Save it without one.',
  old_office: 'This Runtime cannot open files of this kind, such as those of an old Excel (.xls) or of OpenDocument (.ods). Save it as .xlsx or as CSV.',
  no_table: 'No line stands in this file under its headings.',
} as const

type OfTable = z.output<z.ZodObject<typeof Table>>
const asked = (caller: Caller, area: string, { start, columns, lines, fields, writing }: OfTable): TableAsked => {
  const openTo = openFor(caller, area)
  return { start, columns, lines: lines as TableAsked['lines'], taken: (fields as TableAsked['taken'] | undefined) ?? null, writing: writing ?? null, ...(openTo && { openTo }) }
}
/** `refunds.refund.by-hand`: the package, the workflow and the name of the start in it. */
function partsOf(start: string): { package: string; workflow: string } {
  const [of, workflow, name, ...more] = start.split('.')
  if (!of || !workflow || !name || more.length > 0) throw new HttpError('bad_request', '"start" has to name the package, the workflow and the start in it, such as "refunds.refund.by-hand".', { fields: [{ field: 'start', message: 'has to name the package, the workflow and the start in it' }] })
  return { package: of, workflow }
}
/** Whoever sees only their own runs does not hear of a start that is not open to them, as in `runs.start`. */
const refusedTo = (caller: Caller, area: string, refused: StartRefused, workflow: string): HttpError => refusedStart(refused.reason === 'not_open' && !seesAllRuns(caller, area) ? noSuchWorkflow(workflow) : refused)
const linesOf = (wrong: readonly WrongLine[]): string => `${wrong.slice(0, 10).map(({ line }) => line).join(', ')}${wrong.length > 10 ? ' …' : ''}`

const act = (does: 'hold' | 'goOn' | 'stop', needs: (typeof MAY)[number]) => async ({ runtime, area, caller, params: { list } }: RouteContext<z.output<typeof ListPath>>): Promise<z.input<typeof StartList>> => {
  const row = await oneOf(runtime, area, list, caller)
  const isOwn = isMine(caller, row)
  if (!isOwn && !MAY_START.some((role) => rolesOf(caller, area).has(role))) throw new HttpError('forbidden', `Whoever has begun it does this, and whoever has the role ${MAY_START.join(' or ')} in this area.`)
  if (needs === 'go_on' && !isOwn && row.inTheirName) throw new HttpError('forbidden', 'These runs work in the name of the person who has begun the list. Only they let it go on.', { reason: 'in_their_name' })
  if ((await runtime.startLists[does](area, list, personOf(caller).id)) === 'over') throw new HttpError('conflict', 'This list is over.', { reason: 'over' })
  return one(runtime, area, list, caller)
}

export const startListRoutes = [
  route({
    id: 'start_lists.read',
    method: 'POST',
    path: `${PATH}/read`,
    feature: FEATURE,
    who: PEOPLE,
    summary: `The tables in a file, sheet by sheet: the headings and up to ${MOST_IN_START_LIST.toLocaleString('en')} lines of each, for whoever wants a run for each line. Excel files, OpenDocument tables, CSV, and cells that somebody has copied (as text/plain). Nothing of it is kept.`,
    query: z.object({
      /** The name of the file, which says what it is where its bytes do not. */
      name: z.string().max(500).optional(),
      /** `no`: the table has no headings, and its first line is one like the others. */
      headings: z.enum(['yes', 'no']).default('yes'),
    }),
    file: { type: ['application/octet-stream', 'text/plain', 'text/csv'], anyTypeHere: () => true, max: MOST_FILE_BYTES },
    answer: z.object({ sheets: z.array(Sheet), /** So many lines one list has at most. */ most: z.int() }),
    errors: ['unprocessable'],
    async handle({ runtime, request, query: { name = '', headings }, file }) {
      const { type, hasPassword } = await kindOfFile({ size: file.length, read: async (from, to) => file.subarray(from, to) }, name)
      if (hasPassword) throw new HttpError('unprocessable', WHY_NO_TABLE.password, { reason: 'password' })
      if (!isTable(type)) throw new HttpError('unprocessable', WHY_NO_TABLE.damaged, { reason: 'damaged' })
      const read = await runtime.files.documents.starts(type, file, { most: MOST_IN_START_LIST, hasHead: headings === 'yes' }, request.signal)
      if (!read.ok) throw new HttpError('unprocessable', WHY_NO_TABLE[read.why], { reason: read.why })
      return { sheets: read.sheets, most: MOST_IN_START_LIST }
    },
  }),
  route({
    id: 'start_lists.check',
    method: 'POST',
    path: `${PATH}/check`,
    feature: FEATURE,
    who: PEOPLE,
    asks: true,
    summary: 'What a run for each line of a table would come to, before anything begins: which column fills which field, which lines do not fit and why, which belong to the same case, which have their run already, and what a run of this workflow has cost lately.',
    body: z.strictObject(Table),
    maxBody: MOST_BYTES,
    answer: Checked,
    errors: ['conflict', 'not_found', 'forbidden'],
    async handle({ runtime, area, caller, body }) {
      const of = partsOf(body.start)
      const checked = await runtime.startLists.check(area, asked(caller, area, body))
      if ('reason' in checked) throw refusedTo(caller, area, checked, of.workflow)
      return { ...checked, cost: seesAllRuns(caller, area) ? await runtime.startLists.cost(area, of) : null }
    },
  }),
  route({
    id: 'start_lists.begin',
    method: 'POST',
    path: PATH,
    feature: FEATURE,
    who: PEOPLE,
    summary: `Begins a run for each line of a table, up to ${MOST_IN_START_LIST.toLocaleString('en')}, one after the other in the background. Each of them is started as \`runs.start\` would do it for the caller, with the roles that they have at that moment: it counts in every budget and limit, and asks for its own approvals.`,
    body: z.strictObject({
      ...Table,
      /** Of whoever asks: the same one twice is one list. */
      id: z.uuid(),
      name: Name,
      /** So many begin first. Then the list waits until somebody has looked at them. */
      first: z.int().min(1).max(MOST_IN_START_LIST).optional(),
      /** The lines that do not fit are left out. Without it, a table with such a line begins nothing. */
      leavesOut: z.boolean().default(false),
      /** As with \`runs.start\`, for every line. */
      connections: Connections.optional(),
      class: z.enum(INFORMATION_CLASSES).optional(),
      inMyName: z.boolean().default(false),
    }),
    maxBody: MOST_BYTES,
    answer: StartList,
    status: 201,
    errors: ['conflict', 'not_found', 'forbidden'],
    async handle({ runtime, area, caller, body: { id, name, first, leavesOut, connections, class: stated, inMyName, ...table } }) {
      const { package: of, workflow } = partsOf(table.start)
      const begun = await runtime.startLists.begin(area, asked(caller, area, table), {
        id, name, by: personOf(caller).id, first: first ?? null, leavesOut, inTheirName: inMyName || openFor(caller, area) !== null, class: classStated(runtime, area, stated), connections, package: of, workflow,
      })
      if ('reason' in begun) throw refusedTo(caller, area, begun, workflow)
      switch (begun.kind) {
        case 'fields': throw new HttpError('bad_request', 'The columns of the table and the fields of the form do not go together.', { reason: 'fields', fields: begun.problems.map(({ field, why }) => ({ field, message: why })) })
        case 'wrong_lines': throw new HttpError('conflict', `${begun.wrong.length} of the lines do not fit: ${linesOf(begun.wrong)}. Put them right, or leave them out with "leavesOut".`, { reason: 'wrong_lines' })
        case 'nothing': throw new HttpError('conflict', 'None of the lines fits, so nothing can begin.', { reason: 'nothing' })
        case 'taken': throw new HttpError('conflict', 'There is a list with this id already, and somebody else has begun it.', { reason: 'id_taken' })
      }
      return one(runtime, area, id, caller)
    },
  }),
  route({
    id: 'start_lists.list',
    method: 'GET',
    path: PATH,
    feature: FEATURE,
    who: PEOPLE,
    summary: 'The lists of starts, the newest first, with how their lines stand: all of the area for whoever sees all of its runs, and else those that the caller has begun.',
    query: z.object({
      /** `open`: those that go on or wait for somebody. */
      state: z.enum(['open', 'over']).optional(),
      /** Only those that the caller has begun. */
      mine: z.literal('true').optional(),
      /** `next` of the page before. */
      before: UuidCursor.optional(),
      limit: z.coerce.number().int().min(1).max(LISTS_ON_A_PAGE).default(LISTS_ON_A_PAGE),
    }),
    answer: z.object({ lists: z.array(StartList), timeZone: z.string(), next: z.string().nullable() }),
    async handle({ runtime, area, caller, query: { state, mine, before, limit } }) {
      const madeBy = mine || !seesAllRuns(caller, area) ? personOf(caller).id : undefined
      const { rows, timeZone } = await runtime.store.inArea(area, async (tx) => ({ rows: await listStartLists(tx, { madeBy, state, before, limit: limit + 1 }), timeZone: (await getArea(tx))!.timeZone }), 'start_lists.list')
      const { page, last } = pageOf(rows, limit)
      return { lists: await shown(runtime, area, page, caller), timeZone, next: last ? cursorOf(last.madeAt, last.id) : null }
    },
  }),
  route({
    id: 'start_lists.of_run',
    method: 'GET',
    path: '/api/v1/areas/:area/runs/:run/start-lists',
    feature: FEATURE,
    who: PEOPLE,
    summary: 'Of which line of which list a run is, the newest list first.',
    params: RunPath,
    answer: z.object({ lists: z.array(z.object({ id: z.uuid(), name: z.string(), line: z.int(), /** The run was there before the list came to this line. */ wasThere: z.boolean() })) }),
    async handle({ runtime, area, caller, params: { run } }) {
      const rows = await runtime.store.inArea(area, async (tx) => ((await isThere(tx, run, caller, area)) ? await startListsOfRun(tx, run) : null), 'start_lists.of_run')
      if (rows === null) throw noSuchRun()
      return { lists: rows.filter((row) => isMine(caller, row) || seesAllRuns(caller, area)).map(({ madeBy: _, ...row }) => row) }
    },
  }),
  route({
    id: 'start_lists.get',
    method: 'GET',
    path: `${PATH}/:list`,
    feature: FEATURE,
    who: PEOPLE,
    summary: 'One list of starts: how many of its lines are done, work, wait or were refused, whether it goes on, and why it does not.',
    params: ListPath,
    answer: z.object({ list: StartList, timeZone: z.string() }),
    async handle({ runtime, area, caller, params: { list } }) {
      const [row, timeZone] = await Promise.all([one(runtime, area, list, caller), runtime.store.inArea(area, async (tx) => (await getArea(tx))!.timeZone, 'start_lists.area')])
      return { list: row, timeZone }
    },
  }),
  route({
    id: 'start_lists.lines',
    method: 'GET',
    path: `${PATH}/:list/lines`,
    feature: FEATURE,
    who: PEOPLE,
    summary: 'The lines of a list in the order of its table: the run of each and how it stands, or why none began.',
    params: ListPath,
    query: z.object({
      /** One or more of them, with commas between them. */
      state: z.string().max(200).transform((text) => text.split(',')).pipe(z.array(z.enum(START_LINE_STATES)).min(1).max(START_LINE_STATES.length)).optional(),
      /** `next` of the page before. */
      after: z.coerce.number().int().min(0).default(0),
      limit: z.coerce.number().int().min(1).max(LINES_ON_A_PAGE).default(LINES_ON_A_PAGE),
    }),
    answer: z.object({ lines: z.array(LineOfList), next: z.int().nullable() }),
    async handle({ runtime, area, caller, params: { list }, query: { state, after, limit } }) {
      await oneOf(runtime, area, list, caller)
      const rows = await runtime.store.inArea(area, (tx) => listStartLines(tx, list, { states: state, after, limit: limit + 1 }), 'start_lists.lines')
      const { page, last } = pageOf(rows, limit)
      return { lines: await shownLines(runtime, area, page, caller), next: last?.line ?? null }
    },
  }),
  route({
    id: 'start_lists.hold',
    method: 'POST',
    path: `${PATH}/:list/hold`,
    feature: FEATURE,
    who: PEOPLE,
    summary: `Nothing of the list begins until somebody lets it go on. The runs that are there go on. After ${KEPT_MS / 86_400_000} days without a word it is over.`,
    params: ListPath,
    answer: StartList,
    errors: ['conflict'],
    handle: act('hold', 'hold'),
  }),
  route({
    id: 'start_lists.go_on',
    method: 'POST',
    path: `${PATH}/:list/go-on`,
    feature: FEATURE,
    who: PEOPLE,
    summary: 'The next lines begin. What had failed or was refused before does not hold the list again. Runs in the name of a person go on when that person says so.',
    params: ListPath,
    answer: StartList,
    errors: ['conflict'],
    handle: act('goOn', 'go_on'),
  }),
  route({
    id: 'start_lists.stop',
    method: 'POST',
    path: `${PATH}/:list/stop`,
    feature: FEATURE,
    who: PEOPLE,
    summary: 'The lines that have not begun never will, and what stood in them is deleted now. The runs that are there go on: each of them is canceled by itself.',
    params: ListPath,
    answer: StartList,
    errors: ['conflict'],
    handle: act('stop', 'stop'),
  }),
  route({
    id: 'start_lists.file',
    method: 'GET',
    path: `${PATH}/:list/file`,
    feature: FEATURE,
    who: PEOPLE,
    summary: 'The table back, with what came of each line: what its run began with, how it stands, what it has given at its end, and the address of its page. What the caller may not read stays empty.',
    params: ListPath,
    query: z.object({
      as: z.enum(['csv', 'xlsx']).default('csv'),
      /** Headings and words in this language, with the times of the area. Without it, the file is for programs: names that never change, a comma, and times in UTC. */
      language: z.enum(CSV_LANGUAGES).optional(),
      /** What the spreadsheet of the person takes between two cells of a CSV file, by the region of their computer. Without it, `semicolon` for `de` and else `comma`. */
      separator: z.enum(CSV_SEPARATORS).optional(),
    }),
    answer: { own: `The file. Without a language it has these columns: ${COLUMNS.join(', ')}. Between \`line\` and \`state\` stand the columns of the table that fill a field, and behind them what the workflow gives at its end, each with \`output.\` before its name`, type: ['text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'] },
    async handle({ runtime, area, caller, params: { list: id }, query: { as, language = null, separator = separatorFor(language) } }) {
      const list = await oneOf(runtime, area, id, caller)
      const { rows, timeZone } = await runtime.store.inArea(area, async (tx) => ({ rows: await listStartLines(tx, id, {}, MOST_IN_START_LIST), timeZone: (await getArea(tx))!.timeZone }), 'start_lists.file')
      const lines = await shownLines(runtime, area, rows, caller)
      const runs = lines.flatMap(({ run, repeat }) => (run === null ? [] : [repeat ?? run]))
      const ends = await runtime.store.inArea(area, (tx) => listEndsOfRuns(tx, runs), 'start_lists.ends')
      const file = await listFile(runtime, { area, list, lines, ends, caller, as, language, separator, timeZone })
      await runtime.store.inArea(area, (tx) => addAreaEvent(tx, runtime.clock, { type: 'start_list.saved', v: 1, actor: actorOf(caller), details: { list: id, lines: lines.length } }), 'start_lists.saved')
      return new Response(file.bytes, { headers: { 'content-type': file.type, 'content-disposition': `attachment; filename="starts-${area}-${dayOf(list.madeAt, timeZone)}-${id.slice(-6)}.${as}"`, 'cache-control': 'no-store' } })
    },
  }),
]
export type ShownLine = z.input<typeof LineOfList>
