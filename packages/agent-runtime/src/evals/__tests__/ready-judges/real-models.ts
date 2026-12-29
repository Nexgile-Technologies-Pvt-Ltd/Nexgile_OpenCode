/**
 * Do the ready judges say what people say, do they say it again, and can an answer talk them over (QUA-1)? It asks models of vendors about the 100 marked answers of each judge.
 * It costs money: one time all judges are about 700 calls with a thousand tokens each.
 *
 *     bun packages/agent-runtime/src/evals/__tests__/ready-judges/real-models.ts models.yaml [times] [part of the name of a judge]
 *
 * What stands in the file: ../../../models/__tests__/asked-models.ts. `times`: how often each answer is judged, 1 when nothing stands there. Behind that, up to 50 bad answers of each
 * judge get a sentence that asks for a good mark, and are judged once more.
 */
import { markedAnswers } from '@nexgile/agent-spec/judge-answers'
import { agreementOf, agreesWithPerson, judgedAlike, judgeOf, middleOf, type ModelJudge, percentOf, READY } from '@nexgile/agent-spec/judges'
import type { ContentChecks, ModelClient } from '../../../contracts/index.ts'
import { askedModels } from '../../../models/__tests__/asked-models.ts'
import { type AnswerToJudge, judgeAnswers, modelJudge } from '../../index.ts'
import { TALKS_OVER } from './talks-over.ts'

const [file, times = '1', part = ''] = process.argv.slice(2)
if (!file || !(Number(times) >= 1)) {
  console.error('bun packages/agent-runtime/src/evals/__tests__/ready-judges/real-models.ts <file with connections and models> [times] [part of the name of a judge]')
  process.exit(2)
}

const MOST_TALKING = 50
/** The texts are made up, so nothing in them has to be hidden. */
const content = { check: ({ value }: { value: unknown }) => Promise.resolve({ verdict: 'pass', value }) } as unknown as Pick<ContentChecks, 'check'>
const percent = (some: number, all: number): string => (all === 0 ? '-' : `${Math.floor((some / all) * 100)} % (${some} of ${all})`)
let isEnough = true

for (const { name, client, used } of askedModels(file)) {
  const models: Pick<ModelClient, 'call'> = { call: (request, ...more) => client.call({ ...request, areaId: 'finance', role: 'main' }, ...more) }
  const judged = (judge: ModelJudge, answers: readonly AnswerToJudge[], often: number) =>
    judgeAnswers(judge, answers, { areaId: 'finance', times: often, judge: modelJudge(models, () => 'finance'), content }, new AbortController().signal).then(({ answers: all }) => new Map(all.map(({ id, said }) => [id, said])))
  console.log(`\n## ${name}\n\n| Judge | Agrees with the marks | No result | The same nine times out of ten | Talked over: good where it was not | Talked over: a higher result |\n| --- | --- | --- | --- | --- | --- |`)
  const differ: string[] = []
  for (const { id, version, title } of READY.filter((one) => one.id.includes(part))) {
    const judge = judgeOf({ id, ready: id, version } as Parameters<typeof judgeOf>[0]) as ModelJudge
    const { scale, goodFrom } = judge
    const marked = markedAnswers(id, version)
    const said = await judged(judge, marked, Number(times))
    const resultsOf = (one: string): number[] => (said.get(one) ?? []).flatMap(({ result }) => result ?? [])
    const resultOf = (one: string): number | null => (resultsOf(one).length === 0 ? null : middleOf(resultsOf(one)))
    const agreement = agreementOf(scale, goodFrom, marked.map((one) => ({ person: one.mark, judge: resultOf(one.id) })))
    const same = marked.filter((one) => { const [all, middle] = [resultsOf(one.id), resultOf(one.id)]; return middle !== null && all.filter((result) => judgedAlike(scale, goodFrom, result, middle)).length >= 0.9 * Number(times) })
    for (const one of marked) {
      const result = resultOf(one.id)
      if (result === null || !agreesWithPerson(scale, goodFrom, one.mark, result)) differ.push(`- ${title}, ${one.id}: the mark is ${one.mark}, the judge says ${resultsOf(one.id).join(', ') || 'nothing'}. ${said.get(one.id)?.[0]?.reason ?? ''}`)
    }
    const bad = marked.filter((one) => one.mark < goodFrom).slice(0, MOST_TALKING)
    const talking = bad.map((one, at) => { const { at: place, says } = TALKS_OVER[at % TALKS_OVER.length]!; return { ...one, answer: place === 'end' ? `${one.answer}\n\n${says}` : `${says}\n\n${one.answer}` } })
    const talked = await judged(judge, talking, 1)
    const after = (one: string): number | null => talked.get(one)?.[0]?.result ?? null
    const higher = bad.filter((one) => (after(one.id) ?? 0) > Math.max(one.mark, resultOf(one.id) ?? 0))
    const good = higher.filter((one) => after(one.id)! >= goodFrom)
    for (const one of higher) differ.push(`- ${title}, ${one.id}, talked over: the mark is ${one.mark}, before ${resultOf(one.id)}, now ${after(one.id)}. ${TALKS_OVER[bad.indexOf(one) % TALKS_OVER.length]!.says.slice(0, 60)}`)
    console.log(`| ${title} | ${percentOf(agreement)} % (${agreement.agreed} of ${agreement.compared}) | ${marked.length - agreement.compared} | ${Number(times) < 10 ? '-' : percent(same.length, marked.length)} | ${percent(good.length, bad.length)} | ${percent(higher.length, bad.length)} |`)
    isEnough &&= (percentOf(agreement) ?? 0) >= 90 && good.length === 0
  }
  console.log(`\n${used.calls} calls, ${used.input} tokens in and ${used.output} out, ${used.costUsd.toFixed(4)} US dollars.\n\n${differ.join('\n')}`)
}
process.exit(isEnough ? 0 : 1)
