import { describe, expect, it } from 'bun:test'
import { lookingAtArtifact, openInPanel } from '../artifact-panel'

describe('artifact side panel state (ART-22)', () => {
  it('opens an artifact, following the latest version unless one is chosen', () => {
    expect(openInPanel(undefined, { id: 'plan-1' })).toEqual({ id: 'plan-1', open: true })
    expect(openInPanel(undefined, { id: 'plan-1', version: 2 })).toEqual({ id: 'plan-1', version: 2, open: true })
  })

  it('replaces the artifact shown, and a new one brings the chip back', () => {
    const previous = { id: 'plan-1', open: true, shown: { name: 'Plan', version: 3 }, chipRemoved: true }
    expect(openInPanel(previous, { id: 'flow-2' })).toEqual({ id: 'flow-2', open: true })
  })

  it('reopening the same artifact keeps what it shows and the removed chip', () => {
    const previous = { id: 'plan-1', open: false, shown: { name: 'Plan', version: 3 }, chipRemoved: true }
    expect(openInPanel(previous, { id: 'plan-1' })).toEqual({ id: 'plan-1', open: true, shown: { name: 'Plan', version: 3 }, chipRemoved: true })
  })

  it('sends the open artifact with the next message until the chip is removed', () => {
    const open = { id: 'plan-1', open: true, shown: { name: 'Launch plan', version: 3 } }
    expect(lookingAtArtifact(open)).toEqual({ id: 'plan-1', version: 3, name: 'Launch plan' })
    expect(lookingAtArtifact({ ...open, chipRemoved: true })).toBeNull()
    expect(lookingAtArtifact({ ...open, open: false })).toBeNull()
    expect(lookingAtArtifact({ id: 'plan-1', open: true })).toBeNull() // not loaded yet
    expect(lookingAtArtifact(undefined)).toBeNull()
  })
})
