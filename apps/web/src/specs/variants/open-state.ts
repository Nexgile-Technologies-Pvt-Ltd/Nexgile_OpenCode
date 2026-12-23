/** Which document's **Variants and values** is open (SCP-10): the toolbar, a finding of the checks and the dialog's host share it. */
import { useSyncExternalStore } from 'react'
import { flagsStore } from '../../shell/flags'
import type { SpecDocumentContext } from '../editor/registries'
import { VARIANTS_FLAG } from './flag'

let open: string | null = null
const listeners = new Set<() => void>()
const set = (documentId: string | null) => {
  open = documentId
  for (const listener of [...listeners]) listener()
}

export const openRuleVariants = (documentId: string): void => set(documentId)
export function closeRuleVariants(documentId: string): void {
  if (open === documentId) set(null)
}
export function useOpenRuleVariants(documentId: string): boolean {
  return (
    useSyncExternalStore(
      (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      () => open,
      () => null,
    ) === documentId
  )
}

type Asked = Pick<SpecDocumentContext, 'orgId' | 'mode' | 'editor' | 'allowed' | 'shared' | 'guest' | 'part'>
/**
 * Whether this person can write the lines of a rule now. Not a Commenter: what they suggest is words of one line, and a
 * line of its own is no such change. Whether the project has variants is asked beside it.
 */
export const ruleVariantsVisible = (ctx: Asked, on: (orgId: string) => boolean = (orgId) => flagsStore.isOn(orgId, VARIANTS_FLAG)): boolean =>
  !ctx.shared && !ctx.guest && !ctx.part && ctx.mode !== 'viewing' && ctx.allowed.includes('document.edit') && Boolean(ctx.editor?.isEditable) && on(ctx.orgId)
