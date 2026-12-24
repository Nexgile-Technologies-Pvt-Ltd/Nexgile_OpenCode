/**
 * The links of a document (SPC-09 step 4), pure: read from its Markdown with SPC-15's parser, and resolved against
 * where the document's file is in the repository, so a link works the same in the app, in the repository and on
 * GitHub.
 *
 * Read: inline links (`[text](href)`) of every block and table cell, and `#[[file:path]]` / `#[[folder:path]]`
 * references in their text; never inside code spans, code fences (Mermaid included), front matter or raw HTML, and
 * not reference-style definitions (`[x]: href`), which SPC-15 keeps as text. Each distinct `href` once, in the order
 * of its first use, at most `DESIGN_DOC_LIMITS.linksStored`; one longer than `hrefChars` is left out.
 *
 * Resolved:
 * - a scheme (`https:`, `mailto:`, `javascript:`, …) or `//host` is `external`: stored as written, never fetched;
 * - `#heading` (a place in the same document) is not a link to anything else and is left out;
 * - a reference is relative to the repository root; any other path to the document's own file (a leading `/` to the
 *   repository root, as GitHub reads it), with `?query` dropped, `%xx` decoded, and a GitHub line anchor `#L10` or
 *   `#L10-L20` read as lines;
 * - a path that climbs above the repository root (or a reference to an absolute or `~/` path) is `outside_repo`, and
 *   no repository call is ever made for it;
 * - a path that is another document's file is a `document` link (`ok`: the document is here), any other a `code` link
 *   (`unchecked` until SPC-09's link check reads the repository);
 * - a reference may carry a line anchor too, `#[[file:src/a.ts#L10-L20]]`;
 * - RPO-1: a reference can name the repository its path is in, `#[[file:owner/name//src/a.ts#L10-L20]]`
 *   (`@nexgile/spec-model/code-reference`). Its path starts at that repository's root.
 *   Every other link points into the document's own repository (link-repository.ts).
 */
import { DESIGN_DOC_LIMITS, DESIGN_EXPORT_PATH_CHARS, type DocumentLinkKind, type DocumentLinkStatus } from '@nexgile/platform-client'
import { CODE_REFERENCE_PATTERN, codeReferenceTarget, linesOf } from '@nexgile/spec-model/code-reference'
import { kindIsSource, N, parseSpecMarkdown, type SpecDocumentKind } from '@nexgile/spec-editor'
import { parseInline } from '@nexgile/spec-editor/inline'
import { isTableDelimiterRow } from '@nexgile/spec-editor/lines'

type JSONContent = ReturnType<typeof parseSpecMarkdown>['doc']

/** `#[[file:path]]` and `#[[folder:path]]`, as the web app and the desktop (`STEERING_REFERENCE_PATTERN`) read them. */
export const REFERENCE_PATTERN = CODE_REFERENCE_PATTERN

export interface FoundLink {
  /** As written: the link's destination, or the whole `#[[file:…]]` reference. */
  href: string
  /** The path of a `#[[file:…]]` or `#[[folder:…]]` reference (relative to the repository root); null for a link. */
  referencePath: string | null
}

const SKIPPED = new Set<string>([N.frontMatter, N.specCodeBlock, N.image, N.hardBreak])

/** Splits a table row into its cells' text (`|` escaped with a backslash stays in its cell). */
function tableCells(row: string): string[] {
  let body = row.trim()
  if (body.startsWith('|')) body = body.slice(1)
  if (body.endsWith('|') && !body.endsWith('\\|')) body = body.slice(0, -1)
  return body.split(/(?<!\\)\|/)
}

class Collector {
  readonly out: FoundLink[] = []
  private readonly seen = new Set<string>()

  get full(): boolean {
    return this.out.length >= DESIGN_DOC_LIMITS.linksStored
  }

  add(href: string, referencePath: string | null): void {
    if (this.full || href.length === 0 || href.length > DESIGN_DOC_LIMITS.hrefChars || this.seen.has(href)) return
    this.seen.add(href)
    this.out.push({ href, referencePath })
  }

  /** The links and references of one block's inline content. */
  inline(nodes: readonly JSONContent[]): void {
    let text = ''
    const flush = () => {
      for (const m of text.matchAll(REFERENCE_PATTERN)) this.add(m[0], m[2]!.trim())
      text = ''
    }
    for (const node of nodes) {
      if (node.type !== N.text) {
        flush()
        continue
      }
      const marks = node.marks ?? []
      const link = marks.find((m) => m.type === N.link)
      if (link && typeof link.attrs?.href === 'string') this.add(link.attrs.href.trim(), null)
      if (marks.some((m) => m.type === N.code)) flush()
      else text += node.text ?? ''
    }
    flush()
  }

  /** A raw block: a table's cells are read as inline text; anything else (HTML, definitions) is not. */
  raw(text: string): void {
    const lines = text.split('\n')
    if (lines.length < 2 || !isTableDelimiterRow(lines[1]!)) return
    lines.forEach((line, i) => {
      if (i === 1) return
      for (const cell of tableCells(line)) this.inline(parseInline(cell.trim()))
    })
  }

  walk(node: JSONContent): void {
    if (this.full || SKIPPED.has(node.type ?? '')) return
    if (node.type === N.rawBlock) {
      this.raw((node.content ?? []).map((c) => c.text ?? '').join(''))
      return
    }
    const content = node.content ?? []
    if (content.some((c) => c.type === N.text)) this.inline(content)
    else for (const child of content) this.walk(child)
  }
}

