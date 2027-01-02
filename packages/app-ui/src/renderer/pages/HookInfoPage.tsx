/**
 * HookInfoPage — one hook's detail page (route `hooks/hook/<scope>/<id>`).
 *
 * Hook files (scopes project / global): the file's fields, why it does not load
 * (if it does not), Run (manual hooks), Edit, Open file, Delete, the last run's
 * output and the run history.
 *
 * automations.json entries (scope automation): what the entry is, the hook
 * trigger its event maps to, and "Convert to hook", which adds the equivalent
 * entries to the project's `.nexgile/hooks.json` (MSH-20) and leaves the
 * automation as it is.
 */

import * as React from 'react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertCircle, Bot, ListTodo, Play, SquareTerminal } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Info_Alert, Info_Badge, Info_Page, Info_Section, Info_Table } from '@/components/info'
import { HookFormDialog } from '@/components/hooks-panel/HookFormDialog'
import { hookActionTypeName, hookEventLabel, hookFileOpens, loadedHookMatcherText } from '@/components/hooks-panel/hook-format'
import { formatShortRelativeTime } from '@/components/automations/utils'
import { EachMinute } from '@nexgile/ui/each-minute'
import { navigate, navigateFromHere, routes } from '@/lib/navigate'
import { useAppShellContext } from '@/context/AppShellContext'
import { useSharedWorkspace, useRoleCheck } from '@/host'
import { canHookTriggerBlock, canHookTriggerConfirm, hookRunRecordOutcome, type HookRunOutcome, type HookRunRecord } from '@nexgile/shared/hooks/types'
import { writtenOut } from '@nexgile/shared/utils/written-out'
import type { HookDetailResult, HookScope, LoadedHook } from '../../shared/types'

interface HookInfoPageProps {
  scope: HookScope
  hookId: string
  workspaceId: string
  workingDirectory?: string
}

function errorMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  return message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

function HeroIcon({ children }: { children: React.ReactNode }) {
  return <div className="flex size-full items-center justify-center bg-fill-hover text-secondary [&>svg]:size-5">{children}</div>
}

function Pre({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <pre
      // A long file scrolls in its box: with the keyboard too
      tabIndex={0}
      role="region"
      aria-label={label}
      className="max-h-80 overflow-auto whitespace-pre-wrap break-words px-3.5 py-3 font-mono text-mono-ui text-foreground"
    >
      {children}
    </pre>
  )
}

/** A run's badge: a block or a skip the hook made on purpose is not shown as a failure (hooks finding 13). */
const RUN_OUTCOME_BADGE: Record<HookRunOutcome, { color: 'success' | 'warning' | 'default' | 'destructive'; labelKey: string }> = {
  ok: { color: 'success', labelKey: 'hooks.detail.runOk' },
  blocked: { color: 'warning', labelKey: 'hooks.detail.runBlocked' },
  skipped: { color: 'default', labelKey: 'hooks.detail.runSkipped' },
  failed: { color: 'destructive', labelKey: 'hooks.detail.runFailed' },
  timed_out: { color: 'destructive', labelKey: 'hooks.detail.runFailed' },
}

function RunOutcomeBadge({ run }: { run: HookRunRecord }) {
  const { t } = useTranslation()
  const badge = RUN_OUTCOME_BADGE[hookRunRecordOutcome(run)]
  return <Info_Badge color={badge.color} data-testid="hook-run-outcome">{t(badge.labelKey)}</Info_Badge>
}

