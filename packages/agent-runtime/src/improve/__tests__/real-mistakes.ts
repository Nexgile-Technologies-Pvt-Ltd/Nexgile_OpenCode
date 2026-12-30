/**
 * Does a real model see whether a mistake that people have named is in an answer (QUA-5)? It gets the answers of ./known-mistakes.ts, each so many times.
 * It costs money: one short question for each, about half a US cent for all of them with a large model.
 *
 *     bun packages/agent-runtime/src/improve/__tests__/real-mistakes.ts models.yaml [times]
 *
 * What stands in the file: ../../models/__tests__/asked-models.ts. It ends with 1 when a model is right in fewer than nine of ten.
 */
import { askedModels } from '../../models/__tests__/asked-models.ts'
import { isMistakeThere } from '../mistake.ts'
import { KNOWN } from './known-mistakes.ts'

const [file, times = '2'] = process.argv.slice(2)
if (!file || !/^[1-9]\d?$/.test(times)) {
  console.error('bun packages/agent-runtime/src/improve/__tests__/real-mistakes.ts <file with connections and models> [times]')
  process.exit(2)
}
const TOLD = '# Answers letters\n\nYou answer the letters of customers.\n\nAnswer the question of the customer, in full sentences.\nAnswer in the language of the letter.'

let isEnough = true
for (const { name, client } of askedModels(file)) {
  const jobs = KNOWN.flatMap((known) => Array.from({ length: Number(times) }, () => known))
  const wrong = new Map<string, number>()
  let [next, usd, right] = [0, 0, 0]
  const worker = async (): Promise<void> => {
    for (let one = jobs[next++]; one; one = jobs[next++]) {
      const { mistake, letter, answer, found, isThere } = one
      const output = { result: { answer }, written: [{ agent: 'writer', output: { answer } }], did: [] }
      const said = await isMistakeThere({ call: (request, ...more) => client.call({ ...request, areaId: 'finance', role: 'main' }, ...more) }, { mistake, told: TOLD, input: { letter }, output, found, labels: [] }, AbortSignal.timeout(120_000)).catch((error: Error) => error)
      if (!(said instanceof Error)) usd += Number(said.costUsd)
      if (!(said instanceof Error) && said.isThere === isThere) right++
      else {
        const text = `${said instanceof Error ? said.message : isThere ? 'it is there, and was not seen' : 'it is not there, and was seen'}: ${mistake} | ${answer.replaceAll('\n', ' ').slice(0, 80)}`
        wrong.set(text, (wrong.get(text) ?? 0) + 1)
      }
    }
  }
  await Promise.all(Array.from({ length: 16 }, worker))
  console.log(`\n${name}: right ${right} of ${jobs.length} times, ${usd.toFixed(4)} US dollars.`)
  for (const [text, count] of wrong) console.log(`- ${count} times: ${text}`)
  isEnough &&= right >= 0.9 * jobs.length
}
process.exit(isEnough ? 0 : 1)
