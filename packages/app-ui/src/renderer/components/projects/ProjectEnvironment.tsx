/**
 * A project's environment (PRJ-07, Coding Agent: Project settings → Environment).
 *
 * - {@link ProjectEnvironmentSection} (Settings tab): variables (name and value), secrets
 *   (names listed; a value goes straight to the credential store and is never shown
 *   again), the setup and run commands and the base port. Sessions of the project get
 *   the variables and secrets in every command they run.
 * - {@link ProjectRunBar} (top of the project page): **Run** starts the run command in
 *   the project's folder and shows the address the app prints; **Run setup**, **Stop**
 *   and the last lines of output.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink, KeyRound, Play, Plus, Square, Terminal, Trash2, Wrench } from 'lucide-react'
import { toast } from 'sonner'
import { KEY_FIELD } from '@nexgile/ui/key-field'
import { useMarkdownLinks } from '@nexgile/ui'
import { wasStopped } from '@nexgile/shared/dev-servers/exit-code'
import type { LoadedProject, ProjectRunKind, ProjectRunStatus } from '@nexgile/shared/projects/types'
import { Info_Section } from '@/components/info'
import { Button, IconButton } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { previewsOfHost } from '@/host'
import { confirmDelete } from '@/lib/confirm-delete'
import { localPort } from '@/lib/local-port'
import { cn } from '@/lib/utils'
import {
  basePortProblem,
  bothEnvironments,
  canSaveEnvironment,
  environmentFormFromConfig,
  environmentInputFromForm,
  environmentText,
  newVariableRow,
  sameEnvironment,
  variableRowProblem,
  type EnvironmentForm,
} from './project-environment'
import { ChangedMeanwhile } from '@/components/ui/changed-meanwhile'
import { useMeanwhile } from '@/hooks/useMeanwhile'
import { isChangedMeanwhile } from '@/lib/meanwhile'
import { unlessTypedOn } from '@/hooks/useTypedOn'
import { useInOrder } from '@/hooks/useInOrder'

/** Strip Electron's "Error invoking remote method 'x': Error:" prefix. */
function cleanError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  return message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

interface SectionProps {
  workspaceId: string
  project: LoadedProject
}

