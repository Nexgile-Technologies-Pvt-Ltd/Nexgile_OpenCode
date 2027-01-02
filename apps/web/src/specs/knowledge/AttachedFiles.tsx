/**
 * DRD-11: a saved email and the files that were attached to it name each other. An attached file says which email it came
 * with, and an email has a button that lists its files, read when it is opened. Each name is a button that shows that
 * file's row (`onShow`). Names are text, never HTML.
 */
import { LoadingStatus } from '../../shell/LoadingState'
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, Paperclip } from 'lucide-react'
import type { KnowledgeFile, KnowledgeFileRef } from '@nexgile/platform-client'
import { useKeptOpen } from '../../shell/kept-place'

const NAME = 'min-h-6 min-w-0 break-all text-left underline underline-offset-2'

interface AttachedFilesProps {
  file: Pick<KnowledgeFile, 'id' | 'name' | 'attachedTo' | 'attachedFiles'>
  /** The files attached to it now; rejects when they cannot be read. */
  load(): Promise<KnowledgeFileRef[]>
  onShow(file: KnowledgeFileRef): void
}

export function AttachedFiles({ file, load, onShow }: AttachedFilesProps) {
  const { t } = useTranslation()
  const id = useId()
  const [open, setOpen] = useKeptOpen(`attached.${file.id}`)
  const { attachedTo, attachedFiles } = file
  if (!attachedTo && attachedFiles === 0) return null
  return (
    <div className="flex min-w-0 flex-col items-start gap-1 text-label-sm" data-knowledge-attached="">
      {attachedTo && (
        <p className="flex min-w-0 items-start gap-1.5 text-foreground/70" data-knowledge-attached-to={attachedTo.id}>
          <Paperclip aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0">
            {t('specs.knowledge.attached.to')}{' '}
            <button type="button" className={NAME} onClick={() => onShow(attachedTo)}>
              {attachedTo.name}
            </button>
          </span>
        </p>
      )}
      {attachedFiles > 0 && (
        <button type="button" className="flex min-h-6 items-center gap-1.5 text-foreground/70 hover:text-foreground" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls={`${id}-files`} data-knowledge-attached-toggle="">
          <Paperclip aria-hidden="true" className="size-4 shrink-0" />
          {t('specs.knowledge.attached.show', { count: attachedFiles })}
          <ChevronDown aria-hidden="true" className={`size-4 shrink-0 ${open ? 'rotate-180' : ''}`} />
        </button>
      )}
      {attachedFiles > 0 && open && <FileNames key={attachedFiles} id={`${id}-files`} label={t('specs.knowledge.attached.listOf', { name: file.name })} load={load} onShow={onShow} />}
    </div>
  )
}

function FileNames({ id, label, load, onShow }: Pick<AttachedFilesProps, 'load' | 'onShow'> & { id: string; label: string }) {
  const { t } = useTranslation()
  const [files, setFiles] = useState<KnowledgeFileRef[] | 'loading' | 'failed'>('loading')
  useEffect(() => {
    let live = true
    load().then(
      (found) => live && setFiles(found),
      () => live && setFiles('failed'),
    )
    return () => {
      live = false
    }
    // once each time the list is opened or its number changes, whatever the parent passes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  if (files === 'loading') return <LoadingStatus id={id}>{t('specs.knowledge.loading')}</LoadingStatus>
  if (files === 'failed') return <p id={id} role="alert" className="text-destructive">{t('specs.knowledge.attached.failed')}</p>
  return (
    <ul id={id} aria-label={label} className="flex min-w-0 flex-col gap-1 pl-5" data-knowledge-attached-files="">
      {files.map((f) => (
        <li key={f.id}>
          <button type="button" className={NAME} onClick={() => onShow(f)} data-knowledge-attached-file={f.id}>
            {f.name}
          </button>
        </li>
      ))}
    </ul>
  )
}
