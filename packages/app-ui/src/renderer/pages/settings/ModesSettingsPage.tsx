/**
 * ModesSettingsPage (MSH-05, #111): Settings → Modes, the Coding Agent's Modes view
 * (`webview-ui/src/components/modes/ModesView.tsx`) with the same labels.
 *
 * - Mode selector with search; Create new mode (+), Rename, Delete (asks first), Export.
 * - Next to Mode: Edit modes configuration (Edit Global Modes / Edit Folder Modes
 *   (.nexgilemodes)) and Import Mode (Global or Folder level, with the result).
 * - Per mode: API Configuration (profile per mode, MSH-04), Role Definition, Short
 *   description, When to Use, Available Tools (Edit tools / Done for custom modes, with
 *   Restrict to specific MCP servers) and Mode-specific Custom Instructions. A built-in
 *   mode's texts are stored as changes and each has Reset to default.
 * - Preview System Prompt and Copy system prompt; Custom Instructions for All Modes.
 *
 * Platform translation: "Project" (the VS Code workspace) is this chat's folder, whose
 * `.nexgilemodes` holds its modes. Texts are saved when a field loses focus.
 */

import { usePlatform } from '@nexgile/ui'
import { searchItems } from '@nexgile/shared/search'
import * as React from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAtomValue } from 'jotai'
import { AlertTriangle, Check, ChevronDown, Copy, Download, FileJson, Pencil, Plus, RotateCcw, Trash2, Upload, X } from 'lucide-react'
import {
  EDITABLE_TOOL_GROUPS,
  freshModeName,
  generateModeSlug,
  getAllModes,
  getGroupName,
  modeLengthErrors,
  modeNamedLike,
  modeSchemaErrors,
  normalizeModeProfiles,
  type CustomModeSource,
  type GroupEntry,
  type ModeConfig,
  type ModeFieldErrors,
  type ModePromptField,
  type ToolGroup,
} from '@nexgile/shared/modes'
import { HeaderMenu } from '@/components/ui/HeaderMenu'
import { StyledDropdownMenuContent, StyledDropdownMenuItem } from '@/components/ui/styled-dropdown'
import { DropdownMenu, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { TypedTextTrans } from '@/components/ui/typed-text-trans'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { SettingsPage, SettingsSection, useSettingOff } from '@/components/settings'
import { SpecWorkflowSettings } from './SpecWorkflowSettings'
import { useAppShellContext, WORKSPACE_SETTINGS_CHANGED_EVENT } from '@/context/AppShellContext'
import { activeSessionIdAtom, sessionMetaMapAtom } from '@/atoms/sessions'
import { notifyModesChanged, useCustomModes } from '@/hooks/useCustomModes'
import { useListedModes } from '@/hooks/useListedModes'
import { useSettingsOfOthers } from '@/hooks/useSettingsOfOthers'
import { showFirstError } from '@/lib/first-error'
import { openSettingsFile } from '@/lib/settings-file'
import { routes } from '@/lib/navigate'
import { useSharedWorkspace } from '@/host'
import { cn } from '@/lib/utils'
import type { DetailsPageMeta } from '@/lib/navigation-registry'
import { useSameOpening, useUnchangedSince } from '@/hooks/useTypedOn'
import { SavingFields } from '@/components/ui/saving-fields'

export const meta: DetailsPageMeta = {
  navigator: 'settings',
  slug: 'modes',
}

const errorText = (error: unknown) => (error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error))

/** A field label row: bold title, optional Reset to default at the right. */
function FieldHeader({ title, resetLabel, onReset, resetTestId }: { title: string; resetLabel?: string; onReset?: () => void; resetTestId?: string }) {
  const isOff = useSettingOff()
  const id = React.useId()
  return (
    <div className="mb-1 flex items-center justify-between">
      <div id={id} className="text-label font-semibold">{title}</div>
      {onReset && resetLabel && !isOff && (
        // Two fields have the same words on their buttons: the name says which field, too
        <Button id={`${id}-reset`} variant="ghost" size="icon-sm" aria-label={resetLabel} aria-labelledby={`${id}-reset ${id}`} title={resetLabel} onClick={onReset} data-testid={resetTestId}>
          <RotateCcw aria-hidden />
        </Button>
      )}
    </div>
  )
}

/** A file path in a sentence that opens (creating it if missing) when clicked. */
function RulesLink({ onOpen, testId, children }: { onOpen: () => void; testId: string; children?: React.ReactNode }) {
  const isOff = useSettingOff()
  if (isOff) return <span className="font-mono">{children}</span>
  return (
    <button type="button" onClick={onOpen} data-testid={testId}
      className="inline cursor-pointer p-0 font-mono text-accent underline underline-offset-2 hover:text-foreground">
      {children}
    </button>
  )
}

/** A text field saved when it loses focus (the Coding Agent saved on every change). */
function CommitField({ value, onCommit, multiline, rows, testId, ariaLabel, placeholder }: {
  value: string
  onCommit: (value: string) => void
  multiline?: boolean
  rows?: number
  testId?: string
  ariaLabel: string
  placeholder?: string
}) {
  const isOff = useSettingOff()
  const [draft, setDraft] = React.useState(value)
  // What was typed since stays when an earlier save comes back; what was saved stands as it was saved
  const shown = React.useRef(value)
  const sent = React.useRef(value)
  React.useEffect(() => {
    const settled = [shown.current, sent.current]
    shown.current = value
    setDraft(now => (settled.includes(now) ? value : now))
  }, [value])
  const commit = () => {
    if (draft === value) return
    sent.current = draft
    onCommit(draft)
  }
  return multiline ? (
    <Textarea value={draft} rows={rows} readOnly={isOff} aria-label={ariaLabel} placeholder={placeholder} data-testid={testId}
      onChange={event => setDraft(event.target.value)} onBlur={commit} className="min-h-0 text-label" />
  ) : (
    <Input value={draft} readOnly={isOff} aria-label={ariaLabel} placeholder={placeholder} data-testid={testId}
      onChange={event => setDraft(event.target.value)} onBlur={commit}
      enterKeyHint="done"
      onKeyDown={event => { if (event.key === 'Enter') (event.target as HTMLInputElement).blur() }} />
  )
}

