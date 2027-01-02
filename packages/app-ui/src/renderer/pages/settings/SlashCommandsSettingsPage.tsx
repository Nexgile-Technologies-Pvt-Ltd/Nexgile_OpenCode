/**
 * SlashCommandsSettingsPage (MSH-11, #117): Settings → Slash Commands, the Coding Agent's
 * `SlashCommandsSettings.tsx` and `CreateSlashCommandDialog.tsx` with the same labels.
 *
 * - "Enable model-initiated slash commands" (the reference's RUN_SLASH_COMMAND switch).
 * - Add Slash Command: name, location, and the front matter the file starts with (description,
 *   argument hint, mode). Names `/name` would never reach are refused with the reason.
 * - Folder Commands, Global Commands and the built-in ones. Each file row has Edit (opens the
 *   file) and Delete (asks first); a file that is not used says why; another tool's file
 *   carries its tool's badge and is never deleted from here.
 *
 * Platform translation: the VS Code "workspace" is this chat's working folder ("Folder", NAM-05),
 * whose `.nexgile/commands/` holds its commands. Global commands live in `~/.nexgile-opencode/commands/`.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAtomValue } from 'jotai'
import { Eye, Folder, Globe, Pencil, Plus, Trash2, Wrench } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nexgile/ui'
import { afterComposing } from '@nexgile/ui/after-composing'
import { EDITOR_COMMAND_IDS } from '@nexgile/shared/slash-commands/editor-commands'
import { PROMPT_COMMAND_IDS } from '@nexgile/shared/slash-commands/prompt-commands'
import {
  COMMAND_NAME_MAX_LENGTH,
  commandFileName,
  normalizeCommandNameInput,
  validateNewCommandName,
  type CommandFileLocation,
  type CommandNameError,
  type SlashCommandsSettingsView,
} from '@nexgile/shared/slash-commands/command-names'
import type { CommandFileInfo } from '@nexgile/shared/slash-commands/commands'
import { HeaderMenu } from '@/components/ui/HeaderMenu'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useRoleAllows } from '@/host'
import { SettingsPage, SettingsSection, SettingsCard, SettingsToggle } from '@/components/settings'
import { useAppShellContext } from '@/context/AppShellContext'
import { activeSessionIdAtom, sessionMetaMapAtom } from '@/atoms/sessions'
import { openFileFromSettings } from '@/atoms/workbench'
import { useCustomModes } from '@/hooks/useCustomModes'
import { useListedModes } from '@/hooks/useListedModes'
import { routes } from '@/lib/navigate'
import { useComputerUse } from '@/hooks/useComputerUse'
import { cn } from '@/lib/utils'
import type { DetailsPageMeta } from '@/lib/navigation-registry'
import { useSameOpening } from '@/hooks/useTypedOn'
import { SavingFields } from '@/components/ui/saving-fields'

export const meta: DetailsPageMeta = {
  navigator: 'settings',
  slug: 'slash-commands',
}

type Translate = (key: string, options?: Record<string, unknown>) => string

/** Above the Settings dialog (z-modal), which otherwise covers a select's menu */
const ABOVE_SETTINGS = 'z-floating-menu'

/** A select value for "no mode" (Radix refuses an empty value) */
const NO_MODE = '__none__'

const ORIGIN_LABEL_KEYS: Record<Exclude<CommandFileInfo['origin'], 'nexgile'>, string> = {
  claude: 'settings.slashCommands.origin.claude',
  cursor: 'settings.slashCommands.origin.cursor',
  copilot: 'settings.slashCommands.origin.copilot',
}

