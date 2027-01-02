/**
 * What the agents of an area did in any days: how much they were used, how fast they were and what they cost, by one thing or by two (SEE-4, #2197).
 * `usage.get` stays beside it for the programs that know it. docs/agents/usage.md is the page.
 */
import { TIMES_OF_USE, USE_BY, type UseKey, type UseLine, type UseSums } from '@nexgile/agent-runtime/store'
import {
  CSV_LANGUAGES, CSV_SEPARATORS, MONTH, USE_BESIDE, USE_COLUMNS, USE_TIMES, useColumnsForPrograms, useCsv, type UsageTitles, USUAL_USE_COLUMNS,
} from '@nexgile/agent-runtime/usage'
import { startOf } from '@nexgile/agent-spec/cut'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { route } from '../http/routes.ts'
import { RunChoiceToSee } from '../runs/chosen.ts'
import { CSV, fileName, tableOf, XLSX } from '../use/files.ts'
import { ALL_COLUMNS, type AskedTime, namesPeople } from '../use/reports.ts'
import { reportSheet } from '../use/sheet.ts'
import { titlesOfUse } from '../use/titles.ts'
import { inPieces, maySeePeople, READS_USE } from './usage.ts'

/** A page with more lines is of no use to anybody, and a file has all of them. */
const MOST_LINES = 5_000

const Day = z.iso.date('is not a day such as 2026-12-30')
const Title = z.string().nullable()
/** In US dollars, as text, to the last digit that the record has. */
const Usd = z.string()
/** What a line is about. `title`: how a release in use or the settings call it now. Null: neither has it. */
const Key = z.discriminatedUnion('by', [
  z.object({ by: z.literal('package'), package: z.string(), title: Title }),
  /** An empty `agent`: a step of a workflow without one. */
  z.object({ by: z.literal('agent'), package: z.string(), agent: z.string(), title: Title }),
  z.object({ by: z.literal('workflow'), package: z.string(), workflow: z.string(), title: Title }),
  z.object({ by: z.literal('release'), package: z.string(), release: z.string(), version: z.string().nullable() }),
  /** Both empty: no model was asked. */
  z.object({ by: z.literal('model'), connection: z.string(), model: z.string() }),
  /** As in `usage.get`: `gone` has a number in place of a name, and `people` are all of them together. */
  z.object({ by: z.literal('person'), kind: z.enum(['person', 'key', 'gone', 'people', 'nobody']), id: z.string(), name: z.string().nullable(), email: z.string().nullable() }),
  /** Empty: none. */
  z.object({ by: z.literal('cost_centre'), costCentre: z.string(), title: Title }),
  /** With which of several connections of the area the runs worked. None: there was nothing to choose, and `package` is empty. */
  z.object({ by: z.literal('choice'), package: z.string(), title: Title, choices: z.array(RunChoiceToSee) }),
  /** The day, the Monday of the week, or the month as `2026-12`. */
  z.object({ by: z.enum(TIMES_OF_USE), at: z.string() }),
])
/** In milliseconds: the middle one, their mean, and the time within which 95 of 100 were. At most a hundredth more than it was. */
const Times = z.object({ runs: z.number(), middle: z.number(), mean: z.number(), p95: z.number() })
const Sums = z.object({
  /** Runs that asked a model. Null: nobody knows which agent asked which model in which run. */
  runs: z.number().nullable(),
  /** For whom agents have asked models. It does not add up: one person can be in several lines. Null: the area names nobody. */
  people: z.number().nullable(),
  costUsd: Usd,
  calls: z.number(),
  callsWithoutPrice: z.number(),
  /** With those of the cache. */
  tokensIn: z.number(),
  tokensCached: z.number(),
  /** With those for thinking. */
  tokensOut: z.number(),
  /** Null: no vendor has told any. */
  tokensThinking: z.number().nullable(),
  /** How often a tool was asked for. */
  tools: z.number(),
  /** Of all runs that began in these days, also of those that asked no model. Null: no column that was asked for needs it. */
  ofRuns: z.object({
    all: z.number(),
    /** Conversations that began. */
    talks: z.number(),
    failed: z.number(),
    /** They waited for a person at least once. */
    waited: z.number(),
    /** How long they worked, without the waiting. Null: none of them is over. */
    worked: Times.nullable(),
    /** Null: the settings of the area say of none of them how much it saves. */
    savedMinutes: z.number().nullable(),
  }).nullable(),
  /** Until the first word that a person could read. Null: it was not asked for, or nobody waited for one. */
  firstWord: Times.nullable(),
  /** Of the judges, from 1 to 5. */
  score: z.object({ judged: z.number(), mean: z.number() }).nullable(),
  /** The same line in the days beside. Null: there are none, or nothing stands beside this line. */
  before: z.object({ costUsd: Usd, runs: z.number().nullable() }).nullable(),
})
const Line = Sums.extend({ about: Key })
const Days = z.object({ from: z.string(), to: z.string() })
const Report = z.object({
  /** Both of them are in it. The last one is today at most. */
  days: Days,
  /** `isKnown` false: these days are older than what this area keeps or has counted. */
  beside: z.object({ kind: z.enum(USE_BESIDE), days: Days, isKnown: z.boolean() }).nullable(),
  by: z.enum(USE_BY),
  then: z.enum(USE_BY).nullable(),
  columns: z.array(z.enum(USE_COLUMNS)),
  timeZone: z.string(),
  today: z.string(),
  /** Models have their prices in it, and there is no other one. */
  currency: z.literal('USD'),
  /** The first day whose sums are still here. */
  keptFrom: z.string(),
  /** The report begins on that day, although it was asked for earlier ones too. */
  isCut: z.boolean(),
  /** False: the record from before the area had these reports is still being counted, so these numbers grow. */
  isComplete: z.boolean(),
  /** From this day on, vendors are asked how many tokens went into thinking. Null: always. */
  thinkingSince: z.string().nullable(),
  /** The settings of the area say of something how many minutes it saves. */
  hasSaves: z.boolean(),
  /** `off`: the area names nobody. `not_you`: ask an administrator or an auditor. */
  people: z.enum(['named', 'off', 'not_you']),
  madeAt: z.iso.datetime(),
  total: Sums,
  /** The dearest first, and times in their order. */
  lines: z.array(Line.extend({
    /** By `then`. They add up to this line. */
    lines: z.array(Line),
    /** So many more are in it. The files have them. */
    more: z.number(),
  })),
  /** So many more lines there are. The files have them. */
  more: z.number(),
})
const Making = z.object({
  /** The report takes longer than an answer may. Ask for the same again after `retry-after` seconds. */
  isBeingMade: z.literal(true),
  since: z.iso.datetime(),
  message: z.string(),
})

