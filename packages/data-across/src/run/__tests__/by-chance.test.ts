/** Questions by chance over three sources: each answer is held against one database that has all tables. */
import { describe, expect, test } from 'bun:test'
import { askableOf, checkQuestion, type CheckedQuestion } from '@nexgile/agent-spec/asked'
import { askThree, inOneDatabase, THREE_ACROSS, THREE_MAP, THREE_MOVED_MAP, THREE_OBJECTS, THREE_TODAY, threeSources, withMoves } from '../../../bench/index.ts'
import { putTogether, type TogetherAnswer } from '../../join/index.ts'
import { type Plan, planQuestion } from '../../plan/index.ts'
import { runPlan } from '../index.ts'
import { MadeUpSources } from './made-up-sources.ts'

const QUESTIONS = Number(process.env.QUESTIONS_BY_CHANCE ?? 300)
/** As many answers fit into one of the closed process. */
const AT_ONCE = 300
const asker = { id: 'u-1', email: 'mia@acme.test' }

describe('a question over two and three sources', () => {
  for (const [role, seed, isMoved] of [['boss', 1, false], ['sales', 2, false], ['boss', 3, true], ['sales', 4, true]] as const) {
    test(`has the answer of one database that holds all tables (${role}${isMoved ? ', and numbers that changed' : ''})`, async () => {
      const askable = askableOf(isMoved ? THREE_MOVED_MAP : THREE_MAP, THREE_OBJECTS, () => true, [role], THREE_ACROSS)
      const rows = isMoved ? withMoves(threeSources(seed), seed) : threeSources(seed)
      const sources = await MadeUpSources.with(askable.tables.filter(({ thing }) => !thing).map(({ id, fields }) => ({ id, fields, rows: rows[id]! })))
      const found: Array<{ text: string; question: CheckedQuestion; plan: Plan }> = []
      const refused: string[] = []
      const counts = (id: string): number | null => rows[id]?.length ?? null
      for (let at = 0; found.length < QUESTIONS / 2; at++) {
        const text = askThree(seed * 1_000_000 + at)
        const checked = checkQuestion(text, askable, { today: THREE_TODAY, limit: 2_000 })
        if (!checked.ok) continue
        const made = planQuestion({ question: checked.question, tables: askable.tables, rowsOf: at % 3 === 0 ? () => null : counts, canChoose: () => at % 4 !== 0, isOnce: () => at % 5 === 0, limits: at % 3 === 1 ? { keys: 10 } : {} })
        if (!made.ok) refused.push(`${text}\n${made.message}`)
        else if (made.plan.last !== null) found.push({ text, question: checked.question, plan: made.plan })
      }
      const answers: TogetherAnswer[] = []
      for (let from = 0; from < found.length; from += AT_ONCE) {
        const right = await putTogether(inOneDatabase(found.slice(from, from + AT_ONCE).map(({ question }) => question), askable.tables, rows, role))
        if (!right.ok) throw new Error(right.message)
        answers.push(...right.answers)
      }
      const wrong: string[] = []
      let next = 0
      const work = async (): Promise<void> => {
        for (let at = next++; at < found.length; at = next++) {
          const { text, question, plan } = found[at]!
          // every other one from sources that give few rows for one question
          const answer = await runPlan(plan, at % 2 === 0 ? sources.source() : sources.inPortions(at % 4 === 1 ? 3 : 12), { asker }).catch((error: unknown) => ({ ok: false as const, why: 'thrown', message: String(error) }))
          const sorted = (lines: ReadonlyArray<ReadonlyArray<string | null>>): string[] => { const all = lines.map((line) => JSON.stringify(line)); return question.order.length > 0 ? all : all.sort() }
          const wanted = sorted(answers[at]!.rows)
          const got = answer.ok ? sorted(answer.answer.rows) : [answer.why, answer.message]
          // of a list without an order that is longer than what may come back, each choice of lines is right
          const isOpen = answers[at]!.more && question.order.length === 0
          if ((isOpen ? got.length !== wanted.length : JSON.stringify(got) !== JSON.stringify(wanted)) || (answer.ok && answer.answer.more !== answers[at]!.more)) wrong.push(`${text}\n  got ${got.slice(0, 4).join(' ')} (${got.length})\n  not ${wanted.slice(0, 4).join(' ')} (${wanted.length})`)
        }
      }
      await Promise.all(Array.from({ length: 4 }, work))
      console.log(role, found.length, 'refused', refused.length, 'wrong', wrong.length, 'empty', answers.filter(({ rows }) => rows.length === 0).length, 'statements', sources.asked.length)
      for (const one of refused.slice(0, 5)) console.log(one)
      for (const one of wrong.slice(0, 12)) console.log(one)
      expect(wrong).toEqual([])
    }, Math.max(300_000, QUESTIONS * 400))
  }
})
