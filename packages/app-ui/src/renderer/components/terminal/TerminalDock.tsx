/**
 * TerminalDock — the session's terminals under the transcript (desktop), with a drag handle on its
 * top edge to resize it. The height is shared by all sessions and remembered across launches.
 *
 * When the agent has started dev servers (issue #30), tabs above the terminal switch between the
 * session's shell ("Terminal") and each "Nexgile: <command>" terminal, showing which still run.
 *
 * In a short column (a thread's chat in the project page) the panel gives up height, down to its
 * least, before the chat box would be pushed out of the column; and a panel the agent opened does
 * not take the keyboard.
 *
 * On a phone (`phone`) it lies over the whole chat, from the chat's menu, and its output is read only.
 */

import * as React from 'react'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'
import { useReconnectCount } from '@/hooks/useReconnectCount'
import {
  resolveSelectedTerminal,
  selectedTerminalAtom,
  selectTerminalAtom,
  sessionTerminalsAtom,
  setSessionTerminalsAtom,
  terminalDockHeightAtom,
  quietTerminalDockAtom,
  toggleTerminalDockAtom,
  TERMINAL_DOCK_MIN_HEIGHT,
} from '@/atoms/terminal-dock'
import type { TerminalSummary } from '../../../shared/types'
import { endText } from './end-text'
import { TerminalPanel } from './TerminalPanel'

const EMPTY: TerminalSummary[] = []

/** Room the transcript and composer keep above the terminal */
const MIN_CHAT_HEIGHT = 200

interface TerminalDockProps {
  sessionId: string
  onClose: () => void
  phone?: boolean
  className?: string
}

