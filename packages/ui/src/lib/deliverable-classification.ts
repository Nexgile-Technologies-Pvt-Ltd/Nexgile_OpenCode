/**
 * How a file someone delivered (a Library item, a thread report's Delivered row) opens
 * (ART-02 #235). Unlike a file link in a chat, which opens the way a developer reads it
 * (`classifyFile`: an .html file as code), a deliverable opens the way the person will read it:
 * a page rendered, an Office file previewed, a document formatted.
 */

export type DeliverableKind = 'html' | 'office' | 'markdown' | 'pdf' | 'image' | 'other'

const HTML = new Set(['html', 'htm'])
const OFFICE = new Set(['docx', 'xlsx', 'pptx'])
const MARKDOWN = new Set(['md', 'mdx', 'markdown'])
const IMAGE = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif'])

/** The file's extension, lowercased; works for POSIX and Windows paths. */
export function deliverableExtension(filePath: string): string {
  const base = filePath.split(/[\\/]/).pop() ?? filePath
  const dot = base.lastIndexOf('.')
  if (dot <= 0) return ''
  return base.slice(dot + 1).toLowerCase()
}

export function classifyDeliverable(filePath: string): DeliverableKind {
  const ext = deliverableExtension(filePath)
  if (HTML.has(ext)) return 'html'
  if (OFFICE.has(ext)) return 'office'
  if (MARKDOWN.has(ext)) return 'markdown'
  if (ext === 'pdf') return 'pdf'
  if (IMAGE.has(ext)) return 'image'
  return 'other'
}
