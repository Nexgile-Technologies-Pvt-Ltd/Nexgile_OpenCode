/**
 * The status of each code link in the editor (SPC-09 step 5; a `#[[file:…]]` reference too, BRN-3.3): a link found on the default branch gets a file mark, a
 * missing one "Not on main at abc1234", or "New file" inside a feature design's "Modules and Files" section (a file
 * the design adds); one into a repository the project does not connect says that (RPO-1). Links not checked yet, outside the repository, to documents or outside addresses get nothing here
 * (the Links tab lists them all). The file mark opens the file on its Git host, in a new tab (#1728); what a press on the link itself opens
 * is in `link-opening.ts`, which reads the links here.
 *
 * The statuses come from the links route (`links-store.ts`) through a transaction meta; the marks are found once per
 * new list and mapped through every edit until the next one, so typing costs one mapping (found again after the shared
 * document's own changes and after an edit that lost one: `findAgain`). A link is matched by its
 * address as written, the way the service stores it.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { ySyncPluginKey } from '@tiptap/y-tiptap'
import { isSafeHref, N, type SpecDocumentKind } from '@nexgile/spec-editor'
import { CODE_REFERENCE_PATTERN } from '@nexgile/spec-model/code-reference'
import type { DocumentLink } from '@nexgile/platform-client'
import { passable } from '../editor/edit-mapping'
import { CODE_OF_TODAY, linkBadge, missingText, MODULES_AND_FILES, type LinkBadge, type LinkCode } from './links-model'

type Translate = (key: string, values?: Record<string, unknown>) => string

/** Where another document's page is; null when the page's address does not say the project. */
export type LinkedDocumentPath = (document: NonNullable<DocumentLink['document']>) => string | null

export interface LinkStatusState {
  /** Every link of the document by its address, those to documents and other sites too. */
  links: ReadonlyMap<string, DocumentLink>
  pathOf: LinkedDocumentPath
  code: LinkCode
  decorations: DecorationSet
}

/** What the page gives the plugin: the list, and the code it was checked against. */
export interface LinkStatusMeta {
  links: readonly DocumentLink[]
  code: LinkCode
  pathOf?: LinkedDocumentPath
}

export const linkStatusKey = new PluginKey<LinkStatusState>('specLinkStatus')

/**
 * Whether marks mapped through `tr` must be found again on the new document. The shared document's own changes (its
 * first content, which may come after the list, and everyone else's edits) are drawn by the co-editing binding,
 * which replaces whole blocks: mapping loses what was on them, and links may have come with them. And any edit that
 * lost a mark (a link deleted). Typing of one's own costs one mapping, as before.
 */
export function findAgain(tr: Transaction, before: DecorationSet, mapped: DecorationSet): boolean {
  if ((tr.getMeta(ySyncPluginKey) as { isChangeOrigin?: boolean } | undefined)?.isChangeOrigin) return true
  return mapped.find().length < before.find().length
}

/** A link's text in the document: its address, its range and whether it is under "Modules and Files". */
export interface LinkRange {
  href: string
  from: number
  to: number
  inModulesAndFiles: boolean
}

/** The ranges of linked text in `doc`, adjacent pieces of one link (bold inside a link) joined. */
export function linkRanges(doc: ProseMirrorNode, kind: SpecDocumentKind): LinkRange[] {
  const out: LinkRange[] = []
  let section: string | null = null
  doc.descendants((node, pos) => {
    if (node.type.name === N.heading) {
      if (Number(node.attrs.level) <= 2) section = node.textContent.trim().toLowerCase()
      // a heading's own links are read below like any text
    }
    if (!node.isText) return true
    const mark = node.marks.find(m => m.type.name === N.link)
    const href = typeof mark?.attrs.href === 'string' ? mark.attrs.href : null
    const inModulesAndFiles = kind === 'design' && section === MODULES_AND_FILES.toLowerCase()
    // BRN-3.3: a `#[[file:…]]` or `#[[folder:…]]` reference in the text, stored as written (never in a code span)
    if (!mark && !node.marks.some(m => m.type.name === N.code)) {
      for (const m of (node.text ?? '').matchAll(CODE_REFERENCE_PATTERN)) out.push({ href: m[0], from: pos + m.index, to: pos + m.index + m[0].length, inModulesAndFiles })
    }
    // an unsafe address (`javascript:` …) is drawn as text by the schema: it gets no status either
    if (!href || !isSafeHref(href)) return false
    const last = out.at(-1)
    if (last && last.href === href && last.to === pos) last.to = pos + node.nodeSize
    else out.push({ href, from: pos, to: pos + node.nodeSize, inModulesAndFiles })
    return false
  })
  return out
}

