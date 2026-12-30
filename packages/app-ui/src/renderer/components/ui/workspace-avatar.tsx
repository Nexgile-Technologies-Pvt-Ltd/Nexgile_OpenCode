/**
 * WorkspaceAvatar - Thin wrapper around CrossfadeAvatar for workspace icons.
 *
 * When no icon is set, renders the workspace's initial on the theme's accent (the Nexgile teal: the
 * accent's solid fill with its label color, so the initial stays readable in light and dark mode),
 * or on the color picked for that workspace in Settings → Appearance (white initial).
 *
 * Sizing/shape is fully controlled by `className` (e.g. `h-4 w-4 rounded-full`).
 */

import * as React from 'react'
import { useAtomValue } from 'jotai'
import { CrossfadeAvatar } from './avatar'
import { firstLetter } from '@/lib/first-letter'
import { cn } from '@/lib/utils'
import { workspaceAvatarColorsAtom } from '@/atoms/workspace-avatar-colors'

interface WorkspaceAvatarProps {
  /** Workspace id. If omitted, the fallback uses a neutral muted background. */
  workspaceId?: string
  workspaceName?: string
  src?: string | null
  className?: string
  /** Override font size for the initial letter (default `text-[0.625rem]`). */
  fallbackClassName?: string
}

export function WorkspaceAvatar({
  workspaceId,
  workspaceName,
  src,
  className,
  fallbackClassName,
}: WorkspaceAvatarProps) {
  const colorOverrides = useAtomValue(workspaceAvatarColorsAtom)
  const initial = firstLetter(workspaceName)
  const hasId = !!workspaceId
  const override = hasId ? colorOverrides[workspaceId!] : undefined

  return (
    <CrossfadeAvatar
      src={src ?? undefined}
      alt={workspaceName}
      className={className}
      fallbackClassName={cn('text-[0.625rem]', !hasId && 'bg-muted', fallbackClassName)}
      fallback={
        hasId ? (
          <div
            data-workspace-avatar-fallback
            className={cn(
              'flex h-full w-full items-center justify-center font-medium',
              override ? 'text-white' : 'bg-accent-solid text-on-accent',
            )}
            style={override ? { backgroundColor: override } : undefined}
          >
            {initial}
          </div>
        ) : (
          initial
        )
      }
    />
  )
}
