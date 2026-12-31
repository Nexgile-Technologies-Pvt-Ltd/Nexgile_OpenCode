/**
 * What the status bar shows (issue #24), as pure functions for tests: the agent's state and how
 * file paths and languages read.
 */

import i18n from 'i18next'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import type { WaitingFor } from '@/lib/pending-inputs'
import { getPathBasename } from '@/lib/platform'

export type AgentState = 'working' | WaitingFor | 'error' | 'idle'

/** The agent's state for a session */
export function agentStateOf(
  meta: { isProcessing?: boolean; lastMessageRole?: string } | undefined,
  waiting: WaitingFor | null,
): AgentState {
  if (waiting) return waiting
  if (meta?.isProcessing) return 'working'
  if (meta?.lastMessageRole === 'error') return 'error'
  return 'idle'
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
  if (languageId === 'plaintext' && shownLocale()) return i18n.t('artifacts.code.plainText')
  return LANGUAGE_NAMES[languageId] ?? languageId.charAt(0).toUpperCase() + languageId.slice(1)
}
