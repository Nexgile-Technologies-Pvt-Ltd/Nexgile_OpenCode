/**
 * "Export data" and the recent exports (OPS-07 step 5), on the account's Data and privacy tab and the organisation's
 * Data page (`exports.ts` has the rules). The table lists when each export was asked for, its state, its size and, on
 * the organisation's page, who asked; a ready export the person asked for has Download, which opens a fresh link.
 */
import { LoadingRows } from '../shell/LoadingState'
import { LINK } from '../cloud/looks'
import { guidePath } from '../guides/guides'
import { useEffect, useId, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Archive, CalendarClock, Clock3, Database, Download, History, LoaderCircle, ShieldCheck } from 'lucide-react'
import { EXPORT_RETENTION_DAYS, ORG_EXPORTS_PER_DAY, PERSONAL_EXPORTS_PER_DAY, type DataExport } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { SettingsCard } from '../settings/components/SettingsCard'
import { formatShortDateTime } from '../settings/format'
import { useEverySpaceWording } from '../shell/space-wording'
import { downloadable, formatExportSize, type ExportsStore } from './exports'

const STATUS_KEYS: Readonly<Record<DataExport['status'], string>> = {
  queued: 'web.privacy.export.status.queued',
  running: 'web.privacy.export.status.running',
  ready: 'web.privacy.export.status.ready',
  failed: 'web.privacy.export.status.failed',
  expired: 'web.privacy.export.status.expired',
}

const STATUS_STYLES: Record<DataExport['status'], string> = {
  queued: 'bg-info-tint text-info',
  running: 'bg-accent-tint text-accent',
  ready: 'bg-success-tint text-success',
  failed: 'bg-destructive-tint text-destructive',
  expired: 'bg-fill-selected text-secondary',
}

function PersonalExportCard({ action, history }: { action: ReactNode; history: ReactNode }) {
  const { t } = useTranslation()
  const every = useEverySpaceWording()
  return (
    <SettingsCard id="account-privacy-export" title={t('web.privacy.export.title')} icon={Download} accent action={action} footer={history}>
      <p className="text-label-sm text-secondary">
        {t('web.privacy.export.description', { ...every, max: PERSONAL_EXPORTS_PER_DAY, days: EXPORT_RETENTION_DAYS })}
      </p>
    </SettingsCard>
  )
}

function OrgExportHeader({ action }: { action: ReactNode }) {
  const { t } = useTranslation()
  return (
    <SettingsCard
      id="settings-data-export"
      title={t('web.privacy.org.exportTitle')}
      icon={Database}
      accent
      action={action}
      footer={
        <ul className="flex flex-wrap gap-x-6 gap-y-2 text-label-sm text-secondary">
          <li className="flex items-center gap-2">
            <CalendarClock aria-hidden="true" className="size-4 shrink-0 text-tertiary" />
            {t('web.privacy.org.limit', { max: ORG_EXPORTS_PER_DAY })}
          </li>
          <li className="flex items-center gap-2">
            <Clock3 aria-hidden="true" className="size-4 shrink-0 text-tertiary" />
            {t('web.privacy.org.retention', { days: EXPORT_RETENTION_DAYS })}
          </li>
          <li className="flex items-center gap-2">
            <ShieldCheck aria-hidden="true" className="size-4 shrink-0 text-tertiary" />
            {t('web.privacy.org.exclusions')}
          </li>
        </ul>
      }
    >
      <p className="text-label-sm text-tertiary">{t('web.privacy.org.exportDescription')}</p>
      <p className="mt-2 text-label-sm text-tertiary" data-export-left-out="">
        {t('web.privacy.org.leftOut')}
      </p>
      <p className="mt-2 text-label-sm">
        <a href={guidePath('leaving')} target="_blank" rel="noreferrer noopener" className={LINK} data-export-guide="">{t('web.privacy.org.guide')}</a>
      </p>
    </SettingsCard>
  )
}

export interface ExportsSectionProps {
  store: ExportsStore
  startLabel: string
  name: 'personal' | 'org'
}