const list = z.string().transform((text, ctx) => {
  const names = [...new Set(text.split(',').map((name) => name.trim()).filter((name) => name !== ''))]
  const read = z.array(z.enum(USE_COLUMNS)).min(1).safeParse(names)
  if (read.success) return read.data
  const wrong = names.find((name) => !(USE_COLUMNS as readonly string[]).includes(name))
  ctx.addIssue({ code: 'custom', message: wrong === undefined ? 'names no column' : `${JSON.stringify(startOf(wrong, 40))} is no column. There are: ${USE_COLUMNS.join(', ')}` })
  return z.NEVER
})

/** Which days, from the three ways to say it. */
function timeOf({ time, month, from, to }: { time?: (typeof USE_TIMES)[number] | undefined; month?: string | undefined; from?: string | undefined; to?: string | undefined }): AskedTime {
  const ways = [time !== undefined && 'time', month !== undefined && 'month', (from !== undefined || to !== undefined) && 'from'].filter((way) => way !== false)
  if (ways.length > 1) throw new HttpError('bad_request', 'Say the days in one way: "time", "month", or "from" and "to".', { fields: ways.map((field) => ({ field, message: 'says the days a second time' })) })
  if ((from === undefined) !== (to === undefined)) {
    const field = from === undefined ? 'from' : 'to'
    throw new HttpError('bad_request', 'Two days need both "from" and "to".', { fields: [{ field, message: 'is missing' }] })
  }
  return from !== undefined && to !== undefined ? { from, to } : month !== undefined ? { month } : { time: time ?? 'this_month' }
}

