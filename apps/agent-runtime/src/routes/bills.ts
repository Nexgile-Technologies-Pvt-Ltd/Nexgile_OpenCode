/** What the calls of models cost by the account that pays for them, for whoever has the bill of its maker in the other hand (#2215). docs/agents/usage.md is the page. */
import { dayOfBill, sum, zoneOfBill } from '@nexgile/agent-runtime/models'
import { type CostOfAccount, costsByAccount } from '@nexgile/agent-runtime/store'
import { BILL_COLUMNS, billCsv, CSV_LANGUAGES, CSV_SEPARATORS, daysOfMonth, MONTH, monthOf, monthsAfter } from '@nexgile/agent-runtime/usage'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { route } from '../http/routes.ts'
import { placeOf } from '../models-of-area.ts'
import type { Runtime } from '../runtime.ts'
import { inPieces } from './usage.ts'

const WHO = { kind: 'roles', roles: ['builder', 'operator', 'auditor', 'administrator'] } as const
const Month = z.string().regex(MONTH, 'is not a month such as 2026-12')

/** As a bill has them: each kind of token has its own price. */
const Sums = z.object({
  calls: z.number(),
  /** Nobody had set a price for the model. They are not in `costUsd`. */
  callsWithoutPrice: z.number(),
  /** The maker said no numbers, such as for an answer that was broken off. The highest possible ones count. */
  callsEstimated: z.number(),
  /** Questions that went out and brought nothing in time. They are not in `calls`, and the maker may count what it has read of them. */
  callsWithoutAnswer: z.number(),
  /** Read for the first time. */
  tokensIn: z.number(),
  tokensFromCache: z.number(),
  tokensIntoCache: z.number(),
  tokensOut: z.number(),
  searches: z.number(),
  pictures: z.number(),
  /** US dollars, as decimal text. */
  costUsd: z.string(),
})
const Account = z.object({
  connection: z.string(),
  kind: z.string(),
  /** Where it leads. Null: this area has no such connection any more. */
  at: z.string().nullable(),
  /** Other areas ask with the same connection, so its bill has what they use too. */
  isShared: z.boolean(),
  /** The days of its bill are days there: `UTC`, and at Google `America/Los_Angeles`. */
  timeZone: z.string(),
  /** The month is over there. */
  isOver: z.boolean(),
  total: Sums,
  /** The dearest first. */
  models: z.array(Sums.extend({ model: z.string() })),
  /** In their order, and only those on which something was asked. */
  days: z.array(Sums.extend({ day: z.string() })),
})
const Bill = z.object({
  month: z.string(),
  /** From the first month of which anything is known to the one that runs, the newest first. */
  months: z.array(z.string()),
  /** The first day of which these numbers are there. Null: no day has any. */
  countedFrom: z.string().nullable(),
  currency: z.literal('USD'),
  /** By their names. */
  accounts: z.array(Account),
})

const shown = (lines: readonly CostOfAccount[]): z.output<typeof Sums> => {
  const all = (of: (line: CostOfAccount) => number): number => lines.reduce((count, line) => count + of(line), 0)
  return {
    calls: all((line) => line.calls), callsWithoutPrice: all((line) => line.callsWithoutPrice), callsEstimated: all((line) => line.callsEstimated), callsWithoutAnswer: all((line) => line.callsUnsure),
    tokensIn: all((line) => line.tokensIn), tokensFromCache: all((line) => line.tokensCached), tokensIntoCache: all((line) => line.tokensKept), tokensOut: all((line) => line.tokensOut),
    searches: all((line) => line.searches), pictures: all((line) => line.pictures), costUsd: sum(lines.map(({ costUsd }) => costUsd)),
  }
}
const groupedBy = <T>(lines: readonly T[], of: (line: T) => string): Array<[string, T[]]> => [...Map.groupBy(lines, of)]

/** A connection of the settings file belongs to all areas. What one of them has of its own pays with a key of its own. */
function isShared({ settings, areaSettings }: Runtime, area: string, connection: string): boolean {
  if (!Object.hasOwn(settings.models.connections, connection)) return false
  return settings.areas.some(({ id }) => id !== area && JSON.stringify(areaSettings.of(id, 'models')).includes(`"connection":${JSON.stringify(connection)}`))
}

