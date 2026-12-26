import { describe, expect, it } from 'bun:test'
import { answersArtifactAsk } from '../artifact-asks'

const v = (n: number, author: 'agent' | 'user') => ({ n, author })

describe('the version that answers a request to change a part', () => {
  it('is the first one after the version the person selected in, by the agent', () => {
    expect(answersArtifactAsk({ base: 1 }, 2, [v(2, 'agent'), v(1, 'agent')])).toBe(true)
    expect(answersArtifactAsk(undefined, 2, [v(2, 'agent'), v(1, 'agent')])).toBe(false)
    expect(answersArtifactAsk({ base: 1 }, 1, [v(1, 'agent')])).toBe(false)
  })

  it('is not a later version: its Undo would take back what else was changed since', () => {
    expect(answersArtifactAsk({ base: 1 }, 3, [v(3, 'agent'), v(2, 'agent'), v(1, 'agent')])).toBe(false)
  })

  it('is not one the person saved, nor the agent\'s after it', () => {
    expect(answersArtifactAsk({ base: 1 }, 2, [v(2, 'user'), v(1, 'agent')])).toBe(false)
    expect(answersArtifactAsk({ base: 1 }, 3, [v(3, 'agent'), v(2, 'user'), v(1, 'agent')])).toBe(false)
  })

  it('waits for the list of versions', () => {
    expect(answersArtifactAsk({ base: 1 }, 2, [v(1, 'agent')])).toBe(false)
  })
})
