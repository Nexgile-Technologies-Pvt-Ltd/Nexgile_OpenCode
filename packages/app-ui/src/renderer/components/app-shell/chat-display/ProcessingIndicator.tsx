import * as React from "react"
import type { TFunction } from "i18next"
import { useTranslation } from "react-i18next"
import { motion } from "motion/react"
import { CircleAlert } from "lucide-react"
import type { Session } from "@nexgile/protocol/dto"
import { StarSpinner, type AssistantTurn } from "@nexgile/ui"
import { TWEEN } from "@nexgile/ui/motion"
import { withEllipsis } from "@nexgile/shared/sessions/spinner-verbs"
import { RPC_CHANNELS } from "@nexgile/shared/protocol"
import { hostNow } from "@nexgile/ui/host-clock"
import { useRoleAllows } from "@/host"
import { cn } from "@/lib/utils"
import { waitingKey } from "@/lib/pending-inputs"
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

/** After this long without anything from the model, the live line says so instead of a working word. */
export const MODEL_QUIET_AFTER_S = 60

/**
 * True when the person should hear that nothing has come from the model yet: for a minute, with no step running and
 * no status of the agent's own (a retry, a compaction) that says more. Thinking the model does not show counts as
 * nothing yet, because nothing of it reaches the chat.
 */
export function modelIsQuiet(quietSince: number | undefined, now: number, busy: boolean): boolean {
  return quietSince !== undefined && !busy && now - quietSince >= MODEL_QUIET_AFTER_S * 1000
}

/** What has reached the chat of a turn, as a word that changes with every step, its result and piece of the answer. */
export function turnProgress(turn: Pick<AssistantTurn, 'activities' | 'response'>): string {
  const finished = turn.activities.filter(activity => activity.status !== 'running' && activity.status !== 'pending').length
  const written = turn.activities.reduce((sum, activity) => sum + (activity.content?.length ?? 0), 0)
  return [turn.activities.length, finished, written, turn.response?.text.length ?? 0].join(':')
}

/** The parts of the live line that come from the chat's status and its last turn. */
export function statusParts(
  status: Session['currentStatus'],
  lastTurn: Pick<AssistantTurn, 'activities' | 'response'> | undefined,
  t: TFunction,
): Pick<ProcessingIndicatorProps, 'statusMessage' | 'modelWork' | 'progress'> {
  const progress = lastTurn ? turnProgress(lastTurn) : undefined
  if (status?.statusType === 'waiting_for_memory') return { statusMessage: t('chat.processing.waitingForMemory'), progress }
  if (status?.statusType === 'waiting_for_tools') return { statusMessage: t('chat.processing.startingTools', { names: status.message }), progress }
  if (status?.statusType !== 'model_at_work') return { statusMessage: status?.message, progress }
  return {
    modelWork: status.message === 'writing' ? t('chat.processing.writing') : t('chat.processing.thinking'),
    progress: `${progress ?? ''}@${status.at ?? 0}`,
  }
}

/** What the run is waiting on from the person: an approval card, or a question / form */
export type ProcessingWaitingFor = 'approval' | 'input'

interface ProcessingIndicatorProps {
  /** Start timestamp (persists across remounts) */
  startTime?: number
  /** Explicit status from the agent (e.g., "Compacting...") */
  statusMessage?: string
  /** What the model does that the chat cannot show yet: it thinks, or writes a long tool call */
  modelWork?: string
  /** What the agent is doing now ("Reading math.js", a command's description) */
  activityLabel?: string
  /** The to-do in progress, by its active form ("Running the tests"): the work between steps */
  activeTodo?: string
  /** The run is blocked on the person: shown instead of what it is doing */
  waitingFor?: ProcessingWaitingFor
  /** What waits for a yes at the person's own computer, in words (CLI-7) */
  waitingThere?: string
  /**
   * Changes whenever something of the turn reaches the chat (a step, its result, a piece of the answer) or the model
   * is heard to be at work. Undefined
   * while nothing has come since the person's message.
   */
  progress?: string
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
 * list or replaces it). A model that thinks or writes one step for long is said to do so. When nothing has come from the model for a minute it says that, and what the
 * person can do. In the app's amber (info) colour it says instead that
 * the run waits for an approval or an answer, so no word sits there while a card waits. It is the
 * turn's only live indicator: the work log box holds no "Thinking…" row of its own.
 */
export function ProcessingIndicator({ startTime, statusMessage, modelWork, activityLabel, activeTodo, waitingFor, waitingThere, progress }: ProcessingIndicatorProps) {
  const { t } = useTranslation()
  const [elapsed, setElapsed] = React.useState(0)

  // Update elapsed time every second using provided startTime
  React.useEffect(() => {
    const start = startTime || hostNow()
    // Set initial elapsed immediately
    setElapsed(Math.floor((hostNow() - start) / 1000))

    const interval = setInterval(() => {
      setElapsed(Math.floor((hostNow() - start) / 1000))
    }, 1000)
    return () => clearInterval(interval)
  }, [startTime])

  // The working word for this moment of the request: a new one every few seconds. Hooks stay above
  // the waiting branch: a turn that starts waiting for approval must not render fewer hooks
  const words = useSpinnerVerbs()
  const mayAnswer = useRoleAllows(RPC_CHANNELS.sessions.RESPOND_TO_PERMISSION)
  const [mountedAt] = React.useState(() => hostNow())

  // Since when nothing has come: the person's message, or the last thing that reached the chat (a chat opened in the
  // middle of a turn starts counting then). A status that went away counts too: the model was asked only after it
  const [lastProgress, setLastProgress] = React.useState({ progress, statusMessage, at: hostNow(), hadStatus: false })
  if (lastProgress.progress !== progress || lastProgress.statusMessage !== statusMessage) {
    setLastProgress({ progress, statusMessage, at: hostNow(), hadStatus: lastProgress.hadStatus || lastProgress.statusMessage !== undefined })
  }

  const label = waitingFor ? t(waitingKey(waitingFor, mayAnswer)) : waitingThere
  if (label) {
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
          className={cn('min-w-0 rounded-md bg-info-tint px-1.5 py-0.5 font-medium text-info', waitingFor ? 'truncate' : 'wrap-anywhere')}
        >
          {label}
        </motion.span>
      </div>
    )
  }

  const verb = rotatingVerb(String(startTime ?? mountedAt), elapsed, words)

  // The work first: the agent's own status (compacting…), the step running now, the to-do in
  // progress; else the request's word
  const quiet = modelIsQuiet(progress === undefined && !lastProgress.hadStatus ? startTime : lastProgress.at, hostNow(), Boolean(statusMessage || activityLabel))
  const displayMessage = statusMessage
    || activityLabel
    || (quiet ? t('chat.processing.noReplyYet') : '')
    || modelWork
    || (activeTodo?.trim() ? withEllipsis(activeTodo) : '')
    || (verb ? withEllipsis(verb) : t('chat.processing.thinking'))

  return (
    <div className="flex min-h-7 min-w-0 items-center gap-2 text-label text-secondary" data-testid="processing-indicator">
      {/* The twinkling star (Claude Code's ✻), on the same column as the work log chevron and row icons */}
      <span className="flex size-4 shrink-0 items-center justify-center">
        <StarSpinner className="text-[0.9375rem] text-accent" />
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
