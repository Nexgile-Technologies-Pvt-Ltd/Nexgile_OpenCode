/** Which judges can look at the real work of an agent, and what one of its runs is going to cost (QUA-2). Whoever turns it on chooses among them. */
import { chatAgentOf } from '@nexgile/agent-spec/chats'
import { type AnyJudge, judgementsOf, judgeNeedsKnown, judgeOf, READY } from '@nexgile/agent-spec/judges'
import type { AgentPackage, PackageJudge, PackageTest } from '@nexgile/agent-spec/schema'
import { judgingCost, type JudgingPrices } from '../evals/index.ts'
import { fileOfJudge } from './judge-work.ts'
import type { JudgeOfSetting } from './setting.ts'

export interface JudgeChoice {
  judge: JudgeOfSetting
  title: string
  about: string | null
  /** The role of the model that is asked. Null: a program looks at it, and it costs nothing. */
  role: string | null
}

/** Real work as a test that expects nothing: of the agent, and of each workflow in which it works. */
const asTests = (agent: string, workflows: readonly string[]): PackageTest[] => [{ agent }, ...workflows.map((workflow) => ({ workflow }))].map((one, index) => ({ id: `real-work-${index}`, title: 'Real work', input: {}, expect: {}, ...one }))
const alone = (pkg: AgentPackage, agent: string, file: PackageJudge): AgentPackage => {
  const { of: _, ...whole } = file
  // in a conversation there is one answer, and it is a text
  return { ...pkg, judges: { [file.id]: { ...(pkg.agents[agent]?.chat ? whole : file), for: 'every_test' } } }
}
function fits(pkg: AgentPackage, agent: string, workflows: readonly string[], file: PackageJudge): boolean {
  const how = judgeOf(file)
  if (!how || judgeNeedsKnown(file)) return false
  // where people talk with it, its real work is one answer after the other, and none of them is the end
  const isAnswer = ({ agent: alone, workflow }: PackageTest): boolean => pkg.agents[agent]?.chat !== undefined && (alone !== undefined || chatAgentOf(workflow!) !== null)
  return asTests(agent, workflows).filter((test) => !(how.kind === 'model' && how.atEnd && isAnswer(test))).some((test) => judgementsOf(test, alone(pkg, agent, file)).length > 0)
}

/** The judges of the package first, and then the ready ones in their newest version. One that compares with a known answer is not here: of a real case nobody has written it down. */
export function judgesFor(pkg: AgentPackage, agent: string, workflows: readonly string[]): JudgeChoice[] {
  const choice = (judge: JudgeOfSetting, file: PackageJudge, how: AnyJudge, about: string | null): JudgeChoice => ({ judge, title: how.title, about, role: how.kind === 'model' ? how.role : null })
  const own = Object.values(pkg.judges).flatMap((file) => (fits(pkg, agent, workflows, file) ? [choice({ judge: file.id }, file, judgeOf(file)!, file.description ?? file.question ?? null)] : []))
  const ready = READY.flatMap(({ id, version, about }) => {
    const judge = { ready: id, version }
    const file = fileOfJudge(pkg, judge)!
    return fits(pkg, agent, workflows, file) ? [choice(judge, file, judgeOf(file)!, about)] : []
  })
  return [...own, ...ready]
}

/** What a judge costs for one run, in US dollars, worked out from the words. Null: nobody knows the price of its model. */
export async function costOfJudging(pkg: AgentPackage, agent: string, workflows: readonly string[], judge: JudgeOfSetting, pricesOf: JudgingPrices): Promise<number | null> {
  const file = fileOfJudge(pkg, judge)
  const own = file && alone(pkg, agent, file)
  const test = own && asTests(agent, workflows).find((one) => judgementsOf(one, own).length > 0)
  if (!test) return 0
  const [cost] = await judgingCost(own, [test], pricesOf)
  return cost ? cost.each : 0
}
