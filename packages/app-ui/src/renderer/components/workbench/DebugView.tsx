/**
 * Run and Debug view (issue #22): start a debug session (F5), step through it, and look at the
 * call stack, variables and breakpoints, with a debug console for output and evaluation.
 *
 * Self-contained: the workbench's side panel mounts it with the folder of launch configurations
 * and the chat session it debugs for. Breakpoints live in the editor's glyph margin; state comes
 * from debug-store.ts.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useAtomValue } from 'jotai'
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  ChevronDown,
  ChevronRight,
  CircleDot,
  Pause,
  Play,
  RotateCcw,
  Square,
  StepForward,
  Trash2,
  X,
} from 'lucide-react'
import type { DebugScope, DebugStackFrame, DebugVariable } from '@nexgile/shared/protocol'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { getPathBasename } from '@/lib/platform'
import { useActionRegistry, type ActionId } from '@/actions'
import { openFileInWorkbench, workbenchStateAtom } from '@/atoms/workbench'
import { getActiveTab } from './workbench-state'
import { debugKeyFor, debugStore, useDebugStore, type DebugConsoleEntry } from './debug-store'
import { startOrContinue } from './debug-commands'

export interface DebugViewProps {
  /** Folder whose .vscode/launch.json lists launch configurations */
  root: string | null
  /** Chat session the debug session belongs to */
  sessionId: string | null
}

const CURRENT_FILE = ''
const STOP_REASONS = new Set(['breakpoint', 'step', 'pause', 'entry', 'exception'])

function useShortcut(actionId: ActionId): string {
  const registry = useActionRegistry()
  const hotkey = registry.getHotkeyDisplay(actionId)
  return hotkey ? ` (${hotkey})` : ''
}

function ToolbarButton({ label, actionId, onClick, disabled, children, testId }: {
  label: string
  actionId?: ActionId
  onClick: () => void
  disabled?: boolean
  children: React.ReactNode
  testId?: string
}) {
  const shortcut = useShortcut(actionId ?? 'debug.start')
  const title = actionId ? `${label}${shortcut}` : label
  return (
    <button
      type="button"
      aria-label={label}
      title={title}
      data-testid={testId}
      onClick={onClick}
      disabled={disabled}
      className="flex size-7 shrink-0 items-center justify-center rounded-md text-secondary transition-[background-color,color] duration-micro hover:bg-fill-hover hover:text-foreground disabled:pointer-events-none disabled:text-disabled"
    >
      {children}
    </button>
  )
}

function Section({ title, children, defaultOpen = true, actions, testId, grow }: {
  title: string
  children: React.ReactNode
  defaultOpen?: boolean
  actions?: React.ReactNode
  testId?: string
  grow?: boolean
}) {
  const [open, setOpen] = React.useState(defaultOpen)
  return (
    <section aria-label={title} data-testid={testId} className={cn('flex min-h-0 flex-col border-t border-separator', open && grow && 'min-h-32 flex-1')}>
      <div className="group/header flex h-7 shrink-0 items-center gap-1 pl-1.5 pr-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(o => !o)}
          className="flex min-w-0 flex-1 items-center gap-1 text-[0.6875rem] font-semibold uppercase tracking-wide text-secondary"
        >
          {open ? <ChevronDown className="size-3.5" aria-hidden /> : <ChevronRight className="size-3.5" aria-hidden />}
          <span className="truncate">{title}</span>
        </button>
        {actions}
      </div>
      {open && <div className="min-h-0 overflow-auto pb-1">{children}</div>}
    </section>
  )
}

