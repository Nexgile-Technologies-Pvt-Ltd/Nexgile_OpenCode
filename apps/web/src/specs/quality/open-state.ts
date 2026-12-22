/**
 * Which document's **Choose quality targets** is open (SCP-5), and what somebody typed in it. The toolbar, a finding of
 * the checks and the dialog's host share it. The answers of a document stay for as long as the page: closing the dialog
 * to look something up loses nothing.
 */
import { useSyncExternalStore } from 'react'
import type { QualityTopic } from '@nexgile/spec-model/quality-catalogue'
import { holdsQualityTargets } from '@nexgile/spec-model/quality-note'
import { flagsStore } from '../../shell/flags'
import type { SpecDocumentContext } from '../editor/registries'
import type { QualityDraft } from './model'

export interface OpenQuality {
  documentId: string
  topic: QualityTopic | null
}

let open: OpenQuality | null = null
const drafts = new Map<string, QualityDraft>()
const listeners = new Set<() => void>()

function emit() {
  for (const listener of [...listeners]) listener()
}

export function openQualityTargets(documentId: string, topic: QualityTopic | null = null): void {
  open = { documentId, topic }
  emit()
}

export function closeQualityTargets(documentId: string): void {
  if (open?.documentId !== documentId) return
  open = null
  emit()
}

export const draftOf = (documentId: string): QualityDraft | undefined => drafts.get(documentId)
export function keepDraft(documentId: string, draft: QualityDraft | null): void {
  if (draft) drafts.set(documentId, draft)
  else drafts.delete(documentId)
}

export function useOpenQuality(documentId: string): OpenQuality | null {
  const now = useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => open,
    () => null,
  )
  return now?.documentId === documentId ? now : null
}

export const qualityTargetsOn = (orgId: string): boolean => flagsStore.isOn(orgId, 'specs.quality_targets')

/** Whether the document takes quality targets from this person now: a spec's requirements or the project's constraints, which they may write. */
export function qualityTargetsVisible(ctx: Pick<SpecDocumentContext, 'orgId' | 'kind' | 'mode' | 'editor' | 'allowed' | 'shared'> & { name?: string | null }, on: (orgId: string) => boolean = qualityTargetsOn): boolean {
  return holdsQualityTargets(ctx.kind, ctx.name ?? null) && !ctx.shared && ctx.mode !== 'viewing' && ctx.allowed.includes('document.edit') && Boolean(ctx.editor?.isEditable) && on(ctx.orgId)
}
