/**
 * The rule whose new wording someone opened from its mark in the text (IMP-3): the mark selects it and opens the Rules
 * tab, which shows it beside the text. One for the page; `seq` grows with each, so the same mark pressed twice scrolls
 * to its rule again.
 */
import { useSyncExternalStore } from 'react'

export interface SelectedRule {
  documentId: string
  ruleId: string
  seq: number
}

let selected: SelectedRule | null = null
const listeners = new Set<() => void>()

export function selectRule(documentId: string, ruleId: string): void {
  selected = { documentId, ruleId, seq: (selected?.seq ?? 0) + 1 }
  for (const listener of [...listeners]) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
const current = () => selected

export function useSelectedRule(documentId: string): SelectedRule | null {
  const rule = useSyncExternalStore(subscribe, current, current)
  return rule?.documentId === documentId ? rule : null
}