/** A scope or variable; expandable when it has children (fetched on first expand). */
function VariableNode({ debugKey, name, value, type, variablesReference, depth, defaultExpanded = false }: {
  debugKey: string
  name: string
  value?: string
  type?: string
  variablesReference: number
  depth: number
  defaultExpanded?: boolean
}) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = React.useState(false)
  const [children, setChildren] = React.useState<DebugVariable[] | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const expandable = variablesReference > 0

  const expand = React.useCallback(async (open: boolean) => {
    setExpanded(open)
    if (!open || children) return
    try {
      setChildren(await window.electronAPI.debug.variables(debugKey, variablesReference))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [children, debugKey, variablesReference])

  React.useEffect(() => {
    if (defaultExpanded && expandable) void expand(true)
    // Only on mount: a scope opens itself once
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const indent = { paddingLeft: 6 + depth * 12 }
  const content = (
    <>
      <span className={cn('shrink-0', value === undefined ? 'font-medium text-foreground' : 'text-accent')}>{name}</span>
      {!!value && <span className="text-tertiary">:</span>}
      {!!value && <span className="min-w-0 truncate font-mono text-[0.75rem] text-foreground" data-testid="debug-variable-value">{value}</span>}
    </>
  )
  return (
    <li data-testid="debug-variable" data-name={name}>
      {expandable ? (
        <button
          type="button"
          aria-expanded={expanded}
          title={type ? `${name}: ${type}` : name}
          onClick={() => { void expand(!expanded) }}
          style={indent}
          className="flex h-6 w-full min-w-0 items-center gap-1 pr-2 text-left text-label hover:bg-fill-hover"
        >
          {expanded ? <ChevronDown className="size-3.5 shrink-0 text-tertiary" aria-hidden /> : <ChevronRight className="size-3.5 shrink-0 text-tertiary" aria-hidden />}
          {content}
        </button>
      ) : (
        <div style={indent} title={type ? `${name}: ${type}` : name} className="flex h-6 min-w-0 items-center gap-1 pr-2 text-label">
          <span className="size-3.5 shrink-0" aria-hidden />
          {content}
        </div>
      )}
      {expanded && (
        <ul aria-label={name}>
          {error && <li style={{ paddingLeft: 24 + depth * 12 }} className="text-label-sm text-destructive">{error}</li>}
          {children?.length === 0 && <li style={{ paddingLeft: 24 + depth * 12 }} className="text-label-sm text-tertiary">{t('debug.noVariables')}</li>}
          {children?.map((child, i) => (
            <VariableNode
              key={`${child.name}:${i}`}
              debugKey={debugKey}
              name={child.name}
              value={child.value}
              type={child.type}
              variablesReference={child.variablesReference}
              depth={depth + 1}
            />
          ))}
        </ul>
      )}
    </li>
  )
}

function VariablesSection({ debugKey, frame }: { debugKey: string; frame: DebugStackFrame | null }) {
  const { t } = useTranslation()
  const [scopes, setScopes] = React.useState<DebugScope[] | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  React.useEffect(() => {
    setScopes(null)
    setError(null)
    if (!frame) return
    let cancelled = false
    window.electronAPI.debug.scopes(debugKey, frame.id)
      .then((result) => { if (!cancelled) setScopes(result) })
      .catch((e: unknown) => { if (!cancelled) setError(e instanceof Error ? e.message : String(e)) })
    return () => { cancelled = true }
  }, [debugKey, frame])

  return (
    <Section title={t('debug.variables')} testId="debug-variables" grow={!!frame}>
      {!frame && <p className="px-3 py-1.5 text-label-sm text-tertiary">{t('debug.notPaused')}</p>}
      {error && <p className="px-3 py-1.5 text-label-sm text-destructive">{error}</p>}
      {frame && scopes && (
        <ul aria-label={t('debug.variables')}>
          {scopes.map(scope => (
            <VariableNode
              key={`${scope.name}:${scope.variablesReference}`}
              debugKey={debugKey}
              name={scope.name}
              variablesReference={scope.variablesReference}
              depth={0}
              defaultExpanded={!scope.expensive}
            />
          ))}
        </ul>
      )}
    </Section>
  )
}

type StackRow = { kind: 'frame'; frame: DebugStackFrame } | { kind: 'internal'; frames: DebugStackFrame[] }

/** Frames, with each run of frames that have no file (runtime internals) folded into one row */
function stackRows(frames: DebugStackFrame[]): StackRow[] {
  const rows: StackRow[] = []
  for (const frame of frames) {
    const last = rows[rows.length - 1]
    if (frame.path) rows.push({ kind: 'frame', frame })
    else if (last?.kind === 'internal') last.frames.push(frame)
    else rows.push({ kind: 'internal', frames: [frame] })
  }
  return rows
}

function FrameButton({ debugKey, frame, selected }: { debugKey: string; frame: DebugStackFrame; selected: boolean }) {
  return (
    <button
      type="button"
      aria-current={selected ? 'true' : undefined}
      disabled={!frame.path}
      title={frame.path ? `${frame.path}:${frame.line}` : frame.name}
      data-testid="debug-frame"
      onClick={() => {
        debugStore.selectFrame(debugKey, frame.id)
        if (frame.path) openFileInWorkbench(frame.path)
      }}
      className={cn(
        'flex h-6 w-full min-w-0 items-center gap-2 px-3 text-left text-label hover:bg-fill-hover disabled:text-tertiary',
        selected && 'bg-fill-hover font-medium',
      )}
    >
      <span className="min-w-0 truncate">{frame.name}</span>
      {frame.path && (
        <span className="ml-auto shrink-0 text-label-sm text-tertiary">{getPathBasename(frame.path)}:{frame.line}</span>
      )}
    </button>
  )
}

function InternalFrames({ debugKey, frames, selectedId }: { debugKey: string; frames: DebugStackFrame[]; selectedId: number | null }) {
  const { t } = useTranslation()
  const [open, setOpen] = React.useState(false)
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
        className="flex h-6 w-full items-center gap-1 px-3 text-left text-label-sm text-tertiary hover:bg-fill-hover"
      >
        {open ? <ChevronDown className="size-3.5" aria-hidden /> : <ChevronRight className="size-3.5" aria-hidden />}
        {t('debug.internalFrames', { count: frames.length })}
      </button>
      {open && (
        <ol aria-label={t('debug.internalFrames', { count: frames.length })}>
          {frames.map(frame => (
            <li key={frame.id}><FrameButton debugKey={debugKey} frame={frame} selected={frame.id === selectedId} /></li>
          ))}
        </ol>
      )}
    </li>
  )
}

function CallStackSection({ debugKey, frames, selectedId }: { debugKey: string; frames: DebugStackFrame[]; selectedId: number | null }) {
  const { t } = useTranslation()
  return (
    <Section title={t('debug.callStack')} testId="debug-call-stack">
      {frames.length === 0 && <p className="px-3 py-1.5 text-label-sm text-tertiary">{t('debug.notPaused')}</p>}
      {frames.length > 0 && (
        <ol aria-label={t('debug.callStack')}>
          {stackRows(frames).map(row => row.kind === 'frame'
            ? <li key={row.frame.id}><FrameButton debugKey={debugKey} frame={row.frame} selected={row.frame.id === selectedId} /></li>
            : <InternalFrames key={`internal-${row.frames[0]!.id}`} debugKey={debugKey} frames={row.frames} selectedId={selectedId} />)}
        </ol>
      )}
    </Section>
  )
}

function BreakpointsSection() {
  const { t } = useTranslation()
  const store = useDebugStore()
  const breakpoints = store.allBreakpoints()
  return (
    <Section
      title={t('debug.breakpoints')}
      testId="debug-breakpoints"
      actions={breakpoints.length > 0 ? (
        <ToolbarButton label={t('debug.removeAllBreakpoints')} onClick={() => store.removeAllBreakpoints()}>
          <Trash2 className="size-3.5" />
        </ToolbarButton>
      ) : undefined}
    >
      {breakpoints.length === 0 && <p className="px-3 py-1.5 text-label-sm text-tertiary">{t('debug.noBreakpoints')}</p>}
      {breakpoints.length > 0 && (
        <ul aria-label={t('debug.breakpoints')}>
          {breakpoints.map(({ path, line }) => {
            const name = getPathBasename(path)
            return (
              <li key={`${path}:${line}`} className="group/row flex h-6 items-center gap-1 pl-3 pr-1 hover:bg-fill-hover" data-testid="debug-breakpoint">
                <CircleDot className="size-3 shrink-0 text-destructive" aria-hidden />
                <button
                  type="button"
                  title={`${path}:${line}`}
                  onClick={() => { openFileInWorkbench(path); store.requestReveal(path, line) }}
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-label"
                >
                  <span className="truncate">{name}</span>
                  <span className="shrink-0 text-label-sm text-tertiary">{t('debug.lineNumber', { line })}</span>
                </button>
                <button
                  type="button"
                  aria-label={t('debug.removeBreakpoint', { location: `${name}:${line}` })}
                  title={t('debug.removeBreakpoint', { location: `${name}:${line}` })}
                  onClick={() => store.toggleBreakpoint(path, line)}
                  className="flex size-6 shrink-0 items-center justify-center rounded text-secondary opacity-0 hover:bg-fill-pressed hover:text-foreground focus-visible:opacity-100 group-hover/row:opacity-100"
                >
                  <X className="size-3.5" />
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </Section>
  )
}

const CONSOLE_COLORS: Record<DebugConsoleEntry['category'], string> = {
  stdout: 'text-foreground',
  stderr: 'text-destructive',
  console: 'text-tertiary',
  important: 'text-info',
  input: 'text-secondary',
  result: 'text-foreground',
  error: 'text-destructive',
}

function DebugConsole({ debugKey, canEvaluate }: { debugKey: string; canEvaluate: boolean }) {
  const { t } = useTranslation()
  const store = useDebugStore()
  const entries = store.getConsole(debugKey)
  const [expression, setExpression] = React.useState('')
  const logRef = React.useRef<HTMLDivElement>(null)
  const lastText = entries[entries.length - 1]?.text

  // Follow new output
  React.useEffect(() => {
    const log = logRef.current
    if (log) log.scrollTop = log.scrollHeight
  }, [entries.length, lastText])

  return (
    <Section
      title={t('debug.console')}
      testId="debug-console"
      grow
      actions={entries.length > 0 ? (
        <ToolbarButton label={t('debug.clearConsole')} onClick={() => store.clearConsole(debugKey)}>
          <Trash2 className="size-3.5" />
        </ToolbarButton>
      ) : undefined}
    >
      <div
        ref={logRef}
        role="log"
        aria-label={t('debug.console')}
        data-testid="debug-console-output"
        className="max-h-60 min-h-12 overflow-auto px-3 font-mono text-[0.75rem] leading-[1.125rem]"
      >
        {entries.map(entry => (
          <div key={entry.id} className={cn('whitespace-pre-wrap break-words', CONSOLE_COLORS[entry.category])}>
            {entry.category === 'input' ? `› ${entry.text}` : entry.text}
          </div>
        ))}
      </div>
      <form
        className="px-2 pt-1"
        onSubmit={(e) => {
          e.preventDefault()
          const text = expression.trim()
          if (!text) return
          setExpression('')
          void store.evaluate(debugKey, text)
        }}
      >
        <input
          spellCheck={false}
          type="text"
          value={expression}
          onChange={(e) => setExpression(e.target.value)}
          disabled={!canEvaluate}
          aria-label={t('debug.evaluate')}
          placeholder={canEvaluate ? t('debug.evaluatePlaceholder') : t('debug.evaluateUnavailable')}
          className="h-7 w-full rounded-md border border-[color:var(--border-control)] bg-background px-2 font-mono text-[0.75rem] text-foreground placeholder:text-tertiary focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-focus disabled:opacity-60"
        />
      </form>
    </Section>
  )
}

export default function DebugView({ root, sessionId }: DebugViewProps) {
  const { t } = useTranslation()
  const store = useDebugStore()
  const debugKey = debugKeyFor(sessionId)
  const workbench = useAtomValue(workbenchStateAtom)
  const activeTab = getActiveTab(workbench)
  const activeFile = activeTab?.kind === 'file' ? activeTab.path ?? null : null

  // Again with every file that comes to the front, and before the list opens: launch.json may have been written meanwhile
  const readConfigs = React.useCallback(() => { void store.loadLaunchConfigs(root) }, [store, root])
  React.useEffect(() => {
    store.ensureListening()
    readConfigs()
  }, [store, readConfigs, activeFile])

  const state = store.getState(debugKey)
  const status = state?.status ?? null
  const active = status === 'starting' || status === 'running' || status === 'stopped'
  const stopped = status === 'stopped'
  const selectedFrame = store.getSelectedFrame(debugKey)
  const { configs, skipped, error: configError } = store.getLaunchConfigs(root)
  const selected = store.selectedConfig && configs.some(c => c.name === store.selectedConfig) ? store.selectedConfig : CURRENT_FILE
  const target = store.resolveLaunch(root, activeFile)
  const stopSerial = store.getStopSerial(debugKey)
  const startShortcut = useShortcut('debug.start')

  const statusText = (() => {
    if (!state) return null
    if (status === 'starting') return t('debug.status.starting')
    if (status === 'running') return t('debug.status.running')
    if (status === 'stopped') {
      const reason = state.stopReason ?? 'pause'
      return STOP_REASONS.has(reason) ? t(`debug.stopReason.${reason}`) : t('debug.stopReason.other', { reason })
    }
    if (state.error) return state.error
    return state.exitCode != null ? t('debug.status.exited', { code: state.exitCode }) : t('debug.status.ended')
  })()

  return (
    <div data-testid="debug-view" className="flex h-full min-h-0 flex-col">
      <div className="mb-2 flex h-9 shrink-0 items-center gap-1 border-b border-separator pl-3 pr-1">
        <h2 className="min-w-0 flex-1 truncate text-[0.6875rem] font-semibold uppercase tracking-wide text-muted-foreground">{t('debug.title')}</h2>
      </div>

      {/* Launch configuration and start */}
      <div className="shrink-0 space-y-1.5 px-3 pb-2">
        <select
          aria-label={t('debug.configuration')}
          value={selected}
          onChange={(e) => store.selectConfig(e.target.value || null)}
          // The agent, or anybody, may have written launch.json since the panel opened
          onPointerEnter={readConfigs}
          onFocus={readConfigs}
          className="h-7 w-full rounded-md border border-[color:var(--border-control)] bg-background px-1.5 text-label text-foreground"
        >
          <option value={CURRENT_FILE}>
            {activeFile ? t('debug.runCurrentFileNamed', { name: getPathBasename(activeFile) }) : t('debug.runCurrentFile')}
          </option>
          {configs.map(config => <option key={config.name} value={config.name}>{config.name}</option>)}
        </select>
        {configError && <p className="text-label-sm text-info">{configError}</p>}
        {skipped && <p className="text-label-sm text-tertiary [overflow-wrap:anywhere]">{t('debug.skippedConfigs', { names: skipped.join(', ') })}</p>}
        {!active && (
          <Button
            size="sm"
            data-testid="debug-start"
            disabled={!target}
            title={`${t('debug.start')}${startShortcut}`}
            onClick={() => startOrContinue({ debugKey, root, activeFile }, t('debug.noDebuggableFile'))}
            className="w-full"
          >
            <Play className="size-3.5" aria-hidden />
            {t('debug.start')}
          </Button>
        )}
        {!active && !target && <p className="text-label-sm text-tertiary">{t('debug.noDebuggableFile')}</p>}
      </div>

      {/* Toolbar while a session runs */}
      {active && (
        <div role="toolbar" aria-label={t('debug.toolbar')} className="flex shrink-0 items-center gap-0.5 px-2 pb-1.5">
          {stopped ? (
            <ToolbarButton label={t('debug.continue')} actionId="debug.start" testId="debug-continue" onClick={() => { void store.command(debugKey, 'continue') }}>
              <Play className="size-4" />
            </ToolbarButton>
          ) : (
            <ToolbarButton label={t('debug.pause')} actionId="debug.pause" testId="debug-pause" disabled={status !== 'running'} onClick={() => { void store.command(debugKey, 'pause') }}>
              <Pause className="size-4" />
            </ToolbarButton>
          )}
          <ToolbarButton label={t('debug.stepOver')} actionId="debug.stepOver" testId="debug-step-over" disabled={!stopped} onClick={() => { void store.command(debugKey, 'next') }}>
            <StepForward className="size-4" />
          </ToolbarButton>
          <ToolbarButton label={t('debug.stepInto')} actionId="debug.stepInto" testId="debug-step-into" disabled={!stopped} onClick={() => { void store.command(debugKey, 'stepIn') }}>
            <ArrowDownToLine className="size-4" />
          </ToolbarButton>
          <ToolbarButton label={t('debug.stepOut')} actionId="debug.stepOut" testId="debug-step-out" disabled={!stopped} onClick={() => { void store.command(debugKey, 'stepOut') }}>
            <ArrowUpFromLine className="size-4" />
          </ToolbarButton>
          <ToolbarButton label={t('debug.restart')} actionId="debug.restart" testId="debug-restart" onClick={() => { void store.restart(debugKey) }}>
            <RotateCcw className="size-4" />
          </ToolbarButton>
          <ToolbarButton label={t('debug.stop')} actionId="debug.stop" testId="debug-stop" onClick={() => { void store.stop(debugKey) }}>
            <Square className="size-3.5" />
          </ToolbarButton>
        </div>
      )}
      {statusText && (
        <p role="status" data-testid="debug-status" data-status={status ?? undefined} className={cn('shrink-0 px-3 pb-1.5 text-label-sm', state?.error ? 'line-clamp-4 wrap-anywhere text-destructive' : 'truncate text-secondary')} title={statusText}>
          {statusText}
        </p>
      )}

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <VariablesSection key={`${debugKey}:${stopSerial}`} debugKey={debugKey} frame={selectedFrame} />
        <CallStackSection debugKey={debugKey} frames={stopped ? state?.frames ?? [] : []} selectedId={selectedFrame?.id ?? null} />
        <BreakpointsSection />
        <DebugConsole debugKey={debugKey} canEvaluate={active} />
      </div>
    </div>
  )
}
