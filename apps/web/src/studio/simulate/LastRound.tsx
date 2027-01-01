/** How the round that is open went: how many conversations are good, what the others have in common, and what it cost. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioRound, StudioRoundLook } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { SaidHere } from '../changes/parts'
import { FIELD, Labelled } from '../judges/parts'
import { CARD, SECTION_TITLE, SUMMARY } from '../layout'
import { nameOr } from '../release/words'
import { dollars } from '../runtimes/runtime-words'
import { conversationsOf, isOpen } from './rounds'
import { STATES } from './words'

interface LastRoundProps {
  look: StudioRoundLook
  /** The newest ones, and the one that is open. */
  rounds: readonly StudioRound[]
  more: boolean
  isReadingMore: boolean
  mayEdit: boolean
  busy: boolean
  onStop(): void
  onChoose(id: string): void
  onMore(): void
}

export function LastRound({ look, rounds, more, isReadingMore, mayEdit, busy, onStop, onChoose, onMore }: LastRoundProps) {
  const { t } = useTranslation()
  const { round, common, models, newestVersion } = look
  const { counts } = round
  const all = conversationsOf(round)
  const isWorking = isOpen(round)
  const isNewest = rounds[0]?.id === round.id
  const numbers = (count: number) => ({ count, number: formatNumber(count) })
  const said: ReactNode[] = [
    counts.missed > 0 && t('studio.rounds.last.missed', numbers(counts.missed)),
    counts.notGood > counts.missed && t('studio.rounds.last.wrong', numbers(counts.notGood - counts.missed)),
    counts.unknown > 0 && t('studio.rounds.last.unknown', numbers(counts.unknown)),
    !isWorking && counts.over === all && counts.good === all && t('studio.rounds.last.allGood'),
    round.ended === 'money' && t('studio.rounds.last.money', { ...numbers(counts.over), all: formatNumber(all), usd: dollars(round.usd) }),
    round.state === 'stopped' && t('studio.rounds.last.stopped', { ...numbers(counts.over), all: formatNumber(all) }),
  ].filter(Boolean)
  const share = (count: number) => `${(count / all) * 100}%`
  return (
    <section aria-labelledby="last-round" className={CARD} data-simulate-part="round" data-round={round.id} data-round-state={round.state}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h2 id="last-round" className={SECTION_TITLE}>{isNewest ? t('studio.rounds.last.title') : t('studio.rounds.last.of', { time: formatDateTime(round.startedAt) })}</h2>
        {isWorking && mayEdit && <SecondaryButton onClick={onStop} disabled={busy} className="h-8 px-2.5" data-stop-round="">{t('studio.rounds.last.stop')}</SecondaryButton>}
      </div>
      <div className="flex min-w-0 items-center gap-3">
        <div role="img" aria-label={t('studio.rounds.last.barWords', { good: formatNumber(counts.good), all: formatNumber(all), over: formatNumber(counts.over) })} className="flex h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-foreground/10">
          <span className="h-full bg-accent-solid" style={{ width: share(counts.good) }} />
        </div>
        <p className="shrink-0 font-semibold" data-good={counts.good}>{t('studio.rounds.last.goodOf', { good: formatNumber(counts.good), all: formatNumber(all) })}</p>
      </div>
      <SaidHere>{isWorking && <p className="text-secondary" data-progress={counts.over}>{round.state === 'waiting' ? t(STATES.waiting) : t('studio.rounds.last.over', { ...numbers(counts.over), all: formatNumber(all) })}</p>}</SaidHere>
      {round.state === 'failed' && (
        <div data-round-failed="">
          <p>{t(STATES.failed)}</p>
          {round.message && <p dir="auto" className="text-secondary wrap-anywhere">{round.message}</p>}
        </div>
      )}
      {said.length > 0 && <p className="text-secondary" data-round-said="">{said.join(' ')}</p>}
      {common && counts.notGood > 0 && <p dir="auto" className="text-secondary wrap-anywhere" data-common="">{common}</p>}
      <p className="text-label-sm text-secondary" data-round-cost={round.costUsd}>
        {round.expectedUsd === null ? t('studio.rounds.last.cost', { cost: dollars(round.costUsd), most: dollars(round.usd) }) : t('studio.rounds.last.costExpected', { cost: dollars(round.costUsd), most: dollars(round.usd), expected: dollars(round.expectedUsd) })}
      </p>
      {newestVersion > round.version && <p className="text-label-sm text-secondary" data-old-version={round.version}>{t('studio.rounds.last.oldVersion', { version: round.version, newest: newestVersion })}</p>}
      <details className="min-w-0">
        <summary className={SUMMARY}>{t('studio.rounds.last.details')}</summary>
        <dl className="mt-2 flex min-w-0 flex-col gap-1.5 text-label-sm">
          <Detail label={t('studio.rounds.last.started')}>{t('studio.rounds.last.startedBy', { name: nameOr(t, round.startedBy), time: formatDateTime(round.startedAt) })}</Detail>
          <Detail label={t('studio.rounds.last.version')}>{formatNumber(round.version)}</Detail>
          <Detail label={t('studio.rounds.next.where')}>{t('studio.releases.run.place', { runtime: round.runtime.name, area: round.area })}</Detail>
          <Detail label={t('studio.rounds.last.talks')}>{t('studio.rounds.last.asked', { turns: formatNumber(round.turns), atOnce: formatNumber(round.atOnce), seed: formatNumber(round.seed) })}</Detail>
          {Object.keys(models).length > 0 && <Detail label={t('studio.rounds.last.models')}>{Object.entries(models).map(([role, model]) => `${role}: ${model}`).join(', ')}</Detail>}
        </dl>
        <p className="mt-2 text-label-sm text-secondary">{t('studio.rounds.last.kept')}</p>
      </details>
      {(rounds.length > 1 || more) && (
        <div className="flex min-w-0 flex-col gap-2">
          <Labelled id="other-round" label={t('studio.rounds.last.others')}>
            <select id="other-round" value={round.id} onChange={(event) => onChoose(event.target.value)} className={`${FIELD} select-long-label h-9 w-full truncate`} data-choose-round="">
              {rounds.map((one) => (
                <option key={one.id} value={one.id}>
                  {t('studio.rounds.last.option', { time: formatDateTime(one.startedAt), good: formatNumber(one.counts.good), all: formatNumber(conversationsOf(one)), version: one.version })}
                </option>
              ))}
            </select>
          </Labelled>
          {more && <SecondaryButton onClick={onMore} disabled={isReadingMore} className="w-fit" data-more-rounds="">{t(isReadingMore ? 'studio.rounds.last.readingMore' : 'studio.rounds.last.more')}</SecondaryButton>}
        </div>
      )}
    </section>
  )
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="font-medium">{label}</dt>
      <dd dir="auto" className="min-w-0 text-secondary wrap-anywhere">{children}</dd>
    </div>
  )
}
