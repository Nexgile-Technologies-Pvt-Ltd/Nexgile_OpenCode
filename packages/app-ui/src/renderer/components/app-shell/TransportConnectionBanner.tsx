import * as React from 'react'
import i18n from 'i18next'
import { useTranslation } from 'react-i18next'
import { OFFLINE_CLOSE_REASON, RESTING_CLOSE_REASON } from '@nexgile/shared/protocol'
import { Button } from '@/components/ui/button'
import type { TransportConnectionState } from '../../../shared/types'
import { TITLE_BAR_CAPTION_INSET, TITLE_BAR_STOPLIGHT_INSET } from './TitleBar'

/** Nothing can be read from the server now. */
export function isConnectionGone(state: TransportConnectionState | null): boolean {
  if (!state || state.mode === 'local') return false
  return state.status !== 'connected' && state.status !== 'idle'
}

/** A connection that the page let rest itself is no trouble, unless it does not come back. */
export function shouldShowTransportConnectionBanner(state: TransportConnectionState | null): boolean {
  return isConnectionGone(state) && (state?.lastClose?.reason !== RESTING_CLOSE_REASON || !!state.lastError)
}

export interface TransportBannerCopy {
  title: string
  description: string
  showRetry: boolean
  tone: 'warning' | 'error' | 'info'
  /** HND-05: the banner offers Sign in (a cloud workspace whose sign-in ended) in place of Retry. */
  signIn?: boolean
}

/**
 * HND-05: the runner gateway's close codes (PLT-08's `GATEWAY_CLOSE_CODES` in @nexgile/platform-client; a test keeps
 * them equal) that the desktop words for a cloud workspace.
 */
export const GATEWAY_CLOSE = { starting: 4101, unavailable: 4102, rateLimited: 4105, sessionEnded: 4106 } as const
/** MCH-9: the 4102 of a workspace on a customer's machine that has no connection now. */
const MACHINE_AWAY_REASON = 'workspace_machine_away'
/** HND-05: `session_ended` reasons about this workspace's access, not the sign-in (PLT-08's re-check). */
const ACCESS_REASONS = ['access_removed', 'role_changed']

/**
 * HND-05: the copy for a cloud workspace's connection (the window shows one opened from Nexgile Cloud), by the
 * gateway's close code: 4101 Starting your workspace, 4102 Workspace unavailable (or its machine is away), 4105 too many connections, 4106
 * Sign in again (or no access), and a token the main process could not give (the account needs a sign-in).
 */
export function getCloudWorkspaceBannerCopy(state: TransportConnectionState): TransportBannerCopy {
  if (state.lastError?.code === 'TOKEN_UNAVAILABLE') {
    return { title: i18n.t('transport.cloud.signInAgain'), description: state.lastError.message, showRetry: false, signIn: true, tone: 'error' }
  }
  const code = state.lastClose?.code
  const reason = state.lastClose?.reason ?? ''
  if (code === GATEWAY_CLOSE.starting) {
    return { title: i18n.t('transport.cloud.starting'), description: i18n.t('transport.cloud.startingDesc'), showRetry: true, tone: 'info' }
  }
  if (code === GATEWAY_CLOSE.unavailable && reason === MACHINE_AWAY_REASON) {
    return { title: i18n.t('transport.cloud.machineAway'), description: i18n.t('transport.cloud.machineAwayDesc'), showRetry: true, tone: 'warning' }
  }
  if (code === GATEWAY_CLOSE.unavailable) {
    return { title: i18n.t('transport.cloud.unavailable'), description: i18n.t('transport.cloud.unavailableDesc'), showRetry: true, tone: 'error' }
  }
  if (code === GATEWAY_CLOSE.rateLimited) {
    return { title: i18n.t('transport.cloud.limited'), description: i18n.t('transport.cloud.limitedDesc'), showRetry: true, tone: 'warning' }
  }
  if (code === GATEWAY_CLOSE.sessionEnded && ACCESS_REASONS.includes(reason)) {
    return { title: i18n.t('transport.cloud.noAccess'), description: i18n.t('transport.cloud.noAccessDesc'), showRetry: true, tone: 'error' }
  }
  if (code === GATEWAY_CLOSE.sessionEnded && reason !== 'token_expired') {
    return { title: i18n.t('transport.cloud.signInAgain'), description: i18n.t('transport.cloud.signInAgainDesc'), showRetry: false, signIn: true, tone: 'error' }
  }
  if (state.status === 'connecting') {
    return { title: i18n.t('transport.cloud.connecting'), description: i18n.t('transport.cloud.connectingDesc'), showRetry: false, tone: 'info' }
  }
  if (reason === OFFLINE_CLOSE_REASON) {
    return { title: i18n.t('transport.cloud.offline'), description: i18n.t('transport.cloud.offlineDesc'), showRetry: false, tone: 'warning' }
  }
  return {
    title: state.status === 'failed' ? i18n.t('transport.cloud.failed') : i18n.t('transport.cloud.reconnecting'),
    description: i18n.t('transport.cloud.reconnectingDesc'),
    showRetry: true,
    tone: 'warning',
  }
}

