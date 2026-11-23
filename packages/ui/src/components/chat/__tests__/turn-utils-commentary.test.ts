/**
 * A thread's chat shows the model's own words between its steps, as Claude shows a turn:
 * `splitWorkByCommentary` cuts a turn's work at each top-level commentary.
 */
import { describe, expect, it } from 'bun:test'
import type { ActivityItem } from '../TurnCard'
import { splitWorkByCommentary } from '../turn-utils'

const tool = (id: string, at: number, extra: Partial<ActivityItem> = {}): ActivityItem => ({ id, type: 'tool', status: 'completed', toolName: 'Bash', timestamp: at, ...extra })
const said = (id: string, at: number, content: string, extra: Partial<ActivityItem> = {}): ActivityItem => ({ id, type: 'intermediate', status: 'completed', content, timestamp: at, ...extra })

describe('splitWorkByCommentary', () => {
  it('puts each of the model\'s paragraphs between the runs of steps around it', () => {
    const parts = splitWorkByCommentary([
      said('i1', 1, 'I\'ll start by exploring the repository.'),
      tool('t1', 2), tool('t2', 3),
      said('i2', 4, 'The repo is empty. Now I\'ll write the backend.'),
      tool('t3', 5),
    ])
    expect(parts.map(p => p.kind === 'text' ? `text:${p.activity.content}` : `steps:${p.activities.map(a => a.id).join(',')}`)).toEqual([
      'text:I\'ll start by exploring the repository.',
      'steps:t1,t2',
      'text:The repo is empty. Now I\'ll write the backend.',
      'steps:t3',
    ])
  })

  it('leaves out the words that became the answer, and empty finished commentary', () => {
    const parts = splitWorkByCommentary([tool('t1', 1), said('blank', 2, '   '), tool('t2', 3), said('final', 4, 'Done.')], 'final')
    expect(parts).toEqual([{ kind: 'steps', key: 'steps:t1', activities: [tool('t1', 1), tool('t2', 3)] }])
  })

  it('keeps a subagent\'s words inside the steps; an empty commentary still streaming is no step', () => {
    // The live line under the turn says "Thinking…"; the steps box holds no "Thinking..." row
    const sub = said('s1', 2, 'Subagent looking around', { parentId: 'task1' })
    const streaming = said('p1', 3, '', { status: 'running' })
    const parts = splitWorkByCommentary([tool('t1', 1), sub, streaming])
    expect(parts).toEqual([{ kind: 'steps', key: 'steps:t1', activities: [tool('t1', 1), sub] }])
    // Alone it makes no empty box
    expect(splitWorkByCommentary([streaming])).toEqual([])
  })

  it('shows words still streaming as they come', () => {
    const parts = splitWorkByCommentary([tool('t1', 1), said('p1', 2, 'Now I\'ll run', { status: 'running' })])
    expect(parts.map(p => p.kind)).toEqual(['steps', 'text'])
  })

  it('a turn of steps only stays one run', () => {
    expect(splitWorkByCommentary([tool('t1', 1), tool('t2', 2)]).map(p => p.kind)).toEqual(['steps'])
  })
})
