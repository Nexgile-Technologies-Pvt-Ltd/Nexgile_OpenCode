/**
 * What a round is going to cost, worked out before its first message (QUA-4). How long people and agents write is a guess, so whoever has the
 * costs of an earlier round of the same agent takes those. The limit of the round holds in any case.
 */
import { JUDGE_ROLE, judgementsOf, judgeOf, type ModelJudge, OF_WORK_SEEN, seenText } from '@nexgile/agent-spec/judges'
import { agentsAtWork } from '@nexgile/agent-spec/one-agent'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { PlannedTalk } from '@nexgile/agent-spec/simulate'
import { toldTo } from '../evals/judges.ts'
import type { JudgingPrices } from '../evals/judging-cost.ts'
import { INSTRUCTIONS, textFor } from '../evals/rate.ts'
import { AGENT_IN_TALK, type JudgedMessage } from '../evals/types.ts'
import { costOf } from '../models/prices.ts'
import { userInstructions } from './user.ts'

/** About so many characters are one token, in the languages with letters. */
const TOKEN = 4
/** Most people have it, or go, after so many messages: some at once, few after more than five. */
const TURNS = 3
/**
 * Characters of a message, of an answer, of one tool with its description, of the frame around every question of an agent, of what the agent has read in a whole conversation, and of what a judge
 * says. Measured with the example `helpdesk`, those of messages, answers and judges in 40 conversations with real models.
 */
const LENGTH = { message: 170, answer: 350, tool: 450, frame: 3_000, read: 1_500, verdict: 250 }
/** Tokens that a model writes beside that, when it thinks before. */
const THINKS = 400

/** In US dollars. `noPriceOf`: the roles whose models have no price that somebody knows. */
export async function expectedCost(pkg: AgentPackage, talks: readonly PlannedTalk[], turns: number, userRole: string, pricesOf: JudgingPrices): Promise<{ usd: number } | { noPriceOf: string[] }> {
  const known = new Map<string, Awaited<ReturnType<JudgingPrices>>>()
  const price = async (role: string, input: number, output: number, times: number): Promise<number> => {
    if (!known.has(role)) known.set(role, await pricesOf(role))
    const found = known.get(role)
    if (!found) return 0
    return times * Number(costOf(found.prices, { input: Math.ceil(input / TOKEN), output: Math.ceil(output / TOKEN) + (found.thinks ? THINKS : 0), cacheRead: 0, cacheWrite: 0, estimated: false }))
  }
  let all = 0
  for (const { user, wish } of talks) {
    const isChat = 'agent' in wish.with
    const agents = 'agent' in wish.with ? [wish.with.agent] : agentsAtWork(pkg, wish.with.workflow)
    const most = isChat ? Math.min(turns, TURNS) : 1
    // what was said before stands in every question once more, so on the average half of it does
    const before = ((most - 1) / 2) * (LENGTH.message + LENGTH.answer)
    const said = most * (LENGTH.message + LENGTH.answer)
    for (const id of agents) {
      const agent = pkg.agents[id]!
      const input = LENGTH.frame + toldTo(pkg, [id]).length + agent.tools.length * LENGTH.tool + before
      all += await price(agent.model ?? 'main', input, LENGTH.answer, most * (agent.tools.length > 0 ? 2 : 1))
    }
    all += await price(userRole, userInstructions(user, wish, !isChat).length + before, LENGTH.message, isChat ? most + 1 : 1)
    const told = toldTo(pkg, agents)
    const conversation: JudgedMessage[] = [{ by: 'the person', text: 'x'.repeat(most * LENGTH.message) }, { by: AGENT_IN_TALK, did: agents, text: 'x'.repeat(most * LENGTH.answer) }]
    const judged = (judge: ModelJudge): Promise<number> => {
      const texts = { talk: said, calls: agents.length * LENGTH.tool * 2 + LENGTH.read, searches: LENGTH.read, facts: LENGTH.read }
      const seen = OF_WORK_SEEN.filter((what) => judge.sees.includes(what)).map((what) => seenText(what, 'x'.repeat(texts[what])))
      const text = textFor({ judge, answer: { conversation }, talk: true, ...(seen.length > 0 && { seen }), input: {}, told: judge.sees.includes('instructions') ? told : null, read: judge.sees.includes('sources') ? [{ source: 'read', text: 'x'.repeat(LENGTH.read) }] : null, known: null })
      return price(judge.role, INSTRUCTIONS.length + text.length, LENGTH.verdict, judge.judges)
    }
    all += await price(JUDGE_ROLE, LENGTH.frame / 2 + said, LENGTH.verdict, 1)
    const test = { id: 'round', title: 'round', input: {}, expect: {}, ...(agents[0] === undefined ? { rule: 'none' } : { agent: agents[0] }) }
    const own = judgementsOf(test, pkg).flatMap(({ judge }) => (judge === null ? [] : [judgeOf(pkg.judges[judge]!)]))
    for (const judge of own) if (judge?.kind === 'model') all += await judged(judge)
    if (agents.length > 0) for (const ready of ['follows-instructions', 'rests-on-sources'] as const) all += await judged(judgeOf({ id: ready, title: ready, ready, version: 1 }) as ModelJudge)
  }
  const noPriceOf = [...known].flatMap(([role, found]) => (found ? [] : [role]))
  return noPriceOf.length > 0 ? { noPriceOf } : { usd: all }
}
