/**
 * Save as artifact in the chat (ART-31, #264).
 *
 * Binds the transcript's Save as artifact (the answer's menu and the toolbars of its slides,
 * design, mermaid, table and html blocks) and asks for the name first: it starts from the first
 * heading or the block's title, and the person can change it. The first save makes the artifact
 * (a card then shows under the answer); saving the same answer or block again writes its next
 * version, never a second artifact.
 */

import * as React from 'react'
import { useAtomValue } from 'jotai'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ChatSaveAsArtifactContext, type ChatSaveAsArtifact } from '@nexgile/ui'
import { useAppShellContext } from '@/context/AppShellContext'
import { artifactsAtom } from '@/atoms/artifacts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { answerDraft, blockDraft, isValidArtifactName, type SaveDraft } from './save-as-artifact-model'
import { ArtifactPanelContext, openArtifact } from './artifact-open'
import { useArtifactRights } from '@/hooks/useArtifactRights'
import { useSameOpening } from '@/hooks/useTypedOn'
import { SavingFields } from '@/components/ui/saving-fields'

export function SaveAsArtifactProvider({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation()
  const { activeWorkspaceId } = useAppShellContext()
  const artifacts = useAtomValue(artifactsAtom)
  const artifactsRef = React.useRef(artifacts)
  artifactsRef.current = artifacts
  const [draft, setDraft] = React.useState<SaveDraft | null>(null)
  // ART-37: with artifacts off there is no Save as artifact, nor for a viewer of a shared workspace
  const { mayMake } = useArtifactRights()

  const value = React.useMemo<ChatSaveAsArtifact>(() => ({
    saveAnswer: target => setDraft(answerDraft(target, artifactsRef.current)),
    saveBlock: (target, request) => {
      const next = blockDraft(target, request, artifactsRef.current)
      if (next) setDraft(next)
      else toast.error(t('artifacts.save.nothing'))
    },
  }), [t])

  return (
    <ChatSaveAsArtifactContext.Provider value={activeWorkspaceId && mayMake ? value : null}>
      {children}
      {draft && activeWorkspaceId && (
        <SaveAsArtifactDialog workspaceId={activeWorkspaceId} draft={draft} onClose={() => setDraft(null)} />
      )}
    </ChatSaveAsArtifactContext.Provider>
  )
}

function SaveAsArtifactDialog({ workspaceId, draft, onClose }: { workspaceId: string; draft: SaveDraft; onClose: () => void }) {
  const { t } = useTranslation()
  const panel = React.useContext(ArtifactPanelContext)
  const [name, setName] = React.useState(draft.name)
  const [saving, setSaving] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const valid = isValidArtifactName(name)
  const nameId = React.useId()
  const hintId = React.useId()

  const sameOpening = useSameOpening()
  const save = async () => {
    if (!valid || saving) return
    const isThisOne = sameOpening()
    setSaving(true)
    setError(null)
    try {
      const result = await window.electronAPI.saveArtifactFromChat(workspaceId, {
        sessionId: draft.savedFrom.sessionId,
        messageId: draft.savedFrom.messageId,
        ...(draft.savedFrom.block ? { block: draft.savedFrom.block, type: draft.type, content: draft.content } : {}),
        name: name.trim(),
      })
      if (isThisOne()) onClose()
      const target = { id: result.config.id, version: result.version }
      toast.success(
        result.created
          ? t('artifacts.save.saved', { name: result.config.name })
          : t('artifacts.save.savedVersion', { name: result.config.name, n: result.version }),
        { action: { label: t('artifacts.card.open'), onClick: () => openArtifact(target, panel) } },
      )
    } catch (err) {
      setError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err))
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent className="sm:max-w-md" data-testid="save-artifact-dialog" data-type={draft.type}>
        <DialogHeader>
          <DialogTitle>{t('artifacts.save.title')}</DialogTitle>
          <DialogDescription>
            {draft.existing
              ? t('artifacts.save.again', { name: draft.existing.name, n: draft.existing.currentVersion + 1 })
              : t('artifacts.save.description', { type: t(`artifacts.type.${draft.type}`) })}
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={event => {
            event.preventDefault()
            void save()
          }}
          className="flex flex-col gap-1.5"
        >
          <label htmlFor={nameId} className="text-label font-medium text-foreground">{t('artifacts.save.nameLabel')}</label>
          <SavingFields saving={saving}>
          <Input
            id={nameId}
            autoFocus
            value={name}
            maxLength={80}
            aria-describedby={hintId}
            aria-invalid={!valid || undefined}
            data-testid="save-artifact-name"
            onChange={event => setName(event.target.value)}
          />
          </SavingFields>
          <p id={hintId} className={valid ? 'text-label-sm text-tertiary' : 'text-label-sm text-destructive'}>
            {t('artifacts.save.nameHint')}
          </p>
          {error && <p role="alert" className="text-label-sm text-destructive" data-testid="save-artifact-error">{error}</p>}
          <DialogFooter className="mt-3">
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={saving || !valid} data-testid="save-artifact-confirm">
              {draft.existing ? t('artifacts.save.saveVersion', { n: draft.existing.currentVersion + 1 }) : t('artifacts.save.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
