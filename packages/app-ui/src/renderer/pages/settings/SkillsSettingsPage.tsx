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
 * - SKL-06: Subfolders' skills (offered for files in their folder), Organisation skills
 *   (repositories, Sync now, the commit in use, Add / Remove) and Included with Nexgile
 *   (built-in skills, read only, Replaced when another skill has the name)
 *
 * Mode availability belongs to SKL-09.
 */

import * as React from 'react'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { AlertTriangle, Eye, FileText, FolderOpen, GitBranch, Library, Pencil, Plus, RefreshCw, Settings2, Store, Trash2, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { Spinner } from '@nexgile/ui'
import {
  SKILL_LIST_BUDGET_MAX,
  SKILL_LIST_BUDGET_MIN,
  isValidSkillListBudget,
  parseSkillListBudgetInput,
} from '@nexgile/shared/skills/skill-list'
import {
  SKILL_OVERRIDE_KEEP_DAYS,
  SKILL_OVERRIDE_STATES,
  type SkillOverrideScope,
  type SkillOverrideState,
} from '@nexgile/shared/skills/overrides'
import type { OrgSkillsError, OrgSkillsRepositoryState, OrgSkillsState } from '@nexgile/shared/skills/org-skills-types'
import { builtIn } from '@nexgile/shared/i18n/built-in'
import {
  sortSkillRows,
  unusedSkillsToNameOnly,
  validateNewSkill,
  type SkillCreateLocation,
  type ReplacedBuiltinSkill,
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
import { isReadOnlySkill } from '@/lib/read-only-skills'
import { closeSettings, openFileFromSettings, openReadOnlyFileInWorkbench } from '@/atoms/workbench'
import { useHostCapabilities, useRoleAllows } from '@/host'
import { useAppShellContext } from '@/context/AppShellContext'
import { SkillsPolicyBanner, useSkillsPolicy } from './SkillsPolicyBanner'
import { LibraryInstallList, libraryOrgId } from './LibraryInstallList'
import SkillsMarketplacePage from './SkillsMarketplacePage'
import { useCustomModes } from '@/hooks/useCustomModes'
import { useListedModes } from '@/hooks/useListedModes'
import { useModeText } from '@/components/app-shell/input/mode-text'
import { SKILL_MCP_STATE_LABEL_KEYS } from '@/components/mcp/SkillMcpServers'
import { SettingsPage, SettingsSection, SettingsCard, SettingsToggle, useSettingOff } from '@/components/settings'
import type { DetailsPageMeta } from '@/lib/navigation-registry'
import { unlessTypedOn, useSameOpening } from '@/hooks/useTypedOn'
import { SavingFields } from '@/components/ui/saving-fields'

export const meta: DetailsPageMeta = {
  navigator: 'settings',
  slug: 'skills',
}

type StateFilter = 'all' | SkillOverrideState

/** Above the Settings dialog (z-modal), which otherwise covers a select's menu */
const ABOVE_SETTINGS = 'z-floating-menu'

function openSkillFile(path: string, line?: number, readOnly = false) {
  // Skills that ship with Nexgile or come from the organisation's repository open read only
  if (readOnly) {
    openReadOnlyFileInWorkbench(path)
    closeSettings()
  } else openFileFromSettings(path, line ? { line, column: 1 } : undefined)
}

// ── Commands in skills and commands (SKL-07) ───────────────────────────

function SkillShellCommands({ view, onSaved }: { view: SkillsSettingsView; onSaved: () => void }) {
  const { t } = useTranslation()
  const shell = view.shellCommands ?? { enabled: true, policyAllows: true }
  const [checked, setChecked] = useState(shell.enabled)
  useEffect(() => { setChecked(shell.enabled) }, [shell.enabled])
  const change = async (enabled: boolean) => {
    setChecked(enabled)
    try {
      await window.electronAPI.setSkillShellEnabled(enabled)
      onSaved()
    } catch (error) {
      console.error('Failed to save running commands in skills:', error)
      setChecked(!enabled)
      toast.error(t('settings.skills.saveFailed'), { description: error instanceof Error ? error.message : undefined })
    }
  }
  return (
    <SettingsCard>
      <SettingsToggle
        label={t('settings.skills.runCommands.label')}
        description={t('settings.skills.runCommands.description')}
        note={shell.policyAllows ? undefined : t('settings.skills.runCommands.policy')}
        checked={checked && shell.policyAllows}
        disabled={!shell.policyAllows}
        onCheckedChange={(enabled) => { void change(enabled) }}
      />
    </SettingsCard>
  )
}

// ── Suggest skills from my work (SKL-08) ───────────────────────────────

function SkillSuggestions({ view, onSaved }: { view: SkillsSettingsView; onSaved: () => void }) {
  const { t } = useTranslation()
  const enabled = view.suggestions?.enabled ?? true
  const [checked, setChecked] = useState(enabled)
  useEffect(() => { setChecked(enabled) }, [enabled])
  const change = async (next: boolean) => {
    setChecked(next)
    try {
      await window.electronAPI.setSkillSuggestionsEnabled(next)
      onSaved()
    } catch (error) {
      console.error('Failed to save skill suggestions:', error)
      setChecked(!next)
      toast.error(t('settings.skills.saveFailed'), { description: error instanceof Error ? error.message : undefined })
    }
  }
  return (
    <SettingsCard>
      <SettingsToggle
        label={t('settings.skills.suggestFromWork.label')}
        description={t('settings.skills.suggestFromWork.description')}
        checked={checked}
        onCheckedChange={(next) => { void change(next) }}
      />
    </SettingsCard>
  )
}

// ── Skill list size ─────────────────────────────────────────────────────

const digitGroupSeparator = () => new Intl.NumberFormat(shownLocale()).formatToParts(10000).find(part => part.type === 'group')?.value ?? ','

function SkillListSize({ view, onSaved }: { view: SkillsSettingsView; onSaved: () => void }) {
  const { t } = useTranslation()
  const isOff = useSettingOff()
  const [text, setText] = useState(view.listSize.setting === null ? '' : String(view.listSize.setting))
  useEffect(() => {
    setText(view.listSize.setting === null ? '' : String(view.listSize.setting))
  }, [view.listSize.setting])
  // The limits are shown with toLocaleString(), so read the same locale's digit grouping back
  const value = parseSkillListBudgetInput(text, digitGroupSeparator())
  const invalid = value !== null && !isValidSkillListBudget(value)
  const save = async () => {
    if (invalid || value === view.listSize.setting) return
    try {
      await window.electronAPI.setSkillListBudget(value)
      onSaved()
    } catch (error) {
      console.error('Failed to save the skill list size:', error)
      toast.error(t('settings.skills.saveFailed'), { description: error instanceof Error ? error.message : undefined })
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
              readOnly={isOff}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onBlur={() => { void save() }}
              enterKeyHint="done"
              onKeyDown={(e) => { if (e.key === 'Enter') void save() }}
            />
            <span className="text-label-sm text-tertiary">{t('settings.skills.listSize.unit')}</span>
          </div>
          {invalid && (
            <div role="alert" className="text-label-sm text-destructive">
              {t('settings.skills.listSize.invalid', { min: SKILL_LIST_BUDGET_MIN.toLocaleString(shownLocale()), max: SKILL_LIST_BUDGET_MAX.toLocaleString(shownLocale()) })}
            </div>
          )}
          <div className="text-label-sm text-secondary" data-testid="skill-list-counts">
            {t('settings.skills.listSize.counts', {
              count: summary.full,
              full: summary.full,
              nameOnly: summary.nameOnly,
              notListed: summary.notListed,
              budget: summary.budget.toLocaleString(shownLocale()),
            })}
          </div>
        </div>
      </SettingsCard>
    </SettingsSection>
  )
}

// ── Problems ────────────────────────────────────────────────────────────

/** The skills folder a skill's folder is in (`…/.nexgile/skills/x` → `…/.nexgile/skills`) */
function skillsFolderOf(folder: string): string {
  return folder.replace(/[\\/]+$/, '').replace(/[\\/][^\\/]+$/, '')
}

function isHiddenProblem(problem: SkillProblem): boolean {
  return problem.reason === 'hiddenBy' || problem.reason === 'hiddenByOrg'
}

function problemMessage(t: (key: string, options?: Record<string, unknown>) => string, problem: SkillProblem): string {
  // A hidden skill: name the skills folders it and the one used are in
  const hidden = isHiddenProblem(problem)
  const reason = t(`settings.skills.problems.reasons.${problem.reason}`, {
    ...problem.details,
    folder: hidden ? skillsFolderOf(problem.folder) : problem.name,
    ...(hidden && problem.details?.winnerFolder ? { winnerFolder: skillsFolderOf(problem.details.winnerFolder) } : {}),
    line: problem.line,
    name: problem.name,
  })
  if (hidden || problem.reason.startsWith('nested')) return reason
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
                  : <AlertTriangle className="mt-0.5 size-4 shrink-0 text-info" aria-label={t('settings.skills.problems.warning')} />}
                <div className="min-w-0 flex-1">
                  <div className="break-words text-label text-primary">{problemMessage(t, problem)}</div>
                  {problem.reason === 'hiddenByOrg' && (
                    <span
                      className="mt-1 inline-flex rounded-sm bg-fill-selected px-1.5 py-0.5 text-[0.6875rem] font-medium text-secondary"
                      title={t('settings.skills.org.hiddenTooltip')}
                      data-testid="skill-hidden-by-org"
                    >
                      {t('settings.skills.org.hiddenBadge')}
                    </span>
                  )}
                  {/* The copy of an organisation's repository has a folder that says nothing: name where the skill comes from */}
                  <div className="mt-0.5 truncate text-label-sm text-tertiary">{problem.source === 'org' && problem.details?.repository ? problem.details.repository : problem.file}</div>
                </div>
                {problem.reason.startsWith('nested') ? (
                  // A subfolder's skills folder that is not read (SKL-06): show it, if there is one
                  problem.file ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t('settings.skills.problems.showFolderLabel', { file: problem.name })}
                      onClick={() => void window.electronAPI.showInFolder(problem.file)}
                    >
                      <FolderOpen className="size-4" />
                      {t('settings.skills.problems.showFolder')}
                    </Button>
                  ) : null
                ) : problem.reason === 'isFolder' ? (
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
  /** Mode availability (SKL-09) */
  onConfigureModes: (row: SkillSettingsRow) => void
  /** A mode's name in the app's language, by slug */
  modeName: (slug: string) => string
}

/** Which files a skill that waits for a file is offered for (SKL-06), or null. */
function pathsLine(t: (key: string, options?: Record<string, unknown>) => string, row: Pick<SkillSettingsRow, 'paths' | 'nested' | 'source'>): string | null {
  const globs = row.paths?.join(', ')
  if (row.nested) {
    return globs
      ? t('settings.skills.nested.pathsLine', { folder: `${row.nested.folder}/`, globs })
      : t('settings.skills.nested.folderLine', { folder: `${row.nested.folder}/` })
  }
  if (globs) return t('settings.skills.builtin.pathsLine', { globs })
  // A built-in skill that waits for no file says so, as the Coding Agent's list does
  return row.source === 'builtin' ? t('settings.skills.builtin.always') : null
}

const SKILL_MCP_STATE_KEYS = {
  running: 'settings.skills.mcp.running',
  stopped: 'settings.skills.mcp.stopped',
  idle: 'settings.skills.mcp.notStarted',
  policyOff: 'settings.skills.mcp.policyOff',
} as const

/**
 * The MCP servers a skill brings (MCP-11), each with its state, or null: its mcp.json's own,
 * and the configured ones its `mcp-servers` claims, as in the Coding Agent's `skillMcpLine`.
 */
function mcpLine(t: (key: string, options?: Record<string, unknown>) => string, row: Pick<SkillSettingsRow, 'mcp'>): string | null {
  const own = row.mcp?.servers ?? []
  const existing = row.mcp?.existing ?? []
  if (!row.mcp || (own.length === 0 && existing.length === 0)) return null
  const policyOff = row.mcp.state === 'policyOff'
  const entry = (name: string, state: string) => t('settings.skills.mcp.entry', { name, state })
  // Each has its own state once a session loaded the skill; a runner of an earlier version knows one for all
  const states = row.mcp.states
  const stateKey = (name: string): string => {
    const own = states?.[name]
    if (own) return SKILL_MCP_STATE_LABEL_KEYS[own]
    return SKILL_MCP_STATE_KEYS[states ? 'idle' : row.mcp!.state]
  }
  const entries = [
    ...own.map(name => entry(name, t(stateKey(name)))),
    // A claimed server is offered once a session loads the skill; one the workspace lacks says so
    ...existing.map(server => entry(server.name, t(policyOff
      ? 'settings.skills.mcp.policyOff'
      : server.configured ? 'settings.skills.mcp.claimed' : 'settings.skills.mcp.notConfigured'))),
  ]
  return t('settings.skills.mcp.line', { servers: entries.join(', ') })
}

function SkillRow({ row, windowDays, onChange, onDelete, onConfigureModes, modeName }: SkillRowProps) {
  const { t } = useTranslation()
  const isOff = useSettingOff()
  const mayWrite = useRoleAllows('skills:setModes')
  const readOnly = isReadOnlySkill(row) || !mayWrite
  const viewLabel = row.source === 'builtin' ? t('settings.skills.builtin.view') : row.source === 'org' ? t('settings.skills.org.view') : mayWrite ? t('settings.skills.editSkill') : t('agents.new.openFile')
  const offeredFor = pathsLine(t, row)
  const mcp = mcpLine(t, row)
  // In the cloud the computer belongs to this one workspace, so there is nothing to choose between
  const ownComputer = useHostCapabilities().kind === 'web'
  return (
    // on a phone the choice stands below the text: beside it only a few letters of a line have room
    <li className="flex flex-wrap items-start gap-x-3 gap-y-2 px-3.5 py-2.5" data-skill-row={row.slug} data-skill-state={row.state}>
      <div className="min-w-0 flex-1 basis-56">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="min-w-0 text-label font-medium text-primary">{row.name}</span>
          <span className="min-w-0 text-label-sm text-tertiary">/{row.slug}</span>
          {row.state !== 'on' && (
            <span className="rounded-sm bg-fill-selected px-1.5 py-0.5 text-[0.6875rem] font-medium text-secondary" data-skill-badge="state">
              {t(`settings.skills.overrides.badge.${row.state}`, { name: row.slug })}
            </span>
          )}
          {row.unused && (
            <span
              className="rounded-sm bg-fill-selected px-1.5 py-0.5 text-[0.6875rem] font-medium text-tertiary"
              title={t(row.addedLately ? 'settings.skills.usage.unusedYetBadgeTooltip' : 'settings.skills.usage.unusedBadgeTooltip', { count: windowDays })}
              data-skill-badge="unused"
            >
              {row.addedLately ? t('settings.skills.usage.unusedYetBadge') : t('settings.skills.usage.unusedBadge', { count: windowDays })}
            </span>
          )}
          {/* A skill for some modes only (SKL-09) says which */}
          {row.modes && row.modes.length > 0 && (
            <span
              className="rounded-full border border-border px-1.5 text-[0.625rem] font-medium text-tertiary"
              title={t('settings.skills.modesBadgeTooltip')}
              data-skill-badge="modes"
            >
              {t('settings.skills.modesBadge', { modes: row.modes.map(modeName).join(', ') })}
            </span>
          )}
        </div>
        <div className="mt-0.5 line-clamp-2 text-label-sm text-secondary">{builtIn(row.description)}</div>
        {offeredFor && <div className="mt-0.5 text-label-sm text-tertiary [overflow-wrap:anywhere]" data-skill-paths>{offeredFor}</div>}
        {mcp && <div className="mt-0.5 text-label-sm text-tertiary [overflow-wrap:anywhere]" data-skill-mcp={row.mcp?.state}>{mcp}</div>}
        {row.mcp?.problem && (
          <div className="mt-0.5 text-label-sm text-info [overflow-wrap:anywhere]" data-skill-mcp-problem>{t('settings.skills.mcp.problem', { problem: row.mcp.problem })}</div>
        )}
        <div className="mt-0.5 text-label-sm text-tertiary" data-skill-uses>
          {t('settings.skills.usage.uses', { count: row.usesInWindow, days: windowDays })}
        </div>
      </div>
      <div className="flex max-w-full shrink-0 flex-wrap items-center gap-1.5">
        <Select disabled={isOff} value={row.state} onValueChange={(state) => onChange(row, state as SkillOverrideState, row.scope)}>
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
        {!ownComputer && <Select disabled={isOff} value={row.scope} onValueChange={(scope) => onChange(row, row.state, scope as SkillOverrideScope)}>
          <SelectTrigger className="h-control-sm w-[130px] text-label-sm" aria-label={t('settings.skills.overrides.scopeLabel', { name: row.slug })} data-skill-scope-select={row.slug}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent className={ABOVE_SETTINGS}>
            <SelectItem value="machine">{t('settings.skills.overrides.scope.machine')}</SelectItem>
            <SelectItem value="workspace">{t('settings.skills.overrides.scope.workspace')}</SelectItem>
          </SelectContent>
        </Select>}
        {/* Mode availability (SKL-09): a plugin's skill belongs to its plugin, and a built-in or
            organisation skill is read only */}
        {row.source !== 'plugin' && !readOnly && (
          <IconButton
            aria-label={t('settings.skills.actionOn', { action: t('settings.skills.configureModes'), name: row.name })}
            title={t('settings.skills.configureModes')}
            icon={<Settings2 className="size-4" />}
            onClick={() => onConfigureModes(row)}
            data-skill-modes-button={row.slug}
          />
        )}
        <IconButton
          aria-label={t('settings.skills.actionOn', { action: viewLabel, name: row.name })}
          title={viewLabel}
          icon={readOnly ? <Eye className="size-4" /> : <Pencil className="size-4" />}
          onClick={() => openSkillFile(row.file, undefined, readOnly)}
        />
        {row.source !== 'plugin' && !readOnly && !row.nested && (
          <IconButton
            aria-label={t('settings.skills.actionOn', { action: t('settings.skills.deleteSkill'), name: row.name })}
            title={t('settings.skills.deleteSkill')}
            icon={<Trash2 className="size-4" />}
            onClick={() => onDelete(row)}
          />
        )}
      </div>
    </li>
  )
}

function SkillList({ title, description, rows, emptyText, testId, children, ...rowProps }: {
  title: string
  description?: string
  rows: SkillSettingsRow[]
  emptyText: string
  testId?: string
  children?: React.ReactNode
} & Omit<SkillRowProps, 'row'>) {
  const { t } = useTranslation()
  return (
    <SettingsSection title={title} description={description}>
      {children}
      <SettingsCard divided={false}>
        {rows.length === 0 ? (
          <div className="px-3.5 py-3 text-label-sm text-tertiary">{emptyText || t('settings.skills.overrides.noneInState')}</div>
        ) : (
          <ul aria-label={title} className="divide-y divide-separator" data-testid={testId}>
            {rows.map((row) => <SkillRow key={`${row.source}:${row.slug}`} row={row} {...rowProps} />)}
          </ul>
        )}
      </SettingsCard>
    </SettingsSection>
  )
}

// ── Included with Nexgile (SKL-06) ──────────────────────────────────────

function BuiltinSkills({ rows, replaced, ...rowProps }: { rows: SkillSettingsRow[]; replaced: ReplacedBuiltinSkill[] } & Omit<SkillRowProps, 'row'>) {
  const { t } = useTranslation()
  if (rows.length === 0 && replaced.length === 0) return null
  const items: Array<{ slug: string; row?: SkillSettingsRow; skill?: ReplacedBuiltinSkill }> = [
    ...rows.map((row) => ({ slug: row.slug, row })),
    ...replaced.map((skill) => ({ slug: skill.slug, skill })),
  ].sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
  return (
    <SettingsSection title={t('settings.skills.builtin.title')} description={t('settings.skills.builtin.intro')}>
      <SettingsCard divided={false}>
        <ul aria-label={t('settings.skills.builtin.title')} className="divide-y divide-separator" data-testid="skills-builtin">
          {items.map((item) => item.row ? (
            <SkillRow key={`builtin:${item.slug}`} row={item.row} {...rowProps} />
          ) : (
            <li key={`replaced:${item.slug}`} className="flex items-start gap-3 px-3.5 py-2.5" data-skill-row={item.slug} data-skill-replaced>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-label font-medium text-secondary">{item.skill!.name}</span>
                  <span
                    className="rounded-sm bg-fill-selected px-1.5 py-0.5 text-[0.6875rem] font-medium text-secondary"
                    title={t('settings.skills.builtin.replacedTooltip', { name: item.skill!.slug })}
                    data-skill-badge="replaced"
                  >
                    {t('settings.skills.builtin.replaced')}
                  </span>
                </div>
                <div className="mt-0.5 line-clamp-2 text-label-sm text-tertiary">{builtIn(item.skill!.description)}</div>
                <div className="mt-0.5 text-label-sm text-tertiary">{t('settings.skills.builtin.replacedTooltip', { name: item.skill!.slug })}</div>
              </div>
              <IconButton
                aria-label={t('settings.skills.builtin.view')}
                title={t('settings.skills.builtin.view')}
                icon={<Eye className="size-4" />}
                onClick={() => openSkillFile(item.skill!.file, undefined, true)}
              />
            </li>
          ))}
        </ul>
      </SettingsCard>
    </SettingsSection>
  )
}

// ── Organisation skills (SKL-06) ────────────────────────────────────────

type Translate = (key: string, options?: Record<string, unknown>) => string

function orgErrorText(t: Translate, error: OrgSkillsError): string {
  return t(`settings.skills.org.error.${error.code}`, error.values ?? {})
}

/** "added: a, b and 3 more": at most five names, then a count. */
function namesLine(t: Translate, names: string[]): string {
  const shown = names.slice(0, 5).join(', ')
  return names.length > 5 ? t('settings.skills.org.changeMore', { names: shown, count: names.length - 5 }) : shown
}

function OrgRepository({ repo, onRemove, onReload }: { repo: OrgSkillsRepositoryState; onRemove: (repo: OrgSkillsRepositoryState) => void; onReload: () => Promise<void> }) {
  const { t } = useTranslation()
  const isOff = useSettingOff()
  // A Skills Library entry (SAG-03): its organisation, no branch or commit to show, and Install for me
  const library = repo.kind === 'library'
  const libraryOrg = library && repo.setBy === 'account' ? libraryOrgId(repo.id) : null
  const synced = repo.sha && repo.syncedAt
    ? library
      ? t('settings.skills.library.syncedAt', { time: new Date(repo.syncedAt).toLocaleString(shownLocale()) })
      : t('settings.skills.org.syncedAt', { sha: repo.sha.slice(0, 7), time: new Date(repo.syncedAt).toLocaleString(shownLocale()) })
    : null
  const status = repo.status === 'ok' ? synced
    : repo.status === 'never' ? t('settings.skills.org.never')
    : repo.status === 'notAllowed' ? t('settings.skills.org.notAllowed')
    : repo.status === 'invalid' ? t('settings.skills.org.invalid')
    : synced ? t('settings.skills.org.errorKeeping', { synced }) : t('settings.skills.org.errorNothing')
  return (
    <li className="flex items-start gap-3 px-3.5 py-2.5" data-org-repository={repo.url} data-org-status={repo.status} {...(library ? { 'data-org-library': repo.orgName ?? '' } : {})}>
      {library ? <Library className="mt-0.5 size-4 shrink-0 text-tertiary" aria-hidden /> : <GitBranch className="mt-0.5 size-4 shrink-0 text-tertiary" aria-hidden />}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          {library ? (
            <>
              <span className="text-label font-medium text-primary [overflow-wrap:anywhere]">{repo.orgName}</span>
              <span className="rounded-sm bg-fill-selected px-1.5 py-0.5 text-[0.6875rem] font-medium text-secondary" title={repo.url}>{t('settings.skills.library.badge')}</span>
            </>
          ) : (
            <>
              <span className="font-mono text-label text-primary [overflow-wrap:anywhere]">{repo.url}</span>
              <span className="text-label-sm text-tertiary">{repo.ref}{repo.path !== 'skills' ? ` · ${repo.path}` : ''}</span>
            </>
          )}
          {repo.setBy === 'policy' && (
            <span className="rounded-sm bg-fill-selected px-1.5 py-0.5 text-[0.6875rem] font-medium text-secondary" title={t('settings.skills.org.setByPolicyTooltip')}>
              {t('settings.skills.org.setByPolicy')}
            </span>
          )}
          {repo.requireSignedCommits && (
            <span className="rounded-sm bg-fill-selected px-1.5 py-0.5 text-[0.6875rem] font-medium text-secondary">{t('settings.skills.org.signedBadge')}</span>
          )}
        </div>
        <div className={repo.status === 'error' || repo.status === 'invalid' || repo.status === 'notAllowed' ? 'mt-0.5 text-label-sm text-destructive' : 'mt-0.5 text-label-sm text-secondary'} data-org-status-line>
          {status}
        </div>
        {repo.error && repo.status !== 'notAllowed' && (
          <div className="mt-0.5 text-label-sm text-tertiary [overflow-wrap:anywhere]" data-org-error>{orgErrorText(t, repo.error)}</div>
        )}
        {repo.skills.length > 0 && (
          <div className="mt-0.5 text-label-sm text-tertiary" data-org-skills>{t('settings.skills.org.skills', { names: namesLine(t, repo.skills) })}</div>
        )}
        {repo.change && (repo.change.added.length + repo.change.changed.length + repo.change.removed.length > 0) && (
          <div className="mt-0.5 space-y-0.5 text-label-sm text-tertiary" data-org-change>
            {repo.change.added.length > 0 && <div>{t('settings.skills.org.changeAdded', { names: namesLine(t, repo.change.added) })}</div>}
            {repo.change.changed.length > 0 && <div>{t('settings.skills.org.changeChanged', { names: namesLine(t, repo.change.changed) })}</div>}
            {repo.change.removed.length > 0 && <div>{t('settings.skills.org.changeRemoved', { names: namesLine(t, repo.change.removed) })}</div>}
          </div>
        )}
        {libraryOrg && repo.status !== 'notAllowed' && <LibraryInstallList orgId={libraryOrg} orgName={repo.orgName ?? ''} onChanged={onReload} />}
      </div>
      {repo.setBy === 'you' && !isOff && (
        <IconButton
          aria-label={t('settings.skills.org.remove')}
          title={t('settings.skills.org.remove')}
          icon={<Trash2 className="size-4" />}
          onClick={() => onRemove(repo)}
        />
      )}
    </li>
  )
}

function OrgSkillsSection({ org, rows, onReload, ...rowProps }: { org: OrgSkillsState; rows: SkillSettingsRow[]; onReload: () => Promise<void> } & Omit<SkillRowProps, 'row'>) {
  const { t } = useTranslation()
  const isOff = useSettingOff()
  const [syncing, setSyncing] = useState(false)
  const [url, setUrl] = useState('')
  const [ref, setRef] = useState('')
  const [path, setPath] = useState('')
  const [requireSigned, setRequireSigned] = useState(false)
  const [allowedSigners, setAllowedSigners] = useState('')
  const [addError, setAddError] = useState<string | null>(null)
  const [removing, setRemoving] = useState<OrgSkillsRepositoryState | null>(null)
  const busy = syncing || org.syncing
  const offByPolicy = org.policySetsList && org.repositories.length === 0

  const syncNow = async () => {
    setSyncing(true)
    try {
      await window.electronAPI.syncOrgSkills()
    } catch (error) {
      console.error('Failed to sync organisation skills:', error)
      toast.error(t('settings.skills.org.syncFailed'), { description: error instanceof Error ? error.message : undefined })
    } finally {
      setSyncing(false)
    }
    await onReload()
  }

  const add = async () => {
    setAddError(null)
    setSyncing(true)
    try {
      const result = await window.electronAPI.addOrgSkillsRepository({
        url: url.trim(),
        ...(ref.trim() ? { ref: ref.trim() } : {}),
        ...(path.trim() ? { path: path.trim() } : {}),
        ...(requireSigned ? { requireSignedCommits: true } : {}),
        ...(requireSigned && allowedSigners.trim() ? { allowedSigners: allowedSigners.trim() } : {}),
      })
      if (result.ok) {
        setUrl(unlessTypedOn(url, '')); setRef(unlessTypedOn(ref, '')); setPath(unlessTypedOn(path, ''))
        setRequireSigned(unlessTypedOn(requireSigned, false)); setAllowedSigners(unlessTypedOn(allowedSigners, ''))
      } else {
        setAddError(orgErrorText(t, result.error))
      }
    } catch (error) {
      console.error('Failed to add the organisation skills repository:', error)
      setAddError(t('settings.skills.org.syncFailed'))
    } finally {
      setSyncing(false)
    }
    await onReload()
  }

  const remove = async (repo: OrgSkillsRepositoryState) => {
    try {
      const result = await window.electronAPI.removeOrgSkillsRepository(repo.id)
      if (!result.ok) toast.error(orgErrorText(t, result.error))
    } catch (error) {
      console.error('Failed to remove the organisation skills repository:', error)
    }
    await onReload()
  }

  return (
    <SettingsSection
      title={t('settings.skills.org.title')}
      description={org.policySetsList ? t('settings.skills.org.policySetsList') : undefined}
      action={org.repositories.length > 0 && !isOff ? (
        <Button variant="secondary" size="sm" disabled={busy} onClick={() => { void syncNow() }} data-testid="org-skills-sync">
          {busy ? <Spinner className="size-3.5" /> : <RefreshCw className="size-4" />}
          {busy ? t('settings.skills.org.syncing') : t('settings.skills.org.syncNow')}
        </Button>
      ) : undefined}
    >
      {org.policyFailedClosed && (
        <div className="text-label-sm text-destructive" data-testid="org-skills-policy-failed">{t('settings.skills.org.policyFailedClosed', { reason: org.policyFailedClosed })}</div>
      )}
      <SettingsCard divided={false}>
        {org.repositories.length === 0 ? (
          <div className="px-3.5 py-3 text-label-sm text-tertiary" data-testid="org-skills-none">
            {offByPolicy ? t('settings.skills.org.noneByPolicy') : t('settings.skills.org.none')}
          </div>
        ) : (
          <ul aria-label={t('settings.skills.org.title')} className="divide-y divide-separator" data-testid="org-skills-repositories">
            {org.repositories.map((repo) => <OrgRepository key={repo.id} repo={repo} onRemove={setRemoving} onReload={onReload} />)}
          </ul>
        )}
      </SettingsCard>
      {org.problems.length > 0 && (
        <ul className="space-y-0.5 text-label-sm text-info" data-testid="org-skills-problems">
          {org.problems.map((problem, index) => <li key={index}>{orgErrorText(t, problem)}</li>)}
        </ul>
      )}
      {org.ignoredOwn.length > 0 && (
        <div className="text-label-sm text-tertiary">{t('settings.skills.org.ignoredOwn', { urls: org.ignoredOwn.map((entry) => entry.url).join(', ') })}</div>
      )}
      {rows.length > 0 && (
        <SettingsCard divided={false}>
          <ul aria-label={t('settings.skills.org.skillsTitle')} className="divide-y divide-separator" data-testid="org-skills-list">
            {rows.map((row) => <SkillRow key={`org:${row.slug}`} row={row} {...rowProps} />)}
          </ul>
        </SettingsCard>
      )}
      {!org.policySetsList && !isOff && (
        <SettingsCard divided={false}>
          <form
            className="space-y-2 px-3.5 py-3"
            data-testid="org-skills-add"
            onSubmit={(event) => { event.preventDefault(); if (url.trim()) void add() }}
          >
            <div className="text-label-sm text-secondary">{t('settings.skills.org.addIntro')}</div>
            <label className="block space-y-1">
              <span className="text-label-sm text-secondary">{t('settings.skills.org.url')}</span>
              <Input value={url} onChange={(event) => setUrl(event.target.value)} placeholder={t('settings.skills.org.urlPlaceholder')} aria-label={t('settings.skills.org.url')} />
            </label>
            <div className="flex gap-2">
              <label className="block flex-1 space-y-1">
                <span className="text-label-sm text-secondary">{t('settings.skills.org.ref')}</span>
                <Input value={ref} onChange={(event) => setRef(event.target.value)} placeholder={t('settings.skills.org.refPlaceholder')} aria-label={t('settings.skills.org.ref')} />
              </label>
              <label className="block flex-1 space-y-1">
                <span className="text-label-sm text-secondary">{t('settings.skills.org.path')}</span>
                <Input value={path} onChange={(event) => setPath(event.target.value)} placeholder={t('settings.skills.org.pathPlaceholder')} aria-label={t('settings.skills.org.path')} />
              </label>
            </div>
            <label className="flex items-center gap-2 text-label-sm text-secondary">
              <input type="checkbox" checked={requireSigned} onChange={(event) => setRequireSigned(event.target.checked)} />
              {t('settings.skills.org.requireSigned')}
            </label>
            {requireSigned && (
              <label className="block space-y-1">
                <span className="text-label-sm text-secondary">{t('settings.skills.org.allowedSigners')}</span>
                <Input value={allowedSigners} onChange={(event) => setAllowedSigners(event.target.value)} placeholder={t('settings.skills.org.allowedSignersPlaceholder')} aria-label={t('settings.skills.org.allowedSigners')} />
              </label>
            )}
            {addError && <div className="text-label-sm text-destructive" data-testid="org-skills-add-error">{addError}</div>}
            <div className="flex justify-end">
              <Button type="submit" size="sm" disabled={!url.trim() || busy}>{t('settings.skills.org.add')}</Button>
            </div>
          </form>
        </SettingsCard>
      )}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => { if (!open) setRemoving(null) }}
        title={t('settings.skills.org.removeDialog.title')}
        description={t('settings.skills.org.removeDialog.description', { url: removing?.url ?? '' })}
        confirm={t('settings.skills.org.remove')}
        destructive
        onConfirm={() => { if (removing) void remove(removing) }}
      />
    </SettingsSection>
  )
}

// ── Dialogs ─────────────────────────────────────────────────────────────

/**
 * "Configure Skill Modes" (SKL-09), as in the Coding Agent: Any mode, or the chosen modes. Choosing
 * a mode clears Any mode, and clearing the last mode turns Any mode back on.
 */
function SkillModesDialog({ row, modes, onOpenChange, onSave }: {
  row: SkillSettingsRow | null
  modes: { slug: string; name: string }[]
  onOpenChange: (open: boolean) => void
  onSave: (row: SkillSettingsRow, modeSlugs: string[] | undefined) => void
}) {
  const { t } = useTranslation()
  const [isAnyMode, setIsAnyMode] = useState(true)
  const [selected, setSelected] = useState<string[]>([])
  useEffect(() => {
    if (!row) return
    const has = !!row.modes && row.modes.length > 0
    setIsAnyMode(!has)
    setSelected(has ? [...row.modes!] : [])
  }, [row])

  const toggleAny = (checked: boolean) => {
    setIsAnyMode(checked)
    if (checked) setSelected([])
  }
  const toggleMode = (slug: string, checked: boolean) => {
    if (checked) {
      setIsAnyMode(false)
      setSelected(prev => (prev.includes(slug) ? prev : [...prev, slug]))
      return
    }
    setSelected(prev => {
      const next = prev.filter(mode => mode !== slug)
      if (next.length === 0) setIsAnyMode(true)
      return next
    })
  }
  // A mode the skill names that is not listed here (another folder's, or removed) stays chosen
  const listed = [...modes, ...selected.filter(slug => !modes.some(mode => mode.slug === slug)).map(slug => ({ slug, name: slug }))]

  return (
    <Dialog open={row !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[440px]" data-testid="skill-modes-dialog">
        <DialogHeader>
          <DialogTitle>{t('settings.skills.modeDialog.title')}</DialogTitle>
          <DialogDescription>{t('settings.skills.modeDialog.description')}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-1">
          <p className="text-label-sm text-secondary">{t('settings.skills.modeDialog.intro')}</p>
          <label className="flex items-center gap-3 rounded-md px-1 py-1 font-medium text-label hover:bg-fill-selected">
            <input type="checkbox" checked={isAnyMode} onChange={event => toggleAny(event.target.checked)} data-skill-mode-any />
            {t('settings.skills.modeDialog.anyMode')}
          </label>
          <div className="h-px bg-separator" />
          <div className="flex max-h-60 flex-col overflow-y-auto">
            {listed.map(mode => (
              <label key={mode.slug} className="flex items-center gap-3 rounded-md p-1 text-label hover:bg-fill-selected">
                <input type="checkbox" checked={selected.includes(mode.slug)} onChange={event => toggleMode(mode.slug, event.target.checked)} data-skill-mode-option={mode.slug} />
                <span translate="no">{mode.name}</span>
              </label>
            ))}
          </div>
        </div>
        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>{t('settings.skills.modeDialog.cancel')}</Button>
          <Button onClick={() => { if (row) onSave(row, isAnyMode || selected.length === 0 ? undefined : selected) }}>
            {t('settings.skills.modeDialog.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function CreateSkillDialog({ open, onOpenChange, hasFolder, onCreated }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  hasFolder: boolean
  /** `isThisOne`: the dialog that made it is still open. */
  onCreated: (file: string, isThisOne: boolean) => void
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
    setChoice('stub'); setName(''); setDescription(''); setLocation('workspace'); setPurpose(''); setError(null); setBusy(false)
  }, [open])

  const sameOpening = useSameOpening(open)
  const create = async () => {
    const problem = validateNewSkill(name, description)
    if (problem) { setError(t(`settings.skills.validation.${problem}`)); return }
    if (!activeWorkspaceId) return
    setBusy(true)
    const isThisOne = sameOpening()
    try {
      const { file } = await window.electronAPI.createSkill(activeWorkspaceId, { name: name.trim(), description: description.trim(), location, workingDirectory: activeSessionWorkingDirectory })
      onCreated(file, isThisOne())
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
    navigate(routes.action.newSession({ input: text, workdir: activeSessionWorkingDirectory || 'none' }))
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[520px]" data-testid="create-skill-dialog">
        <DialogHeader>
          <DialogTitle>{t('settings.skills.createDialog.title')}</DialogTitle>
          <DialogDescription>{t('settings.skills.createDialog.choiceLabel')}</DialogDescription>
        </DialogHeader>
        <SavingFields saving={busy} className="flex flex-col gap-3">
          <div role="radiogroup" aria-label={t('settings.skills.createDialog.choiceLabel')} className="flex flex-col gap-2">
            {(['stub', 'agent'] as const).map((value) => (
              <label key={value} className="flex cursor-pointer items-start gap-2 rounded-md border border-subtle px-3 py-2">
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
        </SavingFields>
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
  const isOff = useSettingOff()
  const mayCreate = useRoleAllows('skills:create')
  const ownComputer = useHostCapabilities().kind === 'web'
  const [showMarketplace, setShowMarketplace] = useState(false)
  const { activeWorkspaceId, activeSessionWorkingDirectory } = useAppShellContext()
  const policy = useSkillsPolicy(activeWorkspaceId, activeSessionWorkingDirectory)
  const [view, setView] = useState<SkillsSettingsView | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [filter, setFilter] = useState<StateFilter>('all')
  const [sort, setSort] = useState<SkillUsageSort>('name')
  const [creating, setCreating] = useState(false)
  const [deleting, setDeleting] = useState<SkillSettingsRow | null>(null)
  const [confirmNameOnly, setConfirmNameOnly] = useState(false)
  const [editingModes, setEditingModes] = useState<SkillSettingsRow | null>(null)
  // The modes a skill can be limited to (SKL-09): built-in and custom, named in the app's language
  const { customModes } = useCustomModes(activeWorkspaceId, activeSessionWorkingDirectory)
  const modeText = useModeText()
  const listedSkillModes = useListedModes(customModes)
  const modeChoices = useMemo(
    () => listedSkillModes.map(mode => ({ slug: mode.slug, name: modeText.name(mode) })),
    // modeText is rebuilt each render; its output only changes with the language
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [listedSkillModes, t],
  )
  const modeName = useCallback((slug: string) => modeChoices.find(mode => mode.slug === slug)?.name ?? slug, [modeChoices])

  const load = useCallback(async () => {
    if (!activeWorkspaceId) { setIsLoading(false); return }
    try {
      setView(await window.electronAPI.getSkillsSettings(activeWorkspaceId, activeSessionWorkingDirectory))
    } catch (error) {
      console.error('Failed to load skills:', error)
      toast.error(t('settings.skills.loadFailed'), { description: error instanceof Error ? error.message : undefined })
    } finally {
      setIsLoading(false)
    }
  }, [activeWorkspaceId, activeSessionWorkingDirectory, t])

  useEffect(() => { void load() }, [load])
  useEffect(() => window.electronAPI.onSkillsChanged((workspaceId) => {
    if (workspaceId === activeWorkspaceId) void load()
  }), [activeWorkspaceId, load])
  // A skill's MCP server started or stopped (MCP-11): its line says so
  useEffect(() => window.electronAPI.onSkillMcpChanged((workspaceId) => {
    if (workspaceId === activeWorkspaceId) void load()
  }), [activeWorkspaceId, load])

  const setOverride = useCallback(async (name: string, state: SkillOverrideState | null, scope: SkillOverrideScope, previousScope?: SkillOverrideScope) => {
    if (!activeWorkspaceId) return
    try {
      await window.electronAPI.setSkillOverride(activeWorkspaceId, { name, state, scope, previousScope })
    } catch (error) {
      console.error('Failed to save the skill choice:', error)
      toast.error(t('settings.skills.saveFailed'), { description: error instanceof Error ? error.message : undefined })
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
      toast.error(t('settings.skills.deleteFailed'), { description: error instanceof Error ? error.message : undefined })
    }
    await load()
  }, [activeWorkspaceId, activeSessionWorkingDirectory, load, t])

  const saveModes = useCallback(async (row: SkillSettingsRow, modeSlugs: string[] | undefined) => {
    setEditingModes(null)
    if (!activeWorkspaceId) return
    try {
      const saved = await window.electronAPI.setSkillModes(activeWorkspaceId, { slug: row.slug, source: row.source, workingDirectory: activeSessionWorkingDirectory, modeSlugs })
      if (!saved) toast.error(t('settings.skills.saveFailed'))
    } catch (error) {
      console.error('Failed to save the skill modes:', error)
      toast.error(t('settings.skills.saveFailed'), { description: error instanceof Error ? error.message : undefined })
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

  if (showMarketplace) {
    return <SkillsMarketplacePage onBack={() => { setShowMarketplace(false); void load() }} />
  }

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
    onConfigureModes: setEditingModes,
    modeName,
  }
  const workspaceRows = rows.filter((row) => (row.source === 'workspace' || row.source === 'project') && !row.nested)
  const nestedRows = rows.filter((row) => row.nested)
  const globalRows = rows.filter((row) => row.source === 'global')
  const pluginRows = rows.filter((row) => row.source === 'plugin')
  const builtinRows = rows.filter((row) => row.source === 'builtin')
  const orgRows = rows.filter((row) => row.source === 'org')

  return (
    <SettingsPage
      title={t('settings.skills.title')}
      description={t('settings.skills.pageDescription')}
      actions={<HeaderMenu route={routes.view.settings('skills')} />}
    >
      <div className="-mt-3 flex flex-wrap justify-end gap-2">
        <Button variant="secondary" size="md" onClick={() => { void load() }}>
          <RefreshCw className="size-4" />
          {t('settings.skills.refresh')}
        </Button>
        <Button variant="secondary" size="md" onClick={() => setShowMarketplace(true)}>
          <Store className="size-4" />
          {t('skillsMarketplace.browseButton')}
        </Button>
        {mayCreate && (
          <Button size="md" onClick={() => setCreating(true)} disabled={!activeWorkspaceId}>
            <Plus className="size-4" />
            {t('settings.skills.addSkill')}
          </Button>
        )}
      </div>

      {/* The organisation's skills policy (SKL-04): what it turns off and keeps out */}
      {policy && <SkillsPolicyBanner policy={policy} />}

      {!view ? (
        <SettingsCard divided={false}>
          <div className="px-3.5 py-3 text-label-sm text-tertiary">{t(activeWorkspaceId ? 'settings.skills.loadFailed' : 'settings.skills.noWorkspace')}</div>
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
            {!isOff && (
              <Button variant="secondary" size="sm" disabled={unusedNames.length === 0} onClick={() => setConfirmNameOnly(true)}>
                {t('settings.skills.usage.nameOnly.button')}
              </Button>
            )}
          </div>
          <div className="-mt-3 text-label-sm text-tertiary">{t(ownComputer ? 'settings.skills.overrides.helpCloud' : 'settings.skills.overrides.help')}</div>

          <SkillList title={t('settings.skills.workspaceSkills')} rows={workspaceRows} emptyText={filter === 'all' ? t('settings.skills.noWorkspaceSkills') : ''} {...rowProps} />
          <SkillList title={t('settings.skills.globalSkills')} rows={globalRows} emptyText={filter === 'all' ? t('settings.skills.noGlobalSkills') : ''} {...rowProps} />
          {nestedRows.length > 0 && (
            <SkillList title={t('settings.skills.nested.title')} description={t('settings.skills.nested.hint')} rows={nestedRows} emptyText="" testId="skills-nested" {...rowProps} />
          )}
          {pluginRows.length > 0 && <SkillList title={t('settings.skills.overrides.bundleSkills')} rows={pluginRows} emptyText="" {...rowProps} />}
          <OrgSkillsSection org={view.org} rows={orgRows} onReload={load} {...rowProps} />
          <BuiltinSkills rows={builtinRows} replaced={filter === 'all' ? view.builtinReplaced : []} {...rowProps} />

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
                      {!isOff && (
                        <Button
                          variant="ghost"
                          size="sm"
                          title={t('settings.skills.overrides.notInstalled.forgetTooltip', { name: entry.name })}
                          onClick={() => { void setOverride(entry.name, null, entry.scope) }}
                        >
                          {t('settings.skills.overrides.notInstalled.forget')}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </SettingsCard>
            </SettingsSection>
          )}

          <SkillListSize view={view} onSaved={() => { void load() }} />

          <SkillShellCommands view={view} onSaved={() => { void load() }} />

          <SkillSuggestions view={view} onSaved={() => { void load() }} />

          <div className="text-label-sm text-tertiary">
            <Trans
              i18nKey="settings.skills.footer"
              components={{
                MarketplaceLink: (
                  <button type="button" className="text-accent hover:underline" onClick={() => setShowMarketplace(true)} />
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
        onCreated={(file, isThisOne) => {
          toast.success(t('settings.skills.created'))
          void load()
          if (!isThisOne) return
          setCreating(false)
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
      <SkillModesDialog
        row={editingModes}
        modes={modeChoices}
        onOpenChange={(open) => { if (!open) setEditingModes(null) }}
        onSave={(row, modeSlugs) => { void saveModes(row, modeSlugs) }}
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
