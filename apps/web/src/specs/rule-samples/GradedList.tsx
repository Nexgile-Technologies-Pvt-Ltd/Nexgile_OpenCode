/** OLD-5: what was graded: the reader's own answers, which they can change while the sample is graded; for who may edit the documents also those of others. */
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { RuleGraded, RuleSampleShow, RuleSampleState, RuleToGrade } from '@nexgile/platform-client'
import { ruleWords } from '@nexgile/spec-model/rule-values'
import { formatDateTime, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { usePagedList } from '../../settings/components/use-paged-list'
import { nameProps } from '../../shell/display'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_LINK, SPECS_PANEL } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import type { ProjectParams } from '../old-system/useOldSystem'
import { featurePath, verdictFilePath } from '../paths'
import { GRADED_KEYS, myAnswerNow, SHOW_KEYS, sampleProblem } from './model'
import { SURE_KEYS } from './verdicts/model'

const NONE_KEYS = {
  mine: 'specs.ruleSamples.list.mineNone',
  not_right: 'specs.ruleSamples.list.notRightNone',
  differ: 'specs.ruleSamples.list.differNone',
  unknown: 'specs.ruleSamples.list.unknownNone',
  all: 'specs.ruleSamples.list.allNone',
} as const satisfies Record<RuleSampleShow, string>

function Answer({ answer, isMine, fileHref }: { answer: RuleGraded; isMine: boolean; /** The page of the table that an answer stood in (EAS-6). */ fileHref(fileId: string): string }) {
  const { t, i18n } = useTranslation()
  const words = { answer: t(GRADED_KEYS[answer.answer]), date: formatDateTime(answer.at, { locale: i18n.language || 'en' }), name: answer.expert?.name ?? answer.by?.name ?? t('specs.ruleChecks.somebody') }
  return (
    <li className={`min-w-0 wrap-anywhere ${answer.replacedAt === null ? '' : 'text-foreground/70'}`} data-graded-answer={answer.answer} data-graded-counts={answer.counts ? '' : undefined} data-graded-replaced={answer.replacedAt === null ? undefined : ''}>
      {t(isMine ? 'specs.ruleSamples.list.you' : 'specs.ruleSamples.list.by', words)}
      {answer.sure !== null && answer.sure !== 'sure' && <> · {t(SURE_KEYS[answer.sure])}</>}
      {answer.replacedAt !== null && <> · {t('specs.ruleSamples.list.replaced')}</>}
      {answer.expert && <> · <ShellLink href={fileHref(answer.expert.fileId)} className={SPECS_LINK} data-graded-file=""><span {...nameProps(answer.expert.file, 60)} /></ShellLink></>}
      {answer.right !== null && <span className="mt-0.5 block border-s-2 border-border ps-2" dir="auto">{ruleWords(answer.right)}</span>}
      {answer.remark !== null && <span className="mt-0.5 block text-foreground/70" dir="auto" data-graded-remark="">{answer.remark}</span>}
    </li>
  )
}

export interface GradedListProps {
  client: Pick<SpecsClient, 'call'>
  params: ProjectParams
  sample: { id: string; state: RuleSampleState }
  show: RuleSampleShow
  /** What the reader may look at; one alone needs no choice. */
  shows: readonly RuleSampleShow[]
  me: string
  at: { orgSlug: string; projectKey: string }
  /** Counts what changed. */
  seq: number
  onShow(show: RuleSampleShow): void
  onChange: ((rule: RuleToGrade) => void) | null
}

