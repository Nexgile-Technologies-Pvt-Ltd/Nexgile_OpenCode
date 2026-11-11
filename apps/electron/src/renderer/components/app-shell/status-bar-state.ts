/**
 * What the status bar shows (issue #24), as pure functions for tests: the agent's state, the
 * sandbox indicator, and how file paths and languages read.
 */

import { getPathBasename } from '@/lib/platform'
import type { SandboxStatus } from '../../../shared/types'

export type AgentState = 'working' | 'attention' | 'error' | 'idle'

/** The agent's state for a session */
export function agentStateOf(
  meta: { isProcessing?: boolean; lastMessageRole?: string } | undefined,
  hasPendingRequest: boolean,
): AgentState {
  if (hasPendingRequest) return 'attention'
  if (meta?.isProcessing) return 'working'
  if (meta?.lastMessageRole === 'error') return 'error'
  return 'idle'
}

export type SandboxIndicator = 'on' | 'off' | 'unavailable' | 'refusing'

/** What the sandbox item shows */
export function sandboxIndicatorOf(status: SandboxStatus): SandboxIndicator {
  if (status.active) return 'on'
  if (!status.enabled) return 'off'
  return status.refusing ? 'refusing' : 'unavailable'
}

/** `path` relative to `base` when inside it (either separator), else the file name. */
export function displayPath(path: string, base: string | undefined): string {
  if (base) {
    const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '')
    const file = norm(path)
    const root = norm(base)
    const sameCase = /^[a-z]:\//i.test(root) ? file.toLowerCase().startsWith(`${root.toLowerCase()}/`) : file.startsWith(`${root}/`)
    if (root && sameCase) return file.slice(root.length + 1)
  }
  return getPathBasename(path)
}

const LANGUAGE_NAMES: Record<string, string> = {
  typescript: 'TypeScript',
  javascript: 'JavaScript',
  json: 'JSON',
  css: 'CSS',
  scss: 'SCSS',
  less: 'Less',
  html: 'HTML',
  markdown: 'Markdown',
  python: 'Python',
  rust: 'Rust',
  go: 'Go',
  java: 'Java',
  csharp: 'C#',
  cpp: 'C++',
  c: 'C',
  shell: 'Shell',
  powershell: 'PowerShell',
  yaml: 'YAML',
  xml: 'XML',
  sql: 'SQL',
  plaintext: 'Plain Text',
}

export function languageName(languageId: string): string {
  return LANGUAGE_NAMES[languageId] ?? languageId.charAt(0).toUpperCase() + languageId.slice(1)
}
