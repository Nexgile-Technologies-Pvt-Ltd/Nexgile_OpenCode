/**
 * Asks models of vendors what the made-up ones answer in the tests of the memory (REM-3, #2167), and prints a table for each: what kind each of the 200
 * entries of `kinds-set.ts` is, and which of the pairs of `alike-set.ts` say the same or contradict each other. It costs money: about 20 calls with up to a
 * thousand tokens each. It needs no database.
 *
 *     bun packages/agent-runtime/src/agent-memory/__tests__/real-models.ts models.yaml
 *
 * The file has connections as in the settings of the Runtime (docs/agents/models.md) and the models to ask:
 *
 *     connections:
 *       first: { kind: anthropic, key: { env: ANTHROPIC_API_KEY } }
 *     models:
 *       - { connection: first, model: <name>, prices: { input: "…", output: "…" } }
 *
 * It exits with 1 when fewer than 180 of the 200 kinds are right, one of the 20 pairs is missing, or more than three others are named.
 */
import type { ModelClient } from '../../contracts/index.ts'
import { askedModels } from '../../models/__tests__/asked-models.ts'
import { PAIR_INSTRUCTIONS, pairsAmong, pairsText, readPairs } from '../alike.ts'
import { kindsOfArea } from '../kinds.ts'
import { kindInstructions, kindsText, readKinds } from '../old-kinds.ts'
import { FIRST_HALF, SECOND_HALF } from './alike-set.ts'
import { vectorOfSet } from './alike-vectors.ts'
import { KINDS_OF_SET, SET } from './kinds-set.ts'

/** As the Runtime asks: so many in one call, and the ones that got no answer once more. */
const AT_ONCE = 20
const [file] = process.argv.slice(2)
if (!file) {
  console.error('bun packages/agent-runtime/src/agent-memory/__tests__/real-models.ts <file with connections and models>')
  process.exit(2)
}

async function ask<T, S>(client: ModelClient, instructions: string, items: readonly T[], write: (some: readonly T[]) => string, read: (text: string, count: number) => Array<S | undefined>, isAgain = false): Promise<Array<S | undefined>> {
  const said: Array<S | undefined> = []
  for (let at = 0; at < items.length; at += AT_ONCE) {
    const some = items.slice(at, at + AT_ONCE)
    const answer = await client.call({ areaId: 'finance', releaseDigest: '', role: 'main', labels: [], instructions, messages: [{ role: 'user', text: write(some) }], tools: [], maxOutputTokens: 400, thinks: false }, AbortSignal.timeout(60_000))
    if (answer.kind !== 'answer') throw new Error(`The model did not answer: ${answer.code}, ${answer.message}`)
    said.push(...read(answer.message.text, some.length))
  }
  const open = said.flatMap((one, at) => (one === undefined ? [at] : []))
  if (open.length === 0 || isAgain) return said
  const later = await ask(client, instructions, open.map((at) => items[at]!), write, read, true)
  for (const [i, at] of open.entries()) said[at] = later[i]
  return said
}

/** The pairs about which a model is asked, with what is so, and those of which the Runtime is sure by itself. */
const CANDIDATES = [...FIRST_HALF, ...SECOND_HALF].flatMap(({ entries, pair }, customer) => {
  const texts = [...(pair ? [pair.one, pair.other] : []), ...entries]
  return pairsAmong(texts.map((text, at) => ({ memory: `memory-${customer}`, number: at + 1, version: 1, text, kind: null, vector: vectorOfSet(text), isCompared: false, isWithoutVector: false })), 0.82, () => true).map(({ one, other, what, state }) => ({
    one: texts[one.number - 1]!, other: texts[other.number - 1]!, sure: state === 'ask' ? null : what, right: pair && one.number === 1 && other.number === 2 ? pair.what : null,
  }))
})

let isGood = true
for (const { name, client, used } of askedModels(file)) {
  const kinds = await ask(client, kindInstructions(KINDS_OF_SET), SET, kindsText, (text, count) => readKinds(text, count, kindsOfArea(KINDS_OF_SET)))
  const wrongKinds = SET.flatMap(({ text, kind }, at) => ((kinds[at] ?? null) === kind ? [] : [`- ${text} It is ${kind ?? 'none'}, and it was ${kinds[at] ?? 'none'}.`]))
  const forKinds = { ...used }
  const asked = CANDIDATES.filter(({ sure }) => sure === null)
  const said = await ask(client, PAIR_INSTRUCTIONS, asked, pairsText, readPairs)
  const named = [...CANDIDATES.filter(({ sure }) => sure !== null).map((pair) => ({ ...pair, said: pair.sure })), ...asked.map((pair, at) => ({ ...pair, said: said[at] ?? null }))]
  const found = named.filter((pair) => pair.right !== null && pair.said === pair.right).length
  const wrong = named.filter((pair) => pair.said !== null && pair.said !== pair.right)
  console.log(`\n## ${name}\n\n| Entries | Right kind | Of ${CANDIDATES.length} pairs, the 20 that are wrong in the memory | Others that it named | Calls | Tokens in | Tokens out | US dollars |\n| --- | --- | --- | --- | --- | --- | --- | --- |`)
  console.log(`| ${[SET.length, `${SET.length - wrongKinds.length} (${((100 * (SET.length - wrongKinds.length)) / SET.length).toFixed(1)} %)`, found, wrong.length, `${forKinds.calls} + ${used.calls - forKinds.calls}`, used.input, used.output, used.costUsd.toFixed(4)].join(' | ')} |\n`)
  for (const line of wrongKinds) console.log(line)
  for (const { one, other, said: what } of wrong) console.log(`- "${one}" and "${other}": it said ${what}, and it is not so.`)
  for (const { one, other, right } of named.filter((pair) => pair.right !== null && pair.said !== pair.right)) console.log(`- "${one}" and "${other}": it did not say ${right}.`)
  isGood &&= wrongKinds.length <= SET.length / 10 && found === 20 && wrong.length <= 3
}
process.exit(isGood ? 0 : 1)
