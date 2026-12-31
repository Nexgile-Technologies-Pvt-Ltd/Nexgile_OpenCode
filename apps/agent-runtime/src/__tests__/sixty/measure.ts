/**
 * Asks the sixty questions of `figure-questions.ts`, and ten that nothing in the tables answers, in conversations with the whole program (DAT-5). It says which
 * answers are right by lines that were counted without the program. A test gives a made-up model, and `real-models.ts` one of a vendor.
 */
import { FIGURE_QUESTIONS, type FigureLine, type FigureQuestion, type FigureRole, isRight, isSaid, NO_ANSWERS, SALES_PEOPLE, seenBy } from '@nexgile/agent-runtime/testing'
import type { Program } from '../../program.ts'
import { asker, type Figures } from '../figures-world.ts'
import type { Talker } from '../helpdesk.ts'

export interface FigureOutcome {
  asks: string
  hasAnswer: boolean
  isRight: boolean
  /** The lines that the person saw, and those that are right. Null: no table stood under the answer. */
  lines: FigureLine[] | null
  right: FigureLine[]
  /** What the agent wrote, or why there is nothing. */
  said: string
  /** How often it asked, and how often it was told to put it right. */
  queries: number
  refused: number
  /** Until the answer was there. */
  tookMs: number
  tokens: number
  costUsd: number
}

const ROLES: readonly FigureRole[] = ['finance-lead', 'sales-de', 'sales-at', 'sales-person', 'care']
const SAYS_NO = /cannot answer|can(?:no|')t be answered|do(?:es)? not (?:hold|contain|have)|nicht beantworten/i

export async function measureFigures(program: () => Program, world: Pick<Figures, 'rows'>, { patienceMs = 20_000, say = () => {} }: { patienceMs?: number; say?(outcome: FigureOutcome): void } = {}): Promise<FigureOutcome[]> {
  const people = new Map<FigureRole, Talker>()
  for (const role of ROLES) people.set(role, await asker(program, role, [role], role === 'sales-person' ? { email: SALES_PEOPLE[0] } : {}))
  const outcomes: FigureOutcome[] = []
  let before: Awaited<ReturnType<Talker['begin']>> | null = null
  for (const { asks, who = 'finance-lead', right, orRight = () => [], follows } of [...FIGURE_QUESTIONS, ...NO_ANSWERS.map((one): Pick<FigureQuestion, 'asks' | 'who' | 'right' | 'orRight' | 'follows'> => ({ ...one, right: () => [] }))]) {
    const person = people.get(who)!
    const began = performance.now()
    const talk: Awaited<ReturnType<Talker['begin']>> = follows && before ? await person.send(before, asks) : await person.begin(asks)
    before = talk
    const answer = await person.answer(talk, undefined, patienceMs)
    const tookMs = performance.now() - began
    const tools = answer.parts.filter(({ kind }: { kind: string }) => kind === 'tool')
    const table = tools.findLast(({ ofTables }: { ofTables: boolean }) => ofTables)
    const view = table && (await person.ask('GET', `/conversations/${talk.conversation}/tools/${table.id}`)).body
    const lines: FigureLine[] | null = view?.data?.rows ?? null
    const said: string = answer.parts.find(({ kind }: { kind: string }) => kind === 'text')?.text ?? answer.problem?.message ?? answer.state
    const hasAnswer = outcomes.length < FIGURE_QUESTIONS.length
    const wanted = right(seenBy(world.rows, who))
    const outcome: FigureOutcome = {
      asks, hasAnswer, lines, right: wanted, said, tookMs, isRight: hasAnswer ? lines !== null && [wanted, ...orRight(seenBy(world.rows, who))].some((one) => isRight(lines, one) || isSaid(said, lines, one)) : lines === null && SAYS_NO.test(said),
      queries: tools.length, refused: tools.filter(({ state }: { state: string }) => state === 'not_done').length, tokens: answer.tokens, costUsd: Number(answer.costUsd ?? 0),
    }
    outcomes.push(outcome)
    say(outcome)
  }
  return outcomes
}

/** A table for a person. */
export function tableOfFigures(outcomes: readonly FigureOutcome[]): string {
  const sum = (of: readonly FigureOutcome[], value: (one: FigureOutcome) => number): number => of.reduce((all, one) => all + value(one), 0)
  const row = (name: string, of: readonly FigureOutcome[]): string => {
    const times = of.map(({ tookMs }) => tookMs).sort((a, b) => a - b)
    return `| ${name} | ${of.length} | ${of.filter((one) => one.isRight).length} | ${sum(of, ({ queries }) => queries)} | ${sum(of, ({ refused }) => refused)} | ${Math.round(times[Math.floor(times.length / 2)] ?? 0)} | ${sum(of, ({ tokens }) => tokens)} | ${sum(of, ({ costUsd }) => costUsd).toFixed(4)} |`
  }
  return ['| Questions | Asked | Right | Queries | Put right | Milliseconds (half of them) | Tokens | US dollars |', '| --- | --- | --- | --- | --- | --- | --- | --- |', row('With an answer', outcomes.filter(({ hasAnswer }) => hasAnswer)), row('Without an answer', outcomes.filter(({ hasAnswer }) => !hasAnswer))].join('\n')
}
