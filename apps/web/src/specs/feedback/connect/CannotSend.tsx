/**
 * People cannot send their feedback (BTN-3, QAL-1), said where somebody looks for what people wrote and finds less than there should be: the
 * address of the application is not allowed, or somebody had the button built and nobody said yet where the application runs. The
 * work item that built the button says the second too: it is done, and the button does nothing. A try from somebody's own machine is
 * told on the page Connect only.
 */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isDevelopmentAddress, type FeedbackSender, type SpecProjectDetail, type WorkItemDetail } from '@nexgile/platform-client'
import { Notice } from '../../../pages/page-parts'
import { serverNow } from '../../../server-clock'
import { usePeriodicRefresh } from '../../../settings/components/use-periodic-refresh'
import { ShellLink } from '../../components/parts'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { feedbackConnectPath } from '../../paths'
import { mayTriage } from '../model'
import { agoOf, hostOf, searchOfPlace } from './model'

const REFRESH_MS = 60_000

/** The first application that somebody wanted to send from and could not. */
export const refusedSender = (senders: readonly FeedbackSender[]): FeedbackSender | undefined => senders.find(({ refusedFrom }) => refusedFrom !== null && !isDevelopmentAddress(refusedFrom))
/** The first one that an agent adds a button for, or did, and that takes nothing: it has no address, and no server of the application signs what it sends. */
export const senderWithoutAddress = (senders: readonly FeedbackSender[]): FeedbackSender | undefined =>
  senders.find(({ enabled, workItem, addresses, secretMadeAt }) => enabled && workItem !== null && addresses.length === 0 && secretMadeAt === null)

/** The applications of the project; null: not asked, or not known yet. */
export function useSenders(client: SpecsClient, orgId: string, projectId: string, isAsked: boolean): readonly FeedbackSender[] | null {
  const [senders, setSenders] = useState<readonly FeedbackSender[] | null>(null)
  // what could not be read is asked for again, and counts as none here: the page has enough to say about a lost connection
  const read = useCallback(() => {
    if (isAsked) client.call('specs.feedbackSenders.list', { params: { orgId, projectId } }).then((answer) => setSenders(answer.senders), () => setSenders((was) => was ?? []))
  }, [client, orgId, projectId, isAsked])
  useEffect(read, [read])
  usePeriodicRefresh(read, REFRESH_MS)
  return senders
}

export function CannotSend({ senders, orgSlug, projectKey, now }: { senders: readonly FeedbackSender[]; orgSlug: string; projectKey: string; now: number }) {
  const { t, i18n } = useTranslation()
  const link = (sender: FeedbackSender, words: string) => (
    <ShellLink href={feedbackConnectPath(orgSlug, projectKey, searchOfPlace({ sender: sender.id, open: null }))} className="whitespace-nowrap underline underline-offset-2">{words}</ShellLink>
  )
  const refused = refusedSender(senders)
  if (refused?.refusedFrom && refused.refusedAt) {
    return (
      <Notice>
        <span data-desk-refused={refused.refusedFrom}>
          {t('specs.feedback.connect.refused.text', { address: hostOf(refused.refusedFrom), when: agoOf(refused.refusedAt, Math.max(now, Date.parse(refused.refusedAt)), i18n.language, t('specs.feedback.desk.live.justNow')) })}{' '}
          {link(refused, t('specs.feedback.connect.refused.open'))}
        </span>
      </Notice>
    )
  }
  const silent = senderWithoutAddress(senders)
  if (!silent) return null
  return (
    <Notice tone="info">
      <span data-sender-without-address={silent.id}>{t('specs.feedback.connect.noAddress.text')} {link(silent, t('specs.feedback.connect.noAddress.open'))}</span>
    </Notice>
  )
}

/** On the item that an agent builds the button with, for who may say where the application runs. Every other item asks nothing. */
export function ButtonCannotSend({ item, client, orgId, orgSlug, project }: {
  item: Pick<WorkItemDetail, 'key' | 'description'>
  client: SpecsClient
  orgId: string
  orgSlug: string
  project: Pick<SpecProjectDetail, 'id' | 'key' | 'myRole'>
}) {
  const isAsked = mayTriage(project) && item.description.purpose.includes('<nexgile-feedback ')
  const senders = useSenders(client, orgId, project.id, isAsked)
  // the whole item stands below it
  if (isAsked && senders === null) return <div data-answer-waits="" />
  const own = senders?.filter(({ workItem }) => workItem?.key === item.key) ?? []
  if (!refusedSender(own) && !senderWithoutAddress(own)) return null
  return <div className="mb-4"><CannotSend senders={own} orgSlug={orgSlug} projectKey={project.key} now={serverNow()} /></div>
}
