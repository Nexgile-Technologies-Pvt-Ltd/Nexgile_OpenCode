#!/usr/bin/env bun
/**
 * SOU-4: which sentences a real model names that still tell a rule which a meeting decided anew, and what it writes in their place (README.md).
 * The sentences that are asked about, the prompt and the reading of the answer are those of the product; only the queue, the database and what is no
 * page (names, tests, work items) are left out.
 *
 *   DEEPSEEK_API_KEY=... bun apps/platform-api/bench/meetings/old-rules.ts --pages <folder of an export of specs:depth> --rules <file.json>
 *
 *   --rules <file.json>    what was decided: [{ "what": "change", "was": "...", "now": "...", "on": "Ledger export" }], as spec_meeting_points has it
 *   --thinking off|low     how much the model thinks
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { decidedRules, inTurn, nearRule, type DecidedText } from '@nexgile/spec-model/decided-rules'
import { buildRuleMeaningPrompt, parseRuleMeaningReply, RULE_MEANING_LIMITS as L, type RulePlaceText } from '@nexgile/spec-model/rule-meaning'
import { splitRuleRef } from '@nexgile/spec-model/feature-rules'
import { likeness, stemsIn, textPieces } from '@nexgile/spec-model/value-places'
import { askModel, type ModelOptions } from '../old-systems/model.ts'

const { values } = parseArgs({
  options: {
    pages: { type: 'string' },
    rules: { type: 'string' },
    model: { type: 'string', default: 'deepseek-flash' },
    address: { type: 'string', default: 'https://api.deepseek.com/v1' },
    key: { type: 'string', default: 'DEEPSEEK_API_KEY' },
    prices: { type: 'string', default: '0.3,1.2' },
    thinking: { type: 'string', default: 'low' },
  },
})
const key = process.env[values.key]
if (!key || !values.pages || !values.rules) {
  console.error('Say --pages <folder> and --rules <file.json>, and set the key of the model. Only a key of your own counts, never one of a customer.')
  process.exit(2)
}
const [input = 0, output = 0] = values.prices.split(',').map(Number)
const options: ModelOptions = {
  model: values.model,
  kind: 'openai-compatible',
  address: values.address,
  key,
  prices: [input, output],
  keep: null,
  extra: values.thinking === 'off' ? { thinking: { type: 'disabled' } } : { thinking: { type: 'enabled' }, reasoning_effort: values.thinking },
}

const exported = JSON.parse(readFileSync(join(values.pages, 'export.json'), 'utf8')) as { pages: Array<{ name: string; kind: string; file: string }> }
const pages = exported.pages.map((p) => ({ ...p, markdown: readFileSync(join(values.pages!, p.file), 'utf8') }))
const said = JSON.parse(readFileSync(values.rules, 'utf8')) as Array<DecidedText & { on: string }>
const all = said.map((d) => d.now).filter((text) => text !== '')
/** What a sentence said before the meeting wrote it; null when it is new, undefined when the meeting did not write it. */
const before = (text: string): string | null | undefined => said.find((d) => d.now !== '' && likeness(stemsIn(d.now), stemsIn(splitRuleRef(text).rest)) >= 0.95)?.was
let usd = 0
const began = performance.now()

const asked = said.flatMap((d) => {
  const page = pages.find((p) => p.name === d.on)
  if (!page) throw new Error(`there is no page "${d.on}"`)
  return decidedRules(page.markdown, page.kind, [d]).map((rule) => ({ ...rule, on: d.on }))
})
console.log(`${asked.length} of ${said.length} decisions are rules that other sentences may contradict`)
for (let at = 0; at < asked.length; at += L.rules) {
  const rules = asked.slice(at, at + L.rules).map((r, i) => ({ key: `C${i + 1}`, was: r.was, now: r.now, on: r.on }))
  const known = rules.map((rule) => nearRule({ text: rule.was, now: rule.now ?? undefined }, { also: rules.flatMap((r) => (r === rule ? [] : (r.now ?? []))) }))
  const near = known.map((words) => {
    const found = pages.flatMap((page) =>
      words.find(textPieces(page.markdown)).map((p) => ({ name: `${page.kind} "${page.name}", under "${p.piece.headings.at(-1) ?? ''}"`, text: p.written, row: p.sentence.length > p.written.length ? p.sentence : null, isName: false })),
    )
    return found
      .filter((p) => !words.saysNew(p.text))
      .map((p) => ({ p, weight: words.weigh(p.text) }))
      .sort((a, b) => b.weight - a.weight)
      .map(({ p }) => p)
  })
  const every = inTurn(near, (p) => JSON.stringify([p.name, p.text]), 2 * L.places * L.rules).map((p) => ({ ...p, oldWords: known.flatMap((words) => words.oldWords(p.text, before(p.text))) })).filter((p) => p.oldWords.length > 0 || before(p.text) === undefined)
  const old = every.filter((p) => p.oldWords.length > 0).slice(0, L.oldPlaces)
  const places = [...old, ...every.filter((p) => !old.includes(p))].slice(0, L.places).map((p, i): RulePlaceText => ({ key: `P${i + 1}`, ...p }))
  const question = { rules, also: all.filter((text) => !rules.some((r) => r.now === text)), places, language: 'English' }
  const a = await askModel(options, buildRuleMeaningPrompt(question))
  usd += a.costUsd
  const answer = parseRuleMeaningReply(a.text, question)
  const named = answer?.told
  console.log(`\n${rules.length} rules, near them ${near.map((n) => n.length).join(', ')} sentences, ${places.length} asked (${old.length} with an old word), ${answer ? `${answer.told.size} named, ${answer.silent.size} without an answer` : 'NO ANSWER'}, ${a.outputTokens} tokens`)
  for (const rule of rules) {
    console.log(`\n## ${rule.was}\n-> ${rule.now ?? '(gone)'}`)
    for (const p of places) {
      const it = named?.get(p.key)
      if (it?.rule === rule.key) console.log(` - [${p.name}] ${p.text}\n   ${it.now === null ? '(a person writes it)' : it.now === '' ? '(goes)' : it.now}\n   ${it.why}`)
    }
  }
}
console.log(`\n${Math.round((performance.now() - began) / 1_000)} seconds, US$${usd.toFixed(3)}`)
