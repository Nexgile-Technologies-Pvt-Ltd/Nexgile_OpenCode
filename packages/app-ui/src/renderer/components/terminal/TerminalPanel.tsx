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
 *
 * In the web app the terminal is the workspace runner's (RUN-07, WEB-08): after a reconnect it opens the
 * terminal again and shows the runner's copy of the screen in place of its own, so nothing is lost or shown
 * twice, and the same once the output pauses after the runner dropped some over its rate cap; keys go out under
 * the gateway's message limit (terminal-input.ts); links open only when they are `http:` or `https:` (a loopback one in the session's Browser panel,
 * through the host's `openUrl`); and while it has the keyboard with its process running, closing the tab asks
 * first, since the browser keeps Ctrl+W and Cmd+W for itself.
 *
 * A workspace viewer (D11) reads the terminal without opening it (terminal-watch.ts: RUN-07's `getOutput` every
 * second): no input, and no Restart, Stop or End. The clipboard is read only from the paste key (terminal-keys.ts).
 *
 * Where people have secrets of their own in the workspace (CTL-8), the header says whether this shell is one's own, with one's secrets in it, or everybody's.
 *
 * When OPS-16 turns the terminal off for now (the web app's `cloud.terminal` flag, or the gateway's `FEATURE_DISABLED`
 * before the flags said so), the panel says "The terminal is turned off for now" instead of an error, and once it is
 * back opens the terminal again, without a reload, starting it again when the switch stopped it (terminal-switch.ts).
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Eraser, RotateCcw, Square, SquareTerminal, Trash2, X } from 'lucide-react'
import { Terminal, type ITerminalOptions } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { WebLinksAddon } from '@xterm/addon-web-links'
import '@xterm/xterm/css/xterm.css'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nexgile/ui'
import { cn } from '@/lib/utils'
import { isMac } from '@/lib/platform'
import { useTheme } from '@/context/ThemeContext'
import type { TerminalInfo, TerminalKind } from '../../../shared/types'
import { readTerminalFont, readTerminalTheme } from './terminal-theme'
import { isLeavingOnPurpose } from '../../../shared/page-leave'
import { attachTerminal } from './terminal-attachment'
import { WEB_TERMINAL_INPUT_INTERVAL_MS, createTerminalInput } from './terminal-input'
import { isOpenableTerminalLink, TERMINAL_ADDRESS } from './terminal-links'
import { getEditorSettingsSnapshot, useEditorSettings } from '@/lib/editor-settings'
import { useFeatureOn, useHostCapabilities, useRoleAllows } from '@/host'
import { isFeatureDisabled } from '@/lib/feature-disabled'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { endText } from './end-text'
import { createTerminalKeyHandler } from './terminal-keys'
import { watchTerminalOutput } from './terminal-watch'
import { noteTerminalSwitchedOff, resumeAfterSwitch, settleTerminalSwitch } from './terminal-switch'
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
  /** On a phone: its output can be read and nothing typed, and it says where that can be done */
  phone?: boolean
  /** Focus the terminal once it is ready (default true) */
  autoFocus?: boolean
  className?: string
}

/** After a refusal for the switch, the panel tries again this often while the flags still say on (ms). */
export const SWITCHED_OFF_RETRY_MS = 60_000
/** How often, and how many times, a terminal that was open before people could have secrets of their own asks whose it is now. */
const WHOSE_ASK_MS = 15_000
const WHOSE_ASKS = 8

type Status =
  | { state: 'starting' }
  /** OPS-16 turned the terminal off for now */
  | { state: 'off' }
  /** A viewer's panel: nobody opened this terminal (terminal-watch.ts) */
  | { state: 'none' }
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

