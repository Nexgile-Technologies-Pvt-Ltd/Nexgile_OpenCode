import * as React from "react"
import { useTranslation } from "react-i18next"
import { cn } from "@/lib/utils"
import { CHAT_LAYOUT } from "@/config/layout"
import { AlertTriangle, CircleAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useAtomValue } from "jotai"
import { sessionMetaMapAtom } from "@/atoms/sessions"
import { useOptionalAppShellContext } from "@/context/AppShellContext"
import { navigate, routes } from "@/lib/navigate"
import { getSessionTitle } from "@/utils/session"
import { CraftAgentsSymbol } from "@/components/icons/CraftAgentsSymbol"
import { waitingDescendants } from "@/lib/waiting-descendants"

/** Keep delegated permission requests discoverable while the parent waits. */
export function WaitingChildApprovals({ sessionId }: { sessionId: string }) {
  const { t } = useTranslation()
  const shell = useOptionalAppShellContext()
  const metas = useAtomValue(sessionMetaMapAtom)
  const pendingPermissions = shell?.pendingPermissions
  const waiting = React.useMemo(() => pendingPermissions
    ? waitingDescendants(sessionId, metas, pendingPermissions)
    : [], [sessionId, metas, pendingPermissions])
  if (!waiting.length) return null
  return (
    <div role="status" className={cn(CHAT_LAYOUT.maxWidth, 'mx-auto flex w-full flex-col gap-2 px-4 py-2')}>
      {waiting.map(meta => (
        <button key={meta.id} type="button"
          onClick={() => navigate(routes.view.allSessions(meta.id))}
          className="flex min-w-0 items-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-left text-label hover:bg-fill-hover">
          <CircleAlert aria-hidden className="size-4 shrink-0 text-info" />
          <span className="shrink-0">{t('chat.waiting')}</span>
          <span className="truncate">{getSessionTitle(meta)}</span>
        </button>
      ))}
    </div>
  )
}

/**
 * Transcript placeholder while messages lazy-load: the shape of a short exchange (bubble,
 * work log line, answer lines). Shown through useDelayedLoading — only after 200ms, then for
 * at least 400ms — so fast loads go straight to content.
 */
export function TranscriptSkeleton() {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-5" role="status" aria-label={t('common.loading')}>
      <Skeleton className="ml-auto h-10 w-1/2 rounded-xl" />
      <div className="flex flex-col gap-2.5">
        <Skeleton className="h-4 w-40" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-11/12" />
          <Skeleton className="h-4 w-3/5" />
        </div>
      </div>
      <Skeleton className="ml-auto h-10 w-2/5 rounded-xl" />
      <div className="flex flex-col gap-2.5">
        <Skeleton className="h-4 w-48" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-4/5" />
        </div>
      </div>
    </div>
  )
}

interface TranscriptLoadErrorProps {
  error: string
  onRetry?: () => void
  isRetrying?: boolean
}

