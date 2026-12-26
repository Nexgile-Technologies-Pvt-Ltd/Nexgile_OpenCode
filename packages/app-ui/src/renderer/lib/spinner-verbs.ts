/**
 * The live line's words in the renderer: the list in use, loaded once from config.json
 * `spinnerVerbs` and updated by Settings → Appearance → Working words, and the word for each
 * moment of a request: a new random one every few seconds while the agent works, kept for that
 * moment when the chat is left and opened again.
 */
import * as React from 'react'
import {
  DEFAULT_SPINNER_VERBS,
  normalizeSpinnerVerbs,
  pickSpinnerVerb,
  spinnerVerbList,
  type SpinnerVerbsSetting,
} from '@nexgile/shared/sessions/spinner-verbs'

/** The settings field's lines as words: one per line, without blank lines */
export function spinnerVerbsOfText(text: string): string[] {
  return text.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
}

/** The words that are in use with this text in the field: what is kept of it, so the count and the examples are true */
export function spinnerVerbsInUse(mode: SpinnerVerbsSetting['mode'], text: string): readonly string[] {
  return spinnerVerbList(normalizeSpinnerVerbs({ mode, verbs: spinnerVerbsOfText(text) }))
}

let words: readonly string[] = DEFAULT_SPINNER_VERBS
let requested = false
const listeners = new Set<() => void>()
/** A word per request, by its key (the request's start); the oldest go first past the cap */
const picks = new Map<string, string>()
const PICKS_KEPT = 200

/** Use these words from now on (the settings page calls it after a save); a running request gets a new word */
export function applySpinnerVerbsSetting(setting: SpinnerVerbsSetting | null | undefined): void {
  words = spinnerVerbList(setting ?? undefined)
  picks.clear()
  for (const listener of listeners) listener()
}

function ensureLoaded(): void {
  if (requested) return
  requested = true
  window.electronAPI.getSpinnerVerbs?.().then(applySpinnerVerbsSetting).catch(() => {})
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The words in use (Claude Code's list, with the person's added or in its place) */
export function useSpinnerVerbs(): readonly string[] {
  ensureLoaded()
  return React.useSyncExternalStore(subscribe, () => words)
}

/** A request's word for one stretch of it (`step`): picked at random the first time, the same after that */
function wordFor(key: string, step: number, list: readonly string[]): string {
  const id = `${key}#${step}`
  let word = picks.get(id)
  if (word === undefined) {
    const before = step > 0 ? picks.get(`${key}#${step - 1}`) : undefined
    // A new word each time: never the one just shown (unless the list holds no other). Picked among the
    // others, not tried again at random: with two words, 8 tries could all draw the same one (DSK-13)
    const others = list.filter(w => w !== before)
    word = pickSpinnerVerb(others.length > 0 ? others : list)
    picks.set(id, word!)
    if (picks.size > PICKS_KEPT) picks.delete(picks.keys().next().value!)
  }
  return word!
}

/** How long one word stays before the next (the line keeps changing while the agent works) */
export const SPINNER_VERB_SECONDS = 3

/**
 * The word for this moment of a request: a new random word every `SPINNER_VERB_SECONDS`, the same
 * for a given moment (also when the chat is left and opened again).
 */
export function rotatingVerb(key: string, elapsedSeconds: number, list: readonly string[]): string {
  return wordFor(key, Math.max(0, Math.floor(elapsedSeconds / SPINNER_VERB_SECONDS)), list)
}
