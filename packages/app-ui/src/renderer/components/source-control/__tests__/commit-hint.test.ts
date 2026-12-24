import { describe, expect, it } from 'bun:test'
import { commitHintKey } from '../commit-hint'

describe('commitHintKey', () => {
  it('says that changes must be staged first', () => {
    expect(commitHintKey({ staged: 0, unstaged: 2, message: '' })).toBe('sourceControl.commitNeedsStaged')
    // The message alone is not enough
    expect(commitHintKey({ staged: 0, unstaged: 2, message: 'fix the order' })).toBe('sourceControl.commitNeedsStaged')
  })

  it('says that a message is missing', () => {
    expect(commitHintKey({ staged: 1, unstaged: 0, message: ' \n' })).toBe('sourceControl.commitNeedsMessage')
  })

  it('says nothing when the commit can be made, or when there is nothing to commit', () => {
    expect(commitHintKey({ staged: 1, unstaged: 3, message: '修复订单' })).toBeNull()
    expect(commitHintKey({ staged: 0, unstaged: 0, message: '' })).toBeNull()
  })
})
