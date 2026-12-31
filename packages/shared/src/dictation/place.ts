/**
 * Where an organisation lets what is said be turned into words (EVR-3), as an admin chose it under Settings, AI:
 *
 * - `any`: at whatever AI connection of the person or the organisation can listen, or in the browser. The state without a choice.
 * - `connection`: at this one of the organisation's connections, or in the browser.
 * - `browser`: only in the browser. No sound leaves the computer.
 */
export const DICTATION_PLACES = ['any', 'connection', 'browser'] as const
export type DictationPlaceKind = (typeof DICTATION_PLACES)[number]

export type DictationPlace = { kind: 'any' } | { kind: 'connection'; connection: string } | { kind: 'browser' }

export const ANY_DICTATION_PLACE: DictationPlace = { kind: 'any' }

/** Whether the sound may go to this connection. */
export function mayDictateAt(place: DictationPlace, connection: string): boolean {
  if (place.kind === 'any') return true
  return place.kind === 'connection' && place.connection === connection
}
