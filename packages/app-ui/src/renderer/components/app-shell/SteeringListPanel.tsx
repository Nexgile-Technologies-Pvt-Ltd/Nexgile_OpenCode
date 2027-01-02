/**
 * SteeringListPanel — the Steering navigator (E6-1, KR-18).
 *
 * Lists the steering files of the active project (`.nexgile/steering/`, grouped
 * as "Workspace") and the global ones (`~/.nexgile-opencode/steering/`, "Global"), plus the
 * organization's read-only team steering from managed settings ("Team", #79), with
 * each file's inclusion mode. `NewSteeringFileButton` is the "+" in the panel
 * header: it creates a file (scope, name, inclusion, pattern/description).
 * `GenerateSteeringDocsButton` writes the foundation docs (product.md, tech.md,
 * structure.md, E6-2) and can start a chat that completes them.
 *
 * The project root is resolved on the server from the workspace and the active
 * session's working directory, like a session does.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Building2, Compass, FileText, Globe, Plus, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import { isWindowsDeviceName } from '@nexgile/shared/slash-commands/command-names'
import { EntityList, type EntityListGroup } from '@/components/ui/entity-list'
import { EntityRow } from '@/components/ui/entity-row'
import { FileName } from '@/components/ui/file-path'
import { EntityListEmptyScreen } from '@/components/ui/entity-list-empty'
import { HeaderIconButton } from '@/components/ui/HeaderIconButton'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useRegisterModal } from '@/context/ModalContext'
import { useAppShellContext } from '@/context/AppShellContext'
import { navigate, navigateFromHere, routes } from '@/lib/navigate'
import type { SteeringFile, SteeringInclusion, SteeringListResult, SteeringScope } from '../../../shared/types'
import { useSameOpening } from '@/hooks/useTypedOn'
import { SavingFields } from '@/components/ui/saving-fields'
import { useInOrder } from '@/hooks/useInOrder'
import { useRoleAllows } from '@/host'

export const STEERING_INCLUSIONS: SteeringInclusion[] = ['always', 'fileMatch', 'manual', 'auto']

/** Valid steering name (what `#name` references); mirrors the server's check. */
export function isValidSteeringName(name: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(name) && !name.endsWith('.') && !name.toLowerCase().endsWith('.md')
}

/** Translated label of an inclusion mode. */
export function useInclusionLabel(): (inclusion: SteeringInclusion) => string {
  const { t } = useTranslation()
  return React.useCallback((inclusion: SteeringInclusion) => {
    switch (inclusion) {
      case 'always': return t('steering.inclusion.always')
      case 'fileMatch': return t('steering.inclusion.fileMatch')
      case 'manual': return t('steering.inclusion.manual')
      case 'auto': return t('steering.inclusion.auto')
    }
  }, [t])
}

/**
 * Steering files of the active project, kept current: reloads on
 * `steering:changed` and when the window regains focus (files edited outside the app).
 */
export function useSteeringList(workspaceId: string | null | undefined, workingDirectory?: string | null) {
  const [result, setResult] = React.useState<SteeringListResult | null>(null)
  const [error, setError] = React.useState<string | null>(null)

  const begin = useInOrder(`${workspaceId}/${workingDirectory}`)
  const reload = React.useCallback(async () => {
    if (!workspaceId) return
    const isToShow = begin()
    try {
      const loaded = await window.electronAPI.listSteering(workspaceId, workingDirectory ?? null)
      if (!isToShow()) return
      setResult(loaded)
      setError(null)
    } catch (err) {
      if (isToShow()) setError(err instanceof Error ? err.message : String(err))
    }
  }, [workspaceId, workingDirectory, begin])

  React.useEffect(() => {
    void reload()
    const unsubscribe = window.electronAPI.onSteeringChanged?.((changedWorkspaceId) => {
      if (changedWorkspaceId === workspaceId) void reload()
    })
    const onFocus = () => { void reload() }
    window.addEventListener('focus', onFocus)
    return () => {
      unsubscribe?.()
      window.removeEventListener('focus', onFocus)
    }
  }, [reload, workspaceId])

  return { result, error, reload }
}

function steeringKey(file: Pick<SteeringFile, 'scope' | 'name'>): string {
  return `${file.scope}/${file.name}`
}

export interface SteeringListPanelProps {
  workspaceId: string
  workingDirectory?: string | null
  selected?: { scope: SteeringScope; name: string } | null
  className?: string
}

