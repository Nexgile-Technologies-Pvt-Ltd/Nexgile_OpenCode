import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Ban, Hand, Lock, RefreshCw, Square, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { PermissionRisk } from '@nexgile/core/types'
import { COMPUTER_USE_PERMISSION_TYPE, ENTIRE_SCREEN_APP } from '@nexgile/shared/computer-use/types'
import type { PermissionRequest as PermissionRequestType } from '../../../../../shared/types'
import type { PermissionResponse } from './types'
import { getDismissibleLayerBridge } from '@/lib/dismissible-layer-bridge'
import {
  DECISION_ACTION,
  DecisionActions,
  DecisionBody,
  DecisionCard,
  DecisionDetails,
  DecisionFoot,
  DecisionHeader,
  DecisionPreview,
  DecisionSpacer,
  type DecisionTone,
} from './DecisionCard'

interface PermissionRequestProps {
  request: PermissionRequestType
  onResponse: (response: PermissionResponse) => void
  /** When true, the composer slot (InputContainer) draws the card material and ring */
  unstyled?: boolean
  /** Stop the agent's turn; a computer-use prompt shows a Stop button while the agent works. */
  onStop?: () => void
  /** Whether Escape may answer this card (false for a measured copy or an unfocused panel). */
  keyboardActive?: boolean
}

/**
 * PermissionRequest - Self-contained structured input for permission approval
 *
 * Decision-card anatomy (spec §7.6): hand icon tile + "Permission required", the tool and its
 * description, decision-model risk chips (destructive ring + tile when present), the command in
 * a sunken well (scrollable), then Allow (primary) · Always Allow (secondary, only when there is
 * something to remember) · Deny (ghost).
 */
