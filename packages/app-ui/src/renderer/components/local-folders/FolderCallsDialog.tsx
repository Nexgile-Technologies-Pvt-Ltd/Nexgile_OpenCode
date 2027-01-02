/** What chats in the cloud did on this computer, and what was refused (CLI-7). The list is on this computer only. */
import * as React from 'react'
import { useAtomValue } from 'jotai'
import { useTranslation } from 'react-i18next'
import type { FolderCall } from '@nexgile/shared/local-folders'
import { localFoldersAtom } from '@/atoms/local-folders'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useRegisterModal } from '@/context/ModalContext'
import { cn } from '@/lib/utils'
import { agoWords, callWords, cameWords } from '@nexgile/shared/local-folders/words'
import { useMoreLines } from '@nexgile/ui/page-search'

/** So many at first, and with each press. */
const SHOWN = 50

export const callsWith = (calls: readonly FolderCall[], words: string): readonly FolderCall[] => {
  const wanted = words.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  return wanted.length === 0 ? calls : calls.filter(one => { const text = `${one.about} ${one.chat} ${one.workspace}`.toLocaleLowerCase(); return wanted.every(word => text.includes(word)) })
}

/** All of them, with the newest as they are now: those come with each call. */
export const withNewest = (newest: readonly FolderCall[], all: readonly FolderCall[]): readonly FolderCall[] => {
  const ids = new Set(newest.map(one => one.id))
  return [...newest, ...all.filter(one => !ids.has(one.id))]
}

export default function FolderCallsDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  useRegisterModal(true, onClose)
  const { calls: newest } = useAtomValue(localFoldersAtom)
  const [all, setAll] = React.useState<readonly FolderCall[]>([])
  React.useEffect(() => {
    let isHere = true
    void window.electronAPI.getLocalFolderCalls().then(read => { if (isHere) setAll(read) }, () => {})
    return () => { isHere = false }
  }, [])
  const calls = React.useMemo(() => withNewest(newest, all), [newest, all])
  const [words, setWords] = React.useState('')
  const [most, setMost] = useMoreLines(SHOWN)
  const found = React.useMemo(() => callsWith(calls, words), [calls, words])
  return (
    <Dialog open onOpenChange={next => { if (!next) onClose() }}>
      <DialogContent className="sm:max-w-[640px]" data-testid="folder-calls">
        <DialogHeader>
          <DialogTitle>{t('chat.localFolders.done')}</DialogTitle>
          <DialogDescription>{t('chat.localFolders.calls.about')}</DialogDescription>
        </DialogHeader>
        <Input type="search" value={words} onChange={event => { setWords(event.target.value); setMost(SHOWN) }} placeholder={t('chat.localFolders.calls.search')} aria-label={t('chat.localFolders.calls.search')} />
        <p role="status" className="text-label-sm text-secondary">{found.length === 0 ? t(calls.length === 0 ? 'chat.localFolders.calls.none' : 'chat.localFolders.calls.noMatch') : t('chat.localFolders.calls.count', { count: found.length })}</p>
        <div className="max-h-[50vh] min-w-0 overflow-y-auto" tabIndex={0} role="region" aria-label={t('chat.localFolders.done')}>
          <ul className="flex min-w-0 flex-col">
            {found.slice(0, most).map(call => {
              const came = cameWords(call, t)
              return (
                <li key={`${call.id} ${call.at}`} className="flex min-w-0 flex-col gap-0.5 border-b border-border py-2 last:border-b-0" data-state={call.state}>
                  <span className={cn('min-w-0 text-label break-all', call.kind === 'run' && 'font-mono text-label-sm')}>{callWords(call, t)}</span>
                  {came && <span className="text-label-sm text-foreground">{came}</span>}
                  <span className="text-label-sm break-words text-secondary">{[call.chat || t('chat.localFolders.aChat'), call.workspace, agoWords(call.at, t)].filter(Boolean).join(' · ')}</span>
                </li>
              )
            })}
          </ul>
          {found.length > most && <Button type="button" variant="secondary" className="my-2" onClick={() => setMost(current => current + SHOWN)}>{t('chat.localFolders.calls.more')}</Button>}
        </div>
      </DialogContent>
    </Dialog>
  )
}
