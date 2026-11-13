/**
 * Panel - Base container component for app panels
 *
 * Provides consistent styling for panel containers including:
 * - Background color (theme-aware)
 * - Overflow handling: content past its edges is clipped, and the panel itself never scrolls
 *
 * Note: Corner radius and shadow are handled by parent containers (AppShell)
 * to avoid visual artifacts from nested rounded corners.
 *
 * Usage:
 * ```tsx
 * <Panel variant="grow">
 *   <PanelHeader title="Title" subtitle="Subtitle" />
 *   <Separator />
 *   {content}
 * </Panel>
 * ```
 */

import * as React from 'react'
import { cn } from '@/lib/utils'

export interface PanelProps {
  /** Panel sizing behavior */
  variant?: 'shrink' | 'grow'
  /** Fixed width in pixels (only for shrink variant) */
  width?: number
  /** Optional className for additional styling */
  className?: string
  /** Optional inline styles */
  style?: React.CSSProperties
  /** Panel content */
  children: React.ReactNode
}

/**
 * Base panel container with consistent styling
 */
export function Panel({
  variant = 'grow',
  width,
  className,
  style,
  children,
}: PanelProps) {
  return (
    <div
      className={cn(
        // Base styles shared by all panels
        // Note: No rounded corners here - parent container handles clipping via overflow-hidden
        // Note: No background color here - panel-specific CSS classes handle backgrounds
        // overflow-clip, not hidden: a hidden box can still be scrolled by focus() or scrollIntoView(),
        // which moved a whole page up (its header out of view, a gap under it) when something in it
        // ran past its bottom, e.g. a thread's terminal opening in the project page
        'h-full flex flex-col min-w-0 overflow-clip',
        // Variant-specific styles
        variant === 'grow' && 'flex-1',
        variant === 'shrink' && 'shrink-0',
        className
      )}
      style={{
        ...(variant === 'shrink' && width ? { width } : {}),
        ...style,
      }}
    >
      {children}
    </div>
  )
}
