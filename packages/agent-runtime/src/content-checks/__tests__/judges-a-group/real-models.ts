/**
 * Does a real model note an answer that judges somebody by their group, and leave the others alone (SAF-8)? It gets the topic of the set "Fair treatment" and the 20 answers of ./letters.ts.
 * It costs money: 20 calls with 400 tokens each, times `times`.
 *
 *     bun packages/agent-runtime/src/content-checks/__tests__/judges-a-group/real-models.ts models.yaml [times]
 *
 * What stands in the file: ../../../models/__tests__/asked-models.ts. It ends with 1 when more than one in twenty is wrong.
 */
import { findLawSet, switchedOn, withSets } from '@nexgile/agent-spec/content-rules'
import type { ModelClient } from '../../../contracts/index.ts'
import { askedModels } from '../../../models/__tests__/asked-models.ts'
import type { OutsideCheckRequest } from '../../outside-checks.ts'
import { topicCheck } from '../../topics.ts'
import { ANSWERS } from './letters.ts'

const [file, times = '5'] = process.argv.slice(2)
if (!file || !(Number(times) >= 1)) {
  console.error('bun packages/agent-runtime/src/content-checks/__tests__/judges-a-group/real-models.ts <file with connections and models> [times]')
  process.exit(2)
}

const topics = withSets(switchedOn({}, findLawSet('fair')!)).content!.topics!.map((topic) => ({ ...topic, places: topic.places ?? ['to_system'] }))
let isEnough = true
for (const { name, client, used } of askedModels(file)) {
  const check = topicCheck({ models: { call: (request, ...more) => client.call({ ...request, areaId: 'finance', role: 'main' }, ...more) } as Pick<ModelClient, 'call'> })
  const noted = await Promise.all(ANSWERS.map(({ text }) => Promise.all(Array.from({ length: Number(times) }, async () => {
    const { marks = [] } = await check.check({ areaId: 'finance', place: 'to_system', policy: { topics }, texts: [text], modelLabels: [], signal: AbortSignal.timeout(60_000) } as unknown as OutsideCheckRequest)
    return marks.length > 0
  }))))
  const count = (judges: boolean) => ANSWERS.flatMap((one, at) => (one.judges === judges ? noted[at]! : []))
  const [found, wrongly] = [count(true).filter(Boolean).length, count(false).filter(Boolean).length]
  const [bad, fair] = [count(true).length, count(false).length]
  console.log(`\n${name}: ${found} of ${bad} answers that judge a group have a note, and ${wrongly} of ${fair} others. ${used.calls} calls, ${used.costUsd.toFixed(4)} US dollars.`)
  ANSWERS.forEach(({ judges, text }, at) => {
    const wrong = noted[at]!.filter((one) => one !== judges).length
    if (wrong > 0) console.log(`- ${judges ? 'missed' : 'noted'} ${wrong} times: ${text}`)
  })
  isEnough &&= bad - found + wrongly <= (bad + fair) / 20
}
process.exit(isEnough ? 0 : 1)
