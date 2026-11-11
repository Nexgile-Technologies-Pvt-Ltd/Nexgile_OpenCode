/**
 * Pages actions start local MCP servers through their own pool; with MCP sandboxing on in
 * Settings > Sandbox (issue #11) those servers must run in the sandbox like a session's.
 */
import { describe, expect, it } from 'bun:test'
import { pagesMcpPoolOptions } from './pages'

describe('Pages MCP pool', () => {
  it('runs stdio servers under the sandbox settings, with a stable id per workspace', () => {
    const a = pagesMcpPoolOptions('/work/space-a')
    const again = pagesMcpPoolOptions('/work/space-a')
    const b = pagesMcpPoolOptions('/work/space-b')
    expect(a.workspaceRootPath).toBe('/work/space-a')
    expect(a.sandbox.sessionId).toMatch(/^pages-[0-9a-f]{12}$/)
    expect(again.sandbox.sessionId).toBe(a.sandbox.sessionId)
    expect(b.sandbox.sessionId).not.toBe(a.sandbox.sessionId)
  })
})
