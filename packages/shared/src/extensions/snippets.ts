/**
 * VS Code snippet files (#67): `contributes.snippets` points at JSON(C) files of
 *   { "Name": { "prefix": "log" | ["log", "cl"], "body": "..." | ["line", ...], "description": "...", "scope": "javascript,typescript" } }
 * Pure, so tests and both processes can use it.
 */

import type { ContributedSnippet } from './types.ts'

/** Reads a parsed snippet file. `language` is the contribution's language (undefined: the file's own scopes). */
export function parseSnippetFile(data: unknown, extensionId: string, language?: string): ContributedSnippet[] {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return []
  const out: ContributedSnippet[] = []
  for (const [name, raw] of Object.entries(data as Record<string, unknown>)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const item = raw as Record<string, unknown>
    const prefixes = (Array.isArray(item.prefix) ? item.prefix : [item.prefix]).filter((p): p is string => typeof p === 'string' && p.length > 0)
    const body = Array.isArray(item.body) ? item.body.filter((line): line is string => typeof line === 'string').join('\n') : typeof item.body === 'string' ? item.body : null
    if (prefixes.length === 0 || body === null) continue
    const description = typeof item.description === 'string' ? item.description : Array.isArray(item.description) ? item.description.join('\n') : undefined
    const scopes = language ? [language] : typeof item.scope === 'string' ? item.scope.split(',').map(scope => scope.trim()).filter(Boolean) : []
    for (const scope of scopes.length ? scopes : [undefined]) {
      out.push({ extensionId, name, prefixes, body, ...(scope ? { language: scope } : {}), ...(description ? { description } : {}) })
    }
  }
  return out
}

/** Snippets that apply to a language. */
export function snippetsForLanguage(snippets: ContributedSnippet[], languageId: string): ContributedSnippet[] {
  return snippets.filter(snippet => !snippet.language || snippet.language === languageId)
}
