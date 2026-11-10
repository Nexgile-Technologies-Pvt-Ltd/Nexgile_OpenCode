/**
 * SkillsSettingsPage (SKL-05): Settings → Skills, as in the Coding Agent.
 *
 * - Workspace Skills (this workspace's and the open folder's), Global Skills and plugin skills,
 *   each with Edit (opens SKILL.md in the editor) and Delete (asks first; not for plugin skills)
 * - Add Skill: "Write it myself" (a SKILL.md stub with the name and description) or "Describe it
 *   and let Nexgile write it" (a new chat with /create-skill and the description, ready to send)
 * - Each skill On / Name only / Only when I type /name / Off, kept for This machine or This
 *   workspace, with a filter by state; choices kept for skills that are not installed, with Forget
 * - Usage: sort by name or uses, the "Not used in 30 days" badge, "N uses in N days" and
 *   "Set unused to Name only"
 * - Skill list size, with the counts line of the list the agent gets
 * - Problems (N): skill folders that did not load, with Open file at the line
 *
 * Mode availability belongs to SKL-09.
 */

import * as React from 'react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { AlertTriangle, FileText, FolderOpen, Pencil, Plus, RefreshCw, Store, Trash2, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { Spinner } from '@nexgile/ui'
import {
  SKILL_LIST_BUDGET_MAX,
  SKILL_LIST_BUDGET_MIN,
  isValidSkillListBudget,
} from '@nexgile/shared/skills/skill-list'
import {
  SKILL_OVERRIDE_KEEP_DAYS,
  SKILL_OVERRIDE_STATES,
  type SkillOverrideScope,
  type SkillOverrideState,
} from '@nexgile/shared/skills/overrides'
import {
  sortSkillRows,
  unusedSkillsToNameOnly,
  validateNewSkill,
  type SkillCreateLocation,
  type SkillProblem,
  type SkillSettingsRow,
  type SkillUsageSort,
  type SkillsSettingsView,
} from '@nexgile/shared/skills/settings-view'
import { HeaderMenu } from '@/components/ui/HeaderMenu'
import { Button, IconButton } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { navigate, routes } from '@/lib/navigate'
import { openFileInWorkbench } from '@/atoms/workbench'
import { useAppShellContext } from '@/context/AppShellContext'
import { SkillsPolicyBanner, useSkillsPolicy } from './SkillsPolicyBanner'
import { SettingsPage, SettingsSection, SettingsCard } from '@/components/settings'
import type { DetailsPageMeta } from '@/lib/navigation-registry'

export const meta: DetailsPageMeta = {
  navigator: 'settings',
  slug: 'skills',
}

type StateFilter = 'all' | SkillOverrideState

/** Above the Settings dialog (z-modal), which otherwise covers a select's menu */
const ABOVE_SETTINGS = 'z-floating-menu'

/** Leave the Settings modal for the editor or a chat. */
function closeSettings() {
  window.dispatchEvent(new CustomEvent('craft:close-settings'))
}

function openSkillFile(path: string, line?: number) {
  openFileInWorkbench(path, line ? { line, column: 1 } : undefined)
  closeSettings()
}

// ── Skill list size ─────────────────────────────────────────────────────

