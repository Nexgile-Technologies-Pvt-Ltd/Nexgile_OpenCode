/**
 * The cards the editor commands open (MSH-09): `/context`, `/memory`, `/goal`, `/batch`,
 * `/import`, `/migrate-to-skills` and `/spec`. Each card loads what it shows itself; nothing in
 * them is sent to the agent unless the user asks (Compact, a spec prompt).
 */

import { searchItems } from '@nexgile/shared/search'
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Spinner } from '@nexgile/ui'
import type { EditorCommand } from '@nexgile/shared/slash-commands'
import { IMPORT_TOOLS, IMPORT_TOOL_LABELS, SPEC_COMMAND_USAGE, SPEC_SUBCOMMANDS, matchSpecName, type SpecNewVariant } from '@nexgile/shared/slash-commands'
import { parseTasksMd, selectRunnableTasks, taskLabel, type ParsedTasksMd } from '@nexgile/shared/specs/tasks-md'
import type {
  BatchPlan,
  BatchPlanProgress,
  BatchPublish,
  BatchStartResult,
  ContextUsageReport,
  ImportApplyResult,
  ImportPlan,
  MigrateApplyResult,
  MigratePlan,
  SessionGoalReport,
} from '@nexgile/shared/protocol'
import type { MemoryEntry, MemoryOverview, MemoryScope } from '@nexgile/shared/memory'
import { analyzeRequirements, buildAnalyzeRequirementsPrompt } from '@nexgile/shared/specs/analyze'
import { Button } from '@/components/ui/button'
import { navigate, routes } from '@/lib/navigate'
import { openFileInWorkbench } from '@/atoms/workbench'
import { cn } from '@/lib/utils'
import { goalFigures, notifyGoalChanged } from './GoalChip'
import { requestSpecDoc } from '@/components/specs/spec-doc-request'

export type EditorCard =
  | { kind: 'context' }
  | { kind: 'memory'; command: Extract<EditorCommand, { id: 'memory' }> }
  | { kind: 'goal'; command: Extract<EditorCommand, { id: 'goal' }> }
  | { kind: 'batch'; command: Extract<EditorCommand, { id: 'batch' }> }
  | { kind: 'import'; command: Extract<EditorCommand, { id: 'import' }> }
  | { kind: 'migrate'; command: Extract<EditorCommand, { id: 'migrate-to-skills' }> }
  | { kind: 'spec'; command: Extract<EditorCommand, { id: 'spec' }> }

