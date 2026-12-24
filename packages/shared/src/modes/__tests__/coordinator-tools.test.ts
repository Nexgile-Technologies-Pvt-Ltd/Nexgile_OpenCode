/**
 * THR-03 (#144): `start_thread` and `list_threads` are a project coordinator's tools. Only
 * Coordinator mode (the hidden mode a coordinator chat runs in) is offered them, in both backends.
 */

import { describe, expect, it } from 'bun:test'
import { claudeDisallowedToolsForMode, getAllModes, getModeBySlug, isToolOfferedInMode } from '../index.ts'
import { evaluateModeToolUse } from '../policy.ts'
import { SESSION_TOOL_NAMES } from '@nexgile/session-tools-core'
import { COORDINATOR_ONLY_APP_TOOLS } from '../tool-groups.ts'
import { COORDINATOR_TOOLS } from '../prompts/coordinator-prompt.ts'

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

  it('include following up, stopping and resolving a thread', () => {
    for (const name of ['message_thread', 'stop_thread', 'resolve_thread']) {
      expect(COORDINATOR_ONLY_APP_TOOLS.has(name)).toBe(true)
      expect(SESSION_TOOL_NAMES.has(name)).toBe(true)
      expect(isToolOfferedInMode(coordinator, `mcp__session__${name}`)).toBe(true)
    }
  })

  it('gets every tool that its own list names and the app has: none is taken away by a second list', () => {
    const named = COORDINATOR_TOOLS.filter(name => SESSION_TOOL_NAMES.has(name))
    expect(named).toContain('nxgraph_explore')
    for (const name of named) {
      expect({ name, offered: isToolOfferedInMode(coordinator, `mcp__session__${name}`) }).toEqual({ name, offered: true })
      expect({ name, left: claudeDisallowedToolsForMode(coordinator, SESSION_TOOL_NAMES).includes(`mcp__session__${name}`) }).toEqual({ name, left: false })
    }
  })

  it('are the only app tools the coordinator gets, besides project memory and the code graph', () => {
    // Delegation, sessions, pages, preferences and feedback tools went to the coordinator because
    // app tools skip a mode's tool list: it must hand work to threads only through its project tools.
    // ART-13: and making, reading, listing and updating the project chat's artifacts (not deleting);
    // ART-46: and the rows of the project's pages (a tracker its threads share).
    const kept = new Set([...COORDINATOR_ONLY_APP_TOOLS, 'project_memory_append', 'memory_read', 'create_artifact', 'update_artifact', 'read_artifact', 'list_artifacts', 'read_rows', 'write_rows',
      'nxgraph_explore', 'nxgraph_callers', 'nxgraph_callees', 'nxgraph_impact'])
    for (const name of SESSION_TOOL_NAMES) {
      expect({ name, offered: isToolOfferedInMode(coordinator, `mcp__session__${name}`) }).toEqual({ name, offered: kept.has(name) })
    }
    for (const name of ['new_task', 'new_parallel_tasks', 'spawn_session', 'send_agent_message', 'send_developer_feedback', 'set_session_status', 'create_task', 'create_page', 'switch_mode', 'SubmitPlan']) {
      expect(evaluateModeToolUse(coordinator, `mcp__session__${name}`, {}).type).toBe('block')
    }
    // The Claude backend leaves them out of the query too.
    const disallowed = claudeDisallowedToolsForMode(coordinator, SESSION_TOOL_NAMES)
    expect(disallowed).toContain('mcp__session__new_parallel_tasks')
    expect(disallowed).toContain('mcp__session__send_agent_message')
    expect(disallowed).not.toContain('mcp__session__message_thread')
    expect(disallowed).not.toContain('mcp__session__project_memory_append')
  })

  it('leave every other mode\'s app tools as they were', () => {
    const code = getModeBySlug('code')!
    for (const name of ['new_task', 'spawn_session', 'send_agent_message', 'create_page', 'project_memory_append']) {
      expect(isToolOfferedInMode(code, `mcp__session__${name}`)).toBe(true)
    }
    expect(claudeDisallowedToolsForMode(code, SESSION_TOOL_NAMES)).toEqual(claudeDisallowedToolsForMode(code).concat(
      [...SESSION_TOOL_NAMES].map(n => `mcp__session__${n}`).filter(n => !isToolOfferedInMode(code, n) && !claudeDisallowedToolsForMode(code).includes(n)),
    ))
  })
})
