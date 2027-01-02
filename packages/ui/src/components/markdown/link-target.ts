import { splitFilePosition, type FilePosition } from '../../lib/file-position'
import { hasFileEnding } from '../../lib/file-classification'
import { splitPassage } from '../../lib/passage'
import { isFilePathTarget } from './linkify'

export type ResolvedMarkdownLinkTarget =
  /**
   * `line`, `endLine`: the place in the file that the link names (`src/main.rs:49-61`); `quote`, `page`: the passage of
   * a document (`contract.pdf#quote=ends on 30 September`)
   */
  | { kind: 'file'; path: string; line?: number; endLine?: number; quote?: string; page?: number }
  | { kind: 'url'; url: string }

/** Anchor relative file links in the directory of the view that displayed them; `../` leads to its parent. */
export function resolveMarkdownFilePath(path: string, directory?: string | null): string {
  if (!directory || /^(?:\/|~\/|[A-Za-z]:[\\/]|\\\\)/.test(path)) return path
  const parent = /[\\/](?!\.\.$)[^\\/]+$/
  let folder = directory.replace(/[\\/]+$/, '')
  let rest = path
  for (;;) {
    if (/^\.[\\/]/.test(rest)) rest = rest.slice(2)
    else if (/^\.\.[\\/]/.test(rest) && parent.test(folder)) {
      folder = folder.replace(parent, '')
      rest = rest.slice(3)
    } else return folder + '/' + rest
  }
}

/** The folder of a file, as its path names it: `docs` of `docs/setup.md`, nothing for a bare name. */
export function folderOfFile(path: string): string {
  return /^(.*)[\\/][^\\/]*$/.exec(path)?.[1] ?? ''
}