export function ExportsSection({ store, startLabel, name }: ExportsSectionProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const snap = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  const locale = i18n.language || 'en'

  useEffect(() => {
    void store.load()
    return () => store.dispose()
  }, [store])

  const problem = snap.problem && !snap.problem.silent ? snap.problem : null
  const org = name === 'org'
  const start = (
    <PrimaryButton className="min-h-9 gap-2 max-sm:w-full" onClick={() => void store.start()} disabled={snap.starting} aria-disabled={snap.starting} data-export-start="">
      {org && (snap.starting ? <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" /> : <Download aria-hidden="true" className="size-4" />)}
      {snap.starting ? t('web.privacy.export.starting') : startLabel}
    </PrimaryButton>
  )
  const history = (
    <div className="flex min-w-0 flex-col gap-3">
      <div role="status" className="text-label-sm text-secondary empty:hidden" data-export-watching={snap.watching ? '' : undefined}>
        {snap.watching ? t('web.privacy.export.preparing') : ''}
      </div>
      {snap.failed && <Notice>{t('web.privacy.export.failed')}</Notice>}
      {problem && (
        <div className="flex flex-col items-start gap-2" data-export-problem={problem.action}>
          <Notice>{t(problem.key, problem.values)}</Notice>
          {problem.action === 'load' && <SecondaryButton onClick={() => void store.load()}>{t('web.notifications.retry')}</SecondaryButton>}
        </div>
      )}
      {snap.status === 'loading' && <LoadingRows label={t('web.privacy.export.loading')} />}
      {snap.status === 'ready' && (snap.exports.length === 0 ? (
        org ? (
          <div className="flex flex-col items-center gap-1.5 rounded-md border border-dashed border-strong bg-sunken px-4 py-8 text-center">
            <Archive aria-hidden="true" className="mb-1 size-7 text-tertiary" strokeWidth={1.5} />
            <p className="text-label font-medium" data-exports-empty="">{t('web.privacy.export.none')}</p>
            <p className="text-label-sm text-tertiary">{t('web.privacy.org.emptyHint')}</p>
          </div>
        ) : <p className="text-label-sm text-foreground/70" data-exports-empty="">{t('web.privacy.export.none')}</p>
      ) : (
        // The organisation's card already provides the named region. Keep the table keyboard-scrollable.
        <div className="relative overflow-x-auto" role={org ? 'group' : 'region'} aria-labelledby={`${id}-caption`} tabIndex={0}>
          <table className="w-full border-collapse text-left text-label-sm" aria-describedby={`${id}-note`}>
            <caption id={`${id}-caption`} className={org ? 'sr-only' : 'pb-2 text-left text-label-sm font-semibold'}>{t('web.privacy.export.recent')}</caption>
            <thead className={org ? 'bg-sunken max-lg:sr-only [&_th]:px-3 [&_th]:py-2.5' : 'max-sm:sr-only'}>
              <tr className="border-b border-border text-foreground/70">
                <th scope="col" className="py-1.5 pr-3 font-medium">{t('web.privacy.export.columnRequested')}</th>
                <th scope="col" className="py-1.5 pr-3 font-medium">{t('web.privacy.export.columnStatus')}</th>
                <th scope="col" className="py-1.5 pr-3 font-medium">{t('web.privacy.export.columnSize')}</th>
                {org && <th scope="col" className="py-1.5 pr-3 font-medium">{t('web.privacy.export.columnRequestedBy')}</th>}
                <th scope="col" className="py-1.5 font-medium"><span className="sr-only">{t('web.privacy.export.columnActions')}</span></th>
              </tr>
            </thead>
            <tbody>
              {snap.exports.map(item => {
                const requested = formatShortDateTime(item.createdAt, locale) ?? item.createdAt
                return (
                  <tr
                    key={item.exportId}
                    className={`border-b border-border/60 ${org ? 'align-middle max-lg:grid max-lg:grid-cols-[minmax(0,1fr)_auto] max-lg:items-center max-lg:py-3 max-lg:[&_td]:py-1 lg:[&_td]:px-3 lg:[&_td]:py-3' : 'align-top max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto_auto]'}`}
                    data-export-row={item.exportId}
                    data-export-status={item.status}
                  >
                    <td className={org ? 'pr-2 lg:whitespace-nowrap' : 'py-2 pr-3 whitespace-nowrap'}>{requested}</td>
                    <td className={org ? 'max-lg:text-right' : 'py-2 pr-3'}>
                      {org ? (
                        <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-caption font-medium ${STATUS_STYLES[item.status]}`}>
                          <span className="size-1.5 rounded-full bg-current" />
                          {t(STATUS_KEYS[item.status])}
                        </span>
                      ) : t(STATUS_KEYS[item.status])}
                    </td>
                    <td className={org ? 'whitespace-nowrap text-tertiary max-lg:order-1 max-lg:text-right' : 'py-2 pr-3 whitespace-nowrap'}>{item.sizeBytes !== undefined ? formatExportSize(item.sizeBytes, locale) : ''}</td>
                    {org && <td className="text-secondary">{item.requestedByMe ? t('web.privacy.export.byYou') : t('web.privacy.export.bySomeoneElse')}</td>}
                    <td className={org ? 'text-right max-lg:order-2 max-lg:col-span-full max-lg:empty:hidden' : 'py-2 text-right max-sm:col-span-full max-sm:pt-0 max-sm:empty:hidden max-sm:[&>button]:w-full'}>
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
          <p id={`${id}-note`} className="pt-2 text-label-sm text-foreground/65">{t('web.privacy.export.kept', { days: EXPORT_RETENTION_DAYS })}</p>
        </div>
      ))}
    </div>
  )
  return (
    <div className="flex min-w-0 flex-col gap-6" data-exports={name}>
      {org ? (
        <>
          <OrgExportHeader action={start} />
          <SettingsCard id="settings-data-history" title={t('web.privacy.export.recent')} icon={History}>
            {history}
          </SettingsCard>
        </>
      ) : <PersonalExportCard action={start} history={history} />}
    </div>
  )
}
