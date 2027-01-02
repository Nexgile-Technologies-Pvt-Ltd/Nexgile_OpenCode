/**
 * "The cloud may use a folder of this computer" (CLI-7, docs/desktop/share-a-folder.md): which folders, what is allowed, until when, what was used last, and Stop.
 * It stands in the panel "Go on in the cloud" and in Settings, Account, Nexgile Cloud, and only in the desktop app.
 */
import * as React from 'react'
import { useAtomValue } from 'jotai'
import { useTranslation } from 'react-i18next'
import { lazyPart } from '@nexgile/ui/lazy-part'
import type { FolderOffer, FolderShare } from '@nexgile/shared/local-folders'
import { localFoldersAtom } from '@/atoms/local-folders'
import { messageOf } from '@/components/chat-to-cloud/parts'
import { Button } from '@/components/ui/button'
import { useFolderPlaces } from '@/hooks/useLocalFolders'
import { useHomeFolder, withTilde } from '@/hooks/useHomeFolder'
import { cn } from '@/lib/utils'
import { agoWords, callWords, cameWords, END_WORDS, untilWords } from '@nexgile/shared/local-folders/words'

const ShareFoldersDialog = lazyPart(() => import('./ShareFoldersDialog'))
const FolderCallsDialog = lazyPart(() => import('./FolderCallsDialog'))

/** What is said a moment ago gets older while somebody looks. */
const MINUTE_MS = 60_000

function useMinute(): void {
  const [, tick] = React.useReducer((count: number) => count + 1, 0)
  React.useEffect(() => {
    const timer = setInterval(tick, MINUTE_MS)
    return () => clearInterval(timer)
  }, [])
}

/** `isQuiet`: where it is not what the person came for, it says nothing while no organisation allows it. */
export function LocalFoldersCard({ isQuiet = false, className }: { isQuiet?: boolean; className?: string }) {
  const { t } = useTranslation()
  const { isOffered, share, ended, calls } = useAtomValue(localFoldersAtom)
  const { places, again } = useFolderPlaces()
  const [open, setOpen] = React.useState<'form' | 'calls' | null>(null)
  const [failed, setFailed] = React.useState<string | null>(null)
  const heading = React.useId()
  const title = React.useRef<HTMLHeadingElement>(null)
  useMinute()
  // While the form is open it stays, also when the cloud cannot be asked for a moment or the sign-in ends: what was picked is not lost
  const [atForm, setAtForm] = React.useState<FolderOffer[]>([])
  const offers = places?.state === 'ready' ? places.organisations : open === 'form' ? atForm : []
  if (!isOffered) return null
  const isAllowed = offers.some(one => one.reach !== 'off')
  if (!share && (offers.length === 0 || (isQuiet && !isAllowed))) return null

  const stop = async () => {
    setFailed(null)
    try {
      await window.electronAPI.stopLocalFolders()
      // The button is gone
      title.current?.focus()
    } catch (error) {
      setFailed(messageOf(error))
    }
  }
  const rulesUrl = offers.find(one => one.rulesUrl)?.rulesUrl
  return (
    <section aria-labelledby={heading} className={cn('flex min-w-0 flex-col gap-2 rounded-lg bg-raised p-3 text-label text-foreground shadow-elev-1', className)} data-testid="local-folders" data-shares={share ? '' : undefined}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        {share && <span aria-hidden className={cn('size-2 shrink-0 rounded-full', share.line === 'open' ? 'bg-success' : 'bg-info')} data-testid="local-folders-dot" data-line={share.line} />}
        <h3 id={heading} ref={title} tabIndex={-1} className="min-w-0 flex-1 basis-40 font-semibold outline-none">{t(share ? 'chat.localFolders.title' : 'chat.localFolders.offer')}</h3>
        {share && <Button type="button" variant="danger" onClick={() => void stop()} data-testid="local-folders-stop">{t('chat.localFolders.stop')}</Button>}
      </div>
      {share ? <What share={share} /> : (
        <p className="text-label-sm text-secondary">
          {ended && <span className="mb-1 block text-foreground" role="status" data-testid="local-folders-ended" data-why={ended.why}>{t(END_WORDS[ended.why])}</span>}
          {isAllowed ? t('chat.localFolders.about') : t('chat.localFolders.notAllowed', { organisation: offers.map(one => one.name).join(', ') })}
        </p>
      )}
      {share && share.line !== 'open' && <p className="text-label-sm text-foreground" role="status" data-testid="local-folders-line">{t(share.line === 'outside' ? 'chat.localFolders.outside' : 'chat.localFolders.waits')}</p>}
      {share && (
        <p className="text-label-sm break-words text-secondary" data-testid="local-folders-last">
          {calls[0] ? `${lastWords(calls[0], t)} ` : ''}{t('chat.localFolders.onlyYours')}
        </p>
      )}
      {failed && <p role="alert" className="text-label-sm text-destructive">{failed}</p>}
      <div className="flex flex-wrap gap-2 empty:hidden">
        {isAllowed && <Button type="button" variant="secondary" onClick={() => { again(); setAtForm(offers); setOpen('form') }} data-testid="local-folders-choose">{t(share ? 'chat.localFolders.change' : 'chat.localFolders.allow')}</Button>}
        {!isAllowed && !share && rulesUrl && <Button type="button" variant="secondary" onClick={() => void window.electronAPI.openUrl(rulesUrl)}>{t('chat.localFolders.toRule')}</Button>}
        {calls.length > 0 && <Button type="button" variant="ghost" onClick={() => setOpen('calls')} data-testid="local-folders-calls">{t('chat.localFolders.done')}</Button>}
      </div>
      <React.Suspense fallback={null}>
        {open === 'form' && <ShareFoldersDialog offers={offers} share={share} onClose={() => setOpen(null)} />}
        {open === 'calls' && <FolderCallsDialog onClose={() => setOpen(null)} />}
      </React.Suspense>
    </section>
  )
}

