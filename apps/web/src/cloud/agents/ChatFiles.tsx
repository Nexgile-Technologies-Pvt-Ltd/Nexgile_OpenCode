/** The files of a first message (docs/cloud/home.md): the button that takes them, and each with a button to leave it out. */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileText, Paperclip, X } from 'lucide-react'
import { formatBytes, formatList } from '../../format'
import { nameProps } from '../../shell/display'
import { doesNotOpen } from './damaged-picture'
import type { ChatFiles } from './use-chat-files'
import './chat-parts.css'

export function AttachButton({ files, label, accept }: { files: ChatFiles; label?: string; accept?: string }) {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <button type="button" className="chat-tool" onClick={() => input.current?.click()} data-chat-attach="">
        <Paperclip aria-hidden="true" className="size-4" />
        {label ?? t('cloud.start.files.add')}
      </button>
      <input
        ref={input} type="file" multiple hidden accept={accept} data-chat-files-input=""
        onChange={(event) => {
          files.add([...(event.target.files ?? [])])
          // The same file can be chosen again after it was left out
          event.target.value = ''
        }}
      />
    </>
  )
}

/** Which of the files are pictures that do not open: said at once, not only when somebody else tried to read them. */
function useDamaged(files: readonly File[]): ReadonlySet<File> {
  const [damaged, setDamaged] = useState<ReadonlySet<File>>(new Set())
  const looked = useRef(new WeakSet<File>())
  useEffect(() => {
    for (const file of files) {
      if (looked.current.has(file)) continue
      looked.current.add(file)
      void doesNotOpen(file).then((isDamaged) => isDamaged && setDamaged((before) => new Set([...before, file])))
    }
  }, [files])
  return damaged
}

export function AttachedFiles({ files }: { files: ChatFiles }) {
  const { t } = useTranslation()
  const damaged = useDamaged(files.files)
  const gone = files.files.filter((file) => damaged.has(file))
  if (files.files.length === 0 && !files.problem) return null
  return (
    <div className="chat-files">
      {files.files.length > 0 && (
        <ul aria-label={t('cloud.start.files.label')}>
          {files.files.map(file => (
            <li key={`${file.name}/${file.size}/${file.lastModified}`} data-chat-file={file.name}>
              <FileText aria-hidden="true" className="size-4 shrink-0" />
              <span {...nameProps(file.name, 48)} />
              <small>{formatBytes(file.size)}</small>
              <button type="button" onClick={() => files.remove(file)} aria-label={t('cloud.start.files.remove', { name: file.name })}><X aria-hidden="true" className="size-4" /></button>
            </li>
          ))}
        </ul>
      )}
      <p role="alert" className="chat-files-problem">{files.problem ? t(files.problem.key, files.problem.values) : ''}</p>
      <p role="status" className="chat-files-problem" data-chat-files-damaged={gone.length || undefined}>{gone.length > 0 ? t('cloud.start.files.damaged', { count: gone.length, names: formatList(gone.map((file) => file.name)) }) : ''}</p>
    </div>
  )
}
