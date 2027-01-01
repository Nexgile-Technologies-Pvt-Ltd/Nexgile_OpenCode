/**
 * What the look back at a chat or a thread says (WIS-6, docs/cloud/look-back.md): where its time and its money went, what went well, the detour, what a person
 * corrected, and what to take over for the next time. The numbers are counted from the record; a model only writes the words.
 */
import { useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, Loader2 } from 'lucide-react'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { LOOK_BACK_LIMITS, type Correction, type Detour, type LookBackView, type Place } from '@nexgile/shared/look-back/types'
import { Info_Alert } from '@/components/info'
import { TextWithCode } from '@/components/projects/threads/TextWithCode'
import { Button } from '@/components/ui/button'
import { useRoleAllows } from '@/host'
import { ipcErrorMessage } from '@/lib/ipc-error'
import { cn } from '@/lib/utils'
import { detourWords, goodWords, stretchName, usedWords, useSays, type LookBackSays } from './look-back-words'
import { ProposalRows, StepLink, TakenRows } from './Proposals'
import { TimeLine } from './TimeLine'
import { useAnswers, useLookBack, type LookBackPage } from './use-look-back'

const Card = ({ children, className, ...rest }: { children: ReactNode; className?: string; 'data-testid'?: string; 'aria-labelledby'?: string }) => (
  <section className={cn('rounded-lg bg-raised p-4 shadow-elev-1 wrap-anywhere', className)} {...rest}>{children}</section>
)
const Loading = ({ text }: { text: string }) => <p role="status" className="flex items-center gap-2 text-label-sm text-secondary"><Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />{text}</p>

interface Props {
  workspaceId: string
  sessionId: string
  /** The chat works now. */
  isWorking: boolean
  /** The heading of the numbers, where nothing above them says "Look back" yet. */
  title?: string
  onStep: (place: Place) => void
}

export function LookBackPanel({ workspaceId, sessionId, isWorking, title, onStep }: Props) {
  const { t } = useTranslation()
  const page = useLookBack(workspaceId, sessionId, isWorking)
  const { view, error, refresh } = page
  return (
    <div className="@container space-y-3" data-testid="look-back" data-look-words={view?.words.state}>
      {error !== null && (
        <Info_Alert variant="error" role="alert" data-testid="look-back-not-read">
          <Info_Alert.Description>{t('lookBack.notRead', { reason: ipcErrorMessage(error) })}</Info_Alert.Description>
          <Button size="sm" variant="secondary" className="mt-2" onClick={() => void refresh()}>{t('common.retry')}</Button>
        </Info_Alert>
      )}
      {view === undefined && error === null && <Loading text={t('common.loading')} />}
      {view === null && <p role="status" className="text-label text-secondary">{t('lookBack.off')}</p>}
      {view && <View workspaceId={workspaceId} view={view} page={page} title={title} onStep={onStep} />}
    </div>
  )
}