/** One run's outcome: status line plus output. */
function RunOutput({ run }: { run: HookRunRecord }) {
  const { t } = useTranslation()
  const outcome = hookRunRecordOutcome(run)
  const status = run.actionType === 'agent'
    ? (outcome === 'ok' ? (run.sessionId ? t('hooks.detail.sessionStarted') : run.note ?? t('hooks.detail.runOk')) : outcome === 'skipped' ? run.note ?? t('hooks.detail.runSkipped') : t('hooks.detail.runFailed'))
    : run.timedOut
      ? t('hooks.detail.timedOut')
      : t('hooks.detail.exitCode', { code: run.exitCode ?? '—' })
  const output = [run.stdout, run.stderr, run.error ?? (outcome === 'blocked' ? run.note : undefined)].filter(Boolean).join('\n')
  return (
    <div>
      <div className="flex items-center gap-2 border-b border-separator px-3.5 py-2.5 text-label">
        <RunOutcomeBadge run={run} />
        <span className="text-secondary" data-testid="hook-run-status">{status}</span>
        <span className="ml-auto text-label-sm text-tertiary tabular-nums"><EachMinute>{() => formatShortRelativeTime(run.ts)}</EachMinute> · {run.durationMs} ms</span>
        {run.sessionId && (
          <Button size="sm" variant="secondary" onClick={() => navigate(routes.view.allSessions(run.sessionId))}>
            {t('hooks.detail.openSession')}
          </Button>
        )}
      </div>
      {output ? <Pre label={t('hooks.detail.runOutput')}>{output}</Pre> : null}
    </div>
  )
}

