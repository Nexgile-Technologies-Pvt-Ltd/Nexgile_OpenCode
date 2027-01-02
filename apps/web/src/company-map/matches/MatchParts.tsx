/**
 * What came out of a match, on the page of its entry (ONE-3, docs/agents/matching.md): how many records have no common number, how many are surely the same, and how many have no
 * partner, with what people said since (ONE-4). Beside it what is kept, from where on a pair is sure, and what the last night found. No record of a source is here, and no name of one.
 */
import { useId, useState, type ReactNode } from 'react'
import { MAP_MATCH_FIELDS, MAP_MATCH_LIMITS, type MapMatch, type MapMatchRun } from '@nexgile/platform-client'
import { formatDateTime, formatList, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { SettingsSwitch } from '../../settings/components/SettingsSwitch'
import { CARD } from '../../studio/layout'
import type { MapEntry } from '../../studio/ontology/map-entry'
import { useMapText } from '../../studio/ontology/map-text'
import { Problem } from '../../studio/ontology/parts'
import { CHIP } from '../Chips'
import { MatchPairs } from './MatchPairs'
import { matchProblem, secondsOf, stepWords, whyWords } from './match-words'
import { SaidPairs } from './SaidPairs'
import type { MatchState } from './use-match'

/** What the two lists are called. */
export interface ListNames { from: string; to: string }

const TONE = { good: 'bg-success-tint text-success', wait: 'bg-info-tint text-info', bad: 'bg-destructive-tint text-destructive', still: 'bg-sunken text-secondary' } as const

/** Beside the name: what becomes of it now, or how long the last one took. */
export function MatchChip({ match }: { match: MapMatch | null }) {
  const t = useMapText()
  const run = match?.runs[0]
  if (!match || (!run && match.why)) return null
  const [tone, words]: [keyof typeof TONE, string] =
    !run ? ['still', t('companyMap.match.chip.none')]
    : run.state === 'done' ? ['good', t('companyMap.match.chip.done', { seconds: secondsOf(run.numbers!.ms) })]
    : run.state === 'waiting' ? ['wait', stepWords(t, run)]
    : run.state === 'stopped' ? ['still', t('companyMap.match.chip.stopped')]
    : ['bad', t('companyMap.match.chip.failed')]
  return <span className={`${CHIP} ${TONE[tone]}`} role="status" data-match-state={run?.state ?? 'none'}>{words}</span>
}

const FIGURES = ['lefts', 'same', 'look', 'none'] as const

function Figures({ run, numbers }: { run: MapMatchRun; numbers: NonNullable<MapMatchRun['numbers']> }) {
  const t = useMapText()
  return (
    <dl className="grid min-w-0 grid-cols-2 gap-3 @[36rem]:grid-cols-4" data-match-numbers={run.id}>
      {FIGURES.map((name) => (
        // somebody has something to do only where there are pairs to look at
        <div key={name} className={`flex min-w-0 flex-col-reverse justify-end rounded-lg border p-3 ${name === 'look' && numbers.look > 0 ? 'border-[color:var(--info-solid)]' : 'border-border'}`} data-match-number={name}>
          <dt className="text-label-sm text-secondary wrap-anywhere">{t(`companyMap.match.number.${name}`)}</dt>
          <dd className="text-title font-semibold tabular-nums">{formatNumber(numbers[name])}</dd>
        </div>
      ))}
    </dl>
  )
}

function Reading({ run }: { run: MapMatchRun }) {
  const t = useMapText()
  const { step } = run
  if (step?.at !== 'reading' || step.of === 0) return null
  const read = Math.min(step.of, step.from + step.to)
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-border" role="progressbar" aria-label={t('companyMap.match.step.label')} aria-valuemin={0} aria-valuemax={step.of} aria-valuenow={read}>
      <div className="h-full rounded-full bg-accent transition-[width] motion-reduce:transition-none" style={{ width: `${Math.round((read / step.of) * 100)}%` }} />
    </div>
  )
}

