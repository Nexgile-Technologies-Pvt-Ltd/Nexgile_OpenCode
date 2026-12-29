/**
 * Which modes a person gets on a document (SPC-03 step 4), and the remembered choice.
 *
 * | Mode       | Offered when                                                                     |
 * |------------|----------------------------------------------------------------------------------|
 * | Editing    | `allowed` has `document.edit`, the document is not approved (locked), the socket |
 * |            | lets this person write, and `specs.coediting` is on                              |
 * | Suggesting | `allowed` has `document.suggest`; usable once SPC-04 registered its controller   |
 * |            | (with `specs.coediting` off it suggests through SPC-04's API); not on a record   |
 * | Viewing    | always                                                                           |
 *
 * The browser never decides rights: these rules only mirror what the server says (the project's `allowed`, the
 * document's `lock`, the ticket's `access`, the socket's `read-only` reasons). The default is Editing for writers,
 * Suggesting for commenters, Viewing for viewers; a person's last choice per document is kept in `localStorage`, a
 * convenience only.
 */
import type { CollabReadOnlyReason } from '@nexgile/spec-editor'
import type { SpecEditorMode } from './registries'

export const SPEC_EDITOR_MODES: readonly SpecEditorMode[] = ['editing', 'suggesting', 'viewing']

export interface ModeFacts {
  allowed: readonly string[]
  /** The document's `lock`. */
  locked: boolean
  /** The record of a switch-over (RPL-5) or a retired feature (IMP-11): locked for good, so nobody could take a suggestion in either. */
  record?: boolean
  /** Why the socket holds this person read-only, or null while it lets them write (or before it said). */
  readOnlyReason: CollabReadOnlyReason | null
  /** The socket said this person may write (the ticket's `access`, then `access` messages). */
  canWrite: boolean
  /** OPS-16's `specs.coediting` is off for this person (the socket's `feature_disabled`). */
  featureOff: boolean
  /** SPC-04 registered a controller for Suggesting. */
  suggestReady: boolean
}

export interface ModeOption {
  mode: SpecEditorMode
  /** Shown but not usable: Suggesting before SPC-04 (`comingSoon`). */
  disabled: 'comingSoon' | null
}

/** The modes offered to a person, in the picker's order. */
export function availableModes(facts: ModeFacts): ModeOption[] {
  const options: ModeOption[] = []
  const editingBlocked = facts.locked || facts.featureOff || facts.readOnlyReason !== null || !facts.canWrite
  if (facts.allowed.includes('document.edit') && !editingBlocked) options.push({ mode: 'editing', disabled: null })
  // the kill switch holds the live document read-only; SPC-04 still takes suggestions through its API (access `read`)
  if (facts.allowed.includes('document.suggest') && !facts.record) options.push({ mode: 'suggesting', disabled: facts.suggestReady ? null : 'comingSoon' })
  options.push({ mode: 'viewing', disabled: null })
  return options
}

/** The usable modes (the disabled ones left out). */
export function usableModes(facts: ModeFacts): SpecEditorMode[] {
  return availableModes(facts).filter(option => option.disabled === null).map(option => option.mode)
}

/** Editing for writers, Suggesting for commenters (once usable), else Viewing; a remembered choice wins while it is usable. */
export function defaultMode(facts: ModeFacts, remembered: SpecEditorMode | null): SpecEditorMode {
  const usable = usableModes(facts)
  if (remembered && usable.includes(remembered)) return remembered
  return usable[0] ?? 'viewing'
}

/**
 * The mode to show after the facts changed: the current one while it is still usable, else the default (a demotion,
 * a lock or the kill switch moves an editor out of Editing at once). Viewing that the person did not choose is only
 * what was left to them, so it ends when they may write again. Suggesting stays: what they type must not become an
 * edit because something changed elsewhere.
 */
export function nextMode(current: SpecEditorMode, facts: ModeFacts, chosen: SpecEditorMode | null): SpecEditorMode {
  if (current === 'viewing' && chosen !== 'viewing') return defaultMode(facts, chosen)
  return usableModes(facts).includes(current) ? current : defaultMode(facts, chosen)
}

/** Why Editing is not offered to someone whose role would allow it, for the sentence beside the picker. */
export function editingWithheldBecause(facts: ModeFacts): 'locked' | 'featureOff' | 'rights' | null {
  if (!facts.allowed.includes('document.edit')) return null
  if (facts.featureOff || facts.readOnlyReason === 'feature_disabled') return 'featureOff'
  if (facts.locked || facts.readOnlyReason === 'locked') return 'locked'
  if (facts.readOnlyReason !== null) return 'rights'
  return null
}

const STORAGE_PREFIX = 'nexgile.specs.mode.'

function storageKey(userId: string, documentId: string): string {
  return `${STORAGE_PREFIX}${userId}.${documentId}`
}

function isMode(value: unknown): value is SpecEditorMode {
  return value === 'editing' || value === 'suggesting' || value === 'viewing'
}

/** The person's last mode on this document (localStorage can be missing or refuse: then none). */
export function rememberedMode(userId: string, documentId: string, storage: Pick<Storage, 'getItem'> | null = safeStorage()): SpecEditorMode | null {
  try {
    const value = storage?.getItem(storageKey(userId, documentId)) ?? null
    return isMode(value) ? value : null
  } catch {
    return null
  }
}

export function rememberMode(userId: string, documentId: string, mode: SpecEditorMode, storage: Pick<Storage, 'setItem'> | null = safeStorage()): void {
  try {
    storage?.setItem(storageKey(userId, documentId), mode)
  } catch {
    // A full or blocked storage only loses the convenience
  }
}

function safeStorage(): Storage | null {
  try {
    // eslint-disable-next-line craft-agent/no-localstorage -- the web app keeps per-browser choices here (WEB-02); it has no preferences file
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/**
 * The mode shortcuts: Ctrl+Alt+E, S, V (Cmd+Alt on macOS). None of them is taken in the app's shortcut list
 * (`packages/app-ui/src/renderer/components/KeyboardShortcuts.tsx`). Matches on `code`, since Alt changes `key` on
 * macOS (Alt+E is a dead key there).
 */
export const MODE_SHORTCUTS: Record<SpecEditorMode, string> = { editing: 'KeyE', suggesting: 'KeyS', viewing: 'KeyV' }

export function modeOfShortcut(event: Pick<KeyboardEvent, 'code' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>, mac: boolean): SpecEditorMode | null {
  const primary = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
  if (!primary || !event.altKey || event.shiftKey) return null
  for (const mode of SPEC_EDITOR_MODES) if (MODE_SHORTCUTS[mode] === event.code) return mode
  return null
}

/** Ctrl+S, or Cmd+S on macOS: the letter of the keyboard, and on one of another script the key in its place. */
export function isSaveShortcut(event: Pick<KeyboardEvent, 'key' | 'code' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>, mac: boolean): boolean {
  const primary = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
  if (!primary || event.altKey || event.shiftKey) return false
  return /^[a-z]$/i.test(event.key) ? event.key.toLowerCase() === 's' : event.code === 'KeyS'
}
