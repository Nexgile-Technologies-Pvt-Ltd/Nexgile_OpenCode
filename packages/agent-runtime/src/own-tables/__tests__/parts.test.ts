/** The parts of a question over several sources (#2459), when a source is files of a package: worked out row by row, and held against one database that has all tables. */
import { expect, test } from 'bun:test'
import { askableOf, checkQuestion, type CheckedQuestion } from '@nexgile/agent-spec/asked'
import { askThree, inOneDatabase, THREE_ACROSS, THREE_MAP, THREE_MOVED_MAP, THREE_OBJECTS, THREE_TODAY, threeSources, withMoves } from '@nexgile/data-across/bench'
import { putTogether } from '@nexgile/data-across/join'
import { type Plan, planQuestion } from '@nexgile/data-across/plan'
import { runPlan, type Source } from '@nexgile/data-across/run'
import { type AnswerTable, answerOf } from '../answer.ts'

const QUESTIONS = 60
/** As the reader of files gives it: a time has its zone, and yes is no text. */
const valueOf = (field: { type: string; format?: string }, text: string | null): string | boolean | null =>
  text === null ? null : field.type === 'boolean' ? text === 'true' : field.format === 'date-time' ? `${text.replace(' ', 'T')}Z` : text
const MIA = { id: 'u-7', email: 'mia@acme.test' }

const WORLDS = [
  { role: 'boss', map: THREE_MAP, rows: threeSources(5, 80), says: 'boss' },
  { role: 'sales', map: THREE_MAP, rows: threeSources(5, 80), says: 'sales' },
  { role: 'boss', map: THREE_MOVED_MAP, rows: withMoves(threeSources(5, 80), 5), says: 'boss, rows with a new number' },
]
for (const { role, map, rows, says } of WORLDS) {
  test(`what each file gives as a part comes together as one database says it (${says})`, async () => {
    const askable = askableOf(map, THREE_OBJECTS, () => true, [role], THREE_ACROSS)
    const found: Array<{ text: string; question: CheckedQuestion; plan: Plan }> = []
    for (let seed = role === 'boss' ? 1_000_000 : 2_000_000; found.length < QUESTIONS; seed++) {
      const text = askThree(seed)
      const checked = checkQuestion(text, askable, { today: THREE_TODAY, limit: 2_000 })
      const made = checked.ok ? planQuestion({ question: checked.question, tables: askable.tables, rowsOf: seed % 3 === 0 ? () => null : (id) => rows[id]!.length, isOnce: () => seed % 2 === 0 }) : null
      if (checked.ok && made?.ok && made.plan.last !== null) found.push({ text, question: checked.question, plan: made.plan })
    }
    let withKeys = 0
    const source: Source = {
      mostKeys: () => 20,
      async *ask({ asks, tables }, among) {
        if (among) withKeys++
        const own = new Map(tables.map(({ id, fields, zone, seen }): [string, AnswerTable] => {
          const names = Object.entries(fields)
          return [id, { fields, zone: zone ?? 'UTC', seen: seen.where, rows: rows[id]!.map((row) => Object.fromEntries(names.map(([name, field], at) => [name, valueOf(field, row[at] ?? null)]))) }]
        }))
        yield answerOf(asks, (id) => own.get(id)!, { today: asks.today, person: MIA }, among)
      },
    }
    const right = await putTogether(inOneDatabase(found.map(({ question }) => question), askable.tables, rows, role))
    if (!right.ok) throw new Error(right.message)
    const wrong: unknown[] = []
    for (const [at, { text, question, plan }] of found.entries()) {
      const sorted = (lines: ReadonlyArray<ReadonlyArray<string | null>>): string[] => { const all = lines.map((line) => JSON.stringify(line)); return question.order.length > 0 ? all : all.sort() }
      const wanted = sorted(right.answers[at]!.rows)
      const answer = await runPlan(plan, source, { asker: MIA })
      const got = answer.ok ? sorted(answer.answer.rows) : [answer.why, answer.message]
      if (right.answers[at]!.more && question.order.length === 0 ? got.length !== wanted.length : JSON.stringify(got) !== JSON.stringify(wanted)) wrong.push({ text, got: got.slice(0, 3), wanted: wanted.slice(0, 3), lines: [got.length, wanted.length] })
    }
    expect(wrong.slice(0, 4)).toEqual([])
    expect(wrong).toHaveLength(0)
    expect(withKeys).toBeGreaterThan(20)
  }, 120_000)
}
