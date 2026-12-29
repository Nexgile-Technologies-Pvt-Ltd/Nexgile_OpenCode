/**
 * An agent that people talk with gets better too (QUA-5, #2045), in German and in Polish: what went wrong in the second answer of a conversation is
 * tried again with the messages before it, and no word of it leaves the Runtime.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { compareChange } from '@nexgile/agent-spec/improve'
import { Talker, wordsOf } from './helpdesk.ts'
import { ADVISOR, improvedFiles, ImproveWorld, MISTAKES, PACKAGE, packed } from './improve-world.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(110_000)

const w = new ImproveWorld(true)
const files = improvedFiles({ 'agents/advisor.yaml': ADVISOR })
const TALKS = [
  { says: ['Meine Lampe flackert. Ich bin Jürgen Großmann.', 'Seit gestern Abend, in der Küche.'], answers: ['Was ist mit ihr?', 'Welches Gerät haben Sie?'], why: 'Das hat Herr Großmann schon gesagt.' },
  { says: ['Moja lampa nie świeci. Nazywam się Wiesława Żółkiewska.', 'Od wczoraj wieczorem, w kuchni.'], answers: ['Co się z nią dzieje?', 'Jakie to urządzenie?'], why: 'Pani Wiesława już o tym napisała.' },
]
beforeAll(async () => {
  await w.open()
  await w.release(files)
  const lena = new Talker(() => w.program, w.lena, 'finance', { package: PACKAGE, agent: 'advisor' })
  for (const { says: [first, second], answers, why } of TALKS) {
    const began = await lena.begin(first!)
    const next = (await lena.answer(began), await lena.send(began, second!))
    expect([wordsOf(await lena.answer(began)), wordsOf(await lena.answer(next))]).toEqual(answers)
    await until('the run is over', async () => (await w.ask(w.olga, 'GET', `/runs/${next.run}`)).state === 'done')
    await w.ask(w.olga, 'PUT', `/runs/${next.run}/mark`, { good: false, why })
  }
})
afterAll(() => w.close())

test('the whole conversation is tried again, in the language of the person, and only the groups and the change leave', async () => {
  const group = await w.groupOf('asks')
  expect(group).toMatchObject({ cases: 2, from: { mark: 2 }, agent: 'advisor' })
  const heard: string[][] = []
  w.before = async ({ system, asked }) => {
    if (system.includes('Du berätst Kunden')) heard.push([...asked])
  }
  const { end, state } = await w.change(group.id, {}, packed(files))
  expect([end, state.ways![0]!.edits]).toEqual(['all', [{ do: 'say', agent: 'advisor', text: MISTAKES.asks.fix }]])
  expect(compareChange(state)).toMatchObject({ verdict: 'better', fell: [], cases: { before: { good: 0, of: 2 }, after: { good: 2, of: 2 } } })

  // the agent has heard both messages again, with other names
  expect(new Set(heard.map(({ length }) => length))).toEqual(new Set([1, 2]))
  expect(heard.flat().join('\n')).toContain('Od wczoraj wieczorem')
  for (const name of ['Großmann', 'Wiesława', 'Żółkiewska']) expect(heard.flat().join('\n')).not.toContain(name)
  const told = JSON.stringify([...w.studio.improving.values(), ...w.studio.answers.values()])
  expect(told).toContain(MISTAKES.asks.name)
  for (const words of ['Großmann', 'Jürgen', 'Wiesława', 'flackert', 'Küche', 'kuchni', 'schon gesagt']) expect([words, told.includes(words)]).toEqual([words, false])
})
