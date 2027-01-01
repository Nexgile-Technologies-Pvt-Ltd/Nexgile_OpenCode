import { describe, expect, it } from 'bun:test'
import type { Turn } from '@nexgile/ui'
import { placeOfStep } from '../step-place'

const turns = [
  { type: 'user', message: { id: 'here-1', serverId: 'm1' }, timestamp: 1 },
  {
    type: 'assistant', turnId: 't1', timestamp: 2, isStreaming: false, isComplete: true, response: { messageId: 'm9' },
    activities: [
      { id: 'here-2', type: 'tool', toolUseId: 'call-1' },
      { id: 'm3', type: 'intermediate', messageId: 'm3' },
      { id: 'here-4', type: 'plan', messageId: 'm4' },
    ],
  },
  { type: 'system', message: { id: 'm5' }, timestamp: 3 },
] as unknown as Turn[]

describe('the step of a look back in the open chat', () => {
  it('finds what a person wrote, also while the page has a name of its own for it', () => {
    expect(placeOfStep(turns, { id: 'm1' })).toEqual({ index: 0, message: 'here-1' })
    expect(placeOfStep(turns, { id: 'm5' })).toEqual({ index: 2, message: 'm5' })
  })

  it('finds a tool by its call, and the words between two tools by their message', () => {
    expect(placeOfStep(turns, { id: 'm2', call: 'call-1' })).toEqual({ index: 1, activity: 'here-2' })
    expect(placeOfStep(turns, { id: 'm3' })).toEqual({ index: 1, activity: 'm3' })
  })

  it('goes to the turn where a step has no row', () => {
    expect(placeOfStep(turns, { id: 'm9' })).toEqual({ index: 1, message: 'm9' })
    expect(placeOfStep(turns, { id: 'm4' })).toEqual({ index: 1, message: 'm9' })
  })

  it('says when the step is not there any more', () => {
    expect(placeOfStep(turns, { id: 'gone', call: 'call-7' })).toBeNull()
  })
})
