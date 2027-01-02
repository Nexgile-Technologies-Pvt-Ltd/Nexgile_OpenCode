import { expect, test } from 'bun:test'
import { Writable } from 'node:stream'
import { type LogLine } from './test-program.ts'
import { programLog } from '../log.ts'
import { openAnswer } from '../standard-output.ts'

/** A place to write that is full, or whose reader is gone, as long as `refuses` says so. */
function place() {
  const taken: string[] = []
  const state = { refuses: null as string | null, taken }
  const stream = new Writable({
    autoDestroy: false,
    decodeStrings: false,
    write(text: string, _, done) {
      if (state.refuses !== null) return done(Object.assign(new Error('refused'), { code: state.refuses }))
      taken.push(text)
      done()
    },
  })
  // `write` of the class stops at the first error for good. A file and a pipe of the system are asked again each time
  const again = { on: stream.on.bind(stream), write: (text: string, done: (err?: Error | null) => void) => (stream._write(text, 'utf8', done), true) }
  return { state, stream: again as unknown as Writable }
}

test('an answer: nothing is lost, the disk is full, and the reader has seen enough', async () => {
  const { state, stream } = place()
  const good = openAnswer(stream)
  good.print('a\n')
  expect(await good.end()).toBeNull()
  expect(await openAnswer(stream).end()).toBeNull()
  const full = openAnswer(stream)
  full.print('b\n')
  state.refuses = 'ENOSPC'
  full.print('c\n')
  state.refuses = null
  // what comes later and has a place does not make it whole
  full.print('d\n')
  expect(await full.end()).toBe('ENOSPC')
  state.refuses = 'EPIPE'
  const gone = openAnswer(stream)
  gone.print('e\n')
  expect(await gone.end()).toBeNull()
  expect(state.taken).toEqual(['a\n', 'b\n', 'd\n'])
})

test('a log: what cannot be written is counted, said once beside it, and said in the log when it can be written again', () => {
  const { state, stream } = place()
  const said: string[] = []
  let at = Date.parse('2027-01-02T03:00:00Z')
  const log = programLog({ stream, complain: (text) => said.push(text), now: () => new Date((at += 1000)) })
  log.info('one')
  state.refuses = 'ENOSPC'
  for (const event of ['two', 'three', 'four']) log.warn(event)
  expect(said).toEqual(['The log cannot be written (ENOSPC). The program goes on, and says how many lines are missing when it can write again.'])
  state.refuses = null
  log.info('five')
  log.info('six')
  // the disk may have taken the first half of a line, so the next one begins on a line of its own
  expect(state.taken[1]).toStartWith('\n{')
  const lines = state.taken.join('').split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as LogLine)
  expect(lines.map(({ event }) => event)).toEqual(['one', 'five', 'log_lines_lost', 'six'])
  expect(lines[2]).toMatchObject({ level: 'warn', lines: 3, since: '2027-01-02T03:00:03.000Z' })
  // each time anew
  state.refuses = 'EPIPE'
  log.info('seven')
  expect(said[1]).toBe('Nobody reads the log any more (EPIPE). The program goes on without it, until it is started again.')
})
