/**
 * PAS-2: the feature of an item. A press opens the list of the project's features, and a press on the right one corrects it: two presses. The
 * list is made only while it is open: a page of a thousand items does not carry the names of all features a thousand times.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PastWorkItem } from '@nexgile/platform-client'
import { focusSoon, isFocusLost } from '@nexgile/ui/focus-soon'
import { shortName } from '../../../shell/display'
import { SPECS_FILTER_SELECT } from '../../components/specs-styles'
import type { FeatureChoice, PastFeatures } from './use-past-work'

const CHIP = 'inline-flex min-h-6 max-w-full items-center truncate rounded-md border px-1.5 text-label-sm font-medium'
const NONE = 'none'

export type FeatureTo = { id: string } | { name: string } | null

/** Those that are there to choose. */
const listOf = (features: PastFeatures): readonly FeatureChoice[] => (features === null || features === 'notRead' ? [] : features)

/** The names of all features, the ones inside another one moved in, and the choice of none. */
export function FeatureOptions({ features, now }: { features: PastFeatures; now: PastWorkItem['feature'] }) {
  const { t } = useTranslation()
  const isListed = now?.id != null && listOf(features).some((f) => f.id === now.id)
  return (
    <>
      <option value={NONE}>{t('specs.pastWork.feature.none')}</option>
      {now && !isListed && <option value="now">{now.name}</option>}
      {(features === null || features === 'notRead') && <option disabled value="wait">{t(features === null ? 'specs.pastWork.feature.loading' : 'specs.project.notRead.features')}</option>}
      {listOf(features).map((f) => <option key={f.id} value={f.id}>{'\u2003'.repeat(f.level - 1)}{f.title}</option>)}
    </>
  )
}
export const featureValue = (now: PastWorkItem['feature'], features: PastFeatures): string => (now === null ? NONE : now.id !== null && listOf(features).some((f) => f.id === now.id) ? now.id : 'now')

export function FeatureCell({ item, canChange, features, onAsk, onChoose }: { item: PastWorkItem; canChange: boolean; features: PastFeatures; onAsk(): void; onChoose(feature: FeatureTo): Promise<void> }) {
  const { t } = useTranslation()
  const [isOpen, setIsOpen] = useState(false)
  const [isBusy, setIsBusy] = useState(false)
  const select = useRef<HTMLSelectElement>(null)
  const { feature } = item
  useEffect(() => {
    if (!isOpen) return
    select.current?.focus({ preventScroll: true })
    try {
      select.current?.showPicker?.()
    } catch {
      // Without a press of the person's own the list stays closed: the keys open it
    }
  }, [isOpen])
  /** Closed by a choice or by Escape: the focus goes on to the name of the row that the list was in. */
  const close = () => {
    const row = select.current?.closest('[data-row]')
    setIsOpen(false)
    focusSoon(() => (isFocusLost() ? (row?.querySelector<HTMLElement>('[data-row-stop="name"]') ?? null) : null), { preventScroll: true })
  }
  const name = feature ? shortName(feature.name, 80) : t('specs.pastWork.feature.none')
  // a feature that the project has, a name without one, or none
  const look = feature === null ? 'border-dashed border-border text-muted-foreground' : feature.id === null ? 'border-dashed border-border text-foreground' : 'border-transparent bg-accent-tint text-accent'
  const title = feature?.retired ? t('specs.pastWork.feature.retired', { feature: feature.name }) : feature && feature.id === null ? t('specs.pastWork.feature.onlyName', { feature: feature.name }) : (feature?.name ?? undefined)
  if (!canChange) return <span className={`${CHIP} ${look}`} title={title} data-past-feature={feature?.id ?? ''}><bdi className="truncate">{name}</bdi></span>
  if (!isOpen) {
    return (
      <button
        type="button"
        tabIndex={-1}
        disabled={isBusy}
        aria-label={t('specs.pastWork.feature.changeOf', { feature: name, item: item.title })}
        title={title}
        className={`${CHIP} ${look} relative z-[1] cursor-pointer hover:border-accent disabled:opacity-60 pointer-coarse:min-h-9`}
        // the names are asked for on the way to the press
        onPointerEnter={onAsk}
        onClick={() => {
          onAsk()
          setIsOpen(true)
        }}
        data-past-feature={feature?.id ?? ''}
      >
        <bdi className="truncate">{name}</bdi>
      </button>
    )
  }
  return (
    <select
      ref={select}
      className={`${SPECS_FILTER_SELECT} relative z-[1] max-w-48`}
      aria-label={t('specs.pastWork.feature.changeOf', { feature: name, item: item.title })}
      value={featureValue(feature, features)}
      // the names of an open list have the focus themselves in some browsers
      onBlur={(event) => !event.currentTarget.contains(event.relatedTarget) && setIsOpen(false)}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Escape') close()
      }}
      onChange={(event) => {
        const { value } = event.target
        close()
        if (value === 'now' || value === 'wait') return
        setIsBusy(true)
        void onChoose(value === NONE ? null : { id: value }).then(() => setIsBusy(false))
      }}
      data-past-feature-select={item.id}
    >
      <FeatureOptions features={features} now={feature} />
    </select>
  )
}
