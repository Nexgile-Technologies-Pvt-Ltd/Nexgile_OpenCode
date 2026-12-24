import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Hand, Lock, RefreshCw, Square, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { PermissionFileChange, PermissionRisk } from '@nexgile/core/types'
import { COMPUTER_USE_PERMISSION_TYPE, ENTIRE_SCREEN_APP } from '@nexgile/shared/computer-use/types'
import type { PermissionRequest as PermissionRequestType } from '../../../../../shared/types'
import type { PermissionResponse } from './types'
import { permissionToolName } from '@nexgile/ui'
import { getDismissibleLayerBridge } from '@/lib/dismissible-layer-bridge'
import { cn } from '@/lib/utils'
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

/** Whether the description is only the tool and the command again ("Execute: ls", "Write: notes.md"): the well shows that. */
function repeatsCommand(request: PermissionRequestType): boolean {
  return !!request.command && [
    request.command,
    `Execute: ${request.command}`,
    `${request.toolName}: ${request.command}`,
    `MCP: ${request.toolName.replace('mcp__', '').replace(/__/g, '/')}`,
  ].includes(request.description)
}

/** A rule's line ends with the tool's raw name ("Always asks (…) · mcp__memory__read_graph"): the line above names it. */
function withoutToolName(request: PermissionRequestType): string {
  const raw = ` · ${request.toolName}`
  return request.description.endsWith(raw) ? request.description.slice(0, -raw.length) : request.description
}

const CHANGE_LINE = {
  added: { sign: '+', className: 'bg-success/10 text-foreground' },
  removed: { sign: '−', className: 'bg-destructive/10 text-foreground' },
  same: { sign: ' ', className: '' },
  gap: { sign: '⋯', className: 'text-tertiary' },
} as const

/** What a file edit would change, so that nobody says Yes to an edit they have not seen. */
function FileChangePreview({ change }: { change: PermissionFileChange }) {
  const { t } = useTranslation()
  return (
    <>
      {change.replaces !== undefined && (
        <p className="mt-2 text-label text-warning" data-permission-replaces>{t('chat.permissionReplacesFile', { count: change.replaces })}</p>
      )}
      {change.lines.length > 0 && (
        <DecisionPreview
          className="max-h-52 break-words px-0"
          region={t('chat.permissionChange', { added: change.added, removed: change.removed })}
        >
          {change.lines.map((line, index) => (
            <div key={index} className={cn('flex px-2.5', CHANGE_LINE[line.kind].className)} data-change-line={line.kind}>
              <span className="w-4 shrink-0 select-none">{CHANGE_LINE[line.kind].sign}</span>
              <span className="min-w-0 flex-1">{line.text}</span>
            </div>
          ))}
          {change.more !== undefined && (
            <p className="px-2.5 pt-1 font-sans text-label-sm text-secondary">{t('chat.permissionMoreLines', { count: change.more })}</p>
          )}
        </DecisionPreview>
      )}
    </>
  )
}

