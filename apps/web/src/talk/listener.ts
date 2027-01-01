/**
 * Who turns what is said into text in a talk (EVR-4): the way that the person dictates with (EVR-3, docs/cloud/dictation.md). That is a connection of the organisation,
 * or a model on this computer, which has to be fetched once.
 */
import {
  dictationDevice, dictationLanguage, DICTATION_MODELS, dictationModelBytes, proposedDictationModel, type DictationModelId,
} from '@nexgile/shared/dictation'
import { hasSpeechGpu, type ModelChoice } from '@/dictation/browser-speech'
import { isModelHere } from '@/dictation/model-store'
import type { SpeechEngine } from '@/dictation/session'
import type { DictationSettings } from '@/dictation/settings'
import type { HostDictation, WithoutConnection } from '@/dictation/source'

export type Listener =
  | { kind: 'connection'; name: string; engine: SpeechEngine }
  | { kind: 'here'; engine: SpeechEngine }
  /** The model is not on this computer yet. */
  | { kind: 'fetch'; why: WithoutConnection; model: DictationModelId; bytes: number; load: (onProgress: (share: number) => void) => Promise<void> }

export interface ListenerDeps {
  host: Pick<HostDictation, 'sourceFor' | 'speech'>
  settings: DictationSettings
  change: (change: Partial<DictationSettings>) => void
  hasGpu?: () => Promise<boolean>
  isHere?: (choice: ModelChoice) => Promise<boolean>
  languages?: readonly string[]
}

/** It throws when nobody can be asked which connections there are. */
export async function findListener({ host, settings, change, hasGpu = hasSpeechGpu, isHere = ({ model, device }) => isModelHere(model, device), languages = navigator.languages }: ListenerDeps): Promise<Listener> {
  const source = host.sourceFor(() => null)
  const [ways, gpu] = await Promise.all([source.ways(), hasGpu()])
  const free = ways.connections.filter(({ end }) => !end)
  const { way, language } = settings
  const connection = way?.kind === 'browser' ? undefined : free.find(({ slug }) => slug === (way?.kind === 'connection' ? way.slug : null)) ?? free[0]
  if (connection) {
    return { kind: 'connection', name: connection.name, engine: { isMetered: true, atOnce: 2, hear: (request) => source.hear(connection.slug, { ...request, names: [] }) } }
  }
  const choices = DICTATION_MODELS.flatMap((model): ModelChoice[] => {
    const device = dictationDevice(model, gpu)
    return device ? [{ model, device }] : []
  })
  const there = await Promise.all(choices.map((choice) => isHere(choice).catch(() => false)))
  const here = choices.find(({ model }, i) => there[i] && model === settings.model) ?? choices.find((_, i) => there[i])
  const likely = () => [...new Set([...(language === 'auto' ? [] : [language]), ...languages.flatMap((one) => dictationLanguage(one) ?? [])])]
  const engineOf = (choice: ModelChoice) => host.speech.engine(choice, { names: () => [], likely })
  if (here) return { kind: 'here', engine: engineOf(here) }
  const proposed = proposedDictationModel(language, gpu)
  const choice = choices.find(({ model }) => model === proposed) ?? choices[0]
  if (!choice) throw new Error('no model runs on this computer')
  return {
    kind: 'fetch', why: ways.without ?? 'none', model: choice.model, bytes: dictationModelBytes(choice.model, choice.device),
    async load(onProgress) {
      await host.speech.load(choice, (loaded, total) => onProgress(total > 0 ? loaded / total : 0))
      change({ way: { kind: 'browser' }, model: choice.model })
    },
  }
}
