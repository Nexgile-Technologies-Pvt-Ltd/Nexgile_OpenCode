/**
 * Which files open in the code editor on a plain click (others keep their in-app preview:
 * images, PDFs, Office documents…). "Open in Editor" works for any file regardless.
 */

import { getExtensionsSnapshot } from '@/lib/extensions'

const TEXT_EXTENSIONS = new Set([
  'txt', 'log', 'csv', 'tsv', 'json', 'jsonc', 'json5', 'jsonl', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'env', 'xml',
  'js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'mts', 'cts', 'css', 'scss', 'less', 'html', 'htm', 'vue', 'svelte',
  'py', 'rb', 'go', 'rs', 'java', 'kt', 'kts', 'swift', 'c', 'h', 'cc', 'cpp', 'hpp', 'cs', 'php', 'pl', 'lua', 'r',
  'sh', 'bash', 'zsh', 'fish', 'ps1', 'bat', 'cmd', 'sql', 'graphql', 'gql', 'proto', 'dart', 'scala', 'clj', 'ex', 'exs',
  'erl', 'hs', 'ml', 'fs', 'tf', 'hcl', 'gradle', 'cmake', 'make', 'mk', 'dockerfile', 'gitignore', 'editorconfig', 'diff', 'patch',
])

const TEXT_FILENAMES = new Set(['dockerfile', 'makefile', 'license', 'readme', '.gitignore', '.env', '.npmrc', '.prettierrc', '.eslintrc'])

export function isEditorTextFile(name: string): boolean {
  const lower = name.toLowerCase()
  if (TEXT_FILENAMES.has(lower)) return true
  // Languages from installed extensions (#67)
  const fileTypes = getExtensionsSnapshot()?.fileTypes
  if (fileTypes?.filenames.includes(lower) || fileTypes?.extensions.some(ext => lower.endsWith(ext))) return true
  const dot = lower.lastIndexOf('.')
  if (dot === -1) return false
  return TEXT_EXTENSIONS.has(lower.slice(dot + 1))
}