const A_MODEL = { calls: 9120, callsWithoutPrice: 0, callsEstimated: 14, callsWithoutAnswer: 2, tokensIn: 31200000, tokensFromCache: 20100000, tokensIntoCache: 1400000, tokensOut: 3600000, searches: 0, pictures: 0, costUsd: '330.42' }
const EXAMPLE: z.input<typeof Bill> = {
  month: '2026-12', months: ['2026-12', '2026-11'], countedFrom: '2026-11-04', currency: 'USD',
  accounts: [{
    connection: 'claude', kind: 'anthropic', at: 'api.anthropic.com', isShared: true, timeZone: 'UTC', isOver: true,
    total: A_MODEL, models: [{ model: 'made-up-main', ...A_MODEL }], days: [{ day: '2026-12-01', ...A_MODEL }],
  }],
}

export const billRoutes = [
  route({
    id: 'costs.by_account',
    method: 'GET',
    path: '/api/v1/areas/:area/costs/by-account',
    who: WHO,
    summary: 'What the models of the area cost in a month by the connection whose account pays for them, to lay it beside the bill of their maker: in the days of that bill, by the kinds of tokens that stand on it, and with everything that the area asked, also beside its runs. As JSON, or as a CSV file with a line for each model and day.',
    query: z.object({
      /** `2026-12`. Without it, the one that runs, in UTC. */
      month: Month.optional(),
      format: z.enum(['json', 'csv']).default('json'),
      /** Of a file for people: headings in this language. Without it, the file is for programs: names of columns that never change, a comma and a point. */
      language: z.enum(CSV_LANGUAGES).optional(),
      /** What the spreadsheet of the person takes. Without it, `semicolon` for `de` and `comma` for everything else. */
      separator: z.enum(CSV_SEPARATORS).optional(),
    }),
    answer: {
      own: `The sums. With \`format=csv\` a file with these columns: ${BILL_COLUMNS.join(', ')}`, type: 'text/csv',
      json: { 200: Bill },
    },
    example: { answer: EXAMPLE },
    async handle({ runtime, area, query }) {
      const { store, clock, areaSettings } = runtime
      // another copy of the Runtime may have changed them a moment ago
      await areaSettings.look()
      const now = clock.now()
      const thisMonth = monthOf(dayOfBill('', now))
      const month = query.month ?? thisMonth
      if (month > thisMonth) throw new HttpError('bad_request', `The month ${month} has not begun.`, { fields: [{ field: 'month', message: 'has not begun' }] })
      const { countedFrom, lines } = await store.inArea(area, (tx) => costsByAccount(tx, daysOfMonth(month, dayOfBill('', now))), 'costs.by_account')
      if (query.format === 'csv') {
        return new Response(inPieces(billCsv(lines, query.language ?? null, query.separator)), {
          headers: { 'content-type': 'text/csv; charset=utf-8; header=present', 'content-disposition': `attachment; filename="bill-${area}-${month}.csv"` },
        })
      }
      const connections = areaSettings.of(area, 'modelConnections')
      const months: string[] = []
      if (countedFrom !== null) for (let one = thisMonth; one >= monthOf(countedFrom); one = monthsAfter(one, -1)) months.push(one)
      return Response.json(Bill.parse({
        month, months, countedFrom, currency: 'USD',
        accounts: groupedBy(lines, ({ connection, kind }) => JSON.stringify([connection, kind])).map(([, its]) => {
          const { connection, kind } = its[0]!
          const one = Object.hasOwn(connections, connection) ? connections[connection]! : null
          // another one can have its name by now
          const there = one !== null && one.kind === kind && one.kind !== 'on-this-machine' ? one : null
          return {
            connection, kind, at: there && placeOf(there), isShared: there !== null && isShared(runtime, area, connection), timeZone: zoneOfBill(kind), isOver: month < monthOf(dayOfBill(kind, now)),
            total: shown(its),
            models: groupedBy(its, ({ model }) => model).map(([model, of]) => ({ model, ...shown(of) })).toSorted((a, b) => Number(b.costUsd) - Number(a.costUsd) || b.calls - a.calls),
            days: groupedBy(its, ({ day }) => day).map(([day, of]) => ({ day, ...shown(of) })).toSorted((a, b) => (a.day < b.day ? -1 : 1)),
          }
        }),
      } satisfies z.input<typeof Bill>))
    },
  }),
]
