#!/usr/bin/env bun
/**
 * OLD-2: how well a real model tells business from technical code, on the 200 pieces of `pieces.json` that were sorted by
 * hand before, with the prompts, the batches and the joining of the product (README.md):
 *
 *   ANTHROPIC_API_KEY=... bun apps/platform-api/bench/old-systems/kinds.ts --model claude-opus-5-6
 *
 *   --strong <model> --strong-prices 4,20   another model for the third look
 *   --kind openai-compatible --address https://... --key OTHER_API_KEY --prices 0.15,0.6
 *   --pieces check.json   the pieces that no prompt was tuned on
 *   --keep <folder>   keeps the answers there: the same question is not paid for twice
 *   --show    prints each piece that came out otherwise, with the reasons
 *
 * It ends with 1 when a target of the plan is missed: 92 % right, and business called technical in under 2 %. It ends with 2
 * when it could not begin.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { codePieces, isCodeToSort, pieceText } from '@nexgile/shared/codebase-index/code-pieces'
import { decodeSource } from '@nexgile/shared/codebase-index/charset'
import { isTestPath } from '@nexgile/shared/codebase-index/worth-documenting'
import { buildCodeKindsPrompt, buildSettleCodeKindsPrompt, parseCodeKindsReply, settledByThree, settledByTwo, type CodeKind, type CodeToSort, type SettledLook } from '@nexgile/spec-model/code-kinds'
import { firstBatch } from '../../src/specs/code-sorts/batches.ts'
import { askModel, atOnce, MODEL_FLAGS, modelOf } from './model.ts'

const { values } = parseArgs({ options: { ...MODEL_FLAGS, strong: { type: 'string' }, 'strong-prices': { type: 'string' }, pieces: { type: 'string', default: 'pieces.json' }, show: { type: 'boolean', default: false } } })
const FIXTURES = join(import.meta.dir, '../../../../infra/dev/fixtures')
const EXPECTED = JSON.parse(readFileSync(join(import.meta.dir, values.pieces), 'utf8')) as Record<string, Record<string, Record<string, CodeKind>>>

interface Piece extends CodeToSort {
  chars: number
  codeLines: number
  expected: CodeKind
}

const all: Piece[] = []
for (const [repository, files] of Object.entries(EXPECTED)) {
  const paths = (readdirSync(join(FIXTURES, repository), { recursive: true }) as string[]).map((p) => p.replaceAll('\\', '/')).sort()
  for (const path of paths) {
    const expected = files[path]
    if (!expected || isTestPath(path)) continue
    const text = decodeSource(readFileSync(join(FIXTURES, repository, path)))?.text ?? ''
    if (!isCodeToSort(path, text.split('\n'))) continue
    for (const p of codePieces(path, text)) {
      const kind = expected[p.name]
      const code = pieceText(text, p)
      if (kind) all.push({ key: '', path, name: p.name, what: p.kind, code, chars: code.length, codeLines: p.codeLines, expected: kind })
    }
  }
}
const wanted = Object.values(EXPECTED).flatMap((r) => Object.values(r).flatMap((f) => Object.keys(f))).length
if (all.length !== wanted) {
  console.error(`${wanted} pieces are expected, ${all.length} were found: the code or ${values.pieces} changed.`)
  process.exit(2)
}
const model = modelOf(values)
const strong = model && modelOf({ ...values, model: values.strong ?? values.model, prices: values['strong-prices'] ?? values.prices })
if (!model || !strong) {
  console.error(`${values.key} is not set, or --kind or --prices is wrong. Only a key of your own counts, never one of a customer.`)
  process.exit(2)
}

const usage = { inputTokens: 0, outputTokens: 0, costUsd: 0 }
/** What the model says of the pieces, in batches as the product makes them. */
async function look(pieces: readonly Piece[], promptOf: (batch: Array<CodeToSort & { of: Piece }>) => string, asked = model!): Promise<Map<Piece, SettledLook>> {
  const batches: Piece[][] = []
  for (let left = [...pieces]; left.length > 0; left = left.slice(batches.at(-1)!.length)) batches.push(firstBatch(left))
  const out = new Map<Piece, SettledLook>()
  await atOnce(8, batches, async (batch) => {
    // no usable answer is asked for once more, as the product does
    let left = batch.map((of, i) => ({ key: `P${i + 1}`, path: of.path, name: of.name, what: of.what, code: of.code, of }))
    for (let tries = 0; tries < 2 && left.length > 0; tries++) {
      const answer = await askModel(asked, promptOf(left))
      for (const k of ['inputTokens', 'outputTokens', 'costUsd'] as const) usage[k] += answer[k]
      const said = parseCodeKindsReply(answer.text, left.map((l) => l.key))
      console.error(`${asked.model}: ${said?.size ?? 'no'} of ${left.length} pieces answered`)
      for (const l of left) {
        const one = said?.get(l.key)
        if (one) out.set(l.of, one)
      }
      left = left.filter((l) => !out.has(l.of))
    }
  })
  return out
}

