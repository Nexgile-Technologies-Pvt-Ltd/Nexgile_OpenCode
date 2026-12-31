/**
 * How a person types and sends, in a browser (#1230): the send key, spell check, auto capitalisation, and whether a
 * first message may get a hint (EVR-6). On a shared
 * runner `input:setSendMessageKey` and its siblings change them for everybody, so a colleague's Enter stopped sending
 * when the workspace's owner chose Ctrl+Enter. The web app keeps them per browser, as the colour theme, and tells the
 * person's other tabs through `BroadcastChannel('nexgile.web.input')`. Next-message suggestions and the agent's
 * reactions cost requests to the workspace's model and stay the workspace's (the runner's).
 */
import type { InputSettings } from '@nexgile/shared/protocol'
import { readStored, writeStored } from './stored-preference'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'
import type { BroadcastChannelLike, WebHostMethodContext, WebHostMethods, WebPage } from './types'

export const INPUT_SETTINGS_KEY = 'nexgile.web.inputSettings.v1'
export const INPUT_SETTINGS_CHANNEL = 'nexgile.web.input'
/** The desktop's defaults (`config-defaults.json`), except for the hints: here the organisation's `cloud.prompt_hints` is their switch. */
export const DEFAULT_INPUT_SETTINGS: Readonly<InputSettings> = Object.freeze({ autoCapitalisation: false, spellCheck: false, sendMessageKey: 'enter', promptHints: true })

/** What was kept, with the default for each part that is missing or that this version does not know. */
function settingsOf(value: unknown): InputSettings {
  const kept = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  return {
    autoCapitalisation: typeof kept.autoCapitalisation === 'boolean' ? kept.autoCapitalisation : DEFAULT_INPUT_SETTINGS.autoCapitalisation,
    spellCheck: typeof kept.spellCheck === 'boolean' ? kept.spellCheck : DEFAULT_INPUT_SETTINGS.spellCheck,
    sendMessageKey: kept.sendMessageKey === 'enter' || kept.sendMessageKey === 'cmd-enter' ? kept.sendMessageKey : DEFAULT_INPUT_SETTINGS.sendMessageKey,
    promptHints: typeof kept.promptHints === 'boolean' ? kept.promptHints : DEFAULT_INPUT_SETTINGS.promptHints,
  }
}

type InputSettingsMethods = Pick<ElectronAPI, 'getAutoCapitalisation' | 'setAutoCapitalisation' | 'getSpellCheck' | 'setSpellCheck'
  | 'getSendMessageKey' | 'setSendMessageKey' | 'getPromptHints' | 'setPromptHints' | 'onInputSettingsChanged'>

export function inputSettingsMethods(): WebHostMethods {
  return ({ page }: WebHostMethodContext) => inputSettingsOf(page)
}

/** The same settings for a page of the web app that has no workspace's app on it (EVR-6). */
export function inputSettingsOf(page: Pick<WebPage, 'storage' | 'broadcastChannel'>): InputSettingsMethods {
  let channel: BroadcastChannelLike | null | undefined
  // The settings for this page when the browser refuses storage
  let pageSettings: InputSettings | null = null
  const listeners = new Set<(settings: InputSettings) => void>()
  const shared = () => {
    if (channel === undefined) channel = page.broadcastChannel(INPUT_SETTINGS_CHANNEL)
    return channel
  }
  const read = () => pageSettings ?? settingsOf(readStored(page, INPUT_SETTINGS_KEY))
  const change = (patch: Partial<InputSettings>) => {
    const next = settingsOf({ ...read(), ...patch })
    pageSettings = writeStored(page, INPUT_SETTINGS_KEY, next) ? null : next
    for (const listener of [...listeners]) listener(next)
    shared()?.postMessage(next)
  }
  return {
    getAutoCapitalisation: async () => read().autoCapitalisation,
    setAutoCapitalisation: async (enabled: boolean) => { change({ autoCapitalisation: enabled }) },
    getSpellCheck: async () => read().spellCheck,
    setSpellCheck: async (enabled: boolean) => { change({ spellCheck: enabled }) },
    getPromptHints: async () => read().promptHints,
    setPromptHints: async (enabled: boolean) => { change({ promptHints: enabled }) },
    getSendMessageKey: async () => read().sendMessageKey,
    setSendMessageKey: async (key: InputSettings['sendMessageKey']) => { change({ sendMessageKey: key }) },
    onInputSettingsChanged: (callback: (settings: InputSettings) => void) => {
      const bus = shared()
      const fromOtherTab = (event: MessageEvent) => callback(settingsOf(event.data))
      listeners.add(callback)
      bus?.addEventListener('message', fromOtherTab)
      return () => {
        listeners.delete(callback)
        bus?.removeEventListener('message', fromOtherTab)
      }
    },
  }
}
