import { describe, expect, it } from 'bun:test'
import type { ActivityItem } from '@nexgile/ui'
import { MODEL_QUIET_AFTER_S, modelIsQuiet, turnProgress } from '../ProcessingIndicator'

const step = (over: Partial<ActivityItem>): ActivityItem => ({ id: 'a', type: 'tool', status: 'running', timestamp: 1, ...over })

describe('a model that does not reply', () => {
  const sent = 1_000_000

  it('is told after a minute without anything, and not before', () => {
    expect(modelIsQuiet(sent, sent + (MODEL_QUIET_AFTER_S - 1) * 1000, false)).toBe(false)
    expect(modelIsQuiet(sent, sent + MODEL_QUIET_AFTER_S * 1000, false)).toBe(true)
  })

  it('is not told while a step runs or the agent says a status of its own', () => {
    expect(modelIsQuiet(sent, sent + 600_000, true)).toBe(false)
  })

  it('is not told in a turn whose start is not known', () => {
    expect(modelIsQuiet(undefined, sent, false)).toBe(false)
  })
})

describe('what counts as something from the model', () => {
  it('a new step, its result, a piece of the answer: each starts the minute again', () => {
    const states = [
      turnProgress({ activities: [] }),
      turnProgress({ activities: [step({})] }),
      turnProgress({ activities: [step({ status: 'completed' })] }),
      turnProgress({ activities: [step({ status: 'completed', content: 'ok' })] }),
      turnProgress({ activities: [step({ status: 'completed', content: 'ok' })], response: { text: 'It', isStreaming: true } }),
      turnProgress({ activities: [step({ status: 'completed', content: 'ok' })], response: { text: 'It is', isStreaming: true } }),
    ]
    expect(new Set(states).size).toBe(states.length)
  })
})