/** Why `/name` does not run this file, if it does not (the reference's "unused because" notes) */
export function commandUnusedNote(file: CommandFileInfo, files: readonly CommandFileInfo[], t: Translate): string | undefined {
  const unused = file.unused
  if (!unused) return undefined
  switch (unused.code) {
    case 'reserved': return t('settings.slashCommands.unused.editor', { name: file.name })
    case 'builtin': return t('settings.slashCommands.unused.builtIn', { name: file.name })
    case 'name': return t('settings.slashCommands.unused.name', { name: file.name })
    case 'untrusted': return t('settings.slashCommands.unused.untrusted', { name: file.name })
    case 'tooLarge': return t('settings.slashCommands.unused.tooLarge', { name: file.name, limit: unused.limitKb })
    case 'binary': return t('settings.slashCommands.unused.binary', { name: file.name })
    case 'shadowed': {
      // A global file the folder's own `.nexgile` command replaces: the reference's "project" note
      const winner = files.find(other => other.displayPath === unused.by)
      if (file.scope === 'global' && winner?.scope === 'project' && winner.origin === 'nexgile') {
        return t('settings.slashCommands.unused.folder', { name: file.name })
      }
      return t('settings.slashCommands.unused.shadowed', { name: file.name, path: unused.by })
    }
  }
}

function nameErrorText(error: CommandNameError | { code: 'noFolder' }, t: Translate): string {
  switch (error.code) {
    case 'required': return t('settings.slashCommands.validation.nameRequired')
    case 'tooLong': return t('settings.slashCommands.validation.nameTooLong')
    case 'invalid': return t('settings.slashCommands.validation.nameInvalid')
    case 'reserved': return t('settings.slashCommands.validation.nameReserved', { name: error.name })
    case 'builtIn': return t('settings.slashCommands.validation.nameBuiltIn', { name: error.name })
    case 'exists': return t('settings.slashCommands.validation.nameExists', { name: error.name })
    case 'agent': return t('settings.slashCommands.validation.nameAgent', { name: error.name })
    case 'device': return t('settings.slashCommands.validation.nameDevice', { name: error.name })
    case 'noFolder': return t('settings.slashCommands.validation.noFolder')
  }
}

// ── Command rows ────────────────────────────────────────────────────────

function CommandRow({ file, files, onDelete }: { file: CommandFileInfo; files: readonly CommandFileInfo[]; onDelete: (file: CommandFileInfo) => void }) {
  const { t } = useTranslation()
  const mayWrite = useRoleAllows('plugins:commandsDelete')
  const openLabel = mayWrite ? t('settings.slashCommands.editCommand') : t('agents.new.openFile')
  const note = commandUnusedNote(file, files, t)
  // Another tool's file is read in place from its folder, which is never written
  const canDelete = file.origin === 'nexgile'
  const originLabel = file.origin !== 'nexgile' ? t(ORIGIN_LABEL_KEYS[file.origin]) : undefined
  return (
    <div
      className="flex items-start gap-3 px-4 py-3"
      data-testid={note ? 'unused-command' : 'slash-command-row'}
      data-command-name={file.name}
      data-command-scope={file.scope}
    >
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <span className={cn('truncate font-medium text-label', note && 'opacity-60')}>{file.name}</span>
          {originLabel && (
            <Tooltip>
              <TooltipTrigger asChild>
                <span
                  className="shrink-0 rounded-full border border-border px-1.5 text-[0.625rem] font-medium text-muted-foreground"
                  data-testid="command-origin-badge"
                  title={t('settings.slashCommands.originTooltip', { tool: originLabel })}
                >
                  {originLabel}
                </span>
              </TooltipTrigger>
              <TooltipContent>{t('settings.slashCommands.originTooltip', { tool: originLabel })}</TooltipContent>
            </Tooltip>
          )}
        </div>
        {file.description && <div className="mt-1 line-clamp-3 text-caption text-muted-foreground">{file.description}</div>}
        <div className="mt-0.5 truncate text-caption text-muted-foreground/80 [overflow-wrap:anywhere]">{file.displayPath}</div>
        {note && <div className="mt-1 text-caption text-info" data-testid="unused-command-note">{note}</div>}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Button variant="ghost" size="icon-sm" aria-label={openLabel} title={openLabel}
          onClick={() => openFileFromSettings(file.path)} data-testid="edit-command-button">
          {mayWrite ? <Pencil aria-hidden /> : <Eye aria-hidden />}
        </Button>
        {canDelete && mayWrite && (
          <Button variant="ghost" size="icon-sm" aria-label={t('settings.slashCommands.deleteCommand')} title={t('settings.slashCommands.deleteCommand')}
            onClick={() => onDelete(file)} data-testid="delete-command-button">
            <Trash2 aria-hidden className="text-destructive" />
          </Button>
        )}
      </div>
    </div>
  )
}

