import { describe, expect, it } from 'bun:test'
import type { ActivityItem } from '@nexgile/ui'
import { MODEL_QUIET_AFTER_S, modelIsQuiet, statusParts, turnProgress } from '../ProcessingIndicator'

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

describe('a model that works on something the chat cannot show yet', () => {
  const t = ((key: string) => key) as never
  const writing = (at: number) => ({ message: 'writing', statusType: 'model_at_work', at })

  it('is said to write or to think, not to give no reply', () => {
    expect(statusParts(writing(1), undefined, t)).toEqual({ modelWork: 'chat.processing.writing', progress: '@1' })
    expect(statusParts({ ...writing(1), message: 'thinking' }, undefined, t).modelWork).toBe('chat.processing.thinking')
  })

  it('each time it is heard the minute starts again, so one that stops is still told after a minute', () => {
    const heard = [undefined, writing(1), writing(2)].map(status => statusParts(status, { activities: [step({})] }, t).progress)
    expect(new Set(heard).size).toBe(3)
  })

  it('leaves the words of the agent itself as they are', () => {
    expect(statusParts({ message: 'Compacting context...', statusType: 'compacting' }, undefined, t)).toEqual({ statusMessage: 'Compacting context...', progress: undefined })
    expect(statusParts({ message: 'clock', statusType: 'waiting_for_tools' }, undefined, t).statusMessage).toBe('chat.processing.startingTools')
    expect(statusParts({ message: 'memory', statusType: 'waiting_for_memory' }, undefined, t).statusMessage).toBe('chat.processing.waitingForMemory')
  })
})
