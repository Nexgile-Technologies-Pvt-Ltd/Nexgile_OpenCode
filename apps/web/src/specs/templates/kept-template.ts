/**
 * The unsaved text of a feature's template (DPH-2), kept with this tab for the person who wrote it: a reload and a sign-in that ended
 * by itself give it back. It is written in an editor, whose words `shell/kept-typing.ts` does not see; the templates that are written in
 * a text box are that one's. It goes when it is saved or discarded, with the tab, and when the person signs out (`KEPT_TYPING_PREFIX`).
 */
import { KEPT_TYPING_PREFIX } from '../../security/clear-browser-data'
import { steadyStorage, type WordStorage } from '../../shell/steady-storage'

/** The text of each scope (`project:feature`, `org:feature`), and `updatedAt` of the template that it was made from. */
export type KeptTemplates = Record<string, { text: string; madeFrom: string | null }>

const KEPT = /^(?:project|org):feature$/
/** `owner`: a person, an organisation and a project. */
const keyOf = (owner: string): string => `${KEPT_TYPING_PREFIX}${owner}.templates`

export function keepTemplates(owner: string, all: KeptTemplates, storage: WordStorage = steadyStorage('session')): void {
  const kept = Object.entries(all).filter(([key]) => KEPT.test(key))
  if (kept.length > 0) storage.setItem(keyOf(owner), JSON.stringify(Object.fromEntries(kept)))
  else storage.removeItem(keyOf(owner))
}

export function readTemplates(owner: string, storage: WordStorage = steadyStorage('session')): KeptTemplates {
  try {
    const kept: unknown = JSON.parse(storage.getItem(keyOf(owner)) ?? '{}')
    if (typeof kept !== 'object' || kept === null) return {}
    return Object.fromEntries(Object.entries(kept).filter(([key, one]) => KEPT.test(key) && typeof one?.text === 'string' && (one.madeFrom === null || typeof one.madeFrom === 'string')))
  } catch {
    return {}
  }
}