function CommandGroup({ icon, title, empty, rows, files, onDelete, testId }: {
  icon: React.ReactNode
  title: string
  empty: string
  rows: CommandFileInfo[]
  files: readonly CommandFileInfo[]
  onDelete: (file: CommandFileInfo) => void
  testId: string
}) {
  return (
    <SettingsSection title={title} action={<span className="text-muted-foreground">{icon}</span>}>
      <SettingsCard divided>
        <div data-testid={testId}>
          {rows.length > 0
            ? rows.map(file => <CommandRow key={file.path} file={file} files={files} onDelete={onDelete} />)
            : <div className="px-4 py-3 text-label-sm text-muted-foreground" data-testid={`${testId}-empty`}>{empty}</div>}
        </div>
      </SettingsCard>
    </SettingsSection>
  )
}

/** The built-in commands: the app's own (never replaced) and the prompt commands a global file may replace */
function BuiltInCommands({ files }: { files: readonly CommandFileInfo[] }) {
  const { t } = useTranslation()
  // A cloud workspace without a screen has no programs to use
  const computerUse = useComputerUse() !== null
  const replacedBy = (name: string) => files.find(file => file.scope === 'global' && !file.unused && file.name.toLowerCase() === name)
  const rows = [
    ...EDITOR_COMMAND_IDS.map(id => ({ name: id, description: t(`slash.editor.${id}.description`) })),
    ...PROMPT_COMMAND_IDS.filter(id => computerUse || id !== 'computer-use').map(id => ({ name: id, description: t(`slash.prompt.${id}.description`), replaced: replacedBy(id) })),
  ]
  return (
    <SettingsSection title={t('settings.slashCommands.builtInCommands')} action={<span className="text-muted-foreground"><Wrench className="size-4" aria-hidden /></span>}>
      <SettingsCard divided>
        <div data-testid="builtin-commands">
          {rows.map(row => (
            <div key={row.name} className="px-4 py-2.5" data-command-name={row.name}>
              <div className="font-medium text-label">/{row.name}</div>
              <div className="mt-0.5 text-caption text-muted-foreground">{row.description}</div>
              {'replaced' in row && row.replaced && (
                <div className="mt-0.5 text-caption text-info">{t('settings.slashCommands.builtInReplaced', { path: row.replaced.displayPath })}</div>
              )}
            </div>
          ))}
        </div>
      </SettingsCard>
    </SettingsSection>
  )
}

// ── Add Slash Command dialog ────────────────────────────────────────────

