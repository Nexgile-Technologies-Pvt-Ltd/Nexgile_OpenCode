/**
 * The words about one tracker (JSY-4): its name is `{{tracker}}` in them, so that one text serves all trackers.
 */
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { ticketKindOfKey, TICKET_KIND_NAMES, trackerName, WORK_ITEM_TICKET_KINDS } from '@nexgile/platform-client'

/** The name for the words about a ticket. `kind`: whose it is, as the server says it; without it the key tells, where it can. */
export const trackerOfKey = (key: string, kind?: string | null): string => TICKET_KIND_NAMES[WORK_ITEM_TICKET_KINDS.find((one) => one === kind) ?? ticketKindOfKey(key)]

/** `useTranslation` whose `t` gives the tracker's name to every text. `kind`: a connection's kind or a ticket's. */
export function useTrackerWords(kind: string) {
  const { t, i18n } = useTranslation()
  const tracker = trackerName(kind)
  return { i18n, t: useCallback((key: string, values?: Record<string, unknown>): string => t(key, { tracker, ...values }), [t, tracker]) }
}
