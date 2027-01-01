/** A dictation on a page (EVR-3): `DictationControl` for React, with the microphone of this window. */
import * as React from 'react'
import { dictationLanguage, type DictationLanguage } from '@nexgile/shared/dictation'
import { type BrowserSpeech, hasSpeechGpu } from './browser-speech'
import { startCapture } from './capture'
import { type ControlState, DictationControl } from './control'
import type { Words } from './session'
import { changeDictationSettings, dictationSettings } from './settings'
import type { DictationSource } from './source'
import { isModelHere } from './model-store'

const languagesOfPerson = (): DictationLanguage[] => [...new Set((navigator.languages ?? [navigator.language]).flatMap((language) => dictationLanguage(language) ?? []))]

export interface Dictation {
  control: DictationControl
  state: ControlState
}

/** `onWords` may still be called after the component is gone: what was said last is written where it was meant for. */
export function useDictation(host: { source: DictationSource; speech: BrowserSpeech }, onWords: (words: Words) => void): Dictation {
  const wordsRef = React.useRef(onWords)
  wordsRef.current = onWords
  const hostRef = React.useRef(host)
  hostRef.current = host
  const [control] = React.useState(() => new DictationControl({
    host: { get source() { return hostRef.current.source }, get speech() { return hostRef.current.speech } },
    settings: dictationSettings,
    change: changeDictationSettings,
    capture: startCapture,
    hasGpu: hasSpeechGpu,
    isModelHere: ({ model, device }) => isModelHere(model, device),
    languages: languagesOfPerson,
    onWords: (words) => wordsRef.current(words),
  }))
  // The microphone is off as soon as its place is gone; the last words still arrive
  React.useEffect(() => () => { void control.stop() }, [control])
  return { control, state: React.useSyncExternalStore(control.subscribe, control.snapshot, control.snapshot) }
}
