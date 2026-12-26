/**
 * The Browser panel's GIF recording control (BRW-08).
 *
 * Without a recording: a toolbar button, "Record a GIF of this session". While one runs (the
 * user's GIF or the agent's GIF or video): its time, "paused while you drive" while the user has
 * the browser, and a Stop that saves it. The saved file is linked from the step rail and from the
 * toast.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Film, Square } from 'lucide-react'
import { cn } from '@/lib/utils'
import { recordingElapsedNow, recordingTimeLabel, type BrowserRecordingInfo } from '@nexgile/shared/protocol'

export interface BrowserRecordButtonProps {
  recording: BrowserRecordingInfo | undefined
  disabled?: boolean
  busy?: boolean
  onStart: () => void
  onStop: () => void
  /** Wraps a button in the toolbar's tooltip (the panel passes it; kept out so this renders anywhere). */
  withTooltip?: (label: string, button: React.ReactElement) => React.ReactNode
}

const plain = (_label: string, button: React.ReactElement) => button

/** The recording's time, ticking while it runs. */
function useRecordingTime(recording: BrowserRecordingInfo | undefined): string {
  // The info is a snapshot from when it was sent: count on from when it arrived
  const receivedAt = React.useMemo(() => Date.now(), [recording?.startedAt, recording?.paused, recording?.elapsedMs])
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => {
    if (!recording || recording.paused) return
    const timer = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(timer)
  }, [recording?.startedAt, recording?.paused])
  if (!recording) return ''
  return recordingTimeLabel(recordingElapsedNow(recording, receivedAt, Math.max(now, receivedAt)))
}

export function BrowserRecordButton({ recording, disabled, busy, onStart, onStop, withTooltip = plain }: BrowserRecordButtonProps) {
  const { t } = useTranslation()
  const time = useRecordingTime(recording)

  if (!recording) {
    const label = t('browser.toolbar.record')
    return withTooltip(label, (
      <button
        type="button"
        onClick={onStart}
        disabled={disabled || busy}
        aria-label={label}
        data-browser-record="idle"
        className="flex size-8 shrink-0 items-center justify-center rounded-md text-secondary transition-[background-color,color] duration-micro hover:bg-fill-hover hover:text-foreground disabled:pointer-events-none disabled:text-disabled"
      >
        <Film className="size-[17px]" strokeWidth={1.75} />
      </button>
    ))
  }

  const stopLabel = recording.format === 'gif' ? t('browser.toolbar.stopRecording') : t('browser.toolbar.stopVideo')
  const status = recording.paused
    ? t('browser.toolbar.recordingPaused', { time })
    : t('browser.toolbar.recording', { time })
  const owner = recording.by === 'agent' ? t('browser.toolbar.recordingByAgent') : t('browser.toolbar.recordingByYou')
  return (
    <div
      role="status"
      aria-label={owner}
      title={owner}
      data-browser-record={recording.paused ? 'paused' : 'recording'}
      className={cn(
        'flex h-8 shrink-0 items-center gap-1.5 rounded-md pl-2.5 pr-1 text-[0.8125rem]',
        recording.paused ? 'bg-fill-hover text-secondary' : 'bg-destructive-tint text-destructive',
      )}
    >
      <span
        className={cn('size-2 shrink-0 rounded-full', recording.paused ? 'bg-current opacity-60' : 'animate-pulse bg-destructive-solid')}
        aria-hidden="true"
      />
      <span className="whitespace-nowrap tabular-nums" data-browser-record-time>{status}</span>
      {withTooltip(stopLabel, (
      <button
        type="button"
        onClick={onStop}
        disabled={busy}
        aria-label={stopLabel}
        className="flex size-6 items-center justify-center rounded hover:bg-fill-hover disabled:opacity-50"
      >
        <Square className="size-3 fill-current" aria-hidden="true" />
      </button>
      ))}
    </div>
  )
}
