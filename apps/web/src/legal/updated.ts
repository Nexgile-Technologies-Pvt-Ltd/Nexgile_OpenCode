/**
 * Which changed legal documents the line `web.legal.updated` still shows in this browser (OPS-14, `UpdatedBanner.tsx`):
 * closing it stores each `<document>@<version>` under `nexgile.web.legalUpdated.v1` (at most 50, the newest kept). The
 * key holds no workspace data and stays after sign-out (it does not start with the shared app's `craft-`).
 */
import type { LegalRequirement } from '@nexgile/platform-client'

export const LEGAL_UPDATED_KEY = 'nexgile.web.legalUpdated.v1'

/** The versions the person closed the line for in this browser. */
export function readDismissed(storage: Pick<Storage, 'getItem'> | null): Set<string> {
  try {
    const value = JSON.parse(storage?.getItem(LEGAL_UPDATED_KEY) ?? '[]') as unknown
    return new Set(Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(0, 50) : [])
  } catch {
    return new Set()
  }
}

/** The changed documents still to show: those whose version the person has not closed the line for. */
export function stillToShow(updated: readonly LegalRequirement[], dismissed: ReadonlySet<string>): LegalRequirement[] {
  return updated.filter((item) => !dismissed.has(`${item.document}@${item.version}`))
}

/** Remembers that the person closed the line for these versions (an unavailable storage remembers nothing). */
export function dismiss(storage: Pick<Storage, 'getItem' | 'setItem'> | null, items: readonly LegalRequirement[]): void {
  try {
    const next = new Set(readDismissed(storage))
    for (const item of items) next.add(`${item.document}@${item.version}`)
    storage?.setItem(LEGAL_UPDATED_KEY, JSON.stringify([...next].slice(-50)))
  } catch {
    // Private mode or storage turned off: the line shows again in the next tab
  }
}
