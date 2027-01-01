/**
 * The numbers that a draft found where the company counts today (DRF-2): how each is counted, in which view or answer, and what came out when it was held against that place. What is not proposed
 * is folded, each with its reason.
 */
import { ChevronRight } from 'lucide-react'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CompanyMapDraftNumber, CompanyMapDraftRun } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { keptPagesPath } from '../../../cloud/data/kept-path'
import { formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { ShellLink } from '../../../shell/ShellLink'
import { CARD, SECTION_TITLE } from '../../../studio/layout'
import { LINK } from '../../../studio/ontology/parts'
import { CHIP } from '../../Chips'
import { usePaperHref } from '../../paper'
import { mapPath } from '../../paths'
import { useSourceName } from '../../sources'
import { daysWords, howWords, leftNumbers, placeWords, reasonWords, shownNumbers, triedWords } from './number-words'
import { TONES } from './tones'

/** So many are seen at once. */
const SHOWN = 6
const COLUMNS = 'min-[46rem]:grid min-[46rem]:grid-cols-[minmax(0,1.1fr)_minmax(0,2fr)_minmax(0,1.5fr)_minmax(0,1.6fr)] min-[46rem]:gap-x-4'

/** `onAnswer`: goes to the question about this number. */
export function Numbers({ run, slug, orgId, onAnswer }: { run: CompanyMapDraftRun; slug: string; orgId: string; onAnswer: ((id: string) => void) | null }) {
  const { t } = useTranslation()
  const id = useId()
  const [isWhole, setWhole] = useState(false)
  const all = shownNumbers(run)
  const left = leftNumbers(run)
  if (run.numbers.length === 0) return null
  const shown = isWhole ? all : all.slice(0, SHOWN)
  const heads = ['number', 'how', 'place', 'tried'] as const
  return (
    <section aria-labelledby={id} className={CARD} data-numbers={all.length}>
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id={id} className={SECTION_TITLE}>{t('companyMap.agent.numbers.title')}</h2>
        {all.length > 0 && <p className="text-label-sm text-secondary tabular-nums">{t('companyMap.agent.numbers.of', { shown: formatNumber(shown.length), all: formatNumber(all.length) })}</p>}
      </div>
      {all.length === 0 ? <p className="text-label-sm text-secondary">{t('companyMap.agent.numbers.none')}</p> : (
        <div className="flex min-w-0 flex-col">
          <div aria-hidden="true" className={`hidden border-b border-border pb-2 text-label-sm text-secondary ${COLUMNS}`}>{heads.map((head) => <span key={head}>{t(`companyMap.agent.numbers.head.${head}`)}</span>)}</div>
          <ul role="list" className="flex min-w-0 flex-col">{shown.map((number) => <Row key={number.id} number={number} all={all} slug={slug} orgId={orgId} run={run} onAnswer={onAnswer} />)}</ul>
        </div>
      )}
      {all.length > SHOWN && <button type="button" aria-expanded={isWhole} onClick={() => setWhole(!isWhole)} className={`${LINK} w-fit rounded-sm text-label-sm pointer-coarse:min-h-11`} data-numbers-more="">{isWhole ? t('companyMap.agent.group.fewer') : t('companyMap.agent.group.more', { count: all.length - SHOWN, number: formatNumber(all.length - SHOWN) })}</button>}
      {left.length > 0 && <LeftNumbers numbers={left} slug={slug} orgId={orgId} />}
    </section>
  )
}

function Row({ number, all, slug, orgId, run, onAnswer }: { number: CompanyMapDraftNumber; all: readonly CompanyMapDraftNumber[]; slug: string; orgId: string; run: CompanyMapDraftRun; onAnswer: ((id: string) => void) | null }) {
  const { t } = useTranslation()
  const how = howWords(t, number)
  const asked = number.state === 'asks' ? run.questions.find((question) => question.answer === null && question.numbers.includes(number.id)) : undefined
  const tried = triedWords(t, number, all, asked)
  const reason = reasonWords(t, number)
  const days = daysWords(number)
  return (
    <li className={`flex min-w-0 flex-col gap-1 border-b border-border py-3 text-label-sm last:border-b-0 ${COLUMNS}`} data-number={number.id} data-number-state={number.state}>
      <p className="min-w-0 text-label font-semibold wrap-anywhere">
        {number.entry === null ? <bdi>{written(number.title)}</bdi> : <ShellLink href={mapPath(slug, 'entries', String(new URLSearchParams({ entry: `number/${number.entry.id}` })))} className={LINK}><bdi>{written(number.title)}</bdi></ShellLink>}
      </p>
      <p className="min-w-0"><Head of="how" />{how === null ? <span className="text-secondary">{reason}</span> : <bdi className="font-mono wrap-anywhere">{how}</bdi>}</p>
      <div className="min-w-0"><Head of="place" /><Places number={number} slug={slug} orgId={orgId} /></div>
      <div className="flex min-w-0 flex-col items-start gap-1">
        {tried && <span className={`${CHIP} ${TONES[tried.tone]} h-auto min-h-6 !whitespace-normal wrap-anywhere`} data-tried={tried.tone}>{tried.text}</span>}
        {days !== null && tried !== null && <span className="text-secondary">{days}</span>}
        {reason !== null && how !== null && <span className="text-secondary wrap-anywhere" data-number-why="">{reason}</span>}
        {asked && onAnswer && <SecondaryButton onClick={() => onAnswer(asked.id)} className="min-h-8 text-label-sm pointer-coarse:min-h-11" data-number-answer="" aria-label={t(asked.asks === 'limit' ? 'companyMap.agent.numbers.answerAbout' : 'companyMap.agent.numbers.answerFor', { name: written(number.title) })}>{t('companyMap.agent.numbers.answer')}</SecondaryButton>}
      </div>
    </li>
  )
}
/** On a narrow screen the heads of the columns are not there. */
function Head({ of }: { of: 'how' | 'place' }) { const { t } = useTranslation(); return <span className="me-1 text-secondary min-[46rem]:sr-only">{t(`companyMap.agent.numbers.head.${of}`)}:</span> }

function Places({ number: { places, source }, slug, orgId }: { number: CompanyMapDraftNumber; slug: string; orgId: string }) {
  const { t } = useTranslation()
  const nameOf = useSourceName()
  const paperHref = usePaperHref(orgId)
  const [first, ...more] = places
  const said = (place: NonNullable<typeof first>) => {
    const href = place.answer !== null ? keptPagesPath(slug, place.answer) : place.file !== null ? paperHref(place.file) : null
    return href === null ? <bdi>{placeWords(t, place)}</bdi> : <ShellLink href={href} className={LINK}><bdi>{placeWords(t, place)}</bdi></ShellLink>
  }
  return (
    <span className="wrap-anywhere">
      {first && said(first)}{first?.kind !== 'paper' && source !== null && <span className="text-secondary"> · {nameOf(source)}</span>}
      {more.length > 0 && <span className="block text-secondary">{t('companyMap.agent.numbers.also')} {more.map((place, at) => <span key={at}>{at > 0 && ', '}{said(place)}</span>)}</span>}
    </span>
  )
}

function LeftNumbers({ numbers, slug, orgId }: { numbers: readonly CompanyMapDraftNumber[]; slug: string; orgId: string }) {
  const { t } = useTranslation()
  return (
    <details className="group min-w-0 border-t border-border" data-numbers-left={numbers.length}>
      <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-sm text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11">
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-secondary group-open:rotate-90 rtl:-scale-x-100" />
        <span className="min-w-0 flex-1 wrap-anywhere">{t('companyMap.agent.numbers.left')}</span>
        <span className="text-secondary tabular-nums">{formatNumber(numbers.length)}</span>
      </summary>
      <ul role="list" className="flex min-w-0 flex-col gap-3 pb-2 ps-6 text-label-sm">
        {numbers.map((number) => {
          const how = howWords(t, number)
          const tried = number.state === 'left' && number.tried && number.tried.isSame !== null ? triedWords(t, number, []) : null
          return (
            <li key={number.id} className="min-w-0 wrap-anywhere" data-number={number.id} data-number-state="left" data-why={number.why?.code}>
              {number.title !== '' && <><strong className="font-semibold"><bdi>{written(number.title)}</bdi></strong> · </>}<Places number={number} slug={slug} orgId={orgId} />
              <span className="block text-secondary">{reasonWords(t, number)}{tried && number.why?.code === 'differs' && ` ${tried.text}`}</span>
              {how !== null && <bdi className="block font-mono text-secondary">{how}</bdi>}
            </li>
          )
        })}
      </ul>
    </details>
  )
}
