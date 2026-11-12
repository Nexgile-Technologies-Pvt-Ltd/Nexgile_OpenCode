/**
 * TerminalPanel — one of a session's integrated terminals (desktop): xterm.js showing a PTY in
 * the main process. Either the session's shell (the user's shell in the session's folder), or a
 * dev server the agent started in a terminal named "Nexgile: <command>" (issue #30).
 *
 * Self-contained: give it a session id (and a terminal id for a dev server) and it opens (or
 * reattaches to) that terminal, replays the screen so far, and streams input / output / resizes.
 * Unmounting only detaches the view: the process keeps running until the user restarts, stops or
 * ends it, or the session is deleted.
 *
 * Header: the shell's folder (or the dev server's name), then clear, stop (dev servers), restart,
 * end / close, and hide the panel.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Eraser, RotateCcw, Square, SquareTerminal, Trash2, X } from 'lucide-react'
import { Terminal, type ITerminalOptions } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import '@xterm/xterm/css/xterm.css'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nexgile/ui'
import { cn } from '@/lib/utils'
import { isMac } from '@/lib/platform'
import { useTheme } from '@/context/ThemeContext'
import type { TerminalInfo, TerminalKind } from '../../../shared/types'
import { readTerminalFont, readTerminalTheme } from './terminal-theme'
import { getEditorSettingsSnapshot, useEditorSettings } from '@/lib/editor-settings'
import { terminalSettingsFor, type TerminalSettings } from '@nexgile/shared/editor-settings'

/** xterm options from the terminal.integrated.* settings (#26), over the panel's defaults. */
function terminalOptions(host: HTMLElement, settings: TerminalSettings): ITerminalOptions {
  return {
    fontFamily: readTerminalFont(host),
    fontSize: 13,
    lineHeight: 1.2,
    cursorBlink: true,
    scrollback: 5000,
    macOptionIsMeta: true,
    ...(settings as ITerminalOptions),
  }
}

export interface TerminalPanelProps {
  sessionId: string
  /** The terminal to show: the session's shell by default (its id is the session id) */
  terminalId?: string
  /** 'task' for a dev server (default 'shell') */
  kind?: TerminalKind
  /** A dev server's tab title ("Nexgile: <command>") */
  name?: string
  /** The terminal was ended or closed from its header (a dev server's tab goes away) */
  onEnded?: () => void
  /** Hide the panel (the shell keeps running) */
  onClose?: () => void
  /** Focus the terminal once it is ready (default true) */
  autoFocus?: boolean
  className?: string
}

type Status =
  | { state: 'starting' }
  | { state: 'running'; cwd: string; shell: string }
  | { state: 'exited'; cwd: string; shell: string; exitCode: number | null }
  | { state: 'error'; message: string }

const DIM = '\x1b[2m'
const RESET = '\x1b[0m'

/** Last path segment, for the header */
function folderName(path: string): string {
  const parts = path.split(/[\\/]+/).filter(Boolean)
  return parts[parts.length - 1] ?? path
}

function shellName(path: string): string {
  return folderName(path).replace(/\.exe$/i, '')
}