/** "Read budget.xlsx for “Numbers for Monday”, 2 minutes ago." */
function lastWords(call: Parameters<typeof cameWords>[0] & Parameters<typeof callWords>[0] & { chat: string; at: number }, t: ReturnType<typeof useTranslation>['t']): string {
  const came = cameWords(call, t)
  const what = came ? `${callWords(call, t, true)} (${came})` : callWords(call, t, true)
  return t('chat.localFolders.last', { what, chat: call.chat || t('chat.localFolders.aChat'), ago: agoWords(call.at, t) })
}

function What({ share }: { share: FolderShare }) {
  const { t } = useTranslation()
  const home = useHomeFolder()
  const rows: Array<{ key: string; name: React.ReactNode; is: string }> = [
    ...share.folders.map(folder => ({
      key: folder.path,
      name: <span className="font-mono text-label-sm break-all">{withTilde(folder.path, home)}</span>,
      is: folder.isThere ? t(folder.write ? 'chat.localFolders.readWrite' : 'chat.localFolders.readOnly') : t('chat.localFolders.gone'),
    })),
    { key: ' commands', name: t('chat.localFolders.commands'), is: t(share.mayRun ? 'chat.localFolders.asksEachTime' : 'chat.localFolders.notAllowedHere') },
    ...(share.asksBeforeWrite ? [{ key: ' changes', name: t('chat.localFolders.changes'), is: t('chat.localFolders.asksEachTime') }] : []),
    { key: ' until', name: t('chat.localFolders.until.label'), is: untilWords(share.until, t) },
    { key: ' organisation', name: t('chat.localFolders.for'), is: share.organisation.name },
  ]
  return (
    <dl className="flex min-w-0 flex-col">
      {rows.map(({ key, name, is }) => (
        <div key={key} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 border-b border-border py-1.5 last:border-b-0">
          <dt className="min-w-0 break-words">{name}</dt>
          <dd className="min-w-0 text-label-sm break-words text-secondary">{is}</dd>
        </div>
      ))}
    </dl>
  )
}
