/**
 * "Export data" and the recent exports (OPS-07 step 5), on the account's Data and privacy tab and the organisation's
 * Data page (`exports.ts` has the rules). The table lists when each export was asked for, its state, its size and, on
 * the organisation's page, who asked; a ready export the person asked for has Download, which opens a fresh link.
 */
import { useEffect, useId, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { EXPORT_RETENTION_DAYS, type DataExport } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { formatShortDateTime } from '../settings/format'
import { downloadable, formatExportSize, type ExportsStore } from './exports'

const STATUS_KEYS: Readonly<Record<DataExport['status'], string>> = {
  queued: 'web.privacy.export.status.queued',
  running: 'web.privacy.export.status.running',
  ready: 'web.privacy.export.status.ready',
  failed: 'web.privacy.export.status.failed',
  expired: 'web.privacy.export.status.expired',
}

export interface ExportsSectionProps {
  store: ExportsStore
  startLabel: string
  /** Shows who asked for each export (an organisation's, which every owner and admin sees). */
  showRequester?: boolean
  /** `data-exports` value, for the tests. */
  name: string
}

export function ExportsSection({ store, startLabel, showRequester = false, name }: ExportsSectionProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const snap = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  const locale = i18n.language || 'en'

  useEffect(() => {
    void store.load()
    return () => store.dispose()
  }, [store])

  const problem = snap.problem && !snap.problem.silent ? snap.problem : null
  return (
    <div className="flex flex-col gap-3" data-exports={name}>
      <div>
        <PrimaryButton onClick={() => void store.start()} disabled={snap.starting} aria-disabled={snap.starting} data-export-start="">
          {snap.starting ? t('web.privacy.export.starting') : startLabel}
        </PrimaryButton>
      </div>
      <div role="status" className="text-label-sm text-foreground/70" data-export-watching={snap.watching ? '' : undefined}>
        {snap.watching ? t('web.privacy.export.preparing') : ''}
      </div>
      {snap.failed && <Notice>{t('web.privacy.export.failed')}</Notice>}
      {problem && (
        <div className="flex flex-col items-start gap-2" data-export-problem={problem.action}>
          <Notice>{t(problem.key, problem.values)}</Notice>
          {problem.action === 'load' && <SecondaryButton onClick={() => void store.load()}>{t('web.notifications.retry')}</SecondaryButton>}
        </div>
      )}
      {snap.status === 'loading' && <p role="status" className="text-label-sm text-foreground/60">{t('web.privacy.export.loading')}</p>}
      {snap.status === 'ready' && (snap.exports.length === 0 ? (
        <p className="text-label-sm text-foreground/70" data-exports-empty="">{t('web.privacy.export.none')}</p>
      ) : (
        // WEB-12: a wide table scrolls inside its own region, which the keyboard reaches
        <div className="relative overflow-x-auto" role="region" aria-labelledby={`${id}-caption`} tabIndex={0}>
          <table className="w-full border-collapse text-left text-label-sm" aria-describedby={`${id}-note`}>
            <caption id={`${id}-caption`} className="pb-2 text-left text-label-sm font-semibold">{t('web.privacy.export.recent')}</caption>
            <thead>
              <tr className="border-b border-border text-foreground/70">
                <th scope="col" className="py-1.5 pr-3 font-medium">{t('web.privacy.export.columnRequested')}</th>
                <th scope="col" className="py-1.5 pr-3 font-medium">{t('web.privacy.export.columnStatus')}</th>
                <th scope="col" className="py-1.5 pr-3 font-medium">{t('web.privacy.export.columnSize')}</th>
                {showRequester && <th scope="col" className="py-1.5 pr-3 font-medium">{t('web.privacy.export.columnRequestedBy')}</th>}
                <th scope="col" className="py-1.5 font-medium"><span className="sr-only">{t('web.privacy.export.columnActions')}</span></th>
              </tr>
            </thead>
            <tbody>
              {snap.exports.map(item => {
                const requested = formatShortDateTime(item.createdAt, locale) ?? item.createdAt
                return (
                  <tr key={item.exportId} className="border-b border-border/60 align-top" data-export-row={item.exportId} data-export-status={item.status}>
                    <td className="py-2 pr-3 whitespace-nowrap">{requested}</td>
                    <td className="py-2 pr-3">{t(STATUS_KEYS[item.status])}</td>
                    <td className="py-2 pr-3 whitespace-nowrap">{item.sizeBytes !== undefined ? formatExportSize(item.sizeBytes, locale) : ''}</td>
                    {showRequester && <td className="py-2 pr-3">{item.requestedByMe ? t('web.privacy.export.byYou') : t('web.privacy.export.bySomeoneElse')}</td>}
                    <td className="py-2 text-right">
                      {downloadable(item) && (
                        <SecondaryButton
                          onClick={() => void store.download(item.exportId)}
                          disabled={snap.downloading !== null}
                          aria-label={t('web.privacy.export.downloadNamed', { date: requested })}
                          data-export-download={item.exportId}
                        >
                          {snap.downloading === item.exportId ? t('web.privacy.export.downloading') : t('web.privacy.export.download')}
                        </SecondaryButton>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <p id={`${id}-note`} className="pt-2 text-label-sm text-foreground/60">{t('web.privacy.export.kept', { days: EXPORT_RETENTION_DAYS })}</p>
        </div>
      ))}
    </div>
  )
}
