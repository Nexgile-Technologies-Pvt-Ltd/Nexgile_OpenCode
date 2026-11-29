import { describe, expect, it } from 'bun:test'
import { claudeDisallowedToolsForMode, getAllModes, getModeBySlug, isToolOfferedInMode } from '../../modes/index.ts'

describe('spec_checkpoint is a Spec mode tool', () => {
  it('is offered in Spec mode only, in both backends', () => {
    expect(isToolOfferedInMode(getModeBySlug('spec')!, 'mcp__session__spec_checkpoint')).toBe(true)
    expect(claudeDisallowedToolsForMode(getModeBySlug('spec')!)).not.toContain('mcp__session__spec_checkpoint')
    for (const mode of getAllModes()) {
      if (mode.slug === 'spec') continue
      expect({ mode: mode.slug, offered: isToolOfferedInMode(mode, 'spec_checkpoint') }).toEqual({ mode: mode.slug, offered: false })
      expect(claudeDisallowedToolsForMode(mode)).toContain('mcp__session__spec_checkpoint')
    }
  })
})