export function ProjectEnvironmentSection({ workspaceId, project }: SectionProps) {
  const { t } = useTranslation()
  const slug = project.config.slug
  const secretNames = project.config.environment?.secretNames ?? []
  const id = React.useId()
  const [form, setForm] = React.useState<EnvironmentForm>(() => environmentFormFromConfig(project.config))
  const [saving, setSaving] = React.useState(false)
  const [secretName, setSecretName] = React.useState('')
  const [secretValue, setSecretValue] = React.useState('')
  const [savingSecret, setSavingSecret] = React.useState(false)

  // A save elsewhere (or a broadcast) reloads the project: take its saved environment
  const savedKey = JSON.stringify({ v: project.config.environment?.variables, s: project.config.environment?.setupCommand, r: project.config.environment?.runCommand, p: project.config.environment?.basePort })
  // … but never over what the person typed since the save, or has not saved yet: they are told, and choose
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const savedForm = React.useMemo(() => environmentFormFromConfig(project.config), [savedKey])
  const meanwhile = useMeanwhile({ of: project.config.id, now: savedForm, draft: form, setDraft: setForm, same: sameEnvironment, merge: bothEnvironments })

  const updateRow = (key: string, patch: { name?: string; value?: string }) =>
    setForm(prev => ({ ...prev, variables: prev.variables.map(row => (row.key === key ? { ...row, ...patch } : row)) }))

  const problemText = (problem: ReturnType<typeof variableRowProblem>): string | null => {
    switch (problem) {
      case null: return null
      case 'empty': return t('projectEnvironment.problem.empty')
      case 'invalid': return t('projectEnvironment.problem.invalid')
      case 'reserved': return t('projectEnvironment.problem.reserved')
      case 'duplicate': return t('projectEnvironment.problem.duplicate')
      case 'secret': return t('projectEnvironment.problem.secret')
    }
  }

  const handleSave = async () => {
    setSaving(true)
    const ownSaved = meanwhile.sending()
    try {
      await window.electronAPI.saveProjectEnvironment(workspaceId, slug, environmentInputFromForm(form), meanwhile.begun?.stored ?? {})
      ownSaved()
      toast.success(t('projectEnvironment.saved'))
    } catch (err) {
      if (isChangedMeanwhile(err)) toast.warning(t('changedMeanwhile.refused'))
      else toast.error(t('projectEnvironment.saveFailed'), { description: cleanError(err) })
    } finally {
      setSaving(false)
    }
  }

  const secretRow = { key: 'new-secret', name: secretName, value: secretValue || ' ' }
  const secretProblem = secretName.trim() ? variableRowProblem(secretRow, form.variables, []) : null
  const handleAddSecret = async () => {
    if (!secretName.trim() || !secretValue || secretProblem) return
    setSavingSecret(true)
    try {
      await window.electronAPI.setProjectSecret(workspaceId, slug, secretName.trim(), secretValue)
      toast.success(t('projectEnvironment.secretSaved', { name: secretName.trim() }))
      setSecretName(unlessTypedOn(secretName, ''))
      setSecretValue(unlessTypedOn(secretValue, ''))
    } catch (err) {
      toast.error(t('projectEnvironment.secretFailed'), { description: cleanError(err) })
    } finally {
      setSavingSecret(false)
    }
  }

  const handleRemoveSecret = async (name: string) => {
    if (!await confirmDelete('secret', name)) return
    try {
      await window.electronAPI.deleteProjectSecret(workspaceId, slug, name)
      toast.success(t('projectEnvironment.secretRemoved', { name }))
    } catch (err) {
      toast.error(t('projectEnvironment.secretFailed'), { description: cleanError(err) })
    }
  }

  const canSave = canSaveEnvironment(form, secretNames) && !saving && !meanwhile.theirs

  return (
    <Info_Section title={t('projectEnvironment.title')} description={t('projectEnvironment.hint')}>
      <div className="space-y-5 px-3.5 py-3.5" data-testid="project-environment">
        {/* Variables */}
        <div>
          <div className="mb-1.5 text-label font-medium text-foreground">{t('projectEnvironment.variables')}</div>
          {form.variables.length === 0 && (
            <div className="mb-2 text-label-sm text-tertiary">{t('projectEnvironment.noVariables')}</div>
          )}
          <ul className="space-y-2" aria-label={t('projectEnvironment.variables')}>
            {form.variables.map((row, index) => {
              const problem = problemText(variableRowProblem(row, form.variables, secretNames))
              return (
                <li key={row.key}>
                  <div className="flex items-center gap-2">
                    <Input
                      spellCheck={false}
                      value={row.name}
                      onChange={(e) => updateRow(row.key, { name: e.target.value })}
                      placeholder={t('projectEnvironment.namePlaceholder')}
                      aria-label={t('projectEnvironment.nameLabel', { index: index + 1 })}
                      aria-invalid={!!problem}
                      aria-describedby={problem ? `${id}-${row.key}-problem` : undefined}
                      className="w-56 font-mono"
                    />
                    <span className="text-tertiary">=</span>
                    <Input
                      spellCheck={false}
                      value={row.value}
                      onChange={(e) => updateRow(row.key, { value: e.target.value })}
                      placeholder={t('projectEnvironment.valuePlaceholder')}
                      aria-label={t('projectEnvironment.valueLabel', { index: index + 1 })}
                      className="flex-1 font-mono"
                    />
                    <IconButton
                      size="sm"
                      aria-label={t('projectEnvironment.removeVariable', { name: row.name || index + 1 })}
                      icon={<Trash2 className="size-3.5" />}
                      onClick={() => setForm(prev => ({ ...prev, variables: prev.variables.filter(r => r.key !== row.key) }))}
                    />
                  </div>
                  {problem && <div id={`${id}-${row.key}-problem`} className="mt-1 text-label-sm text-destructive">{problem}</div>}
                </li>
              )
            })}
          </ul>
          <Button
            size="sm"
            variant="ghost"
            className="mt-2"
            onClick={() => setForm(prev => ({ ...prev, variables: [...prev.variables, newVariableRow()] }))}
          >
            <Plus className="size-3.5" />
            {t('projectEnvironment.addVariable')}
          </Button>
        </div>

        {/* Secrets */}
        <div>
          <div className="mb-1 text-label font-medium text-foreground">{t('projectEnvironment.secrets')}</div>
          <div className="mb-2 text-label-sm text-tertiary">{t('projectEnvironment.secretsHint')}</div>
          {secretNames.length > 0 && (
            <ul className="mb-2 divide-y divide-separator rounded-lg border border-separator" aria-label={t('projectEnvironment.secrets')}>
              {secretNames.map(name => (
                <li key={name} className="flex min-h-10 items-center gap-2 px-3">
                  <KeyRound className="size-3.5 shrink-0 text-tertiary" aria-hidden />
                  <span className="flex-1 truncate font-mono text-label">{name}</span>
                  <span className="text-label-sm text-tertiary">{t('projectEnvironment.secretStored')}</span>
                  <IconButton
                    size="sm"
                    aria-label={t('projectEnvironment.removeSecret', { name })}
                    icon={<Trash2 className="size-3.5" />}
                    onClick={() => void handleRemoveSecret(name)}
                  />
                </li>
              ))}
            </ul>
          )}
          <div className="flex items-center gap-2">
            <Input
              spellCheck={false}
              value={secretName}
              onChange={(e) => setSecretName(e.target.value)}
              placeholder={t('projectEnvironment.secretNamePlaceholder')}
              aria-label={t('projectEnvironment.secretNameLabel')}
              className="w-56 font-mono"
            />
            <span className="text-tertiary">=</span>
            <Input
              type="password"
              {...KEY_FIELD}
              value={secretValue}
              onChange={(e) => setSecretValue(e.target.value)}
              placeholder={t('projectEnvironment.secretValuePlaceholder')}
              aria-label={t('projectEnvironment.secretValueLabel')}
              className="flex-1 font-mono"
            />
            <Button
              size="md"
              variant="secondary"
              disabled={!secretName.trim() || !secretValue || !!secretProblem || savingSecret}
              onClick={() => void handleAddSecret()}
            >
              {secretNames.some(n => n.toUpperCase() === secretName.trim().toUpperCase()) ? t('projectEnvironment.replaceSecret') : t('projectEnvironment.addSecret')}
            </Button>
          </div>
          {secretProblem && <div className="mt-1 text-label-sm text-destructive">{problemText(secretProblem)}</div>}
        </div>

        {/* Commands */}
        <label className="block">
          <div className="mb-1.5 text-label font-medium text-foreground">{t('projectEnvironment.setupCommand')}</div>
          <Input
            spellCheck={false}
            value={form.setupCommand}
            onChange={(e) => setForm(prev => ({ ...prev, setupCommand: e.target.value }))}
            placeholder="bun install"
            className="font-mono"
          />
          <div className="mt-1 text-label-sm text-tertiary">{t('projectEnvironment.setupCommandHint')}</div>
        </label>
        <div className="flex gap-3">
          <label className="block flex-1">
            <div className="mb-1.5 text-label font-medium text-foreground">{t('projectEnvironment.runCommand')}</div>
            <Input
              spellCheck={false}
              value={form.runCommand}
              onChange={(e) => setForm(prev => ({ ...prev, runCommand: e.target.value }))}
              placeholder="bun run dev"
              className="font-mono"
            />
          </label>
          <label className="block w-40">
            <div className="mb-1.5 text-label font-medium text-foreground">{t('projectEnvironment.basePort')}</div>
            <Input
              inputMode="numeric"
              value={form.basePort}
              onChange={(e) => setForm(prev => ({ ...prev, basePort: e.target.value }))}
              placeholder="3000"
              aria-invalid={basePortProblem(form.basePort)}
              aria-describedby={basePortProblem(form.basePort) ? `${id}-port-problem` : undefined}
              className="font-mono"
            />
          </label>
        </div>
        <div className="-mt-3 text-label-sm text-tertiary">{t('projectEnvironment.runCommandHint')}</div>
        {basePortProblem(form.basePort) && <div id={`${id}-port-problem`} className="text-label-sm text-destructive">{t('projectEnvironment.problem.port')}</div>}

        {!saving && <ChangedMeanwhile meanwhile={meanwhile} text={value => environmentText(value, t)} filePath="environment.sh" />}
        <div className="flex justify-end">
          <Button variant="primary" disabled={!canSave} onClick={() => void handleSave()}>
            {saving ? t('common.saving') : t('projectEnvironment.save')}
          </Button>
        </div>
      </div>
    </Info_Section>
  )
}

