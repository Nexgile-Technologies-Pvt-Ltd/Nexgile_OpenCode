/**
 * DPH-7: the features of a project that have a second page with the same name, what of it would go to the page of the feature, and what keeps
 * two of them apart now; joined for all of them with one press, or one at a time. Below them those that were joined, for as long as that can
 * be taken back.
 *
 * One call for each (`pairs-run.ts`): Stop ends it after the one that is on its way, and closing the page does the same.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, LoaderCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { FeaturePair, FeaturePairs, JoinedFeature } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { formatDate, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { nameProps } from '../../shell/display'
import { PIECE_LOOK, PIECE_SIZE } from '../components/piece-actions'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { featurePath, specPath } from '../paths'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { alongWords, reasonWords, refusedWords } from './pair-words'
import { runEach, type Refused } from './pairs-run'

export type Way = 'join' | 'back'

export interface PairsDialogProps {
  orgSlug: string
  projectKey: string
  list: FeaturePairs
  /** Joins the pair of this spec, or takes this join back. */
  act(way: Way, id: string): Promise<unknown>
  /** Reads the list again. */
  reload(): Promise<unknown>
  onClose(): void
}

interface Run {
  way: Way
  ids: readonly string[]
  done: ReadonlySet<string>
  now: string | null
  isStopping: boolean
  /** The list as it was when somebody pressed: no row moves while one reads how far it is. */
  list: FeaturePairs
}

interface Ended {
  way: Way
  done: number
  of: number
}

export const canJoin = (pair: Pick<FeaturePair, 'reasons'>): boolean => pair.reasons.length === 0

export function PairsDialog({ orgSlug, projectKey, list, act, reload, onClose }: PairsDialogProps) {
  const { t } = useTranslation()
  const [run, setRun] = useState<Run | null>(null)
  const [ended, setEnded] = useState<Ended | null>(null)
  const [refused, setRefused] = useState<ReadonlyMap<string, Refused>>(new Map())
  const [problem, setProblem] = useState<{ words: SpecsProblem; way: Way; left: readonly string[] } | null>(null)
  const isRunning = useRef(false)
  const isStopped = useRef(false)
  const close = useRef<HTMLButtonElement>(null)
  // the page is left in the middle: the one on its way is finished by the server, and no other begins
  useEffect(() => () => void (isStopped.current = true), [])

  const start = async (way: Way, ids: readonly string[]) => {
    if (isRunning.current || ids.length === 0) return
    isRunning.current = true
    isStopped.current = false
    setEnded(null)
    setProblem(null)
    setRefused(new Map())
    setRun({ way, ids, done: new Set(), now: null, isStopping: false, list })
    const done = new Set<string>()
    const tried = new Set<string>()
    const failed = await runEach(ids, (id) => act(way, id), {
      onStart: (id) => setRun((now) => now && { ...now, now: id }),
      onDone(id) {
        done.add(id)
        tried.add(id)
        setRun((now) => now && { ...now, done: new Set(done) })
      },
      onRefused(id, why) {
        tried.add(id)
        setRefused((now) => new Map(now).set(id, why))
      },
      isStopped: () => isStopped.current,
    })
    await reload()
    isRunning.current = false
    setRun(null)
    setEnded({ way, done: done.size, of: ids.length })
    if (failed) setProblem({ words: specsProblem(failed.error), way, left: ids.filter((id) => !tried.has(id)) })
  }

  // the button that was pressed went with its row: the focus stays in the dialog
  useEffect(() => {
    if (ended && isFocusLost()) close.current?.focus()
  }, [ended])

  const stop = () => {
    isStopped.current = true
    setRun((now) => now && { ...now, isStopping: true })
  }
  return (
    <PairsView
      orgSlug={orgSlug}
      projectKey={projectKey}
      list={run?.list ?? list}
      run={run}
      ended={ended}
      refused={refused}
      problem={problem && <SpecsProblemNotice problem={problem.words} onRetry={problem.left.length > 0 ? () => void start(problem.way, problem.left) : undefined} sends />}
      closeRef={close}
      onStart={(way, ids) => void start(way, ids)}
      onStop={stop}
      onClose={onClose}
    />
  )
}

export interface PairsViewProps extends Pick<PairsDialogProps, 'orgSlug' | 'projectKey' | 'list' | 'onClose'> {
  run: Omit<Run, 'list'> | null
  ended: Ended | null
  refused: ReadonlyMap<string, Refused>
  problem: ReactNode
  closeRef?: React.Ref<HTMLButtonElement>
  onStart(way: Way, ids: readonly string[]): void
  onStop(): void
}

