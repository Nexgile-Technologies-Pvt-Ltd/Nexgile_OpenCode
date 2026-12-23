/**
 * SRC-6 (#908): who can read a file that a connection copied, in words: "5 people, as in SharePoint". It is asked for when
 * the person opens it, because the answer counts people.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, Users } from 'lucide-react'
import type { KnowledgeFile, KnowledgeFileReaders } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { fileReaders, systemOf } from './readers-model'

export interface FileReadersLineProps {
  file: Pick<KnowledgeFile, 'id' | 'name' | 'projectId' | 'source'>
  load(): Promise<KnowledgeFileReaders | null>
}

/** Nothing for a file that a person or a script added: everyone where it is reads it. */
export function FileReadersLine({ file, load }: FileReadersLineProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const [open, setOpen] = useState(false)
  const [found, setFound] = useState<KnowledgeFileReaders | 'loading' | 'failed'>('loading')
  const read = useRef(load)
  read.current = load
  useEffect(() => {
    if (!open) return
    let live = true
    setFound('loading')
    read.current().then(
      (readers) => live && setFound(readers ?? { rule: 'everyone', people: null, shared: false }),
      () => live && setFound('failed'),
    )
    return () => {
      live = false
    }
  }, [open])
  if (!file.source || file.source.kind === 'api') return null
  const words = typeof found === 'string' ? null : fileReaders(found, file.projectId)
  return (
    <div className="flex min-w-0 flex-col items-start gap-1 text-label-sm" data-knowledge-file-readers="">
      <button
        type="button"
        className="flex min-h-6 items-center gap-1.5 rounded text-foreground/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={`${id}-readers`}
        aria-label={t('specs.knowledge.readers.file.showOf', { name: file.name })}
        data-knowledge-file-readers-toggle=""
      >
        <Users aria-hidden="true" className="size-4 shrink-0" />
        {t('specs.knowledge.readers.file.show')}
        <ChevronDown aria-hidden="true" className={`size-4 shrink-0 ${open ? 'rotate-180' : ''}`} />
      </button>
      <p id={`${id}-readers`} role="status" className={open ? `break-words pl-5 ${found === 'failed' ? 'text-destructive' : ''}` : 'hidden'} data-knowledge-file-readers-words="">
        {!open ? '' : found === 'loading' ? t('specs.knowledge.loading') : found === 'failed' ? t('specs.knowledge.readers.file.failed') : t(words!.key, { system: systemOf(file.source.kind) ?? file.source.name, count: words!.count ?? 0, number: formatNumber(words!.count ?? 0, { locale: i18n.language || 'en' }) })}
        {open && typeof found !== 'string' && found.shared && found.rule !== 'everyone' && ` ${t('specs.knowledge.readers.file.sharedToo')}`}
      </p>
    </div>
  )
}