/** Message load failure (instead of an infinite spinner): inline error marker + Retry. */
export function TranscriptLoadError({ error, onRetry, isRetrying = false }: TranscriptLoadErrorProps) {
  const { t } = useTranslation()
  return (
    <div className="flex h-64 items-center justify-center px-4">
      <div className="flex max-w-sm min-w-0 gap-2.5 rounded-md border-l-2 border-destructive bg-destructive-tint px-3 py-2.5">
        <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />
        <div className="min-w-0 flex-1">
          <div className="text-label font-semibold text-destructive">{t("chat.failedToLoadConversation")}</div>
          <p className="mt-0.5 break-words text-label leading-5 text-foreground">{error}</p>
          {onRetry && (
            <Button
              variant="primary"
              size="sm"
              className="mt-2"
              onClick={onRetry}
              disabled={isRetrying}
            >
              {isRetrying ? t("common.retrying") : t("common.retry")}
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}

/** Loaded transcript that produced no renderable turns (unsupported history format). */
export function NoRenderableMessages() {
  const { t } = useTranslation()
  return (
    <div className="flex h-64 items-center justify-center px-4">
      <div className="flex max-w-sm min-w-0 gap-2.5 rounded-md bg-fill-hover px-3 py-2.5">
        <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-tertiary" />
        <div className="min-w-0 flex-1">
          <div className="text-label font-semibold text-foreground">{t("chat.noRenderableMessages")}</div>
          <p className="mt-0.5 text-label leading-5 text-secondary">{t("chat.noRenderableMessagesHint")}</p>
        </div>
      </div>
    </div>
  )
}

/** Empty state for compact mode (popover embedding): conversational prompt, centered. `question` is what a window that adds something asks. */
export function CompactEmptyState({ question }: { question?: string }) {
  const { t } = useTranslation()
  return (
    <div className="pointer-events-none absolute inset-0 flex select-none flex-col items-center justify-center gap-1">
      <span className="text-label text-secondary">{question ?? t("editPopover.whatToChange")}</span>
      <span className="text-label-sm text-tertiary">{t("editPopover.justDescribe")}</span>
    </div>
  )
}

/**
 * A new, empty chat in the app (not EditPopover): the transcript's display moment (design spec §7.8,
 * serif only at display size). The composer stays where it is; `children` (the suggestion chips)
 * sit under the copy and take clicks, the rest of the overlay lets them through. In a low window, or with
 * large letters, there is more of it than room: then it begins at the top and scrolls.
 */
export function NewChatEmptyState({ compact = false, sessionId, children }: { compact?: boolean; sessionId?: string; children?: React.ReactNode }) {
  const { t } = useTranslation()
  // Desktop: a quiet centre — the app mark, the sessions waiting on the user, then the starters
  if (!compact) {
    return (
      <div className="pointer-events-none absolute inset-0 flex select-none flex-col items-center justify-center-safe gap-3 overflow-y-auto px-6 *:shrink-0">
        <CraftAgentsSymbol className="mb-1 h-7 text-accent" />
        <WaitingSessionCards excludeSessionId={sessionId} />
        {children && <div className="pointer-events-auto mt-2 flex justify-center">{children}</div>}
      </div>
    )
  }
  return (
    <div className="pointer-events-none absolute inset-0 flex select-none flex-col items-center justify-center-safe gap-2 overflow-y-auto px-6 text-center *:shrink-0">
      <h2 className={cn('pointer-events-auto font-serif text-foreground', compact ? 'text-title' : 'text-display')}>{t('chat.newChatTitle')}</h2>
      <p className="pointer-events-auto max-w-md text-label text-secondary">{t('chat.newChatSubtitle')}</p>
      {children && <div className="pointer-events-auto mt-4 flex justify-center">{children}</div>}
    </div>
  )
}

/** Most sessions to list as waiting in the new-session centre */
const WAITING_CARDS_MAX = 3

/**
 * One card per session of this workspace that waits on the user (a permission or plan prompt is
 * pending) — "Waiting <title>"; a click opens it.
 */
function WaitingSessionCards({ excludeSessionId }: { excludeSessionId?: string }) {
  const { t } = useTranslation()
  const shell = useOptionalAppShellContext()
  const metas = useAtomValue(sessionMetaMapAtom)
  const waiting = React.useMemo(() => {
    if (!shell) return []
    return [...shell.pendingPermissions.entries()]
      .filter(([id, requests]) => requests.length > 0 && id !== excludeSessionId)
      .map(([id]) => metas.get(id))
      .filter((m): m is NonNullable<typeof m> =>
        !!m && !m.hidden && !m.isArchived && (!shell.activeWorkspaceId || m.workspaceId === shell.activeWorkspaceId))
      .sort((a, b) => (b.lastMessageAt ?? 0) - (a.lastMessageAt ?? 0))
      .slice(0, WAITING_CARDS_MAX)
  }, [shell, metas, excludeSessionId])

  return (
    <>
      {waiting.map(meta => (
        <button
          key={meta.id}
          type="button"
          onClick={() => navigate(routes.view.allSessions(meta.id))}
          className="pointer-events-auto flex h-[3.25rem] w-[min(400px,100%)] items-center gap-1.5 rounded-xl border border-border bg-background px-4 text-left text-[0.9375rem] text-foreground transition-[background-color] duration-micro hover:bg-fill-hover"
        >
          <span className="shrink-0 text-info">{t('chat.waiting')}</span>
          <span className="min-w-0 truncate">{getSessionTitle(meta)}</span>
        </button>
      ))}
    </>
  )
}

/** Hint above the first rendered turn when older turns are paged out. */
export function EarlierMessagesHint({ count }: { count: number }) {
  const { t } = useTranslation()
  return (
    <div className="select-none py-1 text-center text-label-sm text-tertiary">
      ↑ {t('chat.scrollUpForEarlier', { count })}
    </div>
  )
}