export function GradedList({ client, params, sample, show, shows, me, at, seq, onShow, onChange }: GradedListProps) {
  const { t, i18n } = useTranslation()
  const [list, store] = usePagedList<RuleToGrade>(`graded:${sample.id}:${show}`, (cursor) =>
    client.call('specs.ruleSamples.rules', { params: { ...params, sampleId: sample.id }, query: { show, limit: 25, ...(cursor ? { cursor: Number(cursor) } : {}) } }).then(({ items, nextCursor }) => ({ items, nextCursor: nextCursor === null ? null : String(nextCursor) })),
  )
  const first = useRef(seq)
  useEffect(() => {
    if (first.current === seq) return
    first.current = seq
    void store.refresh()
  }, [store, seq])
  return (
    <div className="flex min-w-0 flex-col gap-3" data-graded={show}>
      {shows.length > 1 && (
        <div role="group" aria-label={t('specs.ruleSamples.list.show')} className="flex min-w-0 flex-wrap gap-1">
          {shows.map((s) => (
            <button key={s} type="button" aria-pressed={s === show} onClick={() => onShow(s)} className={`min-h-9 rounded-lg px-3 py-1.5 text-label-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${s === show ? 'bg-accent-tint text-accent' : 'text-muted-foreground hover:bg-fill-hover hover:text-foreground'}`} data-graded-show={s}>
              {t(SHOW_KEYS[s])}
            </button>
          ))}
        </div>
      )}
      {list.status === 'loading' ? (
        <SkeletonRows rows={3} label={t('specs.ruleSamples.list.loading')} />
      ) : list.status === 'error' && list.items.length === 0 ? (
        <SpecsProblemNotice problem={sampleProblem(list.error)} onRetry={() => void store.load()} />
      ) : list.items.length === 0 ? (
        <p className="text-label-sm text-foreground/70" data-graded-none="">{t(NONE_KEYS[show])}</p>
      ) : (
        <>
          <ul role="list" className={`${SPECS_PANEL} divide-y divide-border`} aria-label={t(SHOW_KEYS[show])}>
            {list.items.map((rule) => {
              const words = ruleWords(rule.text)
              return (
                <li key={rule.id} className="flex min-w-0 flex-col gap-2 p-3 text-label-sm sm:flex-row sm:items-start sm:justify-between sm:gap-4" data-graded-rule={rule.id}>
                  <div className="flex min-w-0 flex-col gap-1">
                    <p className="min-w-0 text-label font-medium wrap-anywhere" dir="auto">{words}</p>
                    <ul role="list" className="flex min-w-0 flex-col gap-1">
                      {rule.answers.map((a, i) => <Answer key={i} answer={a} isMine={a.by?.id === me} fileHref={(fileId) => verdictFilePath(at.orgSlug, at.projectKey, sample.id, fileId)} />)}
                    </ul>
                    {rule.now !== 'same' && <p className="text-foreground/70" data-graded-now={rule.now}>{t(NOW_KEYS[rule.now])}</p>}
                    <p className="min-w-0 text-foreground/70 wrap-anywhere">
                      {rule.ref && <><span className="font-mono">{rule.ref}</span> · </>}
                      {rule.feature ? <ShellLink href={featurePath(at.orgSlug, at.projectKey, rule.feature.name)} className={SPECS_LINK}><span {...nameProps(rule.feature.title, 160)} dir="auto" /></ShellLink> : <span dir="auto">{rule.title}</span>}
                    </p>
                  </div>
                  {onChange && sample.state === 'open' && myAnswerNow(rule, me) && <SecondaryButton className="w-fit shrink-0" onClick={() => onChange(rule)} aria-label={t('specs.ruleChecks.mine.changeOf', { rule: words })} data-graded-change="">{t('specs.ruleChecks.last.change')}</SecondaryButton>}
                </li>
              )
            })}
          </ul>
          {list.error !== null && <SpecsProblemNotice problem={sampleProblem(list.error)} />}
          {list.hasMore && <SecondaryButton className="self-center" onClick={() => void store.loadMore()} disabled={list.loadingMore} aria-disabled={list.loadingMore} data-graded-more="">{t(list.loadingMore ? 'specs.ruleSamples.list.loading' : 'specs.ruleSamples.list.more')}</SecondaryButton>}
          <p className="sr-only" role="status">{t('specs.ruleSamples.list.shown', { count: list.items.length, number: formatNumber(list.items.length, { locale: i18n.language || 'en' }) })}</p>
        </>
      )}
    </div>
  )
}

const NOW_KEYS = { words: 'specs.ruleSamples.list.words', code: 'specs.ruleSamples.list.code', gone: 'specs.ruleSamples.list.gone' } as const
