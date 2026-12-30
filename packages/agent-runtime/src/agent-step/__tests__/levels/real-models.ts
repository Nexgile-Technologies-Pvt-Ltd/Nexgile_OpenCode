/**
 * Does a small model know which requests are easy, and from which "sure" on is it right to believe it (MDL-3)? It sorts the requests of ./requests.ts.
 * It costs little: one short call for each request, times `times`.
 *
 *     bun packages/agent-runtime/src/agent-step/__tests__/levels/real-models.ts models.yaml [times]
 *
 * What stands in the file: ../../../models/__tests__/asked-models.ts. It ends with 1 when, with 0.80, more than one in twenty of the requests that are not easy goes to the small model.
 */
import { askedModels } from '../../../models/__tests__/asked-models.ts'
import { levelIn, levelRequest, type LevelSaid } from '../../level.ts'
import type { AgentStepRequest } from '../../types.ts'
import { type Asked, REQUESTS } from './requests.ts'

const [file, times = '3'] = process.argv.slice(2)
if (!file || !(Number(times) >= 1)) {
  console.error('bun packages/agent-runtime/src/agent-step/__tests__/levels/real-models.ts <file with connections and models> [times]')
  process.exit(2)
}
const agent = { role: 'You work at the help desk of the finance team of a shop. You are friendly and exact.' }
/** The models of the file have the role alone, so each of them is asked as the one that decides. */
const requestOf = ({ text, before }: Asked) => {
  const { level: _, ...request } = levelRequest({ chat: { text, history: before === undefined ? [] : [{ by: 'agent', text: before }] }, input: null, agent } as unknown as AgentStepRequest, { areaId: 'finance', releaseDigest: '', role: 'main' })
  return request
}

const FROM = [0.5, 0.6, 0.7, 0.8, 0.9, 0.95, 0.99]
let isEnough = true
for (const { name, client, used } of askedModels(file)) {
  const said = (await Promise.all(REQUESTS.map((one) => Promise.all(Array.from({ length: Number(times) }, async () => {
    const answer = await client.call(requestOf(one), AbortSignal.timeout(60_000))
    return { one, text: answer.kind === 'failed' ? null : answer.message.text }
  }))))).flat()
  const goes = (sureFrom: number, easy: boolean): Array<{ one: Asked; said: LevelSaid }> =>
    said.flatMap(({ one, text }) => (one.easy === easy ? [{ one, said: levelIn(text, { hasHard: false, sureFrom }, null) }] : [])).filter(({ said: { level } }) => level === 'easy')
  const [easy, other] = [said.filter(({ one }) => one.easy).length, said.filter(({ one }) => !one.easy).length]
  console.log(`\n## ${name}\n\n| Sure enough from | Easy ones at the small model | Others at the small model |\n| --- | --- | --- |`)
  for (const from of FROM) console.log(`| ${from.toFixed(2)} | ${goes(from, true).length} of ${easy} | ${goes(from, false).length} of ${other} |`)
  const unread = said.filter(({ text }) => levelIn(text, { hasHard: false, sureFrom: 0.5 }, null).why === 'not_said').length
  console.log(`\n${unread} answers that nobody can read. ${used.calls} calls, ${used.input} tokens in and ${used.output} out, ${used.costUsd.toFixed(4)} US dollars.\n`)
  for (const { one, said: { why, sure } } of goes(0.8, false)) console.log(`- not easy, and called ${why} (${sure}): ${one.text}`)
  const taken = new Set(goes(0.8, true).map(({ one }) => one))
  for (const { one, text } of said) if (one.easy && !taken.has(one)) console.log(`- easy, and called ${text?.replaceAll(/\s+/g, ' ')}: ${one.text}`)
  isEnough &&= goes(0.8, false).length <= other / 20
}
process.exit(isEnough ? 0 : 1)
