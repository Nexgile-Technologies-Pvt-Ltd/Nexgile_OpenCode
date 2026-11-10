import { describe, expect, it } from 'bun:test'
import { getAllModes, listedModes } from '@nexgile/shared/modes'
import { adjacentModeSlug } from '../ComposerSessionModeChip'

describe('Next Mode / Previous Mode (MSH-04)', () => {
  const modes = listedModes(getAllModes([]))
  const slugs = modes.map(mode => mode.slug)

  it('steps through the listed modes in picker order and wraps at both ends', () => {
    expect(adjacentModeSlug(modes, slugs[0]!, 1)).toBe(slugs[1])
    expect(adjacentModeSlug(modes, slugs[1]!, -1)).toBe(slugs[0])
    expect(adjacentModeSlug(modes, slugs[slugs.length - 1]!, 1)).toBe(slugs[0])
    expect(adjacentModeSlug(modes, slugs[0]!, -1)).toBe(slugs[slugs.length - 1])
  })

  it('goes to the first listed mode from a mode that is not listed, and does nothing with none', () => {
    expect(adjacentModeSlug(modes, 'no-such-mode', 1)).toBe(slugs[0])
    expect(adjacentModeSlug([], 'code', 1)).toBeUndefined()
  })
})
