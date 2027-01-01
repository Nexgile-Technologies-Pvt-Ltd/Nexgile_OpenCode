/**
 * The keys of the graph (GRF-4, docs/cloud/company-map-graph.md): what one letter does with the entry that has the focus, in the picture and in the list. They are heard only there, never on
 * the rest of the page and never while somebody writes, so that no screen reader and no browser loses a key of its own.
 */

/** `menu`: everything that can be done with it. `keys`: what the keys do. */
export type KeyAct = 'link' | 'join' | 'approve' | 'reject' | 'menu' | 'list' | 'keys'
const LETTERS: Readonly<Record<string, KeyAct>> = { l: 'link', j: 'join', a: 'approve', r: 'reject', m: 'menu', t: 'list', '?': 'keys' }

export interface Pressed {
  key: string
  /** Where it lies on the keyboard: `KeyL`. */
  code: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  /** Held down, it comes again and again. */
  repeat: boolean
  isComposing?: boolean
}
/** What the key asks for. Null: nothing of ours. On a keyboard without Latin letters the place of the key counts. */
export function actOfKey({ key, code, ctrlKey, metaKey, altKey, repeat, isComposing }: Pressed): KeyAct | null {
  if (ctrlKey || metaKey || altKey || repeat || isComposing) return null
  const isOther = key.length > 0 && !/^[\u0000-\u024f]/.test(key) && /^\p{L}$/u.test(key)
  const letter = isOther ? (/^Key([A-Z])$/.exec(code)?.[1] ?? '') : key
  return LETTERS[letter.length === 1 ? letter.toLowerCase() : ''] ?? null
}
/** Somebody writes here, or a list of choices hears the letters. */
export const isWriting = (target: EventTarget | null): boolean => target instanceof Element && target.closest('input, textarea, select, [contenteditable], dialog, [role="menu"], [role="listbox"], [role="dialog"]') !== null
/** The entry to which what has the focus belongs: its box, its row in the list, its line among the proposals, or all that stands beside it. */
export function entryAt(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) return null
  const at = target.closest<HTMLElement>('[data-stop], [data-list-row], [data-proposal-line], [data-map-entry]')
  const { stop, listRow, proposalLine, mapEntry } = at?.dataset ?? {}
  return stop ?? listRow ?? proposalLine ?? mapEntry ?? null
}
