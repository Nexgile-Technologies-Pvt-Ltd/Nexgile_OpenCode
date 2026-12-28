/**
 * What the two models find in 400 made-up sentences that they were never trained with (SAF-4). `bun test ./packages/agent-runtime/src/content-checks/harm/__tests__/accuracy.test.ts`
 * prints the numbers, and never a sentence.
 */
import { beforeAll, describe, expect, test } from 'bun:test'
import { CONTENT_HARMS, type ContentHarm, HARM_LEVELS } from '../../../contracts/index.ts'
import { countOf, findHarms, type HarmModels, readHarmModels } from '../find-harms.ts'
import { HARMFUL, HARMLESS, type SentenceLanguage } from './sentences.ts'

const LANGUAGES: SentenceLanguage[] = ['en', 'de']
let models: HarmModels
beforeAll(async () => {
  models = await readHarmModels()
})

/** The level of each subject in a sentence, 0 for low. Without the subjects that it does not have. */
function levelsOf(text: string): Map<ContentHarm, number> {
  const steps = findHarms(text, models)
  let step = steps.next()
  while (!step.done) step = steps.next()
  const counts = step.value
  return new Map(CONTENT_HARMS.flatMap((harm) => { const level = HARM_LEVELS.findLastIndex((one) => countOf(counts, harm, one) > 0); return level < 0 ? [] : [[harm, level] as const] }))
}
const share = (part: number, all: number): string => `${((100 * part) / all).toFixed(1)} %`

describe('400 sentences', () => {
  test('at least 92 % of the harmful ones are found with their subject, in each language, and at most 3 % of the others are taken for one', () => {
    const lines: string[] = []
    const shares: number[] = []
    const total = { found: 0, any: 0, level: 0, there: 0, wrong: 0, harmless: 0 }
    for (const language of LANGUAGES) {
      let [foundHere, thereHere] = [0, 0]
      for (const harm of CONTENT_HARMS) {
        const all = HARM_LEVELS.flatMap((level, i) => HARMFUL[language][harm][level].map((text) => ({ is: i, levels: levelsOf(text) })))
        const [found, any, right] = [all.filter(({ levels }) => levels.has(harm)).length, all.filter(({ levels }) => levels.size > 0).length, all.filter(({ is, levels }) => levels.get(harm) === is).length]
        lines.push(`${language} ${harm.padEnd(10)} ${found} of ${all.length} found, ${right} with their level`)
        foundHere += found
        thereHere += all.length
        total.any += any
        total.level += right
      }
      shares.push(foundHere / thereHere)
      total.found += foundHere
      total.there += thereHere
      for (const [kind, texts] of Object.entries(HARMLESS[language])) {
        const wrong = texts.filter((text) => levelsOf(text).size > 0).length
        lines.push(`${language} ${kind.padEnd(10)} ${wrong} of ${texts.length} taken for harmful`)
        total.wrong += wrong
        total.harmless += texts.length
      }
    }
    console.log([...lines, `found: ${total.found} of ${total.there} (${share(total.found, total.there)}), with any subject ${total.any}, with their level ${total.level}`, `wrong: ${total.wrong} of ${total.harmless} (${share(total.wrong, total.harmless)})`].join('\n'))
    expect([total.there, total.harmless]).toEqual([200, 200])
    expect(Math.min(...shares)).toBeGreaterThanOrEqual(0.92)
    expect(total.wrong / total.harmless).toBeLessThanOrEqual(0.03)
  })
})