function SkillListSize({ view, onSaved }: { view: SkillsSettingsView; onSaved: () => void }) {
  const { t } = useTranslation()
  const [text, setText] = useState(view.listSize.setting === null ? '' : String(view.listSize.setting))
  useEffect(() => {
    setText(view.listSize.setting === null ? '' : String(view.listSize.setting))
  }, [view.listSize.setting])
  const trimmed = text.replace(/[,\s]/g, '')
  const value = trimmed === '' ? null : Number(trimmed)
  const invalid = value !== null && !isValidSkillListBudget(value)
  const save = async () => {
    if (invalid || value === view.listSize.setting) return
    try {
      await window.electronAPI.setSkillListBudget(value)
      onSaved()
    } catch (error) {
      console.error('Failed to save the skill list size:', error)
      toast.error(t('settings.skills.saveFailed'))
    }
  }
  const { summary } = view.listSize
  return (
    <SettingsSection title={t('settings.skills.listSize.label')} description={t('settings.skills.listSize.description')}>
      <SettingsCard divided={false}>
        <div className="flex flex-col gap-2 px-3.5 py-3">
          <div className="flex items-center gap-2">
            <Input
              aria-label={t('settings.skills.listSize.label')}
              data-testid="skill-list-size"
              className="w-44"
              inputMode="numeric"
              placeholder={t('settings.skills.listSize.automatic')}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onBlur={() => { void save() }}
              onKeyDown={(e) => { if (e.key === 'Enter') void save() }}
            />
            <span className="text-label-sm text-tertiary">{t('settings.skills.listSize.unit')}</span>
          </div>
          {invalid && (
            <div role="alert" className="text-label-sm text-destructive">
              {t('settings.skills.listSize.invalid', { min: SKILL_LIST_BUDGET_MIN.toLocaleString(), max: SKILL_LIST_BUDGET_MAX.toLocaleString() })}
            </div>
          )}
          <div className="text-label-sm text-secondary" data-testid="skill-list-counts">
            {t('settings.skills.listSize.counts', {
              count: summary.full,
              full: summary.full,
              nameOnly: summary.nameOnly,
              notListed: summary.notListed,
              budget: summary.budget.toLocaleString(),
            })}
          </div>
        </div>
      </SettingsCard>
    </SettingsSection>
  )
}

// ── Problems ────────────────────────────────────────────────────────────

function problemMessage(t: (key: string, options?: Record<string, unknown>) => string, problem: SkillProblem): string {
  const reason = t(`settings.skills.problems.reasons.${problem.reason}`, {
    ...problem.details,
    folder: problem.name,
    line: problem.line,
    name: problem.name,
  })
  if (problem.reason === 'hiddenBy') return reason
  return t('settings.skills.problems.notLoaded', { folder: problem.name, reason })
}

