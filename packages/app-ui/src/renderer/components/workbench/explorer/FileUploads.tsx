/**
 * The files that are on their way from the person's computer into a folder of the workspace (SHW-8), above the tree of the Explorer: how far each one
 * is, what happened to the line, Pause and Go on; and what one file may have at most and how much room there is, before anything is sent.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import type { FileUpload, FileUploadRoom, HostFileUploads } from '@/host'
import { Button } from '@/components/ui/button'
import { binaryShare, binarySize } from '@/lib/binary-size'
import { getPathBasename } from '@/lib/platform'
import { cn } from '@/lib/utils'

const SMALL = 'h-6 shrink-0 px-2 text-[0.6875rem]'

function useLimitWords(room: FileUploadRoom): { most: string; ofOrg: string | null; free: string | null } {
  const { t, i18n } = useTranslation()
  const language = i18n.resolvedLanguage
  return {
    most: t('workbench.explorer.add.most', { limit: binarySize(room.maxBytes, language) }),
    ofOrg: room.isOrgLimit ? t('workbench.explorer.add.orgLimit', { limit: binarySize(room.maxBytes, language) }) : null,
    free: room.freeBytes === null ? null : t('workbench.explorer.add.free', { size: binarySize(room.freeBytes, language) }),
  }
}

/** What stands under the name of a file. */
function useStateWords(upload: FileUpload): string {
  const { t, i18n } = useTranslation()
  const share = binaryShare(upload.sent, upload.size, i18n.resolvedLanguage)
  const sent = upload.parts > 1
    ? t('workbench.explorer.add.sentInParts', { ...share, part: upload.part, parts: upload.parts })
    : t('workbench.explorer.add.sent', share)
  if (upload.needsFile) return t('workbench.explorer.add.needsFile')
  if (upload.isPaused && upload.step !== 'importing' && upload.step !== 'done') return upload.sent > 0 ? `${sent} · ${t('workbench.explorer.add.paused')}` : t('workbench.explorer.add.paused')
  switch (upload.step) {
    case 'waits': return t('workbench.explorer.add.waits')
    case 'hashing': return t('workbench.explorer.add.hashing', { percent: upload.percent })
    case 'sending': return sent
    case 'checking': return t('workbench.explorer.add.checking')
    case 'importing': return t('workbench.explorer.add.importing')
    case 'done': return upload.addedAs && getPathBasename(upload.addedAs) !== upload.name
      ? t('workbench.explorer.add.addedAs', { name: getPathBasename(upload.addedAs) })
      : t('workbench.explorer.add.added')
  }
}

