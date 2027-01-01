/**
 * OLD-2 on the page of OLD-1: the sorting of a system's code into business and technical: how far it is, what is about the business, what it
 * cost, the pieces that wait for a person, and all pieces.
 */
import { useId, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { CodeSort, OldSystem } from '@nexgile/platform-client'
import { formatNumber, formatPercent } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useWithoutPrice, WithoutPrice } from '../agent/without-price'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useSendOf } from '../hooks/use-send'
import { reasonOf } from '../../shell/errors'
import { aboutCost, usd } from '../recovery/model'
import { SortStartDialog } from './dialogs'
import { Fact, Facts } from './Facts'
import { KIND_KEYS, numberOfPieces, oldSystemProblem, repositoryErrorKey, sortWords, type PieceFilter } from './model'
import { PieceList, PieceQueue } from './Pieces'
import type { ProjectParams } from './useOldSystem'
import { useSorts } from './useSorts'

const SHARE = ['business', 'mixed', 'technical'] as const

function SortSummary({ sort, isUnpriced, others, busy, mayStart, onStart, onStop }: { sort: CodeSort; isUnpriced: boolean; /** Repositories of it that belong to another system. */ others: number; busy: boolean; mayStart: boolean; onStart(): void; onStop(): void }) {
  const { t } = useTranslation()
  const n = (count: number) => ({ count, number: formatNumber(count) })
  const settled = SHARE.reduce((sum, kind) => sum + sort.kinds[kind].lines, 0)
  // agents sorted pieces, and nobody says what that cost
  const isUnknown = sort.spentUsd === 0 && (isUnpriced ? sort.state !== 'draft' : sort.settledBy.two.pieces + sort.settledBy.three.pieces > 0)
  const failed = sort.repositories.filter((r) => r.state === 'failed')
  const reading = sort.repositories.filter((r) => r.state === 'waiting' || r.state === 'reading')
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div role="status" className="flex min-w-0 flex-col gap-1 text-label wrap-anywhere" data-code-sort-state={sort.state} data-pause={sort.pause ?? undefined}>
        {reading.length > 0 && <p>{t('specs.codeSort.now.reading', n(reading.length))}</p>}
        {!(sort.state === 'draft' && sort.all.pieces === 0 && (reading.length > 0 || failed.length > 0)) && sortWords(sort).map((w) => <p key={w.key}>{t(w.key, w.values)}</p>)}
      </div>
      {failed.length > 0 && (
        <ul className="flex min-w-0 flex-col gap-1 text-label-sm">
          {failed.map((r) => <li key={r.id} className="wrap-anywhere" data-code-sort-failed={r.error ?? ''}>{t('specs.oldSystem.read.failed', { name: r.fullName, reason: t(repositoryErrorKey(r.error)) })}</li>)}
        </ul>
      )}
      {settled > 0 && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <div className="old-share" aria-hidden="true">
            {SHARE.map((kind) => sort.kinds[kind].lines > 0 && <span key={kind} data-kind={kind} style={{ flexGrow: sort.kinds[kind].lines }} />)}
          </div>
          <ul className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-label-sm" aria-label={t('specs.codeSort.share.label')}>
            {SHARE.map((kind) => (
              <li key={kind} data-share={kind}>
                <span className="font-medium">{t(KIND_KEYS[kind])}</span> {t('specs.codeSort.share.part', { percent: formatPercent((sort.kinds[kind].lines / settled) * 100), ...n(sort.kinds[kind].pieces) })}
              </li>
            ))}
          </ul>
        </div>
      )}
      <Facts>
        {sort.businessShare && <Fact label={t('specs.codeSort.facts.business')}>{t('specs.codeSort.facts.businessOf', { lines: formatPercent(sort.businessShare.lines), pieces: formatPercent(sort.businessShare.pieces) })}</Fact>}
        {settled > 0 && <Fact label={t('specs.codeSort.facts.by')}>{t('specs.codeSort.facts.byWhom', { two: formatNumber(sort.settledBy.two.pieces), three: formatNumber(sort.settledBy.three.pieces), person: formatNumber(sort.settledBy.person.pieces) })}</Fact>}
        {sort.budgetUsd !== null && <Fact label={t('specs.recovery.facts.costNow')}>{isUnknown ? t('specs.agent.price.notKnown') : t('specs.recovery.facts.spentOf', { spent: usd(sort.spentUsd), budget: usd(sort.budgetUsd) })}</Fact>}
        {sort.estimate && <Fact label={t('specs.codeSort.facts.left')}>{isUnpriced ? <WithoutPrice of="cost" /> : t(...aboutCost(sort.estimate))}</Fact>}
      </Facts>
      {others > 0 && <p className="text-label-sm text-foreground/70" data-code-sort-others={others}>{t('specs.codeSort.others', n(others))}</p>}
      {(mayStart || sort.allowed.includes('stop')) && (
        <div className="flex min-w-0 flex-wrap gap-2">
          {mayStart && <PrimaryButton disabled={busy} onClick={onStart} data-code-sort-start="">{t(sort.state === 'draft' ? 'specs.codeSort.start.button' : 'specs.oldSpecs.start.continue')}</PrimaryButton>}
          {sort.allowed.includes('stop') && <SecondaryButton disabled={busy} onClick={onStop} data-code-sort-stop="">{t('specs.codeSort.stop')}</SecondaryButton>}
        </div>
      )}
    </div>
  )
}

