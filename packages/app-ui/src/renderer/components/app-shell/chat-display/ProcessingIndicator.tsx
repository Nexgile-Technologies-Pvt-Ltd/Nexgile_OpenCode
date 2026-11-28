import * as React from "react"
import { useTranslation } from "react-i18next"
import { motion } from "motion/react"
import { CircleAlert } from "lucide-react"
import { StarSpinner } from "@nexgile/ui"
import { TWEEN } from "@nexgile/ui/motion"
import { withEllipsis } from "@nexgile/shared/sessions/spinner-verbs"
import { rotatingVerb, useSpinnerVerbs } from "@/lib/spinner-verbs"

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
  /** The to-do in progress, by its active form ("Running the tests"): the work between steps */
  activeTodo?: string
  /** The run is blocked on the person: shown instead of what it is doing */
  waitingFor?: ProcessingWaitingFor
}

/**
 * ProcessingIndicator - the live line while a turn runs (spec §6.4, visual part): a 28px row
 * with a twinkling star (Claude Code's ✻) on the work log's icon column, the status label in
 * secondary and the elapsed time in tertiary tabular figures. A new label fades in (150ms) in
 * place — no crossfade that waits for the old one to leave.
 *
 * As Claude Code's spinner it says what is happening, the work first: the agent's status
 * (compacting), the step running now ("Editing math.test.js"), the to-do in progress by its active
 * form ("Running the tests…"), else one of the working words ("Cogitating…", "Noodling…"), a new
 * random one every few seconds while it works (Settings → Appearance → Working words adds to the
 * list or replaces it). In the app's amber (info) colour it says instead that
 * the run waits for an approval or an answer, so no word sits there while a card waits. It is the
 * turn's only live indicator: the work log box holds no "Thinking…" row of its own.
 */
export function ProcessingIndicator({ startTime, statusMessage, activityLabel, activeTodo, waitingFor }: ProcessingIndicatorProps) {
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

  // The working word for this moment of the request: a new one every few seconds. Hooks stay above
  // the waiting branch: a turn that starts waiting for approval must not render fewer hooks
  const words = useSpinnerVerbs()
  const [mountedAt] = React.useState(() => Date.now())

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

  const verb = rotatingVerb(String(startTime ?? mountedAt), elapsed, words)

  // The work first: the agent's own status (compacting…), the step running now, the to-do in
  // progress; else the request's word
  const displayMessage = statusMessage
    || activityLabel
    || (activeTodo?.trim() ? withEllipsis(activeTodo) : '')
    || (verb ? withEllipsis(verb) : t('chat.processing.thinking'))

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
