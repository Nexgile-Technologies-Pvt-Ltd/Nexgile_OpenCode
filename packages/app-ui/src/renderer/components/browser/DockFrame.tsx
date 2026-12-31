/**
 * The place of a live panel beside the transcript: the Browser panel and the workspace's Screen panel (MCH-7) take turns
 * in it. Beside the transcript it has half the row, or the width that its left edge was dragged to, the chat keeping its
 * 380px (SIDE_PANE_CHAT_MIN_WIDTH); in a narrow place (see ChatPage) it stands above the chat with most of the height, down
 * to its bars when the chat under it needs the room. Expanded it fills the panel.
 */
import * as React from 'react'
import { SidePaneEdge, useSidePaneWidth } from '@/components/app-shell/SidePaneEdge'
import { useOptionalAppShellContext } from '@/context/AppShellContext'
import { cn } from '@/lib/utils'

/** The pane's width beside the transcript once the person drags its edge (half the row before) */
const DOCK_WIDTH_KEY = 'nexgile.browserDock.width'
const DOCK_MIN_WIDTH = 360

export function DockFrame({ expanded: isExpanded, resizeLabel, children, ...rest }: { expanded: boolean; resizeLabel: string } & React.ComponentProps<'div'>) {
  // A phone has no room for the chat beside or under it
  const expanded = !!useOptionalAppShellContext()?.isCompactMode || isExpanded
  const { width, setWidth, keep } = useSidePaneWidth(DOCK_WIDTH_KEY, DOCK_MIN_WIDTH, Infinity)
  return (
    <div
      {...rest}
      className={cn(
        '@container/browserdock relative flex h-full min-w-0 flex-col border-l border-subtle bg-background',
        expanded
          ? 'flex-1'
          : 'w-[var(--browser-dock-width,50%)] min-w-[360px] max-w-[calc(100%-380px)] shrink-0 @max-[719px]/chatpage:order-first @max-[719px]/chatpage:h-3/5 @max-[719px]/chatpage:shrink @max-[719px]/chatpage:w-full @max-[719px]/chatpage:min-w-0 @max-[719px]/chatpage:max-w-none @max-[719px]/chatpage:border-l-0 @max-[719px]/chatpage:border-b',
      )}
      style={width !== null && !expanded ? { '--browser-dock-width': `${width}px` } as React.CSSProperties : undefined}
    >
      {!expanded && <SidePaneEdge label={resizeLabel} min={DOCK_MIN_WIDTH} onResize={setWidth} onResized={keep} className="@max-[719px]/chatpage:hidden" />}
      {children}
    </div>
  )
}
