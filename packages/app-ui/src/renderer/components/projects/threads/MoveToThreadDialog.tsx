/**
 * **Move This Chat to a Thread** (THR-11, issue #152), from a chat's … menu or the command palette:
 * the chat on screen becomes a thread of the project that holds its folder (picked here when
 * several do). The folder's uncommitted changes go with it into a new worktree on a branch started
 * from the branch the folder is on, then leave the folder; they are saved in the repository first,
 * so a step that fails loses nothing. Refused while the chat works, for a folder on no branch,
 * and when a changed file is unsaved in an editor.
 */

import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAtom, useSetAtom } from 'jotai'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { SettingsMenuSelect } from '@/components/settings'
import { navigateFromHere, routes } from '@/lib/navigate'
import { unsavedEditorPaths } from '@/lib/workbench-bridge'
import { moveChatToThreadRequestAtom, projectOpenThreadAtom, projectPageOpenTabsAtom } from '@/atoms/project-page'
import { MOVE_REFUSAL_KEYS, type MoveToThreadTargets } from '@nexgile/shared/threads/review'
import { refusalAfterPick } from './move-refusal'

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

export function MoveToThreadDialog({ workspaceId }: { workspaceId: string | null }) {
  const { t } = useTranslation()
  const [request, setRequest] = useAtom(moveChatToThreadRequestAtom)
  const setPanes = useSetAtom(projectOpenThreadAtom)
  const setTabs = useSetAtom(projectPageOpenTabsAtom)
  const [targets, setTargets] = useState<MoveToThreadTargets | null>(null)
  const [project, setProject] = useState('')
  const [refusal, setRefusal] = useState<string | null>(null)
  const [moving, setMoving] = useState(false)
  const sessionId = request?.sessionId ?? null

  useEffect(() => {
    setTargets(null)
    setRefusal(null)
    setProject('')
    if (!sessionId || !workspaceId) return
    let live = true
    window.electronAPI.threads.getMoveTargets(workspaceId, sessionId).then((found) => {
      if (!live) return
      setTargets(found)
      setProject(found.projects[0]?.id ?? '')
      if (found.refusal) setRefusal(t(MOVE_REFUSAL_KEYS[found.refusal], { folder: found.folder ?? '', files: '', detail: '' }))
    }).catch((err: unknown) => { if (live) setRefusal(errorText(err)) })
    return () => { live = false }
  }, [sessionId, workspaceId, t])

  const close = () => { if (!moving) setRequest(null) }
  const move = async () => {
    if (!sessionId || !workspaceId || !project || moving) return
    setMoving(true)
    setRefusal(null)
    const goFromHere = navigateFromHere()
    try {
      const result = await window.electronAPI.threads.moveChatToThread(workspaceId, sessionId, project, unsavedEditorPaths())
      if (result.outcome === 'refused') {
        setRefusal(t(MOVE_REFUSAL_KEYS[result.reason], { folder: targets?.folder ?? '', files: (result.files ?? []).join(', '), detail: result.detail ?? '' }))
        return
      }
      const stayed = result.stayed ?? []
      toast.success(t('threads.move.done', { count: result.files.length }), stayed.length ? {
        description: t('threads.move.stayed', { files: stayed.slice(0, 5).join(', ') + (stayed.length > 5 ? ', …' : '') }),
        duration: 15_000,
      } : undefined)
      setRequest(null)
      // The project opens on its chat, with the new thread's pane.
      setPanes(prev => ({ ...prev, [result.projectSlug]: { threadId: result.threadId } }))
      setTabs(prev => ({ ...prev, [result.projectSlug]: 'chat' }))
      goFromHere(routes.view.projects(result.projectSlug))
    } catch (err) {
      setRefusal(errorText(err))
    } finally {
      setMoving(false)
    }
  }

  const blocked = !!targets?.refusal
  return (
    <Dialog open={!!sessionId} onOpenChange={(open) => { if (!open) close() }}>
      <DialogContent data-testid="move-to-thread-dialog">
        <DialogHeader>
          <DialogTitle>{t('threads.move.title')}</DialogTitle>
          <DialogDescription>{t('threads.move.description')}</DialogDescription>
        </DialogHeader>
        {targets === null && !refusal ? (
          <div className="flex items-center gap-2 text-label text-tertiary" role="status">
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
            {t('threads.move.checking')}
          </div>
        ) : (
          <div className="space-y-2 text-label">
            {targets?.folder && <div className="text-secondary">{targets.branch ? t('threads.move.folder', { folder: targets.folder, branch: targets.branch }) : t('threads.move.folderOnly', { folder: targets.folder })}</div>}
            {targets && targets.projects.length > 1 && (
              <SettingsMenuSelect
                aria-label={t('threads.move.project')}
                value={project}
                options={targets.projects.map(p => ({ value: p.id, label: p.name }))}
                onValueChange={(id) => {
                  setProject(id)
                  setRefusal(shown => refusalAfterPick(targets, shown))
                }}
              />
            )}
            {targets && targets.projects.length === 1 && (
              <div data-testid="move-to-thread-project">{t('threads.move.into', { project: targets.projects[0]!.name })}</div>
            )}
            {refusal && <div className="text-destructive" role="alert" data-testid="move-to-thread-refusal">{refusal}</div>}
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={close} disabled={moving}>{t('common.cancel')}</Button>
          <Button onClick={() => void move()} disabled={!project || moving || (blocked && targets?.refusal !== 'working')} data-testid="move-to-thread-confirm">
            {moving && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
            {t('threads.move.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
