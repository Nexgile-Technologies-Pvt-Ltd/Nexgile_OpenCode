/** The third step of "Bring in a model that you have" (DRF-4): the drafts are in the map, and each number can be worked out in its source. What it comes to is on this page alone. */
import { Check, CircleDashed, TriangleAlert } from 'lucide-react'
import { useId, useMemo, type Ref } from 'react'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioMapDrafted } from '@nexgile/platform-client'
import { useMoreLines } from '@nexgile/ui/page-search'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { MoreButton } from '../../studio/changes/parts'
import { Drafted } from '../../studio/ontology/FilePage'
import type { MapKey } from '../../studio/ontology/map-entry'
import { useMapText } from '../../studio/ontology/map-text'
import { LINK, Problem } from '../../studio/ontology/parts'
import type { ModelSnapshot, ModelStore, Tried } from './model-store'
import { modelProblem, notTriedWords } from './model-words'

const ROWS = 50
const SECONDARY_LINK = 'inline-flex min-h-9 items-center rounded-lg border border-border bg-background px-3 text-label font-medium hover:bg-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11'
/** A source that could not be asked at that moment can be asked later. */
const CAN_COME: ReadonlySet<Tried['why']> = new Set(['not_ready', 'limit', 'failed', 'not_connected', 'runtime', 'no_table'])

export interface TriedStepProps {
  store: ModelStore
  snapshot: ModelSnapshot
  /** What each number is called, by its id in the map. */
  heading: Ref<HTMLHeadingElement>
  hrefOf(key: MapKey): string
  /** The drafts in the list. */
  lookHref: string
  onAnother(): void
}

/** The value as the source gives it, which can have more digits than a number of JavaScript: then it stays as it is. */
export function valueWords(value: string, unit: string | null): string {
  const number = Number(value)
  const said = /^-?\d{1,15}(?:\.\d{1,6})?$/.test(value) && Number.isFinite(number) ? formatNumber(number) : value
  return unit === null ? said : `${said} ${unit}`
}

export function TriedStep({ store, snapshot, heading, hrefOf, lookHref, onAnother }: TriedStepProps) {
  const t = useMapText()
  const id = useId()
  const { name, report, tried, isTrying, tryError } = snapshot
  const [rows, setRows] = useMoreLines(ROWS)
  const numbers = report?.numbers ?? []
  const again = useMemo(() => [...tried.values()].flatMap((one) => (one.why !== null && CAN_COME.has(one.why) ? [one.id] : [])), [tried])
  if (!report) return null
  const works = [...tried.values()].filter(({ why }) => why === null).length
  const left = numbers.length - tried.size
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-5" data-model-step="3">
      <div className="flex min-w-0 flex-col gap-3">
        <h3 id={`${id}-title`} ref={heading} tabIndex={-1} className="text-label-lg font-semibold outline-none wrap-anywhere">{t('companyMap.model.done.title', { name: written(name.trim()) })}</h3>
        <Drafted said={report.drafted as unknown as StudioMapDrafted} />
        {report.undecided > 0 && <p data-model-undecided={report.undecided}>{t('companyMap.model.waits', { count: report.undecided, number: formatNumber(report.undecided) })}</p>}
      </div>
      {numbers.length > 0 && (
        <section aria-labelledby={`${id}-try`} className="flex min-w-0 flex-col gap-3" data-model-tried={tried.size} data-model-works={works}>
          <h4 id={`${id}-try`} className="text-label-lg font-semibold">{t('companyMap.model.try.title')}</h4>
          <p className="text-secondary">{t('companyMap.model.try.about')}</p>
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            {isTrying
              ? <SecondaryButton onClick={() => store.stop()} data-model-stop="">{t('companyMap.model.try.stop')}</SecondaryButton>
              : left > 0
                ? <PrimaryButton onClick={() => void store.tryAll()} data-model-try={left}>{tried.size === 0 ? t('companyMap.model.try.do', { count: left, number: formatNumber(left) }) : t('companyMap.model.try.goOn')}</PrimaryButton>
                : again.length > 0 && <SecondaryButton onClick={() => void store.tryAgain(again)} data-model-again={again.length}>{t('companyMap.model.try.again', { count: again.length, number: formatNumber(again.length) })}</SecondaryButton>}
            {(isTrying || tried.size > 0) && (
              <div className="flex min-w-40 flex-1 flex-col gap-1">
                <div className="h-1.5 w-full max-w-md overflow-hidden rounded-full bg-border" role="progressbar" aria-label={t('companyMap.model.try.title')} aria-valuemin={0} aria-valuemax={numbers.length} aria-valuenow={tried.size}><div className="h-full rounded-full bg-accent transition-[width] motion-reduce:transition-none" style={{ width: `${Math.round((tried.size / numbers.length) * 100)}%` }} /></div>
                <p role="status" className="text-label-sm text-secondary">{t('companyMap.model.try.progress', { done: formatNumber(tried.size), all: formatNumber(numbers.length), works: formatNumber(works) })}</p>
              </div>
            )}
          </div>
          <Problem error={tryError} problemOf={modelProblem} />
          <ul role="list" className="min-w-0">
            {numbers.slice(0, rows).map((one) => <Line key={one.id} id={one.id} title={one.title} tried={tried.get(one.id) ?? null} href={hrefOf({ kind: 'number', id: one.id })} />)}
          </ul>
          {numbers.length > rows && <MoreButton reading={false} onMore={() => setRows(rows + 4 * ROWS)} className="self-start" data-model-tried-more="">{t('companyMap.model.showMore', { count: numbers.length - rows, number: formatNumber(numbers.length - rows) })}</MoreButton>}
        </section>
      )}
      <footer className="flex min-w-0 flex-wrap items-center gap-2 border-t border-border pt-4">
        <ShellLink href={lookHref} className={SECONDARY_LINK} data-model-look="">{t('companyMap.model.done.look')}</ShellLink>
        <SecondaryButton onClick={onAnother} data-model-another="">{t('companyMap.model.done.another')}</SecondaryButton>
      </footer>
    </section>
  )
}

function Line({ id, title, tried, href }: { id: string; title: string; tried: Tried | null; href: string }) {
  const t = useMapText()
  const Icon = tried === null ? CircleDashed : tried.why === null ? Check : TriangleAlert
  return (
    <li className="grid min-w-0 gap-x-4 gap-y-0.5 border-t border-border py-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]" data-model-number={id} data-tried={tried === null ? 'no' : tried.why ?? 'works'}>
      <ShellLink href={href} className={`${LINK} min-w-0 wrap-anywhere`}><bdi>{written(tried?.title ?? title)}</bdi></ShellLink>
      <span className="flex min-w-0 items-start gap-2">
        <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${tried === null ? 'text-secondary' : tried.why === null ? 'text-success' : 'text-info'}`} />
        <span className="min-w-0 wrap-anywhere">
          {tried === null ? <span className="text-secondary">{t('companyMap.model.try.notYet')}</span>
            : tried.why !== null ? t('companyMap.model.try.cannot', { why: notTriedWords(t, tried.why) })
            : tried.value === null ? t('companyMap.model.try.hidden')
            : <><span className="sr-only">{t('companyMap.model.try.works')}: </span><strong className="font-semibold tabular-nums" data-model-value="">{valueWords(tried.value, tried.unit)}</strong></>}
          {tried?.ownRows && <span className="block text-label-sm text-secondary">{t('companyMap.model.try.ownRows')}</span>}
          {tried?.note != null && <span dir="auto" className="block text-label-sm text-secondary">{written(tried.note)}</span>}
        </span>
      </span>
    </li>
  )
}
