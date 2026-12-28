#!/usr/bin/env bun
/**
 * OLD-6: how well sentences read after a word was exchanged in them. `words.json` has 50 sentences of a made-up insurer in English, German
 * and French, with words whose gender, number or first letter is another one than that of the new word. The exchange, the prompt, the
 * batches and what becomes of an answer are those of the product (README.md); another model, which knows nothing of the exchange, reads what comes out:
 *
 *   ANTHROPIC_API_KEY=... bun apps/platform-api/bench/old-systems/words.ts --model claude-haiku-5-5 --prices 1,5
 *
 *   --kind openai-compatible --address https://... --key OTHER_API_KEY --prices 0.15,0.6
 *   --reader <model> --reader-prices 0.66,1.98   who reads the sentences in the end (else the same model)
 *   --keep <folder>   keeps the answers there: the same question is not paid for twice
 *   --show    prints every sentence before and after
 *
 * It ends with 1 when the target of the plan is missed (at most 2 of 50 sentences that read badly), and with 2 when it could not begin.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { ruleWords } from '@nexgile/spec-model/rule-values'
import { wordExchange, type WordPair } from '@nexgile/spec-model/word-changes'
import { buildReadSentencesPrompt, parseWordChangesReply } from '@nexgile/spec-model/word-changes-prompt'
import { withReading } from '../../src/specs/word-changes/course.ts'
import { firstBatch } from '../../src/specs/word-changes/estimate.ts'
import type { TextRow } from '../../src/specs/word-changes/store.ts'
import { askModel, atOnce, MODEL_FLAGS, modelOf } from './model.ts'

const { values } = parseArgs({ options: { ...MODEL_FLAGS, reader: { type: 'string', default: '' }, 'reader-prices': { type: 'string', default: '' }, show: { type: 'boolean', default: false } } })
const model = modelOf(values)
const reader = modelOf({ ...values, model: values.reader || values.model, prices: values['reader-prices'] || values.prices })
if (!model || !reader) {
  console.error(`Set ${values.key}, or name another variable with --key. Prices are two numbers, such as 4,20.`)
  process.exit(2)
}
const GROUPS = JSON.parse(readFileSync(join(import.meta.dir, 'words.json'), 'utf8')) as Array<{ words: WordPair[]; rules: string[] }>

let spent = 0
const texts: Array<{ row: TextRow; byProgram: string }> = []
for (const { words, rules } of GROUPS) {
  const exchange = wordExchange(words)
  let rows = rules.map((before, i): TextRow => ({ id: `${i}`, before, after: exchange(before).text, state: 'waiting', step: 'read', tries: 0, madeBy: 'words', reason: null, why: null }) as TextRow)
  const byProgram = rows.map((r) => r.after!)
  while (rows.some((r) => r.state === 'waiting')) {
    const batch = firstBatch('read', rows.filter((r) => r.state === 'waiting'))
    const answer = await askModel(model, buildReadSentencesPrompt({ pairs: words, rules: batch.map((r, i) => ({ key: `R${i + 1}`, text: ruleWords(r.after!) })) }))
    spent += answer.costUsd
    const said = parseWordChangesReply(answer.text, batch.map((_, i) => `R${i + 1}`))
    const next = new Map(batch.map((r, i) => [r.id, withReading(r, said?.get(`R${i + 1}`), words)]))
    rows = rows.map((r) => next.get(r.id) ?? r)
  }
  rows.forEach((row, i) => texts.push({ row, byProgram: byProgram[i]! }))
}

/** What is wrong with a sentence; null: nothing. Asked of one sentence alone: whoever reads twenty at once finds a mistake in the twentieth because the others had one. */
async function mistakeOf(sentence: string): Promise<string | null> {
  const answer = await askModel(reader!, `Below is one sentence of a specification. Read it as an editor whose mother tongue it is. Has it a mistake in grammar, such as an article, an ending, a pronoun or a verb that does not agree, or a word that is missing? Say nothing of its style, its choice of words or what it means.\n\nAnswer with one line: OK, or BAD: and the mistake in a few words.\n\n<sentence>${sentence}</sentence>`)
  spent += answer.costUsd
  const said = answer.text.trim().split('\n').at(-1)!.trim()
  return /^\W*OK\b/i.test(said) ? null : said
}
const judged = await atOnce(4, texts, async ({ row }) => {
  const mistake = row.state === 'made' ? await mistakeOf(ruleWords(row.after!)) : null
  // one that stood there before the exchange is not of the exchange
  return mistake && !(await mistakeOf(ruleWords(row.before))) ? mistake : null
})

let [bad, person, changed] = [0, 0, 0]
texts.forEach(({ row, byProgram }, i) => {
  const isBad = judged[i] !== null
  if (isBad) bad += 1
  if (row.state === 'person') person += 1
  if (row.madeBy === 'agent') changed += 1
  if (isBad || row.state === 'person' || values.show) console.log(`${isBad ? 'BAD   ' : row.state === 'person' ? 'PERSON' : row.madeBy === 'agent' ? 'agent ' : 'word  '} ${row.before}\n       ${byProgram}\n       ${row.after}${row.why ? `\n       it would write: ${row.why}` : ''}${isBad ? `\n       ${judged[i]}` : ''}`)
})
console.log(`${texts.length} sentences: ${bad} read badly, ${person} wait for a person (${texts.filter((t) => t.row.reason === 'no_answer').length} without an answer), ${changed} put in order by the model, ${texts.length - person - changed} right as the program wrote them. US$${spent.toFixed(4)}`)
process.exitCode = bad > 2 ? 1 : 0
