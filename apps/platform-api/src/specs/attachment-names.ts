/**
 * File names of attachments (SPC-17 step 4). The name a person gave a file is kept as it is (1 to 200 characters, no
 * control character) and only ever shown as text; every path built from it goes through `safeAssetName`, so a name
 * can never reach outside the folder it is written to: `../../.github/workflows/x.yml.png` becomes
 * `github-workflows-x.yml.png`, and an export writes it as `assets/<attachmentId>-github-workflows-x.yml.png` (the id
 * keeps every name unique).
 */

/** The longest name `safeAssetName` gives. */
export const SAFE_ASSET_NAME_MAX = 80

const EXTENSION = /\.[A-Za-z0-9]{1,10}$/

const trimEdges = (s: string) => s.replace(/^[.-]+/, '').replace(/(?<![.-])[.-]+$/, '')

/**
 * Unicode NFC; every character outside `A-Z a-z 0-9 . _ -` becomes `-`; runs of `-` become one; leading and trailing
 * `.` and `-` go; at most 80 characters, keeping the extension; `file` when nothing is left. Pure.
 */
export function safeAssetName(name: string): string {
  const cleaned = trimEdges(
    name
      .normalize('NFC')
      .replace(/[^A-Za-z0-9._-]/g, '-')
      .replace(/-{2,}/g, '-'),
  )
  if (cleaned.length <= SAFE_ASSET_NAME_MAX) return cleaned || 'file'
  const ext = EXTENSION.exec(cleaned)?.[0] ?? ''
  const base = trimEdges(cleaned.slice(0, SAFE_ASSET_NAME_MAX - ext.length))
  if (!base) return ext ? `file${ext}` : 'file'
  return `${base}${ext}`
}

/** The path of an attachment beside its spec's documents: `assets/<attachmentId>-<safeAssetName(name)>`. */
export function assetPath(attachmentId: string, name: string): string {
  return `assets/${attachmentId}-${safeAssetName(name)}`
}

/** The attachment id an `assets/` path starts with, or null (any other path, or a name that is not one of ours). */
export function attachmentIdOfAssetPath(path: string): string | null {
  const m = /^assets\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-[A-Za-z0-9._-]{1,80}$/.exec(path)
  return m ? m[1]! : null
}
