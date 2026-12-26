import { describe, expect, it } from 'bun:test'
import { boxFrom, commentInFrame, commentRows, commentsHintKey, commentStatusLabel, heldCount, isWatchedNewVersion, pinPlace } from '../artifact-comments-model'

// ART-40 (#273): what comment mode draws.

const c = (id: string, extra: Record<string, unknown> = {}) => ({ id, version: 1, createdAt: 'x', text: 't', target: { kind: 'whole' }, ...extra })

describe('comment mode model', () => {
  it('numbers comments in the order made and reads their status as of the version shown', () => {
    const config = { comments: [c('a', { sentAt: 'x', resolvedBy: 2 }), c('b'), c('d', { version: 2, sentAt: 'x' }), 'junk'] }
    const v1 = commentRows(config, 1)
    expect(v1.map(r => [r.comment.id, r.number, r.status])).toEqual([['a', 1, 'sent'], ['b', 2, 'held']])
    const v2 = commentRows(config, 2)
    expect(v2.map(r => [r.comment.id, r.number, r.status])).toEqual([['a', 1, 'resolved'], ['b', 2, 'held'], ['d', 3, 'sent']])
    expect(heldCount(v2)).toBe(1)
    expect(commentStatusLabel(v2[0]!)).toEqual({ key: 'artifacts.comments.status.resolved', values: { n: 2 } })
  })

  it('says where comments go: to the agent that made it, or for a person\'s own creation to a chat', () => {
    expect(commentsHintKey({ owner: { kind: 'session', sessionId: 's1' } })).toBe('artifacts.comments.hint')
    expect(commentsHintKey({ owner: { kind: 'user' } })).toBe('artifacts.comments.hintOwn')
  })

  it('places a pin at the top right of its box, scaled to the width drawn now', () => {
    expect(pinPlace({ x: 100, y: 40, width: 50, height: 10, viewWidth: 800 }, 800)).toEqual({ left: 150, top: 40 })
    expect(pinPlace({ x: 100, y: 40, width: 50, height: 10, viewWidth: 800 }, 400)).toEqual({ left: 75, top: 40 })
    // A part that ends at the edge, or begins at the top, keeps its whole pin in sight (#1113)
    expect(pinPlace({ x: 0, y: 0, width: 400, height: 30, viewWidth: 400 }, 400)).toEqual({ left: 376, top: 22 })
    expect(pinPlace(undefined, 400)).toBeNull()
    expect(boxFrom({ x: 50, y: 10 }, { x: 20, y: 30 })).toEqual({ x: 20, y: 10, width: 30, height: 20 })
  })

  it('lets the frame point on a page or an app, the viewer on everything it draws itself', () => {
    expect(['html', 'app'].every(type => commentInFrame(type as never))).toBe(true)
    expect(['doc', 'code', 'slides', 'sheet', 'design', 'svg', 'mermaid', 'whiteboard', 'data'].some(type => commentInFrame(type as never))).toBe(false)
  })

  it('tells a watcher about a version an agent wrote, never their own', () => {
    const artifact = { watched: true, currentVersion: 2 }
    expect(isWatchedNewVersion({ change: 'updated', version: 2, artifact }, 'agent')).toBe(true)
    expect(isWatchedNewVersion({ change: 'updated', version: 2, artifact }, 'user')).toBe(false)
    expect(isWatchedNewVersion({ change: 'updated', version: 2, artifact: { watched: false, currentVersion: 2 } }, 'agent')).toBe(false)
    expect(isWatchedNewVersion({ change: 'comments', version: 2, artifact }, 'agent')).toBe(false)
  })
})
