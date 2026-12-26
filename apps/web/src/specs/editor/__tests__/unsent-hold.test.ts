/** A page waits with "Page not found" while the editor holds words that never reached the server. */
import { describe, expect, test } from 'bun:test'
import { createUnsentHold } from '../unsent-hold'

describe('createUnsentHold', () => {
  test('a page leaves at once while everything is sent', () => {
    const hold = createUnsentHold()
    const left: string[] = []
    hold.leave('spec', () => left.push('spec'))
    expect(left).toEqual(['spec'])
    // nothing waits: the editor that closes afterwards does not leave a second time
    hold.onUnsent(false)
    expect(left).toEqual(['spec'])
  })

  test('with unsent words it leaves once they are gone from the editor, and only once', () => {
    const hold = createUnsentHold()
    const left: string[] = []
    hold.onUnsent(true)
    hold.leave('spec', () => left.push('first'))
    hold.leave('spec', () => left.push('second'))
    hold.leave('contract', () => left.push('contract'))
    expect(left).toEqual([])
    hold.onUnsent(true)
    expect(left).toEqual([])
    hold.onUnsent(false)
    expect(left).toEqual(['second', 'contract'])
    hold.onUnsent(false)
    expect(left).toHaveLength(2)
  })

  test('what is there again meanwhile stays', () => {
    const hold = createUnsentHold()
    const left: string[] = []
    hold.onUnsent(true)
    hold.leave('spec', () => left.push('spec'))
    hold.leave('contract', () => left.push('contract'))
    hold.stay('spec')
    hold.onUnsent(false)
    expect(left).toEqual(['contract'])
  })
})
