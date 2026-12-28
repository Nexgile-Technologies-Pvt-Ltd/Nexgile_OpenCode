/**
 * FDB-1: measures what the agent says of the 25 examples beside the skill Triage feedback: the prompt of each, as the job
 * `theme_verdict` builds it for a project with those requirements and work items, and whether the answer is right. The
 * script feedback-verdict-eval.ts asks a real model with it.
 */
import { buildVerdictPrompt, parseVerdictReply, ruleVerdict, verdictRulesOf, workItemState, type DecidedVerdict, type VerdictKnown } from '@nexgile/spec-model/feedback-verdict'
import { BUILTIN_SKILLS } from '@nexgile/spec-model/skills/builtin'
import { EXAMPLE_REQUIREMENTS, EXAMPLE_WORK_ITEMS, exampleTime, VERDICT_EXAMPLES, type VerdictExample } from '@nexgile/spec-model/skills/examples/feedback-verdicts'

/** What the plan asks for (issue 1923): 21 of the 25 right, and 100 messages for less than a dollar. */
export const TARGET = { right: 21, usdFor100: 1 } as const

/** One answer of the model: its words, or why there are none. */
export interface Asked {
  text: string | null
  problem?: string
  costUsd: number | null
  inputTokens: number
  outputTokens: number
}

export interface MeasuredExample {
  example: VerdictExample
  said: DecidedVerdict | null
  right: boolean
  /** What was wrong, or null. */
  wrong: string | null
  asked: Asked | null
}

const RULES = (() => {
  const rules = verdictRulesOf(BUILTIN_SKILLS.find((s) => s.name === 'triage-feedback')?.markdown ?? null)
  if (!rules) throw new Error('the skill Triage feedback has no section "What a theme is"')
  return rules
})()

const KNOWN: VerdictKnown = {
  requirements: new Map(EXAMPLE_REQUIREMENTS.map((r) => [r.ref, { kind: 'requirement', documentId: r.ref, anchor: null }])),
  workItems: new Map(EXAMPLE_WORK_ITEMS.map((w) => [w.key, w])),
}
const KEY_OF = new Map(EXAMPLE_WORK_ITEMS.map((w) => [w.id, w.key]))
const linkedOf = (e: VerdictExample) => EXAMPLE_WORK_ITEMS.filter((w) => e.linked?.includes(w.key))

/** The prompt that the example's theme gets on its day. */
export function examplePrompt(e: VerdictExample): string {
  const at = exampleTime(e)
  // a theme is named after its first message; the title gives nothing away that the message does not say
  const title = e.text.split(/[.?!]/)[0]!.trim()
  return buildVerdictPrompt({
    theme: { key: 'THM-1', title, description: null },
    reports: [{ key: 'FB-1', title, text: e.text, day: e.day }],
    total: 1,
    lastWeek: 1,
    requirements: EXAMPLE_REQUIREMENTS,
    workItems: EXAMPLE_WORK_ITEMS.map((w) => ({ key: w.key, title: w.title, state: workItemState(w, at), type: w.type, priority: w.priority, purpose: '', linked: e.linked?.includes(w.key) ?? false })),
    rules: RULES,
    language: 'English',
  })
}

/** What a verdict rests on, by the names of the examples. */
export const namesOf = (v: DecidedVerdict): string[] => v.restsOn.map((r) => (r.kind === 'requirement' ? r.documentId : (KEY_OF.get(r.id) ?? r.id)))

/** What is wrong with `said` for the example: another verdict, nothing named that decides it, or `against` missing or made up. */
export function wrongWith(e: VerdictExample, said: DecidedVerdict | null): string | null {
  if (!said) return 'no answer that can be used'
  if (said.verdict !== e.verdict) return `said ${said.verdict}`
  if (e.names && !namesOf(said).some((n) => e.names!.includes(n))) return `named ${namesOf(said).join(', ') || 'nothing'}, not ${e.names.join(' or ')}`
  if (said.against !== (e.against ?? false)) return said.against ? 'said it was decided against' : 'did not say that it was decided against'
  return null
}