function PairsView(props: PairsViewProps) {
  const { t } = useTranslation()
  const { list, run, closeRef, onStart, onStop, onClose } = props
  const free = list.pairs.filter(canJoin).map((pair) => pair.specId)
  const isJoining = run?.way === 'join'
  return (
    <SettingsDialog
      name="feature-pairs"
      title={t('specs.onePage.pairs.title')}
      wide="lg"
      scrollBody
      onClose={onClose}
      busy={run !== null}
      actions={(
        <>
          {run
            ? <SecondaryButton onClick={onStop} aria-disabled={run.isStopping} data-pairs-stop="">{t(run.isStopping ? 'specs.onePage.pairs.stopping' : 'specs.onePage.pairs.stop')}</SecondaryButton>
            : <SecondaryButton ref={closeRef} onClick={onClose} data-pairs-close="">{t('common.close')}</SecondaryButton>}
          {(free.length > 0 || isJoining) && (
            // it keeps the focus while it works, and a second press does nothing
            <PrimaryButton className="gap-2" aria-disabled={run !== null} aria-busy={isJoining || undefined} onClick={() => run === null && onStart('join', free)} data-pairs-join-all={free.length}>
              {isJoining && <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />}
              {isJoining ? t('specs.onePage.pairs.joining') : t('specs.onePage.pairs.joinAll', { count: free.length, formatted: formatNumber(free.length) })}
            </PrimaryButton>
          )}
        </>
      )}
    >
      <PairsBody {...props} />
    </SettingsDialog>
  )
}

const LINK = 'rounded-sm underline underline-offset-2 wrap-anywhere hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'
const ROW = 'flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3'

