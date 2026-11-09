/**
 * `#terminal` chat context (desktop): typing `#terminal` in a message attaches the session
 * terminal's recent output — the lines on its screen and scrollback, as plain text — through the
 * chat-context providers (see chat-context.ts), so it reaches the agent as a collapsed
 * `<context provider="terminal">` block. Kiro KR-55.
 */

import type { TerminalOutput } from '@nexgile/shared/protocol'
import { isWebUI } from '@/lib/platform'
import { newContextItemId, registerContextProvider, type ChatContextItem } from '@/lib/chat-context'

/** Last path segment (either separator) */
function folderName(path: string): string {
  const parts = path.split(/[\\/]+/).filter(Boolean)
  return parts[parts.length - 1] ?? path
}

/** The context item for a terminal's output, or null when there is nothing to attach. */
export function terminalContextItem(output: TerminalOutput | null): ChatContextItem | null {
  if (!output || !output.text.trim()) return null
  return {
    id: newContextItemId(),
    provider: 'terminal',
    label: `terminal · ${folderName(output.cwd)}`,
    body: output.text,
    attrs: {
      shell: output.shell,
      cwd: output.cwd,
      status: output.running ? 'running' : `exited (code ${output.exitCode ?? 'unknown'})`,
      lines: String(output.lineCount),
      ...(output.truncated ? { truncated: 'true' } : {}),
    },
  }
}

/** Reads the session terminal's output from the main process (null without a terminal). */
export async function resolveTerminalContext(sessionId: string): Promise<ChatContextItem | null> {
  const api = typeof window !== 'undefined' ? window.electronAPI?.terminal : undefined
  if (!api || !sessionId) return null
  const output = await api.getOutput(sessionId)
  return terminalContextItem(output)
}

// Desktop only: the shell runs in the app's main process
if (!isWebUI) {
  registerContextProvider({
    id: 'terminal',
    descriptionKey: 'terminal.contextDescription',
    resolve: ({ sessionId }) => resolveTerminalContext(sessionId),
  })
}
