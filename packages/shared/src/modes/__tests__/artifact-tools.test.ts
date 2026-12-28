/**
 * ART-13 (#246): which modes are offered the artifact tools. Every mode makes the artifacts the
 * person asks for, read-only ones (Plan, Ask) included; the Explore helper only reads; the
 * coordinator makes, reads, lists and updates but never deletes.
 */

import { describe, expect, it } from 'bun:test'
import { claudeDisallowedToolsForMode, getAllModes, getModeBySlug, isToolOfferedInMode } from '../index.ts'
import { evaluateModeToolUse } from '../policy.ts'
import { SESSION_TOOL_NAMES } from '@nexgile/session-tools-core'

const ALL = ['create_artifact', 'update_artifact', 'read_artifact', 'list_artifacts', 'delete_artifact', 'export_artifact', 'write_artifact_data', 'read_rows', 'write_rows']
const offered = (slug: string) => {
  const mode = getModeBySlug(slug)!
  return ALL.filter(name => isToolOfferedInMode(mode, `mcp__session__${name}`))
}

describe('artifact tools by mode (ART-13)', () => {
  it('are registered session tools', () => {
    for (const name of ALL) expect(SESSION_TOOL_NAMES.has(name)).toBe(true)
  })

  it('Code, Plan and Ask are offered every artifact tool', () => {
    for (const slug of ['code', 'plan', 'ask']) expect({ slug, tools: offered(slug) }).toEqual({ slug, tools: ALL })
  })

  it('the Explore helper only reads and lists', () => {
    const explore = getModeBySlug('explore')!
    expect(offered('explore')).toEqual(['read_artifact', 'list_artifacts', 'read_rows'])
    expect(evaluateModeToolUse(explore, 'mcp__session__create_artifact', {}).type).toBe('block')
    const disallowed = claudeDisallowedToolsForMode(explore, SESSION_TOOL_NAMES)
    expect(disallowed).toContain('mcp__session__create_artifact')
    expect(disallowed).not.toContain('mcp__session__read_artifact')
  })

  it('the coordinator makes, reads, lists and updates, and keeps rows (ART-46), but does not delete or write data', () => {
    expect(offered('coordinator')).toEqual(['create_artifact', 'update_artifact', 'read_artifact', 'list_artifacts', 'read_rows', 'write_rows'])
  })

  it('every other visible mode, including ones that name their tools, can make and read artifacts', () => {
    for (const mode of getAllModes()) {
      if (mode.slug === 'explore' || mode.slug === 'coordinator' || mode.slug === 'try-out') continue
      expect({ slug: mode.slug, create: isToolOfferedInMode(mode, 'mcp__session__create_artifact'), read: isToolOfferedInMode(mode, 'mcp__session__read_artifact') })
        .toEqual({ slug: mode.slug, create: true, read: true })
    }
  })
})
