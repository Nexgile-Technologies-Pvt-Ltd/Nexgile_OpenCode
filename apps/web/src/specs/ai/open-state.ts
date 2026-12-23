/** Which document's **AI behaviour** is open (DSI-7): the toolbar asks for it, and the dialog's host shows it. */
import { useSyncExternalStore } from 'react'
import { holdsAiBehavior } from '@nexgile/spec-model/ai-behavior'
import { flagsStore } from '../../shell/flags'
import type { SpecDocumentContext } from '../editor/registries'
import { AI_FEATURES_FLAG } from '../tests/ai/test-sets'

let open: string | null = null
const listeners = new Set<() => void>()
function set(documentId: string | null): void {
  open = documentId
  for (const listener of [...listeners]) listener()
}

export const openAiBehavior = (documentId: string): void => set(documentId)
export function closeAiBehavior(documentId: string): void {
  if (open === documentId) set(null)
}
export function useOpenAiBehavior(documentId: string): boolean {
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

/** A spec's requirements that this person may write in, or suggest to, now. */
export function aiBehaviorVisible(ctx: Pick<SpecDocumentContext, 'orgId' | 'kind' | 'mode' | 'editor' | 'allowed' | 'shared'>, on: (orgId: string) => boolean = (orgId) => flagsStore.isOn(orgId, AI_FEATURES_FLAG)): boolean {
  return holdsAiBehavior(ctx.kind) && !ctx.shared && ctx.mode !== 'viewing' && ctx.allowed.includes('document.edit') && Boolean(ctx.editor?.isEditable) && on(ctx.orgId)
}
