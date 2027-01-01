/** How a person dictates on this computer (EVR-3): the language, who turns speech into text, and the microphone. */
import { useSyncExternalStore } from 'react'
import { dictationLanguage, isDictationModel, type DictationLanguageChoice, type DictationModelId } from '@nexgile/shared/dictation'
import * as storage from '@/lib/local-storage'

export interface DictationSettings {
  language: DictationLanguageChoice
  /** What the person chose last: a connection by its name, or `browser`. Nothing: the usual connection, else this computer. */
  way: { kind: 'connection'; slug: string } | { kind: 'browser' } | null
  /** The model that was fetched for this computer. */
  model: DictationModelId | null
  /** `MediaDeviceInfo.deviceId`; `''`: the usual one of the computer. */
  deviceId: string
}

const NOTHING: DictationSettings = { language: 'auto', way: null, model: null, deviceId: '' }

/** What is stored, whatever stands there. */
export function readSettings(stored: unknown): DictationSettings {
  const { language, way, model, deviceId } = (stored ?? {}) as Record<string, unknown>
  const kind = (way as { kind?: unknown } | null)?.kind
  const slug = (way as { slug?: unknown } | null)?.slug
  return {
    language: typeof language === 'string' ? dictationLanguage(language) ?? 'auto' : 'auto',
    way: kind === 'browser' ? { kind } : kind === 'connection' && typeof slug === 'string' ? { kind, slug } : null,
    model: isDictationModel(model) ? model : null,
    deviceId: typeof deviceId === 'string' ? deviceId : '',
  }
}

let current: DictationSettings | null = null
const listeners = new Set<() => void>()

export function dictationSettings(): DictationSettings {
  if (!current) {
    const before = storage.get<{ deviceId?: string }>(storage.KEYS.voiceInput, {})
    current = readSettings(storage.get<unknown>(storage.KEYS.dictation, { ...NOTHING, ...(before.deviceId ? { deviceId: before.deviceId } : {}) }))
  }
  return current
}

export function changeDictationSettings(change: Partial<DictationSettings>): void {
  current = { ...dictationSettings(), ...change }
  storage.set(storage.KEYS.dictation, current)
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const useDictationSettings = (): DictationSettings => useSyncExternalStore(subscribe, dictationSettings, () => NOTHING)
