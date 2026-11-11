import { describe, expect, it } from 'bun:test'
import type { TerminalOutput } from '@nexgile/shared/protocol'
import { expandChatContext, findContextTokens, listContextProviders } from '../chat-context'
import { terminalContextItem } from '../terminal-context'

const output: TerminalOutput = {
  terminalId: 's1',
  name: 'Terminal',
  sessionId: 's1',
  cwd: '/work/app',
  shell: '/bin/zsh',
  running: true,
  exitCode: null,
  text: '$ npm test\nFAIL src/a.test.ts\n  expected 1, got 2',
  lineCount: 3,
  truncated: false,
}

describe('#terminal context', () => {
  it('is registered as a chat context provider', () => {
    expect(listContextProviders().some(p => p.id === 'terminal' && p.descriptionKey === 'terminal.contextDescription')).toBe(true)
    expect(findContextTokens('why did #terminal fail?')).toContain('terminal')
  })

  it("turns the terminal's output into a context item", () => {
    const item = terminalContextItem(output)!
    expect(item).toMatchObject({
      provider: 'terminal',
      label: 'terminal · app',
      body: output.text,
      attrs: { shell: '/bin/zsh', cwd: '/work/app', status: 'running', lines: '3' },
    })
    expect(terminalContextItem({ ...output, running: false, exitCode: 2, truncated: true })!.attrs)
      .toMatchObject({ status: 'exited (code 2)', truncated: 'true' })
    expect(terminalContextItem({ ...output, cwd: 'C:\\Users\\me\\repo' })!.label).toBe('terminal · repo')
  })

  it('attaches nothing without a terminal or output', () => {
    expect(terminalContextItem(null)).toBeNull()
    expect(terminalContextItem({ ...output, text: '  \n' })).toBeNull()
  })

  it("reads the message's session terminal when the message is sent", async () => {
    const requested: string[] = []
    ;(globalThis as unknown as { window: unknown }).window = {
      electronAPI: {
        terminal: {
          getOutput: async (sessionId: string) => {
            requested.push(sessionId)
            return output
          },
        },
      },
    }
    try {
      const result = await expandChatContext('session-7', 'what failed in #terminal?')
      expect(requested).toEqual(['session-7'])
      expect(result.empty).toEqual([])
      expect(result.message).toContain('<context provider="terminal" shell="/bin/zsh" cwd="/work/app" status="running" lines="3">')
      expect(result.message).toContain('FAIL src/a.test.ts')
      expect(result.badges).toHaveLength(1)
      expect(result.badges[0]).toMatchObject({ type: 'context', label: 'terminal · app' })
    } finally {
      delete (globalThis as unknown as { window?: unknown }).window
    }
  })
})
