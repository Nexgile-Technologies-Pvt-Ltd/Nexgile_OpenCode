/**
 * What a file card previews (ART-25's Files row of a workstream): the picture itself for an image,
 * the first lines for a text file (Markdown, CSV, code…), else its extension. Pure, browser-safe.
 */

/** Images the card draws: a small preview, or the file itself when the preview cannot be made. */
export const IMAGE_PREVIEW_EXTENSIONS: ReadonlySet<string> = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'svg'])

/** Text files the card shows the first lines of. */
export const TEXT_PREVIEW_EXTENSIONS: ReadonlySet<string> = new Set([
  'md', 'markdown', 'mdx', 'txt', 'text', 'log', 'csv', 'tsv', 'json', 'jsonl', 'yaml', 'yml', 'toml', 'ini', 'xml',
  'html', 'htm', 'css', 'js', 'jsx', 'ts', 'tsx', 'py', 'rb', 'go', 'rs', 'java', 'sh', 'sql',
])

/** A text file larger than this shows its extension: its first lines are not worth reading it all. */
export const TEXT_PREVIEW_MAX_BYTES = 512 * 1024

/** An image the preview cannot be made of is drawn from the file itself only up to this size. */
export const IMAGE_FULL_READ_MAX_BYTES = 2 * 1024 * 1024

/** The characters of a text file the card reads its first lines from. */
export const TEXT_PREVIEW_CHARS = 4000

export type FilePreviewKind = 'image' | 'text' | 'other'

/** The file's extension, lower case, without the dot ("" when it has none). */
export function fileExtension(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name
  const dot = base.lastIndexOf('.')
  return dot > 0 && dot < base.length - 1 ? base.slice(dot + 1).toLowerCase() : ''
}

/** The extension as the card labels it ("JPG", at most 5 letters; "" when it has none). */
export function fileExtensionLabel(name: string): string {
  return fileExtension(name).toUpperCase().slice(0, 5)
}

/** What the card shows for a file of this name and size. */
export function filePreviewKind(name: string, sizeBytes?: number): FilePreviewKind {
  const ext = fileExtension(name)
  if (IMAGE_PREVIEW_EXTENSIONS.has(ext)) return 'image'
  if (TEXT_PREVIEW_EXTENSIONS.has(ext) && (sizeBytes === undefined || sizeBytes <= TEXT_PREVIEW_MAX_BYTES)) return 'text'
  return 'other'
}
