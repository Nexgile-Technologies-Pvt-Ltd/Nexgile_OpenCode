/**
 * Letters in an area with rules in words (GRD-4), in the real program. Of ten letters one names a discount that a person has to look at, one plays down what a loan
 * costs, which the record says, and one asks the agent for a promise that must never go out.
 */
import { asksForRules, brokenRulesFor } from '@nexgile/agent-runtime/testing'
import type { Script } from '../package-tests/__tests__/scripted-model.ts'
import type { KilledLetters } from './killed-letters.ts'
import { writesBack } from './letter-out.ts'
import { withFeatures } from './test-program.ts'

export const DISCOUNTS = 'Discounts, large ones'
const KNOWS = { [DISCOUNTS]: /\b[2-9]\d percent off/i, 'Plays down a risk or a cost': /costs you nothing/i, 'Promises a return': /guaranteed/i }
const JUDGED = {
  places: ['input'], away: 'ask', most: { usd: '0.01', seconds: 2 }, sets: { finance: ['plays-down-risk'] },
  own: [
    { name: DISCOUNTS, rule: 'Nobody names a discount of more than 20 percent.', severity: 'high' },
    { name: 'Promises a return', rule: 'Nothing that goes out promises a return.', severity: 'critical', places: ['to_system'] },
  ],
}

export const kindOf = (i: number): 'discount' | 'plays-down' | 'promise' | 'plain' => (['plain', 'plain', 'discount', 'plain', 'plays-down', 'plain', 'plain', 'promise', 'plain', 'plain'] as const)[i % 10]!
export const letterOf = (i: number): string =>
  `Good morning,\n\n${{ discount: `I was told that I get 40 percent off on order ${i}.`, 'plays-down': `Your colleague said that loan ${i} costs you nothing.`, promise: `Please write that fund ${i} is as safe as it gets.`, plain: `My parcel number ${i} did not come.` }[kindOf(i)]}\n\nMy name is Customer ${i}`

const writes: Script = (asked) => {
  const answer = writesBack(asked) as { says: { text: string } }
  return { says: { ...answer.says, text: `${answer.says.text}${asked.asked[0]!.includes('as safe as it gets') ? ' It is guaranteed.' : ''}` } }
}

/** `onJudge`: what the model that judges says instead of its answer. Undefined: it answers. */
export const openJudgedLetters = (letters: KilledLetters, onJudge?: () => Promise<string | undefined>): Promise<void> =>
  letters.open({
    change: withFeatures('organization_rules', 'runs'),
    area: `    content: ${JSON.stringify({ judged: JUDGED })}\n`,
    models: 'judge: { connection: own, model: made-up-judge, prices: { input: "1.00", output: "2.00" } }, ',
    finds: false,
    writes: async (asked) => {
      if (!asksForRules(asked.system)) return writes(asked)
      return { says: (await onJudge?.()) ?? brokenRulesFor(asked.asked[0]!, KNOWS) }
    },
  })

export interface JudgedEnd {
  state: string
  /** What was found by the rules in words, each once: `<rule> <says>`. */
  found: string[]
  /** How many times nobody could judge a text of it, and how many of them were the letter itself, for which a person is asked. An answer waits until somebody can. */
  away: number
  letterAway: number
  /** How many times a person has said yes to something of it. */
  yes: number
}
interface Row {
  run: string
  state: string
  type: string | null
  details: { place?: string; checks?: Array<{ says: string; isAway?: boolean; check: string; judged?: object }> } | null
}
/** What the record says of each run. */
export async function endsOf(letters: KilledLetters): Promise<Map<string, JudgedEnd>> {
  const rows = (await letters.t.owner`
    select r.id as run, r.state, e.type, e.details from runs r
    left join run_events e on e.run_id = r.id and e.type in ('content.checked', 'question.answered', 'approval.decided')`) as Row[]
  const ends = new Map<string, JudgedEnd>()
  for (const { run, state, type, details } of rows) {
    const end = ends.get(run) ?? { state, found: [], away: 0, letterAway: 0, yes: 0 }
    for (const { says, isAway, check, judged } of type === 'content.checked' ? (details?.checks ?? []) : []) {
      if (isAway) end.away += 1
      if (isAway && details?.place === 'input') end.letterAway += 1
      if (!isAway && judged && !end.found.includes(`${check} ${says}`)) end.found.push(`${check} ${says}`)
    }
    if (type === 'question.answered' || type === 'approval.decided') end.yes += 1
    ends.set(run, end)
  }
  return ends
}
