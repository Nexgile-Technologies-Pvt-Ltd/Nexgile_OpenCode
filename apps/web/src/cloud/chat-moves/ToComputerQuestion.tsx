/**
 * "Go on on my computer" in the web app (CLI-6, docs/cloud/move-a-chat.md). A browser can write no folder: a link opens the desktop app, which asks where the
 * chat goes. Without the desktop app there are its page, the branch, and the chat as a file.
 */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Copy, Download, FileDown, MonitorDown } from 'lucide-react'
import type { ChatMoveLookAnswer } from '@nexgile/platform-client'
import { cloudChatLink } from '@nexgile/shared/chat-moves/to-computer'
import { getNexgileDownloadUrl } from '@nexgile/shared/nexgile-services'
import { Again, Note, useAnswer, Waiting } from '@/components/chat-to-cloud/parts'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { TypedTextTrans } from '@/components/ui/typed-text-trans'
import { useRegisterModal } from '@/context/ModalContext'
import { exportChatMarkdown } from '@/hooks/export-chat'
import { cn } from '@/lib/utils'
import { reasonOf } from '../../shell/errors'
import { branchCommands, repositoryOf } from './commands'
import type { ComputerPlace } from './host-computer'

const CODE = { code: <code className="break-words font-mono text-label-sm" /> }
const ASK_AGAIN_MS = 3_000

export default function ToComputerQuestion({ place, chatId, onClose }: { place: ComputerPlace; chatId: string; onClose: () => void }) {
  const { t } = useTranslation()
  const [wasOpened, setOpened] = useState(false)
  const [isSaving, setSaving] = useState(false)
  useRegisterModal(true, onClose)
  const link = cloudChatLink({ address: window.location.origin, organisation: place.orgSlug, workspaceId: place.workspaceId, chatId })
  const save = async () => {
    setSaving(true)
    await exportChatMarkdown(chatId, t)
    setSaving(false)
  }
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent className="sm:max-w-[520px]" data-testid="to-computer-question">
        <DialogHeader>
          <DialogTitle>{t('chat.toComputer.title')}</DialogTitle>
          <DialogDescription>{t('cloud.toComputer.about')}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col items-start gap-2">
            <p className="hidden text-label text-secondary pointer-coarse:block">{t('cloud.toComputer.phone')}</p>
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="primary" size="lg" className="max-sm:min-h-11 pointer-coarse:min-h-11">
                <a href={link} onClick={() => setOpened(true)} data-testid="to-computer-open"><MonitorDown aria-hidden="true" className="size-4" />{t('cloud.toComputer.open')}</a>
              </Button>
              <Button asChild variant={wasOpened ? 'secondary' : 'ghost'} size="lg" className="max-sm:min-h-11 pointer-coarse:min-h-11">
                <a href={getNexgileDownloadUrl()} target="_blank" rel="noopener noreferrer"><Download aria-hidden="true" className="size-4" />{t('cloud.toComputer.install')}</a>
              </Button>
            </div>
            <p role="status" className={cn('text-label-sm text-secondary', !wasOpened && 'sr-only')}>{wasOpened ? t('cloud.toComputer.opened') : ''}</p>
          </div>
          <section aria-labelledby={`${chatId}-without`} className="flex flex-col gap-3 border-t border-subtle pt-3">
            <h3 id={`${chatId}-without`} className="text-label font-medium text-foreground">{t('cloud.toComputer.without')}</h3>
            <div className="flex flex-col gap-1.5">
              <h4 className="text-label-sm font-medium text-secondary">{t('cloud.toComputer.branch')}</h4>
              <Branch place={place} chatId={chatId} />
            </div>
            <div className="flex flex-col items-start gap-1.5">
              <h4 className="text-label-sm font-medium text-secondary">{t('cloud.toComputer.file')}</h4>
              <p className="text-label text-foreground">{t('cloud.toComputer.fileAbout')}</p>
              <Button type="button" size="sm" variant="secondary" disabled={isSaving} onClick={() => void save()} className="max-sm:min-h-11 pointer-coarse:min-h-11"><FileDown aria-hidden="true" className="size-3.5" />{t('cloud.toComputer.saveFile')}</Button>
            </div>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** The chat's branch, with what is only in the workspace so far. */
function Branch({ place: { client, orgId, workspaceId }, chatId }: { place: ComputerPlace; chatId: string }) {
  const { t } = useTranslation()
  // An older workspace, or one that did not hear yet that this was turned on, does not know the question: that is not a folder that changed
  const [answer, lookAgain] = useAnswer<ChatMoveLookAnswer | { state: 'outdated' }>(useCallback(() => client.call('chatMoves.look', { params: { orgId, workspaceId }, body: { chatId } }).catch((error: unknown) => {
    if (reasonOf(error) === 'workspace_outdated') return { state: 'outdated' as const }
    throw error
  }), [client, orgId, workspaceId, chatId]))
  const [isCopied, setCopied] = useState(false)
  const said = answer.state === 'ready' ? answer.value : null
  useEffect(() => {
    if (said?.state !== 'starting') return
    const timer = setTimeout(lookAgain, ASK_AGAIN_MS)
    return () => clearTimeout(timer)
  }, [said, lookAgain])

  if (answer.state === 'failed') return <Note>{t('chat.toComputer.problem.folder')}<Again onClick={lookAgain} /></Note>
  if (said?.state === 'outdated') return <Note>{t('chat.toComputer.problem.workspaceOutdated')}<Again onClick={lookAgain} /></Note>
  if (said?.state !== 'ready') return <Waiting>{t('chat.toComputer.looking')}</Waiting>
  const repository = repositoryOf(said.look)
  if (!repository) return <p className="text-label text-foreground">{t('cloud.toComputer.noFolder')}</p>
  if (repository.branch === null) return <p className="break-words text-label text-foreground"><TypedTextTrans i18nKey="cloud.toComputer.noBranch" values={{ folder: repository.name }} components={CODE} /></p>
  const commands = branchCommands(repository.branch)
  const copy = async () => {
    await navigator.clipboard.writeText(commands)
    setCopied(true)
  }
  return (
    <div className="flex flex-col items-start gap-1.5" data-testid="to-computer-branch">
      <p className="break-words text-label text-foreground"><TypedTextTrans i18nKey="cloud.toComputer.branchIs" values={{ branch: repository.branch, folder: repository.name }} components={CODE} /></p>
      <pre className="w-full whitespace-pre-wrap break-all rounded-md bg-sunken px-3 py-2 font-mono text-label-sm text-foreground">{commands}</pre>
      <Button type="button" size="sm" variant="secondary" onClick={() => void copy()} className="max-sm:min-h-11 pointer-coarse:min-h-11">
        {isCopied ? <Check aria-hidden="true" className="size-3.5" /> : <Copy aria-hidden="true" className="size-3.5" />}{t(isCopied ? 'cloud.toComputer.copied' : 'cloud.toComputer.copyCommands')}
      </Button>
      {repository.commits > 0 && <Note>{t('cloud.toComputer.onlyThere', { count: repository.commits })}</Note>}
      {repository.fileCount > 0 && <Note>{t('cloud.toComputer.changedThere', { count: repository.fileCount })}</Note>}
    </div>
  )
}
