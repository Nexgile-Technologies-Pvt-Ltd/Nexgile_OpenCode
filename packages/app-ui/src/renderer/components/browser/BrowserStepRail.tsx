/**
 * BrowserStepRail: the step rail of the Browser panel (BRW-05), the Coding Agent's `StepRail`.
 *
 * Every browser command the agent ran in the browser on screen, as it happens: its words, how long
 * it took and how it ended (Running, Done, Failed, or a Note for something that happened to the
 * session), a small picture of the page after it, and a link to the file it produced (Open the
 * screenshot, Replay the trace, Open the recording, Open the PDF, Open the file). The list follows
 * the newest step unless the user scrolled up to read. Steps are numbered from the browser's
 * first, so once the oldest are let go a line at the top says how many.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert, CircleCheck, ExternalLink, Info, Loader2, X, type LucideIcon } from 'lucide-react'
import {
  BROWSER_STEPS_KEPT,
  droppedStepCount,
  stepDurationLabel,
  stepHostLabel,
  type BrowserStep,
  type BrowserStepStatus,
} from '@nexgile/shared/protocol'
import { cn } from '@/lib/utils'

export interface BrowserStepRailProps {
  steps: BrowserStep[]
  /** Open a file a step produced. */
  onOpenArtifact: (filePath: string) => void
  onClose: () => void
}

const STATUS_ICON: Record<BrowserStepStatus, LucideIcon> = {
  running: Loader2,
  ok: CircleCheck,
  error: CircleAlert,
  note: Info,
}

const STATUS_CLASS: Record<BrowserStepStatus, string> = {
  running: 'text-secondary animate-spin motion-reduce:animate-none',
  ok: 'text-success',
  error: 'text-destructive',
  note: 'text-tertiary',
}

export function BrowserStepRail({ steps, onOpenArtifact, onClose }: BrowserStepRailProps) {
  const { t } = useTranslation()
  const list = React.useRef<HTMLOListElement | null>(null)
  const [stickToEnd, setStickToEnd] = React.useState(true)
  const latest = steps[steps.length - 1]
  const dropped = droppedStepCount(steps)

  React.useEffect(() => {
    const element = list.current
    if (element && stickToEnd) element.scrollTop = element.scrollHeight
  }, [steps.length, latest?.status, latest?.thumbnail, stickToEnd])

  const onScroll = () => {
    const element = list.current
    if (element) setStickToEnd(element.scrollHeight - element.scrollTop - element.clientHeight < 24)
  }

  return (
    <aside
      data-browser-steps=""
      aria-label={t('browser.steps.title')}
      className="flex w-[260px] shrink-0 flex-col border-l border-subtle bg-background text-[0.8125rem] @max-[559px]/browserdock:h-2/5 @max-[559px]/browserdock:w-full @max-[559px]/browserdock:border-l-0 @max-[559px]/browserdock:border-t"
    >
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-subtle pl-3 pr-1">
        <span className="flex min-w-0 flex-1 items-center gap-1.5 font-medium text-foreground">
          {t('browser.steps.title')}
          {steps.length > 0 && <span className="rounded bg-fill-hover px-1.5 text-[0.6875rem] text-secondary">{steps.length}</span>}
        </span>
        <button
          type="button"
          title={t('browser.steps.close')}
          aria-label={t('browser.steps.close')}
          onClick={onClose}
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>

      {steps.length === 0 ? (
        <p className="pane-empty px-3 py-2 text-[0.75rem] text-secondary">{t('browser.steps.empty')}</p>
      ) : (
        <ol ref={list} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto px-2 py-1.5">
          {dropped > 0 && (
            <li data-steps-dropped="" className="px-1.5 pb-1.5 text-[0.75rem] text-secondary">
              {t('browser.steps.dropped', { count: dropped, kept: BROWSER_STEPS_KEPT })}
            </li>
          )}
          {steps.map(step => <StepItem key={step.id} step={step} onOpenArtifact={onOpenArtifact} />)}
        </ol>
      )}
    </aside>
  )
}

function StepItem({ step, onOpenArtifact }: { step: BrowserStep; onOpenArtifact: (filePath: string) => void }) {
  const { t } = useTranslation()
  const Icon = STATUS_ICON[step.status]
  const meta = [
    step.durationMs !== undefined ? stepDurationLabel(step.durationMs) : undefined,
    stepHostLabel(step.url),
  ].filter((part): part is string => !!part)

  return (
    <li
      data-step-status={step.status}
      aria-label={`${step.index}. ${step.label}`}
      className="flex gap-1.5 rounded-md px-1 py-1.5"
    >
      <span className="w-5 shrink-0 pt-px text-right font-mono text-[0.6875rem] text-tertiary" aria-hidden="true">
        {step.status === 'note' ? '' : step.index}
      </span>
      <span role="img" aria-label={t(`browser.steps.status.${step.status}`)} title={t(`browser.steps.status.${step.status}`)} className="shrink-0 pt-px">
        <Icon className={cn('size-3.5', STATUS_CLASS[step.status])} aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <div className={cn('break-words', step.status === 'note' ? 'text-secondary' : 'text-foreground')}>{step.label}</div>
        {meta.length > 0 && <div className="truncate text-[0.6875rem] text-tertiary" title={step.url}>{meta.join(' · ')}</div>}
        {step.summary && (
          <div className={cn('break-words text-[0.75rem]', step.status === 'error' ? 'text-destructive' : 'text-secondary')}>{step.summary}</div>
        )}
        {step.thumbnail && (
          <img
            className="mt-1 max-w-full rounded border border-subtle"
            src={`data:image/jpeg;base64,${step.thumbnail.data}`}
            width={step.thumbnail.width}
            height={step.thumbnail.height}
            alt={t('browser.steps.thumbnailAlt', { index: step.index })}
          />
        )}
        {step.artifact && (
          <button
            type="button"
            title={step.artifact.path}
            onClick={() => onOpenArtifact(step.artifact!.path)}
            className="mt-1 flex h-6 items-center gap-1 rounded px-1 text-[0.75rem] text-accent hover:bg-fill-hover"
          >
            <ExternalLink className="size-3.5" aria-hidden="true" />
            {t(`browser.steps.open.${step.artifact.kind}`)}
          </button>
        )}
      </div>
    </li>
  )
}
