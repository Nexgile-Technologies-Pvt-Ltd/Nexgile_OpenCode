/**
 * What the models that judge are going to cost, worked out from the words before a test runs (QUA-1). What a judge reads is nearly all known
 * then: its question, the input of the test, the instructions of the agent and the known answer. How long the answers will be is a guess, so
 * whoever has the costs of the last time takes those: `withLast` of `@nexgile/agent-spec/judges`.
 */
import { type ExpectedJudge, type ModelJudge, OF_WORK_SEEN, plannedJudges, type SeenOfWork, seenText, seesWork } from '@nexgile/agent-spec/judges'
import { agentsAtWork } from '@nexgile/agent-spec/one-agent'
import { type AgentPackage, type PackageTest, testedBy } from '@nexgile/agent-spec/schema'
import type { Json } from '../contracts/index.ts'
import { costOf, type ModelPrices } from '../models/prices.ts'
import { holdForJudge } from './by-sentences.ts'
import { toldTo } from './judges.ts'
import { INSTRUCTIONS, textFor } from './rate.ts'

/** What the model of a role costs, and whether it thinks before it answers. Null: nobody knows its price. */
export type JudgingPrices = (role: string) => Promise<{ prices: ModelPrices; thinks: boolean } | null>

/** About so many characters are one token, in the languages with letters. */
const TOKEN = 4
/** A letter of 150 words in ten sentences, when no known answer says how long one is. */
const ANSWER = `Xxxxx${' xxxxx'.repeat(13)} xxxx. `.repeat(10)
/** What the tools of an agent say, together. */
const SOURCES = [{ source: 'what the agent has read', text: 'x'.repeat(4_000) }]
/** What the record of a usual run says for a judge that looks at the work: a few calls with their results, and a short conversation. */
const SEEN: Readonly<Record<SeenOfWork, number>> = { calls: 5_000, searches: 4_000, talk: 1_200, facts: 3_000 }
/** The reason and the result. A model that thinks writes that down before. */
const SAYS = { atOnce: 100, afterThinking: 600 }

const average = (numbers: readonly number[]): number => numbers.reduce((sum, one) => sum + one, 0) / numbers.length

export async function judgingCost(pkg: AgentPackage, tests: readonly PackageTest[], pricesOf: JudgingPrices): Promise<ExpectedJudge[]> {
  const byId = new Map(tests.map((test) => [test.id, test]))
  return await Promise.all(
    plannedJudges(pkg, tests).map(async ({ judge, tests: ids }): Promise<ExpectedJudge> => {
      const known = await pricesOf(judge.role)
      const lengths = await Promise.all(ids.map((id) => lengthFor(pkg, byId.get(id)!, judge)))
      const costs = known && lengths.map((length) => Number(costOf(known.prices, { input: Math.ceil(length / TOKEN), output: known.thinks ? SAYS.afterThinking : SAYS.atOnce, cacheRead: 0, cacheWrite: 0, estimated: true })))
      return { judge: judge.id, title: judge.title, answers: ids.length, each: costs && average(costs) * judge.judges }
    }),
  )
}

/** The characters that one judge reads about one test. */
async function lengthFor(pkg: AgentPackage, test: PackageTest, judge: ModelJudge): Promise<number> {
  const known = test.expect.judges?.find((one) => one.judge === judge.id)?.known ?? null
  const { kind, id } = testedBy(test)
  const agents = kind === 'agent' ? [id] : agentsAtWork(pkg, id)
  const toRate = { judge, answer: known ?? ANSWER, input: test.input as Json, told: judge.sees.includes('instructions') ? toldTo(pkg, agents) : null, read: judge.sees.includes('sources') ? SOURCES : null, known, ...(seesWork(judge.sees) && { seen: OF_WORK_SEEN.filter((what) => judge.sees.includes(what)).map((what) => seenText(what, 'x'.repeat(SEEN[what]))) }) }
  if (!judge.bySentences) return INSTRUCTIONS.length + textFor(toRate).length
  // the questions about its sentences are made as for a model, and nobody answers them
  let length = 0
  await holdForJudge({ ...toRate, writers: new Set() }, async (_nth, { instructions, text }) => {
    length += instructions.length + text.length
    return { problem: 'counted' }
  })
  return length
}