interface NewModeForm {
  name: string
  slug: string
  source: CustomModeSource
  roleDefinition: string
  description: string
  whenToUse: string
  customInstructions: string
  groups: GroupEntry[]
}

export default function ModesSettingsPage() {
  const { t } = useTranslation()
  // Mode files open in the user's editor on the desktop, in the app's editor in the browser
  const { onOpenFileExternal, onOpenFile } = usePlatform()
  const openInEditor = (path: string) => openSettingsFile(path, onOpenFileExternal ?? onOpenFile)
  const { activeWorkspaceId, activeSessionWorkingDirectory, llmConnections, enabledSources } = useAppShellContext()
  const sessionId = useAtomValue(activeSessionIdAtom)
  const sessionMeta = useAtomValue(sessionMetaMapAtom)
  const session = sessionId ? sessionMeta.get(sessionId) : undefined
  const workingDirectory = activeSessionWorkingDirectory ?? session?.workingDirectory
  const workspaceId = activeWorkspaceId ?? undefined
  // A cloud workspace's runner keeps its own settings files to itself: only the folder's files open there
  const sharedWorkspace = useSharedWorkspace()
  const isOff = useSettingOff()
  const { listing, customModes, refresh } = useCustomModes(workspaceId, workingDirectory)

  const [selected, setSelected] = React.useState<string>(() => session?.modeSlug || 'code')
  const allModes = React.useMemo(() => getAllModes(customModes), [customModes])
  const modes = useListedModes(customModes)
  const current = allModes.find(mode => mode.slug === selected) ?? allModes.find(mode => mode.slug === 'code')!
  const slug = current.slug
  const savedMode = listing?.customModes.find(mode => mode.slug === slug)
  // A box that was ticked shows it at once, while it is saved, and the next one is ticked beside it
  const [ticked, setTicked] = React.useState<{ slug: string; change: Pick<Partial<ModeConfig>, 'groups' | 'allowedMcpServers'> } | null>(null)
  const customMode = savedMode && ticked?.slug === slug ? { ...savedMode, ...ticked.change } : savedMode
  const isCustom = !!customMode

  // Mode selector
  const [selectorOpen, setSelectorOpen] = React.useState(false)
  const [search, setSearch] = React.useState('')
  const filtered = searchItems(modes, search, mode => [mode.name, mode.slug])

  // Rename
  const [renaming, setRenaming] = React.useState(false)
  const [renameValue, setRenameValue] = React.useState('')
  const [renameError, setRenameError] = React.useState('')
  const [roleError, setRoleError] = React.useState('')
  const [toolsEditing, setToolsEditing] = React.useState(false)
  React.useEffect(() => { setRenaming(false); setRoleError(''); setToolsEditing(false) }, [current.slug])

  // Dialogs
  const [createOpen, setCreateOpen] = React.useState(false)
  const [creating, setCreating] = React.useState(false)
  const [form, setForm] = React.useState<NewModeForm | null>(null)
  const [formErrors, setFormErrors] = React.useState<ModeFieldErrors>({})
  const createForm = React.useRef<HTMLFormElement>(null)
  React.useEffect(() => { showFirstError(createForm.current) }, [formErrors])
  const [deleteTarget, setDeleteTarget] = React.useState<{ slug: string; name: string; rulesFolderPath?: string; agentFilePaths?: string[]; alsoGlobal?: true } | null>(null)
  const [importOpen, setImportOpen] = React.useState(false)
  const [importLevel, setImportLevel] = React.useState<CustomModeSource>('project')
  const [importing, setImporting] = React.useState(false)
  const [exporting, setExporting] = React.useState(false)
  const [preview, setPreview] = React.useState<{ title: string; text: string } | null>(null)

  // API Configuration (profile per mode, MSH-04)
  const [modeProfiles, setModeProfiles] = React.useState<Record<string, string>>({})
  const readModeProfiles = React.useCallback(() => {
    if (!workspaceId) return
    window.electronAPI.getWorkspaceSettings(workspaceId).then(ws => setModeProfiles(normalizeModeProfiles(ws?.modeProfiles))).catch(console.error)
  }, [workspaceId])
  React.useEffect(readModeProfiles, [readModeProfiles])
  useSettingsOfOthers(workspaceId, readModeProfiles)

  // Saves go one after the other, and each changes what the one before has left: on a slow line a second one would else be made from a listing without the first
  const newest = React.useRef(listing)
  React.useEffect(() => { newest.current = listing }, [listing])
  const lastSave = React.useRef<Promise<unknown>>(Promise.resolve())
  const changed = React.useCallback(async () => {
    newest.current = await refresh() ?? newest.current
    notifyModesChanged()
  }, [refresh])

  const run = React.useCallback(async (action: () => Promise<unknown>, failKey = 'prompts.toast.saveFailed'): Promise<boolean> => {
    try {
      await action()
      await changed()
      return true
    } catch (error) {
      toast.error(t(failKey, { error: errorText(error) }))
      return false
    }
  }, [changed, t])

  const inTurn = (action: () => Promise<unknown>): Promise<boolean> => {
    const saved = lastSave.current.then(() => run(action))
    lastSave.current = saved
    return saved
  }
  const saveCustom = (slug: string, change: Partial<ModeConfig>) => inTurn(async () => {
    const mode = newest.current?.customModes.find(one => one.slug === slug)
    if (mode) await window.electronAPI.saveCustomMode(workspaceId!, workingDirectory, slug, { ...mode, ...change })
  })
  const tick = async (change: NonNullable<typeof ticked>['change']) => {
    const next = { slug, change: { ...(ticked?.slug === slug ? ticked.change : {}), ...change } }
    setTicked(next)
    await saveCustom(slug, change)
    setTicked(now => (now === next ? null : now))
  }

  // A text of the selected mode: custom modes are rewritten in their file, built-in ones stored as changes
  const saveField = (field: ModePromptField, value: string) => {
    if (customMode) {
      if (field === 'roleDefinition' && !value.trim()) {
        setRoleError(t('prompts.roleDefinition.required'))
        return
      }
      setRoleError('')
      void saveCustom(slug, { [field]: field === 'customInstructions' ? value : (value.trim() || undefined) })
    } else {
      void inTurn(() => window.electronAPI.saveModePrompt(slug, { ...newest.current?.modePrompts[slug], [field]: value.trim() || undefined }))
    }
  }
  const resetField = (field: ModePromptField) => {
    void inTurn(() => window.electronAPI.resetModePromptField(slug, field))
  }

  const startRename = () => {
    if (!customMode) return
    setRenameValue(customMode.name)
    setRenameError('')
    setRenaming(true)
  }
  const nameSince = useUnchangedSince(renameValue)
  const saveRename = async () => {
    const name = renameValue.trim()
    if (!customMode || !name) return setRenaming(false)
    if (modeNamedLike(allModes, name, customMode.slug)) {
      setRenameError(t('prompts.modes.nameTaken', { name }))
      return
    }
    const { name: limit } = modeLengthErrors({ slug: customMode.slug, name })
    if (limit && name !== customMode.name) return setRenameError(t('prompts.modes.tooLong', { max: limit }))
    const isNameOfThen = nameSince()
    if (await saveCustom(slug, { name }) && isNameOfThen()) setRenaming(false)
  }

  const openCreate = () => {
    const { name, slug } = freshModeName(allModes)
    setForm({ name, slug, source: 'global', roleDefinition: '', description: '', whenToUse: '', customInstructions: '', groups: [...EDITABLE_TOOL_GROUPS] })
    setFormErrors({})
    setCreating(false)
    setCreateOpen(true)
  }
  const sameOpening = useSameOpening(createOpen)
  const createMode = async () => {
    if (!form || creating) return
    const mode: ModeConfig = {
      slug: form.slug,
      name: form.name.trim(),
      roleDefinition: form.roleDefinition.trim(),
      description: form.description.trim() || undefined,
      whenToUse: form.whenToUse.trim() || undefined,
      customInstructions: form.customInstructions.trim() || undefined,
      groups: form.groups,
      source: form.source,
    }
    const errors = modeSchemaErrors(mode)
    const slugOwner = allModes.find(other => other.slug === mode.slug)
    if (slugOwner && !errors.slug) errors.slug = t('prompts.createModeDialog.slug.taken', { slug: mode.slug, name: slugOwner.name })
    if (modeNamedLike(allModes, mode.name) && !errors.name) errors.name = t('prompts.modes.nameTaken', { name: mode.name })
    const tooLong = modeLengthErrors(mode)
    if (tooLong.slug) errors.slug = t('prompts.modes.tooLong', { max: tooLong.slug })
    if (tooLong.name) errors.name = t('prompts.modes.tooLong', { max: tooLong.name })
    setFormErrors(errors)
    if (Object.keys(errors).length > 0) return
    const isThisOne = sameOpening()
    setCreating(true)
    const ok = await run(() => window.electronAPI.saveCustomMode(workspaceId!, workingDirectory, mode.slug, mode, { isNew: true }))
    if (!isThisOne()) return
    setCreating(false)
    if (ok) {
      setSelected(mode.slug)
      setCreateOpen(false)
    }
  }

  const askDelete = async () => {
    if (!customMode) return
    try {
      const check = await window.electronAPI.checkDeleteCustomMode(workspaceId!, workingDirectory, customMode.slug)
      setDeleteTarget({ slug: customMode.slug, name: customMode.name, rulesFolderPath: check.rulesFolderPath, agentFilePaths: check.agentFilePaths, alsoGlobal: check.alsoGlobal })
    } catch (error) {
      toast.error(t('prompts.toast.deleteFailed', { error: errorText(error) }))
    }
  }
  const confirmDelete = async () => {
    if (!deleteTarget) return
    const target = deleteTarget
    setDeleteTarget(null)
    if (await run(() => window.electronAPI.deleteCustomMode(workspaceId!, workingDirectory, target.slug), 'prompts.toast.deleteFailed')) setSelected('code')
  }

  const exportCurrent = async () => {
    setExporting(true)
    try {
      const result = await window.electronAPI.exportMode(workspaceId!, workingDirectory, current.slug)
      if (!result.ok || !result.yaml) throw new Error(result.error ?? 'Export failed')
      const saved = await window.electronAPI.saveTextFile({
        title: t('prompts.exportMode.title'),
        defaultFileName: result.fileName ?? `${current.slug}-export.yaml`,
        content: result.yaml,
        filters: [{ name: 'YAML', extensions: ['yaml', 'yml'] }],
      })
      if (saved) toast.success(t('prompts.exportMode.exported', { path: saved.filePath }))
    } catch (error) {
      toast.error(t('prompts.exportMode.failed', { error: errorText(error) }))
    } finally {
      setExporting(false)
    }
  }

  const runImport = async () => {
    setImporting(true)
    try {
      const result = await window.electronAPI.importModes(workspaceId!, workingDirectory, importLevel)
      if (result.canceled) return
      if (!result.ok) throw new Error(result.error ?? 'Import failed')
      setImportOpen(false)
      const next = await refresh()
      notifyModesChanged()
      const imported = result.slug ? getAllModes(next?.customModes ?? []).find(mode => mode.slug === result.slug) : undefined
      if (result.slug) setSelected(result.slug)
      toast.success(t('prompts.importMode.imported', { name: imported?.name ?? result.slug }))
    } catch (error) {
      toast.error(t('prompts.importMode.failed', { error: errorText(error) }))
    } finally {
      setImporting(false)
    }
  }

  const openConfig = async (source: CustomModeSource) => {
    try {
      const path = await window.electronAPI.openModesConfig(workspaceId!, workingDirectory, source)
      openInEditor(path)
    } catch (error) {
      toast.error(errorText(error))
    }
  }

  // The links under the custom instructions: open the rules file, created empty when missing
  const openRulesFile = async (modeSlug: string | null, scope: CustomModeSource) => {
    try {
      const path = await window.electronAPI.openModeRulesFile(workspaceId!, workingDirectory, modeSlug, scope)
      openInEditor(path)
    } catch (error) {
      toast.error(errorText(error))
    }
  }

  const showSystemPrompt = async (copy: boolean) => {
    try {
      const text = await window.electronAPI.getModeSystemPrompt(workspaceId!, workingDirectory, current.slug)
      if (copy) {
        await navigator.clipboard.writeText(text)
        toast.success(t('prompts.systemPrompt.copied'))
      } else {
        setPreview({ title: t('prompts.systemPrompt.title', { modeName: current.name }), text })
      }
    } catch (error) {
      toast.error(errorText(error))
    }
  }

  const setProfile = async (connection: string) => {
    if (!workspaceId) return
    const next = { ...modeProfiles }
    if (connection) next[current.slug] = connection
    else delete next[current.slug]
    setModeProfiles(next)
    try {
      await window.electronAPI.updateWorkspaceSetting(workspaceId, 'modeProfiles', next)
      window.dispatchEvent(new CustomEvent(WORKSPACE_SETTINGS_CHANGED_EVENT, { detail: { workspaceId } }))
    } catch (error) {
      toast.error(t('prompts.toast.saveFailed', { error: errorText(error) }))
    }
  }

  const toggleGroup = (group: ToolGroup, checked: boolean) => {
    if (!customMode) return
    const has = customMode.groups.some(entry => getGroupName(entry) === group)
    if (checked === has) return
    const groups = checked ? [...customMode.groups, group] : customMode.groups.filter(entry => getGroupName(entry) !== group)
    void tick({ groups })
  }

  const groupLabel = (group: ToolGroup) => t(`prompts.tools.toolNames.${group}`)
  const toolsSummary = current.groups.length === 0
    ? t('prompts.tools.noTools')
    : current.groups.filter(entry => getGroupName(entry) !== 'modes').map(entry => {
      const name = groupLabel(getGroupName(entry))
      return Array.isArray(entry) && entry[1]?.fileRegex ? `${name} (${entry[1].description || `/${entry[1].fileRegex}/`})` : name
    }).join(', ')
  const editGroup = current.groups.find(entry => Array.isArray(entry) && entry[0] === 'edit' && entry[1]?.fileRegex)
  const mcpSources = (enabledSources ?? []).filter(source => source.config.type === 'mcp')
  const hasMcp = customMode?.groups.some(entry => getGroupName(entry) === 'mcp') ?? false
  // Servers the mode is limited to that are not connected here (Coding Agent McpServerChecklist)
  const missingMcpServers = (customMode?.allowedMcpServers ?? []).filter(server => !mcpSources.some(source => source.config.slug === server))

  const sourceBadge = customMode ? t(customMode.source === 'project' ? 'prompts.modes.badge.folder' : 'prompts.modes.badge.global') : t('prompts.modes.badge.builtIn')
  // Where a custom mode is defined (MSH-06): an agent file or another tool's modes file
  const definition = customMode ? listing?.definitions?.[customMode.slug] : undefined

  return (
    <SettingsPage
      title={t('prompts.modes.title')}
      description={t('prompts.modes.modeDescription')}
      actions={<HeaderMenu route={routes.view.settings('modes')} />}
    >
      {listing && !listing.folderTrusted && (
        <p className="m-0 rounded-[8px] border border-info/30 bg-info/5 px-3 py-2 text-label-sm text-info" data-testid="modes-folder-untrusted">
          {t('prompts.modes.folderUntrusted')}
        </p>
      )}
      {listing?.errors.map(error => (
        <p key={error} className="m-0 rounded-[8px] border border-destructive/30 bg-destructive/5 px-3 py-2 text-label-sm text-destructive" role="alert">
          {t('prompts.modes.loadError', { error })}
        </p>
      ))}
      {/* Mode files read with a problem (MSH-06): an unknown key, a skipped mode, a model ignored in an untrusted folder */}
      {(listing?.warnings ?? []).map(warning => (
        <p key={warning} className="m-0 rounded-[8px] border border-info/30 bg-info/5 px-3 py-2 text-label-sm text-info [overflow-wrap:anywhere]" data-testid="modes-warning">
          {warning}
        </p>
      ))}

      <SettingsSection
        title={t('prompts.modes.modeLabel')}
        action={!isOff && (
          <div className="flex items-center gap-1">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label={t('prompts.modes.editModesConfig')} title={t('prompts.modes.editModesConfig')} disabled={!workspaceId} data-testid="edit-modes-config-button">
                  <FileJson aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              {/* Above the settings dialog (z-modal) */}
              <StyledDropdownMenuContent align="end" className="z-floating-menu">
                {!sharedWorkspace && (
                  <StyledDropdownMenuItem onClick={() => void openConfig('global')} data-testid="edit-global-modes">
                    <span className="flex-1">{t('prompts.modes.editGlobalModes')}</span>
                  </StyledDropdownMenuItem>
                )}
                <StyledDropdownMenuItem onClick={() => void openConfig('project')} data-testid="edit-folder-modes">
                  <span className="flex-1">{t('prompts.modes.editFolderModes')}</span>
                </StyledDropdownMenuItem>
              </StyledDropdownMenuContent>
            </DropdownMenu>
            <Button variant="ghost" size="icon-sm" aria-label={t('prompts.modes.importMode')} title={t('prompts.modes.importMode')}
              disabled={importing || !workspaceId} onClick={() => { setImportLevel('project'); setImportOpen(true) }} data-testid="import-mode-toolbar-button">
              <Download aria-hidden />
            </Button>
          </div>
        )}
      >
        <div className="flex items-start gap-1.5" data-testid="modes-selector-row">
          {renaming ? (
            <>
              <div className="flex grow flex-col">
                <Input autoFocus value={renameValue} placeholder={t('prompts.createModeDialog.name.placeholder')} data-testid="mode-rename-input"
                  aria-label={t('prompts.modes.renameMode')}
                  onChange={event => { setRenameValue(event.target.value); setRenameError('') }}
                  enterKeyHint="done"
                  onKeyDown={event => {
                    if (event.key === 'Enter') { event.preventDefault(); if (renameValue.trim()) void saveRename() }
                    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setRenaming(false) }
                  }} />
                {renameError && <div className="mt-1 text-caption text-destructive" role="alert" data-testid="mode-rename-error">{renameError}</div>}
              </div>
              <Button variant="ghost" size="icon" aria-label={t('prompts.modes.save')} title={t('prompts.modes.save')} disabled={!renameValue.trim()} onClick={() => void saveRename()} data-testid="save-mode-rename-button"><Check aria-hidden /></Button>
              <Button variant="ghost" size="icon" aria-label={t('prompts.modes.cancel')} title={t('prompts.modes.cancel')} onClick={() => setRenaming(false)} data-testid="cancel-mode-rename-button"><X aria-hidden /></Button>
            </>
          ) : (
            <>
              <Popover open={selectorOpen} onOpenChange={(open) => { setSelectorOpen(open); if (!open) setSearch('') }}>
                {/* A combobox is not named by its text: "Mode: Code (Built-in)" */}
                <PopoverTrigger asChild>
                  <Button variant="secondary" role="combobox" aria-expanded={selectorOpen} aria-label={`${t('prompts.modes.modeLabel')}: ${current.name} (${sourceBadge})`} className="min-w-0 shrink grow justify-between" data-testid="mode-select-trigger">
                    <span className="truncate" translate="no">{current.name}</span>
                    <span className="flex items-center gap-2">
                      <span className="text-caption text-tertiary">{sourceBadge}</span>
                      <ChevronDown className="opacity-50" aria-hidden />
                    </span>
                  </Button>
                </PopoverTrigger>
                {/* Above the settings dialog (z-modal) */}
                <PopoverContent align="start" className="z-floating-menu w-[var(--radix-popover-trigger-width)] p-0">
                  <div className="border-b border-border/50 p-2">
                    <Input autoFocus value={search} onChange={event => setSearch(event.target.value)} placeholder={t('prompts.modes.selectMode')} data-testid="mode-search-input"
                      enterKeyHint="done"
                      onKeyDown={event => { if (event.key === 'Enter' && filtered[0]) { setSelected(filtered[0].slug); setSelectorOpen(false); setSearch('') } }} />
                  </div>
                  <div className="max-h-72 overflow-y-auto p-1" role="listbox" aria-label={t('prompts.modes.modeLabel')}>
                    {filtered.length === 0 && <div className="px-2 py-2 text-label-sm text-tertiary">{t('prompts.modes.noMatchFound')}</div>}
                    {filtered.map(mode => (
                      <button key={mode.slug} type="button" role="option" aria-selected={mode.slug === current.slug} data-testid={`mode-option-${mode.slug}`}
                        className={cn('flex w-full items-center justify-between gap-2 rounded-[6px] px-2 py-1.5 text-left text-label hover:bg-foreground/5', mode.slug === current.slug && 'bg-foreground/5')}
                        onClick={() => { setSelected(mode.slug); setSelectorOpen(false); setSearch('') }}>
                        <span className="min-w-0 flex-[2] truncate" translate="no">{mode.name}</span>
                        <span className="min-w-0 flex-1 truncate text-right text-caption text-tertiary">{mode.slug}</span>
                      </button>
                    ))}
                  </div>
                </PopoverContent>
              </Popover>
              {!isOff && <Button variant="ghost" size="icon" aria-label={t('prompts.modes.createNewMode')} title={t('prompts.modes.createNewMode')} onClick={openCreate} disabled={!workspaceId} data-testid="add-mode-button"><Plus aria-hidden /></Button>}
              {!isOff && <Button variant="ghost" size="icon" aria-label={t('prompts.modes.renameMode')} title={t('prompts.modes.renameMode')} onClick={startRename} disabled={!isCustom} data-testid="rename-mode-button"><Pencil aria-hidden /></Button>}
              {!isOff && <Button variant="ghost" size="icon" aria-label={t('prompts.createModeDialog.deleteMode')} title={t('prompts.createModeDialog.deleteMode')} onClick={() => void askDelete()} disabled={!isCustom} data-testid="delete-mode-button"><Trash2 aria-hidden /></Button>}
              <Button variant="ghost" size="icon" aria-label={t('prompts.exportMode.title')} title={t('prompts.exportMode.title')} onClick={() => void exportCurrent()} disabled={exporting || !workspaceId} data-testid="export-mode-toolbar-button"><Upload aria-hidden /></Button>
            </>
          )}
        </div>
        {listing && <p className="m-0 mt-1.5 truncate text-caption text-tertiary" title={listing.folderModesPath}>{t('prompts.modes.folder', { path: listing.folderModesPath })}</p>}
        {definition && (definition.kind === 'agent' || definition.kind === 'foreign') && (
          <p className="m-0 mt-1 text-caption text-tertiary [overflow-wrap:anywhere]" title={definition.file} data-testid="mode-defined-in" data-kind={definition.kind}>
            {t(definition.kind === 'foreign' ? 'prompts.modes.definedInForeign' : customMode?.source === 'project' ? 'prompts.modes.definedInAgentFile' : 'prompts.modes.definedInGlobalAgentFile', { path: definition.file })}
          </p>
        )}
      </SettingsSection>

      {/* Fields of their own for each mode: what somebody types in one never stands in the next */}
      <div key={slug} className="space-y-5" data-testid="mode-fields" data-mode={slug}>
        <div>
          <FieldHeader title={t('prompts.apiConfiguration.title')} />
          <p className="m-0 mb-2 text-label-sm text-secondary">{t('prompts.apiConfiguration.select')}</p>
          <select className="h-8 w-full rounded-[6px] border border-[color:var(--border-control)] bg-background px-2 text-label" value={modeProfiles[slug] ?? ''}
            disabled={isOff} aria-label={t('prompts.apiConfiguration.title')} onChange={event => void setProfile(event.target.value)} data-testid="mode-api-configuration">
            <option value="">{t('prompts.apiConfiguration.notSet')}</option>
            {llmConnections.map(connection => <option key={connection.slug} value={connection.slug}>{connection.name}</option>)}
          </select>
        </div>

        <div>
          <FieldHeader title={t('prompts.roleDefinition.title')} resetLabel={t('prompts.roleDefinition.resetToDefault')} onReset={isCustom ? undefined : () => resetField('roleDefinition')} resetTestId="role-definition-reset" />
          <p className="m-0 mb-2 text-label-sm text-secondary">{t('prompts.roleDefinition.description')}</p>
          <CommitField multiline rows={5} value={current.roleDefinition} onCommit={value => saveField('roleDefinition', value)} testId={`${slug}-prompt-textarea`} ariaLabel={t('prompts.roleDefinition.title')} />
          {roleError && <div className="mt-1 text-caption text-destructive" role="alert" data-testid="role-definition-error">{roleError}</div>}
        </div>

        <div>
          <FieldHeader title={t('prompts.description.title')} resetLabel={t('prompts.description.resetToDefault')} onReset={isCustom ? undefined : () => resetField('description')} resetTestId="description-reset" />
          <p className="m-0 mb-2 text-label-sm text-secondary">{t('prompts.description.description')}</p>
          <CommitField value={current.description ?? ''} onCommit={value => saveField('description', value)} testId={`${slug}-description-textfield`} ariaLabel={t('prompts.description.title')} />
        </div>

        <div>
          <FieldHeader title={t('prompts.whenToUse.title')} resetLabel={t('prompts.whenToUse.resetToDefault')} onReset={isCustom ? undefined : () => resetField('whenToUse')} resetTestId="when-to-use-reset" />
          <p className="m-0 mb-2 text-label-sm text-secondary">{t('prompts.whenToUse.description')}</p>
          <CommitField multiline rows={4} value={current.whenToUse ?? ''} onCommit={value => saveField('whenToUse', value)} testId={`${slug}-when-to-use-textarea`} ariaLabel={t('prompts.whenToUse.title')} />
        </div>

        <div data-testid="mode-tools">
          <div className="mb-1 flex items-center justify-between">
            <div className="text-label font-semibold">{t('prompts.tools.title')}</div>
            {isCustom && !isOff && (
              <Button variant="ghost" size="icon-sm" aria-label={toolsEditing ? t('prompts.tools.doneEditing') : t('prompts.tools.editTools')} title={toolsEditing ? t('prompts.tools.doneEditing') : t('prompts.tools.editTools')}
                onClick={() => setToolsEditing(!toolsEditing)} data-testid="edit-tools-button">
                {toolsEditing ? <Check aria-hidden /> : <Pencil aria-hidden />}
              </Button>
            )}
          </div>
          {!isCustom && <p className="m-0 mb-2 text-label-sm text-secondary">{t('prompts.tools.builtInModesText')}</p>}
          {toolsEditing && customMode ? (
            <>
              <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))' }}>
                {EDITABLE_TOOL_GROUPS.map(group => (
                  <label key={group} className="flex items-start gap-2 text-label" data-testid={`tool-group-${group}`}>
                    <input type="checkbox" className="mt-0.5" checked={customMode.groups.some(entry => getGroupName(entry) === group)} onChange={event => toggleGroup(group, event.target.checked)} />
                    <span>
                      {groupLabel(group)}
                      {group === 'edit' && (
                        <span className="mt-0.5 block text-caption text-tertiary">
                          {t('prompts.tools.allowedFiles')} {Array.isArray(editGroup) ? (editGroup[1].description || `/${editGroup[1].fileRegex}/`) : t('prompts.allFiles')}
                        </span>
                      )}
                    </span>
                  </label>
                ))}
              </div>
              {hasMcp && (
                <div className="mt-3 rounded-[8px] border border-border/60 p-3" data-testid="mcp-server-restriction">
                  <label className="flex items-center gap-2 text-label">
                    <input type="checkbox" checked={customMode.allowedMcpServers !== undefined}
                      onChange={event => void tick({ allowedMcpServers: event.target.checked ? [] : undefined })} />
                    {t('prompts.tools.restrictMcpServers')}
                  </label>
                  {customMode.allowedMcpServers !== undefined && (
                    <div className="mt-2 flex flex-col gap-1 pl-6">
                      {mcpSources.length === 0 && <span className="text-label-sm text-tertiary">{t('prompts.tools.noMcpServers')}</span>}
                      {mcpSources.map(source => (
                        <label key={source.config.slug} className="flex items-center gap-2 text-label-sm">
                          <input type="checkbox" checked={customMode.allowedMcpServers!.includes(source.config.slug)}
                            onChange={event => {
                              const list = customMode.allowedMcpServers ?? []
                              void tick({ allowedMcpServers: event.target.checked ? [...list, source.config.slug] : list.filter(s => s !== source.config.slug) })
                            }} />
                          {source.config.name}
                        </label>
                      ))}
                      {missingMcpServers.map(server => (
                        <div key={server} className="flex items-center gap-1 text-label-sm text-destructive" data-testid="mcp-server-not-connected">
                          <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
                          {t('prompts.tools.mcpServerNotConnected', { name: server })}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <p className="m-0 text-label leading-relaxed" data-testid="mode-tools-summary">{toolsSummary}</p>
          )}
        </div>

        <div>
          <FieldHeader title={t('prompts.customInstructions.title')} resetLabel={t('prompts.customInstructions.resetToDefault')} onReset={isCustom ? undefined : () => resetField('customInstructions')} resetTestId="custom-instructions-reset" />
          <p className="m-0 mb-2 text-label-sm text-secondary">{t('prompts.customInstructions.description', { modeName: current.name })}</p>
          <CommitField multiline rows={10} value={current.customInstructions ?? ''} onCommit={value => saveField('customInstructions', value)} testId={`${slug}-custom-instructions-textarea`} ariaLabel={t('prompts.customInstructions.title')} />
          <p className="m-0 mt-1.5 text-caption text-tertiary" data-testid="mode-rules-hint">
            <TypedTextTrans
              i18nKey="prompts.customInstructions.loadFromFile"
              values={{ mode: current.name, slug }}
              components={{
                span: <RulesLink testId="mode-rules-folder-link" onOpen={() => void openRulesFile(slug, 'project')} />,
                0: sharedWorkspace ? <span className="font-mono" /> : <RulesLink testId="mode-rules-global-link" onOpen={() => void openRulesFile(slug, 'global')} />,
              }}
            />
          </p>
        </div>

        <div className="flex gap-2">
          <Button onClick={() => void showSystemPrompt(false)} disabled={!workspaceId} data-testid="preview-prompt-button">{t('prompts.systemPrompt.preview')}</Button>
          <Button variant="ghost" size="icon" aria-label={t('prompts.systemPrompt.copy')} title={t('prompts.systemPrompt.copy')} onClick={() => void showSystemPrompt(true)} disabled={!workspaceId} data-testid="copy-prompt-button"><Copy aria-hidden /></Button>
        </div>
      </div>

      <SettingsSection title={t('prompts.globalCustomInstructions.title')} description={t('prompts.globalCustomInstructions.description')}>
        <CommitField multiline rows={4} value={listing?.customInstructions ?? ''} ariaLabel={t('prompts.globalCustomInstructions.title')} testId="global-custom-instructions-textarea"
          onCommit={value => void inTurn(() => window.electronAPI.setGlobalModeInstructions(value))} />
        <p className="m-0 mt-1.5 text-caption text-tertiary" data-testid="global-rules-hint">
          <Trans
            i18nKey="prompts.globalCustomInstructions.loadFromFile"
            components={{
              span: <RulesLink testId="global-rules-folder-link" onOpen={() => void openRulesFile(null, 'project')} />,
              0: sharedWorkspace ? <span className="font-mono" /> : <RulesLink testId="global-rules-global-link" onOpen={() => void openRulesFile(null, 'global')} />,
            }}
          />
        </p>
      </SettingsSection>

      <SpecWorkflowSettings />

      {/* Create New Mode */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-[560px]" data-testid="create-mode-dialog">
          <DialogHeader>
            <DialogTitle>{t('prompts.createModeDialog.title')}</DialogTitle>
          </DialogHeader>
          {form && (
            <form ref={createForm} className="flex flex-col gap-4" onSubmit={event => { event.preventDefault(); event.stopPropagation(); void createMode() }}>
              <SavingFields saving={creating} className="contents">
              <div>
                <label className="mb-1 block text-label font-semibold" htmlFor="new-mode-name">{t('prompts.createModeDialog.name.label')}</label>
                <Input id="new-mode-name" value={form.name} placeholder={t('prompts.createModeDialog.name.placeholder')}
                  onChange={event => setForm({ ...form, name: event.target.value, slug: generateModeSlug(event.target.value) })} />
                {formErrors.name && <div className="mt-1 text-caption text-destructive" role="alert" data-testid="create-mode-name-error">{formErrors.name}</div>}
              </div>
              <div>
                <label className="mb-1 block text-label font-semibold" htmlFor="new-mode-slug">{t('prompts.createModeDialog.slug.label')}</label>
                <Input id="new-mode-slug" value={form.slug} onChange={event => setForm({ ...form, slug: event.target.value })} />
                <p className="m-0 mt-1 text-caption text-tertiary">{t('prompts.createModeDialog.slug.description')}</p>
                {formErrors.slug && <div className="mt-1 text-caption text-destructive" role="alert" data-testid="create-mode-slug-error">{formErrors.slug}</div>}
              </div>
              <fieldset>
                <legend className="mb-1 text-label font-semibold">{t('prompts.createModeDialog.saveLocation.label')}</legend>
                <p className="m-0 mb-2 text-caption text-tertiary">{t('prompts.createModeDialog.saveLocation.description')}</p>
                {(['global', 'project'] as const).map(source => (
                  <label key={source} className="mb-1.5 flex items-start gap-2 text-label">
                    <input type="radio" name="new-mode-source" className="mt-1" checked={form.source === source} onChange={() => setForm({ ...form, source })} data-testid={`create-mode-source-${source}`} />
                    <span>
                      {t(source === 'global' ? 'prompts.createModeDialog.saveLocation.global.label' : 'prompts.createModeDialog.saveLocation.folder.label')}
                      <span className="block text-caption text-tertiary">{t(source === 'global' ? 'prompts.createModeDialog.saveLocation.global.description' : 'prompts.createModeDialog.saveLocation.folder.description')}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
              <div>
                <label className="mb-1 block text-label font-semibold" htmlFor="new-mode-role">{t('prompts.createModeDialog.roleDefinition.label')}</label>
                <p className="m-0 mb-1 text-caption text-tertiary">{t('prompts.createModeDialog.roleDefinition.description')}</p>
                <Textarea id="new-mode-role" rows={4} value={form.roleDefinition} onChange={event => setForm({ ...form, roleDefinition: event.target.value })} />
                {formErrors.roleDefinition && <div className="mt-1 text-caption text-destructive" role="alert" data-testid="create-mode-role-error">{formErrors.roleDefinition}</div>}
              </div>
              <div>
                <label className="mb-1 block text-label font-semibold" htmlFor="new-mode-description">{t('prompts.createModeDialog.description.label')}</label>
                <p className="m-0 mb-1 text-caption text-tertiary">{t('prompts.createModeDialog.description.description')}</p>
                <Input id="new-mode-description" value={form.description} onChange={event => setForm({ ...form, description: event.target.value })} />
              </div>
              <div>
                <label className="mb-1 block text-label font-semibold" htmlFor="new-mode-when">{t('prompts.createModeDialog.whenToUse.label')}</label>
                <p className="m-0 mb-1 text-caption text-tertiary">{t('prompts.createModeDialog.whenToUse.description')}</p>
                <Textarea id="new-mode-when" rows={3} value={form.whenToUse} onChange={event => setForm({ ...form, whenToUse: event.target.value })} />
              </div>
              <fieldset>
                <legend className="mb-1 text-label font-semibold">{t('prompts.createModeDialog.tools.label')}</legend>
                <p className="m-0 mb-2 text-caption text-tertiary">{t('prompts.createModeDialog.tools.description')}</p>
                <div className="grid grid-cols-2 gap-2">
                  {EDITABLE_TOOL_GROUPS.map(group => (
                    <label key={group} className="flex items-center gap-2 text-label">
                      <input type="checkbox" checked={form.groups.some(entry => getGroupName(entry) === group)}
                        onChange={event => setForm({ ...form, groups: event.target.checked ? [...form.groups, group] : form.groups.filter(entry => getGroupName(entry) !== group) })} />
                      {groupLabel(group)}
                    </label>
                  ))}
                </div>
                {formErrors.groups && <div className="mt-1 text-caption text-destructive" role="alert">{formErrors.groups}</div>}
              </fieldset>
              <div>
                <label className="mb-1 block text-label font-semibold" htmlFor="new-mode-instructions">{t('prompts.createModeDialog.customInstructions.label')}</label>
                <p className="m-0 mb-1 text-caption text-tertiary">{t('prompts.createModeDialog.customInstructions.description')}</p>
                <Textarea id="new-mode-instructions" rows={4} value={form.customInstructions} onChange={event => setForm({ ...form, customInstructions: event.target.value })} />
              </div>
              </SavingFields>
              <DialogFooter>
                <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)}>{t('prompts.createModeDialog.buttons.cancel')}</Button>
                <Button type="submit" disabled={creating} data-testid="create-mode-submit">{t('prompts.createModeDialog.buttons.create')}</Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* Delete Mode: asks first */}
      <Dialog open={!!deleteTarget} onOpenChange={open => { if (!open) setDeleteTarget(null) }}>
        <DialogContent className="sm:max-w-[440px]" data-testid="delete-mode-dialog">
          <DialogHeader>
            <DialogTitle>{t('prompts.deleteMode.title')}</DialogTitle>
            <DialogDescription className="[overflow-wrap:anywhere]">
              {deleteTarget && t('prompts.deleteMode.message', { modeName: deleteTarget.name })}
              {deleteTarget?.alsoGlobal && <span className="mt-2 block" data-testid="delete-mode-also-global">{t('prompts.deleteMode.alsoGlobal')}</span>}
              {deleteTarget?.rulesFolderPath && <span className="mt-2 block">{t('prompts.deleteMode.rulesFolder', { folderPath: deleteTarget.rulesFolderPath })}</span>}
              {deleteTarget?.agentFilePaths?.map(filePath => (
                <span key={filePath} className="mt-2 block [overflow-wrap:anywhere]" data-testid="delete-mode-agent-file">{t('prompts.deleteMode.agentFile', { filePath })}</span>
              ))}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeleteTarget(null)}>{t('prompts.deleteMode.cancel')}</Button>
            <Button variant="destructive" onClick={() => void confirmDelete()} data-testid="delete-mode-confirm">{t('prompts.deleteMode.confirm')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Import Mode: Global or Folder level */}
      <Dialog open={importOpen} onOpenChange={open => { if (!importing) setImportOpen(open) }}>
        <DialogContent className="sm:max-w-[480px]" data-testid="import-mode-dialog">
          <DialogHeader>
            <DialogTitle>{t('prompts.modes.importMode')}</DialogTitle>
            <DialogDescription>{t('prompts.importMode.selectLevel')}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            {(['project', 'global'] as const).map(level => (
              <label key={level} className="flex items-start gap-2 text-label">
                <input type="radio" name="import-level" className="mt-1" checked={importLevel === level} onChange={() => setImportLevel(level)} data-testid={`import-level-${level}`} />
                <span>
                  {t(level === 'global' ? 'prompts.importMode.global.label' : 'prompts.importMode.folder.label')}
                  <span className="block text-caption text-tertiary">{t(level === 'global' ? 'prompts.importMode.global.description' : 'prompts.importMode.folder.description')}</span>
                </span>
              </label>
            ))}
          </div>
          <DialogFooter>
            <Button variant="ghost" disabled={importing} onClick={() => setImportOpen(false)}>{t('prompts.createModeDialog.buttons.cancel')}</Button>
            <Button disabled={importing} onClick={() => void runImport()} data-testid="import-mode-confirm">{importing ? t('prompts.importMode.importing') : t('prompts.importMode.import')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Preview System Prompt */}
      <Dialog open={!!preview} onOpenChange={open => { if (!open) setPreview(null) }}>
        <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-[760px]" data-testid="system-prompt-dialog">
          <DialogHeader>
            <DialogTitle>{preview?.title}</DialogTitle>
          </DialogHeader>
          <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words rounded-[8px] bg-foreground/[0.03] p-3 font-mono text-caption" data-testid="system-prompt-text">{preview?.text}</pre>
          <DialogFooter>
            <Button variant="ghost" onClick={() => { if (preview) void navigator.clipboard.writeText(preview.text).then(() => toast.success(t('prompts.systemPrompt.copied'))) }}>
              <Copy aria-hidden />{t('prompts.systemPrompt.copy')}
            </Button>
            <Button onClick={() => setPreview(null)}>{t('prompts.createModeDialog.close')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsPage>
  )
}
