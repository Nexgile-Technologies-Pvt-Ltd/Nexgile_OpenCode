/**
 * The status of each code link in the editor (SPC-09 step 5): a link found on the default branch gets a file mark, a
 * missing one "Not on main at abc1234", or "New file" inside a feature design's "Modules and Files" section (a file
 * the design adds). Links not checked yet, outside the repository, to documents or outside addresses get nothing here
 * (the Links tab lists them all).
 *
 * The statuses come from the links route (`links-store.ts`) through a transaction meta; the marks are found once per
 * new list and mapped through every edit until the next one, so typing costs one mapping. A link is matched by its
 * address as written, the way the service stores it.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { isSafeHref, N, type SpecDocumentKind } from '@nexgile/spec-editor'
import type { DocumentLink } from '@nexgile/platform-client'
import { linkBadge, MODULES_AND_FILES, type LinkBadge } from './links-model'

type Translate = (key: string, values?: Record<string, unknown>) => string

export interface LinkStatusState {
  links: ReadonlyMap<string, DocumentLink>
  decorations: DecorationSet
}

export const linkStatusKey = new PluginKey<LinkStatusState>('specLinkStatus')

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
    // an unsafe address (`javascript:` …) is drawn as text by the schema: it gets no status either
    if (!href || !isSafeHref(href)) return false
    const last = out.at(-1)
    if (last && last.href === href && last.to === pos) last.to = pos + node.nodeSize
    else out.push({ href, from: pos, to: pos + node.nodeSize, inModulesAndFiles: kind === 'design' && section === MODULES_AND_FILES.toLowerCase() })
    return false
  })
  return out
}

function badgeElement(badge: Exclude<LinkBadge, null>, t: Translate): HTMLElement {
  const el = document.createElement('span')
  el.contentEditable = 'false'
  el.className = `spec-link-badge spec-link-badge-${badge.kind}`
  el.setAttribute('data-link-badge', badge.kind)
  if (badge.kind === 'ok') {
    // a file mark drawn by CSS, named for screen readers
    el.setAttribute('role', 'img')
    el.setAttribute('aria-label', t('specs.designDocs.status.ok'))
    el.title = t('specs.designDocs.status.ok')
  } else {
    el.textContent = badge.kind === 'newFile' ? t('specs.designDocs.status.newFile') : t('specs.designDocs.status.notOnMain', { sha: badge.sha })
  }
  return el
}

/** The marks for `links` on `doc`. */
export function linkDecorations(doc: ProseMirrorNode, kind: SpecDocumentKind, links: ReadonlyMap<string, DocumentLink>, t: Translate): DecorationSet {
  if (links.size === 0) return DecorationSet.empty
  const decos: Decoration[] = []
  for (const range of linkRanges(doc, kind)) {
    const link = links.get(range.href)
    if (!link) continue
    const badge = linkBadge(link, range.inModulesAndFiles)
    if (!badge) continue
    decos.push(Decoration.inline(range.from, range.to, { class: `spec-link spec-link-${badge.kind}`, 'data-link-status': link.status }))
    const key = badge.kind === 'notOnMain' ? `link-${badge.kind}-${badge.sha}` : `link-${badge.kind}`
    decos.push(Decoration.widget(range.to, () => badgeElement(badge, t), { side: 1, key, ignoreSelection: true }))
  }
  return decos.length ? DecorationSet.create(doc, decos) : DecorationSet.empty
}

export function linkStatusPlugin(kind: SpecDocumentKind, t: Translate): Plugin<LinkStatusState> {
  return new Plugin<LinkStatusState>({
    key: linkStatusKey,
    state: {
      init: () => ({ links: new Map(), decorations: DecorationSet.empty }),
      apply(tr, value, _old, state) {
        const next = tr.getMeta(linkStatusKey) as readonly DocumentLink[] | undefined
        if (next) {
          const links = new Map(next.filter(l => l.kind === 'code').map(l => [l.href, l] as const))
          return { links, decorations: linkDecorations(state.doc, kind, links, t) }
        }
        if (!tr.docChanged || value.decorations === DecorationSet.empty) return value
        return { links: value.links, decorations: value.decorations.map(tr.mapping, tr.doc) }
      },
    },
    props: {
      decorations: state => linkStatusKey.getState(state)?.decorations ?? DecorationSet.empty,
    },
  })
}
