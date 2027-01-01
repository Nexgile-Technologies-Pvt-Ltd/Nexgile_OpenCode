/**
 * **What a token can set** on Settings, API tokens (CLI-10, docs/cloud/settings-api.md): the areas of the settings that a token with their scopes reads and
 * writes, each with its kinds, and what only a person does on its page, with the reason. Shown while `cloud.settings_api` is on. The list comes from the
 * platform (`settingsApi.kinds`), so that it never says anything else than the API does; its sentences are the ones of the guide, in English in every language,
 * and marked so for whoever has them read aloud.
 */
import { Fragment, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, ChevronRight, ListChecks } from 'lucide-react'
import type { SettingsCatalogue } from '@nexgile/platform-client'
import { formatNumber, startSentence } from '../../format'
import { guidePath } from '../../guides/guides'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { LoadFailed } from '../components/LoadFailed'
import { SettingsCard } from '../components/SettingsCard'
import { SettingsTableSkeleton } from '../components/SettingsLoading'
import { useLoaded } from '../components/use-loaded'
import { titleIn } from '../kept-in-code/model'
import { AREA_KEYS, areasOf, NOT_SHOWN } from './token-settings-model'

const LINK = 'font-medium text-accent underline underline-offset-4'
const CELL = 'px-2 py-2.5 text-start align-top sm:px-3'
/** The last column. On a phone its text stands below the name instead (`Below`), so that the table needs no scrolling sideways. */
const WHY = `${CELL} hidden text-label-sm text-secondary wrap-anywhere sm:table-cell`
const BADGE = 'inline-flex min-h-6 items-center rounded-full px-2.5 text-caption font-medium'

function Says({ can }: { can: boolean }) {
  const { t } = useTranslation()
  return can
    ? <span className={`${BADGE} bg-success-tint text-success`}><Check aria-hidden="true" className="size-3.5" /><span className="sr-only">{t('web.settings.apiTokens.canSet.yes')}</span></span>
    : <span className={`${BADGE} bg-destructive-tint text-destructive`}>{t('web.settings.apiTokens.canSet.no')}</span>
}

const Below = ({ children }: { children: string }) => <span lang="en" className="block pt-1 text-label-sm text-secondary sm:hidden">{children}</span>