export function TerminalDock({ sessionId, onClose, phone = false, className }: TerminalDockProps) {
  const { t } = useTranslation()
  const [height, setHeight] = useAtom(terminalDockHeightAtom)
  const [dragging, setDragging] = React.useState(false)
  const dockRef = React.useRef<HTMLDivElement>(null)

  const terminals = useAtomValue(sessionTerminalsAtom)[sessionId] ?? EMPTY
  const selected = useAtomValue(selectedTerminalAtom)[sessionId]
  const setTerminals = useSetAtom(setSessionTerminalsAtom)
  const select = useSetAtom(selectTerminalAtom)
  // Opened by the agent (a dev server it started): shown without taking the keyboard, until the person picks a tab
  const quiet = useAtomValue(quietTerminalDockAtom).has(sessionId)
  const toggleDock = useSetAtom(toggleTerminalDockAtom)
  const pick = (terminalId: string) => {
    // On a phone it is open for this visit only: a wider window keeps its own choice
    if (!phone) toggleDock({ sessionId, open: true })
    select({ sessionId, terminalId })
  }
  const tasks = React.useMemo(() => terminals.filter(term => term.kind === 'task'), [terminals])
  const selectedId = resolveSelectedTerminal(sessionId, selected, terminals)
  const selectedTask = tasks.find(task => task.terminalId === selectedId)

  // The session's dev servers so far (later changes are pushed: useTerminalListSync)
  const reconnects = useReconnectCount()
  React.useEffect(() => {
    const api = typeof window !== 'undefined' ? window.electronAPI?.terminal : undefined
    if (!api?.list) return
    let cancelled = false
    api.list(sessionId).then(
      (list) => { if (!cancelled) setTerminals({ sessionId, terminals: list }) },
      () => {},
    )
    return () => { cancelled = true }
  }, [sessionId, setTerminals, reconnects])

  const tabIdFor = (terminalId: string) => `terminal-tab-${terminalId.replace(/[^A-Za-z0-9_-]/g, '_')}`
  const tabs: Array<{ terminalId: string; label: string; task: TerminalSummary | null }> = [
    { terminalId: sessionId, label: t('terminal.title'), task: null },
    ...tasks.map(task => ({ terminalId: task.terminalId, label: task.name, task })),
  ]

  const onTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return
    e.preventDefault()
    const next = e.key === 'Home' ? 0
      : e.key === 'End' ? tabs.length - 1
        : (index + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length
    const tab = tabs[next]
    if (!tab) return
    pick(tab.terminalId)
    requestAnimationFrame(() => document.getElementById(tabIdFor(tab.terminalId))?.focus())
  }

  /** The tallest the dock may be: the chat above keeps its least height (none known before the first layout) */
  const maxHeight = React.useCallback(() => {
    const column = dockRef.current?.parentElement?.clientHeight ?? 0
    return column > 0 ? Math.max(TERMINAL_DOCK_MIN_HEIGHT, column - MIN_CHAT_HEIGHT) : Number.POSITIVE_INFINITY
  }, [])
  const clamp = React.useCallback((value: number) =>
    Math.round(Math.min(maxHeight(), Math.max(TERMINAL_DOCK_MIN_HEIGHT, value))), [maxHeight])
  const shownHeight = clamp(height)
  const shownMax = maxHeight()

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
      // It shrinks only once the chat above is at its least (the chat is flex-1 from no height)
      className={cn('relative flex shrink flex-col border-subtle', !phone && 'border-t', className)}
      style={phone ? undefined : { height: shownHeight, minHeight: TERMINAL_DOCK_MIN_HEIGHT }}
    >
      {/* A focusable separator is a slider to assistive technology: it says the height and its range, in pixels */}
      {!phone && <div
        role="separator"
        aria-orientation="horizontal"
        aria-label={t('terminal.resize')}
        aria-valuenow={shownHeight}
        aria-valuemin={TERMINAL_DOCK_MIN_HEIGHT}
        aria-valuemax={Number.isFinite(shownMax) ? shownMax : Math.max(shownHeight, TERMINAL_DOCK_MIN_HEIGHT)}
        tabIndex={0}
        onPointerDown={onPointerDown}
        onKeyDown={onKeyDown}
        className={cn(
          'absolute inset-x-0 -top-1 z-10 h-2 cursor-row-resize',
          'after:absolute after:inset-x-0 after:top-[3px] after:h-0.5 after:transition-colors after:duration-micro',
          dragging ? 'after:bg-accent' : 'hover:after:bg-accent/60 focus-visible:after:bg-accent/60',
        )}
      />}
      {tasks.length > 0 && (
        <div
          role="tablist"
          aria-label={t('terminal.tabs')}
          className="flex min-h-8 shrink-0 items-end gap-0.5 overflow-x-auto border-b border-subtle px-1.5"
        >
          {tabs.map((tab, index) => {
            const active = tab.terminalId === selectedId
            const running = tab.task ? tab.task.running : true
            return (
              <button
                key={tab.terminalId}
                id={tabIdFor(tab.terminalId)}
                type="button"
                role="tab"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                data-terminal-tab={tab.terminalId}
                data-running={tab.task ? String(tab.task.running) : undefined}
                title={tab.task ? `${tab.task.command ?? tab.label}\n${tab.task.cwd}` : undefined}
                onClick={() => pick(tab.terminalId)}
                onKeyDown={(e) => onTabKeyDown(e, index)}
                className={cn(
                  'flex h-7 min-w-0 max-w-[260px] shrink-0 items-center gap-1.5 rounded-t-md px-2.5 text-[0.75rem] transition-colors duration-micro',
                  active ? 'bg-fill-hover text-foreground' : 'text-secondary hover:bg-fill-hover hover:text-foreground',
                )}
              >
                {tab.task && (
                  <span
                    aria-hidden="true"
                    className={cn('size-1.5 shrink-0 rounded-full', running ? 'bg-success' : 'bg-foreground/30')}
                  />
                )}
                <span className="truncate">{tab.label}</span>
                {tab.task && (
                  <span className="sr-only">
                    {running ? t('terminal.taskRunning') : endText(t, tab.task.exitCode)}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      )}
      <div
        role={tasks.length > 0 ? 'tabpanel' : undefined}
        aria-labelledby={tasks.length > 0 ? tabIdFor(selectedId) : undefined}
        className="flex min-h-0 flex-1 flex-col"
      >
        <TerminalPanel
          key={selectedId}
          sessionId={sessionId}
          terminalId={selectedId}
          kind={selectedTask ? 'task' : 'shell'}
          name={selectedTask?.name}
          onClose={onClose}
          onEnded={() => select({ sessionId, terminalId: sessionId })}
          phone={phone}
          autoFocus={!quiet && !phone}
          className="flex-1"
        />
      </div>
    </div>
  )
}
