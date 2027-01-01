/**
 * How a reference to code reads (DGN-3): `#[[file:acme/shop//services/orders/src/cancel-order.ts#L7-L14]]` is `cancel-order.ts:7-14`.
 * The page draws it so (`CodeReferenceNames.ts`), and so do the lists that show some of its words (`shownText`).
 *
 * Two files of one name say as much of their folders as tells them apart: `desk/src/main.ts`, `shop-web/src/main.ts`.
 */
import { CODE_REFERENCE_PATTERN, codeReferenceTarget } from '@nexgile/spec-model/code-reference'

export interface ReferenceInText {
  /** The reference as it is written, which is also its address in the list of links. */
  written: string
  from: number
  to: number
  /** The repository that it names. */
  repository: string | null
  /** Its path without slashes at its ends, and where that ends. */
  path: string
  pathTo: number
  isFolder: boolean
  /** The first and the last line, as ranges of their digits. */
  lines: ReadonlyArray<{ from: number; to: number }>
  /** The repository, the path and the lines, for the title. */
  whole: string
}

/** The references of one text, `at` its first position; what is no path of a file is left as it is written. */
export function referencesIn(text: string, at: number): ReferenceInText[] {
  const out: ReferenceInText[] = []
  for (const m of text.matchAll(CODE_REFERENCE_PATTERN)) {
    const { repository, path: said, anchor } = codeReferenceTarget(m[2]!)
    const path = said.replace(/^\/+|\/+$/g, '')
    if (path === '') continue
    const from = at + m.index
    const start = from + `#[[${m[1]}:`.length
    // the path stands last in the target, before the lines
    const pathTo = start + m[2]!.lastIndexOf(path) + path.length
    const anchorFrom = start + m[2]!.trimEnd().length - anchor.length
    const digits = [...anchor.matchAll(/\d+/g)].map((d) => ({ from: anchorFrom + d.index, to: anchorFrom + d.index + d[0].length, line: d[0] }))
    // one line, written as a range of itself
    const lines = digits.length === 2 && digits[0]!.line === digits[1]!.line ? digits.slice(0, 1) : digits
    out.push({
      written: m[0], from, to: from + m[0].length, repository, path, pathTo, isFolder: m[1] === 'folder', lines: lines.map(({ from, to }) => ({ from, to })),
      whole: `${repository ? `${repository}: ` : ''}${path}${lines.length > 0 ? `:${lines.map((l) => l.line).join('-')}` : ''}`,
    })
  }
  return out
}

/** The end of each path that no other path of them has: its file's name, with as many of its folders as it takes. */
export function shortNames(paths: Iterable<string>): Map<string, string> {
  const all = [...new Set(paths)].map((path) => path.split('/'))
  const byName = Map.groupBy(all, (parts) => parts.at(-1)!)
  const names = new Map<string, string>()
  for (const alike of byName.values()) {
    for (const parts of alike) {
      const others = alike.filter((o) => o !== parts)
      let many = 1
      while (many < parts.length && others.some((o) => o.slice(-many).join('/') === parts.slice(-many).join('/'))) many += 1
      names.set(parts.join('/'), parts.slice(-many).join('/'))
    }
  }
  return names
}

/** A reference with the part of it that is seen: from its name to its last line. */
export interface ShownReference extends ReferenceInText {
  seenFrom: number
  seenTo: number
}

/** `beside`: what stands next to them, such as the text that a change takes away. */
export function shownReferences(references: readonly ReferenceInText[], beside: readonly ReferenceInText[] = []): ShownReference[] {
  const all = [...references, ...beside]
  const repositories = new Map<string, Set<string>>()
  for (const { path, repository } of all) if (repository) repositories.set(path, (repositories.get(path) ?? new Set()).add(repository))
  // one path in two repositories: the repository is a part of what tells them apart
  const place = (r: ReferenceInText) => (r.repository && repositories.get(r.path)!.size > 1 && r.written.includes(`:${r.repository}//${r.path}`) ? `${r.repository}//${r.path}` : r.path)
  const names = shortNames(all.map(place))
  return references.map((r) => ({ ...r, seenFrom: r.pathTo - names.get(place(r))!.length, seenTo: r.lines.at(-1)?.to ?? r.pathTo }))
}

/** The text with each of its references as it reads. `beside`: another text that is shown next to it, so that `a/main.ts` never turns into the same words as `b/main.ts`. */
export function withShortReferences(text: string, beside = ''): string {
  if (!text.includes('#[[')) return text
  let out = ''
  let at = 0
  for (const r of shownReferences(referencesIn(text, 0), referencesIn(beside, 0))) {
    const lines = r.lines.map((l) => text.slice(l.from, l.to)).join('-')
    out += `${text.slice(at, r.from)}${text.slice(r.seenFrom, r.pathTo)}${r.isFolder ? '/' : ''}${lines && `:${lines}`}`
    at = r.to
  }
  return out + text.slice(at)
}
