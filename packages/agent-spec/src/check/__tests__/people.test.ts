/** Which starts of a workflow are told that nobody is there for whom it works. What a workflow comes to is in `../../changes/__tests__/person-need.test.ts`. */
import { describe, expect, test } from 'bun:test'
import { copy, swap, type Change } from '../examples/index.ts'
import { codes, found } from './helpers.ts'

const FLOW = 'workflows/credit.yaml'
const BY_HAND = '  - { id: by-hand, kind: manual }\n'
const starts = (...lines: string[]): Change => swap(FLOW, BY_HAND, lines.map((line) => `  - ${line}\n`).join(''))
const ofPerson = swap('connections.yaml', 'access: itself', 'access: person')
const CLOCK = '{ id: nightly, kind: schedule, cron: "0 3 * * *", input: { requestId: R-1, customerId: c-1, limit: "100.00" } }'

describe('a start that names nobody', () => {
  test('a program, an event and the clock are told, and a person is not', () => {
    expect(codes('credit', ofPerson)).toEqual([])
    expect(codes('credit', ofPerson, starts('{ id: by-hand, kind: manual }', '{ id: shop, kind: api }', '{ id: letters, kind: event, proof: signature }', CLOCK))).toEqual([
      `START_WITHOUT_PERSON ${FLOW} triggers[1]`, `START_WITHOUT_PERSON ${FLOW} triggers[2]`, `START_WITHOUT_PERSON ${FLOW} triggers[3]`,
    ])
  })
  test('with accounts of the agents, each start is good', () => {
    expect(codes('credit', starts('{ id: shop, kind: api }', '{ id: letters, kind: event, proof: signature }', CLOCK))).toEqual([])
  })
  test('it says which connection, who starts it, and what helps', () => {
    const [finding] = found('credit', ofPerson, starts('{ id: shop, kind: api }'))
    expect(finding).toMatchObject({ severity: 'warning', message: expect.stringContaining('uses "ledgerly" with the access of a person. The start "shop" comes from a program and names nobody') })
    expect(finding!.fix).toBe(`Take the start "shop" out in line ${finding!.line} of ${FLOW}, so that a person starts it, or write "access: itself" for "ledgerly" in connections.yaml, where an account of the agents may do the work.`)
  })
  test('a limit for each person needs one too', () => {
    const limited = swap('ontology/actions/write-note.yaml', 'for: area', 'for: person')
    const [finding, ...others] = found('credit', limited, starts('{ id: shop, kind: api }'))
    expect(others).toEqual([])
    expect(finding).toMatchObject({ code: 'START_WITHOUT_PERSON', message: expect.stringContaining('has a limit for each person in "write-note"'), fix: expect.stringContaining('give "write-note" a limit for the agent, the workflow or the area') })
    expect(codes('credit', limited)).toEqual([])
  })
  test('only the workflow that comes to it is told', () => {
    const quiet = copy(FLOW, 'workflows/quiet.yaml', ['id: credit\n', 'id: quiet\n'])
    expect(codes('credit', ofPerson, quiet, starts('{ id: shop, kind: api }')).filter((one) => one.startsWith('START'))).toEqual([`START_WITHOUT_PERSON ${FLOW} triggers[0]`])
  })
})
