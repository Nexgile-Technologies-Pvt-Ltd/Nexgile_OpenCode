/**
 * THR-03 (#144): `start_thread` and `list_threads` are a project coordinator's tools. Only
 * Coordinator mode (the hidden mode a coordinator chat runs in) is offered them, in both backends.
 */

import { describe, expect, it } from 'bun:test'
import { claudeDisallowedToolsForMode, getAllModes, getModeBySlug, isToolOfferedInMode } from '../index.ts'
import { evaluateModeToolUse } from '../policy.ts'
import { COORDINATOR_ONLY_APP_TOOLS } from '../tool-groups.ts'

const coordinator = getModeBySlug('coordinator')!

describe('Threads coordinator tools (THR-03)', () => {
  it('are offered in Coordinator mode', () => {
    for (const name of COORDINATOR_ONLY_APP_TOOLS) {
      expect(isToolOfferedInMode(coordinator, `mcp__session__${name}`)).toBe(true)
      expect(isToolOfferedInMode(coordinator, name)).toBe(true)
    }
    expect(claudeDisallowedToolsForMode(coordinator)).not.toContain('mcp__session__start_thread')
    expect(claudeDisallowedToolsForMode(coordinator)).not.toContain('mcp__session__list_threads')
  })

  it('are offered in no other mode, and the policy refuses them there', () => {
    for (const mode of getAllModes()) {
      if (mode.slug === 'coordinator') continue
      for (const name of COORDINATOR_ONLY_APP_TOOLS) {
        expect(isToolOfferedInMode(mode, `mcp__session__${name}`)).toBe(false)
        expect(claudeDisallowedToolsForMode(mode)).toContain(`mcp__session__${name}`)
      }
    }
    const code = getModeBySlug('code')!
    expect(evaluateModeToolUse(code, 'mcp__session__start_thread', { title: 'x', task: 'y' })).toMatchObject({ type: 'block' })
    expect(evaluateModeToolUse(coordinator, 'mcp__session__start_thread', { title: 'x', task: 'y' }).type).not.toBe('block')
  })
})