function keyWithTitle(key: UseKey, titles: UsageTitles): z.input<typeof Key> {
  switch (key.by) {
    case 'package': return { ...key, title: titles.package(key.package) }
    case 'agent': return { ...key, title: key.agent === '' ? null : titles.agent(key.package, key.agent) }
    case 'workflow': return { ...key, title: titles.workflow(key.package, key.workflow) }
    case 'cost_centre': return { ...key, title: key.costCentre === '' ? null : titles.centre(key.costCentre) }
    case 'choice': return { ...key, title: key.package === '' ? null : titles.package(key.package), choices: key.choices.map((one) => ({ ...one, ...titles.choice(key.package, one.name, one.key) })) }
    default: return key
  }
}
const shown = ({ key, sums }: UseLine, titles: UsageTitles): z.input<typeof Line> => ({ about: keyWithTitle(key, titles), ...sums })

/** The first lines of the page, whole ones first: somebody who opens the first line sees what is in it. */
function firstLines(lines: ReadonlyArray<UseLine & { lines: UseLine[] }>, titles: UsageTitles): Pick<z.input<typeof Report>, 'lines' | 'more'> {
  const first = lines.slice(0, MOST_LINES)
  let left = MOST_LINES - first.length
  return {
    lines: first.map((line) => {
      const within = line.lines.slice(0, left)
      left -= within.length
      return { ...shown(line, titles), lines: within.map((one) => shown(one, titles)), more: line.lines.length - within.length }
    }),
    more: lines.length - first.length,
  }
}

const EXAMPLE_SUMS: UseSums = {
  runs: 5300, people: 198, costUsd: '190.2', calls: 12_400, callsWithoutPrice: 0, tokensIn: 19_100_000, tokensCached: 7_300_000, tokensOut: 2_300_000, tokensThinking: 610_000, tools: 14_020,
  ofRuns: { all: 5410, talks: 2904, failed: 49, waited: 325, worked: { runs: 5402, middle: 2800, mean: 3610, p95: 9200 }, savedMinutes: 24_600 }, firstWord: null, score: null, before: { costUsd: '182.9', runs: 4730 },
}
const EXAMPLE: z.input<typeof Report> = {
  days: { from: '2026-07-01', to: '2026-09-30' }, beside: { kind: 'before', days: { from: '2026-04-01', to: '2026-06-30' }, isKnown: true }, by: 'cost_centre', then: 'agent', columns: [...USUAL_USE_COLUMNS],
  timeZone: 'Europe/Berlin', today: '2026-12-30', currency: 'USD', keptFrom: '2024-12-01', isCut: false, isComplete: true, thinkingSince: null, hasSaves: true, people: 'named', madeAt: '2026-12-30T09:00:00.000Z', total: EXAMPLE_SUMS,
  lines: [{ about: { by: 'cost_centre', costCentre: '4100', title: 'Service' }, ...EXAMPLE_SUMS, lines: [{ about: { by: 'agent', package: 'helpdesk', agent: 'answers', title: 'Help desk' }, ...EXAMPLE_SUMS }], more: 0 }], more: 0,
}

