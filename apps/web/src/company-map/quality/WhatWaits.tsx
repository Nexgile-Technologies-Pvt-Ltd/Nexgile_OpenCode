/** Something new in the company map does not count yet (PRV-2): what it is, what answers come out of until then, and for whoever may approve the way to let it count all the same. */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert, Hourglass } from 'lucide-react'
import type { CompanyMapVersionMark, MapGate } from '@nexgile/platform-client'
import { Ask } from '../../cloud/data/kept-parts'
import { LINK } from '../../cloud/looks'
import { formatDateTime, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { mapPath } from '../paths'
import { gateProblem } from './problem'

type Say = ReturnType<typeof useTranslation>['t']
export const versionWords = ({ number, at }: CompanyMapVersionMark, t: Say): string => (number === null ? t('companyMap.quality.versionOf', { time: formatDateTime(at) }) : t('companyMap.quality.version', { number: formatNumber(number) }))

/** One sentence says what waits, one what answers until then, and one what somebody can do. */
export function waitWords({ state, version, model, counts, worse, hidesWorse, mayLetCount }: MapGate, isMeasured: boolean, t: Say): string[] {
  const what = version === null ? 'model' : model === null ? 'version' : 'both'
  const names = { version: version === null ? '' : versionWords(version, t), model: model ?? '' }
  const isWorse = state === 'worse'
  const first = !isWorse ? t(`companyMap.quality.gate.${isMeasured ? 'going' : 'waits'}.${what}`, names)
    : worse === 0 ? t(`companyMap.quality.gate.hidden.${what}`, names) : t(`companyMap.quality.gate.worse.${what}`, { ...names, count: worse, number: formatNumber(worse) })
  return [
    first, ...(isWorse && worse > 0 && hidesWorse ? [t('companyMap.quality.gate.alsoHidden')] : []),
    ...(version === null ? [] : [counts.version === null ? t('companyMap.quality.gate.until.none') : t('companyMap.quality.gate.until.version', { version: versionWords(counts.version, t) })]),
    ...(model === null || counts.model === null ? [] : [t('companyMap.quality.gate.until.model', { model: counts.model })]),
    ...(isWorse ? [t(`companyMap.quality.gate.then.${mayLetCount ? 'decide' : 'others'}`)] : []),
  ]
}

export function WhatWaits({ gate, isMeasured, slug, isShown, onShow, onLet }: { gate: MapGate; isMeasured: boolean; slug: string; isShown: boolean; onShow(): void; onLet(gate: MapGate): Promise<void> }) {
  const { t } = useTranslation()
  const id = useId()
  const isWorse = gate.state === 'worse'
  const { version, counts, mayLetCount } = gate
  /** What stood there when the window was opened: what somebody says yes to does not change below it. */
  const [asked, setAsked] = useState<MapGate | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const [first, ...others] = waitWords(gate, isMeasured, t)
  const Sign = isWorse ? CircleAlert : Hourglass
  const way = isWorse ? 'anyway' : 'now'
  return (
    <section aria-labelledby={id} role={isWorse ? 'alert' : 'status'} className={`flex min-w-0 gap-3 rounded-xl border p-4 sm:px-5 ${isWorse ? 'border-destructive/40 bg-destructive-tint' : 'border-border bg-info-tint'}`} data-what-waits={gate.state}>
      <Sign aria-hidden="true" className={`mt-0.5 size-5 shrink-0 ${isWorse ? 'text-destructive' : 'text-info'}`} />
      <div className="flex min-w-0 flex-col gap-2">
        <p id={id} className="text-label font-semibold wrap-anywhere">{first}</p>
        <p className="text-label wrap-anywhere">{others.join(' ')}</p>
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 empty:hidden">
          {isWorse && gate.worse > 0 && !isShown && <SecondaryButton className="max-sm:min-h-11" onClick={onShow} data-show-worse="">{t('companyMap.quality.gate.see', { count: gate.worse })}</SecondaryButton>}
          {mayLetCount && <SecondaryButton ref={button} aria-haspopup="dialog" className="max-sm:min-h-11" onClick={() => setAsked(gate)} data-let-count="">{t(`companyMap.quality.gate.let.${way}`)}</SecondaryButton>}
          {version && <ShellLink href={mapPath(slug, 'versions', String(new URLSearchParams({ ...(counts.version && { from: counts.version.at }), to: version.at })))} className={`${LINK} text-label`} data-what-changed="">{t('companyMap.quality.gate.changes')}</ShellLink>}
        </div>
      </div>
      {asked && (
        <Ask
          name="map-let-count" title={t(`companyMap.quality.gate.dialog.${asked.state}.title`)} about={t(`companyMap.quality.gate.dialog.${asked.state}.about`)} button={t('companyMap.quality.gate.dialog.button')}
          act={async () => { await onLet(asked); setAsked(null) }} problemOf={gateProblem} onClose={() => { setAsked(null); button.current?.focus() }}
        />
      )}
    </section>
  )
}