function CreateSlashCommandDialog({ open, onOpenChange, hasFolder, files, modes, onCreate }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  hasFolder: boolean
  files: readonly CommandFileInfo[]
  modes: Array<{ slug: string; name: string }>
  onCreate: (request: { name: string; scope: CommandFileLocation; description?: string; argumentHint?: string; mode?: string }) => Promise<CommandNameError | { code: 'noFolder' } | null>
}) {
  const { t } = useTranslation()
  const [name, setName] = React.useState('')
  const [location, setLocation] = React.useState<CommandFileLocation>(hasFolder ? 'project' : 'global')
  const [description, setDescription] = React.useState('')
  const [argumentHint, setArgumentHint] = React.useState('')
  const [mode, setMode] = React.useState(NO_MODE)
  const [error, setError] = React.useState<CommandNameError | { code: 'noFolder' } | null>(null)
  const [busy, setBusy] = React.useState(false)
  const nameInput = React.useRef<HTMLInputElement>(null)

  // Every opening starts from an empty form in the folder this page offers
  React.useEffect(() => {
    if (!open) return
    setName('')
    setLocation(hasFolder ? 'project' : 'global')
    setDescription('')
    setArgumentHint('')
    setMode(NO_MODE)
    setError(null)
    setBusy(false)
  }, [open, hasFolder])

  const sameOpening = useSameOpening(open)
  const create = async () => {
    const problem = validateNewCommandName(name, location, files)
    if (problem) {
      setError(problem)
      nameInput.current?.focus()
      return
    }
    setBusy(true)
    const isThisOne = sameOpening()
    try {
      const refused = await onCreate({
        name: commandFileName(name),
        scope: location,
        ...(description.trim() ? { description: description.trim() } : {}),
        ...(argumentHint.trim() ? { argumentHint: argumentHint.trim() } : {}),
        ...(mode !== NO_MODE ? { mode } : {}),
      })
      if (!isThisOne()) return
      if (refused) {
        setError(refused)
        nameInput.current?.focus()
        return
      }
      onOpenChange(false)
    } finally {
      if (isThisOne()) setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-testid="create-command-dialog">
        <DialogHeader>
          <DialogTitle>{t('settings.slashCommands.createDialog.title')}</DialogTitle>
          <DialogDescription className="sr-only">{t('settings.slashCommands.intro')}</DialogDescription>
        </DialogHeader>
        <SavingFields saving={busy} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <label htmlFor="command-name" className="text-label-sm font-medium">{t('settings.slashCommands.createDialog.nameLabel')}</label>
            <Input
              ref={nameInput}
              id="command-name"
              autoFocus
              value={name}
              maxLength={COMMAND_NAME_MAX_LENGTH}
              placeholder={t('settings.slashCommands.createDialog.namePlaceholder')}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'command-name-error' : undefined}
              data-testid="command-name-input"
              {...afterComposing(value => { setName(value); setError(null) }, normalizeCommandNameInput)}
              enterKeyHint="done"
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); void create() }
              }}
            />
            <span className="text-caption text-muted-foreground">{t('settings.slashCommands.createDialog.nameHint')}</span>
            {error && <span id="command-name-error" role="alert" className="text-caption text-destructive" data-testid="command-name-error">{nameErrorText(error, t)}</span>}
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-label-sm font-medium">{t('settings.slashCommands.createDialog.sourceLabel')}</label>
            <Select value={location} onValueChange={value => { setLocation(value as CommandFileLocation); setError(null) }}>
              <SelectTrigger className="w-full" data-testid="command-location-select" aria-label={t('settings.slashCommands.createDialog.sourceLabel')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent className={ABOVE_SETTINGS}>
                <SelectItem value="global" data-command-location="global">{t('settings.slashCommands.source.global')}</SelectItem>
                {hasFolder && <SelectItem value="project" data-command-location="project">{t('settings.slashCommands.source.folder')}</SelectItem>}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="command-description" className="text-label-sm font-medium">
              {t('settings.slashCommands.createDialog.descriptionLabel')} <span className="font-normal text-muted-foreground">{t('settings.slashCommands.createDialog.optional')}</span>
            </label>
            <Input id="command-description" value={description} placeholder={t('settings.slashCommands.createDialog.descriptionPlaceholder')}
              data-testid="command-description-input" onChange={event => setDescription(event.target.value)} />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="command-argument-hint" className="text-label-sm font-medium">
              {t('settings.slashCommands.createDialog.argumentHintLabel')} <span className="font-normal text-muted-foreground">{t('settings.slashCommands.createDialog.optional')}</span>
            </label>
            <Input id="command-argument-hint" value={argumentHint} placeholder={t('settings.slashCommands.createDialog.argumentHintPlaceholder')}
              data-testid="command-argument-hint-input" onChange={event => setArgumentHint(event.target.value)} />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-label-sm font-medium">
              {t('settings.slashCommands.createDialog.modeLabel')} <span className="font-normal text-muted-foreground">{t('settings.slashCommands.createDialog.optional')}</span>
            </label>
            <Select value={mode} onValueChange={setMode}>
              <SelectTrigger className="w-full" data-testid="command-mode-select" aria-label={t('settings.slashCommands.createDialog.modeLabel')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent className={ABOVE_SETTINGS}>
                <SelectItem value={NO_MODE}>{t('settings.slashCommands.createDialog.modeNone')}</SelectItem>
                {modes.map(option => <SelectItem key={option.slug} value={option.slug} data-command-mode={option.slug}>{option.name}</SelectItem>)}
              </SelectContent>
            </Select>
            <span className="text-caption text-muted-foreground">{t('settings.slashCommands.createDialog.modeHint')}</span>
          </div>
        </SavingFields>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>{t('settings.slashCommands.createDialog.cancel')}</Button>
          <Button onClick={() => void create()} disabled={!name || busy} data-testid="create-command-button">{t('settings.slashCommands.createDialog.create')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ── Page ────────────────────────────────────────────────────────────────

export default function SlashCommandsSettingsPage() {
  const { t } = useTranslation()
  const mayCreate = useRoleAllows('plugins:commandsCreate')
  const { activeWorkspaceId, activeSessionWorkingDirectory } = useAppShellContext()
  const sessionId = useAtomValue(activeSessionIdAtom)
  const sessionMeta = useAtomValue(sessionMetaMapAtom)
  // The session's folder: whose `.nexgile/commands` the Folder section lists
  const workingDirectory = activeSessionWorkingDirectory ?? (sessionId ? sessionMeta.get(sessionId)?.workingDirectory : undefined)
  const { customModes } = useCustomModes(activeWorkspaceId, workingDirectory)
  const [view, setView] = React.useState<SlashCommandsSettingsView | null>(null)
  const [createOpen, setCreateOpen] = React.useState(false)
  const [toDelete, setToDelete] = React.useState<CommandFileInfo | null>(null)
  const requestRef = React.useRef(0)

  const refresh = React.useCallback(async () => {
    if (!activeWorkspaceId || !window.electronAPI?.listSlashCommandsSettings) return
    const request = ++requestRef.current
    try {
      const next = await window.electronAPI.listSlashCommandsSettings(activeWorkspaceId, workingDirectory)
      if (request === requestRef.current) setView(next)
    } catch (error) {
      console.warn('[SlashCommandsSettingsPage] Failed to list commands:', error)
    }
  }, [activeWorkspaceId, workingDirectory])

  // Again whenever a command folder changes on disk, or the window is back in front of the person
  React.useEffect(() => {
    void refresh()
    const off = window.electronAPI?.onCommandFilesChanged?.(changed => { if (changed === activeWorkspaceId) void refresh() })
    const onFocus = () => { void refresh() }
    window.addEventListener('focus', onFocus)
    return () => {
      window.removeEventListener('focus', onFocus)
      off?.()
    }
  }, [refresh, activeWorkspaceId])

  const files = view?.files ?? []
  const folderFiles = files.filter(file => file.scope === 'project')
  const globalFiles = files.filter(file => file.scope === 'global')
  const hasFolder = Boolean(view?.folder)
  const listed = useListedModes(customModes)
  const modes = React.useMemo(() => listed.map(mode => ({ slug: mode.slug, name: mode.name })), [listed])

  const setRunSlashCommand = async (enabled: boolean) => {
    setView(current => (current ? { ...current, runSlashCommand: enabled } : current))
    try {
      await window.electronAPI.setRunSlashCommandEnabled(enabled)
    } catch (error) {
      toast.error(String(error instanceof Error ? error.message : error))
      void refresh()
    }
  }

  const create: React.ComponentProps<typeof CreateSlashCommandDialog>['onCreate'] = async request => {
    if (!activeWorkspaceId) return { code: 'noFolder' }
    const result = await window.electronAPI.createCommandFile(activeWorkspaceId, workingDirectory, request)
    if (!result.ok) return result.error
    await refresh()
    toast.success(t('settings.slashCommands.created', { name: result.name }))
    // As in the reference: the new file opens for editing
    openFileFromSettings(result.path)
    return null
  }

  const confirmDelete = async () => {
    const file = toDelete
    setToDelete(null)
    if (!file || !activeWorkspaceId) return
    const result = await window.electronAPI.deleteCommandFile(activeWorkspaceId, workingDirectory, file.path)
    if (!result.ok) {
      toast.error(result.error === 'readOnly'
        ? t('settings.slashCommands.deleteReadOnly', { name: file.name, path: file.displayPath })
        : t('settings.slashCommands.deleteFailed', { name: file.name }))
    }
    await refresh()
  }

  return (
    <SettingsPage
      title={t('settings.slashCommands.title')}
      description={t('settings.slashCommands.intro')}
      actions={<HeaderMenu route={routes.view.settings('slash-commands')} />}
    >
      <SettingsSection title={t('settings.slashCommands.title')}>
        <SettingsCard>
          <SettingsToggle
            inCard
            label={t('settings.slashCommands.runSlashCommand.name')}
            description={t('settings.slashCommands.runSlashCommand.description')}
            checked={view?.runSlashCommand ?? true}
            disabled={!view}
            onCheckedChange={value => void setRunSlashCommand(value)}
          />
        </SettingsCard>
        {mayCreate && (
          <div className="mt-3">
            <Button variant="secondary" onClick={() => setCreateOpen(true)} disabled={!activeWorkspaceId} data-testid="add-slash-command-button">
              <Plus aria-hidden />
              {t('settings.slashCommands.addCommand')}
            </Button>
          </div>
        )}
      </SettingsSection>

      {hasFolder && view && !view.folderTrusted && (
        <p className="m-0 rounded-[8px] border border-info/30 bg-info/5 px-3 py-2 text-label-sm text-info" data-testid="slash-commands-folder-untrusted">
          {t('settings.slashCommands.folderUntrusted')}
        </p>
      )}

      {hasFolder && (
        <CommandGroup
          icon={<Folder className="size-4" aria-hidden />}
          title={t('settings.slashCommands.folderCommands')}
          empty={t('settings.slashCommands.noFolderCommands')}
          rows={folderFiles}
          files={files}
          onDelete={setToDelete}
          testId="folder-commands"
        />
      )}
      <CommandGroup
        icon={<Globe className="size-4" aria-hidden />}
        title={t('settings.slashCommands.globalCommands')}
        empty={t('settings.slashCommands.noGlobalCommands')}
        rows={globalFiles}
        files={files}
        onDelete={setToDelete}
        testId="global-commands"
      />
      <BuiltInCommands files={files} />

      <p className="m-0 text-label-sm text-muted-foreground" data-testid="slash-commands-footer">{t('settings.slashCommands.footer')}</p>

      <CreateSlashCommandDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        hasFolder={hasFolder}
        files={files}
        modes={modes}
        onCreate={create}
      />

      <Dialog open={toDelete !== null} onOpenChange={open => { if (!open) setToDelete(null) }}>
        <DialogContent className="sm:max-w-md" data-testid="delete-command-dialog">
          <DialogHeader>
            <DialogTitle>{t('settings.slashCommands.deleteDialog.title')}</DialogTitle>
            <DialogDescription>{t('settings.slashCommands.deleteDialog.description', { name: toDelete?.name ?? '' })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setToDelete(null)}>{t('settings.slashCommands.deleteDialog.cancel')}</Button>
            <Button variant="danger-solid" onClick={() => void confirmDelete()} data-testid="confirm-delete-command">{t('settings.slashCommands.deleteDialog.confirm')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsPage>
  )
}

