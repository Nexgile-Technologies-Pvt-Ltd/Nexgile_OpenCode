/**
 * The trials of all organisations, for operators of Nexgile (HST-1): whose, how it is, until when and what it cost, with more time for one and an
 * end of one, each with a reason. They see names of organisations and numbers, never what is in a trial.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_TRIAL_LIMITS, type TrialForOperators, type TrialsForOperators } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { Notice, DangerButton, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { serverNow } from '../../server-clock'
import { codeOf } from '../../shell/errors'
import { LoadingRows } from '../../shell/LoadingState'
import { MoreButton, Problem, SaidHere } from '../changes/parts'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { CARD, SECTION_TITLE } from '../layout'
import type { ProblemOf } from '../meanwhile'
import { FIELD, useStep, WordsField } from '../release/parts'
import { studioProblem } from '../studio-errors'
import { useUnsentText } from '../unsent'
import { TAG } from './TrialCard'
import { dollars, GOOD, longDate, PROBLEMS, stateForOperators, WAITS } from './trial-words'

const REFRESH_MS = 15_000
/** Somebody who types waits for the end of the word. */
const TYPING_MS = 300
const DAY = 86_400_000
const HEAD = 'px-3 py-2 text-start text-label-sm font-medium text-secondary'
const CELL = 'min-w-0 py-2.5 align-top wrap-anywhere max-md:py-0 md:px-3'

export interface Trials {
  list: TrialsForOperators | null
  error: unknown
  reading: boolean
  /** The words that the list was asked for. */
  find: string
  at: number
  onFind(words: string): void
  onMore(): void
  again(): void
  put(trial: TrialForOperators): void
}

/** The list, read again now and then as long as only its first part is shown. */
export function useTrials(client: StudioClient, isOn: boolean): Trials {
  const [find, setFind] = useState('')
  const [asked, setAsked] = useState('')
  const [kept, setKept] = useState<{ list: TrialsForOperators | null; error: unknown; at: number; of: string }>({ list: null, error: null, at: 0, of: '' })
  /** Later parts are read by hand, and belong to what was searched. */
  const [more, setMore] = useState<{ reading: boolean; has: boolean }>({ reading: false, has: false })
  const turn = useRef(0)
  useEffect(() => {
    if (find.trim() === asked) return
    const timer = setTimeout(() => setAsked(find.trim()), TYPING_MS)
    return () => clearTimeout(timer)
  }, [find, asked])
  const read = useCallback((signal: AbortSignal) => client.call('me.trials.list', { query: { find: asked } }, { signal }), [client, asked])
  const { value, error, reading, again } = useRead(isOn ? read : null)
  useEffect(() => {
    if (reading || !isOn) return
    turn.current++
    setKept((last) => ({ list: value ?? (last.of === asked ? last.list : null), error, at: serverNow(), of: asked }))
    if (value) setMore({ reading: false, has: false })
  }, [reading, value, error, asked, isOn])
  usePeriodicRefresh(() => {
    if (isOn && !reading && !more.has && !more.reading) again()
  }, REFRESH_MS)
  const onMore = useCallback(() => {
    const after = kept.list?.next
    if (!after) return
    const mine = ++turn.current
    setMore((last) => ({ ...last, reading: true }))
    client.call('me.trials.list', { query: { find: kept.of, after } }).then(
      (part) => {
        if (mine !== turn.current) return
        setKept((last) => (last.list ? { ...last, error: null, list: { ...part, trials: [...last.list.trials, ...part.trials] } } : last))
        setMore({ reading: false, has: true })
      },
      (caught: unknown) => {
        if (mine !== turn.current) return
        setKept((last) => ({ ...last, error: caught }))
        setMore((last) => ({ ...last, reading: false }))
      },
    )
  }, [client, kept])
  const put = useCallback((trial: TrialForOperators) => setKept((last) => (last.list ? { ...last, list: { ...last.list, trials: last.list.trials.map((one) => (one.id === trial.id ? trial : one)) } } : last)), [])
  return { list: kept.list, error: kept.error, reading: reading || more.reading, find, at: kept.at, onFind: setFind, onMore, again, put }
}

/** Another operator was faster: what is true now stands in the list. */
const problemOf: ProblemOf = (t, error) => (codeOf(error) === 'conflict' ? { text: t('studio.trial.operators.changed') } : studioProblem(error))

function Refused({ error }: { error: unknown }) {
  const { t } = useTranslation()
  if (error === null) return null
  const problem = problemOf(t, error)
  if ('text' in problem) return <Notice>{problem.text}</Notice>
  return problem.silent ? null : <RequestError problem={problem} />
}

