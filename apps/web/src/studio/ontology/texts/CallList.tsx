/** The calls of the service, 20 at a time, with the choice of several of them for a round (TOL-3). */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_TOOL_TEXTS_LIMITS as L, STUDIO_TOOL_TEXTS_SHOWN, type StudioToolTextsCall, type StudioToolTextsKey, type StudioToolTextsLook } from '@nexgile/platform-client'
import { LookFor } from '@nexgile/ui/look-for'
import { formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { LoadingRows } from '../../../shell/LoadingState'
import { useTypedSearch } from '../../../shell/use-typed-search'
import { CARD, SECTION_TITLE } from '../../layout'
import { FIELD, Problem } from '../parts'
import type { TextsShown } from '../place'
import { Pill, StatePill } from './parts'
import { keyOf, shownTexts, type TextsSnapshot } from './texts-store'
import { textsProblem } from './words'

export interface CallListProps {
  look: StudioToolTextsLook
  snapshot: Pick<TextsSnapshot, 'list' | 'listError' | 'reading' | 'show' | 'search' | 'at'>
  chosen: ReadonlyMap<string, StudioToolTextsKey>
  /** Null: this person chooses nothing. */
  onChoose: ((calls: readonly StudioToolTextsCall[], isChosen: boolean) => void) | null
  onAskChosen(): void
  onShow(show: TextsShown): void
  onSearch(search: string): void
  onOpen(at: number): void
  onPage(from: number): void
  onRetry(): void
  busy: boolean
}

export function CallList({ look, snapshot: { list, listError, reading, show, search, at }, chosen, onChoose, onAskChosen, onShow, onSearch, onOpen, onPage, onRetry, busy }: CallListProps) {
  const { t } = useTranslation()
  const id = useId()
  const [typed, setTyped] = useTypedSearch(search, onSearch)
  const { round } = look
  const counts: Record<TextsShown, number> = { all: look.calls, weak: look.weak, open: round?.open ?? 0, taken: round?.taken ?? 0, left: round?.left ?? 0 }
  const calls = list?.calls ?? []
  const areAll = calls.length > 0 && calls.every((call) => chosen.has(keyOf(call)))
  return (
    <section aria-labelledby={id} className={CARD} data-texts-list={list?.total ?? 'wait'}>
      <h3 id={id} className={SECTION_TITLE}>{t('studio.map.texts.list.title')}</h3>
      <div role="search" aria-labelledby={id} className="grid min-w-0 gap-2 min-[32rem]:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-show`} className="text-label-sm font-medium">{t('studio.map.texts.list.show')}</label>
          <select id={`${id}-show`} value={show ?? 'all'} onChange={({ target }) => onShow(target.value as TextsShown)} className={`${FIELD} h-9 w-full`} data-texts-show="">
            {STUDIO_TOOL_TEXTS_SHOWN.filter((one) => counts[one] > 0 || one === show || one === 'all').map((one) => <option key={one} value={one}>{t('studio.map.filter.withCount', { name: t(`studio.map.texts.list.of.${one}`), count: counts[one], number: formatNumber(counts[one]) })}</option>)}
          </select>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-search`} className="text-label-sm font-medium">{t('studio.map.filter.search')}</label>
          <LookFor id={`${id}-search`} dir="auto" maxLength={200} value={typed} onLook={setTyped} className={`${FIELD} h-9 w-full`} data-texts-search="" />
        </div>
      </div>
      {listError !== null && <Problem error={listError} problemOf={textsProblem} onRetry={onRetry} reading={reading} />}
      {list === null && listError === null && <LoadingRows label={t('studio.map.texts.loading')} />}
      {list !== null && (
        <>
          <p role="status" className={list.total === 0 ? 'text-label' : 'sr-only'}>{list.total === 0 ? t(search === '' ? 'studio.map.texts.list.nothing' : 'studio.map.texts.list.notFound') : t('studio.map.texts.list.found', { count: list.total, number: formatNumber(list.total) })}</p>
          {onChoose && calls.length > 0 && (
            <div className="flex min-h-9 min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-label-sm">
              <label className="flex items-center gap-2"><input type="checkbox" className="size-4 shrink-0" checked={areAll} onChange={({ target }) => onChoose(calls, target.checked)} data-texts-choose-page="" />{t('studio.map.texts.list.choosePage')}</label>
              {chosen.size > 0 && <SecondaryButton disabled={busy || chosen.size > L.calls} onClick={onAskChosen} data-texts-ask-chosen={chosen.size}>{t('studio.map.texts.askChosen', { count: chosen.size, number: formatNumber(chosen.size) })}</SecondaryButton>}
            </div>
          )}
          <ul role="list" className="flex min-w-0 flex-col" aria-busy={reading || undefined}>
            {calls.map((call, index) => {
              const { name, title } = shownTexts(call)
              const isOpen = list.from + index === at
              return (
                <li key={keyOf(call)} className="flex min-w-0 items-start gap-2 border-t border-border py-1.5 first:border-t-0" data-texts-item={keyOf(call)}>
                  {onChoose && (
                    // The whole edge of the row, so that a finger beside the box does not open the operation
                    <label className="flex shrink-0 justify-center self-stretch pt-2.5 pointer-coarse:min-w-6">
                      <input type="checkbox" className="size-4 shrink-0" checked={chosen.has(keyOf(call))} onChange={({ target }) => onChoose([call], target.checked)} aria-label={t('studio.map.texts.list.choose', { name })} />
                    </label>
                  )}
                  <button
                    type="button" aria-current={isOpen || undefined} onClick={() => onOpen(list.from + index)}
                    className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg px-2 py-1.5 text-start outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent aria-[current=true]:bg-accent-tint"
                  >
                    <span className="min-w-0 flex-1 basis-48 wrap-anywhere">
                      <bdi className="block text-label font-medium">{name}</bdi>
                      <span className="block text-label-sm text-secondary"><bdi dir="ltr" className="font-mono">{call.place}</bdi>{title && title !== name && <> · <bdi>{title}</bdi></>}</span>
                    </span>
                    <span className="flex flex-wrap gap-1.5">{call.state !== null ? <StatePill state={call.state} /> : call.weak.length > 0 && <Pill tone="weak">{t('studio.map.texts.weakOne')}</Pill>}</span>
                  </button>
                </li>
              )
            })}
          </ul>
          {list.total > L.page && (
            <nav aria-labelledby={id} className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-label-sm">
              <SecondaryButton disabled={reading || list.from === 0} onClick={() => onPage(list.from - L.page)} data-texts-page="before">{t('studio.map.texts.list.before')}</SecondaryButton>
              <span className="text-secondary" data-texts-range="">{t('studio.map.texts.list.range', { from: formatNumber(list.from + 1), to: formatNumber(list.from + calls.length), total: formatNumber(list.total) })}</span>
              <SecondaryButton disabled={reading || list.from + L.page >= list.total} onClick={() => onPage(list.from + L.page)} data-texts-page="next">{t('studio.map.texts.list.next')}</SecondaryButton>
            </nav>
          )}
        </>
      )}
    </section>
  )
}
