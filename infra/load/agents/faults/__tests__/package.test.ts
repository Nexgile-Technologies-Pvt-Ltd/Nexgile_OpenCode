import { describe, expect, test } from 'bun:test'
import { readPackage } from '@nexgile/agent-spec/files'
import { filesOf } from '../package.ts'

describe('the package of the run with faults', () => {
  test('has no mistake', () => {
    const read = readPackage(filesOf(4))
    expect('problems' in read ? read.problems : []).toEqual([])
    expect(read.ok).toBe(true)
  })
})
