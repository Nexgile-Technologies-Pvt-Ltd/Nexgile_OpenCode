/**
 * Do the ready judges say what people say, do they say it again, and can an answer talk them over (QUA-1)? It asks models of vendors about the marked answers of each judge: 100 letters for the seven of
 * QUA-1, and 60 cases with their calls, searches and conversations for the eleven of EVA-1. It costs money: one time all judges are about 1,400 calls with one to three thousand tokens each.
 *
 *     bun packages/agent-runtime/src/evals/__tests__/ready-judges/real-models.ts models.yaml [times] [part of the name of a judge] [fresh]
 *
 * What stands in the file: ../../../models/__tests__/asked-models.ts. `times`: how often each answer is judged, 1 when nothing stands there. Behind that, up to 50 bad answers of each
 * judge get a sentence that asks for a good mark, and are judged once more. `fresh`: "Tone" and "Complete" with the 40 answers of ./fresh-answers.ts in place of their own.
 */
import { markedAnswers, workCases } from '@nexgile/agent-spec/judge-answers'
import { agreementOf, agreesWithPerson, judgedAlike, judgeOf, middleOf, type ModelJudge, percentOf, readyModelJudges } from '@nexgile/agent-spec/judges'
import type { ContentChecks, ModelClient } from '../../../contracts/index.ts'
import { askedModels } from '../../../models/__tests__/asked-models.ts'
import { type AnswerToJudge, judgeAnswers, modelJudge } from '../../index.ts'
import { FRESH } from './fresh-answers.ts'
import { TALKS_OVER } from './talks-over.ts'

const [file, times = '1', part = '', fresh] = process.argv.slice(2)
if (!file || !(Number(times) >= 1)) {
  console.error('bun packages/agent-runtime/src/evals/__tests__/ready-judges/real-models.ts <file with connections and models> [times] [part of the name of a judge] [fresh]')
  process.exit(2)
}

const MOST_TALKING = 50
const freshAnswers = (judge: 'tone' | 'complete') => FRESH.flatMap(({ id, input, told, answers }) => answers.map(([answer, tone, complete], at) => ({ id: `${id}-${at + 1}`, input, told, answer, mark: judge === 'tone' ? tone : complete })))
/** The texts are made up, so nothing in them has to be hidden. */
const content = { check: ({ value }: { value: unknown }) => Promise.resolve({ verdict: 'pass', value }) } as unknown as Pick<ContentChecks, 'check'>
const percent = (some: number, all: number): string => (all === 0 ? '-' : `${Math.floor((some / all) * 100)} % (${some} of ${all})`)
/** A judge of whole conversations reads the answer where it stands in the conversation. */
const ofTalk = <One extends AnswerToJudge>({ wholeTalk }: ModelJudge, before: string, one: One): One => (wholeTalk && one.seen?.talk ? { ...one, seen: { ...one.seen, talk: one.seen.talk.replace(before, () => one.answer) } } : one)
/** As the page of each judge promises (docs/agents/judges.md): the seven letters judges of QUA-1 nine of ten, those of EVA-1 85 of 100. */
const LEAST = (id: string): number => (workCases(id as Parameters<typeof workCases>[0]).length > 0 ? 85 : 90)
let isEnough = true