const By = z.enum(USE_BY)
export const useReportRoutes = [
  route({
    id: 'usage.report',
    method: 'GET',
    path: '/api/v1/areas/:area/usage/report',
    feature: 'usage',
    who: READS_USE,
    summary: 'What the agents of the area did in any days: runs, people, tokens, cost, how long they worked, how many failed or asked a person, and the time saved; by one thing or by two, beside the days before or a year ago. As JSON, as a file with commas (CSV) or for Excel. By person only for administrators, auditors and the key of a finance program. A report that takes longer than some seconds is made while you wait: 202, and you ask for the same again',
    query: z.strictObject({
      /** A time with a name. The last days and months, this week, this month and this quarter end today. Without any time, this month. */
      time: z.enum(USE_TIMES).optional(),
      /** Or a month of the calendar, such as `2026-12`. */
      month: z.string().regex(MONTH, 'is not a month such as 2026-12').optional(),
      /** Or two days of the time zone of the area, both of which are in the report. */
      from: Day.optional(),
      to: Day.optional(),
      /** What stands beside it: the days right before, or the same days a year ago. A file for people has it as columns of its own, and one for programs has it never. */
      beside: z.enum(['none', ...USE_BESIDE]).default('none'),
      by: By.default('agent'),
      /** Within each line of `by`. */
      then: By.optional(),
      /** Which ones, with commas between them. In JSON every number that is known stands there, and what no column needs is null. A file for people has these, and one for programs always has all. */
      columns: list.optional(),
      format: z.enum(['json', 'csv', 'xlsx']).default('json'),
      /** Of a file for people: headings, numbers and dates in this language. A file with commas without it is for programs: names of columns that never change, a comma and a point. */
      language: z.enum(CSV_LANGUAGES).optional(),
      /** As in `usage.get`. */
      separator: z.enum(CSV_SEPARATORS).optional(),
    }),
    errors: ['conflict', 'unprocessable'],
    answer: {
      own: `The report. With \`format=csv\` or \`xlsx\` a file with one line for each of the finest ones, without a line for the total. For programs it has these columns, for example by cost centre and then by agent: ${useColumnsForPrograms('cost_centre', 'agent').join(', ')}`, type: ['text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
      json: { 200: Report, 202: Making },
    },
    example: { answer: EXAMPLE },
    async handle({ runtime, area, caller, query }) {
      const { useReports, areaSettings } = runtime
      const { by, then = null, format, language } = query
      if (by === then) throw new HttpError('bad_request', 'A report by two things needs two different ones.', { fields: [{ field: 'then', message: 'is the same as "by"' }] })
      const isAllowed = maySeePeople(caller, area)
      if (namesPeople({ by, then }) && !isAllowed) throw new HttpError('forbidden', 'What each person has used is shown to administrators and auditors of the area. Ask for it by something else.', { reason: 'people' })
      const about = timeOf(query)
      const beside = query.beside === 'none' ? null : query.beside
      const isForPrograms = format === 'csv' && language === undefined
      const columns = isForPrograms ? ALL_COLUMNS : (query.columns ?? USUAL_USE_COLUMNS)
      // another copy of the Runtime may have changed them a moment ago
      await areaSettings.look()
      const known = await useReports.about(area, { about, beside }, { mayCut: format === 'json' })
      if (format !== 'json' && !known.isComplete) throw new HttpError('conflict', 'The record from before the area had these reports is still being counted, and a file with half of these days would look like all of it. Ask again in some minutes.', { reason: 'still_counting' })
      const asked = await useReports.ask(area, { about, beside: isForPrograms ? null : beside, by, then, columns }, known)
      if (!asked.isReady) {
        const message = 'This report has so much in it that it takes a moment. It is being made: ask for the same again.'
        return Response.json(Making.parse({ isBeingMade: true, since: asked.since.toISOString(), message } satisfies z.input<typeof Making>), { status: 202, headers: { 'retry-after': '3' } })
      }
      const report = asked.value
      const titles = await titlesOfUse(runtime, area)
      const { days } = report
      if (format !== 'json') {
        const table = tableOf(report, { by, then, columns, titles, language: isForPrograms ? null : (language ?? 'en') })
        const headers = { 'content-type': format === 'xlsx' ? XLSX : CSV, 'content-disposition': `attachment; filename="${fileName(area, days, { by, then }, format)}"` }
        return new Response(format === 'xlsx' ? reportSheet(table, { language: language ?? 'en', timeZone: known.timeZone }) : inPieces(useCsv(table, isForPrograms ? null : language!, query.separator)), { headers })
      }
      return Response.json(Report.parse({
        days, beside: beside && { kind: beside, ...report.beside! }, by, then, columns: [...columns], timeZone: known.timeZone, today: known.today, currency: 'USD', keptFrom: known.keptFrom, isCut: known.isCut,
        isComplete: known.isComplete, thinkingSince: known.thinkingSince, hasSaves: known.rules.saves.length > 0, people: !isAllowed ? 'not_you' : known.rules.byPerson ? 'named' : 'off', madeAt: report.madeAt.toISOString(),
        total: report.total, ...firstLines(report.lines, titles),
      } satisfies z.input<typeof Report>))
    },
  }),
]
