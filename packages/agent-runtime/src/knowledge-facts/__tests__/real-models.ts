/**
 * Lets models of vendors read the 20 documents of `company.ts` and answer the 40 questions, and prints a table for each. It costs money: about 100 calls with
 * one to two thousand tokens each.
 *
 *     TEST_DATABASE_URL=postgres://… bun packages/agent-runtime/src/knowledge-facts/__tests__/real-models.ts models.yaml
 *
 * The file has connections as in the settings of the Runtime (docs/agents/models.md) and the models to ask:
 *
 *     connections:
 *       first: { kind: anthropic, key: { env: ANTHROPIC_API_KEY } }
 *     models:
 *       - { connection: first, model: <name>, prices: { input: "…", output: "…" } }
 *
 * It exits with 1 when fewer than 36 of the 40 answers are right, or one of them is wrong.
 */
import { askedModels } from '../../models/__tests__/asked-models.ts'
import { DOCUMENTS } from './company.ts'
import { approveAll, askAll, joinAll } from './measure.ts'
import { AREA, EDDIE, factsWorld } from './world.ts'

const [file] = process.argv.slice(2)
if (!file) {
  console.error('bun packages/agent-runtime/src/knowledge-facts/__tests__/real-models.ts <file with connections and models>')
  process.exit(2)
}

let isGood = true
for (const { name, client, used } of askedModels(file)) {
  const w = await factsWorld({ drafts: { models: client } })
  try {
    const base = await w.company('company')
    await w.facts.begin(AREA, EDDIE, base, { sources: null, names: null, again: false }, 20)
    await w.readFacts()
    const { state, found, dropped, unread } = (await w.facts.view(AREA, EDDIE, base)).readings[0]!
    await approveAll(w, base)
    await joinAll(w, base)
    const outcomes = await askAll(w, base)
    const count = (end: string) => outcomes.filter((one) => one.end === end).length
    console.log(`\n## ${name}\n\n| Documents | Reading | Facts found (40 are right) | Not taken over | Not read | Questions | Right | Not said | Wrong |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- |`)
    console.log(`| ${[DOCUMENTS.length, state, found, dropped, unread, outcomes.length, count('right'), count('not_said'), count('wrong')].join(' | ')} |`)
    console.log(`\n${used.calls} calls, ${used.input} tokens in and ${used.output} out, ${used.costUsd.toFixed(4)} US dollars.`)
    for (const { question, end, said } of outcomes.filter((one) => one.end !== 'right')) console.log(`- ${end}: ${question.question} It should be ${JSON.stringify(question.right)}, and it was ${JSON.stringify(said.cannot ?? said.answers.map(({ thing }) => thing.name))}.`)
    isGood &&= count('right') >= 36 && count('wrong') === 0
  } finally {
    await w.drop()
  }
}
process.exit(isGood ? 0 : 1)
