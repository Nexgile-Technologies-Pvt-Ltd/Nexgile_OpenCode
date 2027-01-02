/**
 * Asks the databases of several sources for the checks of a business map (`checkMap` of `@nexgile/agent-ontology/checks`, docs/agents/map-checks.md): each over the connection that somebody opened for
 * the check, and never one over another. Here nobody is a person with rights: a check goes over every row that its account sees, as the known answer of a number does.
 */
import { type AskSeveral, NotHeard, type TableThere } from '@nexgile/agent-ontology/checks'
import { NoNumber } from '@nexgile/agent-ontology/numbers'
import { type KeyEngine, type QuestionTable, type WrittenQuestion, writeQuestion } from '@nexgile/agent-ontology/questions'
import { type CheckedQuestion, everyTableOf } from '@nexgile/agent-spec/asked'
import type { Row } from '../join/index.ts'
import { asking } from '../numbers/index.ts'
import { type PlanPart, planQuestion } from '../plan/index.ts'
import { ANY_CAPITALS, inPortions, runPlan, type Source } from '../run/index.ts'

/** SQL Server takes no more than 2,100 values in one question. */
const MOST_KEYS = 2_000
/** So many rows come at once, so that no program has to hold a table. Each time the source adds up its groups anew, so they are not few: the turnover of each customer in each month is soon 300,000. */
const LINES = 200_000
/** Every row counts here, so no condition asks who it is. But nobody puts rows together without a name. */
const CHECK = { id: 'check-of-the-map', email: null }
/** These say that the map asks for something that cannot be. All others end when there are fewer rows, or more time. */
const WRONG = new Set<string>(['not_possible', 'broken_table'])

export const askSeveral: AskSeveral = ({ map, tables, today, signal }) => {
  const byId = new Map(tables.map((one) => [one.asked.id, one]))
  const byConnection = new Map<string, TableThere>(tables.map((one) => [one.asked.connection, one]))
  const rowsOf = (id: string): number | null => byId.get(id)?.table.rows.count ?? null

  const source: Source = {
    mostKeys: () => MOST_KEYS,
    anyCapitals: (connection) => ANY_CAPITALS.has(byConnection.get(connection)!.engine),
    ask: (part, among) => inPortions(part, LINES, async (asks, portion) => {
      let written: WrittenQuestion
      const { engine, lines } = byConnection.get(part.connection)!
      const answer = await lines((sql) => (written = writeQuestion(sql, asks, tablesOf(part, asks), { today, person: CHECK, ...(among && { among: { ...among, engine: engine as KeyEngine } }), ...(portion && { portion }) })))
      if (!answer.ok) throw new NotHeard(part.connection, answer.why)
      const most = portion?.lines ?? asks.limit
      return { written: written!, cells: answer.value.slice(0, most), isCut: answer.value.length > most }
    }),
  }
  const tablesOf = (part: PlanPart, asks: CheckedQuestion): Map<string, QuestionTable> => new Map(everyTableOf(asks).map(({ as, id }) => {
    const { fields, zone } = part.tables.find((one) => one.id === id)!
    const { table, clock } = byId.get(id)!
    return [as, { alias: as, fields, table, clocks: { from: clock, to: zone ?? 'UTC' }, seen: null }]
  }))

  return asking({
    map, tables: tables.map(({ asked }) => asked), today,
    async run(question, over, fits) {
      const made = planQuestion({ question, tables: over, rowsOf, ...(fits && { fits }) })
      if (!made.ok) throw new NoNumber(made.message, made.why === 'too_many_rows' ? 'too_much' : 'not_possible')
      const { plan } = made
      // what a person was told has the pairs in it, and here nobody compares two lists
      const [match] = plan.pairs ?? []
      if (match) throw new NoNumber(`It needs the match "${match.title}", and this check compares no two lists. Ask an agent for it, and hold its answer against the known one.`, 'too_much')
      if (plan.last !== null) {
        const found = await runPlan(plan, source, { asker: CHECK, signal })
        if (!found.ok) throw new NoNumber(found.message, WRONG.has(found.why) ? 'not_possible' : 'too_much')
        return found.answer
      }
      const rows: Row[] = []
      for await (const piece of source.ask(plan.parts[0]!, null, signal)) { rows.push(...piece); if (rows.length > question.limit) break }
      return { rows: rows.slice(0, question.limit), more: rows.length > question.limit }
    },
  })
}