/** The file a picture's address names, without what GitHub reads behind it (`logo.svg?raw=true`); null for the web. */
export function markdownPictureFile(src: string): string | null {
  if (/^(?!file:)[a-z][a-z\d+.-]+:/i.test(src.trim())) return null
  const target = resolveMarkdownLinkTarget(src.trim().replace(/[?#].*$/, ''))
  return target.kind === 'file' ? target.path : null
}

function normalizeFileUrlPath(path: string): string {
  return /^\/[A-Za-z]:\//.test(path) ? path.slice(1) : path
}

/**
 * Percent-decode a bare file path so a link destination with %20 (the only
 * CommonMark-legal way to encode a space in a bare destination) resolves to the
 * real on-disk path. No-op when there's no '%'; falls back to the raw string if
 * the value isn't valid percent-encoding (#944).
 */
function decodeFilePath(path: string): string {
  if (!path.includes('%')) return path
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}

function resolveFileUrlPath(target: string): string | null {
  if (!/^file:/i.test(target)) return null

  try {
    const parsed = new URL(target)
    if (parsed.protocol !== 'file:') return null

    const pathname = decodeURIComponent(parsed.pathname || '')
    if (!pathname && !parsed.hostname) return null

    if (parsed.hostname) {
      const hostname = decodeURIComponent(parsed.hostname)
      return normalizeFileUrlPath(`//${hostname}${pathname}`)
    }

    return normalizeFileUrlPath(pathname)
  } catch {
    return null
  }
}

/**
 * A web address written without its scheme: `www.…`, or a host under a top-level domain that names no folder
 * (`Notes.app/Contents/Info.plist` is a file).
 */
const BARE_WEB_ADDRESS = /^(?:www\.|(?:[\w-]+\.)+(?:com|org|net|io|gov|edu|eu)(?:[/:?#]|$))/i

/**
 * Whether a target without a scheme is a file of any kind: a folder in front or an extension behind the name. Code
 * has far more file types than the app previews (`Main.scala`, `build.gradle`, `proc.pkb`), and a browser cannot
 * open such a target anyway.
 */
function isLocalTarget(target: string): boolean {
  return /^[^\s:/?#][^:?#]*$/.test(target) && (target.includes('/') || /[^.]\.\w+$/.test(target))
}

/** The file a target names, with the lines it points at (`a.sql#L63`, `a.ts:42-50`); null for anything else. */
function resolveFileTarget(target: string): FilePosition | null {
  const isFile = (path: string) => isFilePathTarget(path) || isLocalTarget(path)
  const place = splitFilePosition(target)
  if (place.line && isFile(place.path)) return place
  return isFile(target) ? { path: target } : null
}

/**
 * The file of a target without a scheme that is no usual path: a folder or a file by its bare name (`invoices`, `Dockerfile`), a heading of a document
 * (`docs/setup.md#install`), a name with `#`, `?` or `:` in it (`50% of #4.txt`, `10:30.md`). A browser cannot open any of them.
 */
function resolveUnusualFile(target: string): FilePosition | null {
  if (!target || /^(?:[a-z][a-z\d+.-]*:|[#?])|\s/i.test(target)) return null
  const name = decodeFilePath(target)
  if (name.includes(':') && !hasFileEnding(name)) return null // the time 10:30
  const before = /^(.*?)[#?]/s.exec(name)?.[1]
  return { path: before && hasFileEnding(before) ? before : name }
}

/**
 * Resolve markdown link targets for click dispatch.
 *
 * - Raw filesystem paths are routed through onFileClick, with the lines they point at
 * - Explicit file:// URLs are normalized to filesystem paths and also routed through onFileClick
 * - Everything else is treated as a URL and routed through onUrlClick
 */
export function resolveMarkdownLinkTarget(target: string): ResolvedMarkdownLinkTarget {
  const trimmed = target.trim()

  const passage = splitPassage(trimmed)
  if (passage) {
    const { path, ...place } = passage
    const document = resolveMarkdownLinkTarget(path)
    if (document.kind === 'file') return { ...document, ...place }
  }

  const fileUrlPath = resolveFileUrlPath(trimmed)
  if (fileUrlPath) {
    return { kind: 'file', ...splitFilePosition(fileUrlPath + (new URL(trimmed).hash)) }
  }

  if (trimmed.startsWith('//')) return { kind: 'url', url: 'https:' + trimmed }
  if (BARE_WEB_ADDRESS.test(trimmed)) return { kind: 'url', url: 'https://' + trimmed }

  const file = resolveFileTarget(trimmed)
  if (file) return { kind: 'file', ...file, path: decodeFilePath(file.path) }

  // react-markdown percent-encodes a destination: `C:\proj\README.md` arrives as
  // `C:%5Cproj%5CREADME.md` (Windows QA run, F12)
  const decoded = decodeFilePath(trimmed)
  const decodedFile = decoded === trimmed ? null : resolveFileTarget(decoded)
  if (decodedFile) return { kind: 'file', ...decodedFile }

  const unusual = resolveUnusualFile(trimmed)
  if (unusual) return { kind: 'file', ...unusual }

  return { kind: 'url', url: trimmed }
}

/**
 * Backward-compatible classifier for tests and existing callers that only need the kind.
 */
export function classifyMarkdownLinkTarget(target: string): 'file' | 'url' {
  return resolveMarkdownLinkTarget(target).kind
}

/** A click on a file link: where the link is, so the host can show choices next to it, and whether ⌥/Alt was held. */
export interface FileLinkClick {
  /** The link's box in viewport pixels; for a link that wraps, the line that was clicked. */
  anchor: { x: number; y: number; width: number; height: number }
  /** ⌥/Alt held: open the file right away instead of offering choices. */
  altKey: boolean
  /** The lines of the file that the link names (`src/main.rs:49-61`): a preview opens there. */
  line?: number
  endLine?: number
  /** The words of a document that the link says a statement comes from, and their page if it names one. */
  quote?: string
  page?: number
}

/**
 * Opens a local file. `click` is set only when the request comes from clicking a file link, so a
 * host can offer choices there and keep its direct behavior for every other caller.
 */
export type FileOpenHandler = (path: string, click?: FileLinkClick) => void

/** The parts of a link's click event that `describeFileLinkClick` reads. */
export interface FileLinkClickEvent {
  currentTarget: Pick<Element, 'getClientRects' | 'getBoundingClientRect'>
  /** Click count; 0 when the link was activated from the keyboard, which has no pointer position. */
  detail: number
  clientY: number
  altKey: boolean
}

export function describeFileLinkClick(event: FileLinkClickEvent): FileLinkClick {
  const lines = Array.from(event.currentTarget.getClientRects())
  const clickedLine = event.detail > 0
    ? lines.find((line) => event.clientY >= line.top && event.clientY <= line.bottom)
    : undefined
  const box = clickedLine ?? lines[0] ?? event.currentTarget.getBoundingClientRect()
  return {
    anchor: { x: box.left, y: box.top, width: box.width, height: box.height },
    altKey: event.altKey,
  }
}