export function CanSetTable({ catalogue, personal }: { catalogue: SettingsCatalogue; personal: boolean }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const [open, setOpen] = useState<string | null>(null)
  const [isWhole, setWhole] = useState(false)
  const inSpace = (text: string) => titleIn(text, personal, t('web.settings.keptInCode.yourSpace', { lng: 'en' }))
  const { not } = catalogue
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="min-w-0 overflow-x-auto">
        <table className="w-full text-label" data-can-set="">
          <caption className="sr-only">{t('web.settings.apiTokens.canSet.title')}</caption>
          <thead>
            <tr className="border-b border-border text-label-sm text-secondary">
              <th scope="col" className={`${CELL} font-medium`}>{t('web.settings.apiTokens.canSet.column.area')}</th>
              <th scope="col" className={`${CELL} w-16 font-medium sm:w-24`}>{t('web.settings.apiTokens.canSet.column.read')}</th>
              <th scope="col" className={`${CELL} w-16 font-medium sm:w-24`}>{t('web.settings.apiTokens.canSet.column.write')}</th>
              <th scope="col" className={WHY}><span className="sr-only">{t('web.settings.apiTokens.canSet.column.why')}</span></th>
            </tr>
          </thead>
          <tbody>
            {areasOf(catalogue).map(({ area, kinds }) => (
              <Fragment key={area}>
                <tr className="border-b border-border" data-can-set-area={area}>
                  <th scope="row" className={`${CELL} font-normal`}>
                    <button type="button" className="flex items-start gap-1.5 rounded-sm text-start hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus pointer-coarse:min-h-11" aria-expanded={open === area} aria-controls={open === area ? `${id}-${area}` : undefined} onClick={() => setOpen(open === area ? null : area)}>
                      <ChevronRight aria-hidden="true" className={`mt-0.5 size-4 shrink-0 text-tertiary motion-safe:transition-transform ${open === area ? 'rotate-90' : 'rtl:rotate-180'}`} />
                      {t(AREA_KEYS[area])}
                    </button>
                  </th>
                  <td className={CELL}>{area === 'secrets' ? t('web.settings.apiTokens.canSet.namesOnly') : <Says can />}</td>
                  <td className={CELL}><Says can={kinds.some(({ may }) => may.length > 0)} /></td>
                  <td className={WHY}>{t('web.settings.apiTokens.canSet.kinds', { count: kinds.length, number: formatNumber(kinds.length, { locale }) })}</td>
                </tr>
                {open === area && (
                  <tr className="border-b border-border bg-sunken" id={`${id}-${area}`}>
                    <td colSpan={4} className="px-3 py-3">
                      <ul className="flex flex-col gap-2 ps-5" data-can-set-kinds={kinds.length}>
                        {kinds.map(({ kind, title, why, isOn, scopes }) => (
                          <li key={kind} className="flex min-w-0 flex-col gap-0.5 text-label-sm">
                            <span lang="en" className="wrap-anywhere">{inSpace(title)} <code dir="ltr" className="font-mono text-caption text-secondary">{kind}</code></span>
                            {why && <span lang="en" className="text-secondary wrap-anywhere">{startSentence(inSpace(why), 'en')}.</span>}
                            {scopes.protected && <span className="text-secondary">{t('web.settings.apiTokens.canSet.protected')} <code dir="ltr" className="font-mono text-caption">{scopes.protected}</code></span>}
                            {!isOn && <span className="text-secondary">{t('web.settings.apiTokens.canSet.off')}</span>}
                          </li>
                        ))}
                      </ul>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
            {(isWhole ? not : not.slice(0, NOT_SHOWN)).map(({ name, why, readAs }) => (
              <tr key={name} className="border-b border-border last:border-b-0" data-can-set-not="">
                <th scope="row" lang="en" className={`${CELL} font-normal wrap-anywhere`}>{inSpace(name)}<Below>{`${startSentence(inSpace(why), 'en')}.`}</Below></th>
                <td className={CELL}><Says can={readAs !== null} /></td>
                <td className={CELL}><Says can={false} /></td>
                <td lang="en" className={WHY}>{startSentence(inSpace(why), 'en')}.</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {not.length > NOT_SHOWN && (
        <button type="button" aria-expanded={isWhole} onClick={() => setWhole(!isWhole)} className={`${LINK} self-start rounded-sm text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus pointer-coarse:min-h-11`} data-can-set-all="">
          {isWhole ? t('web.settings.keptInCode.fewer') : t('web.settings.apiTokens.canSet.allNot', { count: not.length, number: formatNumber(not.length, { locale }) })}
        </button>
      )}
    </div>
  )
}

export function WhatATokenCanSet() {
  const { t } = useTranslation()
  const { orgId, personal } = useCurrentOrg()
  const { state, reload } = useLoaded(`can-set:${orgId}`, () => platform.call('settingsApi.kinds', { params: { orgId } }))
  return (
    <SettingsCard
      id="settings-token-can-set"
      icon={ListChecks}
      title={t('web.settings.apiTokens.canSet.title')}
      subtitle={
        <p className="max-w-prose">
          {t('web.settings.apiTokens.canSet.intro')}{' '}
          <a href={guidePath('settings-api')} target="_blank" rel="noreferrer noopener" className={LINK}>{t('web.settings.apiTokens.canSet.guide')}</a>
        </p>
      }
    >
      {state.status === 'loading' && <SettingsTableSkeleton />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} />}
      {state.status === 'ready' && <CanSetTable catalogue={state.data} personal={personal} />}
    </SettingsCard>
  )
}