/** In the card of the entry, below what it means. */
/** `closed`: puts what can be done about a field that may not be compared in the place of the sentence that says so. */
export function MatchNumbers({ entry, state, names, closed }: { entry: Pick<MapEntry, 'content'>; state: MatchState; names: ListNames; closed?: (said: ReactNode) => ReactNode }) {
  const t = useMapText()
  const { match, error, doing, refused } = state
  if (!match) return error === null ? <p className="text-label-sm text-secondary">{t('companyMap.match.loading')}</p> : <Problem error={error} onRetry={() => void state.read()} reading={state.isReading} />
  const [last] = match.runs
  const done = match.runs.find(({ state: is }) => is === 'done')
  const isWaiting = last?.state === 'waiting'
  const compared = (Array.isArray(entry.content.compare) ? (entry.content.compare as { as?: unknown }[]) : []).map(({ as }) => as)
  const left = done?.numbers?.without.lefts ?? 0
  const { answers } = match
  const said = match.why && <Notice tone="info"><p data-match-why={match.why.reason}>{whyWords(t, match.why)}</p></Notice>
  return (
    <div className="flex min-w-0 flex-col gap-3" data-match={entry.content.id as string | undefined} aria-busy={isWaiting || undefined}>
      {closed ? closed(said) : said}
      {last?.why && last.state !== 'stopped' && <Notice tone={isWaiting ? 'info' : 'error'}><p data-match-run-why={last.why.reason}>{[whyWords(t, last.why), isWaiting && last.nextAt ? t('companyMap.match.triesAgain', { time: formatDateTime(last.nextAt) }) : last.why.reason === 'away' && t('companyMap.match.tryLater')].filter(Boolean).join(' ')}</p></Notice>}
      {isWaiting && <Reading run={last} />}
      {done && <Figures run={done} numbers={match.kept?.numbers ?? done.numbers!} />}
      {!match.why && !done && !isWaiting && last?.state !== 'failed' && <p className="text-label-sm text-secondary" data-match-nothing="">{t('companyMap.match.nothing', { ...names })}</p>}
      <p className="flex min-w-0 flex-wrap gap-x-1 text-label-sm text-secondary wrap-anywhere" data-match-about="">
        {[
          compared.length > 0 && t('companyMap.match.comparedBy', { fields: formatList(MAP_MATCH_FIELDS.filter((field) => compared.includes(field)).map((field) => t(`studio.map.match.field.${field}`))) }),
          done && t('companyMap.match.among', { count: done.numbers!.rights, number: formatNumber(done.numbers!.rights), list: names.to }),
          left > 0 && t('companyMap.match.leftOut', { count: left, number: formatNumber(left), list: names.from }),
          answers !== null && answers.said > 0 && t(answers.sure > 0 ? 'companyMap.match.said.measured' : 'companyMap.match.said.looked', { count: answers.said, number: formatNumber(answers.said), right: formatNumber(answers.sureRight), sure: formatNumber(answers.sure) }),
          done && t(done.by === 'night' ? 'companyMap.match.madeAtNight' : done.person?.name ? 'companyMap.match.madeBy' : 'companyMap.match.made', { time: formatDateTime(done.endedAt!), name: done.person?.name }),
        ].filter(Boolean).join(' ')}
      </p>
      {done && !done.isOfNow && !match.why && <p className="text-label-sm" data-match-older="">{t('companyMap.match.older')}</p>}
      {refused !== null && <Problem error={refused} problemOf={matchProblem} />}
      {match.may.run && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {isWaiting && last.step !== null ? null : done ? <SecondaryButton disabled={doing !== null} onClick={() => void state.run()} data-match-run="">{t('companyMap.match.again')}</SecondaryButton> : <PrimaryButton disabled={doing !== null} onClick={() => void state.run()} data-match-run="">{t('companyMap.match.run')}</PrimaryButton>}
          {isWaiting && <SecondaryButton disabled={doing !== null} onClick={() => void state.stop(last.id)} data-match-stop="">{t('companyMap.match.stop')}</SecondaryButton>}
          <p className="min-w-0 flex-1 basis-56 text-label-sm text-secondary">{t(match.counts ? 'companyMap.match.withYourRights' : 'companyMap.match.notApproved')}</p>
        </div>
      )}
      {match.kept?.matchedAt && <MatchPairs key={match.kept.matchedAt} state={state} names={names} look={match.borders?.look ?? 0} />}
      {answers !== null && <SaidPairs state={state} names={names} mayTakeBack={match.may.decide} />}
    </div>
  )
}

function Aside({ title, name, quiet = false, children }: { title: string; name: string; quiet?: boolean; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className={quiet ? 'flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-sunken p-4 text-label-sm' : `${CARD} text-label-sm`} data-match-part={name}>
      <h3 id={id} className="text-label font-semibold">{title}</h3>
      {children}
    </section>
  )
}