/** What stands in the dialog (unit tests render it with `react-dom/server`). */
export function PairsBody({ orgSlug, projectKey, list, run, ended, refused, problem, onStart }: Omit<PairsViewProps, 'closeRef' | 'onStop' | 'onClose'>) {
  const { t } = useTranslation()
  const { pairs, joined } = list
  const free = pairs.filter(canJoin).length
  const said = run
    ? t(run.way === 'join' ? 'specs.onePage.pairs.progress.join' : 'specs.onePage.pairs.progress.back', { done: formatNumber(run.done.size), all: formatNumber(run.ids.length) })
    // nothing was done, and the sentence of what went wrong says so
    : ended && !(problem && ended.done === 0) ? endedWords(ended) : ''
  function endedWords({ way, done, of }: Ended): string {
    const values = { count: of, done: formatNumber(done), all: formatNumber(of) }
    if (done === of) return t(way === 'join' ? 'specs.onePage.pairs.ended.joined' : 'specs.onePage.pairs.ended.back', values)
    return t(way === 'join' ? 'specs.onePage.pairs.ended.joinedSome' : 'specs.onePage.pairs.ended.backSome', values)
  }
  const stateOf = (id: string) => (!run?.ids.includes(id) ? null : run.done.has(id) ? 'done' : run.now === id ? 'now' : 'waits')
  return (
    <div className="flex min-w-0 flex-col gap-4 text-label-sm" data-feature-pairs={list.total} data-pairs-joined={list.joinedTotal}>
      <div className="flex flex-col gap-1">
        <p>{t('specs.onePage.twoSentences')}</p>
        {pairs.length > 0 && <p>{t('specs.onePage.pairs.text')}</p>}
      </div>
      <p role="status" data-press-result="" className="font-medium empty:hidden" data-pairs-said="">{said}</p>
      {problem}
      {pairs.length === 0 && joined.length === 0 && <p data-pairs-none="">{t('specs.onePage.pairs.none')}</p>}
      {pairs.length > 0 && (
        <section aria-label={t('specs.onePage.pairs.two')} className="flex min-w-0 flex-col">
          <h3 className="font-semibold">{t('specs.onePage.pairs.two')} <span className="font-normal text-foreground/70">({formatNumber(list.total)})</span></h3>
          {list.total > pairs.length && <p className="text-foreground/70">{t('specs.onePage.pairs.first', { shown: formatNumber(pairs.length), all: formatNumber(list.total) })}</p>}
          <ul className="flex min-w-0 flex-col divide-y divide-border">
            {pairs.map((pair) => (
              <PairRow
                key={pair.specId}
                pair={pair}
                href={featurePath(orgSlug, projectKey, pair.featureName)}
                second={specPath(orgSlug, projectKey, pair.specSlug, 'requirements')}
                state={stateOf(pair.specId)}
                refused={refused.get(pair.specId) ?? null}
                // a single one is joined with the button of the dialog
                onJoin={free > 1 ? () => onStart('join', [pair.specId]) : null}
                isBusy={run !== null}
              />
            ))}
          </ul>
        </section>
      )}
      {joined.length > 0 && (
        <section aria-label={t('specs.onePage.pairs.one')} className="flex min-w-0 flex-col">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <h3 className="font-semibold">{t('specs.onePage.pairs.one')} <span className="font-normal text-foreground/70">({formatNumber(list.joinedTotal)})</span></h3>
            {joined.length > 1 && <SmallButton onClick={() => onStart('back', joined.map((one) => one.joinId))} isBusy={run !== null} data-pairs-back-all={joined.length}>{t('specs.onePage.pairs.backAll', { count: joined.length, formatted: formatNumber(joined.length) })}</SmallButton>}
          </div>
          <p>{t('specs.onePage.pairs.backText')}</p>
          <ul className="flex min-w-0 flex-col divide-y divide-border">
            {joined.map((one) => (
              <JoinedRow key={one.joinId} one={one} href={featurePath(orgSlug, projectKey, one.featureName)} state={stateOf(one.joinId)} refused={refused.get(one.joinId) ?? null} onBack={() => onStart('back', [one.joinId])} isBusy={run !== null} />
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

type RowState = 'waits' | 'now' | 'done' | null

function PairRow({ pair, href, second, state, refused, onJoin, isBusy }: { pair: FeaturePair; href: string; second: string; state: RowState; refused: Refused | null; onJoin: (() => void) | null; isBusy: boolean }) {
  const { t } = useTranslation()
  const against = refused ? refusedWords(t, refused) : pair.reasons.map((reason) => reasonWords(t, reason))
  return (
    <li className={ROW} data-pair={pair.featureName} data-pair-state={state ?? (against.length > 0 ? 'apart' : 'free')}>
      <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1">
        <p className="min-w-0">
          <ShellLink href={href} className={`${LINK} font-medium`}><span {...nameProps(pair.featureTitle, 200)} /></ShellLink>{' '}
          <ShellLink href={second} className={`${LINK} text-foreground/70`} aria-label={t('specs.onePage.pairs.secondOf', { title: pair.specTitle })} data-pair-second="">{t('specs.onePage.pairs.second')}</ShellLink>
        </p>
        <p className="text-foreground/70">{alongWords(t, pair.counts)}</p>
        {pair.isBegun && <p>{t('specs.onePage.pairs.begun')}</p>}
        {pair.approval && <p>{t(pair.approval === 'given' ? 'specs.onePage.pairs.approval.given' : 'specs.onePage.pairs.approval.asked')}</p>}
        <Against sentences={against} />
      </div>
      {state ? <RowMark state={state} words={{ now: t('specs.onePage.pairs.joining'), done: t('specs.onePage.pairs.joined') }} /> : onJoin && pair.reasons.length === 0 && (
        <SmallButton onClick={onJoin} isBusy={isBusy} aria-label={t('specs.onePage.pairs.joinOneOf', { title: pair.featureTitle })} data-pair-join="">{t('specs.onePage.pairs.joinOne')}</SmallButton>
      )}
    </li>
  )
}

function JoinedRow({ one, href, state, refused, onBack, isBusy }: { one: JoinedFeature; href: string; state: RowState; refused: Refused | null; onBack(): void; isBusy: boolean }) {
  const { t } = useTranslation()
  return (
    <li className={ROW} data-joined={one.featureName}>
      <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1">
        <p className="min-w-0"><ShellLink href={href} className={`${LINK} font-medium`}><span {...nameProps(one.featureTitle, 200)} /></ShellLink></p>
        <p className="text-foreground/70">{one.isBeingTakenBack ? t('specs.onePage.pairs.backBegun') : t('specs.onePage.pairs.joinedOn', { date: formatDate(one.joinedAt), until: formatDate(one.until) })}</p>
        <Against sentences={refused ? refusedWords(t, refused) : []} />
      </div>
      {state
        ? <RowMark state={state} words={{ now: t('specs.onePage.pairs.takingBack'), done: t('specs.onePage.pairs.takenBack') }} />
        : <SmallButton onClick={onBack} isBusy={isBusy} aria-label={t('specs.onePage.pairs.backOneOf', { title: one.featureTitle })} data-joined-back="">{t('specs.onePage.pairs.backOne')}</SmallButton>}
    </li>
  )
}

/** Why it cannot be done now, each with what helps. */
function Against({ sentences }: { sentences: readonly string[] }) {
  if (sentences.length === 0) return null
  return <ul className="flex min-w-0 flex-col gap-0.5 border-s-2 border-info ps-2" data-pair-against={sentences.length}>{sentences.map((words) => <li key={words} className="wrap-anywhere">{words}</li>)}</ul>
}

function RowMark({ state, words }: { state: Exclude<RowState, null>; words: { now: string; done: string } }) {
  const { t } = useTranslation()
  return (
    <span className={`inline-flex min-h-8 shrink-0 items-center gap-1.5 ${state === 'done' ? 'text-success' : 'text-foreground/70'}`} data-pair-mark={state}>
      {state === 'done' && <Check aria-hidden="true" className="size-4 shrink-0" />}
      {state === 'now' && <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />}
      {state === 'waits' ? t('specs.onePage.pairs.waits') : words[state]}
    </span>
  )
}

/** Beside a row: as high as a thumb needs it on a phone. It keeps the focus while another one works. */
function SmallButton({ isBusy, onClick, children, ...rest }: { isBusy: boolean; onClick(): void; children: string } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onClick' | 'children'>) {
  return <SecondaryButton className={`${PIECE_SIZE} ${PIECE_LOOK.small}`} aria-disabled={isBusy} onClick={() => !isBusy && onClick()} {...rest}>{children}</SecondaryButton>
}