export function getTransportBannerCopy(state: TransportConnectionState, options: { cloud?: boolean } = {}): TransportBannerCopy {
  if (options.cloud) return getCloudWorkspaceBannerCopy(state)
  switch (state.status) {
    case 'connecting':
      return {
        title: i18n.t('transport.connecting'),
        description: i18n.t('transport.connectingDesc', { url: state.url }),
        showRetry: false,
        tone: 'info',
      }

    case 'reconnecting': {
      const retry = state.nextRetryInMs != null ? i18n.t('transport.retryIn', { ms: state.nextRetryInMs }) : i18n.t('transport.retrying')
      return {
        title: i18n.t('transport.reconnecting'),
        description: i18n.t('transport.reconnectingDesc', { reason: getFailureReason(state), retry, attempt: state.attempt }),
        showRetry: true,
        tone: 'warning',
      }
    }

    case 'failed':
      return {
        title: i18n.t('transport.failed'),
        description: getFailureReason(state),
        showRetry: true,
        tone: 'error',
      }

    case 'disconnected':
      return {
        title: i18n.t('transport.disconnected'),
        description: getFailureReason(state),
        showRetry: true,
        tone: 'warning',
      }

    default:
      return {
        title: i18n.t('transport.defaultStatus'),
        description: getFailureReason(state),
        showRetry: true,
        tone: 'info',
      }
  }
}

function getFailureReason(state: TransportConnectionState): string {
  const err = state.lastError
  if (err) {
    if (err.kind === 'auth') return i18n.t('transport.authFailed')
    if (err.kind === 'protocol') return i18n.t('transport.protocolMismatch')
    if (err.kind === 'timeout') return i18n.t('transport.timeout', { url: state.url })
    if (err.kind === 'network') return i18n.t('transport.networkError', { url: state.url })
    return err.message
  }

  if (state.lastClose?.code != null) {
    const reason = state.lastClose.reason ? i18n.t('transport.wsClosedReason', { reason: state.lastClose.reason }) : ''
    return i18n.t('transport.wsClosedWithCode', { code: state.lastClose.code, reason })
  }

  return i18n.t('transport.waitingForConnection')
}

export function TransportConnectionBanner({
  state,
  onRetry,
  cloud = false,
  onSignIn,
}: {
  state: TransportConnectionState
  onRetry: () => void
  /** HND-05: the connection is a cloud workspace's (its own copy, and Sign in when the sign-in ended). */
  cloud?: boolean
  onSignIn?: () => void
}) {
  const { t } = useTranslation()
  const copy = getTransportBannerCopy(state, { cloud })
  const ref = React.useRef<HTMLDivElement>(null)

  // HND-05: on desktop the banner is the window's top row and pushes the panels down; the title-bar controls that
  // float over the panels' header row move down with them (TitleBar's TITLE_BAR_TOP), or they would cover Retry
  // and Sign in.
  React.useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const root = document.documentElement
    const report = () => root.style.setProperty('--shell-banner-height', `${Math.ceil(element.getBoundingClientRect().height)}px`)
    const observer = new ResizeObserver(report)
    observer.observe(element)
    report()
    return () => {
      observer.disconnect()
      root.style.removeProperty('--shell-banner-height')
    }
  }, [])

  const toneClasses = copy.tone === 'error'
    ? 'border-destructive/30 bg-destructive/10 text-destructive'
    : copy.tone === 'warning'
      ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
      : 'border-accent/30 bg-accent-tint text-accent'

  return (
    // Its ends clear the window's own controls (macOS traffic lights, Windows caption buttons), and it drags the
    // window as the title row under it does
    <div
      ref={ref}
      className={`shell-banner titlebar-drag-region shrink-0 border-b py-2 ${toneClasses}`}
      style={{ '--banner-stoplight': `${TITLE_BAR_STOPLIGHT_INSET}px`, '--banner-caption': `${TITLE_BAR_CAPTION_INSET}px` } as React.CSSProperties}
      role="status"
      data-testid="transport-banner"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="break-words text-sm font-medium">{copy.title}</p>
          {/* In the colour of the page's words: a paler tone of the banner's own colour is too weak to read */}
          <p className="break-words text-xs text-foreground">{copy.description}</p>
        </div>
        {copy.showRetry && (
          <Button size="sm" variant="outline" onClick={onRetry} className="titlebar-no-drag h-7 shrink-0 pointer-coarse:h-11">
            {t('common.retry')}
          </Button>
        )}
        {copy.signIn && onSignIn && (
          <Button size="sm" variant="outline" onClick={onSignIn} className="titlebar-no-drag h-7 shrink-0 pointer-coarse:h-11" data-testid="transport-sign-in">
            {t('transport.cloud.signIn')}
          </Button>
        )}
      </div>
    </div>
  )
}
