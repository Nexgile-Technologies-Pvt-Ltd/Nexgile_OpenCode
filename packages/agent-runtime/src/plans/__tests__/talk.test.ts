/** How a step hears what people say while it works on its plan (FLW-7). */
import { expect, test } from 'bun:test'
import type { RunScope } from '../../contracts/index.ts'
import { Listener, type PlanTalk, type SaidByPerson } from '../talk.ts'

const SCOPE: RunScope = { areaId: 'finance', runId: 'run-1', caseId: 'case-1', releaseDigest: 'a'.repeat(64) }
const AWAY = new Error('The database is away')
const WORKER = 'offer/workers/1'

/** Answers one after the other. An error is thrown. */
const talkOf = (...answers: Array<SaidByPerson[] | Error>) => {
  const asked: number[] = []
  const talk: PlanTalk = {
    heard: (_scope, _step, after) => {
      asked.push(after)
      const answer = answers.shift() ?? []
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve({ said: answer, last: after + 10 })
    },
    end: () => Promise.resolve(true),
  }
  return { asked, listener: new Listener(talk, SCOPE, 'offer', (error) => error === AWAY) }
}

test('a database that is away for a moment stops nobody, and the next look hears the same', async () => {
  const { asked, listener } = talkOf(AWAY, [{ number: 4, kind: 'stopped', worker: WORKER }])
  const ends = listener.endsOf(WORKER)
  await ends.look!()
  expect(ends.signal.aborted).toBe(false)
  await ends.look!()
  expect(ends.signal.aborted).toBe(true)
  expect(listener.endsOf('offer/workers/2').signal.aborted).toBe(false)
  expect(asked).toEqual([0, 0])
})

test('another mistake is not hidden', async () => {
  const { listener } = talkOf(new Error('Made up: this is a mistake'))
  await expect(listener.endsOf(WORKER).look!()).rejects.toThrow('Made up: this is a mistake')
})

test('several looks at the same moment ask once, and what was heard is not asked for again', async () => {
  const { asked, listener } = talkOf([{ number: 3, kind: 'told', words: 'Quickly, please.' }], [{ number: 14, kind: 'told', words: 'And cheap.' }])
  await Promise.all([listener.look(), listener.look(), listener.look()])
  await listener.look()
  expect(asked).toEqual([0, 10])
  expect(listener.wordsAfter(0).map(({ words }) => words)).toEqual(['Quickly, please.', 'And cheap.'])
  expect(listener.wordsAfter(3).map(({ words }) => words)).toEqual(['And cheap.'])
})