function View({ workspaceId, view, page, title, onStep }: Pick<Props, 'workspaceId' | 'title' | 'onStep'> & { view: LookBackView; page: LookBackPage }) {
  const { t } = useTranslation()
  const says = useSays()
  const ids = useId()
  const next = useRef<HTMLHeadingElement>(null)
  const answers = useAnswers(workspaceId, page.refresh)
  const { numbers, cost, words, proposals, taken } = view
  const { detours, corrections } = numbers
  const isShort = numbers.steps < LOOK_BACK_LIMITS.fewSteps && detours.length === 0 && corrections.length === 0
  const sums = [
    says.duration(numbers.ms),
    ...(cost.hasNoPrice ? [t('lookBack.noPrice')] : [says.money(cost.total, true)]),
    ...(view.isMerged ? [t('lookBack.merged')] : []),
  ].join(' · ')
  return (
    <>
      <Card aria-labelledby={`${ids}-numbers`} data-testid="look-back-numbers">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <h3 id={`${ids}-numbers`} className="text-label-lg font-semibold text-foreground">{title ?? t('lookBack.how')}</h3>
          <span className="text-label-sm text-secondary tabular-nums" data-testid="look-back-sums">{sums}</span>
        </div>
        {isShort ? <p className="text-label text-secondary" data-testid="look-back-short">{t(view.isWorking ? 'lookBack.stillWorking' : 'lookBack.short', { count: numbers.steps })}</p> : (
          <div className="space-y-4">
            <TimeLine line={numbers.line} sums={numbers.sums} says={says} />
            <div className="grid gap-x-5 gap-y-3 @min-[24rem]:grid-cols-2">
              <div className="space-y-1" data-testid="look-back-good">
                <h4 className="text-label font-semibold text-foreground">{t('lookBack.good.title')}</h4>
                <p dir="auto" className="text-label text-secondary"><TextWithCode text={words.good || numbers.good.map(fact => goodWords(fact, t)).join(' ') || t('lookBack.good.none')} /></p>
              </div>
              <div className="space-y-1" data-testid="look-back-detour">
                <h4 className="text-label font-semibold text-foreground">{t('lookBack.detour')}</h4>
                <Detours detours={detours} words={words.detour} says={says} onStep={onStep} />
              </div>
            </div>
            {corrections.length > 0 && <Corrections corrections={corrections} onStep={onStep} />}
            <Told view={view} says={says} onAgain={page.tryAgain} />
            <Costs view={view} says={says} onStep={onStep} />
          </div>
        )}
      </Card>
      {(proposals.length > 0 || taken.length > 0) && (
        <Card aria-labelledby={`${ids}-next`} className="pb-1.5" data-testid="look-back-next">
          <h3 ref={next} id={`${ids}-next`} tabIndex={-1} className="text-label-lg font-semibold text-foreground outline-none">{t('lookBack.next')}</h3>
          {proposals.length > 0 ? (
            <ProposalRows
              proposals={proposals} isWorkstream={!!view.projectId} sessionOf={() => view.sessionId} workspaceId={workspaceId} answers={answers}
              onAnswered={() => requestAnimationFrame(() => next.current?.focus())} foot={({ at }) => <StepLink place={at} onStep={onStep} />}
            />
          ) : <p className="py-3 text-label text-secondary">{t('lookBack.allDecided')}</p>}
          <TakenRows taken={taken} workspaceId={workspaceId} answers={answers} />
        </Card>
      )}
    </>
  )
}

function Detours({ detours, words, says, onStep }: { detours: readonly Detour[]; words: string; says: LookBackSays; onStep: (place: Place) => void }) {
  const { t } = useTranslation()
  if (detours.length === 0) return <p dir="auto" className="text-label text-secondary"><TextWithCode text={words || t('lookBack.noDetour')} /></p>
  // The model's words are about the first ones; the others are said as they were counted
  return (
    <ul className="space-y-1.5 text-label text-secondary">
      {detours.map((detour, index) => (
        <li key={detour.id}>
          <TextWithCode text={index === 0 && words ? words : detourWords(detour, t)} />
          {!(index === 0 && words) && detour.why && <> <TextWithCode text={t('lookBack.itSaid', { why: detour.why })} /></>}
          {' '}<span className="whitespace-nowrap text-label-sm tabular-nums">{says.duration(detour.ms)}</span>{' '}
          <StepLink place={detour} onStep={onStep} />
        </li>
      ))}
    </ul>
  )
}

function Corrections({ corrections, onStep }: { corrections: readonly Correction[]; onStep: (place: Place) => void }) {
  const { t } = useTranslation()
  return (
    <div className="space-y-1" data-testid="look-back-corrections">
      <h4 className="text-label font-semibold text-foreground">{t('lookBack.corrected')}</h4>
      <ul className="space-y-1 text-label text-secondary">
        {corrections.map(one => (
          <li key={one.id} data-correction={one.kind}>
            <TextWithCode text={one.kind === 'said' ? t('memoryTidy.quote', { text: one.text }) : t(({ stopped: 'lookBack.stopped', refused: 'lookBack.refused', plan: 'lookBack.planBack' } as const)[one.kind], { text: one.text })} />{' '}
            <StepLink place={one} onStep={onStep} />
          </li>
        ))}
      </ul>
    </div>
  )
}

/** What the words are missing, and why; and time that is in none of the sums. */
function Told({ view: { words, isWorking, numbers }, says, onAgain }: { view: LookBackView; says: LookBackSays; onAgain: () => Promise<void> }) {
  const { t } = useTranslation()
  const mayAsk = useRoleAllows(RPC_CHANNELS.lookBack.MAKE)
  const { state, trouble } = words
  const says_ = [
    isWorking ? t('lookBack.isWorking') : '',
    numbers.breaks.times > 0 ? t('lookBack.breaks', { count: numbers.breaks.times, time: says.duration(numbers.breaks.ms) }) : '',
    state === 'small' ? t('lookBack.words.small') : state === 'none' ? t('lookBack.words.none') : '',
    state !== 'failed' ? '' : t(({
      busy: 'lookBack.words.busy', slow: 'lookBack.words.slow', shape: 'lookBack.words.shape', thought: 'lookBack.words.thought', budget: 'lookBack.words.budget', ended: 'lookBack.words.ended', away: 'lookBack.words.away',
    } as const)[trouble ?? 'away']),
  ].filter(Boolean)
  if (says_.length === 0 && state !== 'asking') return null
  return (
    <div role="status" className="space-y-1 text-label-sm text-secondary" data-testid="look-back-told">
      {state === 'asking' && !isWorking && <Loading text={t('lookBack.words.asking')} />}
      {says_.map(line => <p key={line}>{line}</p>)}
      {state === 'failed' && !isWorking && mayAsk && <Button size="sm" variant="secondary" onClick={() => void onAgain()}>{t('lookBack.askAgain')}</Button>}
    </div>
  )
}

