/**
 * What the app knows of the suggestions while somebody types (SHW-7): the settings with the model that holds and what was used today, what went wrong last, and
 * what this person turned off for themselves. The code editor and Settings, AI show the same. Without Monaco, so that the settings page stays light.
 */
import { useSyncExternalStore } from 'react'
import type { CodeCompletionAnswer, CodeCompletionSettings, CodeCompletionState, CodeCompletionTrouble } from '@nexgile/shared/protocol'
import * as storage from '@/lib/local-storage'

export const CODE_COMPLETION_FEATURE = 'cloud.code_completion' as const

/** What a person turned off in this app, whatever the workspace says. */
export interface OwnChoice {
  isOff: boolean
  /** The languages of Monaco in which nothing is suggested. */
  offFor: readonly string[]
}

export interface Suggestions {
  /** Null: not read yet. */
  state: CodeCompletionState | null
  /** The settings could not be read. */
  hasFailed: boolean
  /** Why the newest question got nothing. */
  trouble: CodeCompletionTrouble | null
  /** Files that no model may see, as the host said. */
  hidden: ReadonlySet<string>
  isAsking: boolean
  own: OwnChoice
}

/** What is stored, whatever stands there. */
export function readOwnChoice(stored: unknown): OwnChoice {
  const { isOff, offFor } = (stored ?? {}) as Record<string, unknown>
  return { isOff: isOff === true, offFor: Array.isArray(offFor) ? offFor.filter((one): one is string => typeof one === 'string').slice(0, 200) : [] }
}

const NOTHING: Suggestions = { state: null, hasFailed: false, trouble: null, hidden: new Set(), isAsking: false, own: { isOff: false, offFor: [] } }
let now: Suggestions | null = null
let asked = 0
const listeners = new Set<() => void>()

export function suggestions(): Suggestions {
  return (now ??= { ...NOTHING, own: readOwnChoice(storage.get<unknown>(storage.KEYS.codeCompletion, null)) })
}

function set(change: Partial<Suggestions>): void {
  now = { ...suggestions(), ...change }
  for (const listener of [...listeners]) listener()
}

/** Reads the settings and what was used today. The newest answer counts. */
export async function readSuggestions(): Promise<void> {
  const mine = ++asked
  try {
    const state = await window.electronAPI.getCodeCompletion()
    if (mine === asked) set({ state, hasFailed: false, trouble: null })
  } catch {
    if (mine === asked) set({ hasFailed: true })
  }
}

/** Changes settings of the workspace (its owner) or of this computer; throws what the host refused. */
export async function changeSuggestions(changes: Partial<CodeCompletionSettings>): Promise<void> {
  const mine = ++asked
  const state = await window.electronAPI.setCodeCompletion(changes)
  if (mine === asked) set({ state, hasFailed: false, trouble: null })
}

export function changeOwnChoice(change: Partial<OwnChoice>): void {
  const own = { ...suggestions().own, ...change }
  storage.set(storage.KEYS.codeCompletion, own)
  set({ own })
}

export const isAsking = (is: boolean): void => { if (suggestions().isAsking !== is) set({ isAsking: is }) }

/** What a question got. */
export function answered(path: string, { trouble, todayUsd, isDropped }: Omit<CodeCompletionAnswer, 'text'>): void {
  if (isDropped) return
  const { state, hidden } = suggestions()
  const isHidden = trouble === 'hidden'
  set({
    trouble: isHidden ? null : trouble ?? null,
    ...(isHidden !== hidden.has(path) && { hidden: new Set(isHidden ? [...hidden, path] : [...hidden].filter(one => one !== path)) }),
    ...(state && todayUsd !== undefined && { state: { ...state, todayUsd } }),
  })
  // Somebody turned it off, or the model that held is gone
  if (trouble === 'off' || trouble === 'noModel') void readSuggestions()
}

/** Whether something is asked for a file of this language. */
export function isSuggestedIn(languageId: string, { state, own }: Suggestions = suggestions()): boolean {
  return state !== null && state.isOn && state.trouble !== 'off' && state.trouble !== 'noModel' && !own.isOff && !own.offFor.includes(languageId)
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export const useSuggestions = (): Suggestions => useSyncExternalStore(subscribe, suggestions, suggestions)

/** Another workspace: nothing of the one before holds. */
export function forgetSuggestions(): void {
  asked++
  now = null
  for (const listener of [...listeners]) listener()
}
