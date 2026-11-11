import { describe, expect, it } from 'bun:test'
import { buildToolAllowlist, TOOL_SEARCH_TOOL_NAME } from './tool-allowlist.ts'

describe('buildToolAllowlist (MCP-09 Load tools when needed)', () => {
  const tools = ['read', 'mcp__session__SubmitPlan', 'mcp__issues__list_issues', 'mcp__issues__get_issue', 'mcp__crm__api_crm']

  it('names every tool when nothing is deferred, and leaves tool_search out', () => {
    expect(buildToolAllowlist(tools, new Set())).toEqual(tools)
  })

  it('lists deferred tools only as patterns, so they are registered but not initially active, and adds tool_search', () => {
    const deferred = new Set(['mcp__issues__list_issues', 'mcp__issues__get_issue'])
    const list = buildToolAllowlist(tools, deferred)
    expect(list).toEqual(['read', 'mcp__session__SubmitPlan', 'mcp__issues__list_issues*', 'mcp__issues__get_issue*', 'mcp__crm__api_crm', TOOL_SEARCH_TOOL_NAME])
    // Initially active tools are the plain names: no deferred one
    expect(list.filter(name => deferred.has(name))).toEqual([])
    // Registration matches every tool
    expect(tools.every(name => list.includes(name) || list.includes(`${name}*`))).toBe(true)
  })
})
