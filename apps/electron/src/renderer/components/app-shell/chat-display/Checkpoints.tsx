import * as React from "react"
import { useTranslation } from "react-i18next"
import { History, Undo2 } from "lucide-react"
import { toast } from "sonner"
import type { CheckpointRestorePreview, CheckpointRestoreOutcome, SessionCheckpoint } from "@nexgile/shared/protocol"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useRegisterModal } from "@/context/ModalContext"
import { cn } from "@/lib/utils"

/**
 * Per-prompt checkpoints in the transcript (KR-107 Restore, KR-108 Revert).
 *
 * The server keeps a checkpoint for each prompt with the files the edit tools touched in its turn.
 * A prompt with a checkpoint gets a Restore action (files and conversation back to before it);
 * the latest turn, when it changed files, gets a Revert action (files only).
 */

/** Loads the session's checkpoints and reloads them when the transcript or processing state changes. */
export function useSessionCheckpoints(sessionId: string | undefined, reloadKey: string): Map<string, SessionCheckpoint> {
  const [checkpoints, setCheckpoints] = React.useState<Map<string, SessionCheckpoint>>(() => new Map())

  React.useEffect(() => {
    if (!sessionId) {
      setCheckpoints(new Map())
      return
    }
    let cancelled = false
    window.electronAPI.sessionCommand(sessionId, { type: "listCheckpoints" })
      .then((list) => {
        if (cancelled || !Array.isArray(list)) return
        setCheckpoints(new Map(list.map(c => [c.messageId, c])))
      })
      .catch(() => {
        // An older server without checkpoints, or a session that is gone: no actions.
        if (!cancelled) setCheckpoints(new Map())
      })
    return () => { cancelled = true }
  }, [sessionId, reloadKey])

  return checkpoints
}

function failureDescription(outcome: CheckpointRestoreOutcome): string | undefined {
  return outcome.failed.length > 0 ? outcome.failed.map(f => `${f.path}: ${f.error}`).join("\n") : undefined
}

interface RestoreCheckpointActionProps {
  sessionId: string
  messageId: string
  disabled?: boolean
}

