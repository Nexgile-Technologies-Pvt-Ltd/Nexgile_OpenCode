/** Questions by chance over three sources: each answer is held against one database that has all tables. */
import { describe, expect, test } from 'bun:test'
import { askableOf, checkQuestion, type CheckedQuestion } from '@nexgile/agent-spec/asked'
import { answersOfOne, askThree, NAMING_ACROSS, NAMING_OBJECTS, namingMap, oddQuestion, pairedMap, pairsByChance, pairsSeen, THREE_ACROSS, THREE_MAP, THREE_MOVED_MAP, THREE_OBJECTS, THREE_TODAY, threeSources, withMoves, withOddValues } from '../../../bench/index.ts'
import { type Row, type TogetherAnswer } from '../../join/index.ts'
import { type Plan, planQuestion } from '../../plan/index.ts'
import { runPlan } from '../index.ts'
import { MadeUpSources } from './made-up-sources.ts'

const QUESTIONS = Number(process.env.QUESTIONS_BY_CHANCE ?? 300)
/** As many answers fit into one of the closed process. */
const AT_ONCE = 300
const WHAT = { plain: 'each has its number', odd: 'strange values', days: 'strange days', wide: 'wide numbers', moved: 'numbers that changed', erp: 'a match knows partners, by the number of the ERP', crm: 'a match knows partners, whose number is no key', only: 'nothing but a match', names: 'a thing names a record of another thing', names_beside: 'a part that does not lead names it' } as const
const asker = { id: 'u-1', email: 'mia@acme.test' }

