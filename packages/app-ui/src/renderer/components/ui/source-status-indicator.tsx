/**
 * SourceStatusIndicator - Shows connection status for sources
 *
 * A small colored dot that indicates the source's connection status:
 * - Green: Connected/tested successfully
 * - Yellow: Requires authentication
 * - Red: Failed to connect
 * - Gray: Untested
 *
 * Hovering shows a tooltip with the status description.
 */

import { useTranslation } from 'react-i18next'
import * as React from 'react'
import { cn } from '@/lib/utils'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@nexgile/ui'
import type { ShownSourceStatus } from './source-connection-status'

export interface SourceStatusIndicatorProps {
  /** Connection status */
  status?: ShownSourceStatus
  /** Error message (shown in tooltip if status is 'failed') */
  errorMessage?: string
  /** Size variant */
  size?: 'xs' | 'sm' | 'md'
  /** Additional className */
  className?: string
}

// Status configurations
const STATUS_CONFIG: Record<ShownSourceStatus, {
  color: string
  pulseColor: string
  label: string
  description: string
}> = {
  connected: {
    color: 'bg-success',
    pulseColor: 'bg-success/80',
    label: 'sourceStatus.connected',
    description: 'sourceStatus.connectedHint',
  },
  needs_auth: {
    color: 'bg-info',
    pulseColor: 'bg-info/80',
    label: 'sourceStatus.needsAuth',
    description: 'sourceStatus.needsAuthHint',
  },
  failed: {
    color: 'bg-destructive',
    pulseColor: 'bg-destructive/80',
    label: 'sourceStatus.failed',
    description: 'sourceStatus.failedHint',
  },
  untested: {
    color: 'bg-foreground/40',
    pulseColor: 'bg-foreground/30',
    label: 'sourceStatus.untested',
    description: 'sourceStatus.untestedHint',
  },
  local_disabled: {
    color: 'bg-foreground/30',
    pulseColor: 'bg-foreground/20',
    label: 'sourceStatus.localDisabled',
    description: 'sourceStatus.localDisabledHint',
  },
  own_sign_in: {
    color: 'bg-foreground/40',
    pulseColor: 'bg-foreground/30',
    label: 'sourceStatus.ownSignIn',
    description: 'sourceStatus.ownSignInHint',
  },
}

// Size configurations
const SIZE_CONFIG: Record<'xs' | 'sm' | 'md', string> = {
  xs: 'h-1.5 w-1.5',
  sm: 'h-2 w-2',
  md: 'h-2.5 w-2.5',
}

export function SourceStatusIndicator({
  status = 'untested',
  errorMessage,
  size = 'sm',
  className,
}: SourceStatusIndicatorProps) {
  const { t } = useTranslation()
  const config = STATUS_CONFIG[status]
  const sizeClass = SIZE_CONFIG[size]

  // Build tooltip description
  const tooltipDescription = status === 'failed' && errorMessage
    ? `${t(config.description)}: ${errorMessage}`
    : t(config.description)

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className={cn(
            'relative inline-flex shrink-0',
            className
          )}
        >
          {/* Pulse animation for connected status */}
          {status === 'connected' && (
            <span
              className={cn(
                'absolute inline-flex rounded-full opacity-75 animate-ping',
                config.pulseColor,
                sizeClass
              )}
              style={{ animationDuration: '2s' }}
            />
          )}
          {/* Status dot */}
          <span
            className={cn(
              'relative inline-flex rounded-full',
              config.color,
              sizeClass
            )}
          />
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-xs">
        <div className="flex flex-col gap-0.5">
          <span className="font-medium">{t(config.label)}</span>
          <span className="text-foreground/65">{tooltipDescription}</span>
        </div>
      </TooltipContent>
    </Tooltip>
  )
}

export { deriveConnectionStatus } from './source-connection-status'
