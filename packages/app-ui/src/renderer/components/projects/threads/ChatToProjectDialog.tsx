/**
 * THR-24: the choice behind **Threads: Continue This Chat as a Project**: a new project named after
 * the chat, with its folder, or an existing project. Picking runs the command; the project then
 * opens on its Chat. (Move This Chat to a Thread has its own dialog, THR-11's MoveToThreadDialog.)
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'

export type ChatToProjectRequest = { kind: 'continue'; sessionId: string; title: string; projects: Array<{ id: string; name: string }> }

/** The new project choice (no project id). */
const NEW_PROJECT = '__new__'

export function ChatToProjectDialog({ workspaceId, request, onClose, onDone }: {
  workspaceId: string
  request: ChatToProjectRequest | null
  onClose: () => void
  /** The project to open (on its Chat), and what the person reads. */
  onDone: (projectSlug: string, message: string) => void
}) {
  const { t } = useTranslation()
  const [choice, setChoice] = React.useState<string>(NEW_PROJECT)
  const [busy, setBusy] = React.useState(false)
  React.useEffect(() => {
    if (request) setChoice(NEW_PROJECT)
  }, [request])
  if (!request) return null

  const options = [{ id: NEW_PROJECT, name: t('threads.continueChat.newProject', { title: request.title }) }, ...request.projects]

  const run = async () => {
    setBusy(true)
    try {
      const result = await window.electronAPI.threads.continueChat(workspaceId, request.sessionId, choice === NEW_PROJECT ? {} : { projectId: choice })
      const name = choice === NEW_PROJECT ? request.title : request.projects.find(p => p.id === choice)?.name ?? ''
      onDone(result.projectSlug, t(result.created ? 'threads.continueChat.created' : 'threads.continueChat.carriedOn', { project: name, title: request.title }))
    } catch (err) {
      toast.error(t('threads.continueChat.failed'), { description: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }

  const title = t('threads.continueChat.pickTitle', { title: request.title })
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}>
      <DialogContent className="sm:max-w-md" data-testid="chat-to-project-dialog" data-kind={request.kind}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{t('threads.continueChat.pickDescription')}</DialogDescription>
        </DialogHeader>
        <div role="radiogroup" className="space-y-1" aria-label={title}>
          {options.map(option => (
            <label key={option.id} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-label hover:bg-fill-hover" data-testid="chat-to-project-option" data-project-id={option.id}>
              <input type="radio" name="chat-to-project" value={option.id} checked={choice === option.id} onChange={() => setChoice(option.id)} />
              <span className="min-w-0 break-words">{option.name}</span>
            </label>
          ))}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>{t('common.cancel')}</Button>
          <Button onClick={() => void run()} disabled={busy || !choice} data-testid="chat-to-project-confirm">
            {t('threads.continueChat.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
