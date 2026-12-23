/**
 * The words about one tracker (JSY-4): its name is `{{tracker}}` in them, so that one text serves Jira and Azure DevOps.
 */
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { ticketKindOfKey, TICKET_KIND_NAMES, trackerName } from '@nexgile/platform-client'

/** The name for the words about a ticket of which only the key is known. */
export const trackerOfKey = (key: string): string => TICKET_KIND_NAMES[ticketKindOfKey(key)]

/** `useTranslation` whose `t` gives the tracker's name to every text. `kind`: a connection's kind or a ticket's. */
export function useTrackerWords(kind: string) {
  const { t, i18n } = useTranslation()
  const tracker = trackerName(kind)
  return { i18n, t: useCallback((key: string, values?: Record<string, unknown>): string => t(key, { tracker, ...values }), [t, tracker]) }
}
