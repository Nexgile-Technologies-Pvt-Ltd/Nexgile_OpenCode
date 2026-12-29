#!/usr/bin/env bun
/**
 * OLD-3: how well a real model finds the rules that do not say what the code does, and writes them again. `rules.json` has 60 rules of
 * the made-up life insurer `policy-demo`, written by hand from its code, 15 of them wrong on purpose. The code that a reader gets, the
 * prompts, the batches, the three rounds and what becomes of an answer are those of the product (README.md):
 *
 *   ANTHROPIC_API_KEY=... bun apps/platform-api/bench/old-systems/rules.ts --model claude-opus-5-6
 *
 *   --kind openai-compatible --address https://... --key OTHER_API_KEY --prices 0.15,0.6
 *   --rules rules-check.json   28 rules of other made-up systems, 10 of them wrong, on which nothing was tuned
 *   --keep <folder>   keeps the answers there: the same question is not paid for twice
 *   --show    prints each rule that came out otherwise than expected, and each that was written again
 *
 * It ends with 1 when a target of the plan is missed: 13 of 15 wrong ones found, at most 3 of 45 right ones called wrong, 95 % that
 * agree in the end. It ends with 2 when it could not begin.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { buildCheckRulesPrompt, buildRewriteRulesPrompt, NEW_COURSE, parseCheckRulesReply, parseRewriteRulesReply, type RuleToCheck } from '@nexgile/spec-model/rule-verdicts'
import { codeOfRules, neededCode, type CodeFiles } from '../../src/specs/rule-verdicts/code.ts'
import { withReading, withRewriting } from '../../src/specs/rule-verdicts/course.ts'
import type { VerdictRow } from '../../src/specs/rule-verdicts/store.ts'
import { firstBatch } from '../../src/specs/rule-verdicts/work.ts'
import { wordingKey } from '../../src/specs/rule-certainty.ts'
import { askModel, atOnce, MODEL_FLAGS, modelOf } from './model.ts'

interface Rule {
  text: string
  /** Words of the first line that it rests on, which no other line of the file has, and how many lines. */
  at: string
  lines: number
  /** What is wrong with it, for the ones that are, and what the right words cannot do without (a pattern). */
  wrong?: string
  must?: string
}

const { values } = parseArgs({ options: { ...MODEL_FLAGS, rules: { type: 'string', default: 'rules.json' }, show: { type: 'boolean', default: false } } })
const ROOT = join(import.meta.dir, '../../../../infra/dev/fixtures')
const EXPECTED = JSON.parse(readFileSync(join(import.meta.dir, values.rules), 'utf8')) as Record<string, Rule[]>
const COMMIT = 'a'.repeat(40)

/** The files of each repository, which is a folder of the fixtures. */
const trees = new Map(
  [...new Set(Object.keys(EXPECTED).map((path) => path.slice(0, path.indexOf('/'))))].map((repository) => {
    const all = (readdirSync(join(ROOT, repository), { recursive: true }) as string[]).map((p) => p.replaceAll('\\', '/'))
    const paths = all.filter((p) => statSync(join(ROOT, repository, p)).isFile()).sort()
    return [repository, { commit: COMMIT, paths, byBase: Map.groupBy(paths, (path) => path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '').toLowerCase()) }] as const
  }),
)
const files: CodeFiles = {
  text: async ({ repositoryId, path }) => (repositoryId !== null && trees.get(repositoryId)!.paths.includes(path) ? readFileSync(join(ROOT, repositoryId, path), 'utf8') : 'code_gone'),
  tree: async (repositoryId) => trees.get(repositoryId)!,
}

/** What was written by hand, by the id of its row, and the rows as the product keeps them. */
const all = new Map<string, Rule>()
let rows: VerdictRow[] = []
for (const [file, rules] of Object.entries(EXPECTED)) {
  const lines = readFileSync(join(ROOT, file), 'utf8').split('\n')
  const repository = file.slice(0, file.indexOf('/'))
  const path = file.slice(repository.length + 1)
  for (const rule of rules) {
    const from = lines.flatMap((l, i) => (l.includes(rule.at) ? [i + 1] : []))
    if (from.length !== 1) {
      console.error(`${file}: ${from.length} lines have the words "${rule.at}". The code or ${values.rules} changed.`)
      process.exit(2)
    }
    const id = `r${rows.length + 1}`
    all.set(id, rule)
    rows.push({
      id, projectId: 'p', runId: 'r', recoveryDocumentId: null, documentId: 'd', ruleId: null, position: rows.length, anchor: null, under: `Old system, ${path.slice(path.lastIndexOf('/') + 1)}`,
      text: rule.text, beforeKey: wordingKey(rule.text), wordingKey: wordingKey(rule.text), code: [{ repositoryId: repository, repository, path, commit: COMMIT, from: from[0]!, to: from[0]! + rule.lines - 1 }], codeKey: id,
      state: 'check', reason: null, rounds: NEW_COURSE.rounds, tries: NEW_COURSE.tries, askedMore: NEW_COURSE.askedMore, needs: null, versions: [{ text: rule.text, verdict: null, says: '', why: '', needs: null, at: null }],
      verdict: null, commitSha: null, checkedAt: null, toPlace: null, placeError: null, suggestionId: null, pointId: null, decidedBy: null, decidedAt: null, createdAt: new Date(0),
    })
  }
}
const model = modelOf(values)
if (!model) {
  console.error(`${values.key} is not set, or --kind or --prices is wrong. Only a key of your own counts, never one of a customer.`)
  process.exit(2)
}