const DAYS = STUDIO_TRIAL_LIMITS.longerDays
/** What was typed as a number of days. Null: it is none that the service takes. */
export const daysOf = (typed: string): number | null => {
  const text = typed.normalize('NFKC').trim()
  const days = /^\d{1,3}$/.test(text) ? Number(text) : 0
  return days >= 1 && days <= DAYS ? days : null
}

interface DialogProps {
  client: StudioClient
  trial: TrialForOperators
  onDone(trial: TrialForOperators, what: 'longer' | 'stop'): void
  onRefused(): void
  onClose(): void
}

const ACTS = {
  longer: { title: 'studio.trial.operators.longer.title', text: 'studio.trial.operators.longer.text', button: 'studio.trial.operators.longer.do' },
  stop: { title: 'studio.trial.operators.stop.title', text: 'studio.trial.operators.stop.text', button: 'studio.trial.operators.stop.do' },
} as const

/** Both ask why: the organisation reads it in its record. The words outlast a session that ends meanwhile. */
export function OperatorDialog({ what, client, trial, onDone, onRefused, onClose }: DialogProps & { what: 'longer' | 'stop' }) {
  const { t } = useTranslation()
  const [typed, setTyped] = useState('7')
  const [reason, setReason] = useUnsentText(`trial.${what}.${trial.id}`)
  const [isAsked, setIsAsked] = useState(false)
  const { busy, error, run } = useStep(onRefused, problemOf)
  const id = useId()
  const days = daysOf(typed)
  const words = reason.trim()
  const isLonger = what === 'longer'
  const act = ACTS[what]
  const isMissing = isAsked && words.length < 3
  const send = () => {
    setIsAsked(true)
    if (words.length < 3 || (isLonger && days === null)) return
    const params = { trialId: trial.id }
    void run(what, async () => {
      const next = await (isLonger ? client.call('me.trials.longer', { params, body: { days: days!, endsAt: trial.endsAt, reason: words } }) : client.call('me.trials.stop', { params, body: { reason: words } }))
      setReason('')
      onDone(next, what)
    })
  }
  const close = () => {
    setReason('')
    onClose()
  }
  const Button = isLonger ? PrimaryButton : DangerButton
  return (
    <SettingsDialog
      name={`studio-trial-${what}`} title={t(act.title, { name: trial.organization })} description={<p>{t(act.text)}</p>} busy={busy !== null} onClose={close} onSubmit={send}
      actions={<><SecondaryButton onClick={close} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><Button type="submit" disabled={busy !== null}>{busy ? t('studio.runtimes.busy') : t(act.button)}</Button></>}
    >
      {isLonger && (
        <TextField
          id={`${id}-days`} label={t('studio.trial.operators.days')} inputMode="numeric" autoComplete="off" maxLength={4} value={typed} disabled={busy !== null} onChange={(event) => setTyped(event.target.value)} className="w-28"
          hint={days === null ? undefined : t('studio.trial.operators.endsThen', { date: longDate(new Date(Date.parse(trial.endsAt) + days * DAY).toISOString()) })}
          error={days === null ? t('studio.trial.operators.daysWrong', { max: DAYS }) : null}
        />
      )}
      <WordsField name="trial-reason" label={t('studio.trial.operators.reason')} hint={t('studio.trial.operators.reasonHint')} value={reason} onChange={setReason} isMissing={isMissing} disabled={busy !== null} maxLength={STUDIO_TRIAL_LIMITS.reason} />
      <Refused error={error} />
    </SettingsDialog>
  )
}

export interface OperatorsViewProps extends Omit<Trials, 'put'> {
  /** What the last press did. */
  said: string | null
  onAct(trial: TrialForOperators, what: 'longer' | 'stop'): void
}

