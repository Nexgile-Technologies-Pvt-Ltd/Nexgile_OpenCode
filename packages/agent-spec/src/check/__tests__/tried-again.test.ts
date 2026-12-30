/** `try_again` of a start and `safe_again` of a workflow (STP-5, #2173): what is taken, up to each limit, and that one more is refused at its line with how to repair it. */
import { describe, expect, test } from 'bun:test'
import { found } from './helpers.ts'

const FILE = 'workflows/refund.yaml'
/** The package `refund` with one more start, and perhaps one more line of its workflow. What is found at the start as a whole or at one of these fields. */
const says = (tryAgain: string, { safe = '', start = 'kind: event, proof: signature' } = {}) =>
  found('refund', { file: FILE, from: 'triggers:\n', to: `${safe}triggers:\n  - { id: at-night, ${start}, ${tryAgain} }\n` })
    .filter(({ file, path }) => file === FILE && (path.includes('try_again') || path.includes('safe_again') || path.at(-1) === 0))
    .map(({ line, path, message }) => ({ line, field: path.at(-1), message }))

describe('a start that is tried again', () => {
  test('is taken up to each limit', () => {
    for (const good of [
      '{ times: 1 }', '{ times: 10, pause: 10s }', '{ times: 10, pause: 24h, longer: true }', '{ times: 3, not_after: "00:00" }', '{ times: 3, not_after: "23:59" }', '{ times: 3, not_after: 4h }',
      '{ times: 3, errors: [any] }', '{ times: 3, errors: [system_away, time_up, any], tell_each: true }',
    ]) expect({ good, found: says(`try_again: ${good}`) }).toEqual({ good, found: [] })
  })
  test('one more than a limit is refused at its line, with how to repair it', () => {
    const wrong = (tryAgain: string) => says(`try_again: ${tryAgain}`)
    const at = { line: expect.any(Number) }
    for (const times of [0, 11, 1.5, '"3"']) expect({ times, found: wrong(`{ times: ${times} }`).map(({ field }) => field) }).toEqual({ times, found: ['times'] })
    expect(wrong('{ times: 11 }')).toEqual([{ ...at, field: 'times', message: expect.stringContaining('10') }])
    for (const pause of ['9s', '25h', '2d']) expect(wrong(`{ times: 3, pause: ${pause} }`)).toEqual([{ ...at, field: 'pause', message: 'A pause is between "10s" and "24h".' }])
    expect(wrong('{ times: 3, pause: 30 }')).toEqual([{ ...at, field: 'pause', message: expect.stringContaining('"30m" for minutes') }])
    for (const late of ['"24:00"', '"6:00"', 'tomorrow', '0h']) expect(wrong(`{ times: 3, not_after: ${late} }`)).toEqual([{ ...at, field: 'not_after', message: 'Write a time of the day such as "06:00", or a duration such as "4h".' }])
    expect(wrong('{ times: 3, errors: [] }').map(({ field }) => field)).toEqual(['errors'])
    expect(wrong('{ times: 3, errors: [any, any] }')).toEqual([{ ...at, field: 'errors', message: 'One of them is there twice.' }])
    expect(wrong('{ times: 3, errors: [refused] }')).toHaveLength(1)
    expect(wrong('{ pause: 10m }').map(({ field }) => field)).toEqual(['times'])
    expect(wrong('{ times: 3, retries: 2 }')).toHaveLength(1)
  })
  test('the line is the one on which it stands', () => {
    const lines = found('refund', { file: FILE, from: 'triggers:\n', to: 'triggers:\n  - id: at-night\n    kind: event\n    proof: signature\n    try_again:\n      times: 3\n      pause: 9s\n' })
    const first = found('refund', { file: FILE, from: 'triggers:\n', to: 'triggers:\n  - id: 7\n    kind: event\n    proof: signature\n' }).find(({ path }) => path.at(-1) === 'id')!.line!
    expect(lines.filter(({ path }) => path.at(-1) === 'pause').map(({ line }) => line)).toEqual([first + 5])
  })
})

test('only a start for which nobody waits has it', () => {
  for (const start of ['kind: manual', 'kind: api']) expect({ start, found: says('try_again: { times: 3 }', { start }).length }).toEqual({ start, found: 1 })
  expect(says('try_again: { times: 3 }', { start: 'kind: event, proof: signature' })).toEqual([])
})

test('a workflow says whether its work can be done again safely', () => {
  for (const safe of ['from_start', 'from_failed_step']) expect({ safe, found: says('try_again: { times: 3 }', { safe: `safe_again: ${safe}\n` }) }).toEqual({ safe, found: [] })
  expect(says('try_again: { times: 3 }', { safe: 'safe_again: always\n' })).toEqual([{ line: expect.any(Number), field: 'safe_again', message: expect.stringContaining('from_failed_step') }])
})
