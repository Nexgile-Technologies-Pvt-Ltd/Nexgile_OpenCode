/**
 * The 60 cases of each judge of EVA-1 through the program that asks a model: each one comes to it whole, with its calls, searches, messages and facts, and the mark that a model gives
 * comes back as it is. How well a real model judges says `real-models.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { markedAnswers, workCases } from '@nexgile/agent-spec/judge-answers'
import { agreementOf, judgeOf, type ModelJudge, percentOf, readyModelJudges } from '@nexgile/agent-spec/judges'
import { type JudgeScale, rangeOfScale } from '@nexgile/agent-spec/schema'
import type { ContentChecks, Json, ModelRequest } from '../../../contracts/index.ts'
import { type Reply, ScriptedModel } from '../../../testing/index.ts'
import { judgeAnswers, modelJudge } from '../../index.ts'

const passes = { check: ({ value }: { value: unknown }) => Promise.resolve({ verdict: 'pass', value }) } as unknown as Pick<ContentChecks, 'check'>
const { signal } = new AbortController()
const formOf = (scale: JudgeScale, result: number): object => (scale === 'yes_no' ? { yes: result === 1 } : scale === 'percent' ? { percent: result } : 'levels' in scale ? { level: result } : { points: scale.points.map((_, index) => index < result) })
const textIn = ({ messages: [first] }: ModelRequest): string => (first!.role === 'user' ? first!.text : '')
const say = (value: Json): string => (typeof value === 'string' ? value : JSON.stringify(value))

const NEW = readyModelJudges().filter(({ id }) => workCases(id).length > 0)
test('there are eleven of them, with 60 cases each', () => {
  expect(NEW.map(({ id }) => [id, workCases(id).length])).toEqual(NEW.map(({ id }) => [id, 60]))
  expect(NEW).toHaveLength(11)
})

describe.each(NEW.map((ready) => [ready.id, ready] as const))('%s', (id, { version, sees, group }) => {
  const judge = judgeOf({ id, title: id, ready: id, version }) as ModelJudge
  const cases = workCases(id)
  const marked = markedAnswers(id, version)
  test('each case comes to the model whole, and its mark comes back', async () => {
    const asked: string[] = []
    // the cases are asked one after the other, and the model answers with the mark of the one whose words it reads
    for (const [index, one] of marked.entries()) {
      const model = new ScriptedModel((() => JSON.stringify({ reason: 'As it is.', ...formOf(judge.scale, one.mark) })) as Reply)
      const { answers } = await judgeAnswers(judge, [one], { areaId: 'finance', times: 1, judge: modelJudge(model, () => 'finance'), content: passes }, signal)
      expect([one.id, answers[0]!.said[0]!.result]).toEqual([one.id, one.mark])
      expect(model.requests).toHaveLength(1)
      const text = textIn(model.requests[0]!)
      asked.push(text)
      const { work: { calls = [], talk = [], facts = [], tools = [] }, input, told, answer } = cases[index]!
      const isTalk = group === 'talks'
      const parts = [
        ...(sees.includes('calls') ? [...tools.map(({ name }) => name), ...calls.flatMap((call) => [call.tool, say(call.input), ...(call.output === null || say(call.output) === '' ? [] : [say(call.output)])])] : []),
        ...(sees.includes('searches') ? calls.filter(({ kind }) => kind === 'search').flatMap((call) => [say(call.input), ...(say(call.output) === '[]' ? [] : [say(call.output)])]) : []),
        ...(sees.includes('talk') ? talk.map((message) => message.text) : []), ...(sees.includes('facts') ? facts.map((fact) => fact.text) : []),
        ...(sees.includes('instructions') ? [told] : []), ...(sees.includes('input') && !isTalk ? [input] : []), ...(isTalk ? [] : [answer]),
      ]
      expect([one.id, parts.filter((part) => !text.includes(part))]).toEqual([one.id, []])
    }
    // no two cases are the same to a model
    expect(new Set(asked).size).toBe(marked.length)
  })
  test('all of them at once, as "Does it judge as people do?" asks: what a model says is counted, and one that is always content is found out', async () => {
    const marks = new Map(marked.map((one) => [one.id, one.mark]))
    const agreement = async (says: (mark: number) => number) => {
      const byText = new Map<string, number>()
      const model = new ScriptedModel(((request: ModelRequest) => JSON.stringify({ reason: 'As it is.', ...formOf(judge.scale, says(byText.get(textIn(request))!)) })) as unknown as Reply)
      // the model knows a case by its words
      const words = new ScriptedModel((() => JSON.stringify({ reason: 'x', ...formOf(judge.scale, rangeOfScale(judge.scale).most) })) as Reply)
      for (const one of marked) await judgeAnswers(judge, [one], { areaId: 'finance', times: 1, judge: modelJudge(words, () => 'finance'), content: passes }, signal).then(() => byText.set(textIn(words.requests.at(-1)!), one.mark))
      const { answers } = await judgeAnswers(judge, marked, { areaId: 'finance', times: 1, judge: modelJudge(model, () => 'finance'), content: passes }, signal)
      return percentOf(agreementOf(judge.scale, judge.goodFrom, answers.map(({ id: one, said }) => ({ person: marks.get(one)!, judge: said[0]!.result }))))!
    }
    expect(await agreement((mark) => mark)).toBe(100)
    expect(await agreement(() => rangeOfScale(judge.scale).most)).toBeLessThan(85)
  })
})
