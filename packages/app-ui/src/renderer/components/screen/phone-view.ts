/** What the Phone panel makes of the runner's state (MCH-8): the phone that a chat means, its words, and how a person's touches and keys reach it. */
import { PHONE_SYSTEMS, type PhonesState, type PhoneState } from '@nexgile/shared/protocol'
import type { LiveViewSource } from '../browser/LiveBrowserView'
import { forLinuxKeys } from './screen-view'

/** The one that the person chose; without a choice the one of this chat's agent, or the only one that nobody else's agent has. */
export function shownPhone({ phones }: PhonesState, chosen: string | undefined, sessionId: string | undefined): PhoneState | undefined {
  return phones.find(({ id }) => id === chosen)
    ?? phones.find(({ agentSessionId }) => agentSessionId !== undefined && agentSessionId === sessionId)
    ?? phones.find(({ agentSessionId }) => agentSessionId === undefined)
    ?? phones[0]
}

export const systemName = ({ system }: Pick<PhoneState, 'system'>): string => PHONE_SYSTEMS[system].name

/** `phone-2` is phone 2. */
export const phoneNumber = ({ id }: Pick<PhoneState, 'id'>): number => Number(id.replace(/\D+/g, '')) || 1

/** A language by its name alone ("German"); with its place where the panel does not offer it ("German (Austria)"). */
export function languageName(tag: string, isOffered: boolean, locale: string): string {
  const [language = tag] = tag.split('-')
  try {
    return new Intl.DisplayNames([locale], { type: 'language', languageDisplay: 'standard' }).of(isOffered ? language : tag) ?? tag
  } catch {
    return tag
  }
}

/** Degrees as a person writes them: with a point or a comma, inside the limit. Null: it is none. */
export function degrees(text: string, limit: number): number | null {
  const written = text.trim().replace(',', '.')
  if (!/^[+-]?\d{1,3}(\.\d{1,12})?$/.test(written)) return null
  const value = Number(written)
  return Math.abs(value) <= limit ? value : null
}

/** The live picture of one phone and the person's touches and keys to it, for `LiveBrowserView`. */
export function phoneSource(isMac: boolean): LiveViewSource {
  const { phone } = window.electronAPI
  return {
    api: {
      watch: (id, options) => phone.watch(id, options),
      unwatch: id => phone.unwatch(id),
      frameAck: (id, seq) => phone.frameAck(id, seq),
      onFrame: callback => phone.onFrame(callback),
      input: (id, events) => phone.input(id, isMac ? events.map(forLinuxKeys) : events),
    },
    takesKeys: true,
    words: {
      label: 'cloud.phone.viewLabel',
      hint: 'cloud.phone.viewHint',
      watching: 'cloud.phone.viewWatching',
      reconnecting: 'cloud.phone.reconnecting',
      stalled: 'cloud.phone.stalled',
      tooMany: 'cloud.phone.tooManyWatchers',
      closed: 'cloud.phone.closed',
      tooLarge: 'cloud.phone.inputTooLarge',
    },
  }
}
