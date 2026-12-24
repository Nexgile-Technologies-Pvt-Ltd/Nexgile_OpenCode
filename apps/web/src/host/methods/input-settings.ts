/**
 * How a person types and sends, in a browser (#1230): the send key, spell check and auto capitalisation. On a shared
 * runner `input:setSendMessageKey` and its siblings change them for everybody, so a colleague's Enter stopped sending
 * when the workspace's owner chose Ctrl+Enter. The web app keeps them per browser, as the colour theme, and tells the
 * person's other tabs through `BroadcastChannel('nexgile.web.input')`. Next-message suggestions and the agent's
 * reactions cost requests to the workspace's model and stay the workspace's (the runner's).
 */
import type { InputSettings } from '@nexgile/shared/protocol'
import { readStored, writeStored } from './stored-preference'
import type { BroadcastChannelLike, WebHostMethodContext, WebHostMethods } from './types'

export const INPUT_SETTINGS_KEY = 'nexgile.web.inputSettings.v1'
export const INPUT_SETTINGS_CHANNEL = 'nexgile.web.input'
/** The desktop's defaults (`config-defaults.json`). */
export const DEFAULT_INPUT_SETTINGS: Readonly<InputSettings> = Object.freeze({ autoCapitalisation: false, spellCheck: false, sendMessageKey: 'enter' })

/** What was kept, with the default for each part that is missing or that this version does not know. */
function settingsOf(value: unknown): InputSettings {
  const kept = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  return {
    autoCapitalisation: typeof kept.autoCapitalisation === 'boolean' ? kept.autoCapitalisation : DEFAULT_INPUT_SETTINGS.autoCapitalisation,
    spellCheck: typeof kept.spellCheck === 'boolean' ? kept.spellCheck : DEFAULT_INPUT_SETTINGS.spellCheck,
    sendMessageKey: kept.sendMessageKey === 'enter' || kept.sendMessageKey === 'cmd-enter' ? kept.sendMessageKey : DEFAULT_INPUT_SETTINGS.sendMessageKey,
  }
}

export function inputSettingsMethods(): WebHostMethods {
  let channel: BroadcastChannelLike | null | undefined
  // The settings for this page when the browser refuses storage
  let pageSettings: InputSettings | null = null
  const listeners = new Set<(settings: InputSettings) => void>()
  return ({ page }: WebHostMethodContext) => {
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
}