function UploadCard({ upload, room, host }: { upload: FileUpload; room: FileUploadRoom | null; host: HostFileUploads }) {
  const { t, i18n } = useTranslation()
  const words = useStateWords(upload)
  const input = React.useRef<HTMLInputElement>(null)
  const { problem, note } = upload
  const isLarge = upload.parts > 1 || upload.needsFile
  const canPause = !problem && !upload.needsFile && (upload.step === 'waits' || upload.step === 'hashing' || upload.step === 'sending') && upload.size > 0
  const percent = upload.step === 'sending' || (upload.isPaused && upload.sent > 0) ? Math.floor((upload.sent / Math.max(1, upload.size)) * 100) : upload.step === 'waits' ? 0 : upload.percent
  const line = upload.isLineGone
    ? t('workbench.explorer.add.lineGone')
    : note
      ? `${t('workbench.explorer.add.lineWasGone', { count: note.seconds })}${note.again.length === 0 ? '' : ` ${note.again.length === 1 ? t('workbench.explorer.add.onePartAgain', { part: note.again[0] }) : t('workbench.explorer.add.partsAgain', { count: note.again.length })}`}`
      : null
  const free = isLarge && !problem && room?.freeBytes != null ? t('workbench.explorer.add.free', { size: binarySize(room.freeBytes, i18n.resolvedLanguage) }) : null
  return (
    <li className="flex flex-col gap-1.5 rounded-md border border-separator bg-raised p-2 text-xs" data-testid="file-upload" data-step={upload.step} data-upload={upload.id}>
      <div className="flex items-center gap-1">
        <span className="min-w-0 flex-1 truncate font-medium" title={`${upload.name}\n${upload.folder}`}>{upload.name}</span>
        {canPause && (
          <Button variant="secondary" size="sm" className={SMALL} aria-label={t(upload.isPaused ? 'workbench.explorer.add.goOnNamed' : 'workbench.explorer.add.pauseNamed', { name: upload.name })} onClick={() => (upload.isPaused ? host.goOn(upload.id) : host.pause(upload.id))}>
            {t(upload.isPaused ? 'workbench.explorer.add.goOn' : 'workbench.explorer.add.pause')}
          </Button>
        )}
        {upload.needsFile && (
          <>
            <Button variant="secondary" size="sm" className={SMALL} aria-label={t('workbench.explorer.add.chooseNamed', { name: upload.name })} onClick={() => input.current?.click()}>{t('workbench.explorer.add.choose')}</Button>
            <input
              ref={input}
              type="file"
              className="hidden"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file) host.choose(upload.id, file)
              }}
            />
          </>
        )}
        {problem?.canRetry && !upload.needsFile && (
          <Button variant="secondary" size="sm" className={SMALL} aria-label={t('workbench.explorer.add.retryNamed', { name: upload.name })} onClick={() => host.retry(upload.id)}>{t('workbench.explorer.add.retry')}</Button>
        )}
        {(problem || upload.needsFile || canPause || upload.step === 'checking') && (
          <button type="button" aria-label={t('workbench.explorer.add.removeNamed', { name: upload.name })} title={t('workbench.explorer.add.remove')} className="shrink-0 rounded p-1 text-muted-foreground hover:bg-fill-hover" onClick={() => host.remove(upload.id)}>
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        )}
      </div>
      {problem?.words && <p role="alert" className="break-words text-destructive">{problem.words}</p>}
      {(!problem || upload.needsFile) && (
        <>
          <p className="text-muted-foreground tabular-nums">{words}</p>
          {upload.step !== 'done' && !upload.needsFile && (
            <div className="h-1 overflow-hidden rounded-full bg-fill-pressed" role="progressbar" aria-label={t('workbench.explorer.add.progress', { name: upload.name })} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={words}>
              <div className={cn('h-full rounded-full', upload.isPaused || upload.isLineGone ? 'bg-muted-foreground' : 'bg-accent')} style={{ width: `${percent}%` }} />
            </div>
          )}
          {(line || free) && upload.step !== 'done' && (
            <div className="flex items-baseline gap-2 text-muted-foreground">
              <p role="status" className="min-w-0 flex-1">{line}</p>
              {free && <span className="shrink-0 tabular-nums">{free}</span>}
            </div>
          )}
        </>
      )}
    </li>
  )
}

export function FileUploads({ uploads, room, host }: { uploads: readonly FileUpload[]; room: FileUploadRoom | null; host: HostFileUploads }) {
  const { t } = useTranslation()
  const goesOn = uploads.some((upload) => upload.parts > 1 && upload.step !== 'done' && !upload.problem)
  return (
    <div className="flex max-h-[50%] shrink-0 flex-col gap-1.5 overflow-auto border-b border-separator p-2" data-testid="file-uploads">
      <ul className="flex flex-col gap-1.5" aria-label={t('workbench.explorer.add.list')}>
        {uploads.map((upload) => <UploadCard key={upload.id} upload={upload} room={room} host={host} />)}
      </ul>
      {goesOn && room && <Limits room={room} />}
    </div>
  )
}

function Limits({ room }: { room: FileUploadRoom }) {
  const { t } = useTranslation()
  const { most, ofOrg } = useLimitWords(room)
  return (
    <div className="flex flex-col gap-0.5 rounded-md border border-separator bg-raised p-2 text-xs" data-testid="file-upload-limits">
      <p className="font-medium">{ofOrg ?? most}</p>
      <p className="text-muted-foreground">{t('workbench.explorer.add.closeAnyTime')}</p>
    </div>
  )
}

/** Under the tree, before anything is sent: what one file may have, and how much room there is. */
export function RoomLine({ room }: { room: FileUploadRoom }) {
  const { most, ofOrg, free } = useLimitWords(room)
  return (
    <p className="flex shrink-0 gap-2 border-t border-separator px-3 py-1 text-[0.6875rem] text-muted-foreground" data-testid="file-room">
      <span className="min-w-0 flex-1">{ofOrg ?? most}</span>
      {free && <span className="shrink-0 tabular-nums">{free}</span>}
    </p>
  )
}