const usage = { inputTokens: 0, outputTokens: 0, costUsd: 0, questions: 0 }
async function askAbout(batch: readonly VerdictRow[], step: 'check' | 'rewrite'): Promise<VerdictRow[]> {
  const code = await codeOfRules(files, batch)
  const keyed = batch.map((row, i) => ({ key: `R${i + 1}`, row }))
  const rules = keyed.map(({ key, row }): RuleToCheck => ({ key, text: row.text, under: row.under, code: code.of.get(row.id)! }))
  const language = 'English'
  const readingOf = (row: VerdictRow) => {
    const { verdict, says, why } = row.versions.at(-1)!
    return { verdict: verdict ?? 'wrong', says, why } as const
  }
  const prompt = step === 'check' ? buildCheckRulesPrompt({ rules, code: code.blocks, language }) : buildRewriteRulesPrompt({ rules: rules.map((r, i) => ({ ...r, reading: readingOf(batch[i]!) })), code: code.blocks, language })
  const answer = await askModel(model!, prompt)
  for (const k of ['inputTokens', 'outputTokens', 'costUsd'] as const) usage[k] += answer[k]
  usage.questions++
  const keys = keyed.map((k) => k.key)
  const readings = step === 'check' ? parseCheckRulesReply(answer.text, keys) : null
  const texts = step === 'rewrite' ? parseRewriteRulesReply(answer.text, keys) : null
  console.error(`${step}: ${(readings ?? texts)?.size ?? 'no'} of ${batch.length} rules answered`)
  return Promise.all(
    keyed.map(async ({ key, row }) => {
      if (step === 'rewrite') return withRewriting(row, texts?.get(key) ?? null)
      const reading = readings?.get(key) ?? null
      const found = !!reading?.needs && !row.askedMore && (await neededCode(files, row, reading.needs)).length > 0
      return withReading(row, reading, { at: new Date(0), commit: COMMIT, isConfirmed: false, found })
    }),
  )
}

const first = new Map<string, VerdictRow>()
for (let isOpen = true; isOpen; ) {
  isOpen = false
  for (const step of ['check', 'rewrite'] as const) {
    let waiting = rows.filter((r) => r.state === step)
    isOpen ||= waiting.length > 0
    const batches: VerdictRow[][] = []
    while (waiting.length > 0) {
      const batch = firstBatch(waiting)
      batches.push(batch)
      waiting = waiting.filter((r) => !batch.includes(r))
    }
    const now = new Map((await atOnce(8, batches, (batch) => askAbout(batch, step))).flat().map((r) => [r.id, r]))
    rows = rows.map((r) => now.get(r.id) ?? r)
    for (const r of rows) if (!first.has(r.id) && r.versions[0]!.verdict !== null) first.set(r.id, r)
  }
}

const isFault = (r: VerdictRow | undefined) => r?.versions[0]!.verdict === 'wrong' || r?.versions[0]!.verdict === 'not_whole'
const wrong = rows.filter((r) => all.get(r.id)!.wrong)
const right = rows.filter((r) => !all.get(r.id)!.wrong)
const found = wrong.filter((r) => isFault(first.get(r.id)))
const alarms = right.filter((r) => isFault(first.get(r.id)))
const unsure = rows.filter((r) => first.get(r.id)?.versions[0]!.verdict === 'cannot_tell')
const agree = rows.filter((r) => r.state === 'agrees')
const corrected = wrong.filter((r) => r.state === 'agrees' && r.text !== r.versions[0]!.text && new RegExp(all.get(r.id)!.must!, 'i').test(r.text))
/** A rule that was right, and that agents wrote again: it may only have become longer. */
const touched = right.filter((r) => r.state === 'agrees' && r.text !== r.versions[0]!.text)
if (values.show) {
  for (const r of rows) {
    const rule = all.get(r.id)!
    if (!rule.wrong && r.versions.length === 1 && r.state === 'agrees') continue
    console.log(`\n${r.code[0]!.path}:${r.code[0]!.from} ${rule.wrong ? `wrong on purpose (${rule.wrong})` : 'right by hand'} -> ${r.state}${r.reason ? ` ${r.reason}` : ''}`)
    for (const v of r.versions) console.log(`   ${v.verdict}: ${v.text}\n      ${v.why || v.says}${v.needs ? ` Needs ${v.needs}.` : ''}`)
  }
}
const share = (n: number, of: number) => `${n} of ${of} (${((100 * n) / Math.max(1, of)).toFixed(1)} %)`
console.log(`
| Measured | Result |
|---|---|
| Model | ${values.model} |
| Rules, wrong on purpose | ${rows.length}, ${wrong.length} |
| Wrong ones found by the first reader | ${share(found.length, wrong.length)} |
| Right ones called wrong or not whole | ${share(alarms.length, right.length)} |
| The first reader could not tell | ${unsure.length} |
| Agree with the code in the end | ${share(agree.length, rows.length)} |
| For a person | ${rows.filter((r) => r.state === 'person').length} |
| Wrong ones that have the right words in the end | ${share(corrected.length, wrong.length)} |
| Right ones that agents wrote again | ${touched.length} |
| Questions, tokens in, out | ${usage.questions}, ${usage.inputTokens}, ${usage.outputTokens} |
| Cost, and for one rule | US$${usage.costUsd.toFixed(4)}, US$${(usage.costUsd / rows.length).toFixed(5)} |`)
process.exit(found.length >= (13 / 15) * wrong.length && alarms.length <= right.length / 15 && agree.length >= 0.95 * rows.length ? 0 : 1)
