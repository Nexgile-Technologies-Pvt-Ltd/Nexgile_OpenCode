/** The same workflow as a nested list, with the same steps, words, marks and side pages. It fits on a phone, and a screen reader reads it. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { TriangleAlert } from 'lucide-react'
import { factsInWords, kindWord, laneWords, startWords } from './facts'
import type { PictureLane, PictureStep } from './picture'
import { FactIcon, Mark, type StepsViewProps } from './PictureView'
import { iconOf, START_ICON } from './shapes'

interface ListProps extends Omit<StepsViewProps, 'active'> {
  /** Everything about a step, below it when it is open. */
  renderDetails(step: PictureStep): ReactNode
}

function Step({ step, ...props }: ListProps & { step: PictureStep }) {
  const { context, words, open, found, onActive, onOpen, renderDetails } = props
  const word = words.get(step.key)
  const Icon = iconOf(step.known)
  const isWrong = step.circle !== null || step.findings.length > 0
  return (
    <li className="flex min-w-0 flex-col gap-2">
      <button
        type="button"
        aria-expanded={step.key === open}
        onFocus={() => onActive(step.key)}
        onClick={() => onOpen(step.key)}
        className={`flex w-full min-w-0 flex-col items-start gap-1 rounded-lg border p-3 text-start outline-none focus-visible:ring-2 focus-visible:ring-accent ${isWrong ? 'border-destructive' : 'border-[color:var(--border-control)]'} ${found.has(step.key) ? 'bg-[color-mix(in_srgb,var(--accent-solid)_14%,var(--surface-raised))]' : 'bg-raised hover:bg-sunken'} ${step.key === open ? 'ring-2 ring-accent' : ''}`}
        data-step={step.id}
        data-step-key={step.key}
        data-step-kind={step.known ?? 'unknown'}
        data-found={found.has(step.key) || undefined}
      >
        <span className="flex min-w-0 items-center gap-1.5 text-label-sm font-medium text-secondary">
          <Icon aria-hidden="true" className="size-4 shrink-0" />{kindWord(context.t, step)}
          {word && <Mark word={word} />}
          {isWrong && <TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-destructive" />}
        </span>
        <span dir="auto" className="w-full min-w-0 text-label font-semibold wrap-anywhere">{step.title || context.t('studio.canvas.noTitle')}</span>
        {factsInWords(context, step).map(({ name, text }) => (
          <span key={name} dir="auto" className={`w-full min-w-0 text-label-sm wrap-anywhere ${name === 'circle' || name === 'finding' ? 'text-destructive' : 'text-secondary'}`} data-fact={name}><FactIcon name={name} />{text}</span>
        ))}
      </button>
      {step.key === open && renderDetails(step)}
      {[...step.lanes, ...(step.failure ? [step.failure] : [])].map((lane) => <Lane key={lane.key} {...props} lane={lane} />)}
    </li>
  )
}

function Lane({ lane, isWhole = false, ...props }: ListProps & { lane: PictureLane; isWhole?: boolean }) {
  const { title, when } = laneWords(props.context, lane, isWhole)
  return (
    <section aria-label={[title, when].filter(Boolean).join(', ') || props.context.t('studio.canvas.lane.inside')} className={`ms-2 flex min-w-0 flex-col gap-2 border-s-2 ps-3 sm:ms-4 sm:ps-4 ${lane.kind === 'failure' ? 'border-dashed border-destructive' : 'border-[color:var(--border-control)]'}`} data-lane={lane.kind}>
      {title && (
        <div dir="auto" className="min-w-0 wrap-anywhere">
          <p className="text-label font-semibold">{title}</p>
          {when && <p className="text-label-sm text-secondary">{when}</p>}
        </div>
      )}
      <Steps {...props} steps={lane.steps} />
    </section>
  )
}

function Steps({ steps, ...props }: ListProps & { steps: readonly PictureStep[] }) {
  if (steps.length === 0) return <p className="text-label-sm text-secondary">{props.context.t('studio.canvas.lane.empty')}</p>
  return <ol role="list" className="flex min-w-0 flex-col gap-2">{steps.map((step) => <Step key={step.key} {...props} step={step} />)}</ol>
}

export function ListView(props: ListProps) {
  const { t } = useTranslation()
  const { picture } = props
  return (
    <div role="group" aria-label={t('studio.canvas.listOf', { title: picture.title })} className="min-w-0 flex-1 bg-navigator p-3 sm:p-4 min-[50rem]:min-h-0 min-[50rem]:overflow-y-auto" data-canvas-list="">
      <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-3">
        <div className="min-w-0 rounded-lg border border-[color:var(--border-control)] bg-raised p-3">
          <p className="flex items-center gap-1.5 text-label-sm font-medium text-secondary"><START_ICON aria-hidden="true" className="size-4" />{t('studio.canvas.start.word')}</p>
          {startWords(t, picture.value).map((words) => <p key={words} dir="auto" className="text-label wrap-anywhere">{words}</p>)}
        </div>
        <Steps {...props} steps={picture.main.steps} />
        {picture.failure && <Lane {...props} lane={picture.failure} isWhole />}
      </div>
    </div>
  )
}
