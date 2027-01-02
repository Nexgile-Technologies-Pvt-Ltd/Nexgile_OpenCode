/** The questions whose answer somebody knows, with what came out of each one last (PRV-2): found, narrowed, written down and taken away here, and why one is not right opens below it. */
import { startOf } from '@nexgile/agent-spec/cut'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus } from 'lucide-react'
import { MAP_QUALITY_LIMITS, MAP_VERDICTS, type DataAnswerCard, type MapQuality, type MapQuestion, type MapVerdict } from '@nexgile/platform-client'
import { NotRead } from '../../cloud/data/parts'
import { CARD, FIELD } from '../../cloud/looks'
import { useRows } from '../../cloud/use-rows'
import { formatList, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { ListSearch } from '../../settings/components/SettingsList'
import { useSettled } from '../../settings/components/use-settled'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { CHIP } from '../Chips'
import { cameWords, cardWords, knownWords } from './known'
import { QuestionDialog } from './QuestionDialog'
import { QuestionWhy, type WhyClient } from './QuestionWhy'

const SEARCH_FROM = 8
const ONLY = [...MAP_VERDICTS, 'worse', 'not_measured'] as const
export type Only = (typeof ONLY)[number]
/** What an address says, such as the one in the message to who may approve. */
export const onlyOf = (words: string | null): Only | '' => ONLY.find((one) => one === words) ?? ''
/** One line for a question where there is room, and one below the other on a phone. */
const ROW = 'grid min-w-0 grid-cols-1 gap-x-4 gap-y-1 @[46rem]:grid-cols-[minmax(0,1fr)_minmax(0,9rem)_minmax(0,9rem)_minmax(0,9rem)_12.5rem] @[46rem]:items-center'

export function QuestionsCard({ client, org, value, stamp, only, onOnly, onChanged }: { client: WhyClient; org: Pick<CurrentOrg, 'orgId' | 'slug' | 'personal'>; value: MapQuality; stamp: string; only: Only | ''; onOnly(only: Only | ''): void; onChanged(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { orgId } = org
  const [text, setText] = useState('')
  const query = useSettled(startOf(text.trim(), MAP_QUALITY_LIMITS.searchChars), 250)
  const rows = useRows<MapQuestion>(JSON.stringify([orgId, query, only]), (page, signal) => client.call('companyMap.quality.questions', { params: { orgId }, query: { ...page, ...(query && { query }), ...(only && { only }) } }, { signal }), ({ id }) => id)
  // what came out changes while somebody looks
  const { again } = rows
  const latest = useRef(again)
  latest.current = again
  const first = useRef(stamp)
  useEffect(() => { if (first.current !== stamp) { first.current = stamp; latest.current() } }, [stamp])
  const [dialog, setDialog] = useState<{ question: MapQuestion | null } | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  /** What was counted for somebody who wanted to know why: by question and result, so that it does not stand beside a newer one. */
  const [counted, setCounted] = useState<Readonly<Record<string, DataAnswerCard>>>({})
  const [said, setSaid] = useState('')
  const { items } = rows
  const isSearch = query !== '' || only !== ''
  const changed = (words: string) => { setSaid(words); rows.again(); onChanged() }
  const isFull = value.questions >= MAP_QUALITY_LIMITS.questions
  return (
    <section aria-labelledby={id} className={`${CARD} @container flex flex-col gap-3 p-4 sm:px-5`} data-known-questions={value.questions}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id={id} className="text-title font-semibold">{t('companyMap.quality.questions.title')}</h2>
        {value.may.write && <SecondaryButton aria-haspopup="dialog" className="gap-1.5 max-sm:min-h-11" disabled={isFull} onClick={() => setDialog({ question: null })} data-add-question=""><Plus aria-hidden="true" className="size-4" />{t('companyMap.quality.questions.add')}</SecondaryButton>}
      </div>
      {isFull && <p className="text-label-sm text-secondary">{t('companyMap.quality.refused.tooMany')}</p>}
      <p role="status" data-press-result="" className="text-label-sm text-secondary empty:hidden" data-question-said="">{said}</p>
      {(value.questions >= SEARCH_FROM || text !== '' || only !== '') && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <ListSearch label={t('companyMap.quality.questions.search')} value={text} onChange={setText} />
          <select aria-label={t('companyMap.quality.questions.only')} value={only} onChange={({ target }) => onOnly(target.value as Only | '')} className={`${FIELD} h-9 max-sm:h-11 max-sm:basis-full`} data-only="">
            <option value="">{t('companyMap.quality.only.all')}</option>
            {ONLY.map((one) => <option key={one} value={one}>{t(`companyMap.quality.only.${one}`)}</option>)}
          </select>
        </div>
      )}
      {rows.error !== null && <NotRead error={rows.error} reading={rows.reading} onRetry={rows.again} />}
      {items === null && rows.error === null && <p role="status" className="text-label-sm text-secondary" data-answer-waits="">{t('companyMap.loading')}</p>}
      {items?.length === 0 && !rows.isOther && <p className="text-label text-secondary" data-no-questions="">{t(isSearch ? 'companyMap.quality.questions.noneFound' : value.may.write ? 'companyMap.quality.questions.none' : 'companyMap.quality.questions.noneView')}</p>}
      {items !== null && items.length > 0 && (
        <div className={rows.isOther ? 'opacity-60' : ''} aria-busy={rows.isOther || undefined}>
          <div aria-hidden="true" className={`${ROW} border-b border-border pb-2 text-label-sm text-secondary @max-[46rem]:hidden`}>
            {(['question', 'sources', 'known', 'now'] as const).map((name) => <span key={name}>{t(`companyMap.quality.column.${name}`)}</span>)}
          </div>
          <ul role="list" aria-labelledby={id} className="flex min-w-0 flex-col divide-y divide-border">
            {items.map((question) => {
              const key = `${question.id} ${question.last?.at}`
              const isOpen = open === question.id
              return (
                <li key={question.id} className="flex min-w-0 flex-col gap-3 py-3 @[46rem]:py-2" data-question={question.id} data-verdict={question.last?.verdict ?? 'not_measured'}>
                  <div className={ROW}>
                    <p dir="auto" className="text-label wrap-anywhere">{question.question}</p>
                    <Cell name="sources">{question.sources.length === 0 ? null : formatList(question.sources.map(({ key: source, name }) => name ?? source))}</Cell>
                    <Cell name="known">{knownWords(question.known, t)}</Cell>
                    <Cell name="now">{counted[key] && question.last?.verdict !== 'right' ? cardWords(counted[key], t) : cameWords(question, t)}</Cell>
                    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                      <VerdictChip question={question} />
                      <button
                        type="button" aria-expanded={isOpen} aria-controls={`${id}-${question.id}`} aria-label={t(isOpen ? 'companyMap.quality.closeOf' : isBad(question) ? 'companyMap.quality.whyOf' : 'companyMap.quality.showOf', { question: question.question })}
                        className="inline-flex min-h-8 items-center rounded-md border border-border px-3 text-label-sm font-medium outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent max-sm:min-h-11"
                        onClick={() => setOpen(isOpen ? null : question.id)} data-why=""
                      >
                        {t(isOpen ? 'companyMap.quality.close' : isBad(question) ? 'companyMap.quality.whyButton' : 'companyMap.quality.show')}
                      </button>
                    </div>
                  </div>
                  <div id={`${id}-${question.id}`} hidden={!isOpen}>
                    {isOpen && (
                      <QuestionWhy
                        key={`${key} ${question.revision}`} client={client} org={org} question={question} mayWrite={value.may.write} card={counted[key] ?? null} onCard={(card) => setCounted((all) => ({ ...all, [key]: card }))}
                        onChange={() => setDialog({ question })} onRemoved={() => { setOpen(null); changed(t('companyMap.quality.said.removed')) }}
                      />
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        </div>
      )}
      {rows.moreError !== null && <NotRead error={rows.moreError} reading={rows.reading} onRetry={rows.more} />}
      {rows.isMore && !rows.isOther && <SecondaryButton className="self-start max-sm:min-h-11" disabled={rows.reading} onClick={rows.more} data-more-questions="">{t('companyMap.quality.questions.more')}</SecondaryButton>}
      {value.questions > 0 && !org.personal && <p className="text-label-sm text-secondary">{t('companyMap.quality.questions.who', { count: value.questions, number: formatNumber(value.questions) })}</p>}
      {dialog && (
        <QuestionDialog
          client={client} orgId={orgId} before={dialog.question} onClose={() => setDialog(null)} onOld={() => { rows.again(); onChanged() }}
          onSaved={(isNew) => { setDialog(null); changed(t(isNew ? 'companyMap.quality.said.added' : 'companyMap.quality.said.changed')) }}
        />
      )}
    </section>
  )
}

const isBad = ({ last }: MapQuestion): boolean => last !== null && last.verdict !== 'right'

function Cell({ name, children }: { name: 'sources' | 'known' | 'now'; children: string | null }) {
  const { t } = useTranslation()
  if (children === null) return <span className="@max-[46rem]:hidden" />
  return <p className="min-w-0 text-label wrap-anywhere" data-cell={name}><span className="text-label-sm text-secondary @[46rem]:sr-only">{t(`companyMap.quality.column.${name}`)}: </span><bdi>{children}</bdi></p>
}

const TONE: Readonly<Record<MapVerdict, string>> = { right: 'bg-success-tint text-success', wrong: 'bg-destructive-tint text-destructive', open: 'bg-info-tint text-info', failed: 'bg-sunken text-secondary' }
function VerdictChip({ question: { last } }: { question: MapQuestion }) {
  const { t } = useTranslation()
  if (last === null) return <span className={`${CHIP} bg-sunken text-secondary`}>{t('companyMap.quality.verdict.not_measured')}</span>
  return <span className={`${CHIP} ${last.isOld ? 'bg-sunken text-secondary' : TONE[last.verdict]}`}>{t(last.isOld ? 'companyMap.quality.verdict.old' : `companyMap.quality.verdict.${last.verdict}`)}</span>
}
