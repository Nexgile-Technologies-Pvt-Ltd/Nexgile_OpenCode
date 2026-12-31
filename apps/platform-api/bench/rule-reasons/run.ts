/**
 * SOU-5, with a real model: how often the right ticket is the reason of a rule, and how often a rule that nobody asked for gets one (README.md).
 * The candidates, the prompt and what counts of an answer are those of the product; only the queue and the database are left out.
 *
 *   bun bench/rule-reasons/run.ts --model <model> --prices <in>,<out> --address <url> [--known files|lines|words] [--folder <folder>] [--dry] [--show]
 */
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { buildRuleFitsPrompt, checkedFits, RULE_FIT, type AskedRule, type CheckedFit } from '@nexgile/spec-model/rule-reasons-prompt'
import { askModel, type ModelOptions } from '../old-systems/model.ts'
import { candidatesOf, shop, type Known } from './sheet.ts'

const { values: o } = parseArgs({
  options: {
    model: { type: 'string', default: '' },
    prices: { type: 'string', default: '0,0' },
    address: { type: 'string', default: 'https://api.anthropic.com' },
    known: { type: 'string', default: 'lines' },
    folder: { type: 'string', default: join(tmpdir(), 'nexgile-rule-reasons-shop') },
    keep: { type: 'string' },
    think: { type: 'boolean', default: false },
    dry: { type: 'boolean', default: false },
    show: { type: 'boolean', default: false },
  },
})
if (!['files', 'lines', 'words'].includes(o.known)) throw new Error('--known is files, lines or words')
const s = shop(o.known as Known, o.folder)
const candidates = candidatesOf(s)
const known = s.sheet.map((r, i) => ({ r, i })).filter(({ r }) => r.tickets.length > 0)
const share = (n: number, of: number) => `${n} of ${of} (${((n / of) * 100).toFixed(1)} %)`
/** Merged work can be the reason too; the sheet knows tickets only. */
const ticketsOf = <T extends { wish: string }>(all: readonly T[]) => all.filter((c) => s.tickets.has(c.wish))
const inCandidates = known.filter(({ r, i }) => candidates[i]!.some((c) => r.tickets.includes(c.wish))).length
const isFirst = known.filter(({ r, i }) => r.tickets.includes(ticketsOf(candidates[i]!)[0]?.wish ?? '')).length
console.log(`Without a model: the right ticket is a candidate for ${share(inCandidates, known.length)}, and the first ticket for ${share(isFirst, known.length)}`)
if (o.dry) process.exit()

const key = process.env.BENCH_API_KEY ?? process.env.ANTHROPIC_API_KEY
if (!o.model || !key) throw new Error('--model, and BENCH_API_KEY or ANTHROPIC_API_KEY in the environment')
const isAnthropic = o.address.includes('anthropic')
const model: ModelOptions = {
  model: o.model,
  kind: isAnthropic ? 'anthropic' : 'openai-compatible',
  address: o.address,
  key,
  prices: o.prices.split(',').map(Number) as [number, number],
  keep: o.keep ?? null,
  ...(o.think || isAnthropic ? {} : { extra: { thinking: { type: 'disabled' } } }),
}
/** About as many rules as the service puts into one job. */
const RULES_AT_ONCE = 20
const asked = s.rules.map((_, i) => i).filter((i) => candidates[i]!.length > 0)
const fits = new Map<string, readonly CheckedFit[]>()
const names = new Set<string>()
let [usd, tokensIn, tokensOut, unread] = [0, 0, 0, 0]
const began = Date.now()
await Promise.all(
  Array.from({ length: Math.ceil(asked.length / RULES_AT_ONCE) }, async (_, n) => {
    const rules: AskedRule[] = asked.slice(n * RULES_AT_ONCE, (n + 1) * RULES_AT_ONCE).map((i) => ({ rule: s.rules[i]!, name: null, candidates: candidates[i]! }))
    const ids = new Set(rules.flatMap((r) => r.candidates.map((c) => c.wish)))
    const question = { rules, wishes: s.wishes.filter((w) => ids.has(w.id)) }
    const answer = await askModel(model, buildRuleFitsPrompt(question))
    usd += answer.costUsd
    tokensIn += answer.inputTokens
    tokensOut += answer.outputTokens
    const checked = checkedFits(answer.text, question)
    if (!checked) unread++
    for (const [rule, some] of checked?.rules ?? []) fits.set(rule, some)
    for (const name of checked?.names ?? []) names.add(name)
  }),
)

const outcomeOf = new Map(s.wishes.map((w) => [w.id, w.outcome]))
const bestOf = (i: number) =>
  ticketsOf(fits.get(`r${i}`) ?? [])
    .filter((f) => outcomeOf.get(f.wish) !== 'dropped')
    .toSorted((a, b) => b.fit - a.fit)[0]
const isRight = ({ r, i }: (typeof known)[number]) => r.tickets.includes(bestOf(i)?.wish ?? '') && bestOf(i)!.fit >= RULE_FIT.maybe
const nobody = s.sheet.map((r, i) => ({ r, i })).filter(({ r }) => r.tickets.length === 0)
const tooMuch = nobody.filter(({ i }) => (bestOf(i)?.fit ?? 0) >= RULE_FIT.reason)
if (o.show) {
  for (const { r, i } of known.filter((x) => !isRight(x))) console.log(`WRONG     ${r.rule}\n          should be ${r.tickets.join(' or ')}, is ${bestOf(i)?.wish ?? 'nothing'} ${bestOf(i)?.fit ?? ''}`)
  for (const { r, i } of tooMuch) console.log(`TOO MUCH  ${r.rule}\n          ${bestOf(i)!.wish} ${bestOf(i)!.fit}: ${bestOf(i)!.quote}`)
}
console.log(`With ${o.model}: the right ticket is the reason of ${share(known.filter(isRight).length, known.length)}`)
console.log(`Rules without a ticket that got one with ${RULE_FIT.reason} or more: ${share(tooMuch.length, nobody.length)}`)
console.log(`${tokensIn} tokens in, ${tokensOut} out, US$${usd.toFixed(4)}, ${Math.round((Date.now() - began) / 1000)} s; ${unread} answers that could not be read`)
console.log(`Names that would be taken out: ${[...names].join(', ') || 'none'}`)