export function SteeringListPanel({ workspaceId, workingDirectory, selected, className }: SteeringListPanelProps) {
  const { t } = useTranslation()
  const inclusionLabel = useInclusionLabel()
  const { result } = useSteeringList(workspaceId, workingDirectory)
  const files = result?.files ?? []

  const groups: EntityListGroup<SteeringFile>[] = [
    { key: 'team', label: t('steering.scope.team'), items: files.filter(f => f.scope === 'team') },
    { key: 'workspace', label: t('steering.scope.workspace'), items: files.filter(f => f.scope === 'workspace') },
    { key: 'global', label: t('steering.scope.global'), items: files.filter(f => f.scope === 'global') },
  ].filter(g => g.items.length > 0)

  const selectedKey = selected ? `${selected.scope}/${selected.name}`.toLowerCase() : null

  return (
    <EntityList<SteeringFile>
      groups={groups}
      getKey={steeringKey}
      className={className}
      containerProps={{ 'data-list-role': 'steering', role: 'group', 'aria-label': t('steering.listLabel') }}
      emptyState={result ? (
        <EntityListEmptyScreen
          icon={<Compass />}
          title={t('steering.emptyTitle')}
          description={t('steering.emptyDescription')}
        >
          <div className="flex flex-wrap justify-center gap-2">
            <GenerateSteeringDocsButton workspaceId={workspaceId} workingDirectory={workingDirectory} variant="button" />
            <NewSteeringFileButton workspaceId={workspaceId} workingDirectory={workingDirectory} variant="button" />
          </div>
        </EntityListEmptyScreen>
      ) : undefined}
      renderItem={(file) => {
        const subtitle = file.inclusion === 'fileMatch' && file.fileMatchPattern?.length
          ? file.fileMatchPattern.join(', ')
          : file.description ?? (file.inclusion === 'manual' ? `#${file.name}` : undefined)
        return (
          <EntityRow
            icon={file.scope === 'team' ? <Building2 className="size-4" /> : file.scope === 'global' ? <Globe className="size-4" /> : <FileText className="size-4" />}
            title={<span className="flex min-w-0" title={file.name}><FileName name={file.name} /></span>}
            titleTrailing={file.untrusted ? t('steering.untrusted') : file.overridden ? t('steering.overridden') : inclusionLabel(file.inclusion)}
            subtitle={subtitle}
            isSelected={selectedKey === steeringKey(file).toLowerCase()}
            onClick={() => navigate(routes.view.steering({ scope: file.scope, name: file.name }))}
            dataAttributes={{ 'data-steering-scope': file.scope, 'data-steering-name': file.name }}
          />
        )
      }}
    />
  )
}

// ============================================================================
// New steering file
// ============================================================================

export function NewSteeringFileButton({
  workspaceId,
  workingDirectory,
  variant = 'icon',
}: {
  workspaceId: string
  workingDirectory?: string | null
  variant?: 'icon' | 'button'
}) {
  const { t } = useTranslation()
  const [open, setOpen] = React.useState(false)
  const mayWrite = useRoleAllows('steering:create')
  if (!mayWrite) return null
  return (
    <>
      {variant === 'icon' ? (
        <HeaderIconButton
          icon={<Plus className="h-4 w-4" />}
          tooltip={t('steering.newFile')}
          onClick={() => setOpen(true)}
        />
      ) : (
        <Button variant="secondary" onClick={() => setOpen(true)}>{t('steering.newFile')}</Button>
      )}
      <NewSteeringFileDialog open={open} onOpenChange={setOpen} workspaceId={workspaceId} workingDirectory={workingDirectory} />
    </>
  )
}

