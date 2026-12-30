/**
 * What a person changed on pages of the agent and did not take over yet (BIG-2), kept with this tab: another page, a reload and a sign-in
 * that ended by itself give it back. It is written in an editor, whose words `shell/kept-typing.ts` does not see. It goes when the page is
 * taken over or the agent's text is taken back, with the tab, and when the person signs out (`KEPT_TYPING_PREFIX`).
 */
import { useSyncExternalStore } from 'react'
import { KEPT_TYPING_PREFIX } from '../../security/clear-browser-data'
import { steadyStorage, type WordStorage } from '../../shell/steady-storage'
import type { OwnWords } from './model'

const listeners = new Set<() => void>()
let version = 0

/** `owner`: a person in a project of an organisation; `page`: `pageKey`. */
const keyOf = (owner: string, page: string): string => `${KEPT_TYPING_PREFIX}${owner}.take-over.${page}`

export function keepWords(owner: string, page: string, own: OwnWords | null, storage: WordStorage = steadyStorage('session')): void {
  if (own) storage.setItem(keyOf(owner, page), JSON.stringify(own))
  else storage.removeItem(keyOf(owner, page))
  version++
  for (const listener of listeners) listener()
}

export function wordsOf(owner: string, page: string, storage: WordStorage = steadyStorage('session')): OwnWords | null {
  try {
    const kept = JSON.parse(storage.getItem(keyOf(owner, page)) ?? 'null') as Partial<OwnWords> | null
    if (typeof kept?.text !== 'string' || typeof kept.kind !== 'string' || typeof kept.from !== 'string' || !Array.isArray(kept.left)) return null
    return { text: kept.text, kind: kept.kind, from: kept.from, left: kept.left.filter((id): id is string => typeof id === 'string') }
  } catch {
    return null
  }
}

/** Draws again when words are kept or go. */
export const useKeptWords = (): number =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => version,
    () => 0,
  )
