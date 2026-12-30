/**
 * What the models that judge are going to cost, worked out from the words before a test runs (QUA-1). What a judge reads is nearly all known
 * then: its question, the input of the test, the instructions of the agent and the known answer. How long the answers will be is a guess, so
 * whoever has the costs of the last time takes those: `withLast` of `@nexgile/agent-spec/judges`.
 */
import { CHARACTERS_OF_TOKEN, type ExpectedJudge, LENGTHS_OF_WORK, type ModelJudge, OF_WORK_SEEN, plannedJudges, seenText, seesWork, TOKENS_SAID, USUAL_LENGTHS } from '@nexgile/agent-spec/judges'
import { agentsAtWork } from '@nexgile/agent-spec/one-agent'
import { type AgentPackage, type PackageTest, testedBy } from '@nexgile/agent-spec/schema'
import type { WorkKind } from '@nexgile/agent-spec/work-kinds'
import type { Json } from '../contracts/index.ts'
import { costOf, type ModelPrices } from '../models/prices.ts'
import { holdForJudge } from './by-sentences.ts'
import { toldTo } from './judges.ts'
import { INSTRUCTIONS, textFor } from './rate.ts'

/** What the model of a role costs, and whether it thinks before it answers. Null: nobody knows its price. */
export type JudgingPrices = (role: string) => Promise<{ prices: ModelPrices; thinks: boolean } | null>

/** A letter of 150 words in ten sentences, when no known answer says how long one is. */
const ANSWER = `Xxxxx${' xxxxx'.repeat(13)} xxxx. `.repeat(10)
/** What the tools of an agent say, together. */
const SOURCES = [{ source: 'what the agent has read', text: 'x'.repeat(4_000) }]

const average = (numbers: readonly number[]): number => numbers.reduce((sum, one) => sum + one, 0) / numbers.length

/** `work`: which real work it looks at. Left out: the tests themselves. */
export async function judgingCost(pkg: AgentPackage, tests: readonly PackageTest[], pricesOf: JudgingPrices, work: WorkKind = 'run'): Promise<ExpectedJudge[]> {
  const byId = new Map(tests.map((test) => [test.id, test]))
  return await Promise.all(
    plannedJudges(pkg, tests).map(async ({ judge, tests: ids }): Promise<ExpectedJudge> => {
      const known = await pricesOf(judge.role)
      const lengths = await Promise.all(ids.map((id) => lengthFor(pkg, byId.get(id)!, judge, work)))
      const costs = known && lengths.map((length) => Number(costOf(known.prices, { input: Math.ceil(length / CHARACTERS_OF_TOKEN), output: known.thinks ? TOKENS_SAID.afterThinking : TOKENS_SAID.atOnce, cacheRead: 0, cacheWrite: 0, estimated: true })))
      return { judge: judge.id, title: judge.title, answers: ids.length, each: costs && average(costs) * judge.judges }
    }),
  )
}

/** The characters that one judge reads about one test. */
async function lengthFor(pkg: AgentPackage, test: PackageTest, judge: ModelJudge, work: WorkKind): Promise<number> {
  const lengths = { ...USUAL_LENGTHS, ...LENGTHS_OF_WORK[work] }
  const known = test.expect.judges?.find((one) => one.judge === judge.id)?.known ?? null
  const { kind, id } = testedBy(test)
  const agents = kind === 'agent' ? [id] : agentsAtWork(pkg, id)
  const toRate = { judge, answer: known ?? (work === 'call' ? '' : ANSWER), input: test.input as Json, told: judge.sees.includes('instructions') ? toldTo(pkg, agents) : null, read: judge.sees.includes('sources') ? SOURCES : null, known, ...(seesWork(judge.sees) && { seen: OF_WORK_SEEN.filter((what) => judge.sees.includes(what)).map((what) => seenText(what, 'x'.repeat(lengths[what]))) }) }
  if (!judge.bySentences) return INSTRUCTIONS.length + textFor(toRate).length
  // the questions about its sentences are made as for a model, and nobody answers them
  let length = 0
  await holdForJudge({ ...toRate, writers: new Set() }, async (_nth, { instructions, text }) => {
    length += instructions.length + text.length
    return { problem: 'counted' }
  })
  return length
}
