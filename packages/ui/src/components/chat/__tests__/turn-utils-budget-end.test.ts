/** The notice that a budget is used up (CTL-1): it stands under a finished turn, or under the one that it stopped. */
import { describe, expect, it } from 'bun:test'
import type { Message } from '@nexgile/core'
import { groupMessagesByTurn } from '../turn-utils'

const turnsWith = (isCut: boolean) => {
  const notice = { id: 'b1', role: 'info', content: 'used', timestamp: 3, budgetEnd: { scope: 'person', work: 'all', period: 'day', amountUsd: 25, resetsAt: '2027-01-05T00:00:00.000Z', timeZone: 'UTC', ...(isCut ? { isCut } : {}) } } as Message
  return groupMessagesByTurn([
    { id: 'u1', role: 'user', content: 'Add a test', timestamp: 1 },
    { id: 'x1', role: 'tool', content: '', timestamp: 2, turnId: 't1', toolName: 'Bash', toolUseId: 'tu1', toolStatus: isCut ? 'executing' : 'completed', ...(isCut ? {} : { toolResult: 'ok' }) },
    notice,
  ])
}

describe('groupMessagesByTurn with the end of a budget', () => {
  for (const isCut of [false, true]) {
    it(isCut ? 'ends the step at work of the turn that it stopped' : 'leaves a turn that was over as it is', () => {
      const turns = turnsWith(isCut)
      const turn = turns.find(one => one.type === 'assistant')!
      expect((turn as { activities: Array<{ status: string }> }).activities.map(({ status }) => status)).toEqual([isCut ? 'error' : 'completed'])
      expect((turn as { isComplete?: boolean }).isComplete).toBe(true)
      expect(turns.at(-1)).toMatchObject({ type: 'system', message: { id: 'b1' } })
    })
  }
})