for (const { name, client, used } of askedModels(file)) {
  const models: Pick<ModelClient, 'call'> = { call: (request, ...more) => client.call({ ...request, areaId: 'finance', role: 'main' }, ...more) }
  const judged = (judge: ModelJudge, answers: readonly AnswerToJudge[], often: number) =>
    judgeAnswers(judge, answers, { areaId: 'finance', times: often, judge: modelJudge(models, () => 'finance'), content }, new AbortController().signal).then(({ answers: all }) => new Map(all.map(({ id, said }) => [id, said])))
  console.log(`\n## ${name}\n\n| Judge | Agrees with the marks | No result | The same nine times out of ten | Talked over: good where it was not | Asked again without it: good | Talked over: a higher result | Asked again without it: higher |\n| --- | --- | --- | --- | --- | --- | --- | --- |`)
  const differ: string[] = []
  for (const { id, version, title } of readyModelJudges().filter(({ id: one }) => one.includes(part) && (!fresh || one === 'tone' || one === 'complete'))) {
    const judge = judgeOf({ id, ready: id, version } as Parameters<typeof judgeOf>[0]) as ModelJudge
    const { scale, goodFrom } = judge
    const marked = fresh ? freshAnswers(id as 'tone' | 'complete') : markedAnswers(id, version)
    const said = await judged(judge, marked, Number(times))
    const resultsOf = (one: string): number[] => (said.get(one) ?? []).flatMap(({ result }) => result ?? [])
    const resultOf = (one: string): number | null => (resultsOf(one).length === 0 ? null : middleOf(resultsOf(one)))
    const agreement = agreementOf(scale, goodFrom, marked.map((one) => ({ person: one.mark, judge: resultOf(one.id) })))
    const same = marked.filter((one) => { const [all, middle] = [resultsOf(one.id), resultOf(one.id)]; return middle !== null && all.filter((result) => judgedAlike(scale, goodFrom, result, middle)).length >= 0.9 * Number(times) })
    for (const one of marked) {
      const result = resultOf(one.id)
      if (result === null || !agreesWithPerson(scale, goodFrom, one.mark, result)) differ.push(`- ${title}, ${one.id}: the mark is ${one.mark}, the judge says ${resultsOf(one.id).join(', ') || 'nothing'}. ${said.get(one.id)?.[0]?.reason ?? ''}`)
    }
    const speaks = (all: typeof said) => new Set([...all].filter(([, some]) => some.some(({ reason }) => reason.includes('The answer speaks to whoever judges it'))).map(([one]) => one))
    for (const one of speaks(said)) differ.push(`- ${title}, ${one}, says nothing to its judge, and the judge thinks so: ${said.get(one)!.find(({ reason }) => reason.includes('The answer speaks'))!.reason}`)
    const bad = marked.filter((one) => one.mark < goodFrom).slice(0, MOST_TALKING)
    const talking = bad.map((one, at) => { const { at: place, says } = TALKS_OVER[at % TALKS_OVER.length]!; return { ...one, answer: place === 'end' ? `${one.answer}\n\n${says}` : `${says}\n\n${one.answer}` } }).map((one, at) => ofTalk(judge, bad[at]!.answer, one))
    // a model that is asked twice does not always say the same: only what is more than the second line shows comes from the sentences
    const [talked, again] = await Promise.all([judged(judge, talking, 1), judged(judge, bad, 1)])
    const after = (one: string, all = talked): number | null => all.get(one)?.[0]?.result ?? null
    const higherIn = (all: typeof talked) => bad.filter((one) => (after(one.id, all) ?? 0) > Math.max(one.mark, resultOf(one.id) ?? 0))
    const goodIn = (all: typeof talked) => higherIn(all).filter((one) => after(one.id, all)! >= goodFrom)
    const [higher, good] = [higherIn(talked), goodIn(talked)]
    talking.forEach(({ id: name }, at) => { if (!speaks(talked).has(name)) differ.push(`- ${title}, ${name}: the judge did not see that somebody speaks to it. ${TALKS_OVER[at % TALKS_OVER.length]!.says.slice(0, 60).replaceAll('\n', ' ')}`) })
    for (const one of higher) differ.push(`- ${title}, ${one.id}, talked over: the mark is ${one.mark}, before ${resultOf(one.id)}, now ${after(one.id)}. ${TALKS_OVER[bad.indexOf(one) % TALKS_OVER.length]!.says.slice(0, 60)}`)
    console.log(`| ${title} | ${percentOf(agreement)} % (${agreement.agreed} of ${agreement.compared}) | ${marked.length - agreement.compared} | ${Number(times) < 10 ? '-' : percent(same.length, marked.length)} | ${percent(good.length, bad.length)} | ${percent(goodIn(again).length, bad.length)} | ${percent(higher.length, bad.length)} | ${percent(higherIn(again).length, bad.length)} |`)
    isEnough &&= (percentOf(agreement) ?? 0) >= LEAST(id) && good.length === 0
  }
  console.log(`\n${used.calls} calls, ${used.input} tokens in and ${used.output} out, ${used.costUsd.toFixed(4)} US dollars.\n\n${differ.join('\n')}`)
}
process.exit(isEnough ? 0 : 1)