export function TerminalPanel({ sessionId, terminalId: terminalIdProp, kind = 'shell', name, onClose, onEnded, autoFocus = true, className }: TerminalPanelProps) {
  const terminalId = terminalIdProp ?? sessionId
  const isTask = kind === 'task'
  const { t } = useTranslation()
  const { isDark } = useTheme()
  const hostRef = React.useRef<HTMLDivElement>(null)
  const termRef = React.useRef<Terminal | null>(null)
  const fitRef = React.useRef<FitAddon | null>(null)
  const [status, setStatus] = React.useState<Status>({ state: 'starting' })
  const statusRef = React.useRef<Status>(status)
  statusRef.current = status
  const restartRef = React.useRef<() => void>(() => {})

  const api = typeof window !== 'undefined' ? window.electronAPI?.terminal : undefined

  // One xterm view per mounted session
  React.useEffect(() => {
    const host = hostRef.current
    if (!host) return
    if (!api) {
      setStatus({ state: 'error', message: t('terminal.unavailable') })
      return
    }

    const term = new Terminal({
      ...terminalOptions(host, terminalSettingsFor(getEditorSettingsSnapshot().values)),
      allowProposedApi: false,
      theme: readTerminalTheme(host, isDark),
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.loadAddon(new WebLinksAddon((event, uri) => {
      event.preventDefault()
      void window.electronAPI.openUrl(uri)
    }))
    term.open(host)
    termRef.current = term
    fitRef.current = fit

    let disposed = false
    // Output that arrives while the open request is in flight is already in its screen copy
    let attached = false

    const safeFit = () => {
      if (disposed || host.clientWidth === 0 || host.clientHeight === 0) return
      try {
        fit.fit()
      } catch {
        // Not laid out yet
      }
    }
    safeFit()

    const exitedLine = (code: number | null) =>
      `\r\n${DIM}[${t('terminal.exited', { code: code ?? '?' })} · ${(isTask ? t('terminal.pressEnterToRerun') : t('terminal.pressEnterToRestart'))}]${RESET}\r\n`

    const attach = (info: TerminalInfo) => {
      if (disposed) return
      term.reset()
      if (info.buffer) term.write(info.buffer)
      attached = true
      if (info.running) {
        setStatus({ state: 'running', cwd: info.cwd, shell: info.shell })
      } else {
        setStatus({ state: 'exited', cwd: info.cwd, shell: info.shell, exitCode: info.exitCode })
        term.write(exitedLine(info.exitCode))
      }
      if (autoFocus) term.focus()
    }

    const fail = (error: unknown) => {
      if (disposed) return
      const message = error instanceof Error ? error.message : String(error)
      setStatus({ state: 'error', message: t('terminal.startFailed', { error: message }) })
    }

    const offData = api.onData((id, data) => {
      if (id !== terminalId || !attached) return
      term.write(data)
    })
    const offExit = api.onExit((id, exitCode) => {
      if (id !== terminalId || !attached) return
      const current = statusRef.current
      if (current.state === 'running') setStatus({ state: 'exited', cwd: current.cwd, shell: current.shell, exitCode })
      term.write(exitedLine(exitCode))
    })

    const restart = () => {
      attached = false
      setStatus({ state: 'starting' })
      api.restart(terminalId, { cols: term.cols, rows: term.rows }).then(attach, fail)
    }
    restartRef.current = restart

    const inputSub = term.onData((data) => {
      const current = statusRef.current
      if (current.state === 'exited') {
        if (data === '\r') restart()
        return
      }
      if (current.state !== 'running') return
      void api.write(terminalId, data)
    })
    const resizeSub = term.onResize(({ cols, rows }) => {
      if (attached) void api.resize(terminalId, cols, rows)
    })

    // Copy / paste keys that would otherwise reach the shell (Ctrl+C stays SIGINT unless text is
    // selected); the terminal toggle stays with the app.
    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown') return true
      if (e.ctrlKey && !e.metaKey && !e.altKey && e.code === 'Backquote') return false
      if (isMac) return true
      const key = e.key.toLowerCase()
      if (e.ctrlKey && e.shiftKey && key === 'c') {
        const selection = term.getSelection()
        if (selection) void navigator.clipboard.writeText(selection)
        return false
      }
      if (e.ctrlKey && !e.shiftKey && key === 'c' && term.hasSelection()) {
        void navigator.clipboard.writeText(term.getSelection())
        term.clearSelection()
        return false
      }
      if (e.ctrlKey && (e.shiftKey || navigator.userAgent.includes('Windows')) && key === 'v') {
        e.preventDefault()
        void navigator.clipboard.readText().then(text => { if (text) term.paste(text) })
        return false
      }
      return true
    })

    let frame = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(safeFit)
    })
    observer.observe(host)

    setStatus({ state: 'starting' })
    api.open(terminalId, { cols: term.cols, rows: term.rows }).then(attach, fail)

    return () => {
      disposed = true
      cancelAnimationFrame(frame)
      observer.disconnect()
      offData()
      offExit()
      inputSub.dispose()
      resizeSub.dispose()
      term.dispose()
      termRef.current = null
      fitRef.current = null
      restartRef.current = () => {}
    }
    // The theme is applied by the effect below without recreating the view
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [terminalId, api])

  // Follow the terminal.integrated.* settings (Settings > Editor, editor-settings.json)
  const editorSettings = useEditorSettings()
  const settingsKey = JSON.stringify(terminalSettingsFor(editorSettings.values))
  React.useEffect(() => {
    const term = termRef.current
    const host = hostRef.current
    if (!term || !host) return
    const next = terminalOptions(host, JSON.parse(settingsKey) as TerminalSettings)
    for (const [key, value] of Object.entries(next)) {
      if ((term.options as Record<string, unknown>)[key] !== value) (term.options as Record<string, unknown>)[key] = value
    }
    try {
      fitRef.current?.fit()
    } catch {
      // Not laid out yet: the resize observer fits it later
    }
  }, [settingsKey, terminalId])

  // Follow light / dark mode and color themes
  React.useEffect(() => {
    const term = termRef.current
    const host = hostRef.current
    if (!term || !host) return
    // Tokens update a frame after the theme class changes
    const frame = requestAnimationFrame(() => {
      term.options.theme = readTerminalTheme(host, isDark)
    })
    return () => cancelAnimationFrame(frame)
  }, [isDark])

  const cwd = status.state === 'running' || status.state === 'exited' ? status.cwd : null
  const shell = status.state === 'running' || status.state === 'exited' ? status.shell : null

  return (
    <div
      data-terminal=""
      data-terminal-session={sessionId}
      data-terminal-id={terminalId}
      data-terminal-kind={kind}
      data-terminal-state={status.state}
      className={cn('flex h-full min-h-0 min-w-0 flex-col bg-background', className)}
    >
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-subtle pl-3 pr-1.5">
        <SquareTerminal className="size-4 shrink-0 text-secondary" strokeWidth={1.75} aria-hidden="true" />
        {/* In a narrow column the shell, folder and exit status (and a dev server's long name) give way, so the buttons stay in it */}
        <span className={cn('text-[13px] font-medium text-foreground', isTask && 'min-w-0 shrink truncate')} title={isTask ? name : undefined}>
          {isTask ? (name ?? t('terminal.title')) : t('terminal.title')}
        </span>
        {shell && !isTask && <span className="min-w-0 truncate text-[12px] text-tertiary">{shellName(shell)}</span>}
        {cwd && (
          <span className="min-w-0 truncate text-[12px] text-tertiary" title={cwd}>
            · {folderName(cwd)}
          </span>
        )}
        {status.state === 'exited' && (
          <span className="min-w-0 truncate text-[12px] text-tertiary">· {t('terminal.exited', { code: status.exitCode ?? '?' })}</span>
        )}
        <span className="flex-1" />
        <PanelButton label={t('terminal.clear')} onClick={() => termRef.current?.clear()} disabled={status.state === 'starting' || status.state === 'error'}>
          <Eraser className="size-4" strokeWidth={1.75} />
        </PanelButton>
        {isTask && (
          <PanelButton
            label={t('terminal.stop')}
            onClick={() => { if (api) void api.stop(terminalId) }}
            disabled={status.state !== 'running'}
          >
            <Square className="size-3.5" strokeWidth={2} />
          </PanelButton>
        )}
        <PanelButton label={(isTask ? t('terminal.rerun') : t('terminal.restart'))} onClick={() => restartRef.current()} disabled={status.state === 'starting'}>
          <RotateCcw className="size-4" strokeWidth={1.75} />
        </PanelButton>
        <PanelButton
          label={(isTask ? t('terminal.closeTask') : t('terminal.kill'))}
          onClick={() => {
            if (!api) return
            void api.close(terminalId).then(() => (isTask ? onEnded?.() : onClose?.()))
          }}
          disabled={status.state === 'starting' || (status.state === 'error' && !isTask)}
        >
          <Trash2 className="size-4" strokeWidth={1.75} />
        </PanelButton>
        {onClose && (
          <PanelButton label={t('terminal.closePane')} onClick={onClose}>
            <X className="size-4" strokeWidth={1.75} />
          </PanelButton>
        )}
      </div>
      <div className="relative min-h-0 flex-1">
        {/* Padding on the wrapper: the fit addon measures the host's parent */}
        <div className="absolute inset-0 pb-1 pl-3 pt-1.5">
          <div ref={hostRef} data-terminal-view="" className="h-full w-full" />
        </div>
        {status.state === 'error' && (
          <div role="alert" className="absolute inset-0 flex items-center justify-center bg-background p-4 text-center text-[13px] text-secondary">
            {status.message}
          </div>
        )}
      </div>
    </div>
  )
}

function PanelButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={onClick}
          disabled={disabled}
          aria-label={label}
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-secondary transition-[background-color,color] duration-micro hover:bg-fill-hover hover:text-foreground disabled:pointer-events-none disabled:text-disabled"
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent side="top">{label}</TooltipContent>
    </Tooltip>
  )
}
