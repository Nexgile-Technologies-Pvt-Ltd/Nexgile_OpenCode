/**
 * TerminalDock — the session's terminal under the transcript (desktop), with a drag handle on its
 * top edge to resize it. The height is shared by all sessions and remembered across launches.
 */

import * as React from 'react'
import { useAtom } from 'jotai'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'
import { terminalDockHeightAtom, TERMINAL_DOCK_MIN_HEIGHT } from '@/atoms/terminal-dock'
import { TerminalPanel } from './TerminalPanel'

/** Room the transcript and composer keep above the terminal */
const MIN_CHAT_HEIGHT = 200

interface TerminalDockProps {
  sessionId: string
  onClose: () => void
  className?: string
}

export function TerminalDock({ sessionId, onClose, className }: TerminalDockProps) {
  const { t } = useTranslation()
  const [height, setHeight] = useAtom(terminalDockHeightAtom)
  const [dragging, setDragging] = React.useState(false)
  const dockRef = React.useRef<HTMLDivElement>(null)

  const clamp = React.useCallback((value: number) => {
    const column = dockRef.current?.parentElement?.clientHeight ?? 0
    const max = column > 0 ? Math.max(TERMINAL_DOCK_MIN_HEIGHT, column - MIN_CHAT_HEIGHT) : Number.POSITIVE_INFINITY
    return Math.round(Math.min(max, Math.max(TERMINAL_DOCK_MIN_HEIGHT, value)))
  }, [])

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    const startY = e.clientY
    const startHeight = dockRef.current?.getBoundingClientRect().height ?? height
    const target = e.currentTarget
    target.setPointerCapture(e.pointerId)
    setDragging(true)
    const move = (ev: PointerEvent) => setHeight(clamp(startHeight + (startY - ev.clientY)))
    const up = (ev: PointerEvent) => {
      target.releasePointerCapture(ev.pointerId)
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', up)
      target.removeEventListener('pointercancel', up)
      setDragging(false)
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', up)
    target.addEventListener('pointercancel', up)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      const step = e.shiftKey ? 80 : 20
      setHeight(h => clamp(h + (e.key === 'ArrowUp' ? step : -step)))
    }
  }

  return (
    <div
      ref={dockRef}
      className={cn('relative flex shrink-0 flex-col border-t border-border-subtle', className)}
      style={{ height: clamp(height) }}
    >
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label={t('terminal.resize')}
        tabIndex={0}
        onPointerDown={onPointerDown}
        onKeyDown={onKeyDown}
        className={cn(
          'absolute inset-x-0 -top-1 z-10 h-2 cursor-row-resize',
          'after:absolute after:inset-x-0 after:top-[3px] after:h-0.5 after:transition-colors after:duration-micro',
          dragging ? 'after:bg-accent' : 'hover:after:bg-accent/60 focus-visible:after:bg-accent/60',
        )}
      />
      <TerminalPanel sessionId={sessionId} onClose={onClose} className="flex-1" />
    </div>
  )
}
