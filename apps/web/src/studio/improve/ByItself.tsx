/** Beside the groups that somebody asked for: which agents of the project are looked at by themselves (EVA-7), each with what is set for it, and the way to the findings. */
import { useCallback, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioWatch } from '@nexgile/platform-client'
import { formatDollars, formatNumber } from '../../format'
import { serverNow } from '../../server-clock'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { LoadingRows } from '../../shell/LoadingState'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, Problem } from '../changes/parts'
import { WatchCard } from '../findings/WatchCard'
import { agentName, isSoon, rhythmWords } from '../findings/words'
import type { StudioClient } from '../home-store'
import { CARD, SECTION_TITLE, SUMMARY } from '../layout'
import { studioAllFindingsPath } from '../paths'
import { useKeptFresh } from '../tests/use-kept'
import { useAgain } from './use-change'

const REFRESH_MS = 60_000
/** While one is looked at, or is about to be. */
const SOON_MS = 5_000

interface ByItselfProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  orgSlug: string
  mayEdit: boolean
  /** Reads the page around it again: a look can have begun. */
  onChanged(): void
}
const keyOf = ({ runtime, area, agent }: StudioWatch): string => `${agent} ${runtime.id} ${area}`

export function ByItself({ client, params, orgSlug, mayEdit, onChanged }: ByItselfProps) {
  const { t } = useTranslation()
  const { orgId, projectId } = params
  const { value, error, reading, again } = useKeptFresh(useCallback((signal: AbortSignal) => client.call('studio.watches.list', { params: { orgId, projectId } }, { signal }), [client, orgId, projectId]))
  const watches = value?.watches ?? []
  usePeriodicRefresh(() => { if (!reading) again() }, REFRESH_MS)
  useAgain(watches.some((watch) => isSoon(watch, serverNow())), again, SOON_MS)
  // one that began or ended by itself changes what stands around this too
  const looking = watches.filter(({ isLooking }) => isLooking).map(keyOf).join()
  const was = useRef(looking)
  useEffect(() => {
    if (was.current !== looking) onChanged()
    was.current = looking
  }, [looking, onChanged])
  const changed = () => {
    again()
    onChanged()
  }
  return (
    <section aria-labelledby="by-itself" className={CARD} data-improve-part="by-itself" data-watches={value?.watches.length}>
      <h2 id="by-itself" className={SECTION_TITLE}>{t('studio.findings.byItself.title')}</h2>
      <p className="text-label-sm text-secondary">{t('studio.findings.byItself.about')}</p>
      {!value && (error !== null ? <Problem error={error} onRetry={again} /> : <LoadingRows label={t('studio.findings.byItself.reading')} />)}
      {value && watches.length === 0 && <p className="text-label-sm" data-no-watches="">{t('studio.findings.byItself.none')}</p>}
      {watches.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col gap-2">
          {watches.map((watch) => (
            <li key={keyOf(watch)} className="min-w-0">
              <details className="min-w-0">
                <summary className={SUMMARY} data-watch-of={watch.agent}>
                  <span className="min-w-0">
                    <span dir="auto" className="block font-semibold wrap-anywhere">{agentName(watch)}</span>
                    <span className="block font-normal text-secondary wrap-anywhere">{watch.isOn
                      ? t(watch.shared ? 'studio.findings.byItself.onTogether' : 'studio.findings.byItself.on', { often: rhythmWords(t, watch), usd: formatDollars(Number((watch.shared ?? watch).monthUsd), { short: true }), count: watch.shared?.agents, number: formatNumber(watch.shared?.agents ?? 0) })
                      : t('studio.findings.byItself.off')}</span>
                  </span>
                </summary>
                <div className="mt-2"><WatchCard client={client} params={params} watch={watch} mayEdit={mayEdit} level={3} onChanged={changed} /></div>
              </details>
            </li>
          ))}
        </ul>
      )}
      <p><ShellLink href={studioAllFindingsPath(orgSlug, { project: projectId })} className={LINK} data-to-findings="">{t('studio.findings.byItself.toFindings')}</ShellLink></p>
    </section>
  )
}
