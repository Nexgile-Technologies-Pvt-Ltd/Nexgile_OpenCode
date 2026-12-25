import { describe, expect, test } from 'bun:test'
import { ATTEMPT_STATES, type AttemptState } from '../../contracts/index.ts'
import { ATTEMPT_WAYS, LATE_ANSWER_MS, mayFollow, MOST_SENDS, nextMove, REPEAT_WITH_KEY_MS, reservationOf, type OpenAttempt } from '../states.ts'

const T = Date.UTC(2027, 0, 4, 12)
const attempt = (change: Partial<OpenAttempt> = {}): OpenAttempt => ({ keyIsSent: false, sentAt: T, answerBy: T + 30_000, sent: 1, lateMs: LATE_ANSWER_MS, lookedAt: null, isAnswered: false, ...change })

describe('the states of an attempt', () => {
  test('only these seven ways are possible', () => {
    const possible = [null, ...ATTEMPT_STATES].flatMap((from) => ATTEMPT_STATES.filter((to) => mayFollow(from, to)).map((to) => `${from ?? '-'} ${to}`))
    expect(possible.sort()).toEqual(['- claimed', 'claimed failed', 'claimed sent', 'sent done', 'sent failed', 'sent unknown', 'unknown done', 'unknown failed'])
  })

  test('done and failed are the end, and nothing goes back to sent', () => {
    expect(ATTEMPT_WAYS.done).toEqual([])
    expect(ATTEMPT_WAYS.failed).toEqual([])
    for (const from of ['unknown', 'done', 'failed'] as AttemptState[]) expect(mayFollow(from, 'sent')).toBe(false)
  })

  test('an unknown result keeps its amount reserved', () => {
    expect(ATTEMPT_STATES.map((s) => `${s} ${reservationOf(s)}`)).toEqual(['claimed reserved', 'sent reserved', 'done spent', 'failed released', 'unknown reserved'])
  })
})

describe('what may be done with an attempt without a result', () => {
  test('while the caller may still get its answer, nobody touches it', () => {
    for (const keyIsSent of [true, false]) expect(nextMove(attempt({ keyIsSent }), T + 29_999)).toEqual({ move: 'wait', until: T + 30_000 })
  })

  test('without a key it is never sent again, at no time', () => {
    for (let minute = 0; minute < 3 * 24 * 60; minute++) {
      for (const lookedAt of [null, T + 31_000]) expect(nextMove(attempt({ lookedAt }), T + minute * 60_000).move).not.toBe('repeat')
    }
  })

  test('without a key: a look at once, more looks with growing pauses, and a last one when no answer can come any more', () => {
    const looks: number[] = []
    let a = attempt()
    for (let now = a.answerBy; ; ) {
      const next = nextMove(a, now)
      if (next.move === 'wait') now = next.until
      else {
        expect(next).toEqual({ move: 'look', last: now === a.answerBy + LATE_ANSWER_MS })
        looks.push((now - a.answerBy) / 1000)
        if (next.move === 'look' && next.last) break
        a = attempt({ lookedAt: now })
      }
    }
    expect(looks).toEqual([0, 1, 2, 4, 8, 16, 32, 64, 128, 256, 300])
  })

  test('what the system answered with yes is only looked at, also when it knows the key', () => {
    const answered = attempt({ keyIsSent: true, isAnswered: true })
    expect(nextMove(answered, T + 30_000)).toEqual({ move: 'look', last: false })
    for (let minute = 1; minute < 60; minute++) expect(nextMove({ ...answered, lookedAt: T + 30_000 }, T + minute * 60_000).move).not.toBe('repeat')
  })

  test('the action may say how long late answers take, also not at all', () => {
    expect(nextMove(attempt({ lateMs: 0 }), T + 30_000)).toEqual({ move: 'look', last: true })
    expect(nextMove(attempt({ lateMs: 60_000, lookedAt: T + 70_000 }), T + 80_000)).toEqual({ move: 'wait', until: T + 90_000 })
  })

  test('with a key it is repeated after a pause, but not for ever', () => {
    expect(nextMove(attempt({ keyIsSent: true }), T + 30_000)).toEqual({ move: 'wait', until: T + 31_000 })
    expect(nextMove(attempt({ keyIsSent: true }), T + 31_000)).toEqual({ move: 'repeat' })
    expect(nextMove(attempt({ keyIsSent: true, sent: 2 }), T + 31_000)).toEqual({ move: 'wait', until: T + 40_000 })
    expect(nextMove(attempt({ keyIsSent: true, sent: MOST_SENDS }), T + 60_000)).toEqual({ move: 'look', last: false })
  })

  test('after a weekend switched off, a key may be forgotten by the business system: only looks', () => {
    expect(nextMove(attempt({ keyIsSent: true }), T + REPEAT_WITH_KEY_MS - 1)).toEqual({ move: 'repeat' })
    expect(nextMove(attempt({ keyIsSent: true }), T + REPEAT_WITH_KEY_MS)).toEqual({ move: 'look', last: true })
  })
})
