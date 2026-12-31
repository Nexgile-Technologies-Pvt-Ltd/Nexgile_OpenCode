/** What somebody has chosen on the page "Use it from a program" (TLK-3), as it stands in its address. */
import type { CodeFacts } from '@nexgile/agent-spec/program-code'
import type { Facts } from './place.ts'

/** What the example needs of the answer. The start from which somebody came is the one that it names. */
export function factsIn(area: string, found: Facts, trigger: string | null = null): CodeFacts {
  const { starts, input, output, question } = found
  const api = trigger !== null && starts.api.includes(trigger) ? [trigger, ...starts.api.filter((one) => one !== trigger)] : starts.api
  return { ...found, area, starts: { ...starts, api }, input: input as CodeFacts['input'], output: output as CodeFacts['output'], question: question as CodeFacts['question'] }
}
