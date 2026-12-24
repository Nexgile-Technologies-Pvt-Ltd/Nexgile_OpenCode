import * as React from "react"
import { useTranslation } from "react-i18next"
import { History, Undo2 } from "lucide-react"
import { UserMessageAction, type UserMessageEdit } from "@nexgile/ui"
import { toast } from "sonner"
import type { CheckpointRestorePreview, CheckpointRestoreOutcome, SessionCheckpoint } from "@nexgile/shared/protocol"
import { Button } from "@/components/ui/button"
import { FilePath } from "@/components/ui/file-path"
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
 * A prompt with a checkpoint gets a Restore action (files and conversation back to before it) and
 * Edit (the same, then the edited words are sent in its place); the latest turn, when it changed
 * files, gets a Revert action (files only).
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

interface CheckpointRestoreDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  sessionId: string
  messageId: string
  title: string
  description: string
  confirmLabel: string
  /** Runs the restore (or the edit); the dialog stays open and busy until it settles */
  onConfirm: () => Promise<void>
}

/**
 * The confirmation before files and conversation go back to before a message: what it does and the
 * files that will change. Restore and Edit (which restores, then sends the edited words) both ask it.
 */
function CheckpointRestoreDialog({ open, onOpenChange, sessionId, messageId, title, description, confirmLabel, onConfirm }: CheckpointRestoreDialogProps) {
  const { t } = useTranslation()
  const [preview, setPreview] = React.useState<CheckpointRestorePreview | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)

  useRegisterModal(open, () => onOpenChange(false))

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

  const confirm = async () => {
    setBusy(true)
    try {
      await onConfirm()
    } finally {
      setBusy(false)
    }
  }

  const actionLabel = (action: "write" | "delete" | "skip") =>
    action === "write"
      ? t("chat.checkpoint.fileWillRestore")
      : action === "delete"
        ? t("chat.checkpoint.fileWillDelete")
        : t("chat.checkpoint.fileSkipped")

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="pt-2 text-left">{description}</DialogDescription>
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
                  <FilePath path={change.displayPath} title={change.path} className="font-mono text-caption" />
                  <span className={cn("shrink-0 text-label-sm", change.action === "delete" ? "text-destructive" : "text-secondary")}>
                    {actionLabel(change.action)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button variant="primary" onClick={() => void confirm()} disabled={busy || !!error || !preview}>
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Restore action beside Copy and Edit under a user message, with a confirmation that lists the files that will change. */
export function RestoreCheckpointAction({ sessionId, messageId, disabled }: RestoreCheckpointActionProps) {
  const { t } = useTranslation()
  const [open, setOpen] = React.useState(false)

  const handleRestore = async () => {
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
    }
  }

  return (
    <>
      <UserMessageAction
        icon={<History aria-hidden />}
        label={t("chat.checkpoint.restore")}
        aria-label={t("chat.checkpoint.restoreAria")}
        title={t("chat.checkpoint.restoreTooltip")}
        disabled={disabled}
        data-state={open ? "open" : undefined}
        onClick={() => setOpen(true)}
      />
      <CheckpointRestoreDialog
        open={open}
        onOpenChange={setOpen}
        sessionId={sessionId}
        messageId={messageId}
        title={t("chat.checkpoint.dialogTitle")}
        description={t("chat.checkpoint.dialogDescription")}
        confirmLabel={t("chat.checkpoint.confirmRestore")}
        onConfirm={handleRestore}
      />
    </>
  )
}

/**
 * Edit for a user message with a checkpoint, as in Claude: the shared bubble opens the words in a
 * box, and Send takes files and conversation back to before the message and sends the edited words
 * in its place. When files would change it asks first, with Restore's confirmation; backing out of
 * it keeps the box open. Returns the bubble's `edit` and the dialog to render beside it.
 */
export function useCheckpointEdit(target: { sessionId: string; messageId: string; disabled?: boolean } | undefined): {
  edit: UserMessageEdit | undefined
  dialog: React.ReactNode
} {
  const { t } = useTranslation()
  const [pending, setPending] = React.useState<{ text: string; settle: (error?: Error) => void } | null>(null)

  const send = React.useCallback(async (text: string) => {
    if (!target) return
    const outcome = await window.electronAPI.sessionCommand(target.sessionId, { type: "editCheckpointMessage", messageId: target.messageId, text })
    if (outcome.failed.length > 0) toast.error(t("toast.checkpointRestorePartial"), { description: failureDescription(outcome) })
  }, [target?.sessionId, target?.messageId, t]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!target) return { edit: undefined, dialog: null }

  const edit: UserMessageEdit = {
    disabled: target.disabled,
    onSubmit: async (text) => {
      if (!text.trim()) throw new Error(t("chat.checkpoint.editEmpty"))
      const preview = await window.electronAPI.sessionCommand(target.sessionId, { type: "previewCheckpointRestore", messageId: target.messageId })
      if (preview.changes.length === 0) return send(text)
      // Files would change: the same confirmation as Restore; Cancel keeps the box open
      await new Promise<void>((resolve, reject) => setPending({ text, settle: (error) => (error ? reject(error) : resolve()) }))
    },
  }

  const dialog = (
    <CheckpointRestoreDialog
      open={!!pending}
      onOpenChange={(open) => {
        if (open || !pending) return
        pending.settle(new Error(""))
        setPending(null)
      }}
      sessionId={target.sessionId}
      messageId={target.messageId}
      title={t("chat.checkpoint.editDialogTitle")}
      description={t("chat.checkpoint.editDialogDescription")}
      confirmLabel={t("chat.checkpoint.confirmEdit")}
      onConfirm={async () => {
        if (!pending) return
        try {
          await send(pending.text)
          pending.settle()
        } catch (err) {
          pending.settle(err instanceof Error ? err : new Error(String(err)))
        }
        setPending(null)
      }}
    />
  )
  return { edit, dialog }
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
        // The accessible name holds the visible "Undo" (WCAG 2.5.3, axe's label-content-name-mismatch)
        aria-label={t("chat.checkpoint.undoAria")}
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
