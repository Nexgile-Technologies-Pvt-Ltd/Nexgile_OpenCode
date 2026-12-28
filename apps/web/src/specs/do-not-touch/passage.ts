/** **Mark as do not touch** at selected text of a design (MAP-5): the words are the name of what must stay, and the files that they link are where it is. */
import { OPEN_POINT_LIMITS, type DocumentLink } from '@nexgile/platform-client'
import { linkRanges } from '../design-docs/LinkStatusDecorations'
import { linksView } from '../design-docs/links-store'
import type { SpecDocumentContext } from '../editor/registries'
import { mayMarkIn, type MarkedPlace, type ToMark } from './marking'

const DESIGNS: ReadonlySet<SpecDocumentContext['kind']> = new Set(['system_design', 'design'])
export const marksPassages = (ctx: Pick<SpecDocumentContext, 'projectId' | 'kind' | 'shared' | 'guest' | 'part'>): boolean =>
  DESIGNS.has(ctx.kind) && !ctx.shared && !ctx.guest && !ctx.part && mayMarkIn(ctx.projectId)

/** The first line of a passage as the name of what must stay, cut between two words where it is too long. */
export function titleOf(text: string): string {
  const line = [...(text.trim().split(/\s*\n/, 1)[0] ?? '').replace(/\s+/g, ' ')]
  if (line.length <= OPEN_POINT_LIMITS.titleChars) return line.join('')
  const cut = line.slice(0, OPEN_POINT_LIMITS.titleChars - 1).join('')
  const at = cut.lastIndexOf(' ')
  return `${at > cut.length / 2 ? cut.slice(0, at) : cut}…`
}

const IS_FOLDER = /^#\[\[folder:|\/$/
/** The files that these links name, each once. A folder is none: what stands in it cannot all be marked. */
export function filesOf(links: readonly DocumentLink[]): MarkedPlace[] {
  const files = links.flatMap((l): MarkedPlace[] => (l.kind === 'code' && l.targetPath && !IS_FOLDER.test(l.href) && l.status !== 'missing' ? [{ path: l.targetPath, ...(l.repository ? { repository: l.repository.name } : {}), lineFrom: l.lineFrom, lineTo: l.lineTo }] : []))
  return [...new Map(files.map((f) => [JSON.stringify(f), f])).values()].slice(0, OPEN_POINT_LIMITS.codePlaces)
}

/** What is selected in a design, with the files that its links name. */
export function passageToMark({ documentId, kind, editor, selection }: SpecDocumentContext): ToMark | null {
  if (!selection) return null
  const { list } = linksView(documentId)
  const byHref = new Map((list?.items ?? []).map((l) => [l.href, l]))
  const inside = editor && !editor.isDestroyed ? linkRanges(editor.state.doc, kind).filter((r) => r.from < selection.to && r.to > selection.from) : []
  return {
    title: titleOf(selection.text),
    places: filesOf(inside.flatMap(({ href }) => byHref.get(href) ?? [])),
    documentId,
    // `focus()` of its element would put the caret at the start
    back: () => void (editor && !editor.isDestroyed && editor.view.focus()),
  }
}