export interface EditorCardContext {
  sessionId: string
  workspaceId: string | null
  workingDirectory?: string
  /** Send a message in this chat (Compact, spec prompts) */
  sendMessage: (text: string) => void
  close: () => void
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function formatTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`
  if (tokens >= 10_000) return `${Math.round(tokens / 1000)}k`
  if (tokens >= 1000) return `${(tokens / 1000).toFixed(1)}k`
  return String(tokens)
}

function Loading() {
  const { t } = useTranslation()
  return <div className="flex items-center gap-2 py-6 text-label-sm text-tertiary"><Spinner className="text-label-sm" />{t('common.loading')}</div>
}

function ErrorLine({ message }: { message: string }) {
  return <p role="alert" className="py-2 text-label-sm text-destructive">{message}</p>
}

/** `load` gets a signal that aborts when the card closes or loads again (a load that polls stops then) */
function useEditorCommand<T>(load: (signal: AbortSignal) => Promise<T>, deps: React.DependencyList): { data: T | null; error: string | null; loading: boolean; reload: () => void } {
  const [data, setData] = React.useState<T | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [nonce, setNonce] = React.useState(0)
  React.useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    load(controller.signal).then(
      value => { if (!controller.signal.aborted) { setData(value); setLoading(false) } },
      err => { if (!controller.signal.aborted) { setError(errorText(err)); setLoading(false) } },
    )
    return () => { controller.abort() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce])
  return { data, error, loading, reload: () => setNonce(n => n + 1) }
}

// ---------------------------------------------------------------------------
// /context
// ---------------------------------------------------------------------------

const CONTEXT_COLORS: Record<string, string> = {
  system: 'bg-[var(--purple,#8b5cf6)]',
  messages: 'bg-[var(--accent,#3b82f6)]',
  'tool-calls': 'bg-[var(--warning,#f59e0b)]',
  'tool-results': 'bg-[var(--success,#10b981)]',
  attachments: 'bg-[var(--pink,#ec4899)]',
  free: 'bg-fill-hover',
}

export function ContextCard({ ctx }: { ctx: EditorCardContext }) {
  const { t } = useTranslation()
  const { data, error, loading } = useEditorCommand<ContextUsageReport>(
    () => window.electronAPI.sessionCommand(ctx.sessionId, { type: 'editorCommand', request: { kind: 'contextUsage' } }),
    [ctx.sessionId],
  )
  if (loading) return <Loading />
  if (error || !data) return <ErrorLine message={error ?? t('editorCommands.failed')} />
  const total = data.limitTokens ?? data.categories.reduce((sum, c) => sum + c.tokens, 0)
  const percent = data.usedTokens !== null && data.limitTokens ? Math.round((data.usedTokens / data.limitTokens) * 100) : null
  return (
    <div className="flex flex-col gap-3">
      <p className="text-label">
        {data.usedTokens === null
          ? t('editorCommands.context.unknown')
          : data.limitTokens
            ? t('editorCommands.context.summary', { used: formatTokens(data.usedTokens), limit: formatTokens(data.limitTokens), percent })
            : t('editorCommands.context.summaryNoLimit', { used: formatTokens(data.usedTokens) })}
      </p>
      {total > 0 && (
        <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-fill-hover" aria-hidden="true">
          {data.categories.filter(c => c.tokens > 0).map(c => (
            <div key={c.id} className={CONTEXT_COLORS[c.id]} style={{ width: `${Math.max(0.5, (c.tokens / total) * 100)}%` }} />
          ))}
        </div>
      )}
      <table className="w-full text-label" aria-label={t('editorCommands.context.byCategory')}>
        <tbody>
          {data.categories.map(category => (
            <tr key={category.id} className="border-b border-subtle last:border-0">
              <td className="py-1.5">
                <span className={cn('mr-2 inline-block size-2.5 rounded-sm align-middle', CONTEXT_COLORS[category.id])} aria-hidden="true" />
                {t(`editorCommands.context.category.${category.id}`)}
              </td>
              <td className="py-1.5 text-right tabular-nums">{formatTokens(category.tokens)}</td>
              <td className="w-14 py-1.5 text-right tabular-nums text-tertiary">{total > 0 ? `${Math.round((category.tokens / total) * 100)}%` : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-label-sm text-tertiary">
        {t('editorCommands.context.estimateNote', { count: data.messageCount })}
        {data.compacted ? ` ${t('editorCommands.context.compactedNote')}` : ''}
      </p>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={() => { ctx.sendMessage('/compact'); ctx.close() }}>{t('editorCommands.context.compact')}</Button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// /memory
// ---------------------------------------------------------------------------

interface MemoryRow { entry: MemoryEntry; scopeLabel: string; projectId?: string; path: string }

function memoryRows(overview: MemoryOverview, t: (key: string, o?: Record<string, unknown>) => string): MemoryRow[] {
  return [
    ...overview.global.entries.map(entry => ({ entry, scopeLabel: t('editorCommands.memory.account'), path: overview.global.path })),
    ...overview.projects.flatMap(project => project.entries.map(entry => ({
      entry,
      scopeLabel: project.projectName,
      projectId: project.projectId,
      path: project.memoryPath,
    }))),
  ]
}

export function MemoryCard({ ctx, command }: { ctx: EditorCardContext; command: Extract<EditorCommand, { id: 'memory' }> }) {
  const { t } = useTranslation()
  const opened = React.useRef(false)
  React.useEffect(() => {
    if (command.action === 'open' && !opened.current) {
      opened.current = true
      navigate(routes.view.settings('memory'))
      ctx.close()
    }
  }, [command.action, ctx])
  const { data, error, loading, reload } = useEditorCommand<MemoryOverview>(
    () => window.electronAPI.getMemoryOverview(ctx.workspaceId),
    [ctx.workspaceId],
  )
  if (command.action === 'open') return null
  if (command.action === 'help') {
    return (
      <dl className="flex flex-col gap-2 text-label" aria-label={t('editorCommands.memory.helpTitle')}>
        {(['show', 'name', 'edit', 'forget', 'open', 'help'] as const).map(key => (
          <div key={key}>
            <dt className="font-mono text-label-sm">{t(`editorCommands.memory.help.${key}.usage`)}</dt>
            <dd className="text-label-sm text-secondary">{t(`editorCommands.memory.help.${key}.text`)}</dd>
          </div>
        ))}
      </dl>
    )
  }
  if (loading) return <Loading />
  if (error || !data) return <ErrorLine message={error ?? t('editorCommands.failed')} />
  const filter = 'name' in command ? command.name : ''
  const rows = searchItems(memoryRows(data, t), filter, row => [row.entry.title, row.entry.content, row.entry.field, row.scopeLabel])
  const forget = async (row: MemoryRow) => {
    try {
      const scope: MemoryScope = row.entry.scope
      await window.electronAPI.deleteMemoryEntry(ctx.workspaceId, { scope, id: row.entry.id, ...(row.projectId ? { projectId: row.projectId } : {}) })
      toast.success(t('editorCommands.memory.forgotten'))
      reload()
    } catch (err) {
      toast.error(t('editorCommands.failed'), { description: errorText(err) })
    }
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-label-sm text-secondary">
        {command.action === 'forget'
          ? t('editorCommands.memory.forgetIntro', { name: filter })
          : command.action === 'edit'
            ? t('editorCommands.memory.editIntro', { name: filter })
            : filter
              ? t('editorCommands.memory.matching', { name: filter, count: rows.length })
              : t('editorCommands.memory.all', { count: rows.length })}
      </p>
      {rows.length === 0 ? (
        <p className="py-3 text-label-sm text-tertiary">{t('editorCommands.memory.none')}</p>
      ) : (
        <ul className="flex max-h-80 flex-col divide-y divide-separator overflow-y-auto" aria-label={t('editorCommands.memory.listLabel')}>
          {rows.map(row => (
            <li key={`${row.entry.scope}:${row.projectId ?? ''}:${row.entry.id}`} className="flex items-start gap-2 py-2">
              <div className="min-w-0 flex-1">
                <div className="whitespace-pre-wrap break-words text-label">{row.entry.content || row.entry.title}</div>
                <div className="truncate text-label-sm text-tertiary">{[t(`settings.memory.types.${row.entry.type}`), row.scopeLabel].join(' · ')}</div>
              </div>
              {/* Edit opens the file that holds the memory: a project's MEMORY.md, or preferences.json for
                  account memory (which had no Edit, so `/memory edit <name>` could not edit it) */}
              {row.path && (
                <Button size="sm" variant="ghost" onClick={() => { openFileInWorkbench(row.path); ctx.close() }}>{t('editorCommands.memory.edit')}</Button>
              )}
              <Button size="sm" variant={command.action === 'forget' ? 'danger-solid' : 'danger'} onClick={() => void forget(row)}>{t('editorCommands.memory.forget')}</Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex justify-end">
        <Button variant="secondary" onClick={() => { navigate(routes.view.settings('memory')); ctx.close() }}>{t('editorCommands.memory.openSettings')}</Button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// /goal
// ---------------------------------------------------------------------------

export function GoalCard({ ctx, command }: { ctx: EditorCardContext; command: Extract<EditorCommand, { id: 'goal' }> }) {
  const { t } = useTranslation()
  const { data, error, loading, reload } = useEditorCommand<SessionGoalReport | null>(async () => {
    if (command.action === 'set') return window.electronAPI.sessionCommand(ctx.sessionId, { type: 'editorCommand', request: { kind: 'goalSet', condition: command.condition } })
    if (command.action === 'clear') return window.electronAPI.sessionCommand(ctx.sessionId, { type: 'editorCommand', request: { kind: 'goalClear' } })
    return window.electronAPI.sessionCommand(ctx.sessionId, { type: 'editorCommand', request: { kind: 'goalGet' } })
  }, [ctx.sessionId, command])
  // Setting or clearing it here changes what the composer's goal chip shows
  React.useEffect(() => {
    if (!loading && !error && command.action !== 'status') notifyGoalChanged(ctx.sessionId)
  }, [loading, error, command.action, ctx.sessionId])
  if (loading) return <Loading />
  if (error) return <ErrorLine message={error} />
  if (!data) {
    return <p className="text-label" role="status">{command.action === 'clear' ? t('editorCommands.goal.cleared') : t('editorCommands.goal.none')}</p>
  }
  const clear = async () => {
    try {
      await window.electronAPI.sessionCommand(ctx.sessionId, { type: 'editorCommand', request: { kind: 'goalClear' } })
      notifyGoalChanged(ctx.sessionId)
      toast.success(t('editorCommands.goal.cleared'))
      ctx.close()
    } catch (err) {
      toast.error(t('editorCommands.failed'), { description: errorText(err) })
      reload()
    }
  }
  return (
    <div className="flex flex-col gap-3" role="status">
      {command.action === 'set' && <p className="text-label-sm text-secondary">{t('editorCommands.goal.setIntro')}</p>}
      <div className="rounded-md bg-fill-hover px-3 py-2 text-label">{data.condition}</div>
      <p className="text-label-sm">
        <span className="font-medium">{t(`editorCommands.goal.status.${data.status}`)}</span>
        {data.attempts > 0 && <span className="text-tertiary"> · {t('editorCommands.goal.attempts', { count: data.attempts })}</span>}
      </p>
      <p className="text-label-sm text-tertiary tabular-nums" data-goal-figures>{goalFigures(data, t)}</p>
      {data.lastReason && <p className="text-label-sm text-secondary">{t('editorCommands.goal.lastCheck', { reason: data.lastReason })}</p>}
      <div className="flex justify-end">
        <Button variant="secondary" onClick={() => void clear()}>{t('editorCommands.goal.clear')}</Button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Plans with ticks (/import, /migrate-to-skills, /batch)
// ---------------------------------------------------------------------------

interface PlanRow { id: string; title: string; detail: string; badge: string; selectable: boolean; note?: string }

function PlanList({ rows, selected, onToggle, label }: { rows: PlanRow[]; selected: Set<string>; onToggle: (id: string) => void; label: string }) {
  return (
    <ul className="flex max-h-80 flex-col divide-y divide-separator overflow-y-auto" aria-label={label}>
      {rows.map(row => (
        <li key={row.id} className="flex items-start gap-2 py-2">
          <input
            type="checkbox"
            className="mt-1"
            aria-label={row.title}
            checked={selected.has(row.id)}
            disabled={!row.selectable}
            onChange={() => onToggle(row.id)}
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="truncate text-label">{row.title}</span>
              <span className="shrink-0 rounded-sm bg-fill-hover px-1.5 text-[11px] text-secondary">{row.badge}</span>
            </div>
            <div className="text-label-sm text-tertiary [overflow-wrap:anywhere]">{row.detail}</div>
            {row.note && <div className="text-label-sm text-secondary">{row.note}</div>}
          </div>
        </li>
      ))}
    </ul>
  )
}

function useSelection(initial: string[]): [Set<string>, (id: string) => void, (ids: string[]) => void] {
  const [selected, setSelected] = React.useState(() => new Set(initial))
  const toggle = React.useCallback((id: string) => setSelected(prev => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  }), [])
  return [selected, toggle, ids => setSelected(new Set(ids))]
}

function shortPath(path: string, root?: string): string {
  return root && path.startsWith(root) ? path.slice(root.length).replace(/^[\\/]/, '') : path
}

export function ImportCard({ ctx, command }: { ctx: EditorCardContext; command: Extract<EditorCommand, { id: 'import' }> }) {
  const { t } = useTranslation()
  const { data, error, loading } = useEditorCommand<ImportPlan>(
    () => window.electronAPI.sessionCommand(ctx.sessionId, { type: 'editorCommand', request: { kind: 'importPlan', tools: command.tools, user: command.user } }),
    [ctx.sessionId, command],
  )
  const [selected, toggle, reset] = useSelection([])
  const [result, setResult] = React.useState<ImportApplyResult | null>(null)
  const [busy, setBusy] = React.useState(false)
  React.useEffect(() => { if (data) reset(data.items.filter(i => i.selected).map(i => i.id)) }, [data]) // eslint-disable-line react-hooks/exhaustive-deps
  if (loading) return <Loading />
  if (error || !data) return <ErrorLine message={error ?? t('editorCommands.failed')} />
  const apply = async () => {
    setBusy(true)
    try {
      const applied = await window.electronAPI.sessionCommand(ctx.sessionId, { type: 'editorCommand', request: { kind: 'importApply', tools: command.tools, user: command.user, itemIds: [...selected] } })
      setResult(applied)
    } catch (err) {
      toast.error(t('editorCommands.failed'), { description: errorText(err) })
    } finally {
      setBusy(false)
    }
  }
  if (result) {
    return (
      <div className="flex flex-col gap-2" role="status">
        <p className="text-label">{t('editorCommands.plan.written', { count: result.written.length })}</p>
        {result.errors.map(e => <ErrorLine key={e.id} message={`${e.id}: ${e.error}`} />)}
        <div className="flex justify-end"><Button onClick={ctx.close}>{t('common.done')}</Button></div>
      </div>
    )
  }
  const rows: PlanRow[] = data.items.map(item => ({
    id: item.id,
    title: `${t(`editorCommands.import.kind.${item.kind}`)}: ${item.name}`,
    detail: item.target ? `${shortPath(item.source, data.projectRoot)} → ${shortPath(item.target, data.projectRoot)}` : shortPath(item.source, data.projectRoot),
    badge: `${IMPORT_TOOL_LABELS[item.tool]} · ${t(`editorCommands.plan.status.${item.status}`)}`,
    selectable: item.status !== 'same' && item.status !== 'unsupported' && !command.dryRun,
    ...(item.note ? { note: t(`editorCommands.import.notes.${item.note.key}`, item.note.params) } : {}),
  }))
  return (
    <div className="flex flex-col gap-3">
      {command.dryRun && <p className="rounded-md bg-fill-hover px-3 py-2 text-label-sm" role="note">{t('editorCommands.plan.dryRun')}</p>}
      {command.user && <p className="text-label-sm text-secondary">{t('editorCommands.import.user')}</p>}
      {!command.user && !data.noProjectFolder && <p className="text-label-sm text-secondary [overflow-wrap:anywhere]">{t('editorCommands.import.folder', { folder: data.projectRoot })}</p>}
      {data.noProjectFolder && <p className="rounded-md bg-fill-hover px-3 py-2 text-label-sm" role="note">{t('editorCommands.import.noFolder')}</p>}
      {data.untrusted && <p className="rounded-md bg-fill-hover px-3 py-2 text-label-sm" role="note">{t('editorCommands.import.untrusted')}</p>}
      {command.unknown.length > 0 && <ErrorLine message={t('editorCommands.import.unknownArgs', { args: command.unknown.join(' '), tools: IMPORT_TOOLS.join(', ') })} />}
      {rows.length === 0
        ? (data.noProjectFolder ? null : <p className="py-3 text-label-sm text-tertiary">{t(command.user ? 'editorCommands.import.nothingUser' : 'editorCommands.import.nothing')}</p>)
        : <PlanList rows={rows} selected={selected} onToggle={toggle} label={t('editorCommands.plan.items')} />}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={ctx.close}>{command.dryRun ? t('common.close') : t('common.cancel')}</Button>
        {!command.dryRun && rows.length > 0 && (
          <Button disabled={busy || selected.size === 0} onClick={() => void apply()}>{t('editorCommands.import.apply', { count: selected.size })}</Button>
        )}
      </div>
    </div>
  )
}

export function MigrateCard({ ctx, command }: { ctx: EditorCardContext; command: Extract<EditorCommand, { id: 'migrate-to-skills' }> }) {
  const { t } = useTranslation()
  const request = { includeGlob: command.includeGlob, removeOriginals: command.removeOriginals }
  const { data, error, loading } = useEditorCommand<MigratePlan>(
    () => window.electronAPI.sessionCommand(ctx.sessionId, { type: 'editorCommand', request: { kind: 'migratePlan', ...request } }),
    [ctx.sessionId, command],
  )
  const [selected, toggle, reset] = useSelection([])
  const [result, setResult] = React.useState<MigrateApplyResult | null>(null)
  const [busy, setBusy] = React.useState(false)
  React.useEffect(() => { if (data) reset(data.items.filter(i => i.selected).map(i => i.id)) }, [data]) // eslint-disable-line react-hooks/exhaustive-deps
  if (loading) return <Loading />
  if (error || !data) return <ErrorLine message={error ?? t('editorCommands.failed')} />
  const apply = async () => {
    setBusy(true)
    try {
      setResult(await window.electronAPI.sessionCommand(ctx.sessionId, { type: 'editorCommand', request: { kind: 'migrateApply', ...request, itemIds: [...selected] } }))
    } catch (err) {
      toast.error(t('editorCommands.failed'), { description: errorText(err) })
    } finally {
      setBusy(false)
    }
  }
  if (result) {
    return (
      <div className="flex flex-col gap-2" role="status">
        <p className="text-label">{t('editorCommands.plan.written', { count: result.written.length })}</p>
        {result.removed.length > 0 && <p className="text-label-sm text-secondary">{t('editorCommands.migrate.removed', { count: result.removed.length })}</p>}
        {result.madeManual.length > 0 && <p className="text-label-sm text-secondary">{t('editorCommands.migrate.madeManual', { count: result.madeManual.length })}</p>}
        {result.errors.map(e => <ErrorLine key={e.id} message={`${e.id}: ${e.error}`} />)}
        <div className="flex justify-end"><Button onClick={ctx.close}>{t('common.done')}</Button></div>
      </div>
    )
  }
  const rows: PlanRow[] = data.items.map(item => ({
    id: item.id,
    title: `${t(`editorCommands.migrate.kind.${item.kind}`)}: ${item.name}`,
    detail: `${item.relativePath} → ${shortPath(item.target, data.projectRoot)}`,
    badge: `${item.origin === 'nexgile' ? '' : `${IMPORT_TOOL_LABELS[item.origin]} · `}${t(`editorCommands.migrate.status.${item.status}`)}`,
    note: t(`editorCommands.migrate.how.${item.kind === 'command' ? 'command' : item.inclusion ?? 'manual'}`),
    selectable: item.status === 'new' && !command.dryRun,
  }))
  return (
    <div className="flex flex-col gap-3">
      {command.dryRun && <p className="rounded-md bg-fill-hover px-3 py-2 text-label-sm" role="note">{t('editorCommands.plan.dryRun')}</p>}
      {!data.noProjectFolder && <p className="text-label-sm text-secondary [overflow-wrap:anywhere]">{t('editorCommands.import.folder', { folder: data.projectRoot })}</p>}
      {data.noProjectFolder && <p className="rounded-md bg-fill-hover px-3 py-2 text-label-sm" role="note">{t('editorCommands.migrate.noFolder')}</p>}
      {data.untrusted && <p className="rounded-md bg-fill-hover px-3 py-2 text-label-sm" role="note">{t('editorCommands.migrate.untrusted')}</p>}
      {command.removeOriginals && !command.dryRun && <p className="text-label-sm text-secondary">{t('editorCommands.migrate.removeNote')}</p>}
      {command.unknown.length > 0 && <ErrorLine message={t('editorCommands.migrate.unknownArgs', { args: command.unknown.join(' ') })} />}
      {rows.length === 0
        ? (data.noProjectFolder ? null : <p className="py-3 text-label-sm text-tertiary">{t('editorCommands.migrate.nothing')}</p>)
        : <PlanList rows={rows} selected={selected} onToggle={toggle} label={t('editorCommands.plan.items')} />}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={ctx.close}>{command.dryRun ? t('common.close') : t('common.cancel')}</Button>
        {!command.dryRun && rows.length > 0 && (
          <Button disabled={busy || selected.size === 0} onClick={() => void apply()}>{t('editorCommands.migrate.apply', { count: selected.size })}</Button>
        )}
      </div>
    </div>
  )
}

/** What the tasks do with their work in this repository: a draft PR, a pushed branch, or a commit only */
function batchIntro(t: (key: string) => string, publish: BatchPublish | undefined): string {
  if (publish?.kind === 'commit') return t('editorCommands.batch.introCommit')
  if (publish?.kind === 'push') {
    if (publish.reason === 'gh-missing') return t('editorCommands.batch.introPushGhMissing')
    if (publish.reason === 'gh-signed-out') return t('editorCommands.batch.introPushGhSignedOut')
    return t('editorCommands.batch.introPushNotGithub')
  }
  return t('editorCommands.batch.intro')
}

/** How often the /batch card asks whether its plan is ready */
const BATCH_PLAN_POLL_MS = 1000

export function BatchCard({ ctx, command }: { ctx: EditorCardContext; command: Extract<EditorCommand, { id: 'batch' }> }) {
  const { t } = useTranslation()
  const { data, error, loading } = useEditorCommand<BatchPlan | null>(async signal => {
    if (!command.description.trim()) return null
    // Planning can outlast a request, so it starts at once and the card asks until it is done
    const planId = crypto.randomUUID()
    let progress: BatchPlanProgress = await window.electronAPI.sessionCommand(ctx.sessionId, { type: 'editorCommand', request: { kind: 'batchPlan', description: command.description, planId } })
    while (progress.status === 'planning') {
      await new Promise(resolve => setTimeout(resolve, BATCH_PLAN_POLL_MS))
      if (signal.aborted) return null
      progress = await window.electronAPI.sessionCommand(ctx.sessionId, { type: 'editorCommand', request: { kind: 'batchPlanResult', planId } })
    }
    if (progress.status === 'failed') throw new Error(progress.error)
    return progress.plan
  }, [ctx.sessionId, command])
  const [selected, toggle, reset] = useSelection([])
  const [result, setResult] = React.useState<BatchStartResult | null>(null)
  const [busy, setBusy] = React.useState(false)
  React.useEffect(() => { if (data) reset(data.tasks.map(task => task.id)) }, [data]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!command.description.trim()) return <ErrorLine message={t('editorCommands.batch.needDescription')} />
  if (loading) return <div className="flex items-center gap-2 py-6 text-label-sm text-tertiary"><Spinner className="text-label-sm" />{t('editorCommands.batch.planning')}</div>
  if (error || !data) return <ErrorLine message={error ?? t('editorCommands.failed')} />
  const start = async () => {
    setBusy(true)
    try {
      setResult(await window.electronAPI.sessionCommand(ctx.sessionId, { type: 'editorCommand', request: { kind: 'batchStart', plan: data, taskIds: [...selected] } }))
    } catch (err) {
      toast.error(t('editorCommands.failed'), { description: errorText(err) })
    } finally {
      setBusy(false)
    }
  }
  if (result) {
    return (
      <div className="flex flex-col gap-2" role="status">
        <p className="text-label">{t('editorCommands.batch.started', { count: result.started.length })}</p>
        <ul className="flex flex-col gap-1">
          {result.started.map(s => {
            const task = data.tasks.find(x => x.id === s.taskId)
            return (
              <li key={s.sessionId} className="flex items-center gap-2 text-label-sm">
                <span className="min-w-0 flex-1 truncate">{task?.title ?? s.taskId} · <span className="text-tertiary">{s.branch}</span></span>
                <Button size="sm" variant="ghost" onClick={() => { navigate(routes.view.allSessions(s.sessionId)); ctx.close() }}>{t('editorCommands.batch.open')}</Button>
              </li>
            )
          })}
        </ul>
        {result.failed.map(f => <ErrorLine key={f.taskId} message={`${data.tasks.find(x => x.id === f.taskId)?.title ?? f.taskId}: ${f.error}`} />)}
        <div className="flex justify-end"><Button onClick={ctx.close}>{t('common.done')}</Button></div>
      </div>
    )
  }
  const rows: PlanRow[] = data.tasks.map(task => ({ id: task.id, title: task.title, detail: task.prompt, badge: task.branch, selectable: true }))
  return (
    <div className="flex flex-col gap-3">
      <p className="text-label-sm text-secondary">{batchIntro(t, data.publish)}</p>
      <PlanList rows={rows} selected={selected} onToggle={toggle} label={t('editorCommands.batch.tasks')} />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={ctx.close}>{t('common.cancel')}</Button>
        <Button disabled={busy || selected.size === 0} onClick={() => void start()}>{t('editorCommands.batch.approve', { count: selected.size })}</Button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// /spec
// ---------------------------------------------------------------------------

export function SpecCard({ ctx, command, onNewSpec }: {
  ctx: EditorCardContext
  command: Extract<EditorCommand, { id: 'spec' }>
  onNewSpec: (name: string, options: { variant?: SpecNewVariant; description?: string }) => void
}) {
  const { t } = useTranslation()
  const [busy, setBusy] = React.useState(false)
  const handled = React.useRef(false)
  const { data, error, loading } = useEditorCommand<string[]>(async () => {
    if (!ctx.workspaceId) return []
    const listing = await window.electronAPI.listSpecs(ctx.workspaceId, ctx.workingDirectory)
    return listing?.specs.map(spec => spec.name) ?? []
  }, [ctx.workspaceId, ctx.workingDirectory])
  const name = data && command.subcommand && command.subcommand !== 'new' ? matchSpecName(command.name, data) : null
  // `run` lists what it will run, and `start <task-id>` checks the task: both read the spec's tasks.md
  const needsTasks = !!name && (command.subcommand === 'run' || (command.subcommand === 'start' && !!command.taskId))
  const tasks = useEditorCommand<ParsedTasksMd | null>(async () => {
    if (!needsTasks || !name || !ctx.workspaceId) return null
    const spec = await window.electronAPI.getSpec(ctx.workspaceId, name, ctx.workingDirectory)
    return spec?.contents.tasks ? parseTasksMd(spec.contents.tasks) : null
  }, [needsTasks, name, ctx.workspaceId, ctx.workingDirectory])
  const task = command.taskId ? tasks.data?.byId.get(command.taskId) : undefined

  // Commands that need no confirmation run as soon as the spec (and the task) is known
  React.useEffect(() => {
    if (handled.current || loading || !data || !command.subcommand || !ctx.workspaceId) return
    const workspaceId = ctx.workspaceId
    const sub = command.subcommand
    if (sub === 'new') {
      handled.current = true
      onNewSpec(command.name, { ...(command.variant ? { variant: command.variant } : {}), ...(command.description ? { description: command.description } : {}) })
      ctx.close()
      return
    }
    if (!name || sub === 'run') return
    if (sub === 'start' && command.taskId && (tasks.loading || !task)) return
    handled.current = true
    void (async () => {
      try {
        if (sub === 'view') {
          if (command.file) requestSpecDoc(name, command.file)
          navigate(routes.view.specs(name))
        } else if (sub === 'sync') {
          const started = await window.electronAPI.syncSpecFiles(workspaceId, name, ctx.workingDirectory)
          toast.success(started.sessionId ? t('editorCommands.spec.syncStarted', { name }) : t('specs.tasks.allDone'))
        } else if (sub === 'analyze') {
          const spec = await window.electronAPI.getSpec(workspaceId, name, ctx.workingDirectory)
          const requirements = spec?.contents.requirements ?? spec?.contents.bugfix
          if (!requirements) throw new Error(t('editorCommands.spec.noRequirements', { name }))
          ctx.sendMessage(`${buildAnalyzeRequirementsPrompt({ specName: name, requirementsPath: `.nexgile/specs/${name}/${spec?.contents.requirements ? 'requirements.md' : 'bugfix.md'}`, analysis: analyzeRequirements(requirements) })}\n\n[spec:${name}]`)
        } else if (sub === 'start' && task) {
          ctx.sendMessage(t('editorCommands.spec.startTaskPrompt', { name, taskId: task.id, title: task.title, mention: `[spec:${name}]` }))
        } else if (sub === 'start') {
          ctx.sendMessage(t('editorCommands.spec.startPrompt', { name, mention: `[spec:${name}]` }))
        } else if (sub === 'trace') {
          ctx.sendMessage(t('editorCommands.spec.tracePrompt', { name, mention: `[spec:${name}]` }))
        }
        ctx.close()
      } catch (err) {
        toast.error(t('editorCommands.failed'), { description: errorText(err) })
        ctx.close()
      }
    })()
  }, [loading, data, name, command, ctx, onNewSpec, t, tasks.loading, task])

  if (loading) return <Loading />
  if (error) return <ErrorLine message={error} />
  if (!command.subcommand) {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-label-sm text-secondary">{t('editorCommands.spec.usage')}</p>
        <ul className="flex flex-col gap-1.5 text-label-sm">
          {SPEC_SUBCOMMANDS.map(sub => (
            <li key={sub}>
              <span className="font-mono [overflow-wrap:anywhere]">{SPEC_COMMAND_USAGE[sub]}</span>
              <span className="block text-tertiary">{t(`editorCommands.spec.sub.${sub}`)}</span>
            </li>
          ))}
        </ul>
      </div>
    )
  }
  if (command.subcommand === 'new') return null
  if (!name) {
    return (
      <div className="flex flex-col gap-2">
        <ErrorLine message={command.name ? t('editorCommands.spec.notFound', { name: command.name }) : t('editorCommands.spec.needName')} />
        {data && data.length > 0 && <p className="text-label-sm text-secondary">{t('editorCommands.spec.available', { names: data.join(', ') })}</p>}
        <p className="font-mono text-label-sm text-tertiary">{SPEC_COMMAND_USAGE[command.subcommand]}</p>
      </div>
    )
  }
  if (needsTasks && tasks.loading) return <Loading />
  if (needsTasks && tasks.error) return <ErrorLine message={tasks.error} />
  if (command.subcommand === 'start' && command.taskId) {
    if (task) return <Loading />
    const ids = tasks.data?.tasks.filter(x => !/^t\d+/.test(x.id)).map(x => x.id) ?? []
    return (
      <ErrorLine message={ids.length
        ? t('editorCommands.spec.taskNotFound', { name, taskId: command.taskId, ids: ids.join(', ') })
        : t('editorCommands.spec.noTasks', { name })} />
    )
  }
  if (command.subcommand !== 'run') return <Loading />
  // `/spec run <name> [--optional]` lists what it will run and asks first
  const runnable = tasks.data ? selectRunnableTasks(tasks.data, { includeOptional: command.includeOptional === true }) : []
  const optionalLeft = tasks.data && !command.includeOptional ? selectRunnableTasks(tasks.data, { includeOptional: true }).length - runnable.length : 0
  const run = async () => {
    if (!ctx.workspaceId) return
    setBusy(true)
    try {
      const started = await window.electronAPI.runSpecTasks(ctx.workspaceId, name, {
        workingDirectory: ctx.workingDirectory,
        ...(command.includeOptional ? { includeOptional: true } : {}),
      })
      toast.success(started.waves.length > 1
        ? t('specs.tasks.started', { count: started.taskIds.length, waves: started.waves.length })
        : t('specs.tasks.startedOneWave', { count: started.taskIds.length }))
      ctx.close()
    } catch (err) {
      toast.error(t('specs.tasks.runFailed'), { description: errorText(err) })
    } finally {
      setBusy(false)
    }
  }
  if (!tasks.data) return <ErrorLine message={t('editorCommands.spec.noTasks', { name })} />
  if (runnable.length === 0) {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-label">{t('editorCommands.spec.runNothing', { name })}</p>
        {optionalLeft > 0 && <p className="text-label-sm text-secondary">{t('editorCommands.spec.runOptionalLeft', { count: optionalLeft, name })}</p>}
        <div className="flex justify-end"><Button onClick={ctx.close}>{t('common.close')}</Button></div>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-label">{t('editorCommands.spec.runConfirm', { name })}</p>
      <ul className="flex max-h-60 flex-col gap-1 overflow-y-auto text-label-sm" aria-label={t('editorCommands.spec.runList')}>
        {runnable.map(x => (
          <li key={x.id} className="[overflow-wrap:anywhere]">{taskLabel(x)}{x.optional && <span className="text-tertiary"> · {t('editorCommands.spec.optional')}</span>}</li>
        ))}
      </ul>
      {optionalLeft > 0 && <p className="text-label-sm text-secondary">{t('editorCommands.spec.runOptionalLeft', { count: optionalLeft, name })}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={ctx.close}>{t('common.cancel')}</Button>
        <Button disabled={busy} onClick={() => void run()}>{t('editorCommands.spec.runApprove', { count: runnable.length })}</Button>
      </div>
    </div>
  )
}
