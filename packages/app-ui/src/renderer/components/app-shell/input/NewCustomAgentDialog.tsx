/**
 * NewCustomAgentDialog — create a custom agent file (E9-7, KR-123) from the
 * agent picker: `.nexgile/agents/<id>.md` (workspace) or `~/.nexgile-opencode/agents/<id>.md`
 * (user). The file is written from a template that lists every supported field
 * (model, tools, permissions, resources, MCP servers, hooks, welcome message)
 * as comments, so the rest is set by editing it.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useRegisterModal } from '@/context/ModalContext'
import { usePlatform } from '@nexgile/ui'
import { isWindowsDeviceName, reservedCommandName } from '@nexgile/shared/slash-commands/command-names'
import { plainLetters } from '@nexgile/shared/utils/slug'
import { openSettingsFile } from '@/lib/settings-file'
import { useSameOpening } from '@/hooks/useTypedOn'
import { SavingFields } from '@/components/ui/saving-fields'

/** Valid agent id (the `/id` command); mirrors the server's check. */
export function isValidCustomAgentId(id: string): boolean {
  return /^[a-z0-9][a-z0-9_-]{0,63}$/.test(id)
}

/** An id from a display name: "Code reviewer" → "code-reviewer", "Preis-Prüfer" → "preis-prufer". */
export function customAgentIdFromName(name: string): string {
  return plainLetters(name).replace(/[^a-z0-9_-]+/g, '-').replace(/^-+/, '').slice(0, 64).replace(/-+$/, '')
}

export function NewCustomAgentDialog({
  open,
  onOpenChange,
  workspaceId,
  workingDirectory,
  reservedIds,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  workspaceId: string
  workingDirectory?: string
  /** Ids already taken (built-in and existing agents) */
  reservedIds: readonly string[]
  onCreated: (agentId: string, filePath: string) => void
}) {
  const { t } = useTranslation()
  // Open the new agent file in an editor (not the in-app preview)
  const { onOpenFileExternal, onOpenFile } = usePlatform()
  const openAgentFile = onOpenFileExternal ?? onOpenFile
  const [scope, setScope] = React.useState<'workspace' | 'user'>('workspace')
  const [name, setName] = React.useState('')
  const fieldId = React.useId()
  const [id, setId] = React.useState('')
  const [idEdited, setIdEdited] = React.useState(false)
  const [description, setDescription] = React.useState('')
  const [prompt, setPrompt] = React.useState('')
  const [saving, setSaving] = React.useState(false)

  useRegisterModal(open, () => onOpenChange(false))

  React.useEffect(() => {
    if (!open) return
    setScope('workspace')
    setName('')
    setId('')
    setIdEdited(false)
    setDescription('')
    setPrompt('')
    setSaving(false)
  }, [open])

  const effectiveId = idEdited ? id.trim() : customAgentIdFromName(name)
  const idInvalid = effectiveId.length > 0 && !isValidCustomAgentId(effectiveId)
  const idTaken = reservedIds.includes(effectiveId)
  // `/btw` runs the app's own command, never an agent of that name; Windows cannot store a file `con.md`
  const idCommand = !idTaken && !!reservedCommandName(effectiveId, 'project')
  const idDevice = isWindowsDeviceName(effectiveId)
  const idProblem = idInvalid
    ? t('agents.new.invalidId')
    : idTaken
      ? t('agents.new.idTaken', { id: effectiveId })
      : idCommand
        ? t('agents.new.idCommand', { id: effectiveId })
        : idDevice
          ? t('agents.new.idDevice', { id: effectiveId })
          : undefined
  const canCreate = !!effectiveId && !idProblem && !saving

  const sameOpening = useSameOpening(open)
  const handleCreate = async () => {
    if (!canCreate) return
    setSaving(true)
    const isThisOne = sameOpening()
    try {
      const filePath = await window.electronAPI.createCustomAgent(workspaceId, workingDirectory, {
        scope,
        id: effectiveId,
        ...(name.trim() ? { name: name.trim() } : {}),
        ...(description.trim() ? { description: description.trim() } : {}),
        ...(prompt.trim() ? { prompt: prompt.trim() } : {}),
      })
      if (isThisOne()) onOpenChange(false)
      toast.success(t('agents.new.created', { id: effectiveId }), {
        description: filePath,
        action: { label: t('agents.new.openFile'), onClick: () => openSettingsFile(filePath, openAgentFile) },
      })
      onCreated(effectiveId, filePath)
    } catch (err) {
      toast.error(t('agents.new.failed'), { description: err instanceof Error ? err.message : undefined })
    } finally {
      if (isThisOne()) setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('agents.new.title')}</DialogTitle>
        </DialogHeader>
        <SavingFields saving={saving} className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-label-sm text-secondary">
            {t('agents.new.scope')}
            <Select value={scope} onValueChange={(v) => setScope(v as 'workspace' | 'user')}>
              <SelectTrigger aria-label={t('agents.new.scope')}><SelectValue /></SelectTrigger>
              {/* Above the dialog's overlay */}
              <SelectContent className="z-floating-menu">
                <SelectItem value="workspace">{t('agents.picker.workspace')}</SelectItem>
                <SelectItem value="user">{t('agents.picker.user')}</SelectItem>
              </SelectContent>
            </Select>
            <span className="text-tertiary">{t(scope === 'workspace' ? 'agents.new.scopeWorkspaceHelp' : 'agents.new.scopeUserHelp')}</span>
          </label>
          <label className="flex flex-col gap-1 text-label-sm text-secondary">
            {t('agents.new.name')}
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('agents.new.namePlaceholder')}
              aria-label={t('agents.new.name')}
              autoFocus
            />
          </label>
          <label className="flex flex-col gap-1 text-label-sm text-secondary">
            {t('agents.new.id')}
            <Input
              spellCheck={false}
              value={effectiveId}
              onChange={(e) => { setId(e.target.value); setIdEdited(true) }}
              placeholder="code-reviewer"
              aria-label={t('agents.new.id')}
              aria-invalid={!!idProblem || undefined}
              aria-describedby={idProblem ? `${fieldId}-problem` : undefined}
              className="font-mono text-mono-ui"
            />
            {idProblem && <span id={`${fieldId}-problem`} className="text-destructive">{idProblem}</span>}
            {!idProblem && effectiveId && <span className="text-tertiary">{t('agents.new.idHelp', { id: effectiveId })}</span>}
          </label>
          <label className="flex flex-col gap-1 text-label-sm text-secondary">
            {t('agents.new.description')}
            <Input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t('agents.new.descriptionPlaceholder')}
              aria-label={t('agents.new.description')}
            />
          </label>
          <label className="flex flex-col gap-1 text-label-sm text-secondary">
            {t('agents.new.instructions')}
            <Textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={5}
              className="font-mono text-mono-ui"
              placeholder={t('agents.new.instructionsPlaceholder')}
              aria-label={t('agents.new.instructions')}
            />
            <span className="text-tertiary">{t('agents.new.moreFields')}</span>
          </label>
        </SavingFields>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
          <Button variant="primary" onClick={handleCreate} disabled={!canCreate}>{t('agents.new.create')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
