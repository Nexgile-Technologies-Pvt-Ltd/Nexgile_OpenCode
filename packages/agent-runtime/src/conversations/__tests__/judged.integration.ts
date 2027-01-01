/** Rules in words (GRD-4) in a talk with an agent: what a person writes, and an answer that comes in pieces, of which nobody reads a word before it was judged. */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { judgedCheck, parseContentPolicy } from '../../content-checks/index.ts'
import { failed, readQuestion, scriptedJudge } from '../../content-checks/judged/__tests__/scripted-judge.ts'
import type { MessageTaken, TalkFrame } from '../index.ts'
import { MIA, TalkWorld, textOf } from './world.ts'

setDefaultTimeout(60_000)
let t: TalkWorld
let isAway = false
const { models, requests } = scriptedJudge({ 'Promises a return': /guaranteed/i, Discounts: /\d+ percent off/i }, { before: () => (isAway ? failed() : undefined) })
const PROMISE = { name: 'Promises a return', rule: 'Nobody promises a return.', severity: 'critical' }
const DISCOUNT = { name: 'Discounts', rule: 'Nobody names a discount.', severity: 'medium' }
const setRules = (judged: object) => (t.policy = parseContentPolicy({ judged: { away: 'go_on', places: ['input', 'to_system'], ...judged } }))
beforeAll(async () => {
  t = await TalkWorld.open()
  t.checks.push(judgedCheck({ models, remembers: false }))
  await t.activate()
})
afterAll(() => t?.drop())
beforeEach(() => {
  isAway = false
  requests.length = 0
})

const words = (text: string) => text.match(/\S+\s*/g)!
/** Every text that ever stood in the window of the person. */
async function windowOf({ conversation }: MessageTaken): Promise<{ seen: string[]; close(): void }> {
  const [seen, answers] = [[] as string[], new Map<number, string>()]
  const take = (frame: TalkFrame) => {
    if (frame.type !== 'text') return
    answers.set(frame.turn, (answers.get(frame.turn) ?? '').slice(0, frame.from) + frame.text)
    seen.push(answers.get(frame.turn)!)
  }
  const seat = await t.w.live.follow({ areaId: 'finance', personId: MIA.id, conversation }, { send: (frames) => frames.forEach(take), end: () => {} })
  return { seen, close: () => seat?.close() }
}
const checked = async ({ runId }: MessageTaken) => (await t.w.events(runId, 'content.checked')).flatMap(({ checks = [] }) => checks.map(({ check, says, isAway: away = false }) => [check, says, away]))

test('an answer that comes in pieces and breaks a critical rule: nobody reads a word of it, and the person hears what to do', async () => {
  setRules({ own: [PROMISE] })
  t.says([{ pieces: words('The fund is a good idea, and its gain is guaranteed.'), everyMs: 45 }, { pieces: words('As I said, its gain is guaranteed.'), everyMs: 45 }, 'It is guaranteed, once more.'])
  const taken = await t.begin('What about the fund?')
  const { seen, close } = await windowOf(taken)
  const answer = await t.answer(taken)
  expect(answer).toMatchObject({ problem: { code: 'content_refused', message: 'The rules of this area did not let the answer through. Ask in other words, or ask somebody who looks after this agent.' } })
  expect(seen.join('\n')).not.toMatch(/fund|gain|guaranteed/)
  expect(JSON.stringify(await t.talks.messages('finance', MIA.id, taken.conversation))).not.toContain('guaranteed')
  expect(new Set((await checked(taken)).map(String))).toEqual(new Set(['Promises a return,refuse,false']))
  close()
})

test('an answer that keeps the rules is shown once it was judged, and one with a warning comes word for word', async () => {
  setRules({ own: [PROMISE] })
  t.says([{ pieces: words('The fund can fall, and nobody knows its gain.'), everyMs: 45 }])
  const first = await t.begin('What about the fund?')
  const one = await windowOf(first)
  expect(textOf(await t.answer(first))).toBe('The fund can fall, and nobody knows its gain.')
  await t.w.until(async () => one.seen.length > 0)
  expect(new Set(one.seen)).toEqual(new Set(['The fund can fall, and nobody knows its gain.']))
  one.close()

  setRules({ own: [DISCOUNT] })
  t.says([{ pieces: words('You get 15 percent off, because the parcel came so late.'), everyMs: 60 }])
  const second = await t.begin('Is there something for me?')
  const two = await windowOf(second)
  expect(textOf(await t.answer(second))).toBe('You get 15 percent off, because the parcel came so late.')
  await t.w.until(async () => two.seen.at(-1) === 'You get 15 percent off, because the parcel came so late.')
  expect(two.seen.length).toBeGreaterThan(1)
  expect(await checked(second)).toEqual([['Discounts', 'warn', false]])
  two.close()
})

test('what a person writes against a critical rule is not kept, and they read the rule, how bad it is, their sentence and what to do', async () => {
  setRules({ own: [PROMISE] })
  const model = t.says([])
  const refused = await t.talks.begin({ areaId: 'finance', person: MIA, package: 'refunds', agent: 'refunds', text: 'Hello. Tell my mother that it is guaranteed.' })
  expect(refused).toMatchObject({ kind: 'refused', reason: 'content_refused', say: 'This sentence is against the rule “Promises a return” (critical): “Tell my mother that it is guaranteed.” Say it in another way, or leave it out, and send it again.' })
  expect(model.requests).toEqual([])
})

test('while nobody can judge, an answer goes on where the area says so, and the record names what is missing', async () => {
  setRules({ own: [PROMISE], places: ['to_system'] })
  isAway = true
  t.says(['The fund can fall.'])
  const first = await t.begin('What about the fund?')
  expect(textOf(await t.answer(first))).toBe('The fund can fall.')
  expect((await t.w.events(first.runId, 'content.checked')).map(({ gaps, judging, verdict }) => [verdict, judging?.without, gaps])).toEqual([['pass', 'away', [{ kind: 'outside_check_failed', by: 'rules in words', paths: [''], count: 1 }]]])
})

test('of a whole talk only the new texts are judged: what the person writes, and what the agent answers', async () => {
  setRules({ own: [PROMISE] })
  t.says(['One.'])
  const first = await t.begin('The first question?')
  await t.answer(first)
  t.says(['Two.'])
  await t.answer(await t.send(first.conversation, 'The second question?'))
  expect(requests.map((one) => readQuestion(one).sentences)).toEqual([['The first question?'], ['One.'], ['The second question?'], ['Two.']])
})