describe('a question over two and three sources', () => {
  for (const [role, seed, kind, size] of [['boss', 1, 'plain'], ['sales', 2, 'plain'], ['boss', 3, 'moved'], ['sales', 4, 'moved'], ['boss', 5, 'erp'], ['sales', 6, 'crm'], ['boss', 7, 'crm'], ['boss', 8, 'only'], ['sales', 9, 'only'], ['boss', 10, 'names'], ['sales', 11, 'names_beside'],
    ['boss', 12, 'moved', 'large'], ['sales', 13, 'moved', 'large'], ['boss', 14, 'erp', 'large'], ['sales', 15, 'crm', 'large'], ['boss', 16, 'odd'], ['sales', 17, 'odd'], ['boss', 18, 'days'], ['sales', 19, 'days'], ['boss', 20, 'wide'], ['sales', 21, 'wide']] as const) {
    test(`has the answer of one database that holds all tables (${role}: ${WHAT[kind]}${size ? ', and the source of a large table says first which ones fit' : ''})`, async () => {
      const names = kind === 'names' ? namingMap('crm') : kind === 'names_beside' ? namingMap('support') : null
      const paired = kind === 'plain' || kind === 'odd' || kind === 'days' || kind === 'wide' || kind === 'moved' || names ? null : pairedMap(kind === 'crm' ? 'crm' : 'erp', kind === 'only')
      const askable = askableOf(names ?? paired?.map ?? (kind === 'moved' ? THREE_MOVED_MAP : THREE_MAP), names ? NAMING_OBJECTS : THREE_OBJECTS, () => true, [role], names ? NAMING_ACROSS : THREE_ACROSS)
      const made = kind === 'plain' ? threeSources(seed) : kind === 'odd' || kind === 'days' || kind === 'wide' ? withOddValues(threeSources(seed), seed, { kind: kind === 'odd' ? 'all' : kind }) : withMoves(threeSources(seed), seed)
      const rows: Record<string, Row[]> = { ...made, person: made.contact! }
      const pairs = paired ? pairsSeen(pairsByChance(rows, paired.matches, seed), paired.matches, askable.tables, rows, role) : {}
      const sources = await MadeUpSources.with(askable.tables.filter(({ thing }) => !thing).map(({ id, fields }) => ({ id, fields, rows: rows[id]! })))
      const found: Array<{ text: string; question: CheckedQuestion; plan: Plan }> = []
      const refused: string[] = []
      const counts = (id: string): number | null => rows[id]?.length ?? null
      // a planner who believes that there are millions asks first which ones fit
      const many = (id: string): number | null => (rows[id] ? rows[id].length * 40_000 : null)
      // the same program works out all of them, so what came later has fewer
      const most = QUESTIONS / (!size && (kind === 'plain' || kind === 'moved') ? 2 : 6)
      for (let at = 0; found.length < most; at++) {
        const plain = askThree(seed * 1_000_000 + at)
        const text = kind === 'odd' ? oddQuestion(plain) : kind === 'days' ? oddQuestion(plain, kind) : plain
        const checked = checkQuestion(text, askable, { today: THREE_TODAY, limit: 2_000 })
        if (!checked.ok) continue
        const made = planQuestion({ question: checked.question, tables: askable.tables, rowsOf: at % 3 === 0 ? () => null : at % 6 === 2 ? many : counts, canChoose: () => at % 4 !== 0, isOnce: () => !names && at % 5 === 0, limits: at % 3 === 1 ? { keys: 10 } : {}, ...(at % 2 === 0 && { partners: { extraParts: at % 7 } }) })
        if (!made.ok) refused.push(`${text}\n${made.message}`)
        else if (made.plan.last !== null && (!size || made.plan.parts.some(({ isForKeys }) => isForKeys))) found.push({ text, question: checked.question, plan: made.plan })
      }
      // null: with more digits than can be kept exactly, and only among wide numbers
      const answers: Array<TogetherAnswer | null> = []
      for (let from = 0; from < found.length; from += AT_ONCE) answers.push(...await answersOfOne(found.slice(from, from + AT_ONCE).map(({ question }) => question), askable.tables, rows, role, [], pairs))
      expect(answers.filter((one) => one === null).length).toBeLessThan(kind === 'wide' ? found.length / 2 : 1)
      const wrong: string[] = []
      let next = 0
      const work = async (): Promise<void> => {
        for (let at = next++; at < found.length; at = next++) {
          const { text, question, plan } = found[at]!
          // every other one from sources that give few rows for one question
          const answer = await runPlan(plan, at % 2 === 0 ? sources.source() : sources.inPortions(at % 4 === 1 ? 3 : 12), { asker, pairs: async (match) => ({ pairs: pairs[match]! }) }).catch((error: unknown) => ({ ok: false as const, why: 'thrown', message: String(error) }))
          const one = answers[at]!
          if (one === null) { if (!answer.ok && !answer.message.includes('more digits than')) wrong.push(`${text}\n  ${answer.message}`); continue }
          const sorted = (lines: ReadonlyArray<ReadonlyArray<string | null>>): string[] => { const all = lines.map((line) => JSON.stringify(line)); return question.order.length > 0 ? all : all.sort() }
          const wanted = sorted(one.rows)
          const got = answer.ok ? sorted(answer.answer.rows) : [answer.why, answer.message]
          // of a list without an order that is longer than what may come back, each choice of lines is right
          if (answer.ok && answer.partners.some(({ notCounted }) => notCounted === 'failed')) wrong.push(`${text}\n  nobody could count who has no partner`)
          const isOpen = one.more && question.order.length === 0
          if ((isOpen ? got.length !== wanted.length : JSON.stringify(got) !== JSON.stringify(wanted)) || (answer.ok && answer.answer.more !== one.more)) wrong.push(`${text}\n  got ${got.slice(0, 4).join(' ')} (${got.length})\n  not ${wanted.slice(0, 4).join(' ')} (${wanted.length})`)
        }
      }
      await Promise.all(Array.from({ length: 4 }, work))
      console.log(role, kind, found.length, 'with pairs', found.filter(({ plan }) => plan.pairs).length, 'with keys first', found.filter(({ plan }) => plan.parts.some(({ isForKeys }) => isForKeys)).length, 'refused', refused.length, 'wrong', wrong.length, 'empty', answers.filter((one) => one?.rows.length === 0).length, 'too many digits', answers.filter((one) => one === null).length, 'statements', sources.asked.length)
      for (const one of refused.slice(0, 5)) console.log(one)
      for (const one of wrong.slice(0, 12)) console.log(one)
      expect(wrong).toEqual([])
    }, Math.max(300_000, QUESTIONS * 400))
  }
})