export default function HookInfoPage({ scope, hookId, workspaceId, workingDirectory }: HookInfoPageProps) {
  const { t } = useTranslation()
  const { onOpenFile } = useAppShellContext()
  const may = useRoleCheck()
  const canOpenFile = hookFileOpens(scope, useSharedWorkspace())
  const [detail, setDetail] = useState<HookDetailResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [running, setRunning] = useState(false)
  const [lastRun, setLastRun] = useState<HookRunRecord | null>(null)
  const [pendingNote, setPendingNote] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  // The hook that the form was opened for: it stays, with what was typed, also when somebody deletes the hook meanwhile
  const [edited, setEdited] = useState<LoadedHook | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [converting, setConverting] = useState(false)

  const load = useCallback(async () => {
    try {
      const result = await window.electronAPI.getHook(workspaceId, scope, hookId, workingDirectory)
      setDetail(result)
      setError(null)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [workspaceId, scope, hookId, workingDirectory])

  useEffect(() => {
    setLoading(true)
    setLastRun(null)
    setPendingNote(false)
    setConfirmDelete(false)
    void load()
    const offHooks = window.electronAPI.onHooksChanged(() => { void load() })
    const offAutomations = window.electronAPI.onAutomationsChanged(() => { void load() })
    return () => {
      offHooks()
      offAutomations()
    }
  }, [load])

  const loaded = detail?.hook
  const def = loaded?.hook
  const matcherText = loaded ? loadedHookMatcherText(t, loaded) : ''
  const fileScope = scope === 'project' || scope === 'global' ? scope : null

  const handleRun = async () => {
    if (!fileScope) return
    setRunning(true)
    setPendingNote(false)
    try {
      const response = await window.electronAPI.runHook(workspaceId, fileScope, hookId, workingDirectory)
      if (response.status === 'done') setLastRun(response.run)
      else setPendingNote(true)
      void load()
    } catch (err) {
      toast.error(t('hooks.detail.runFailedToStart'), { description: errorMessage(err) })
    } finally {
      setRunning(false)
    }
  }

  const handleToggle = async (enabled: boolean) => {
    if (!fileScope) return
    try {
      await window.electronAPI.setHookEnabled(workspaceId, fileScope, hookId, enabled, workingDirectory)
      await load()
    } catch (err) {
      toast.error(t('hooks.toggleFailed'), { description: errorMessage(err) })
    }
  }

  const handleDelete = async () => {
    if (!fileScope) return
    const goFromHere = navigateFromHere()
    try {
      await window.electronAPI.deleteHook(workspaceId, fileScope, hookId, workingDirectory)
      toast.success(t('hooks.detail.deleted', { name: def?.name ?? hookId }))
      goFromHere(routes.view.hooks())
    } catch (err) {
      toast.error(t('hooks.detail.deleteFailed'), { description: errorMessage(err) })
    }
  }

  const filePath = loaded?.filePath ?? detail?.issue?.filePath
  const handleOpenFile = () => {
    if (!filePath || !canOpenFile) return
    onOpenFile(filePath)
  }

  const automation = detail?.automation
  const handleConvert = async () => {
    if (!automation) return
    setConverting(true)
    const goFromHere = navigateFromHere()
    try {
      let firstId: string | null = null
      for (const conversion of automation.conversions) {
        const saved = await window.electronAPI.saveHook(
          workspaceId,
          { scope: 'project', id: conversion.id, hook: conversion.hook, createOnly: true },
          workingDirectory,
        )
        firstId ??= saved.id
      }
      toast.success(t('hooks.automation.convertedToast'))
      if (firstId) goFromHere(routes.view.hooks('project', firstId))
    } catch (err) {
      toast.error(t('hooks.automation.convertFailed'), { description: errorMessage(err) })
    } finally {
      setConverting(false)
    }
  }

  // The newest of the run just started here and the latest recorded run
  const latestRecorded = detail?.runs[0] ?? null
  const shownRun = lastRun && (!latestRecorded || lastRun.ts >= latestRecorded.ts) ? lastRun : latestRecorded

  // ---------------------------------------------------------------- automations.json entry
  if (scope === 'automation') {
    return (
      <Info_Page loading={loading} error={error ?? undefined} empty={!automation && !loading && !error ? t('hooks.detail.notFound') : undefined}>
        <Info_Page.Header />
        {automation && (
          <Info_Page.Content>
            <Info_Page.Hero
              avatar={<HeroIcon><ListTodo /></HeroIcon>}
              title={automation.name}
              tagline={t('hooks.groupAutomations')}
              actions={automation.converted ? (
                <Button variant="secondary" onClick={() => navigate(routes.view.hooks('project', automation.conversions[0]!.id))}>
                  {t('hooks.automation.openHook')}
                </Button>
              ) : may('hooks:save') && (
                <Button variant="primary" disabled={automation.conversions.length === 0 || converting} onClick={() => { void handleConvert() }}>
                  {t('hooks.automation.convert')}
                </Button>
              )}
            />
            <Info_Alert variant="info" icon={<AlertCircle />}>
              <Info_Alert.Description>
                {automation.trigger
                  ? t('hooks.automation.note', { event: automation.event, trigger: hookEventLabel(automation.trigger) })
                  : t('hooks.automation.noTriggerNote', { event: automation.event })}
              </Info_Alert.Description>
            </Info_Alert>
            <Info_Section title={t('hooks.automation.entry')}>
              <Info_Table>
                <Info_Table.Row label={t('hooks.automation.event')}><span className="font-mono text-mono-ui">{automation.event}</span></Info_Table.Row>
                <Info_Table.Row label={t('hooks.detail.trigger')}>{automation.trigger ? hookEventLabel(automation.trigger) : t('hooks.noTrigger')}</Info_Table.Row>
                {automation.matcher && (
                  <Info_Table.Row label={t('hooks.detail.matcher')}><span className="font-mono text-mono-ui">{automation.matcher}</span></Info_Table.Row>
                )}
                <Info_Table.Row label={t('hooks.automation.actions')}>{automation.actionTypes.join(', ')}</Info_Table.Row>
                <Info_Table.Row label={t('hooks.enabled')}>{automation.enabled ? t('hooks.detail.on') : t('hooks.detail.off')}</Info_Table.Row>
                {automation.converted && (
                  <Info_Table.Row label={t('hooks.converted')}>
                    <span className="font-mono text-mono-ui">{automation.conversions.map(c => c.id).join(', ')}</span>
                  </Info_Table.Row>
                )}
              </Info_Table>
            </Info_Section>
            {automation.notes.length > 0 && (
              <Info_Section title={t('hooks.automation.notes')}>
                <ul className="list-disc space-y-1 py-3 pr-3.5 pl-8 text-label text-secondary">
                  {automation.notes.map((note, i) => <li key={i}>{note}</li>)}
                </ul>
              </Info_Section>
            )}
            {automation.conversions.length > 0 && (
              <Info_Section title={t('hooks.automation.preview')}>
                <Pre label={t('hooks.automation.preview')}>
                  {`// .nexgile/hooks.json: "hooks"\n${automation.conversions.map(c => JSON.stringify(c.entry ?? c.hook, null, 2)).join(',\n')}`}
                </Pre>
              </Info_Section>
            )}
          </Info_Page.Content>
        )}
      </Info_Page>
    )
  }

  // ---------------------------------------------------------------- hook file
  const title = def?.name ?? detail?.issue?.name ?? hookId
  return (
    <>
    <Info_Page loading={loading} error={error ?? undefined} empty={!detail && !loading && !error ? t('hooks.detail.notFound') : undefined}>
      <Info_Page.Header />
      {detail && (
        <Info_Page.Content>
          <Info_Page.Hero
            avatar={<HeroIcon>{detail.issue ? <AlertCircle className="text-destructive" /> : def?.action.type === 'agent' ? <Bot /> : <SquareTerminal />}</HeroIcon>}
            title={title}
            tagline={def?.description ?? (scope === 'global' ? t('hooks.groupGlobal') : t('hooks.groupWorkspace'))}
            actions={
              <>
                {def?.trigger === 'manual' && may('hooks:run') && (
                  <Button variant="primary" onClick={() => { void handleRun() }} disabled={running}>
                    <Play />
                    {running ? t('hooks.detail.running') : t('hooks.detail.run')}
                  </Button>
                )}
                {loaded && may('hooks:save') && (
                  <Button variant="secondary" onClick={() => { setEdited(loaded); setEditOpen(true) }}>{t('hooks.detail.edit')}</Button>
                )}
              </>
            }
          />

          {detail.issue && (
            <Info_Alert variant="error" icon={<AlertCircle />} role="alert">
              <Info_Alert.Title>{t('hooks.detail.loadError')}</Info_Alert.Title>
              <Info_Alert.Description>
                {detail.issue.messages.map((message, i) => (
                  <span key={i} className="block break-words">{message}</span>
                ))}
                <span className="block">{t('hooks.detail.loadErrorHint')}</span>
              </Info_Alert.Description>
            </Info_Alert>
          )}

          {def && (
            <Info_Section title={t('hooks.detail.hook')}>
              <Info_Table>
                <Info_Table.Row label={t('hooks.detail.trigger')}>
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-mono-ui">{loaded?.entry?.event ?? hookEventLabel(def.trigger)}</span>
                    {canHookTriggerBlock(def.trigger) && <Info_Badge color="muted">{t('hooks.detail.canBlock')}</Info_Badge>}
                  </span>
                </Info_Table.Row>
                <Info_Table.Row label={t('hooks.detail.matcher')}>
                  {matcherText ? <span className="font-mono text-mono-ui">{matcherText}</span> : <span className="text-tertiary">{t('hooks.detail.matchAll')}</span>}
                </Info_Table.Row>
                <Info_Table.Row label={t('hooks.detail.action')}>
                  <span className="font-mono text-mono-ui">{hookActionTypeName(def.action.type)}</span>
                  {' · '}{def.action.type === 'shell' ? t('hooks.actionShell') : t('hooks.actionAgent')}
                </Info_Table.Row>
                {def.action.type === 'shell' ? (
                  <>
                    <Info_Table.Row label={t('hooks.detail.command')}>
                      <span className="font-mono text-mono-ui [overflow-wrap:anywhere]">{writtenOut(def.action.command)}</span>
                    </Info_Table.Row>
                    <Info_Table.Row label={t('hooks.detail.cwd')}>
                      <span className="font-mono text-mono-ui [overflow-wrap:anywhere]">{def.action.cwd ?? detail.projectRoot}</span>
                    </Info_Table.Row>
                  </>
                ) : (
                  <Info_Table.Row label={t('hooks.detail.prompt')}>
                    <span className="whitespace-pre-wrap">{def.action.prompt}</span>
                  </Info_Table.Row>
                )}
                <Info_Table.Row label={t('hooks.detail.timeout')}>{t('hooks.detail.timeoutValue', { seconds: def.timeout })}</Info_Table.Row>
                <Info_Table.Row label={t('hooks.detail.confirm')}>
                  {def.confirm === undefined || def.confirm === false
                    ? <span className="text-tertiary">{t('hooks.detail.none')}</span>
                    : def.confirm === true
                      ? t('hooks.detail.confirmYes')
                      : [def.confirm.message, def.confirm.options?.map(o => o.label).join(' / ')].filter(Boolean).join(' — ') || t('hooks.detail.confirmYes')}
                  {def.confirm !== undefined && def.confirm !== false && !canHookTriggerConfirm(def.trigger) && (
                    <span className="block text-label-sm text-tertiary">{t('hooks.detail.confirmAgentStopOnly')}</span>
                  )}
                </Info_Table.Row>
                <Info_Table.Row label={t('hooks.enabled')}>
                  <Switch checked={def.enabled} disabled={!may('hooks:setEnabled')} aria-label={t('hooks.enabled')} onCheckedChange={(checked) => { void handleToggle(checked) }} />
                </Info_Table.Row>
              </Info_Table>
            </Info_Section>
          )}

          {(shownRun || pendingNote) && (
            <Info_Section title={t('hooks.detail.output')}>
              {pendingNote && !lastRun && <p className="px-3.5 py-2.5 text-label-sm text-secondary">{t('hooks.detail.runPending')}</p>}
              {shownRun && <RunOutput run={shownRun} />}
            </Info_Section>
          )}

          {fileScope && def && (
            <Info_Section title={t('hooks.detail.runHistory')} count={detail.runs.length}>
              {detail.runs.length === 0 ? (
                <p className="px-3.5 py-2.5 text-label-sm text-tertiary">{t('hooks.detail.noRuns')}</p>
              ) : (
                <ul className="divide-y divide-separator">
                  {detail.runs.map(run => (
                    <li key={run.runId} className="flex items-center gap-2 px-3.5 py-2 text-label">
                      <RunOutcomeBadge run={run} />
                      <span className="text-secondary">
                        {run.actionType === 'agent'
                          ? (run.sessionId
                              ? t('hooks.detail.sessionStarted')
                              : run.error ?? (run.trigger === 'preTaskExecution' ? t('hooks.detail.addedToTaskPrompt') : run.note ?? null))
                          : run.timedOut ? t('hooks.detail.timedOut') : t('hooks.detail.exitCode', { code: run.exitCode ?? '—' })}
                      </span>
                      {/* What fired an event run: the file (file triggers), the tool (tool triggers) or the spec task (task triggers) */}
                      {(run.filePath || run.toolName) && (
                        <span className="min-w-0 truncate font-mono text-label-sm text-tertiary" title={run.filePath ?? run.toolName}>{run.filePath ?? run.toolName}</span>
                      )}
                      {!run.filePath && !run.toolName && run.specName && run.taskId && (
                        <span className="min-w-0 truncate text-label-sm text-tertiary">{t('hooks.detail.specTask', { spec: run.specName, task: run.taskId })}</span>
                      )}
                      <span className="ml-auto shrink-0 text-label-sm text-tertiary tabular-nums"><EachMinute>{() => formatShortRelativeTime(run.ts)}</EachMinute></span>
                    </li>
                  ))}
                </ul>
              )}
            </Info_Section>
          )}

          <Info_Section
            title={t('hooks.detail.file')}
            actions={
              <div className="flex items-center gap-1">
                {canOpenFile && filePath && may('hooks:openFile') && (
                  <Button size="sm" variant="ghost" onClick={handleOpenFile}>{t('hooks.detail.openFile')}</Button>
                )}
                {confirmDelete ? (
                  <>
                    <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(false)}>{t('common.cancel')}</Button>
                    <Button size="sm" variant="danger-solid" onClick={() => { void handleDelete() }}>{t('hooks.detail.confirmDelete')}</Button>
                  </>
                ) : may('hooks:delete') && (
                  <Button size="sm" variant="danger" onClick={() => setConfirmDelete(true)}>{t('hooks.detail.delete')}</Button>
                )}
              </div>
            }
          >
            <div className="border-b border-separator px-3.5 py-2.5 font-mono text-mono-ui text-secondary [overflow-wrap:anywhere]">{filePath}</div>
            <Pre label={t('hooks.detail.json')}>{detail.raw ?? ''}</Pre>
          </Info_Section>
        </Info_Page.Content>
      )}
    </Info_Page>
    {edited && (
      <HookFormDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        workspaceId={workspaceId}
        workingDirectory={workingDirectory}
        hook={edited}
        saved={loaded ?? null}
        onSaved={() => { void load() }}
      />
    )}
    </>
  )
}
