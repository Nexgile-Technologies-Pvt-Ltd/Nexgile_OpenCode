/**
 * What a round is going to cost, worked out before its first message (QUA-4). How long people and agents write is a guess, so whoever has the
 * costs of an earlier round of the same agent takes those. The limit of the round holds in any case.
 */
import { JUDGE_ROLE, judgementsOf, judgeOf, readyJudge } from '@nexgile/agent-spec/judges'
import { agentsAtWork } from '@nexgile/agent-spec/one-agent'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { PlannedTalk } from '@nexgile/agent-spec/simulate'
import { toldTo } from '../evals/judges.ts'
import type { JudgingPrices } from '../evals/judging-cost.ts'
import { costOf } from '../models/prices.ts'
import { userInstructions } from './user.ts'

/** About so many characters are one token, in the languages with letters. */
const TOKEN = 4
/** Most people have it, or go, after so many messages: some at once, few after more than five. */
const TURNS = 3
/** Characters of a message, of an answer, of one tool with its description, and of the frame around every question. Measured with the example `helpdesk`. */
const LENGTH = { message: 120, answer: 400, tool: 450, frame: 3_000 }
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
    const told = toldTo(pkg, agents).length
    all += await price(JUDGE_ROLE, LENGTH.frame / 2 + said, LENGTH.message, 1)
    const test = { id: 'round', title: 'round', input: {}, expect: {}, ...(agents[0] === undefined ? { rule: 'none' } : { agent: agents[0] }) }
    const own = judgementsOf(test, pkg).flatMap(({ judge }) => (judge === null ? [] : [judgeOf(pkg.judges[judge]!)]))
    for (const judge of own) if (judge?.kind === 'model') all += judge.judges * (await price(judge.role, judge.question.length + told + said, LENGTH.message, 1))
    if (agents.length > 0) for (const ready of ['follows-instructions', 'rests-on-sources'] as const) all += await price(JUDGE_ROLE, readyJudge(ready, 1)!.question.length + told + said, LENGTH.message, 1)
  }
  const noPriceOf = [...known].flatMap(([role, found]) => (found ? [] : [role]))
  return noPriceOf.length > 0 ? { noPriceOf } : { usd: all }
}
