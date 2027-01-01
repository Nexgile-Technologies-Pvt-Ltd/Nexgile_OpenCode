/**
 * Copy and Cut in a document (EDT-5): other programs get the page that they can show (`copied-page.ts`), the editor its own beside it, in a
 * type that only this app reads. So a part of a document goes to another place of ours as it is, and to Word with its numbers, boxes and
 * lines.
 */
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state'
import { itemNumbers, N } from '@nexgile/spec-editor'
import { formatNumber } from '../../format'
import { leadOf } from '../design-docs/link-opening'
import { linkStatusKey } from '../design-docs/LinkStatusDecorations'
import { copiedPage } from './copied-page'
import type { Translate } from './nodes/SpecTaskItemView'
import { OUR_PAGE } from './our-page'

/** The number of the item in which the selection starts, for each list around it, from the outermost. */
export function numbersAround({ selection: { $from } }: EditorState): number[] {
  const numbers: number[] = []
  for (let depth = 1; depth < $from.depth; depth += 1) {
    const list = $from.node(depth)
    if (list.type.name === N.orderedList) numbers.push(itemNumbers(list.toJSON())[$from.index(depth)] ?? 1)
    else if (list.type.name === N.bulletList) numbers.push(1)
  }
  return numbers
}

/** Where a link leads for somebody who is not on this page. */
function addressOf(state: EditorState, href: string): string | null {
  const known = linkStatusKey.getState(state)
  const lead = leadOf(href, { linkOf: (one) => known?.links.get(one), pathOf: (document) => known?.pathOf(document) ?? null, ...(known ? { code: known.code } : {}), unknown: '' })
  if (lead.to === 'nowhere') return null
  if (lead.to === 'site') return lead.url
  try {
    return new URL(lead.to === 'page' ? lead.path : href, window.location.href).href
  } catch {
    return null
  }
}

export const copyOutPlugin = (t: Translate): Plugin =>
  new Plugin({
    key: new PluginKey('specCopyOut'),
    view(view) {
      // the numbers are those before a cut takes the words out
      let numbers: number[] = []
      let before: EditorState = view.state
      const starts = () => {
        before = view.state
        numbers = numbersAround(before)
      }
      // ProseMirror's own listener, or that of the plans' cut, has written its page by now
      const written = (event: ClipboardEvent) => {
        const data = event.clipboardData
        const ours = event.defaultPrevented ? (data?.getData('text/html') ?? '') : ''
        if (!data || !ours.includes('data-pm-slice')) return
        const page = copiedPage(ours, { numbers, addressOf: (href) => addressOf(before, href), picture: (words) => (words ? t('specs.editor.copied.picture', { words }) : t('specs.editor.copied.pictureOnly')), optional: t('specs.editor.task.optional').toLowerCase(), groups: formatNumber(12_345).charAt(2) })
        data.setData(OUR_PAGE, ours)
        data.setData('text/html', page.html)
        data.setData('text/plain', page.text)
      }
      const { dom } = view
      for (const type of ['copy', 'cut'] as const) {
        dom.addEventListener(type, starts, true)
        dom.addEventListener(type, written)
      }
      return {
        destroy() {
          for (const type of ['copy', 'cut'] as const) {
            dom.removeEventListener(type, starts, true)
            dom.removeEventListener(type, written)
          }
        },
      }
    },
  })
