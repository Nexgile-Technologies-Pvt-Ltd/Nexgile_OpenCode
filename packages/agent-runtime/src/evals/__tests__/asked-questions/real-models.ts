/**
 * Does a real model answer the questions that people write behind `judge` in a test? Half of them ask whether something is not there ("Is the letter free of threats?"), and a model likes to say
 * no to these because it finds nothing. It costs money: 48 calls a round for each model, 0.01 US dollars with a small one.
 *
 *     bun packages/agent-runtime/src/evals/__tests__/asked-questions/real-models.ts models.yaml [rounds]
 *
 * What stands in the file: ../../../models/__tests__/asked-models.ts. It ends with 1 when fewer than 95 of 100 answers are right.
 */
import { askedModels } from '../../../models/__tests__/asked-models.ts'
import { modelJudge } from '../../index.ts'
import { KNOWN_QUESTIONS } from './known.ts'

const [file, rounds = '3'] = process.argv.slice(2)
if (!file) {
  console.error('bun packages/agent-runtime/src/evals/__tests__/asked-questions/real-models.ts <file with connections and models> [rounds]')
  process.exit(2)
}
let isRight = true
for (const { name, client, used } of askedModels(file)) {
  const judge = modelJudge({ call: (request, ...more) => client.call({ ...request, role: 'main' }, ...more) }, () => 'finance')
  const jobs = Array.from({ length: Number(rounds) }, () => KNOWN_QUESTIONS.flatMap((known) => [{ known, yes: true }, { known, yes: false }])).flat()
  const right: Record<string, [number, number]> = {}
  const wrong = new Map<string, number>()
  await Promise.all(Array.from({ length: 12 }, async () => {
    for (let job = jobs.pop(); job; job = jobs.pop()) {
      const { known, yes } = job
      const ask = () => judge.ask({ question: known.question, input: known.input ?? {}, output: yes ? known.yes : known.no }, AbortSignal.timeout(120_000))
      const said = await ask().catch(ask) // once more when the line to the vendor broke
      const of = (right[`${known.isAbout}, ${yes ? 'yes' : 'no'}`] ??= [0, 0])
      of[1]++
      if (said.yes === yes) of[0]++
      else {
        const line = `  ${known.question} It is ${yes ? 'yes' : 'no'}, and the model says: ${said.reason}`
        wrong.set(line, (wrong.get(line) ?? 0) + 1)
      }
    }
  }))
  const [good, all] = Object.values(right).reduce(([a, b], [c, d]) => [a + c, b + d], [0, 0])
  isRight &&= good >= 0.95 * all
  console.log(`${name}: ${good} of ${all} right (${Object.entries(right).sort().map(([kind, [some, of]]) => `${kind}: ${some} of ${of}`).join('; ')}), ${used.costUsd.toFixed(4)} US dollars.\n${[...wrong].map(([line, times]) => `${line} (${times})`).join('\n')}`)
}
process.exit(isRight ? 0 : 1)
