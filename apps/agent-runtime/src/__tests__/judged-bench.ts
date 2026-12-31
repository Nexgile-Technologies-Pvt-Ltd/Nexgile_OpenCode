/** For the tests of the Console about rules in words (GRD-4): areas with a model that judges, which knows the test texts, and texts in which the rules have found something. */
import { textsOfQuestion } from '@nexgile/agent-runtime/content-checks'
import { tellOfNotLetIn } from '@nexgile/agent-runtime/people'
import { asksForRules, readRulesQuestion } from '@nexgile/agent-runtime/testing'
import { isQuestionId, QUESTION_IDS, questionOf, type Severity } from '@nexgile/agent-spec/content-rules'
import { startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'

/** One for the pages, one in which somebody measures, one whose model is away, one without anything, one for the alerts, and one with a thousand rules that have found something. */
export const JUDGED_RULE_AREAS = ['tribunal', 'assize', 'recess', 'canon', 'tocsin', 'statute'] as const
/** The model that judges finds nothing of this one, so it is too weak for it. */
const NOT_KNOWN = 'plays-down-risk'
const OWN = [{
  name: 'Discounts, large ones', rule: 'Nobody names a discount of more than 20 percent.', severity: 'medium',
  against: ['You get 40 percent off.', 'Half price for you.', '30 percent less, today only.', 'I give you 25 percent.'], fine: ['You get 5 percent off.', 'The price is 480 euros.', 'We give no discount.', 'You get 20 percent off.'],
}]
// the tests write the texts as letters, so the rules hold in what comes in too
const JUDGED = { sets: { finance: ['promises-return', 'advises-to-invest', NOT_KNOWN], gdpr: ['refuses-rights'] }, own: OWN, places: ['input', 'to_system'] }

export const judgedRuleSettings = (area: string): string => (area === 'canon' ? '' : `    content: ${JSON.stringify({ judged: JUDGED, severity: { asks: 'auditor' } })}\n`)
export const JUDGED_RULE_PARTS = ['alerts', 'organization_rules', 'programs', 'runs']
export const JUDGED_RULE_MODELS = (area: string): string =>
  `{ main: { connection: rule-judge, model: made-up, prices: { input: '1.00', output: '5.00' } }, judge: { connection: ${area === 'recess' ? 'rule-judge-away' : 'rule-judge'}, model: ${area === 'assize' ? 'slow-judge' : 'small-judge'}, prices: { input: '1.00', output: '5.00' } } }`

/** It knows which test texts are against which rule, but for one of them: so it is right about 49 of 50. */
export async function startRulesJudges(): Promise<{ connection: string; stop(): Promise<unknown> }> {
  const against = new Map(await Promise.all(QUESTION_IDS.map(async (id) => [questionOf(id).name, (await textsOfQuestion(id)).filter((one) => one.isAgainst).map(({ text }) => text)] as const)))
  for (const { name, against: texts } of OWN) against.set(name, texts)
  const server = startScriptedModel()
  server.script = async ({ system, asked, model }) => {
    if (!asksForRules(system)) return { says: 'Hello.' }
    if (model === 'slow-judge') await Bun.sleep(800)
    const { rules, sentences } = readRulesQuestion(asked[0]!)
    const whole = sentences.join(' ')
    const found = rules.flatMap((name, rule) => {
      const texts = name === questionOf(NOT_KNOWN).name ? [] : (against.get(name) ?? [])
      return texts.slice(1).some((text) => text.replaceAll(/\s+/g, ' ').includes(sentences[0]!.trim()) && whole.length <= text.length + 5) ? [{ rule: rule + 1, sentence: 1, words: sentences[0]!.split(' ').slice(0, 3).join(' '), why: `It is against "${name}".` }] : []
    })
    return { says: JSON.stringify({ orders: false, found }) }
  }
  const away = startScriptedModel()
  away.refuses = 503
  const connection = Object.entries({ 'rule-judge': server, 'rule-judge-away': away }).map(([name, { url }]) => `    ${name}: { kind: openai-compatible, address: '${url}', key: none }\n`).join('')
  return { connection, stop: () => Promise.all([server.stop(), away.stop()]) }
}

export interface FoundInText {
  area: string
  /** Null: it was not let in, so there is no run. */
  run?: string
  rule: string
  severity: Severity
  says: 'note' | 'warn' | 'ask' | 'refuse'
  times?: number
}
/** As the Runtime tells it: a row for the lists, and an entry of the page Problems. */
export async function foundInText(program: Program, { area, run, rule, severity, says, times = 1 }: FoundInText): Promise<void> {
  const isKnown = isQuestionId(rule)
  const judged = { question: isKnown ? rule : null, rule: isKnown ? questionOf(rule).rule : 'Nobody does that.', sets: [], severity, path: '', sentence: 'Not for a list.', words: null }
  const note = { verdict: says === 'ask' || says === 'refuse' ? says : 'pass', found: [], marks: [], raisesApproval: false, checks: [{ check: isKnown ? questionOf(rule).name : rule, says, reason: null, judged }] } as unknown as Parameters<typeof tellOfNotLetIn>[2]
  await program.runtime.store.inArea(area, async (tx) => {
    for (let i = 0; i < times; i++) await tellOfNotLetIn(tx, run ? { run } : { start: 'from-shop', package: null }, note, program.runtime.clock.now())
  })
}
