/**
 * Where a page can have speech turned into text (EVR-3). A workspace asks its own AI connections (`./workspace-source`); the pages of the web app that
 * have no workspace ask the platform (`apps/web/src/dictation`). Whoever has neither has the model on their computer.
 */
import type { BudgetEndNotice } from '@nexgile/shared/budgets'
import type { BrowserSpeech } from './browser-speech'
import type { Heard, SpeechRequest } from './session'

export interface DictationConnectionWay {
  slug: string
  name: string
  /** Its budget is at its end: it would refuse. */
  end?: BudgetEndNotice
}

/**
 * Why no connection turns speech into text here. `browser`: the organisation allows it only on the computer of who speaks. `gone`: the connection
 * that it chose is away. `reads`: this person only reads here. `none`: no connection can listen.
 */
export type WithoutConnection = 'browser' | 'gone' | 'reads' | 'none'

export interface DictationWays {
  /** The first is the usual one. */
  connections: readonly DictationConnectionWay[]
  without?: WithoutConnection
}

export interface DictationSource {
  ways(): Promise<DictationWays>
  hear(connection: string, request: SpeechRequest & { names: readonly string[] }): Promise<Heard>
  /** Names of files, functions and packages that are written right. */
  names(): Promise<readonly string[]>
}

export interface HostDictation {
  /** A React hook: the switch `cloud.dictation_languages`; on desktop a switch of the computer. */
  useOn: () => boolean
  /** `folder`: the folder that is open where the person writes, whose names are written right. */
  sourceFor(folder: () => string | null | undefined): DictationSource
  /** The model on this computer. */
  speech: BrowserSpeech
}
