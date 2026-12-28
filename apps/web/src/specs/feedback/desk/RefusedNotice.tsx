/**
 * People cannot send their feedback, because the address of the application is not allowed (BTN-3, QAL-1): said where somebody looks for what
 * people wrote and finds less than there should be. A try from somebody's own machine is told on the page Connect only.
 */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isDevelopmentAddress, type FeedbackSender } from '@nexgile/platform-client'
import { Notice } from '../../../pages/page-parts'
import { usePeriodicRefresh } from '../../../settings/components/use-periodic-refresh'
import { ShellLink } from '../../components/parts'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { feedbackConnectPath } from '../../paths'
import { agoOf, hostOf, searchOfPlace } from '../connect/model'

const REFRESH_MS = 60_000

/** The first application that somebody wanted to send from and could not. */
export const refusedSender = (senders: readonly FeedbackSender[]): FeedbackSender | undefined => senders.find(({ refusedFrom }) => refusedFrom !== null && !isDevelopmentAddress(refusedFrom))

export function RefusedNotice({ client, params, orgSlug, projectKey, now }: { client: SpecsClient; params: { orgId: string; projectId: string }; orgSlug: string; projectKey: string; now: number }) {
  const { t, i18n } = useTranslation()
  const [sender, setSender] = useState<FeedbackSender | null>(null)
  // what could not be read is asked for again, and says nothing here: the page has enough to say about a lost connection
  const read = useCallback(() => void client.call('specs.feedbackSenders.list', { params }).then(({ senders }) => setSender(refusedSender(senders) ?? null), () => {}), [client, params])
  useEffect(read, [read])
  usePeriodicRefresh(read, REFRESH_MS)
  if (!sender?.refusedFrom || !sender.refusedAt) return null
  return (
    <Notice>
      <span data-desk-refused={sender.refusedFrom}>
        {t('specs.feedback.connect.refused.text', { address: hostOf(sender.refusedFrom), when: agoOf(sender.refusedAt, Math.max(now, Date.parse(sender.refusedAt)), i18n.language, t('specs.feedback.desk.live.justNow')) })}{' '}
        <ShellLink href={feedbackConnectPath(orgSlug, projectKey, searchOfPlace({ sender: sender.id, open: null }))} className="whitespace-nowrap underline underline-offset-2">{t('specs.feedback.connect.refused.open')}</ShellLink>
      </span>
    </Notice>
  )
}