/** Beside the card: what is kept, from where on a pair is sure, and the nights. */
export function MatchAside({ state, names }: { state: MatchState; names: ListNames }) {
  const t = useMapText()
  const { match, doing } = state
  const place = useId()
  const [isAsked, setIsAsked] = useState(false)
  if (!match) return null
  const { kept, borders, may, answers } = match
  const said = answers?.said ?? 0
  const ofAnswers = (key: 'answers' | 'only') => t(`companyMap.match.forget.${key}`, { count: said, number: formatNumber(said) })
  const isOn = kept !== null && kept.paused === null
  const two = (share: number) => formatNumber(Math.round(share * 1000) / 1000)
  const night = match.runs.find(({ by, state: is }) => by === 'night' && is === 'done')
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Aside title={t('companyMap.match.kept.title')} name="kept">
        <p>{t('companyMap.match.kept.what')}</p>
        <label className={`flex items-start gap-2.5 text-label ${may.keep ? 'cursor-pointer' : ''}`}>
          <SettingsSwitch checked={isOn} disabled={!may.keep || doing !== null} onChange={({ target }) => { if (!target.checked && said > 0) setIsAsked(true); else void state.keep(target.checked) }} aria-describedby={`${place}-kept`} data-match-keep="" />
          <span className="min-w-0">{t('companyMap.match.kept.label')}</span>
        </label>
        <p id={`${place}-kept`} className="text-secondary" data-match-kept={isOn ? 'on' : (kept?.paused ?? 'off')}>
          {isOn ? t('companyMap.match.kept.on', { name: kept.person.name ?? t('studio.map.somebody'), most: formatNumber(MAP_MATCH_LIMITS.rowsKept) })
            : kept ? t(`companyMap.match.kept.paused.${kept.paused!}`, { name: kept.person.name ?? t('studio.map.somebody') })
            : [t('companyMap.match.kept.off', { most: formatNumber(MAP_MATCH_LIMITS.rowsAnew) }), !match.counts && t('companyMap.match.kept.afterApproval')].filter(Boolean).join(' ')}
        </p>
        {!isOn && said > 0 && (
          <div className="flex min-w-0 flex-col items-start gap-2" data-match-only-answers={said}>
            <p>{ofAnswers('only')}</p>
            {may.keep && <SecondaryButton disabled={doing !== null} onClick={() => setIsAsked(true)} data-match-forget="">{t('companyMap.match.forget.confirm')}</SecondaryButton>}
          </div>
        )}
        {isAsked && (
          <ConfirmDialog
            title={t('companyMap.match.forget.title')} description={ofAnswers('answers')} confirmLabel={t('companyMap.match.forget.confirm')} busyLabel={t('companyMap.match.forget.busy')} danger name="match-forget"
            onConfirm={async () => { await state.forget(); setIsAsked(false) }} onClose={() => setIsAsked(false)}
          />
        )}
      </Aside>
      {borders && (
        <Aside title={t('companyMap.match.sure.title')} name="sure">
          <div aria-hidden="true" dir="ltr" className="flex h-2 w-full overflow-hidden rounded-full bg-border">
            <span style={{ width: `${borders.look * 100}%` }} />
            <span className="bg-[color:var(--info-solid)]" style={{ width: `${(borders.sure - borders.look) * 100}%` }} />
            <span className="flex-1 bg-accent" />
          </div>
          <ul role="list" className="flex flex-col gap-0.5">
            <li>{t('companyMap.match.sure.same', { sure: two(borders.sure) })}</li>
            <li>{t('companyMap.match.sure.look', { sure: two(borders.sure), look: two(borders.look) })}</li>
            <li>{t('companyMap.match.sure.other', { look: two(borders.look) })}</li>
          </ul>
          {answers?.taughtAt && <p data-match-learned-at="">{t('companyMap.match.sure.learned', { time: formatDateTime(answers.taughtAt) })}</p>}
          <p className="text-secondary">{t('companyMap.match.sure.always')}</p>
        </Aside>
      )}
      <Aside title={t('companyMap.match.night.title')} name="night" quiet>
        {!isOn ? <p>{t('companyMap.match.night.off')}</p> : (
          <>
            {night && (
              <p data-match-news="">
                {night.news === null || night.news.from === null ? t('companyMap.match.night.found', { time: formatDateTime(night.endedAt!) }) : t('companyMap.match.night.news', { time: formatDateTime(night.endedAt!), number: formatNumber(night.news.from), list: names.from })}{' '}
                {night.news !== null && t('companyMap.match.night.gone', { number: formatNumber(night.news.gone) })}
              </p>
            )}
            {kept.nextAt && <p className="text-secondary" data-match-next="">{t(Date.parse(kept.nextAt) > serverNow() ? 'companyMap.match.night.next' : 'companyMap.match.night.soon', { time: formatDateTime(kept.nextAt) })}</p>}
          </>
        )}
      </Aside>
    </div>
  )
}