/** Asks for every example that the dates do not decide, `atOnce` at the same time. */
export async function measureVerdicts(opts: { ask(prompt: string): Promise<Asked>; examples?: readonly VerdictExample[]; atOnce?: number; tell?(one: MeasuredExample): void }): Promise<MeasuredExample[]> {
  const examples = opts.examples ?? VERDICT_EXAMPLES
  const out = new Array<MeasuredExample>(examples.length)
  let next = 0
  const work = async () => {
    for (let i = next++; i < examples.length; i = next++) {
      const example = examples[i]!
      const byDates = ruleVerdict({ workItems: linkedOf(example), reports: [{ key: 'FB-1', at: exampleTime(example), version: example.version ?? null }] })
      const asked = byDates ? null : await opts.ask(examplePrompt(example))
      const said = byDates ?? parseVerdictReply(asked?.text ?? '', KNOWN)
      const wrong = wrongWith(example, said)
      out[i] = { example, said, right: wrong === null, wrong: wrong && asked?.problem ? `${wrong} (${asked.problem})` : wrong, asked }
      opts.tell?.(out[i]!)
    }
  }
  await Promise.all(Array.from({ length: Math.min(opts.atOnce ?? 5, examples.length) }, work))
  return out
}

export interface Measurement {
  examples: number
  right: number
  /** `back_again` said of something that was never finished. */
  falselyBack: number
  /** The cost of 100 looks of the agent at a theme, one for each message: null when nobody knows the prices. */
  usdFor100: number | null
  tokens: { input: number; output: number }
}

export function sum(measured: readonly MeasuredExample[]): Measurement {
  const asked = measured.flatMap((m) => (m.asked ? [m.asked] : []))
  const cost = asked.every((a) => a.costUsd !== null) ? asked.reduce((n, a) => n + a.costUsd!, 0) : null
  return {
    examples: measured.length,
    right: measured.filter((m) => m.right).length,
    falselyBack: measured.filter((m) => m.said?.verdict === 'back_again' && !linkedOf(m.example).some((w) => w.status === 'done')).length,
    usdFor100: cost === null || asked.length === 0 ? null : (cost / asked.length) * 100,
    tokens: { input: asked.reduce((n, a) => n + a.inputTokens, 0), output: asked.reduce((n, a) => n + a.outputTokens, 0) },
  }
}

const cell = (text: string): string => text.replace(/\|/g, '\\|').replace(/\s+/g, ' ')

/** The tables for the issue. */
export function sayMeasurement(measured: readonly MeasuredExample[], model: string): string {
  const total = sum(measured)
  return [
    `| Message | Right answer | Said by | Result |`,
    `| --- | --- | --- | --- |`,
    ...measured.map((m) => `| ${cell(m.example.text)} | ${m.example.verdict}${m.example.against ? ', decided against' : ''} | ${m.asked ? model : 'the dates'} | ${m.right ? 'right' : cell(m.wrong!)} |`),
    '',
    `Right: ${total.right} of ${total.examples} (the plan asks for ${TARGET.right} of 25).`,
    `\`back_again\` for something that was never finished: ${total.falselyBack}.`,
    `Tokens: ${total.tokens.input} in, ${total.tokens.output} out.`,
    total.usdFor100 === null ? 'Cost: nobody wrote down the prices of this model (--prices).' : `Cost of 100 messages: US$${total.usdFor100.toFixed(3)} (the plan asks for less than US$${TARGET.usdFor100}).`,
  ].join('\n')
}

/** Whether the plan's targets are met: in proportion when only some examples were asked. */
export function isMet(measured: readonly MeasuredExample[]): boolean {
  const total = sum(measured)
  return total.right * 25 >= TARGET.right * total.examples && total.falselyBack === 0 && (total.usdFor100 === null || total.usdFor100 < TARGET.usdFor100)
}
