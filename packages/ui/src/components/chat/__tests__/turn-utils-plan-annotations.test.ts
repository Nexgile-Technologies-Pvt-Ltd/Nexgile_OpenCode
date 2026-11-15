import { describe, it, expect } from 'bun:test'
import { groupMessagesByTurn } from '../turn-utils'
import type { Message } from '@nexgile/core'

describe('groupMessagesByTurn plan annotations', () => {
  it('updates the original card with the latest revision without mutating review history', () => {
    const messages: Message[] = [
      { id: 'first', role: 'plan', content: '# Original', timestamp: 1, planPath: '/plan.md', planExit: true, planDecision: 'refine', planReview: { feedback: '', comments: [{ quote: 'Original', comment: 'Shorten' }] } },
      { id: 'review', role: 'user', content: 'Hidden review', hidden: true, timestamp: 2 },
      { id: 'second', role: 'plan', content: '# Short', timestamp: 3, planPath: '/plan.md', planExit: true, planDecision: 'refine' },
      { id: 'third', role: 'plan', content: '# Expanded', timestamp: 4, planPath: '/plan.md', planExit: true },
    ]
    const snapshot = JSON.stringify(messages)
    const turns = groupMessagesByTurn(messages)
    const plans = turns.flatMap(turn => turn.type === 'assistant' ? turn.activities.filter(activity => activity.type === 'plan') : [])
    expect(plans).toHaveLength(1)
    expect(plans[0]).toMatchObject({ id: 'first', messageId: 'third', content: '# Expanded', timestamp: 1, isLatestPlan: true })
    expect(plans[0]?.planDecision).toBeUndefined()
    expect(plans[0]?.planReview).toBeUndefined()
    expect(turns[0]?.type === 'assistant' && turns[0].turnId).toBe('first')
    expect(JSON.stringify(messages)).toBe(snapshot)
  })

  it('keeps distinct plan files and legacy plans separate and only the latest actionable', () => {
    const messages: Message[] = [
      { id: 'a1', role: 'plan', content: 'A', timestamp: 1, planPath: '/a.md' },
      { id: 'legacy', role: 'plan', content: 'Legacy', timestamp: 2 },
      { id: 'b1', role: 'plan', content: 'B', timestamp: 3, planPath: '/b.md' },
      { id: 'a2', role: 'plan', content: 'Updated A', timestamp: 4, planPath: '/a.md' },
    ]
    const plans = groupMessagesByTurn(messages).flatMap(turn => turn.type === 'assistant' ? turn.activities.filter(activity => activity.type === 'plan') : [])
    expect(plans.map(plan => [plan.id, plan.messageId, plan.isLatestPlan])).toEqual([
      ['a1', 'a2', true], ['legacy', 'legacy', false], ['b1', 'b1', false],
    ])
  })

  it('keeps plan message id and annotations on plan activity payload', () => {
    const annotations: NonNullable<Message['annotations']> = [{
      id: 'ann-plan-1',
      schemaVersion: 1,
      createdAt: 1700000000000,
      intent: 'highlight',
      body: [{ type: 'highlight' }],
      target: {
        source: { sessionId: 'session-1', messageId: 'plan-msg-1' },
        selectors: [
          { type: 'text-position', start: 0, end: 4 },
          { type: 'text-quote', exact: 'Plan', prefix: '', suffix: ' details' },
        ],
      },
      style: { color: 'yellow' },
    }]

    const messages: Message[] = [
      {
        id: 'user-1',
        role: 'user',
        content: 'Create a plan',
        timestamp: 1000,
      },
      {
        id: 'tool-1',
        role: 'tool',
        content: 'Submitting plan',
        timestamp: 1100,
        toolName: 'mcp__session__SubmitPlan',
        toolUseId: 'tu-1',
        toolStatus: 'completed',
      },
      {
        id: 'plan-msg-1',
        role: 'plan',
        content: '# Plan\n- Step 1',
        timestamp: 1200,
        annotations,
      },
    ]

    const turns = groupMessagesByTurn(messages)
    const assistantTurn = turns.find((turn) => turn.type === 'assistant')

    expect(assistantTurn).toBeDefined()
    if (!assistantTurn || assistantTurn.type !== 'assistant') return

    const planActivity = assistantTurn.activities.find((activity) => activity.type === 'plan')
    expect(planActivity).toBeDefined()
    expect(planActivity?.messageId).toBe('plan-msg-1')
    expect(planActivity?.annotations).toEqual(annotations)
  })
})