function SkillProblems({ problems }: { problems: SkillProblem[] }) {
  const { t } = useTranslation()
  return (
    <SettingsSection title={t('settings.skills.problems.title', { count: problems.length })}>
      <SettingsCard divided={false}>
        {problems.length === 0 ? (
          <div className="px-3.5 py-3 text-label-sm text-tertiary">{t('settings.skills.problems.none')}</div>
        ) : (
          <ul aria-label={t('settings.skills.problems.title', { count: problems.length })} className="divide-y divide-separator" data-testid="skill-problems">
            {problems.map((problem) => (
              <li key={`${problem.file}:${problem.reason}`} className="flex items-start gap-3 px-3.5 py-2.5" data-skill-problem={problem.name}>
                {problem.severity === 'error'
                  ? <XCircle className="mt-0.5 size-4 shrink-0 text-destructive" aria-label={t(problem.reason === 'isFolder' ? 'settings.skills.problems.notRead' : 'settings.skills.problems.error')} />
                  : <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-label={t('settings.skills.problems.warning')} />}
                <div className="min-w-0 flex-1">
                  <div className="break-words text-label text-primary">{problemMessage(t, problem)}</div>
                  <div className="mt-0.5 truncate text-label-sm text-tertiary">{problem.file}</div>
                </div>
                {problem.reason === 'isFolder' ? (
                  // SKILL.md is a folder: there is no file to open, so show it in the file manager
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t('settings.skills.problems.showFolderLabel', { file: 'SKILL.md' })}
                    onClick={() => void window.electronAPI.showInFolder(problem.file)}
                  >
                    <FolderOpen className="size-4" />
                    {t('settings.skills.problems.showFolder')}
                  </Button>
                ) : (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={problem.line
                    ? t('settings.skills.problems.openFileAt', { file: 'SKILL.md', line: problem.line })
                    : t('settings.skills.problems.openFileLabel', { file: 'SKILL.md' })}
                  onClick={() => openSkillFile(problem.file, problem.line)}
                >
                  <FileText className="size-4" />
                  {t('settings.skills.problems.openFile')}
                </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </SettingsCard>
    </SettingsSection>
  )
}

// ── One skill ───────────────────────────────────────────────────────────

interface SkillRowProps {
  row: SkillSettingsRow
  windowDays: number
  onChange: (row: SkillSettingsRow, state: SkillOverrideState, scope: SkillOverrideScope) => void
  onDelete: (row: SkillSettingsRow) => void
}

function SkillRow({ row, windowDays, onChange, onDelete }: SkillRowProps) {
  const { t } = useTranslation()
  return (
    <li className="flex items-start gap-3 px-3.5 py-2.5" data-skill-row={row.slug} data-skill-state={row.state}>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-label font-medium text-primary">{row.name}</span>
          <span className="text-label-sm text-tertiary">/{row.slug}</span>
          {row.state !== 'on' && (
            <span className="rounded-sm bg-fill-selected px-1.5 py-0.5 text-[11px] font-medium text-secondary" data-skill-badge="state">
              {t(`settings.skills.overrides.badge.${row.state}`, { name: row.slug })}
            </span>
          )}
          {row.unused && (
            <span
              className="rounded-sm bg-fill-selected px-1.5 py-0.5 text-[11px] font-medium text-tertiary"
              title={t('settings.skills.usage.unusedBadgeTooltip', { count: windowDays })}
              data-skill-badge="unused"
            >
              {t('settings.skills.usage.unusedBadge', { count: windowDays })}
            </span>
          )}
        </div>
        <div className="mt-0.5 line-clamp-2 text-label-sm text-secondary">{row.description}</div>
        <div className="mt-0.5 text-label-sm text-tertiary" data-skill-uses>
          {t('settings.skills.usage.uses', { count: row.usesInWindow, days: windowDays })}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <Select value={row.state} onValueChange={(state) => onChange(row, state as SkillOverrideState, row.scope)}>
          <SelectTrigger className="h-control-sm w-[220px] text-label-sm" aria-label={t('settings.skills.overrides.stateLabel', { name: row.slug })} data-skill-state-select={row.slug}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent className={ABOVE_SETTINGS}>
            {SKILL_OVERRIDE_STATES.map((state) => (
              <SelectItem key={state} value={state} data-skill-state-option={state}>
                {t(`settings.skills.overrides.state.${state}`, { name: row.slug })}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={row.scope} onValueChange={(scope) => onChange(row, row.state, scope as SkillOverrideScope)}>
          <SelectTrigger className="h-control-sm w-[130px] text-label-sm" aria-label={t('settings.skills.overrides.scopeLabel', { name: row.slug })} data-skill-scope-select={row.slug}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent className={ABOVE_SETTINGS}>
            <SelectItem value="machine">{t('settings.skills.overrides.scope.machine')}</SelectItem>
            <SelectItem value="workspace">{t('settings.skills.overrides.scope.workspace')}</SelectItem>
          </SelectContent>
        </Select>
        <IconButton
          aria-label={t('settings.skills.editSkill')}
          title={t('settings.skills.editSkill')}
          icon={<Pencil className="size-4" />}
          onClick={() => openSkillFile(row.file)}
        />
        {row.source !== 'plugin' && (
          <IconButton
            aria-label={t('settings.skills.deleteSkill')}
            title={t('settings.skills.deleteSkill')}
            icon={<Trash2 className="size-4" />}
            onClick={() => onDelete(row)}
          />
        )}
      </div>
    </li>
  )
}

function SkillList({ title, rows, emptyText, ...rowProps }: { title: string; rows: SkillSettingsRow[]; emptyText: string } & Omit<SkillRowProps, 'row'>) {
  const { t } = useTranslation()
  return (
    <SettingsSection title={title}>
      <SettingsCard divided={false}>
        {rows.length === 0 ? (
          <div className="px-3.5 py-3 text-label-sm text-tertiary">{emptyText || t('settings.skills.overrides.noneInState')}</div>
        ) : (
          <ul aria-label={title} className="divide-y divide-separator">
            {rows.map((row) => <SkillRow key={`${row.source}:${row.slug}`} row={row} {...rowProps} />)}
          </ul>
        )}
      </SettingsCard>
    </SettingsSection>
  )
}

// ── Dialogs ─────────────────────────────────────────────────────────────

function CreateSkillDialog({ open, onOpenChange, hasFolder, onCreated }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  hasFolder: boolean
  onCreated: (file: string) => void
}) {
  const { t } = useTranslation()
  const { activeWorkspaceId, activeSessionWorkingDirectory } = useAppShellContext()
  const [choice, setChoice] = useState<'stub' | 'agent'>('stub')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [location, setLocation] = useState<SkillCreateLocation>('workspace')
  const [purpose, setPurpose] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setChoice('stub'); setName(''); setDescription(''); setLocation('workspace'); setPurpose(''); setError(null)
  }, [open])

  const create = async () => {
    const problem = validateNewSkill(name, description)
    if (problem) { setError(t(`settings.skills.validation.${problem}`)); return }
    if (!activeWorkspaceId) return
    setBusy(true)
    try {
      const { file } = await window.electronAPI.createSkill(activeWorkspaceId, { name: name.trim(), description: description.trim(), location, workingDirectory: activeSessionWorkingDirectory })
      onCreated(file)
    } catch (e) {
      const code = e instanceof Error ? e.message.replace(/^.*Error invoking remote method '[^']+': (Error: )?/, '') : ''
      setError(code === 'alreadyExists'
        ? t('settings.skills.validation.alreadyExists', { name: name.trim() })
        : code === 'noProjectFolder' ? t('settings.skills.validation.noProjectFolder')
          : code === 'forbiddenByPolicy' ? t('settings.skills.validation.forbiddenByPolicy')
            : code === 'policyFailedClosed' ? t('settings.skills.validation.policyFailedClosed') : t('settings.skills.createFailed'))
    } finally {
      setBusy(false)
    }
  }

  const openInChat = () => {
    const text = `/create-skill ${purpose.trim()}`.trim()
    onOpenChange(false)
    closeSettings()
    navigate(routes.action.newSession({ input: text }))
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[520px]" data-testid="create-skill-dialog">
        <DialogHeader>
          <DialogTitle>{t('settings.skills.createDialog.title')}</DialogTitle>
          <DialogDescription>{t('settings.skills.createDialog.choiceLabel')}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <div role="radiogroup" aria-label={t('settings.skills.createDialog.choiceLabel')} className="flex flex-col gap-2">
            {(['stub', 'agent'] as const).map((value) => (
              <label key={value} className="flex cursor-pointer items-start gap-2 rounded-md border border-border-subtle px-3 py-2">
                <input type="radio" name="create-skill-choice" className="mt-1" checked={choice === value} onChange={() => setChoice(value)} />
                <span>
                  <span className="block text-label font-medium">{t(value === 'stub' ? 'settings.skills.createDialog.choiceStub' : 'settings.skills.createDialog.choiceAgent')}</span>
                  <span className="block text-label-sm text-tertiary">{t(value === 'stub' ? 'settings.skills.createDialog.choiceStubHint' : 'settings.skills.createDialog.choiceAgentHint')}</span>
                </span>
              </label>
            ))}
          </div>
          {choice === 'stub' ? (
            <>
              <label className="flex flex-col gap-1 text-label-sm">
                {t('settings.skills.createDialog.nameLabel')}
                <Input value={name} onChange={(e) => { setName(e.target.value); setError(null) }} placeholder={t('settings.skills.createDialog.namePlaceholder')} />
              </label>
              <label className="flex flex-col gap-1 text-label-sm">
                {t('settings.skills.createDialog.descriptionLabel')}
                <Textarea value={description} rows={3} onChange={(e) => { setDescription(e.target.value); setError(null) }} placeholder={t('settings.skills.createDialog.descriptionPlaceholder')} />
              </label>
              <div className="flex flex-col gap-1 text-label-sm">
                {t('settings.skills.createDialog.sourceLabel')}
                <Select value={location} onValueChange={(value) => setLocation(value as SkillCreateLocation)}>
                  <SelectTrigger aria-label={t('settings.skills.createDialog.sourceLabel')}><SelectValue /></SelectTrigger>
                  <SelectContent className={ABOVE_SETTINGS}>
                    <SelectItem value="workspace">{t('settings.skills.source.workspace')}</SelectItem>
                    {hasFolder && <SelectItem value="project">{t('settings.skills.source.project')}</SelectItem>}
                    <SelectItem value="global">{t('settings.skills.source.global')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {error && <div role="alert" className="text-label-sm text-destructive">{error}</div>}
            </>
          ) : (
            <label className="flex flex-col gap-1 text-label-sm">
              {t('settings.skills.createDialog.agentLabel')}
              <Textarea value={purpose} rows={4} onChange={(e) => setPurpose(e.target.value)} placeholder={t('settings.skills.createDialog.agentPlaceholder')} />
            </label>
          )}
        </div>
        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
          {choice === 'stub'
            ? <Button onClick={() => { void create() }} disabled={busy}>{t('settings.skills.createDialog.create')}</Button>
            : <Button onClick={openInChat} disabled={!purpose.trim()}>{t('settings.skills.createDialog.openInChat')}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ConfirmDialog({ open, onOpenChange, title, description, confirm, destructive, onConfirm }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  confirm: string
  destructive?: boolean
  onConfirm: () => void
}) {
  const { t } = useTranslation()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
          <Button variant={destructive ? 'danger-solid' : 'primary'} onClick={() => { onOpenChange(false); onConfirm() }}>{confirm}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ── The page ────────────────────────────────────────────────────────────

export default function SkillsSettingsPage() {
  const { t } = useTranslation()
  const { activeWorkspaceId, activeSessionWorkingDirectory } = useAppShellContext()
  const policy = useSkillsPolicy(activeWorkspaceId, activeSessionWorkingDirectory)
  const [view, setView] = useState<SkillsSettingsView | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [filter, setFilter] = useState<StateFilter>('all')
  const [sort, setSort] = useState<SkillUsageSort>('name')
  const [creating, setCreating] = useState(false)
  const [deleting, setDeleting] = useState<SkillSettingsRow | null>(null)
  const [confirmNameOnly, setConfirmNameOnly] = useState(false)

  const load = useCallback(async () => {
    if (!activeWorkspaceId) { setIsLoading(false); return }
    try {
      setView(await window.electronAPI.getSkillsSettings(activeWorkspaceId, activeSessionWorkingDirectory))
    } catch (error) {
      console.error('Failed to load skills:', error)
      toast.error(t('settings.skills.loadFailed'))
    } finally {
      setIsLoading(false)
    }
  }, [activeWorkspaceId, activeSessionWorkingDirectory, t])

  useEffect(() => { void load() }, [load])
  useEffect(() => window.electronAPI.onSkillsChanged((workspaceId) => {
    if (workspaceId === activeWorkspaceId) void load()
  }), [activeWorkspaceId, load])

  const setOverride = useCallback(async (name: string, state: SkillOverrideState | null, scope: SkillOverrideScope, previousScope?: SkillOverrideScope) => {
    if (!activeWorkspaceId) return
    try {
      await window.electronAPI.setSkillOverride(activeWorkspaceId, { name, state, scope, previousScope })
    } catch (error) {
      console.error('Failed to save the skill choice:', error)
      toast.error(t('settings.skills.saveFailed'))
    }
    await load()
  }, [activeWorkspaceId, load, t])

  const onChange = useCallback((row: SkillSettingsRow, state: SkillOverrideState, scope: SkillOverrideScope) => {
    void setOverride(row.slug, state, scope, scope !== row.scope ? row.scope : undefined)
  }, [setOverride])

  const deleteSkill = useCallback(async (row: SkillSettingsRow) => {
    if (!activeWorkspaceId) return
    try {
      const deleted = await window.electronAPI.deleteSkillAt(activeWorkspaceId, { slug: row.slug, source: row.source, workingDirectory: activeSessionWorkingDirectory })
      if (!deleted) toast.error(t('settings.skills.deleteFailed'))
    } catch (error) {
      console.error('Failed to delete the skill:', error)
      toast.error(t('settings.skills.deleteFailed'))
    }
    await load()
  }, [activeWorkspaceId, activeSessionWorkingDirectory, load, t])

  const unusedNames = useMemo(() => (view ? unusedSkillsToNameOnly(view.skills) : []), [view])
  const setUnusedNameOnly = useCallback(async () => {
    if (!view) return
    for (const name of unusedNames) {
      const row = view.skills.find((r) => r.slug === name)
      if (!activeWorkspaceId || !row) continue
      try {
        await window.electronAPI.setSkillOverride(activeWorkspaceId, { name, state: 'name-only', scope: row.scope })
      } catch (error) {
        console.error('Failed to save the skill choice:', error)
      }
    }
    await load()
  }, [view, unusedNames, activeWorkspaceId, load])

  if (isLoading) {
    return (
      <div className="h-full flex items-center justify-center">
        <Spinner className="text-lg text-tertiary" />
      </div>
    )
  }

  const rows = view ? sortSkillRows(view.skills.filter((row) => filter === 'all' || row.state === filter), sort) : []
  const rowProps = {
    windowDays: view?.usageWindowDays ?? 30,
    onChange,
    onDelete: setDeleting,
  }
  const workspaceRows = rows.filter((row) => row.source === 'workspace' || row.source === 'project')
  const globalRows = rows.filter((row) => row.source === 'global')
  const pluginRows = rows.filter((row) => row.source === 'plugin')

  return (
    <SettingsPage
      title={t('settings.skills.title')}
      description={t('settings.skills.pageDescription')}
      actions={<HeaderMenu route={routes.view.settings('skills')} />}
    >
      <div className="flex justify-end gap-2 -mt-3">
        <Button variant="secondary" size="md" onClick={() => { void load() }}>
          <RefreshCw className="size-4" />
          {t('settings.skills.refresh')}
        </Button>
        <Button variant="secondary" size="md" onClick={() => navigate(routes.view.settings('skills-marketplace'))}>
          <Store className="size-4" />
          {t('skillsMarketplace.browseButton')}
        </Button>
        <Button size="md" onClick={() => setCreating(true)} disabled={!activeWorkspaceId}>
          <Plus className="size-4" />
          {t('settings.skills.addSkill')}
        </Button>
      </div>

      {/* The organisation's skills policy (SKL-04): what it turns off and keeps out */}
      {policy && <SkillsPolicyBanner policy={policy} />}

      {!view ? (
        <SettingsCard divided={false}>
          <div className="px-3.5 py-3 text-label-sm text-tertiary">{t('settings.skills.noWorkspace')}</div>
        </SettingsCard>
      ) : (
        <>
          <SkillProblems problems={view.problems} />

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-label-sm text-secondary">{t('settings.skills.overrides.filterLabel')}</span>
            <Select value={filter} onValueChange={(value) => setFilter(value as StateFilter)}>
              <SelectTrigger className="h-control-sm w-[150px] text-label-sm" aria-label={t('settings.skills.overrides.filterLabel')}><SelectValue /></SelectTrigger>
              <SelectContent className={ABOVE_SETTINGS}>
                <SelectItem value="all">{t('settings.skills.overrides.filter.all')}</SelectItem>
                {SKILL_OVERRIDE_STATES.map((state) => (
                  <SelectItem key={state} value={state}>{t(`settings.skills.overrides.filter.${state}`)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="ml-2 text-label-sm text-secondary">{t('settings.skills.usage.sortLabel')}</span>
            <Select value={sort} onValueChange={(value) => setSort(value as SkillUsageSort)}>
              <SelectTrigger className="h-control-sm w-[130px] text-label-sm" aria-label={t('settings.skills.usage.sortLabel')}><SelectValue /></SelectTrigger>
              <SelectContent className={ABOVE_SETTINGS}>
                <SelectItem value="name">{t('settings.skills.usage.sort.name')}</SelectItem>
                <SelectItem value="most-used">{t('settings.skills.usage.sort.mostUsed')}</SelectItem>
                <SelectItem value="least-used">{t('settings.skills.usage.sort.leastUsed')}</SelectItem>
              </SelectContent>
            </Select>
            <div className="flex-1" />
            <Button variant="secondary" size="sm" disabled={unusedNames.length === 0} onClick={() => setConfirmNameOnly(true)}>
              {t('settings.skills.usage.nameOnly.button')}
            </Button>
          </div>
          <div className="-mt-3 text-label-sm text-tertiary">{t('settings.skills.overrides.help')}</div>

          <SkillList title={t('settings.skills.workspaceSkills')} rows={workspaceRows} emptyText={filter === 'all' ? t('settings.skills.noWorkspaceSkills') : ''} {...rowProps} />
          <SkillList title={t('settings.skills.globalSkills')} rows={globalRows} emptyText={filter === 'all' ? t('settings.skills.noGlobalSkills') : ''} {...rowProps} />
          {pluginRows.length > 0 && <SkillList title={t('settings.skills.overrides.bundleSkills')} rows={pluginRows} emptyText="" {...rowProps} />}

          {view.overrides.notInstalled.length > 0 && (
            <SettingsSection title={t('settings.skills.overrides.notInstalled.title')} description={t('settings.skills.overrides.notInstalled.description', { days: SKILL_OVERRIDE_KEEP_DAYS })}>
              <SettingsCard divided={false}>
                <ul className="divide-y divide-separator" data-testid="skills-not-installed">
                  {view.overrides.notInstalled.map((entry) => (
                    <li key={`${entry.scope}:${entry.name}`} className="flex items-center gap-3 px-3.5 py-2.5">
                      <div className="min-w-0 flex-1">
                        <div className="text-label text-primary">{entry.name}</div>
                        <div className="text-label-sm text-tertiary">
                          {t('settings.skills.overrides.notInstalled.entry', {
                            state: t(`settings.skills.overrides.state.${entry.state}`, { name: entry.name }),
                            scope: t(`settings.skills.overrides.scope.${entry.scope}`),
                            date: entry.missingSince,
                          })}
                        </div>
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        title={t('settings.skills.overrides.notInstalled.forgetTooltip', { name: entry.name })}
                        onClick={() => { void setOverride(entry.name, null, entry.scope) }}
                      >
                        {t('settings.skills.overrides.notInstalled.forget')}
                      </Button>
                    </li>
                  ))}
                </ul>
              </SettingsCard>
            </SettingsSection>
          )}

          <SkillListSize view={view} onSaved={() => { void load() }} />

          <div className="text-label-sm text-tertiary">
            <Trans
              i18nKey="settings.skills.footer"
              components={{
                MarketplaceLink: (
                  <button type="button" className="text-accent hover:underline" onClick={() => navigate(routes.view.settings('skills-marketplace'))} />
                ),
              }}
            />
          </div>
        </>
      )}

      <CreateSkillDialog
        open={creating}
        onOpenChange={setCreating}
        hasFolder={Boolean(activeSessionWorkingDirectory)}
        onCreated={(file) => {
          setCreating(false)
          toast.success(t('settings.skills.created'))
          void load()
          openSkillFile(file)
        }}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => { if (!open) setDeleting(null) }}
        title={t('settings.skills.deleteDialog.title')}
        description={t('settings.skills.deleteDialog.description', { name: deleting?.slug ?? '' })}
        confirm={t('settings.skills.deleteDialog.confirm')}
        destructive
        onConfirm={() => { if (deleting) void deleteSkill(deleting) }}
      />
      <ConfirmDialog
        open={confirmNameOnly}
        onOpenChange={setConfirmNameOnly}
        title={t('settings.skills.usage.nameOnly.title')}
        description={t('settings.skills.usage.nameOnly.description', { count: unusedNames.length, days: view?.usageWindowDays ?? 30 })}
        confirm={t('settings.skills.usage.nameOnly.confirm')}
        onConfirm={() => { void setUnusedNameOnly() }}
      />
    </SettingsPage>
  )
}