export function PermissionRequest({ request, onResponse, unstyled = false, onStop, keyboardActive = true }: PermissionRequestProps) {
  const { t } = useTranslation()
  // Decision-model risk badges (opt-in, informational). Literal keys keep the i18n coverage check effective.
  const riskLabels: Record<PermissionRisk, string> = {
    deletes: t('chat.permissionRisk.deletes'),
    sends: t('chat.permissionRisk.sends'),
    publishes: t('chat.permissionRisk.publishes'),
    credentials: t('chat.permissionRisk.credentials'),
    system: t('chat.permissionRisk.system'),
    spends: t('chat.permissionRisk.spends'),
  }

  // Risks a newer server may send that this client has no label for are left out.
  const risks = (request.risks ?? []).filter((risk) => Object.hasOwn(riskLabels, risk))
  // Always-ask class (issue #12): permanent deletion or a protected path. Asks in every mode, never remembered.
  const alwaysAsk = request.alwaysAsk
  const canRemember = request.canRemember !== false && !alwaysAsk
  const tone: DecisionTone = risks.length > 0 || alwaysAsk ? 'danger' : 'info'
  // Computer use asks per app: "Allow" lasts for the session, "Always Allow" saves the app in Settings.
  const isComputerUse = request.type === COMPUTER_USE_PERMISSION_TYPE
  const title = !isComputerUse
    ? t('chat.permissionRequired')
    : request.appName === ENTIRE_SCREEN_APP
      ? t('chat.computerUseScreenTitle')
      : t('chat.computerUsePermissionTitle', { app: request.appName ?? '' })

  const handleAllow = () => {
    onResponse({ type: 'permission', allowed: true, alwaysAllow: false })
  }

  const handleAlwaysAllow = () => {
    onResponse({ type: 'permission', allowed: true, alwaysAllow: true })
  }

  const handleDeny = () => {
    onResponse({ type: 'permission', allowed: false, alwaysAllow: false })
  }

  // Computer use: Escape denies, like closing the prompt. The prompt is a dismissible layer, so the
  // app's own Escape handling (a double Escape stops the turn) leaves the first Escape to it.
  const denyRef = useRef(handleDeny)
  denyRef.current = handleDeny
  useEffect(() => {
    if (!isComputerUse || !keyboardActive) return
    const bridge = getDismissibleLayerBridge()
    if (!bridge) return
    return bridge.registerLayer({
      id: `computer-use-prompt-${request.requestId}`,
      type: 'custom',
      close: () => denyRef.current(),
    })
  }, [isComputerUse, keyboardActive, request.requestId])

  // "Always Deny" (issue #13): saves a deny rule (e.g. `git push *`) to the workspace permissions.json
  const denyRule = request.denyRule
  const handleAlwaysDeny = () => {
    onResponse({ type: 'permission', allowed: false, alwaysAllow: false, alwaysDeny: true })
  }

  return (
    <DecisionCard tone={tone} standalone={!unstyled} data-tutorial="permission-banner">
      {/* Content - grows to fill available space and scrolls before actions disappear */}
      <DecisionBody>
        <DecisionHeader
          tone={tone}
          icon={tone === 'danger' ? <TriangleAlert /> : <Hand />}
          title={title}
        />
        <DecisionDetails>
          <p className="text-label text-secondary">
            <span className="font-medium text-foreground">{t('chat.permissionTool')}</span>{' '}
            <span className="font-mono text-mono-ui text-foreground">{request.toolName}</span>
            <br />
            {request.description}
          </p>
          {risks.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1" title={t('chat.permissionRiskHint')}>
              {risks.map((risk) => (
                <span key={risk} className="inline-flex h-5 items-center rounded-full bg-destructive-tint px-2 text-label-sm font-medium text-destructive">
                  {riskLabels[risk]}
                </span>
              ))}
            </div>
          )}

          {alwaysAsk && (
            <div className="mt-2 flex flex-wrap gap-1">
              <span className="inline-flex h-5 items-center rounded-full bg-destructive-tint px-2 text-label-sm font-medium text-destructive">
                {alwaysAsk === 'deletion' ? t('chat.alwaysAskDeletion') : t('chat.alwaysAskProtectedPath')}
              </span>
            </div>
          )}

          {/* Command preview */}
          {request.command && (
            <DecisionPreview>{request.command}</DecisionPreview>
          )}
        </DecisionDetails>
      </DecisionBody>

      {/* Action buttons */}
      <DecisionActions>
        <Button
          variant="primary"
          size="lg"
          className={DECISION_ACTION}
          onClick={handleAllow}
          data-tutorial="permission-allow-button"
        >
          {t('chat.permissionAllow')}
        </Button>
        {canRemember && (
          <Button
            variant="secondary"
            size="lg"
            className={DECISION_ACTION}
            onClick={handleAlwaysAllow}
          >
            {t('chat.permissionAlwaysAllow')}
          </Button>
        )}
        <DecisionSpacer />
        {isComputerUse && onStop && (
          <Button
            variant="ghost"
            size="lg"
            className={DECISION_ACTION}
            onClick={onStop}
            title={t('chat.stopResponse')}
            data-testid="permission-stop"
          >
            <Square className="size-3.5 fill-current" aria-hidden />
            {t('chat.stopResponse')}
          </Button>
        )}
        {denyRule && (
          <Button
            variant="ghost"
            size="lg"
            className={DECISION_ACTION}
            onClick={handleAlwaysDeny}
            title={t('chat.permissionAlwaysDenyTitle', { rule: denyRule.match })}
            data-testid="permission-always-deny"
          >
            {t('chat.permissionAlwaysDeny')}
          </Button>
        )}
        <Button
          variant="ghost"
          size="lg"
          className={DECISION_ACTION}
          onClick={handleDeny}
          title={isComputerUse ? t('chat.computerUseDenyTitle') : undefined}
          data-testid="permission-deny"
        >
          {t('chat.permissionDeny')}
        </Button>
      </DecisionActions>

      {/* What "Always Deny" saves */}
      {denyRule && (
        <DecisionFoot icon={<Ban />}>
          {t('chat.permissionAlwaysDenyTip', { rule: denyRule.match })}
        </DecisionFoot>
      )}

      {/* Why this asks even in Execute mode */}
      {alwaysAsk && (
        <DecisionFoot icon={<Lock />}>{t('chat.alwaysAskTip')}</DecisionFoot>
      )}

      {/* What "Always Allow" does */}
      {canRemember && (
        <DecisionFoot icon={<RefreshCw />}>{isComputerUse ? t('chat.computerUseAlwaysAllowTip') : t('chat.permissionAlwaysAllowTip')}</DecisionFoot>
      )}
    </DecisionCard>
  )
}