/** Restore action beside Copy under a user message, with a confirmation that lists the files that will change. */
export function RestoreCheckpointAction({ sessionId, messageId, disabled }: RestoreCheckpointActionProps) {
  const { t } = useTranslation()
  const [open, setOpen] = React.useState(false)
  const [preview, setPreview] = React.useState<CheckpointRestorePreview | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [restoring, setRestoring] = React.useState(false)

  useRegisterModal(open, () => setOpen(false))

  React.useEffect(() => {
    if (!open) return
    let cancelled = false
    setPreview(null)
    setError(null)
    window.electronAPI.sessionCommand(sessionId, { type: "previewCheckpointRestore", messageId })
      .then((result) => { if (!cancelled) setPreview(result) })
      .catch((err) => { if (!cancelled) setError(err instanceof Error ? err.message : String(err)) })
    return () => { cancelled = true }
  }, [open, sessionId, messageId])

  const handleRestore = async () => {
    setRestoring(true)
    try {
      const outcome = await window.electronAPI.sessionCommand(sessionId, { type: "restoreCheckpoint", messageId })
      setOpen(false)
      if (outcome.failed.length > 0) {
        toast.error(t("toast.checkpointRestorePartial"), { description: failureDescription(outcome) })
      } else {
        toast.success(t("toast.checkpointRestored"))
      }
    } catch (err) {
      toast.error(t("toast.couldNotRestoreCheckpoint"), {
        description: err instanceof Error ? err.message : String(err),
      })
    } finally {
      setRestoring(false)
    }
  }

  const actionLabel = (action: "write" | "delete" | "skip") =>
    action === "write"
      ? t("chat.checkpoint.fileWillRestore")
      : action === "delete"
        ? t("chat.checkpoint.fileWillDelete")
        : t("chat.checkpoint.fileSkipped")

  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        aria-label={t("chat.checkpoint.restoreAria")}
        title={t("chat.checkpoint.restoreTooltip")}
        disabled={disabled}
        onClick={() => setOpen(true)}
        data-touch-reveal="true"
        // Revealed with Copy beside it, on hover of the user message (UserMessageBubble's group)
        className="text-secondary opacity-0 transition-opacity duration-micro ease-out-subtle group-hover/user-message:opacity-100 group-hover/user-message:duration-instant focus-visible:opacity-100 data-[state=open]:opacity-100"
      >
        <History aria-hidden />
        {t("chat.checkpoint.restore")}
      </Button>
      <Dialog open={open} onOpenChange={(next) => !restoring && setOpen(next)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("chat.checkpoint.dialogTitle")}</DialogTitle>
            <DialogDescription className="pt-2 text-left">
              {t("chat.checkpoint.dialogDescription")}
            </DialogDescription>
          </DialogHeader>
          {error ? (
            <p className="text-label text-destructive">{error}</p>
          ) : !preview ? (
            <p className="text-label text-secondary">{t("chat.checkpoint.checkingFiles")}</p>
          ) : preview.changes.length === 0 ? (
            <p className="text-label text-secondary">{t("chat.checkpoint.noFileChanges")}</p>
          ) : (
            <div className="space-y-1.5">
              <p className="text-label font-medium">{t("chat.checkpoint.filesThatChange")}</p>
              <ul aria-label={t("chat.checkpoint.filesThatChange")} className="max-h-60 space-y-1 overflow-y-auto">
                {preview.changes.map(change => (
                  <li key={change.path} className="flex min-w-0 items-baseline justify-between gap-3 text-label">
                    <span className="min-w-0 truncate font-mono text-caption" title={change.path}>{change.displayPath}</span>
                    <span className={cn("shrink-0 text-label-sm", change.action === "delete" ? "text-destructive" : "text-secondary")}>
                      {actionLabel(change.action)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={restoring}>
              {t("common.cancel")}
            </Button>
            <Button variant="primary" onClick={handleRestore} disabled={restoring || !!error || !preview}>
              {t("chat.checkpoint.confirmRestore")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

interface RevertTurnActionProps {
  sessionId: string
  checkpoint: SessionCheckpoint
  disabled?: boolean
  /** `button`: just "Undo", for the turn's changes card (as in Claude Code); `line`: the count and Revert */
  variant?: 'line' | 'button'
}

/** Revert action at the end of the latest turn: undoes that turn's file changes, keeps the conversation. */
export function RevertTurnAction({ sessionId, checkpoint, disabled, variant = 'line' }: RevertTurnActionProps) {
  const { t } = useTranslation()
  const [reverting, setReverting] = React.useState(false)
  const count = checkpoint.files.length

  const handleRevert = async () => {
    setReverting(true)
    try {
      const outcome = await window.electronAPI.sessionCommand(sessionId, { type: "revertLatestTurn" })
      if (outcome.failed.length > 0) {
        toast.error(t("toast.checkpointRevertPartial"), { description: failureDescription(outcome) })
      }
    } catch (err) {
      toast.error(t("toast.couldNotRevertChanges"), {
        description: err instanceof Error ? err.message : String(err),
      })
    } finally {
      setReverting(false)
    }
  }

  if (variant === 'button') {
    return (
      <Button
        variant="ghost"
        size="sm"
        className="-mr-2 shrink-0"
        aria-label={t("chat.checkpoint.revertAria")}
        title={t("chat.checkpoint.revertTooltip")}
        disabled={disabled || reverting}
        onClick={handleRevert}
      >
        <Undo2 aria-hidden />
        {t("chat.checkpoint.undo")}
      </Button>
    )
  }

  return (
    <div className="mt-1 flex min-w-0 items-center gap-2 text-label-sm text-tertiary">
      <span
        className="min-w-0 truncate"
        title={checkpoint.files.map(f => f.displayPath).join("\n")}
      >
        {t("chat.checkpoint.turnChangedFiles", { count })}
      </span>
      <Button
        variant="ghost"
        size="sm"
        aria-label={t("chat.checkpoint.revertAria")}
        title={t("chat.checkpoint.revertTooltip")}
        disabled={disabled || reverting}
        onClick={handleRevert}
      >
        <Undo2 aria-hidden />
        {t("chat.checkpoint.revert")}
      </Button>
    </div>
  )
}
