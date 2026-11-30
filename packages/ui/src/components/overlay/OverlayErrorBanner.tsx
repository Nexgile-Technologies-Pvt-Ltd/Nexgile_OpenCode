/**
 * OverlayErrorBanner - Shared error banner for preview overlays
 *
 * Styled to match the TurnCard tinted-shadow pattern:
 * - 5% destructive color-mixed background
 * - shadow-tinted with --shadow-color: var(--destructive)
 * - Full width, as the ContentFrame card below it
 *
 * Rendered ABOVE the content container in each overlay.
 */

import type React from 'react'

export interface OverlayErrorBannerProps {
  /** Short label describing the error type (e.g. "Write Failed", "Read Failed") */
  label: string
  /** Full error message */
  message: string
  /** Controls under the message (WEB-09's too-large state: Download) */
  action?: React.ReactNode
}

export function OverlayErrorBanner({ label, message, action }: OverlayErrorBannerProps) {
  return (
    <div className="w-full">
      <div
        className="px-4 py-3 rounded-[8px] bg-[color-mix(in_oklab,var(--destructive)_5%,var(--background))] shadow-tinted"
        style={{ '--shadow-color': 'var(--destructive)' } as React.CSSProperties}
      >
        <div className="text-xs font-semibold text-destructive/70 mb-0.5">{label}</div>
        <p className="text-sm text-destructive whitespace-pre-wrap break-words font-mono">{message}</p>
        {action}
      </div>
    </div>
  )
}
