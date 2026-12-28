/** **Make a work item** at selected text (PGE-2): which text, and what of it stands in the form (`WorkItemFromText.tsx`). */
import { useSyncExternalStore } from 'react'
import { WORK_ITEM_LIMITS } from '@nexgile/platform-client'
import type { SpecDocumentContext } from '../editor/registries'
import type { NewItemValues } from './NewWorkItem'

export interface TextForItem {
  documentId: string
  text: string
  /** Where the text is: it gets the focus back, after the form and after the sheet. */
  editor: SpecDocumentContext['editor']
}

/** The text has the focus, with what is selected in it. (`focus()` of its element puts the caret at the start.) */
export const toText = ({ editor }: TextForItem): void => void (editor && !editor.isDestroyed && editor.view.focus())

let asked: TextForItem | null = null
const listeners = new Set<() => void>()

export function askForWorkItem(next: TextForItem | null): void {
  asked = next
  for (const listener of [...listeners]) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const useTextForItem = (): TextForItem | null => useSyncExternalStore(subscribe, () => asked, () => null)

/** Only a document of a spec has a page that asks for the item. */
export const makesWorkItems = (ctx: Pick<SpecDocumentContext, 'specId' | 'allowed' | 'shared' | 'guest'>): boolean =>
  ctx.specId !== null && !ctx.shared && !ctx.guest && ctx.allowed.includes('workItem.write')

/** Its first line is the title, cut between two words where it is too long. What the title does not say is what the item is for. */
export function itemFromText(text: string): Pick<NewItemValues, 'title' | 'purpose'> {
  const whole = text.trim()
  const line = [...(whole.split(/\s*\n/, 1)[0] ?? '').replace(/\s+/g, ' ')]
  if (line.length <= WORK_ITEM_LIMITS.titleChars) {
    const title = line.join('')
    return { title, purpose: title === whole ? '' : whole }
  }
  const cut = line.slice(0, WORK_ITEM_LIMITS.titleChars - 1).join('')
  const at = cut.lastIndexOf(' ')
  return { title: `${at > cut.length / 2 ? cut.slice(0, at) : cut}…`, purpose: whole }
}
