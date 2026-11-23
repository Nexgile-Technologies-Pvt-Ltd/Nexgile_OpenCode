import * as React from "react"
import { useTranslation } from "react-i18next"
import { motion } from "motion/react"
import { CircleAlert } from "lucide-react"
import { StarSpinner } from "@nexgile/ui"
import { TWEEN } from "@nexgile/ui/motion"

/**
 * Format elapsed time: "45s" under a minute, "1:02" for 1+ minutes
 */
export function formatElapsed(seconds: number): string {
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  const remainingSeconds = seconds % 60
  return `${minutes}:${remainingSeconds.toString().padStart(2, '0')}`
}

/** What the run is waiting on from the person: an approval card, or a question / form */
export type ProcessingWaitingFor = 'approval' | 'input'

interface ProcessingIndicatorProps {
  /** Start timestamp (persists across remounts) */
  startTime?: number
  /** Explicit status from the agent (e.g., "Compacting...") */
  statusMessage?: string
  /** What the agent is doing now ("Reading math.js", a command's description) */
  activityLabel?: string
  /** The run is blocked on the person: shown instead of what it is doing */
  waitingFor?: ProcessingWaitingFor
}

/**
 * ProcessingIndicator - the live line while a turn runs (spec §6.4, visual part): a 28px row
 * with a twinkling star (Claude Code's ✻) on the work log's icon column, the status label in
 * secondary and the elapsed time in tertiary tabular figures. A new label fades in (150ms) in
 * place — no crossfade that waits for the old one to leave.
 *
 * As in Claude Code it says what is happening: the step running now ("Editing math.test.js"),
 * "Thinking…" between steps, or — in the app's amber (info) colour — that it waits for an
 * approval or an answer. It is the turn's only live indicator: the work log box no longer holds
 * a "Thinking…" row of its own. It used to cycle random words ("Hmm...", "Cooking..."), which read
 * the same while the run sat on an approval card for half an hour.
 */
export function ProcessingIndicator({ startTime, statusMessage, activityLabel, waitingFor }: ProcessingIndicatorProps) {
  const { t } = useTranslation()
  const [elapsed, setElapsed] = React.useState(0)

  // Update elapsed time every second using provided startTime
  React.useEffect(() => {
    const start = startTime || Date.now()
    // Set initial elapsed immediately
    setElapsed(Math.floor((Date.now() - start) / 1000))

    const interval = setInterval(() => {
      setElapsed(Math.floor((Date.now() - start) / 1000))
    }, 1000)
    return () => clearInterval(interval)
  }, [startTime])

  if (waitingFor) {
    const label = waitingFor === 'approval' ? t('turnCard.waiting.approval') : t('turnCard.waiting.input')
    return (
      <div className="flex min-h-7 min-w-0 items-center gap-2 text-label" role="status">
        <span className="flex size-4 shrink-0 items-center justify-center text-info">
          <CircleAlert className="size-3.5" aria-hidden />
        </span>
        <motion.span
          key={label}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={TWEEN.fast}
          className="min-w-0 truncate rounded-md bg-info-tint px-1.5 py-0.5 font-medium text-info"
        >
          {label}
        </motion.span>
      </div>
    )
  }

  // The agent's own status first (compacting…), then the step running now, else it is thinking
  const displayMessage = statusMessage || activityLabel || t('chat.processing.thinking')

  return (
    <div className="flex min-h-7 min-w-0 items-center gap-2 text-label text-secondary" data-testid="processing-indicator">
      {/* The twinkling star (Claude Code's ✻), on the same column as the work log chevron and row icons */}
      <span className="flex size-4 shrink-0 items-center justify-center">
        <StarSpinner className="text-[15px] text-accent" />
      </span>
      {displayMessage && (
        <motion.span
          key={displayMessage}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={TWEEN.fast}
          className="min-w-0 truncate"
        >
          {displayMessage}
        </motion.span>
      )}
      {elapsed >= 1 && (
        <span className="shrink-0 text-label-sm tabular-nums text-tertiary">
          {formatElapsed(elapsed)}
        </span>
      )}
    </div>
  )
}
