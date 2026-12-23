/**
 * The rules of the open feature as they were read last (RUL-2): the marks in the text and the line above it show the
 * same reading, and a confirmation in the Rules tab is in both at once. One for the page.
 */
import { useSyncExternalStore } from 'react'
import type { FeatureRuleList } from '@nexgile/platform-client'

let last: { documentId: string; list: FeatureRuleList | null } | null = null
const listeners = new Set<() => void>()

/** `null`: there is nothing to show (the switch is off, or the document was left). */
export function publishRules(documentId: string, list: FeatureRuleList | null): void {
  last = { documentId, list }
  for (const listener of [...listeners]) listener()
}

export const lastRules = (documentId: string): FeatureRuleList | null => (last?.documentId === documentId ? last.list : null)

export function onRules(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const changed = new Set<{ documentId: string; listener: () => void }>()

/** The Rules tab changed a rule: who shows the document's rules reads them again now. */
export function rulesChanged(documentId: string): void {
  for (const entry of [...changed]) if (entry.documentId === documentId) entry.listener()
}

export function onRulesChanged(documentId: string, listener: () => void): () => void {
  const entry = { documentId, listener }
  changed.add(entry)
  return () => {
    changed.delete(entry)
  }
}

export function useRules(documentId: string): FeatureRuleList | null {
  const read = () => lastRules(documentId)
  return useSyncExternalStore(onRules, read, read)
}
