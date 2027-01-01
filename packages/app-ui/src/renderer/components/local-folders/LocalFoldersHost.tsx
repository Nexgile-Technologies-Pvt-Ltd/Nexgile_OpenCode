/**
 * A chat in the cloud wants to run a command, or to change a file, on this computer (CLI-7): asked in every window of the desktop app, whatever is open there. The
 * first answer counts, and closes it in the others.
 */
import * as React from 'react'
import { useAtomValue } from 'jotai'
import { useTranslation } from 'react-i18next'
import type { FolderQuestion } from '@nexgile/shared/local-folders'
import { localFoldersAtom } from '@/atoms/local-folders'
import { messageOf } from '@/components/chat-to-cloud/parts'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useRegisterModal } from '@/context/ModalContext'
import { useWatchLocalFolders } from '@/hooks/useLocalFolders'
import { useHomeFolder, withTilde } from '@/hooks/useHomeFolder'
import { untilWords } from '@nexgile/shared/local-folders/words'

/** Whoever is typing when the question comes does not answer it with the next key. */
const HOLD_MS = 800

export function LocalFoldersHost() {
  useWatchLocalFolders()
  const { questions } = useAtomValue(localFoldersAtom)
  const question = questions[0]
  return question ? <Question key={question.id} question={question} more={questions.length - 1} /> : null
}

function Question({ question, more }: { question: FolderQuestion; more: number }) {
  const { t } = useTranslation()
  const home = useHomeFolder()
  const box = React.useRef<HTMLDivElement>(null)
  const [isHeld, setHeld] = React.useState(true)
  const [isBusy, setBusy] = React.useState(false)
  const [failed, setFailed] = React.useState<string | null>(null)
  React.useEffect(() => {
    const timer = setTimeout(() => setHeld(false), HOLD_MS)
    return () => clearTimeout(timer)
  }, [])
  const answer = async (says: 'yes' | 'no') => {
    if (isBusy) return
    setBusy(true)
    setFailed(null)
    try {
      await window.electronAPI.answerLocalFolders(question.id, says)
    } catch (error) {
      setFailed(messageOf(error))
      setBusy(false)
    }
  }
  const isRun = question.kind === 'run'
  const chat = question.chat || t('chat.localFolders.aChat')
  useRegisterModal(true, () => void answer('no'))
  return (
    <Dialog open onOpenChange={open => { if (!open) void answer('no') }}>
      <DialogContent
        ref={box} role="alertdialog" className="sm:max-w-[560px]" tabIndex={-1} data-testid="folder-question" data-kind={question.kind}
        onOpenAutoFocus={event => { event.preventDefault(); box.current?.focus() }}
        // A click beside it is no answer
        onInteractOutside={event => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{t(isRun ? 'chat.localFolders.question.run' : question.isNew ? 'chat.localFolders.question.create' : 'chat.localFolders.question.write')}</DialogTitle>
          <DialogDescription className="break-words">{t('chat.localFolders.question.from', { chat, workspace: question.workspace })}</DialogDescription>
        </DialogHeader>
        <pre className="max-h-[40vh] min-w-0 overflow-auto rounded-lg bg-fill-hover p-3 font-mono text-label-sm break-all whitespace-pre-wrap text-foreground" tabIndex={0} aria-label={t(isRun ? 'chat.localFolders.question.command' : 'chat.localFolders.question.file')} data-testid="folder-question-about">{isRun ? question.about : withTilde(question.about, home)}</pre>
        <div className="flex min-w-0 flex-col gap-1 text-label-sm text-secondary">
          {isRun && <p className="break-all">{t('chat.localFolders.question.in', { folder: withTilde(question.folder, home) })}</p>}
          {isRun && <p className={question.isSandboxed ? undefined : 'text-foreground'}>{t(question.isSandboxed ? 'chat.localFolders.question.kept' : 'chat.localFolders.question.notKept')}</p>}
          {question.isProtected && <p className="text-foreground">{t('chat.localFolders.question.protected')}</p>}
          <p>{t('chat.localFolders.question.until', { time: untilWords(question.until, t) })}{more > 0 && ` ${t('chat.localFolders.question.more', { count: more })}`}</p>
        </div>
        {failed && <p role="alert" className="text-label-sm text-destructive">{failed}</p>}
        <DialogFooter>
          <Button type="button" variant="ghost" size="lg" disabled={isBusy} onClick={() => void answer('no')} data-testid="folder-question-no">{t('chat.localFolders.question.no')}</Button>
          <Button type="button" size="lg" disabled={isBusy || isHeld} onClick={() => void answer('yes')} data-testid="folder-question-yes">{t(isRun ? 'chat.localFolders.question.yesRun' : 'chat.localFolders.question.yesWrite')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