const POLL_MS = 1_500

export function ProjectRunBar({ workspaceId, project }: SectionProps) {
  const { t } = useTranslation()
  const { onUrlClick } = useMarkdownLinks()
  const slug = project.config.slug
  const env = project.config.environment
  const [runs, setRuns] = React.useState<ProjectRunStatus[]>([])
  const [starting, setStarting] = React.useState<ProjectRunKind | null>(null)
  const [showOutput, setShowOutput] = React.useState(false)

  const begin = useInOrder(`${workspaceId}/${slug}`)
  const refresh = React.useCallback(async () => {
    const isToShow = begin()
    try {
      const next = await window.electronAPI.getProjectRunStatus(workspaceId, slug)
      if (isToShow()) setRuns(next)
    } catch {
      // Keep the last state; the next poll tries again
    }
  }, [workspaceId, slug, begin])

  const anyRunning = runs.some(r => r.running)
  React.useEffect(() => {
    void refresh()
    if (!anyRunning && !starting) return
    const timer = setInterval(() => { void refresh() }, POLL_MS)
    return () => clearInterval(timer)
  }, [refresh, anyRunning, starting])

  if (!env?.runCommand && !env?.setupCommand) return null

  const start = async (kind: ProjectRunKind) => {
    setStarting(kind)
    try {
      await window.electronAPI.runProject(workspaceId, slug, kind)
    } catch (err) {
      toast.error(kind === 'setup' ? t('projectRun.setupFailed') : t('projectRun.runFailed'), { description: cleanError(err) })
    } finally {
      setStarting(null)
      void refresh()
    }
  }

  const stop = async () => {
    try {
      await window.electronAPI.stopProjectRun(workspaceId, slug)
    } catch (err) {
      toast.error(t('projectRun.stopFailed'), { description: cleanError(err) })
    } finally {
      void refresh()
    }
  }

  const Share = previewsOfHost()?.Share
  const current = runs.find(r => r.running) ?? runs[0]
  let state: React.ReactNode = <span className="text-tertiary">{t('projectRun.idle')}</span>
  if (current?.running) {
    state = current.address ? (
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="size-2 shrink-0 rounded-full bg-success" aria-hidden />
        <span className="shrink-0">{current.kind === 'setup' ? t('projectRun.setupRunning') : t('projectRun.runningAt')}</span>
        <button
          type="button"
          className="truncate font-mono text-accent hover:underline"
          onClick={event => onUrlClick?.(current.address!, event.ctrlKey || event.metaKey)}
          data-testid="project-run-address"
        >
          {current.address}
        </button>
      </span>
    ) : (
      <span className="flex items-center gap-1.5">
        <span className="size-2 shrink-0 animate-pulse rounded-full bg-accent" aria-hidden />
        {current.kind === 'setup' ? t('projectRun.setupRunning') : current.silentPort ? t('projectRun.silentPort', { port: current.silentPort }) : t('projectRun.starting')}
      </span>
    )
  } else if (current) {
    state = current.exitCode === 0 || wasStopped(current.exitCode)
      ? <span className="text-secondary">{current.kind === 'setup' && current.exitCode === 0 ? t('projectRun.setupDone') : t('projectRun.stopped')}</span>
      : <span className="text-destructive">{t('projectRun.exited', { code: current.exitCode ?? '?' })}</span>
  }

  return (
    <div className="rounded-xl border border-separator bg-background" data-testid="project-run">
      <div className="flex min-h-12 flex-wrap items-center gap-2 px-3.5 py-2">
        <Terminal className="size-4 shrink-0 text-tertiary" aria-hidden />
        <div className="min-w-0 flex-1 text-label" role="status">{state}</div>
        {current && (
          <Button size="sm" variant="ghost" onClick={() => setShowOutput(v => !v)} aria-expanded={showOutput}>
            {showOutput ? t('projectRun.hideOutput') : t('projectRun.showOutput')}
          </Button>
        )}
        {anyRunning ? (
          <Button size="sm" variant="secondary" onClick={() => void stop()}>
            <Square className="size-3.5" />
            {t('projectRun.stop')}
          </Button>
        ) : (
          <>
            {env.setupCommand && (
              <Button size="sm" variant="ghost" disabled={!!starting} onClick={() => void start('setup')}>
                <Wrench className="size-3.5" />
                {t('projectRun.runSetup')}
              </Button>
            )}
            {env.runCommand && (
              <Button size="sm" variant="primary" disabled={!!starting} onClick={() => void start('run')}>
                <Play className="size-3.5" />
                {t('projectRun.run')}
              </Button>
            )}
          </>
        )}
        {/* SHW-2: the workstream's app, for others */}
        {Share && current?.running && current.kind === 'run' && current.address && <Share port={localPort(current.address)} look="words" />}
        {current?.running && current.address && (
          <IconButton
            size="sm"
            aria-label={t('projectRun.openAddress')}
            tooltip
            icon={<ExternalLink className="size-3.5" />}
            onClick={event => onUrlClick?.(current.address!, event.ctrlKey || event.metaKey)}
          />
        )}
      </div>
      {showOutput && current && (
        <pre
          className={cn('max-h-60 overflow-auto border-t border-separator bg-fill-hover/40 px-3.5 py-2 font-mono text-label-sm text-secondary', !current.output && 'text-tertiary')}
          aria-label={t('projectRun.output')}
        >
          {`$ ${current.command}\n${current.output || t('projectRun.noOutput')}`}
        </pre>
      )}
    </div>
  )
}