export function OperatorsView({ list, error, reading, find, at, said, onFind, onMore, again, onAct }: OperatorsViewProps) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <section aria-labelledby={`${id}-title`} className={`${CARD} text-label`} data-trial-operators={list?.trials.length} data-ready={list ? '' : undefined}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h2 id={`${id}-title`} className={SECTION_TITLE}>{t('studio.trial.operators.title')}</h2>
        {list && <span className={`${TAG} ${list.forEverybody ? GOOD : WAITS}`} data-trial-for-everybody={list.forEverybody}>{t(list.forEverybody ? 'studio.trial.operators.on' : 'studio.trial.operators.off')}</span>}
      </div>
      {list && <p className="text-label-sm text-secondary" data-trial-places="">{t('studio.trial.operators.places', { count: list.most, open: formatNumber(list.open), most: formatNumber(list.most) })}</p>}
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        <label htmlFor={`${id}-find`} className="text-label-sm font-medium">{t('studio.trial.operators.find')}</label>
        <input id={`${id}-find`} type="search" dir="auto" maxLength={100} value={find} onChange={(event) => onFind(event.target.value)} className={`${FIELD} h-9 min-w-0 flex-1 basis-48 text-label-sm`} data-trial-find="" />
      </div>
      <SaidHere isResult>{said && <p className="text-label-sm" data-trial-said="">{said}</p>}</SaidHere>
      {error !== null && <Problem error={error} onRetry={again} reading={reading} />}
      {!list && error === null && <LoadingRows label={t('studio.trial.loading')} />}
      <SaidHere>{list && list.trials.length === 0 && <p className="py-2" data-trial-none="">{t(find.trim() === '' ? 'studio.trial.operators.none' : 'studio.trial.operators.noneFound')}</p>}</SaidHere>
      {list && list.trials.length > 0 && (
        <table role="table" aria-labelledby={`${id}-title`} className="w-full min-w-0 table-fixed max-md:block">
          <thead role="rowgroup" className="max-md:sr-only">
            <tr role="row">
              <th role="columnheader" scope="col" className={HEAD}>{t('studio.trial.operators.organization')}</th>
              <th role="columnheader" scope="col" className={HEAD}>{t('studio.trial.operators.stateColumn')}</th>
              <th role="columnheader" scope="col" className={`${HEAD} w-32`}>{t('studio.trial.operators.ends')}</th>
              <th role="columnheader" scope="col" className={`${HEAD} w-32`}>{t('studio.trial.operators.cost')}</th>
              <th role="columnheader" scope="col" className={`${HEAD} w-44`}><span className="sr-only">{t('studio.trial.operators.actions')}</span></th>
            </tr>
          </thead>
          <tbody role="rowgroup" className="max-md:block">
            {list.trials.map((trial) => {
              const { id: trialId, organization, state, endsAt, costUsd, problem } = trial
              const isOver = state === 'ended' || state === 'ending'
              return (
                <tr key={trialId} role="row" className="border-t border-border max-md:flex max-md:flex-col max-md:gap-1 max-md:py-3" data-operator-trial={trialId} data-state={state}>
                  <th role="rowheader" scope="row" dir="auto" className={`${CELL} text-start font-medium`}>{organization}</th>
                  <td role="cell" className={CELL}>{stateForOperators(t, trial, at)}{problem && <span className="block text-label-sm text-info">{t(PROBLEMS[problem])}</span>}</td>
                  <td role="cell" className={CELL}><span aria-hidden="true" className="text-label-sm text-secondary md:hidden">{t('studio.trial.operators.ends')}: </span>{formatDate(endsAt)}</td>
                  <td role="cell" className={`${CELL} tabular-nums`}><span aria-hidden="true" className="text-label-sm text-secondary md:hidden">{t('studio.trial.operators.cost')}: </span>{dollars(costUsd)}</td>
                  <td role="cell" className={`${CELL} md:text-end`}>
                    {!isOver && (
                      <span className="inline-flex flex-wrap gap-2 max-md:pt-1 md:justify-end">
                        <SecondaryButton onClick={() => onAct(trial, 'longer')} aria-label={t('studio.trial.operators.longer.of', { name: organization })} className="h-8 px-3 text-label-sm whitespace-nowrap max-md:h-11" data-operator-act="longer">{t('studio.trial.operators.longer.button')}</SecondaryButton>
                        <DangerButton onClick={() => onAct(trial, 'stop')} aria-label={t('studio.trial.operators.stop.of', { name: organization })} className="h-8 px-3 text-label-sm whitespace-nowrap max-md:h-11" data-operator-act="stop">{t('studio.trial.operators.stop.button')}</DangerButton>
                      </span>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
      {list?.next && <MoreButton reading={reading} onMore={onMore} className="self-start" data-trials-more="">{t('studio.trial.operators.more')}</MoreButton>}
    </section>
  )
}

export function OperatorsCard({ client, trials }: { client: StudioClient; trials: Trials }) {
  const { t } = useTranslation()
  const { put, ...shown } = trials
  const [open, setOpen] = useState<{ id: string; what: 'longer' | 'stop'; trial: TrialForOperators } | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  // when another operator was faster, the dialog goes on with what is true now
  const trial = open && (shown.list?.trials.find(({ id }) => id === open.id) ?? open.trial)
  return (
    <>
      <OperatorsView {...shown} said={said} onAct={(one, what) => { setSaid(null); setOpen({ id: one.id, what, trial: one }) }} />
      {open && trial && (
        <OperatorDialog
          client={client} what={open.what} trial={trial} onClose={() => setOpen(null)} onRefused={shown.again}
          onDone={(next, what) => {
            put(next)
            setOpen(null)
            setSaid(what === 'longer' ? t('studio.trial.operators.longer.said', { name: next.organization, date: longDate(next.endsAt) }) : t('studio.trial.operators.stop.said', { name: next.organization }))
          }}
        />
      )}
    </>
  )
}
