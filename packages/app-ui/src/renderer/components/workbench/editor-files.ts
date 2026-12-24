/**
 * Which files open in the code editor on a plain click (others keep their in-app preview:
 * images, PDFs, Office documents…). "Open in Editor" works for any file regardless.
 */

import { classifyFile } from '@nexgile/ui'
import { getExtensionsSnapshot } from '@/lib/extensions'

export function isEditorTextFile(name: string): boolean {
  const lower = name.toLowerCase()
  // Every type of text the app can show; Markdown keeps its own preview
  const { type } = classifyFile(lower)
  if (type === 'code' || type === 'json' || type === 'text') return true
  // Languages from installed extensions (#67)
  const fileTypes = getExtensionsSnapshot()?.fileTypes
  if (fileTypes?.filenames.includes(lower) || fileTypes?.extensions.some(ext => lower.endsWith(ext))) return true
  return false
}
