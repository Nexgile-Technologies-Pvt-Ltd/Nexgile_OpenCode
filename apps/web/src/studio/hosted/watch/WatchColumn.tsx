/** What the page of a hosted Runtime shows beside "Where and how" once it has worked (RDY-8): its uptime, the help of our support, and what it takes beside its limits. It reads them by itself. */
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioHosted, StudioHostedLook, StudioHostedWatch } from '@nexgile/platform-client'
import { usePeriodicRefresh } from '../../../settings/components/use-periodic-refresh'
import { LoadingRows } from '../../../shell/LoadingState'
import { Problem } from '../../changes/parts'
import { useKeptAnswer, useRead } from '../../changes/use-read'
import type { StudioClient } from '../../home-store'
import { HelpCard } from './HelpCard'
import { LimitsCard } from './LimitsCard'
import { UptimeCard } from './UptimeCard'

/** While somebody waits for the yes of an administrator or for the end of a break, and otherwise. */
const LOOK_MS = { waits: 5_000, still: 30_000 }
export const watchAgainAfter = (watch: Pick<StudioHostedWatch, 'now' | 'doors'> | null): number => (watch && (watch.now === 'down' || watch.doors.some(({ state }) => state === 'asked')) ? LOOK_MS.waits : LOOK_MS.still)

export function WatchColumn({ client, orgId, orgSlug, hosted, may }: { client: StudioClient; orgId: string; orgSlug: string; hosted: StudioHosted; may: StudioHostedLook['may'] }) {
  const { t } = useTranslation()
  const read = useCallback((signal: AbortSignal) => client.call('studio.hosted.state', { params: { orgId } }, { signal }), [client, orgId])
  const answer = useRead(read)
  const { value, error } = useKeptAnswer(answer)
  // what an action answered is newer than what was read before it
  const [said, setSaid] = useState<{ over: unknown; watch: StudioHostedWatch } | null>(null)
  const watch = said && said.over === value ? said.watch : value
  usePeriodicRefresh(() => {
    if (!answer.reading) answer.again()
  }, watchAgainAfter(watch))
  const onWatch = (next: StudioHostedWatch) => {
    setSaid({ over: value, watch: next })
    answer.again()
  }
  const isThere = hosted.state !== 'ending' && hosted.state !== 'ended'
  return (
    <div className="flex min-w-0 flex-col gap-4" data-hosted-watch={watch ? '' : undefined}>
      {error !== null && <Problem error={error} onRetry={answer.again} reading={answer.reading} />}
      {!watch && error === null && <LoadingRows label={t('studio.hosted.watch.loading')} />}
      {watch && (
        <>
          <UptimeCard watch={watch} orgSlug={orgSlug} />
          <HelpCard client={client} orgId={orgId} orgSlug={orgSlug} watch={watch} mayGive={may.order && isThere} address={hosted.state === 'ready' ? hosted.address : null} onWatch={onWatch} />
          <LimitsCard watch={watch} size={hosted.size} />
        </>
      )}
    </div>
  )
}
