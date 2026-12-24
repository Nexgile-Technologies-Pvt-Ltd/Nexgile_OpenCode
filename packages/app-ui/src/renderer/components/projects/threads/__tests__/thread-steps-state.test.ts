/** More actions > Steps: a read that failed (the workspace was reconnecting) is not "No steps yet.". */
import { describe, expect, test } from 'bun:test'
import { stepsState } from '../thread-steps-state'

describe('stepsState', () => {
  test('a failed first read is said, and only a thread that was read and has none says so', () => {
    expect(stepsState(null, false)).toBe('loading')
    expect(stepsState(null, true)).toBe('failed')
    expect(stepsState([], false)).toBe('empty')
  })

  test('the steps that were read stay when a later read fails', () => {
    expect(stepsState([{}], true)).toBe('list')
  })
})