/**
 * PermissionRequest - Self-contained structured input for permission approval
 *
 * Decision-card anatomy (spec §7.6): hand icon tile + "Permission required", the tool and its
 * description, decision-model risk chips (destructive ring + tile when present), the command in
 * a sunken well (scrollable), what a file edit would change, then Claude Code's options: "Yes" (primary); "Yes, and don't ask
 * again for: <rule>" (saves the rule) or "… this session" (only when there is something to
 * remember); "Yes, allow all edits during this session" on a file edit in Manual (switches to Edit
 * automatically); "Yes, and switch to auto mode" on a command in Manual or Edit automatically;
 * "No" (ghost). A computer-use prompt keeps its own Allow / Always Allow / Deny.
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

  // Claude Code's mode-switching answers
  const handleAllowAllEdits = () => {
    onResponse({ type: 'permission', allowed: true, alwaysAllow: false, switchToMode: 'accept-edits' })
  }
  const handleSwitchToAuto = () => {
    onResponse({ type: 'permission', allowed: true, alwaysAllow: false, switchToMode: 'guarded' })
  }
  // "Yes, and don't ask again for: <rule>": the rule as Claude Code words it (`npm test *`, `domain:example.com`)
  const allowRule = request.allowRule
  const allowRuleText = !allowRule
    ? ''
    : allowRule.capability === 'web'
      ? `domain:${allowRule.match}`
      : allowRule.source
        ? `${allowRule.source} · ${allowRule.match}`
        : allowRule.match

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
          <p className="break-words text-label text-secondary">
            <span className="font-medium text-foreground">{t('chat.permissionTool')}</span>{' '}
            <span className="font-mono text-mono-ui text-foreground" title={request.toolName}>{permissionToolName(request.toolName)}</span>
            {!repeatsCommand(request) && <><br />{withoutToolName(request)}</>}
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

          {/* Command preview; a connector's tool sends its own name, which stands above already */}
          {request.command && request.command !== request.toolName && (
            <DecisionPreview>{request.command}</DecisionPreview>
          )}
          {/* What the tool would be called with */}
          {request.arguments && request.arguments.length > 0 && (
            <DecisionPreview className="max-h-48">
              <dl data-testid="permission-arguments" className="flex flex-col gap-1.5">
                {request.arguments.map(({ name, value, more }, index) => (
                  <div key={index}>
                    <dt className="font-medium text-foreground">{name}</dt>
                    <dd>
                      {value === '' ? <span className="italic">{t('chat.permissionArgumentEmpty')}</span> : value}
                      {more !== undefined && (
                        <span className="block italic">{t('chat.permissionArgumentMore', { count: more })}</span>
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
            </DecisionPreview>
          )}
          {request.change && <FileChangePreview change={request.change} />}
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
          {isComputerUse ? t('chat.permissionAllow') : t('chat.permissionYes')}
        </Button>
        {canRemember && (
          <Button
            variant="secondary"
            size="lg"
            className={cn(DECISION_ACTION, 'min-w-0 max-w-full')}
            onClick={handleAlwaysAllow}
            data-testid="permission-always-allow"
          >
            {/* A whole command can be the rule: cut here, it is written out in full below the buttons */}
            <span className="truncate">
              {isComputerUse
                ? t('chat.permissionAlwaysAllow')
                : allowRule
                  ? t('chat.permissionYesDontAskAgainFor', { rule: allowRuleText })
                  : t('chat.permissionYesDontAskAgainSession')}
            </span>
          </Button>
        )}
        {request.offerAcceptEdits && (
          <Button
            variant="secondary"
            size="lg"
            className={DECISION_ACTION}
            onClick={handleAllowAllEdits}
            data-testid="permission-allow-all-edits"
          >
            {t('chat.permissionYesAllowAllEdits')}
          </Button>
        )}
        {request.offerAutoMode && (
          <Button
            variant="secondary"
            size="lg"
            className={DECISION_ACTION}
            onClick={handleSwitchToAuto}
            data-testid="permission-switch-to-auto"
          >
            {t('chat.permissionYesSwitchToAuto')}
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
        <Button
          variant="ghost"
          size="lg"
          className={DECISION_ACTION}
          onClick={handleDeny}
          title={isComputerUse ? t('chat.computerUseDenyTitle') : undefined}
          data-testid="permission-deny"
        >
          {isComputerUse ? t('chat.permissionDeny') : t('chat.permissionNo')}
        </Button>
      </DecisionActions>

      {/* Why this asks in every mode */}
      {alwaysAsk && (
        <DecisionFoot icon={<Lock />}>{t('chat.alwaysAskTip')}</DecisionFoot>
      )}

      {/* What "Always Allow" does */}
      {canRemember && (
        <DecisionFoot icon={<RefreshCw />}>
          {isComputerUse
            ? t('chat.computerUseAlwaysAllowTip')
            : allowRule
              ? t('chat.permissionDontAskAgainRuleTip', { rule: allowRuleText })
              : t('chat.permissionDontAskAgainSessionTip')}
        </DecisionFoot>
      )}
    </DecisionCard>
  )
}
