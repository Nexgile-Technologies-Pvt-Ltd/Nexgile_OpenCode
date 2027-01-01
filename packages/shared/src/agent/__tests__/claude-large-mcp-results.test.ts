import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ClaudeAgent } from '../claude-agent.ts'
import { SECRET_ENV_NAMES_ENV } from '../secret-output.ts'

// Large MCP results used to be guarded only in the app's copy of the event, after the model had
// already read the full result; the PostToolUse hook now replaces them before the model sees them.
describe('ClaudeAgent large MCP tool results', () => {
  let root: string
  let summaries: string[]

  function agent() {
    const instance = Object.create(ClaudeAgent.prototype) as any
    instance.config = { session: { id: 'session-1' }, workspace: { rootPath: root } }
    instance.usageTracker = { getContextWindow: () => 200_000 }
    instance.getSummarizeCallback = () => async (prompt: string) => {
      summaries.push(prompt)
      return 'THE SUMMARY'
    }
    return instance
  }

  const postToolUse = (tool_name: string, tool_response: unknown) => ({
    hook_event_name: 'PostToolUse',
    tool_name,
    tool_input: { query: 'open issues', _intent: 'List the open issues' },
    tool_response,
    tool_use_id: 'toolu_1',
  })
  const big = `FIRST LINE\n${'issue #1234 [bug] something is broken in a long way\n'.repeat(4_000)}`

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'claude-large-mcp-'))
    summaries = []
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('replaces a large MCP result with the saved-file summary, keeping the block shape', async () => {
    const image = { type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' }
    const output = await agent().guardLargeMcpToolOutput(postToolUse('mcp__github__list_issues', [{ type: 'text', text: big }, image]))

    expect(output.continue).toBe(true)
    const updated = output.hookSpecificOutput?.updatedToolOutput as Array<{ type: string; text?: string }>
    expect(output.hookSpecificOutput?.hookEventName).toBe('PostToolUse')
    expect(Array.isArray(updated)).toBe(true)
    expect(updated[0]!.type).toBe('text')
    expect(updated[0]!.text).toContain('THE SUMMARY')
    expect(updated[0]!.text!.length).toBeLessThan(big.length / 10)
    expect(updated[1]).toEqual(image)
    expect(summaries[0]).toContain('List the open issues')
  })

  it('keeps a string result a string', async () => {
    const output = await agent().guardLargeMcpToolOutput(postToolUse('mcp__craft-kb__read_doc', big))
    expect(typeof output.hookSpecificOutput?.updatedToolOutput).toBe('string')
  })

  it('leaves small results (even with embedded media) and non-MCP tools alone', async () => {
    expect(await agent().guardLargeMcpToolOutput(postToolUse('mcp__github__list_issues', [{ type: 'text', text: 'two issues' }]))).toEqual({ continue: true })
    const smallJsonWithImage = JSON.stringify({ title: 'Logo', image: `data:image/png;base64,${'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='.repeat(8)}` })
    expect(await agent().guardLargeMcpToolOutput(postToolUse('mcp__craft-kb__get_block', [{ type: 'text', text: smallJsonWithImage }]))).toEqual({ continue: true })
    expect(await agent().guardLargeMcpToolOutput(postToolUse('Bash', big))).toEqual({ continue: true })
    expect(summaries).toEqual([])
  })

  describe("the values of the project's secrets", () => {
    const secretAgent = () => {
      const instance = agent()
      instance.config.envOverrides = { DB_PASSWORD: 'northwind-demo-2', [SECRET_ENV_NAMES_ENV]: 'DB_PASSWORD' }
      return instance
    }

    it("are replaced by the secret's name in a command's output, which keeps its shape", async () => {
      const response = { stdout: 'DB_PASSWORD=northwind-demo-2\nHOME=/root', stderr: '', interrupted: false }
      expect(await secretAgent().replaceToolOutput(postToolUse('Bash', response))).toEqual({
        continue: true,
        hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: { ...response, stdout: 'DB_PASSWORD=[secret DB_PASSWORD]\nHOME=/root' } },
      })
    })

    it('stay in the text of a file, which an edit has to match, and nothing is replaced without a secret in it', async () => {
      expect(await secretAgent().replaceToolOutput(postToolUse('Read', { file: { content: 'pw=northwind-demo-2' } }))).toEqual({ continue: true })
      expect(await secretAgent().replaceToolOutput(postToolUse('Bash', { stdout: 'HOME=/root' }))).toEqual({ continue: true })
      expect(await agent().replaceToolOutput(postToolUse('Bash', { stdout: 'northwind-demo-2' }))).toEqual({ continue: true })
    })

    it('are replaced in a file that the engine wrote of a command, in the cloud, and nowhere on the desktop', async () => {
      const read = { ...postToolUse('Read', { file: { content: 'pw=northwind-demo-2' } }), tool_input: { file_path: '~/.claude/projects/x/tool-results/1.txt' } }
      const before = process.env.NEXGILE_SANDBOX_REQUIRED
      try {
        delete process.env.NEXGILE_SANDBOX_REQUIRED
        expect(await secretAgent().replaceToolOutput(read)).toEqual({ continue: true })
        process.env.NEXGILE_SANDBOX_REQUIRED = '1'
        expect((await secretAgent().replaceToolOutput(read)).hookSpecificOutput?.updatedToolOutput).toEqual({ file: { content: 'pw=[secret DB_PASSWORD]' } })
      } finally {
        if (before === undefined) delete process.env.NEXGILE_SANDBOX_REQUIRED
        else process.env.NEXGILE_SANDBOX_REQUIRED = before
      }
    })

    it('do not reach the summary of a large result either', async () => {
      const output = await secretAgent().replaceToolOutput(postToolUse('mcp__github__list_issues', [{ type: 'text', text: `northwind-demo-2\n${big}` }]))
      expect(JSON.stringify(output)).toContain('THE SUMMARY')
      expect(summaries[0]).toContain('[secret DB_PASSWORD]')
      expect(summaries[0]).not.toContain('northwind-demo-2')
    })
  })
})