/** The same as the line and the sum above, step by step. */
function Costs({ view: { numbers, cost }, says, onStep }: { view: LookBackView; says: LookBackSays; onStep: (place: Place) => void }) {
  const { t } = useTranslation()
  const [isOpen, setIsOpen] = useState(false)
  const body = useId()
  const money = (usd: number) => (cost.hasNoPrice ? '–' : says.money(usd))
  // A chat from before the look back: nobody wrote down what a step cost
  const moneyOf = (usd: number) => (usd === 0 && numbers.restUsd > 0 ? '–' : money(usd))
  const rows: { name: string; usd: number; ms?: number }[] = [
    ...(numbers.others.steps > 0 ? [{ name: t('lookBack.costs.others', { count: numbers.others.steps }), usd: numbers.others.usd, ms: numbers.others.ms }] : []),
    ...(numbers.restUsd > 0 ? [{ name: t('lookBack.costs.rest'), usd: numbers.restUsd }] : []),
    ...(cost.subtasks > 0 ? [{ name: t('lookBack.costs.subtasks'), usd: cost.subtasks }] : []),
    ...(cost.checks > 0 ? [{ name: t('lookBack.costs.checks'), usd: cost.checks }] : []),
  ]
  const cell = 'py-1.5 text-end tabular-nums whitespace-nowrap ps-3'
  return (
    <div>
      <button type="button" aria-expanded={isOpen} aria-controls={body} className="-mx-1.5 flex min-h-control items-center gap-1.5 rounded-md px-1.5 text-label-sm font-medium text-secondary hover:bg-fill-hover hover:text-foreground" onClick={() => setIsOpen(before => !before)} data-testid="look-back-costs">
        <ChevronDown className={cn('size-3.5 shrink-0 motion-safe:transition-transform', !isOpen && '-rotate-90')} aria-hidden="true" />
        {t('lookBack.costs.title')}
      </button>
      <div id={body} hidden={!isOpen}>
        {isOpen && (
          <table className="mt-1 w-full text-label-sm text-secondary" data-testid="look-back-table">
            <thead>
              <tr className="border-b border-separator text-start">
                <th scope="col" className="py-1.5 text-start font-medium">{t('lookBack.costs.step')}</th>
                <th scope="col" className={cn(cell, 'font-medium')}>{t('lookBack.costs.time')}</th>
                <th scope="col" className={cn(cell, 'font-medium')}>{t('lookBack.costs.cost')}</th>
              </tr>
            </thead>
            <tbody>
              {numbers.dearest.map(step => (
                <tr key={step.id} className="border-b border-separator align-top">
                  <td className="py-1.5">
                    <StepLink place={step} onStep={onStep} /> <span>{stretchName(step.does, t)}</span>
                    <span dir="auto" className="line-clamp-2 text-tertiary wrap-anywhere">{usedWords(step)}</span>
                  </td>
                  <td className={cell}>{says.duration(step.ms)}</td>
                  <td className={cell}>{moneyOf(step.usd)}</td>
                </tr>
              ))}
              {rows.map(row => (
                <tr key={row.name} className="border-b border-separator align-top">
                  <th scope="row" className="py-1.5 text-start font-normal">{row.name}</th>
                  <td className={cell}>{row.ms === undefined ? '' : says.duration(row.ms)}</td>
                  <td className={cell}>{moneyOf(row.usd)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="font-medium text-foreground">
                <th scope="row" className="py-1.5 text-start font-medium">{t('lookBack.costs.all')}</th>
                <td className={cell}>{says.duration(numbers.workedMs)}</td>
                <td className={cell} data-testid="look-back-total">{money(cost.total)}</td>
              </tr>
              {cost.aside > 0 && (
                <tr>
                  <th scope="row" className="py-1.5 text-start font-normal">{t('lookBack.costs.aside')}</th>
                  <td />
                  <td className={cell}>{money(cost.aside)}</td>
                </tr>
              )}
            </tfoot>
          </table>
        )}
      </div>
    </div>
  )
}
