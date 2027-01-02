/** Below a question: what is known beside what came out, counted again now and with the rights of whoever looks, because the number itself is never kept (PRV-2). */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LoaderCircle } from 'lucide-react'
import type { DataAnswerCard as Card, DataNoAnswer, DATA_PAGE_ROUTES, MAP_QUALITY_ROUTES, MapQuestion, PlatformClient } from '@nexgile/platform-client'
import { DataAnswerCard } from '@nexgile/ui/data-answer'
import { keptPagesPath } from '../../cloud/data/kept-path'
import { Ask } from '../../cloud/data/kept-parts'
import { WhyNot } from '../../cloud/data/kept-parts'
import { LINK } from '../../cloud/looks'
import { useStep } from '../../cloud/use-step'
import { formatDateTime } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { SecondaryButton } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { cardWords, knownWords, numberWords, whyWords } from './known'
import { qualityProblem } from './problem'

export type WhyClient = Pick<PlatformClient<typeof MAP_QUALITY_ROUTES & typeof DATA_PAGE_ROUTES>, 'call'>

export function QuestionWhy({ client, org: { orgId, slug }, question, mayWrite, card, onCard, onChange, onRemoved }: {
  client: WhyClient
  org: Pick<CurrentOrg, 'orgId' | 'slug'>
  question: MapQuestion
  mayWrite: boolean
  /** What was counted for it before. */
  card: Card | null
  onCard(card: Card): void
  onChange(): void
  onRemoved(): void
}) {
  const { t } = useTranslation()
  const { id, known, last, addedBy, changedAt } = question
  const params = { orgId, questionId: id }
  const [no, setNo] = useState<DataNoAnswer | null>(null)
  const [leaving, setLeaving] = useState(false)
  const { busy, error, run } = useStep()
  const mayCount = last !== null && last.hasAnswer && !last.isOld
  const count = () => run(async () => {
    setNo(null)
    const answer = await client.call('companyMap.quality.now', { params, body: {} })
    if (answer.card) onCard(answer.card)
    else setNo(answer.no)
  })
  // whoever asks why a number is wrong wants to see it; a right one is the known one, and is counted only when somebody wants the way it was counted
  const isAsked = useRef(false)
  useEffect(() => {
    if (isAsked.current || !mayCount || last.verdict !== 'wrong' || card !== null) return
    isAsked.current = true
    count()
  })
  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-sunken p-3 sm:p-4" data-question-why={last?.verdict ?? 'not_measured'}>
      <p className="text-label wrap-anywhere" data-why-words="">{last === null ? t('companyMap.quality.why.notMeasured') : last.isOld ? t('companyMap.quality.why.old') : [whyWords(question, t), ...(last.isWorse ? [t('companyMap.quality.wasRight')] : [])].join(' ')}</p>
      <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-label">
        <dt className="text-secondary">{t('companyMap.quality.column.known')}</dt>
        <dd className="min-w-0 wrap-anywhere" data-known="">
          {known.kind === 'page' && known.page ? <ShellLink href={keptPagesPath(slug, known.page.id)} className={LINK}><bdi>{known.page.title}</bdi></ShellLink>
            : known.kind === 'rows' ? <ul role="list" tabIndex={0} aria-label={t('companyMap.quality.column.known')} className="flex max-h-60 flex-col overflow-y-auto rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-accent">{known.rows.map(({ label, is }, at) => <li key={at}><bdi>{label === '' ? '–' : label}</bdi>: <span className="tabular-nums">{numberWords(is)}</span></li>)}</ul>
              : knownWords(known, t)}
        </dd>
        {card && last?.verdict !== 'right' && <><dt className="text-secondary">{t('companyMap.quality.column.now')}</dt><dd className="min-w-0 wrap-anywhere" data-now="">{cardWords(card, t)}</dd></>}
      </dl>
      {busy && <p role="status" className="flex items-center gap-2 text-label-sm text-secondary"><LoaderCircle aria-hidden="true" className="size-4 shrink-0 text-accent motion-safe:animate-spin" />{t('companyMap.quality.counting')}</p>}
      {no && <WhyNot no={no} />}
      {error !== null && <div data-refused=""><RequestError problem={qualityProblem(error)} /></div>}
      {card && <DataAnswerCard card={card} hasTitle isStatementClosed />}
      {!busy && mayCount && card === null && (last.verdict !== 'wrong' || no !== null || error !== null) && <SecondaryButton className="self-start max-sm:min-h-11" onClick={count} data-count-again="">{t(no || error !== null ? 'cloud.common.tryAgain' : 'companyMap.quality.showAnswer')}</SecondaryButton>}
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="min-w-0 text-label-sm text-secondary wrap-anywhere">
          {t('companyMap.quality.from', { name: addedBy?.name ?? t('companyMap.quality.somebody'), time: formatDateTime(changedAt) })}{last && ` ${t('companyMap.quality.askedAt', { time: formatDateTime(last.at) })}`}
        </p>
        {mayWrite && (
          <div className="flex flex-wrap gap-2">
            <SecondaryButton aria-haspopup="dialog" className="max-sm:min-h-11" onClick={onChange} data-change-question="">{t('companyMap.quality.change')}</SecondaryButton>
            <SecondaryButton aria-haspopup="dialog" className="max-sm:min-h-11" onClick={() => setLeaving(true)} data-remove-question="">{t('companyMap.quality.remove')}</SecondaryButton>
          </div>
        )}
      </div>
      {leaving && (
        <Ask
          name="map-question-remove" title={t('companyMap.quality.removing.title')} about={t('companyMap.quality.removing.about', { question: question.question })} button={t('companyMap.quality.remove')} onClose={() => setLeaving(false)}
          act={async () => { await client.call('companyMap.quality.remove', { params }); onRemoved() }}
        />
      )}
    </div>
  )
}