function OneSort({ client, params, sort, system, seq, named, filter, onFilter, isStarting, offered, onStarting, onChanged, onStale, onShow }: {
  client: SpecsClient
  params: ProjectParams
  sort: CodeSort
  system: Pick<OldSystem, 'repositories'>
  seq: number
  /** There are several, so each says which repositories it has. */
  named: boolean
  filter: PieceFilter
  onFilter(filter: PieceFilter): void
  isStarting: boolean
  /** What the page offers to start above the cards: one button is enough. */
  offered: string | null
  onStarting(sortId: string | null): void
  /** Its numbers are others now. */
  onChanged(): void
  onStale(): void
  onShow(sort: CodeSort): void
}) {
  const id = useId()
  const { busy, problem, send } = useSendOf(oldSystemProblem, onStale)
  const isUnpriced = useWithoutPrice(params.projectId)
  const at = { ...params, sortId: sort.id }
  const mayDecide = sort.allowed.includes('decide')
  // after the last question it stays: it says what was decided, and what else would follow
  const hadQuestions = useRef(false)
  hadQuestions.current ||= sort.person.pieces > 0
  // what the lists show comes from these numbers: with other ones they are read again
  const version = JSON.stringify([sort.all, sort.kinds, sort.settledBy, sort.waiting, sort.person])
  return (
    <section className="flex min-w-0 flex-col gap-5" aria-labelledby={named ? id : undefined} data-code-sort={sort.id}>
      {named && <h3 id={id} className="text-label font-semibold wrap-anywhere">{sort.repositories.map((r) => r.fullName).join(', ')}</h3>}
      <SortSummary
        sort={sort}
        isUnpriced={isUnpriced}
        others={sort.repositories.filter((r) => !system.repositories.some((one) => one.id === r.id)).length}
        busy={busy}
        mayStart={sort.allowed.includes('start') && offered !== sort.id}
        onStart={() => onStarting(sort.id)}
        onStop={() =>
          void send(async () => {
            try {
              onShow(await client.call('specs.codeSorts.stop', { params: at }))
            } catch (error) {
              // a colleague stopped it a moment before, or it is through: the page shows which
              if (reasonOf(error) !== 'sort_state') throw error
            }
            onChanged()
          })
        }
      />
      <SpecsProblemNotice problem={problem} />
      {hadQuestions.current && <PieceQueue client={client} params={at} seq={seq} mayDecide={mayDecide} onDecided={onChanged} />}
      {sort.all.pieces > 0 && <PieceList client={client} params={at} filter={filter} onFilter={onFilter} version={version} mayDecide={mayDecide} countOf={(f) => numberOfPieces(sort, f)} onDecided={onChanged} />}
      {isStarting && sort.allowed.includes('start') && (
        <SortStartDialog
          client={client}
          params={at}
          sort={sort}
          onClose={() => onStarting(null)}
          onStale={onStale}
          onStarted={(next) => {
            onStarting(null)
            onShow(next)
            onChanged()
          }}
        />
      )}
    </section>
  )
}

export function SortStep({ client, params, system, sortIds, seq, filter, onFilter, starting, offered, onStarting, onChanged }: {
  client: SpecsClient
  params: ProjectParams
  system: Pick<OldSystem, 'repositories'>
  sortIds: readonly string[]
  seq: number
  filter: PieceFilter
  onFilter(filter: PieceFilter): void
  /** The sorting for which the page asks what it may cost. */
  starting: string | null
  offered: string | null
  onStarting(sortId: string | null): void
  onChanged(): void
}) {
  const { t } = useTranslation()
  const { sorts, problem, readAgain, show } = useSorts(client, params, sortIds, seq)
  const changed = () => {
    readAgain()
    onChanged()
  }
  if (!sorts) return problem ? <SpecsProblemNotice problem={problem} onRetry={readAgain} /> : <SkeletonRows rows={5} label={t('specs.codeSort.loading')} />
  return (
    <div className="flex min-w-0 flex-col gap-6">
      {problem && <SpecsProblemNotice problem={problem} onRetry={readAgain} />}
      {sorts.map((sort) => (
        <OneSort key={sort.id} client={client} params={params} sort={sort} system={system} seq={seq} named={sorts.length > 1} filter={filter} onFilter={onFilter} isStarting={starting === sort.id} offered={offered} onStarting={onStarting} onChanged={changed} onStale={changed} onShow={show} />
      ))}
    </div>
  )
}
