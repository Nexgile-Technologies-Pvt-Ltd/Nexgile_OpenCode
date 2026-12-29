/**
 * What the agents of an area cost in a month, by whom or what, as a page or a program reads it (OBS-3, #2049). docs/agents/usage.md is the page. The
 * sums stay for as long as the area says, also when the runs are deleted.
 */
import { dayOf } from '@nexgile/agent-runtime/ledger'
import { sumUsage, USAGE_BY, type UsageBy, type UsageLine, usageMonths } from '@nexgile/agent-runtime/store'
import { CSV_LANGUAGES, CSV_SEPARATORS, MONTH, monthOf, monthsAfter, usageColumns, usageCsv, type UsageTitles } from '@nexgile/agent-runtime/usage'
import { z } from 'zod'
import { agentsInUse } from '../agents/in-use.ts'
import type { Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'
import { packagesForTitles, titlesIn } from '../runs/workflow-titles.ts'

/** Those who see the cost page, and the key of a program that can do nothing else. */
const READS = { kind: 'roles', roles: ['builder', 'operator', 'auditor', 'administrator'], costsKey: true } as const
/** What one person has used is not for everybody who builds agents. */
const SEES_PEOPLE = ['auditor', 'administrator', 'costs']
const NAMES_PEOPLE: readonly UsageBy[] = ['person', 'all']

const Month = z.string().regex(MONTH, 'is not a month such as 2026-12')
/** In US dollars, as text, to the last digit that the record has. */
const Usd = z.string()
const Before = z.object({ costUsd: Usd, runs: z.number() })
const Sums = z.object({
  costUsd: Usd,
  /** Runs that asked a model. One that asked two is in the line of each, and once in the total. */
  runs: z.number(),
  /** Of models. */
  calls: z.number(),
  callsWithoutPrice: z.number(),
  /** With those from the cache. */
  tokensIn: z.number(),
  tokensCached: z.number(),
  tokensOut: z.number(),
  /** How often a tool was asked for. */
  tools: z.number(),
})
const Other = z.object({ package: z.string(), title: z.string().nullable(), costUsd: Usd, runs: z.number() })
const Part = z.object({ costUsd: Usd, runs: z.number() })
const Line = Sums.extend({
  /**
   * `person`, with the id; `key`: a program with its access key; `gone`: somebody who has left, with a number in place of the name; `people`: all of them
   * together, because the area names nobody; `nobody`: a time, an event or a test began it.
   */
  payer: z.object({ kind: z.enum(['person', 'key', 'gone', 'people', 'nobody']), id: z.string(), name: z.string().nullable(), email: z.string().nullable() }).nullable(),
  package: z.string().nullable(),
  /** `title` is null when no release in use has it. */
  workflow: z.object({ id: z.string(), title: z.string().nullable() }).nullable(),
  release: z.object({ id: z.string(), version: z.string().nullable() }).nullable(),
  /** The id is empty when a step of the workflow itself used the tools. */
  agent: z.object({ id: z.string(), title: z.string().nullable() }).nullable(),
  /** Empty names: no model was asked before the tools. */
  model: z.object({ connection: z.string(), model: z.string() }).nullable(),
  day: z.string().nullable(),
  /** Of a report by person, by cost centre or by all of it: each that is in the line, the dearest first. An empty id: none. */
  costCentres: z.array(z.object({ id: z.string(), title: z.string().nullable() })),
  /** The same in the month before. Null: nobody knows it, or the line is a day. */
  before: Before.nullable(),
  /**
   * Only of a report by package. When one package calls another one, the use is in the line of the one that was called, and once in the total.
   * `inOthers`: what this package has used of others, beside its own line, and `others` the same for each. `forOthers`: how much of its own line it has used
   * because others have called it, and `calledBy` the same for each. A call that goes on to a third package counts there for both above it.
   */
  across: z.object({ title: z.string().nullable(), inOthers: Part, others: z.array(Other), forOthers: Part, calledBy: z.array(Other) }).optional(),
})
const Report = z.object({
  month: z.string(),
  by: z.enum(USAGE_BY),
  timeZone: z.string(),
  /** Models have their prices in it, and there is no other one. */
  currency: z.literal('USD'),
  /** The month is over, so its numbers do not change any more. */
  isOver: z.boolean(),
  /** How many months stay, beside the one that runs. */
  keptMonths: z.number(),
  /** Those with any use, the newest first. */
  months: z.array(z.string()),
  /** The record from before the area had this part is still being counted, up to this month: its numbers grow. */
  isComplete: z.boolean(),
  /** `off`: the area names nobody. `not_you`: ask an administrator or an auditor. */
  people: z.enum(['named', 'off', 'not_you']),
  total: Sums,
  before: Before.extend({ month: z.string() }).nullable(),
  /** The dearest first, the days in their order. */
  lines: z.array(Line),
})

const maySeePeople = (caller: Caller, area: string): boolean =>
  caller.kind === 'access_key' ? SEES_PEOPLE.includes(caller.role) : caller.kind === 'person' && SEES_PEOPLE.some((role) => caller.areas.get(area)?.has(role))

/** How the packages in use and the settings name something now. */
async function titlesOf(runtime: Runtime, area: string): Promise<UsageTitles> {
  const [agents, packages] = await Promise.all([agentsInUse(runtime, area), packagesForTitles(runtime, area)])
  const known = new Map(agents.flatMap(({ release, agent, pkg }) => [[`agent ${release.package}/${agent.id}`, agent.title] as const, ...Object.values(pkg.workflows).map(({ id, title }) => [`workflow ${release.package}/${id}`, title] as const)]))
  const centres = new Map(runtime.areaSettings.of(area, 'usage').costCentres.map(({ id, title }) => [id, title ?? null]))
  return { package: titlesIn(packages).package, agent: (name, id) => known.get(`agent ${name}/${id}`) ?? null, workflow: (name, id) => known.get(`workflow ${name}/${id}`) ?? null, centre: (id) => centres.get(id) ?? null }
}

const shown = ({ payer, package: name, workflow, release, agent, connection, model, day, centres, before, across, ...sums }: UsageLine, titles: UsageTitles, knowsBefore: boolean): z.input<typeof Line> => ({
  ...sums, payer, package: name, release, day,
  workflow: workflow === null ? null : { id: workflow, title: titles.workflow(name!, workflow) },
  agent: agent === null ? null : { id: agent, title: agent === '' ? null : titles.agent(name!, agent) },
  model: model === null ? null : { connection: connection!, model },
  costCentres: centres.map((id) => ({ id, title: titles.centre(id) })),
  before: knowsBefore ? before : null,
  ...(across && { across: { ...across, title: titles.package(name!), others: across.others.map((one) => ({ ...one, title: titles.package(one.package) })), calledBy: across.calledBy.map((one) => ({ ...one, title: titles.package(one.package) })) } }),
})

const EXAMPLE: z.input<typeof Report> = {
  month: '2026-12', by: 'person', timeZone: 'Europe/Berlin', currency: 'USD', isOver: true, keptMonths: 24, months: ['2026-12', '2026-11'], isComplete: true, people: 'named',
  total: { costUsd: '330.42', runs: 3984, calls: 9120, callsWithoutPrice: 0, tokensIn: 51300000, tokensCached: 20100000, tokensOut: 3600000, tools: 12040 },
  before: { month: '2026-11', costUsd: '298.1', runs: 3702 },
  lines: [
    {
      payer: { kind: 'person', id: '0192f0c1-0000-7000-8000-000000000001', name: 'Mia Member', email: 'member@acme.test' }, package: null, workflow: null, release: null, agent: null, model: null, day: null, costCentres: [{ id: '4711', title: 'Service' }],
      costUsd: '212.4', runs: 2104, calls: 5300, callsWithoutPrice: 0, tokensIn: 31200000, tokensCached: 12400000, tokensOut: 2200000, tools: 7100, before: { costUsd: '190.02', runs: 1980 },
    },
    {
      payer: { kind: 'key', id: '0192f0c1-0000-7000-8000-000000000002', name: 'Mailbox', email: null }, package: null, workflow: null, release: null, agent: null, model: null, day: null, costCentres: [{ id: '4711', title: 'Service' }],
      costUsd: '118.02', runs: 1880, calls: 3820, callsWithoutPrice: 0, tokensIn: 20100000, tokensCached: 7700000, tokensOut: 1400000, tools: 4940, before: { costUsd: '108.08', runs: 1722 },
    },
  ],
}

export const usageRoutes = [
  route({
    id: 'usage.get',
    method: 'GET',
    path: '/api/v1/areas/:area/usage',
    feature: 'usage',
    who: READS,
    summary: 'What the agents of the area cost in a month, by package, agent, workflow, release, model, person or program, cost centre or day, with the month before; or by all of these at once. As JSON or as a file with commas (CSV). By person only for administrators, auditors and the access key of the role costs.',
    query: z.object({
      /** `2026-12`, in the time zone of the area. Without it, the one that runs. */
      month: Month.optional(),
      by: z.enum(USAGE_BY).default('agent'),
      format: z.enum(['json', 'csv']).default('json'),
      /** Of a file for people: headings in this language. Without it, the file is for programs: names of columns that never change, a comma and a point. */
      language: z.enum(CSV_LANGUAGES).optional(),
      /** What the spreadsheet of the person takes, by the region of their computer: a comma and a point in numbers, a semicolon and a comma, or a semicolon and a point. Without it, `semicolon` for `de` and else `comma`. */
      separator: z.enum(CSV_SEPARATORS).optional(),
    }),
    errors: ['conflict'],
    answer: {
      own: `The report. With \`format=csv\` a file with one line for each, without a line for the total, and these columns, for example by person: ${usageColumns('person').join(', ')}`,
      json: { 200: Report },
    },
    example: { answer: EXAMPLE },
    async handle({ runtime, area, caller, query }) {
      const { store, clock, areaSettings } = runtime
      // another copy of the Runtime may have changed them a moment ago
      await areaSettings.look()
      const { months: keptMonths, byPerson } = areaSettings.of(area, 'usage')
      const isAllowed = maySeePeople(caller, area)
      if (NAMES_PEOPLE.includes(query.by) && !isAllowed) throw new HttpError('forbidden', 'What each person has used is shown to administrators and auditors of the area. Ask for it by package, agent, workflow, release, model, cost centre or day.', { reason: 'people' })
      const known = await store.inArea(area, (tx) => usageMonths(tx), 'usage.months')
      // the program begins to count in the first moments after the area got this part
      if (!known) throw new HttpError('unavailable', 'This area has the reports of its use since a moment ago, and the Runtime is only beginning to count. Ask again in a minute.', { headers: { 'retry-after': '60' } })
      const thisMonth = monthOf(dayOf(clock.now(), known.timeZone))
      const month = query.month ?? thisMonth
      if (month > thisMonth) throw new HttpError('bad_request', `The month ${month} has not begun.`, { fields: [{ field: 'month', message: 'has not begun' }] })
      if (month < monthsAfter(thisMonth, -keptMonths)) throw new HttpError('not_found', `The sums of ${month} are gone: this area keeps them for ${keptMonths} ${keptMonths === 1 ? 'month' : 'months'}.`, { reason: 'too_old' })
      // what is left is older than this moment: a month after it has everything
      const countedFrom = known.leftBefore && monthOf(dayOf(known.leftBefore, known.timeZone))
      const isComplete = countedFrom === null || month > countedFrom
      if (query.format === 'csv' && !isComplete) throw new HttpError('conflict', 'The record from before the area had these reports is still being counted, and a file with half of a month would look like all of it. Ask again in some minutes.', { reason: 'still_counting', headers: { 'retry-after': '60' } })
      const [report, titles] = await Promise.all([store.inArea(area, (tx) => sumUsage(tx, { month, by: query.by }), 'usage.get'), titlesOf(runtime, area)])
      if (query.format === 'csv') {
        const file = `usage-${area}-${month}-by-${query.by.replace('_', '-')}.csv`
        return new Response(inPieces(usageCsv({ month, by: query.by, lines: report.lines }, titles, query.language ?? null, query.separator)), { headers: { 'content-type': 'text/csv; charset=utf-8; header=present', 'content-disposition': `attachment; filename="${file}"` } })
      }
      const previous = monthsAfter(month, -1)
      const knowsBefore = known.months.some((one) => one <= previous) && (countedFrom === null || previous > countedFrom)
      return Response.json(Report.parse({
        month, by: query.by, timeZone: known.timeZone, currency: 'USD', isOver: month < thisMonth, keptMonths, months: known.months, isComplete,
        people: !isAllowed ? 'not_you' : byPerson ? 'named' : 'off',
        total: report.total, before: knowsBefore ? { month: previous, ...report.before } : null,
        lines: report.lines.map((line) => shown(line, titles, knowsBefore)),
      } satisfies z.input<typeof Report>))
    },
  }),
]

/** Many short lines in one piece, so that a large file does not go out in a hundred thousand of them. */
function inPieces(lines: Iterator<string>, size = 64 * 1024): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  return new ReadableStream({
    pull(stream) {
      let piece = ''
      let next = lines.next()
      for (; !next.done; next = lines.next()) {
        piece += next.value
        if (piece.length >= size) break
      }
      if (piece !== '') stream.enqueue(encoder.encode(piece))
      if (next.done) stream.close()
    },
  })
}