const language = 'English'
const [first, second] = await Promise.all([
  look(all, (pieces) => buildCodeKindsPrompt({ view: 'business', pieces, language })),
  look(all, (pieces) => buildCodeKindsPrompt({ view: 'rebuild', pieces, language })),
])
const open = all.filter((p) => settledByTwo(first.get(p) ?? null, second.get(p) ?? null) === null)
const third = await look(open, (pieces) => buildSettleCodeKindsPrompt({ pieces: pieces.map((p) => ({ ...p, first: first.get(p.of) ?? null, second: second.get(p.of) ?? null })), language }), strong)

const results = all.map((p) => {
  const [a, b, c] = [first.get(p) ?? null, second.get(p) ?? null, third.get(p) ?? null]
  const two = settledByTwo(a, b)
  const kind = two ?? settledByThree(a, b, c)
  return { p, a, b, c, by: two ? 'two' : kind ? 'three' : 'person', kind }
})
const settled = results.filter((r) => r.kind !== null)
const right = settled.filter((r) => r.kind === r.p.expected)
const ruleful = results.filter((r) => r.p.expected !== 'technical')
const lost = ruleful.filter((r) => r.kind === 'technical')
/** Whether somebody writes rules for it: that a technical piece came out mixed costs a little, and no rule. */
const sameUse = settled.filter((r) => (r.kind === 'technical') === (r.p.expected === 'technical'))
const share = (n: number, of: number) => `${n} of ${of} (${((100 * n) / Math.max(1, of)).toFixed(1)} %)`
const lines = all.reduce((n, p) => n + p.codeLines, 0)
if (values.show) {
  for (const r of results.filter((one) => one.kind !== one.p.expected)) {
    console.log(`${r.p.path} ${r.p.name}: by hand ${r.p.expected}, came out ${r.kind ?? 'for a person'}`)
    console.log(`   first ${r.a?.kind}: ${r.a?.why}\n   second ${r.b?.kind}: ${r.b?.why}`)
    if (r.c) console.log(`   third ${r.c.kind}${r.c.sure ? '' : ' (not sure)'}: ${r.c.why}`)
  }
}
const alone = (looks: Map<Piece, SettledLook>) => share(all.filter((p) => looks.get(p)?.kind === p.expected).length, all.length)
const by = (who: string) => share(results.filter((r) => r.by === who).length, all.length)
console.log(`
| Measured | Result |
|---|---|
| Model | ${values.model}${values.strong ? `, third look ${values.strong}` : ''} |
| Pieces | ${all.length}, ${lines} lines of code |
| First look alone right | ${alone(first)} |
| Second look alone right | ${alone(second)} |
| Settled by two | ${by('two')} |
| Settled by three | ${by('three')} |
| For a person | ${by('person')} |
| Right among the settled ones | ${share(right.length, settled.length)} |
| Right about whether there is a rule in it | ${share(sameUse.length, settled.length)} |
| Business or mixed called technical | ${share(lost.length, ruleful.length)} |
| Tokens in, out | ${usage.inputTokens}, ${usage.outputTokens} |
| Cost | US$${usage.costUsd.toFixed(4)}, worked out for 100,000 lines of code: US$${((usage.costUsd * 100_000) / lines).toFixed(2)} |`)
process.exit(right.length / settled.length >= 0.92 && lost.length / ruleful.length < 0.02 ? 0 : 1)
