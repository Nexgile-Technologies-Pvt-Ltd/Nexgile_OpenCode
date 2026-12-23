/** RPO-5.1: which five of a project's repositories its agent keeps open, and which it opens when a question needs them. */
import { describe, expect, test } from 'bun:test'
import { AGENT_WORKSPACE_REPOSITORIES, WORKSPACE_REPOSITORIES_MAX, type AgentReads } from '@nexgile/platform-client'
import { opensOnDemand, readingSplit } from '../project-repositories.ts'

/** `n` repositories in the order they were connected, `chosen` by their number (from 1). */
const connected = (n: number, chosen: Record<number, AgentReads> = {}) => Array.from({ length: n }, (_, i) => ({ id: i + 1, agentReads: chosen[i + 1] ?? null }))
const ids = (n: number, chosen?: Record<number, AgentReads>) => {
  const { main, reading } = readingSplit(connected(n, chosen))
  return [main.map((r) => r.id), reading.map((r) => r.id)]
}

describe('readingSplit', () => {
  test('the agent keeps open what one workspace holds', () => {
    expect(AGENT_WORKSPACE_REPOSITORIES).toBe(WORKSPACE_REPOSITORIES_MAX)
  })

  test('up to five: all are kept open; more: the first five connected', () => {
    expect(ids(0)).toEqual([[], []])
    expect(ids(5)).toEqual([[1, 2, 3, 4, 5], []])
    expect(ids(6)).toEqual([[1, 2, 3, 4, 5], [6]])
    expect(ids(200)[1]).toHaveLength(195)
  })

  test('one to open when needed gives its place to the next; one to keep open goes before the ones nobody chose for', () => {
    expect(ids(7, { 2: 'when_needed' })).toEqual([[1, 3, 4, 5, 6], [2, 7]])
    expect(ids(7, { 7: 'kept_open' })).toEqual([[1, 2, 3, 4, 7], [5, 6]])
    expect(ids(9, { 5: 'kept_open', 6: 'kept_open', 7: 'kept_open', 8: 'kept_open', 9: 'kept_open' })).toEqual([[5, 6, 7, 8, 9], [1, 2, 3, 4]])
  })

  test('a small project may open some on demand too, even all', () => {
    expect(ids(2, { 1: 'when_needed' })).toEqual([[2], [1]])
    expect(ids(2, { 1: 'when_needed', 2: 'when_needed' })).toEqual([[], [1, 2]])
  })

  test('a sixth one chosen to be kept open (two people at the same moment) does not make a sixth place', () => {
    expect(ids(7, { 1: 'kept_open', 2: 'kept_open', 3: 'kept_open', 5: 'kept_open', 6: 'kept_open', 7: 'kept_open' })).toEqual([[1, 2, 3, 5, 6], [4, 7]])
  })
})

test('the switch is read for the organisation, not for the person', () => {
  const asked: unknown[] = []
  expect(opensOnDemand((key, scope) => { asked.push([key, scope]); return true }, 'org-1')).toBe(true)
  expect(asked).toEqual([['specs.open_repository', { orgId: 'org-1' }]])
})