function NewSteeringFileDialog({
  open,
  onOpenChange,
  workspaceId,
  workingDirectory,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  workspaceId: string
  workingDirectory?: string | null
}) {
  const { t } = useTranslation()
  const inclusionLabel = useInclusionLabel()
  const [scope, setScope] = React.useState<Exclude<SteeringScope, 'team'>>('workspace')
  const id = React.useId()
  const [name, setName] = React.useState('')
  const [inclusion, setInclusion] = React.useState<SteeringInclusion>('always')
  const [pattern, setPattern] = React.useState('')
  const [description, setDescription] = React.useState('')
  const [body, setBody] = React.useState('')
  const [saving, setSaving] = React.useState(false)

  useRegisterModal(open, () => onOpenChange(false))

  React.useEffect(() => {
    if (!open) return
    setScope('workspace')
    setName('')
    setInclusion('always')
    setPattern('')
    setDescription('')
    setBody('')
    setSaving(false)
  }, [open])

  const trimmedName = name.trim()
  const nameInvalid = trimmedName.length > 0 && !isValidSteeringName(trimmedName)
  const missingPattern = inclusion === 'fileMatch' && !pattern.trim()
  const missingDescription = inclusion === 'auto' && !description.trim()
  // `con.md` could not be checked out on Windows
  const nameDevice = isWindowsDeviceName(trimmedName)
  const canCreate = !!trimmedName && !nameInvalid && !nameDevice && !missingPattern && !missingDescription && !saving

  const sameOpening = useSameOpening(open)
  const handleCreate = async () => {
    if (!canCreate) return
    setSaving(true)
    const isThisOne = sameOpening()
    const goFromHere = navigateFromHere()
    try {
      const created = await window.electronAPI.createSteering(workspaceId, workingDirectory ?? null, scope, {
        name: trimmedName,
        inclusion,
        ...(inclusion === 'fileMatch' ? { fileMatchPattern: pattern.split(',').map(p => p.trim()).filter(Boolean) } : {}),
        ...(description.trim() ? { description: description.trim() } : {}),
        body,
      })
      if (isThisOne()) onOpenChange(false)
      toast.success(t('steering.created', { name: created.name }))
      goFromHere(routes.view.steering({ scope: created.scope, name: created.name }))
    } catch (err) {
      toast.error(t('steering.createFailed'), { description: err instanceof Error ? err.message : undefined })
    } finally {
      if (isThisOne()) setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('steering.newFile')}</DialogTitle>
        </DialogHeader>
        <SavingFields saving={saving} className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-label-sm text-secondary">
            {t('steering.field.scope')}
            <Select value={scope} onValueChange={(v) => setScope(v as Exclude<SteeringScope, 'team'>)}>
              <SelectTrigger aria-label={t('steering.field.scope')}><SelectValue /></SelectTrigger>
              {/* Above the dialog's overlay */}
              <SelectContent className="z-floating-menu">
                <SelectItem value="workspace">{t('steering.scope.workspace')}</SelectItem>
                <SelectItem value="global">{t('steering.scope.global')}</SelectItem>
              </SelectContent>
            </Select>
          </label>
          <label className="flex flex-col gap-1 text-label-sm text-secondary">
            {t('steering.field.name')}
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="api-style"
              aria-label={t('steering.field.name')}
              aria-invalid={nameInvalid || nameDevice || undefined}
              aria-describedby={nameInvalid || nameDevice ? `${id}-problem` : undefined}
              autoFocus
            />
            {nameInvalid && <span id={`${id}-problem`} className="text-destructive">{t('steering.invalidName')}</span>}
            {nameDevice && <span id={`${id}-problem`} className="text-destructive">{t('steering.nameDevice', { name: trimmedName })}</span>}
          </label>
          <label className="flex flex-col gap-1 text-label-sm text-secondary">
            {t('steering.field.inclusion')}
            <Select value={inclusion} onValueChange={(v) => setInclusion(v as SteeringInclusion)}>
              <SelectTrigger aria-label={t('steering.field.inclusion')}><SelectValue /></SelectTrigger>
              {/* Above the dialog's overlay */}
              <SelectContent className="z-floating-menu">
                {STEERING_INCLUSIONS.map(mode => (
                  <SelectItem key={mode} value={mode}>{inclusionLabel(mode)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="text-tertiary">{t(`steering.inclusionHelp.${inclusion}`)}</span>
          </label>
          {inclusion === 'fileMatch' && (
            <label className="flex flex-col gap-1 text-label-sm text-secondary">
              {t('steering.field.pattern')}
              <Input
                value={pattern}
                onChange={(e) => setPattern(e.target.value)}
                placeholder="src/**/*.ts"
                aria-label={t('steering.field.pattern')}
              />
            </label>
          )}
          <label className="flex flex-col gap-1 text-label-sm text-secondary">
            {t('steering.field.description')}
            <Input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t('steering.descriptionPlaceholder')}
              aria-label={t('steering.field.description')}
            />
          </label>
          <label className="flex flex-col gap-1 text-label-sm text-secondary">
            {t('steering.field.content')}
            <Textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={5}
              className="font-mono text-mono-ui"
              aria-label={t('steering.field.content')}
            />
          </label>
        </SavingFields>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
          <Button variant="primary" onClick={handleCreate} disabled={!canCreate}>{t('steering.create')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ============================================================================
// Generate steering docs (E6-2)
// ============================================================================

/** The foundation steering docs "Generate steering docs" writes. */
export const FOUNDATION_STEERING_NAMES = ['product', 'tech', 'structure'] as const

export function GenerateSteeringDocsButton({
  workspaceId,
  workingDirectory,
  variant = 'icon',
}: {
  workspaceId: string
  workingDirectory?: string | null
  variant?: 'icon' | 'button'
}) {
  const { t } = useTranslation()
  const [open, setOpen] = React.useState(false)
  const mayWrite = useRoleAllows('steeringDocs:generate')
  if (!mayWrite) return null
  return (
    <>
      {variant === 'icon' ? (
        <HeaderIconButton
          icon={<Sparkles className="h-4 w-4" />}
          tooltip={t('steering.generate.title')}
          onClick={() => setOpen(true)}
        />
      ) : (
        <Button variant="primary" onClick={() => setOpen(true)}>{t('steering.generate.title')}</Button>
      )}
      <GenerateSteeringDocsDialog open={open} onOpenChange={setOpen} workspaceId={workspaceId} workingDirectory={workingDirectory} />
    </>
  )
}

function GenerateSteeringDocsDialog({
  open,
  onOpenChange,
  workspaceId,
  workingDirectory,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  workspaceId: string
  workingDirectory?: string | null
}) {
  const { t } = useTranslation()
  const { onCreateSession, onSendMessage } = useAppShellContext()
  const { result } = useSteeringList(open ? workspaceId : null, workingDirectory)
  const [overwrite, setOverwrite] = React.useState(false)
  const [refine, setRefine] = React.useState(true)
  const [busy, setBusy] = React.useState(false)

  useRegisterModal(open, () => onOpenChange(false))

  React.useEffect(() => {
    if (!open) return
    setOverwrite(false)
    setRefine(true)
  }, [open])

  const existing = (result?.files ?? [])
    .filter(f => f.scope === 'workspace' && (FOUNDATION_STEERING_NAMES as readonly string[]).includes(f.name.toLowerCase()))
    .map(f => `${f.name}.md`)

  const sameOpening = useSameOpening(open)
  const handleGenerate = async () => {
    setBusy(true)
    const isThisOne = sameOpening()
    const goFromHere = navigateFromHere()
    try {
      const generated = await window.electronAPI.generateSteeringDocs(workspaceId, workingDirectory ?? undefined, { overwrite })
      if (isThisOne()) onOpenChange(false)
      const files = generated.written.map(p => p.split(/[\\/]/).pop()).join(', ')
      if (generated.written.length > 0) {
        toast.success(t('steering.generate.written', { count: generated.written.length, files }))
      } else {
        toast.info(t('steering.generate.nothingWritten'))
      }
      // Every file was kept: there is no draft for the agent to complete
      if (refine && generated.written.length > 0) {
        // A chat in the same project explores it and completes the drafts
        const session = await onCreateSession(workspaceId, workingDirectory ? { workingDirectory } : undefined)
        // Explore cannot write files: ask before each write instead
        if (session.permissionMode === 'safe') {
          await window.electronAPI.sessionCommand(session.id, { type: 'setPermissionMode', mode: 'ask' })
        }
        await window.electronAPI.sessionCommand(session.id, { type: 'rename', name: t('steering.generate.sessionName') })
        goFromHere(routes.view.allSessions(session.id))
        onSendMessage(session.id, generated.refinePrompt)
      } else {
        goFromHere(routes.view.steering({ scope: 'workspace', name: 'product' }))
      }
    } catch (err) {
      toast.error(t('steering.generate.failed'), { description: err instanceof Error ? err.message : undefined })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('steering.generate.title')}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3 text-label text-secondary">
          <p>{t('steering.generate.description')}</p>
          <ul className="flex flex-col gap-1 text-label-sm">
            <li><span className="font-mono text-mono-ui text-foreground">product.md</span>: {t('steering.generate.product')}</li>
            <li><span className="font-mono text-mono-ui text-foreground">tech.md</span>: {t('steering.generate.tech')}</li>
            <li><span className="font-mono text-mono-ui text-foreground">structure.md</span>: {t('steering.generate.structure')}</li>
          </ul>
          <label className="flex items-center justify-between gap-3 text-label-sm">
            <span>{t('steering.generate.refine')}</span>
            <Switch checked={refine} onCheckedChange={setRefine} aria-label={t('steering.generate.refine')} />
          </label>
          {existing.length > 0 && (
            <label className="flex items-center justify-between gap-3 text-label-sm">
              <span>{t('steering.generate.overwrite', { files: existing.join(', ') })}</span>
              <Switch checked={overwrite} onCheckedChange={setOverwrite} aria-label={t('steering.generate.overwriteLabel')} />
            </label>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
          <Button variant="primary" onClick={handleGenerate} disabled={busy}>{t('steering.generate.confirm')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