/** The file mark of a link that was found, as a link to the file on its host. */
function openElement(mark: HTMLElement, url: string, path: string, found: string, t: Translate): HTMLElement {
  const a = document.createElement('a')
  a.contentEditable = 'false'
  a.className = 'spec-link-open'
  a.href = url
  a.target = '_blank'
  a.rel = 'noopener noreferrer'
  a.setAttribute('data-link-open', '')
  a.title = t('specs.designDocs.status.open', { path, status: found })
  a.setAttribute('aria-label', a.title)
  // the mark is drawn by CSS; the link says all of it
  mark.removeAttribute('title')
  mark.setAttribute('aria-hidden', 'true')
  // a press keeps the caret where it is, as on a mention's chip
  a.addEventListener('mousedown', event => event.preventDefault())
  a.append(mark)
  return a
}

function badgeElement(badge: Exclude<LinkBadge, null>, link: Pick<DocumentLink, 'url' | 'targetPath'>, code: LinkCode, t: Translate): HTMLElement {
  const el = document.createElement('span')
  el.contentEditable = 'false'
  el.className = `spec-link-badge spec-link-badge-${badge.kind}`
  el.setAttribute('data-link-badge', badge.kind)
  if (badge.kind === 'ok') {
    // a file mark drawn by CSS, named for screen readers
    el.setAttribute('role', 'img')
    const found = code.release ? t('specs.designDocs.status.okRelease', { release: code.release.name }) : t('specs.designDocs.status.ok')
    el.setAttribute('aria-label', found)
    el.title = found
    return link.url ? openElement(el, link.url, link.targetPath ?? '', found, t) : passable(el)
  }
  if (badge.kind === 'newFile') el.textContent = t('specs.designDocs.status.newFile')
  else if (badge.kind === 'notConnected') el.textContent = t('specs.designDocs.status.notConnected')
  else if (badge.kind === 'releaseNotFound') el.textContent = t('specs.designDocs.status.releaseNotFound')
  else el.textContent = missingText(t, badge.sha, badge.lines ?? false, code)
  return el
}

/** The marks for `links` on `doc`. */
export function linkDecorations(doc: ProseMirrorNode, kind: SpecDocumentKind, links: ReadonlyMap<string, DocumentLink>, code: LinkCode, t: Translate): DecorationSet {
  if (links.size === 0) return DecorationSet.empty
  const decos: Decoration[] = []
  for (const range of linkRanges(doc, kind)) {
    const link = links.get(range.href)
    if (!link) continue
    const badge = linkBadge(link, range.inModulesAndFiles, code)
    if (!badge) continue
    decos.push(Decoration.inline(range.from, range.to, { class: `spec-link spec-link-${badge.kind}`, 'data-link-status': link.status }))
    // the words are drawn once for a key: they name the commit and the release
    const key = ['link', badge.kind, badge.kind === 'notOnMain' ? `${badge.sha}${badge.lines ? '-lines' : ''}` : '', code.release?.name ?? '', badge.kind === 'ok' ? link.url ?? '' : ''].join('-')
    // beside its link, outside the link's own element: what is typed after the link goes after the badge too
    decos.push(Decoration.widget(range.to, () => badgeElement(badge, link, code, t), { side: -1, marks: [], key, ignoreSelection: true, ...(link.url ? { stopEvent: () => true } : {}) }))
  }
  return decos.length ? DecorationSet.create(doc, decos) : DecorationSet.empty
}

export function linkStatusPlugin(kind: SpecDocumentKind, t: Translate): Plugin<LinkStatusState> {
  return new Plugin<LinkStatusState>({
    key: linkStatusKey,
    state: {
      init: () => ({ links: new Map(), code: CODE_OF_TODAY, pathOf: () => null, decorations: DecorationSet.empty }),
      apply(tr, value, _old, state) {
        const next = tr.getMeta(linkStatusKey) as LinkStatusMeta | undefined
        if (next) {
          const links = new Map(next.links.map(l => [l.href, l] as const))
          return { links, code: next.code, pathOf: next.pathOf ?? (() => null), decorations: linkDecorations(state.doc, kind, links, next.code, t) }
        }
        if (!tr.docChanged || value.links.size === 0) return value
        const mapped = value.decorations.map(tr.mapping, tr.doc)
        if (findAgain(tr, value.decorations, mapped)) return { ...value, decorations: linkDecorations(state.doc, kind, value.links, value.code, t) }
        return { ...value, decorations: mapped }
      },
    },
    props: {
      decorations: state => linkStatusKey.getState(state)?.decorations ?? DecorationSet.empty,
    },
  })
}
