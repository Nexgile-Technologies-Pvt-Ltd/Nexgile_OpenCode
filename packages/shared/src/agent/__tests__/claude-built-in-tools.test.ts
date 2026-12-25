import { describe, expect, it } from 'bun:test'
import { MINI_AGENT_MCP_KEYS, MINI_AGENT_TOOLS } from '../base-agent.ts'
import { claudeBuiltInTools } from '../claude-agent/mini-agent.ts'

const mini = (enabled: boolean) => ({ enabled, tools: enabled ? MINI_AGENT_TOOLS : [], mcpServerKeys: enabled ? MINI_AGENT_MCP_KEYS : [], minimizeThinking: enabled })

describe('claudeBuiltInTools', () => {
  it('gives a session that works from its prompt alone none, whatever else it is', () => {
    expect(claudeBuiltInTools(mini(false), true)).toEqual([])
    expect(claudeBuiltInTools(mini(true), true)).toEqual([])
  })

  it('gives a chat the whole set, and a mini agent its short list', () => {
    expect(claudeBuiltInTools(mini(false), false)).toEqual({ type: 'preset', preset: 'claude_code' })
    expect(claudeBuiltInTools(mini(true), false)).toEqual([...MINI_AGENT_TOOLS])
  })
})