/** The distinct links of a document's Markdown, in order (see the file comment); none of an API contract, which is no Markdown. Throws for text over 512 KB. */
export function linksOfMarkdown(markdown: string, kind: SpecDocumentKind): FoundLink[] {
  if (kindIsSource(kind) || (!markdown.includes('](') && !markdown.includes('#[['))) return []
  const c = new Collector()
  c.walk(parseSpecMarkdown(markdown, kind).doc)
  return c.out
}

export interface ResolvedLink {
  href: string
  kind: DocumentLinkKind
  /** RPO-1: the repository the link names, as written; absent for a link into the document's own repository. */
  repository?: string
  targetPath: string | null
  targetDocumentId: string | null
  lineFrom: number | null
  lineTo: number | null
  /** What is known without the repository: `outside_repo`, `ok` for a document link, else `unchecked`. */
  status: DocumentLinkStatus
}

const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/
const LINE_ANCHOR = /^L(\d{1,9})(?:-L(\d{1,9}))?$/

/** `segments` applied to `base`; null when they climb above the root. */
function normalize(base: readonly string[], segments: readonly string[]): string[] | null {
  const out = [...base]
  for (const s of segments) {
    if (s === '' || s === '.') continue
    if (s === '..') {
      if (out.length === 0) return null
      out.pop()
    } else out.push(s)
  }
  return out
}

function decode(path: string): string {
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}

const outside = (href: string, repository?: string): ResolvedLink => ({
  href,
  kind: 'code',
  ...(repository === undefined ? {} : { repository }),
  targetPath: null,
  targetDocumentId: null,
  lineFrom: null,
  lineTo: null,
  status: 'outside_repo',
})

/** RPO-1: the key of a file of a named repository in `resolveLink`'s `documents` (a host's names ignore letter case). */
export const repositoryFileKey = (repository: string, path: string): string => `${repository.toLowerCase()}//${path}`

/**
 * Resolves a link of the document whose file is `documentPath` (see the file comment); `documents` maps each file of
 * the project's documents to the document's id: by its path for a link into the document's own repository, by
 * `repositoryFileKey` for one that names a repository. Null for a link to nothing else (`#heading`, the repository
 * root).
 */
export function resolveLink(link: FoundLink, documentPath: string, documents: ReadonlyMap<string, string>): ResolvedLink | null {
  const { href } = link
  let segments: string[] | null
  let lineFrom: number | null = null
  let lineTo: number | null = null
  let repository: string | undefined
  if (link.referencePath !== null) {
    const target = codeReferenceTarget(link.referencePath)
    repository = target.repository ?? undefined
    const p = target.path
    if (p.startsWith('/') || p.startsWith('~') || /^[A-Za-z]:[\\/]/.test(p) || p.includes('\\')) return outside(href, repository)
    segments = normalize([], p.split('/'))
    lineFrom = target.lineFrom
    lineTo = target.lineTo
  } else {
    if (SCHEME.test(href) || href.startsWith('//')) return { href, kind: 'external', targetPath: null, targetDocumentId: null, lineFrom: null, lineTo: null, status: 'unchecked' }
    const hash = href.indexOf('#')
    const fragment = hash >= 0 ? href.slice(hash + 1) : ''
    let path = hash >= 0 ? href.slice(0, hash) : href
    const query = path.indexOf('?')
    if (query >= 0) path = path.slice(0, query)
    if (path === '') return null
    path = decode(path)
    if (path.includes('\\')) return outside(href)
    const base = path.startsWith('/') ? [] : documentPath.split('/').slice(0, -1)
    segments = normalize(base, path.split('/'))
    const lines = LINE_ANCHOR.exec(fragment)
    const read = lines ? linesOf(lines[1]!, lines[2]) : null
    if (read) ({ lineFrom, lineTo } = read)
  }
  if (segments === null) return outside(href, repository)
  if (segments.length === 0) return null
  const targetPath = segments.join('/')
  if (targetPath.length > DESIGN_EXPORT_PATH_CHARS) return null
  const documentId = documents.get(repository === undefined ? targetPath : repositoryFileKey(repository, targetPath)) ?? null
  return {
    href,
    kind: documentId ? 'document' : 'code',
    ...(repository === undefined ? {} : { repository }),
    targetPath,
    targetDocumentId: documentId,
    lineFrom,
    lineTo,
    status: documentId ? 'ok' : 'unchecked',
  }
}

/** The paths the links point at in the document's own repository (what the document map must answer for). */
export function candidatePaths(links: readonly FoundLink[], documentPath: string): string[] {
  const out = new Set<string>()
  for (const l of links) {
    const r = resolveLink(l, documentPath, new Map())
    if (r?.targetPath && r.repository === undefined) out.add(r.targetPath)
  }
  return [...out]
}

/** RPO-1: the repositories the links name, each as first written, with the paths they point at there. */
export function namedTargets(links: readonly FoundLink[]): Array<{ repository: string; paths: string[] }> {
  const out = new Map<string, { repository: string; paths: string[] }>()
  for (const l of links) {
    if (l.referencePath === null) continue
    const r = resolveLink(l, '', new Map())
    if (!r || r.repository === undefined || r.targetPath === null) continue
    const key = r.repository.toLowerCase()
    const known = out.get(key)
    if (!known) out.set(key, { repository: r.repository, paths: [r.targetPath] })
    else if (!known.paths.includes(r.targetPath)) known.paths.push(r.targetPath)
  }
  return [...out.values()]
}
