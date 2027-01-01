/** The versions of the company map, the last one first (CMP-7). */
import type { CompanyMapVersions } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { ShellLink } from '../../shell/ShellLink'
import { MoreButton } from '../../studio/changes/parts'
import { useMapText } from '../../studio/ontology/map-text'
import { Problem } from '../../studio/ontology/parts'
import { CHIP } from '../Chips'
import { madeBy, versionName, versionSays } from './words'

export interface VersionListProps {
  list: CompanyMapVersions
  /** The moment of the one that is looked at. */
  open: string | null
  hrefOf(at: string): string
  isMore: boolean
  moreError: unknown
  onMore(): void
}

export function VersionList({ list: { versions, next }, open, hrefOf, isMore, moreError, onMore }: VersionListProps) {
  const t = useMapText()
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-raised p-2.5 shadow-lift-1">
      <ul role="list" aria-label={t('companyMap.versions.list')} className="flex min-w-0 flex-col" data-versions={versions.length}>
        {versions.map((one) => {
          const isOpen = one.version.at === open
          return (
            <li key={one.version.at} className="min-w-0 border-b border-border py-0.5 last:border-b-0" data-version={one.version.number ?? one.version.at}>
              <ShellLink
                href={hrefOf(one.version.at)} aria-current={isOpen ? 'true' : undefined}
                className={`flex min-w-0 flex-col gap-0.5 rounded-lg px-2 py-2 outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${isOpen ? 'bg-accent-tint' : ''}`}
              >
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 text-label font-semibold">
                  <span className="tabular-nums">{versionName(t, one.version)}</span>
                  {one.waits && <span className={`${CHIP} bg-info-tint text-info`} data-waits="">{t('companyMap.versions.waits')}</span>}
                  {one.counts && <span className={`${CHIP} bg-success-tint text-success`} data-is-now="">{t('companyMap.versions.now')}</span>}
                </span>
                <span dir="auto" className="line-clamp-3 min-w-0 text-label wrap-anywhere">{versionSays(t, one)}</span>
                <span className="min-w-0 text-label-sm text-secondary wrap-anywhere">{one.version.number === null ? madeBy(t, one) : t('companyMap.versions.by', { name: madeBy(t, one), time: formatDateTime(one.version.at) })}</span>
              </ShellLink>
            </li>
          )
        })}
      </ul>
      {next !== null && moreError === null && <MoreButton onMore={onMore} reading={isMore} className="self-start" data-versions-more="">{t('companyMap.versions.older')}</MoreButton>}
      {moreError !== null && <Problem error={moreError} onRetry={onMore} reading={isMore} />}
    </div>
  )
}