export function TerminalPanel({ sessionId, terminalId: terminalIdProp, kind = 'shell', name, onClose, onEnded, phone = false, autoFocus = true, className }: TerminalPanelProps) {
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
  const [known, setKnown] = React.useState<TerminalInfo['secrets']>(undefined)
  const restartRef = React.useRef<() => void>(() => {})
  // In the web app: keys go out under the gateway's message limit, and since the browser keeps Ctrl+W and Cmd+W,
  // closing the tab asks while a running terminal has the keyboard
  const inWebApp = useHostCapabilities().kind === 'web'
  // A workspace viewer reads the output and sends nothing (RUN-07: opening, typing and restarting need an editor), and so
  // does a phone, whose keyboard has no Ctrl, Tab or arrows (EVR-2)
  const mayType = useRoleAllows(RPC_CHANNELS.terminal.OPEN)
  const readOnly = phone || !mayType
  const readOnlyRef = React.useRef(readOnly)
  readOnlyRef.current = readOnly
  // OPS-16's switch: off while the flags say so, or after the gateway refused for it under the flag value of then
  // (a change of the flag, or the retry after a minute, decides again)
  const terminalOn = useFeatureOn('cloud.terminal')
  // Then the terminals of others are not shown (CTL-8), so that there may be some although none is shown
  const ownTerminals = useFeatureOn('cloud.personal_secrets')
  const secrets = ownTerminals ? known : undefined
  const terminalOnRef = React.useRef(terminalOn)
  terminalOnRef.current = terminalOn
  const [refusal, setRefusal] = React.useState<{ flagWas: boolean } | null>(null)
  const switchedOff = !terminalOn || (refusal !== null && refusal.flagWas === terminalOn)
  React.useEffect(() => {
    if (!refusal) return
    const timer = setTimeout(() => setRefusal(null), SWITCHED_OFF_RETRY_MS)
    return () => clearTimeout(timer)
  }, [refusal])

  const api = typeof window !== 'undefined' ? window.electronAPI?.terminal : undefined

  // The switch went on while this terminal was open: the workspace hears of it with its next word to the platform. One of an older image never says
  const asksWhose = ownTerminals && !known && !isTask && !readOnly && status.state === 'running'
  React.useEffect(() => {
    if (!asksWhose || !api) return
    let asked = 0
    const timer = setInterval(() => {
      if (++asked >= WHOSE_ASKS) clearInterval(timer)
      void Promise.resolve(api.list(sessionId)).then((list) => setKnown(list.find((one) => one.terminalId === terminalId)?.secrets)).catch(() => {})
    }, WHOSE_ASK_MS)
    return () => clearInterval(timer)
  }, [asksWhose, api, sessionId, terminalId])

  // One xterm view per mounted session
  React.useEffect(() => {
    const host = hostRef.current
    if (!host) return
    if (!api) {
      setStatus({ state: 'error', message: t('terminal.unavailable') })
      return
    }
    if (switchedOff) {
      noteTerminalSwitchedOff()
      setStatus({ state: 'off' })
      return
    }
    const refused = (error: unknown) => {
      if (!isFeatureDisabled(error)) return false
      noteTerminalSwitchedOff()
      setRefusal({ flagWas: terminalOnRef.current })
      return true
    }

    const openLink = (event: MouseEvent, uri: string) => {
      event.preventDefault()
      if (isOpenableTerminalLink(uri)) void Promise.resolve(window.electronAPI.openUrl(uri.trim())).catch(() => {})
    }
    const term = new Terminal({
      ...terminalOptions(host, terminalSettingsFor(getEditorSettingsSnapshot().values)),
      ...(readOnly ? { disableStdin: true, cursorBlink: false } : {}),
      // For `term.unicode` below
      allowProposedApi: true,
      theme: readTerminalTheme(host, isDark),
      // OSC 8 hyperlinks a program prints: the same rule as the links found in the text (xterm's own
      // handler would ask with `confirm()` and open any scheme in a new window)
      linkHandler: { activate: openLink, allowNonHttpProtocols: false },
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.loadAddon(new WebLinksAddon(openLink, { urlRegex: TERMINAL_ADDRESS }))
    // An emoji takes two columns, as bash and every program counts it; xterm's own table is from 2010 and gives it one, so
    // it covered the next character and the cursor was off behind it (terminal-screen.ts has the same table)
    term.loadAddon(new Unicode11Addon())
    term.unicode.activeVersion = '11'
    term.open(host)
    termRef.current = term
    fitRef.current = fit

    let disposed = false

    const safeFit = () => {
      if (disposed || host.clientWidth === 0 || host.clientHeight === 0) return
      try {
        fit.fit()
      } catch {
        // Not laid out yet
      }
    }
    safeFit()

    // A viewer's panel: the output read every second, nothing sent (terminal-watch.ts)
    if (readOnly) {
      setStatus({ state: 'starting' })
      const watch = watchTerminalOutput({
        api,
        terminalId,
        screen: { reset: () => term.reset(), write: data => term.write(data) },
        onState: (state) => {
          if (!state.open) setStatus({ state: 'none' })
          else if (state.running) setStatus({ state: 'running', cwd: state.cwd, shell: state.shell })
          else setStatus({ state: 'exited', cwd: state.cwd, shell: state.shell, exitCode: state.exitCode })
        },
      })
      const redrawSub = term.onResize(() => watch.redraw())
      let readFrame = 0
      const readObserver = new ResizeObserver(() => {
        cancelAnimationFrame(readFrame)
        readFrame = requestAnimationFrame(safeFit)
      })
      readObserver.observe(host)
      return () => {
        disposed = true
        watch.dispose()
        redrawSub.dispose()
        cancelAnimationFrame(readFrame)
        readObserver.disconnect()
        term.dispose()
        termRef.current = null
        fitRef.current = null
      }
    }

    const exitedLine = (code: number | null) =>
      `\r\n${DIM}[${endText(t, code)} · ${(isTask ? t('terminal.pressEnterToRerun') : t('terminal.pressEnterToRestart'))}]${RESET}\r\n`

    // Opens (or reattaches to) the terminal, and again after a reconnect (terminal-attachment.ts)
    setStatus({ state: 'starting' })
    const view = crypto.randomUUID()
    let startedAt: number | undefined
    const attachment = attachTerminal({
      api,
      terminalId,
      by: view,
      screen: { reset: () => term.reset(), write: data => term.write(data), size: () => ({ cols: term.cols, rows: term.rows }) },
      onReconnected: window.electronAPI.onReconnected?.bind(window.electronAPI),
      events: {
        attached: (info: TerminalInfo, { again }) => {
          // What was typed while the connection was gone: for this process it goes out now (terminal-input.ts)
          const isAllTyped = again && info.running && info.startedAt === startedAt ? input.resume(info.typed) : input.forget()
          if (!isAllTyped && again) toast.error(t('terminal.typedNotSent'), { id: 'terminal-typed' })
          startedAt = info.startedAt
          // Stopped by OPS-16's switch, which is on again: it starts again by itself
          if (!info.running && resumeAfterSwitch(terminalId)) {
            restartRef.current()
            return
          }
          if (info.running) settleTerminalSwitch(terminalId)
          setKnown(info.secrets)
          if (info.running) {
            setStatus({ state: 'running', cwd: info.cwd, shell: info.shell })
          } else {
            setStatus({ state: 'exited', cwd: info.cwd, shell: info.shell, exitCode: info.exitCode })
            term.write(exitedLine(info.exitCode))
          }
          if (autoFocus && !again) term.focus()
        },
        failed: (error: unknown) => {
          if (refused(error)) return
          const message = error instanceof Error ? error.message : String(error)
          setStatus({ state: 'error', message: t('terminal.startFailed', { error: message }) })
        },
        exited: (exitCode) => {
          const current = statusRef.current
          if (current.state === 'running') setStatus({ state: 'exited', cwd: current.cwd, shell: current.shell, exitCode })
          term.write(exitedLine(exitCode))
        },
      },
    })

    const restart = () => {
      setStatus({ state: 'starting' })
      attachment.restart()
    }
    restartRef.current = restart

    // Keys go out under the web gateway's message limit (terminal-input.ts); on the desktop each as it comes
    const input = createTerminalInput({
      send: async (data, n) => {
        try {
          await api.write(terminalId, data, { by: view, n })
        } catch (error) {
          if (!refused(error)) throw error
        }
      },
      intervalMs: inWebApp ? WEB_TERMINAL_INPUT_INTERVAL_MS : 0,
    })
    const inputSub = term.onData((data) => {
      const current = statusRef.current
      if (current.state === 'exited') {
        if (data === '\r') restart()
        return
      }
      if (current.state !== 'running') return
      input.write(data)
    })
    const resizeSub = term.onResize(({ cols, rows }) => {
      if (attachment.attached) void api.resize(terminalId, cols, rows)
    })

    // Copy / paste keys that would otherwise reach the shell (Ctrl+C stays SIGINT unless text is
    // selected); the terminal toggle stays with the app. The clipboard is read only from the paste key.
    term.attachCustomKeyEventHandler(createTerminalKeyHandler({
      isMac,
      isWindows: navigator.userAgent.includes('Windows'),
      mayType: () => !readOnlyRef.current,
      hasSelection: () => term.hasSelection(),
      selection: () => term.getSelection(),
      clearSelection: () => term.clearSelection(),
      writeClipboard: text => navigator.clipboard.writeText(text),
      readClipboard: () => navigator.clipboard.readText(),
      paste: text => term.paste(text),
      onPasteDenied: () => { toast.error(t('cloud.browser.pasteDenied'), { id: 'terminal-paste' }) },
    }))

    let frame = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(safeFit)
    })
    observer.observe(host)

    // Closing the tab asks first while this terminal has the keyboard and its process runs (web app)
    let focused = false
    const onFocus = () => { focused = true }
    const onBlur = () => { focused = false }
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      // Not when the app loads the page itself (the workspace is gone, a sign-in): page-leave.ts
      if (!focused || statusRef.current.state !== 'running' || isLeavingOnPurpose()) return
      event.preventDefault()
      event.returnValue = ''
    }
    if (inWebApp) {
      term.textarea?.addEventListener('focus', onFocus)
      term.textarea?.addEventListener('blur', onBlur)
      window.addEventListener('beforeunload', onBeforeUnload)
    }

    return () => {
      disposed = true
      attachment.dispose()
      if (inWebApp) {
        term.textarea?.removeEventListener('focus', onFocus)
        term.textarea?.removeEventListener('blur', onBlur)
        window.removeEventListener('beforeunload', onBeforeUnload)
      }
      cancelAnimationFrame(frame)
      observer.disconnect()
      inputSub.dispose()
      input.dispose()
      resizeSub.dispose()
      term.dispose()
      termRef.current = null
      fitRef.current = null
      restartRef.current = () => {}
    }
    // The theme is applied by the effect below without recreating the view
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [terminalId, api, readOnly, switchedOff])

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
        <span className={cn('text-[0.8125rem] font-medium text-foreground', isTask && 'min-w-0 shrink truncate')} title={isTask ? name : undefined}>
          {isTask ? (name ?? t('terminal.title')) : t('terminal.title')}
        </span>
        {shell && !isTask && <span className="min-w-0 truncate text-[0.75rem] text-tertiary">{shellName(shell)}</span>}
        {cwd && (
          <span className="min-w-0 truncate text-[0.75rem] text-tertiary" title={cwd}>
            · {folderName(cwd)}
          </span>
        )}
        {status.state === 'exited' && (
          <span className="min-w-0 truncate text-[0.75rem] text-tertiary">· {endText(t, status.exitCode)}</span>
        )}
        <span className="flex-1" />
        {secrets && !readOnly && status.state !== 'off' && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span data-terminal-secrets={secrets} tabIndex={0} className="shrink-0 rounded bg-fill-hover px-1.5 py-0.5 text-[0.75rem] font-medium text-foreground">
                {t(secrets === 'own' ? 'cloud.terminal.own' : 'cloud.terminal.shared')}
              </span>
            </TooltipTrigger>
            <TooltipContent side="top">{t(secrets === 'own' ? 'cloud.terminal.ownHint' : 'cloud.terminal.sharedHint')}</TooltipContent>
          </Tooltip>
        )}
        {readOnly && (
          <span data-terminal-view-only="" title={mayType ? undefined : t('cloud.terminal.viewOnlyHint')} className="shrink-0 rounded bg-fill-hover px-1.5 py-0.5 text-[0.75rem] font-medium text-foreground">
            {t('cloud.terminal.viewOnly')}
          </span>
        )}
        {!readOnly && status.state !== 'off' && (<>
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
        </>)}
        {onClose && (
          <PanelButton label={t('terminal.closePane')} onClick={onClose}>
            <X className="size-4" strokeWidth={1.75} />
          </PanelButton>
        )}
      </div>
      {phone && mayType && status.state !== 'off' && (
        <p className="shrink-0 border-b border-subtle px-3 py-2 text-label-sm text-secondary" data-terminal-phone="">{t('terminal.phone')}</p>
      )}
      {secrets === 'shared' && !isTask && !readOnly && status.state !== 'off' && (
        <p className="shrink-0 border-b border-subtle px-3 py-2 text-label-sm text-secondary" data-terminal-shared="">{t('cloud.terminal.sharedShell')}</p>
      )}
      <div className="relative min-h-0 flex-1">
        {/* Padding on the wrapper: the fit addon measures the host's parent */}
        <div className="absolute inset-0 pb-1 pl-3 pt-1.5">
          <div ref={hostRef} data-terminal-view="" className="h-full w-full" />
        </div>
        {status.state === 'error' && (
          <div role="alert" className="absolute inset-0 flex items-center justify-center bg-background p-4 text-center text-[0.8125rem] text-secondary">
            {status.message}
          </div>
        )}
        {status.state === 'off' && (
          <div role="status" data-terminal-switched-off="" className="absolute inset-0 flex items-center justify-center bg-background p-4 text-center text-[0.8125rem] text-secondary">
            {t('cloud.terminal.switchedOff')}
          </div>
        )}
        {status.state === 'none' && (
          <div role="status" data-terminal-none="" className="absolute inset-0 flex items-center justify-center bg-background p-4 text-center text-[0.8125rem] text-secondary">
            {t(phone && mayType ? 'terminal.phoneNone' : ownTerminals ? 'cloud.terminal.noneShared' : 'cloud.terminal.noneOpen')}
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
