import { describe, it, expect } from 'bun:test'
import { groupMessagesByTurn } from '../turn-utils'
import type { Message } from '@nexgile/core'

const plans = (messages: Message[]) =>
  groupMessagesByTurn(messages).flatMap(turn => turn.type === 'assistant' ? turn.activities.filter(activity => activity.type === 'plan') : [])

describe('a plan the person answered offers Accept Plan no longer', () => {
  it('is waiting while nothing follows it', () => {
    const [plan] = plans([
      { id: 'ask', role: 'user', content: 'Plan a calculator', timestamp: 1 },
      { id: 'plan', role: 'plan', content: '# Plan', timestamp: 2, planPath: '/plan.md' },
    ])
    expect(plan).toMatchObject({ isLatestPlan: true })
    expect(plan!.planAnswered).toBeUndefined()
  })

  it('is answered once the person accepted it (or wrote anything after it)', () => {
    const [plan] = plans([
      { id: 'ask', role: 'user', content: 'Plan a calculator', timestamp: 1 },
      { id: 'plan', role: 'plan', content: '# Plan', timestamp: 2, planPath: '/plan.md' },
      { id: 'ok', role: 'user', content: 'Plan approved, please execute.', timestamp: 3 },
      { id: 'done', role: 'assistant', content: 'Built it.', timestamp: 4 },
    ])
    expect(plan).toMatchObject({ isLatestPlan: true, planAnswered: true })
  })

  it('a hidden message after it (an app nudge) does not answer it', () => {
    const [plan] = plans([
      { id: 'plan', role: 'plan', content: '# Plan', timestamp: 1, planPath: '/plan.md' },
      { id: 'nudge', role: 'user', content: 'Background task finished', hidden: true, timestamp: 2 },
    ])
    expect(plan!.planAnswered).toBeUndefined()
  })

  it('a revised plan after the person\'s feedback waits again', () => {
    const [plan] = plans([
      { id: 'p1', role: 'plan', content: '# First', timestamp: 1, planPath: '/plan.md' },
      { id: 'fb', role: 'user', content: 'Use SQLite instead', timestamp: 2 },
      { id: 'p2', role: 'plan', content: '# Second', timestamp: 3, planPath: '/plan.md' },
    ])
    expect(plan).toMatchObject({ messageId: 'p2', isLatestPlan: true })
    expect(plan!.planAnswered).toBeUndefined()
  })
})
