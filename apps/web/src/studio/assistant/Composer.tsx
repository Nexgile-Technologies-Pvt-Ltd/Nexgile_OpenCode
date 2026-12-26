/** The box in which a person writes to the assistant, and gives it written procedures. */
import { useEffect, useId, useRef, useState, type DragEvent, type FormEvent, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowUp, Paperclip, Square } from 'lucide-react'
import { STUDIO_ASSISTANT_LIMITS } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { PersonalDataHint } from '../../specs/personal-data/PersonalDataHint'
import { FOCUS } from '../changes/parts'
import { DOCUMENT_ACCEPT, type Attached } from './attached'
import { AttachedDocuments } from './Documents'

const EXAMPLES = ['studio.assistant.examples.refund', 'studio.assistant.examples.invoice', 'studio.assistant.examples.mail'] as const

export interface ComposerProps {
  text: string
  onText(text: string): void
  /** The first message of a chat: the label asks for what the agent shall do, and there are examples. */
  isFirst: boolean
  /** An answer is being written: it can be stopped, and the next message waits in the box. */
  isWriting: boolean
  isSending: boolean
  isStopping: boolean
  box: RefObject<HTMLTextAreaElement>
  documents: readonly Attached[]
  onDocuments(files: File[]): void
  onRemoveDocument(key: string): void
  onSend(): void
  onStop(): void
}
const hasFiles = ({ dataTransfer }: DragEvent) => dataTransfer.types.includes('Files')

/** A copied table brings a picture of itself beside its words, and then the words count. Beside a file that was copied on a Mac stands its name. */
const isOnlyNames = (words: string, files: readonly File[]): boolean => {
  const names = new Set(files.map(({ name }) => name.normalize()))
  return words.split(/[\r\n]+/).every((line) => line.trim() === '' || names.has(line.trim().normalize()))
}

export function Composer({ text, onText, isFirst, isWriting, isSending, isStopping, box, documents, onDocuments, onRemoveDocument, onSend, onStop }: ComposerProps) {
  const { t } = useTranslation()
  const id = useId()
  const [isAsked, setAsked] = useState(false)
  const count = [...text].length
  const max = STUDIO_ASSISTANT_LIMITS.messageChars
  const isTooLong = count > max
  const isEmpty = text.trim() === ''
  const isReading = documents.some(({ state }) => state === 'reading')
  // The documents say what is wanted
  const hasDocuments = documents.some(({ state }) => state === 'ready')
  const isMissing = isEmpty && !hasDocuments
  const attach = useRef<HTMLButtonElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const [isOver, setOver] = useState(false)
  useEffect(() => setAsked(false), [text, documents])
  const send = (event: { preventDefault(): void }) => {
    event.preventDefault()
    if (isWriting || isSending) return
    if (isReading || isMissing || isTooLong) {
      setAsked(true)
      box.current?.focus()
      return
    }
    onSend()
  }
  const mistake = isTooLong ? t('studio.assistant.write.tooLong', { count: formatNumber(count), max: formatNumber(max) }) : isAsked && isReading ? t('studio.assistant.documents.wait') : isAsked && isMissing ? t('studio.assistant.write.empty') : null
  const hint = hasDocuments && isEmpty ? t('studio.assistant.documents.noWords') : (
    <>
      {/* A phone has no such keys */}
      <span className="pointer-coarse:hidden">{t('studio.assistant.write.hint')} </span>
      {isFirst && documents.length === 0 && t('studio.assistant.documents.hint')}
    </>
  )
  return (
    <form
      onSubmit={(event: FormEvent) => send(event)}
      onDragOver={(event) => {
        if (!hasFiles(event)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
        setOver(true)
      }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false) }}
      onDrop={(event) => {
        setOver(false)
        if (!hasFiles(event)) return
        event.preventDefault()
        if (!isSending) onDocuments([...event.dataTransfer.files])
      }}
      className={`flex min-w-0 flex-col gap-3 ${isFirst ? 'rounded-xl border border-border bg-raised p-4 shadow-lift-1 sm:p-5' : 'rounded-md'} ${isOver ? 'outline-2 outline-offset-4 outline-dashed outline-accent' : ''}`}
      data-assistant-form=""
    >
      <label htmlFor={id} className={isFirst ? 'text-label font-semibold' : 'text-label-sm font-medium'}>{t(isFirst ? 'studio.assistant.write.first' : 'studio.assistant.write.next')}</label>
      <textarea
        ref={box}
        id={id}
        dir="auto"
        rows={isFirst ? 6 : 3}
        value={text}
        // What is on its way is not changed any more
        readOnly={isSending}
        onChange={(event) => onText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) send(event)
        }}
        onPaste={(event) => {
          const files = [...event.clipboardData.files]
          if (files.length === 0 || isSending || !isOnlyNames(event.clipboardData.getData('text/plain'), files)) return
          event.preventDefault()
          onDocuments(files)
        }}
        aria-invalid={mistake !== null || undefined}
        aria-describedby={`${id}-hint`}
        className={`max-h-[50dvh] min-h-16 min-w-0 rounded-md border bg-background px-2 py-1.5 text-label ${FOCUS} ${mistake ? 'border-destructive' : 'border-[color:var(--border-control)]'}`}
        data-assistant-text=""
      />
      <PersonalDataHint text={text} onHide={onText} />
      <AttachedDocuments
        documents={documents} isLocked={isSending}
        onRemove={(key) => {
          onRemoveDocument(key)
          attach.current?.focus()
        }}
      />
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        {isWriting
          ? <SecondaryButton onClick={onStop} disabled={isStopping} className="gap-1.5" data-assistant-stop=""><Square aria-hidden="true" className="size-3.5 fill-current" />{isStopping ? t('studio.assistant.write.stopping') : t('studio.assistant.write.stop')}</SecondaryButton>
          : <PrimaryButton type="submit" disabled={isSending} className="gap-1.5" data-assistant-send=""><ArrowUp aria-hidden="true" className="size-4" />{isSending ? t('studio.assistant.write.sending') : t('studio.assistant.write.send')}</PrimaryButton>}
        <SecondaryButton ref={attach} onClick={() => picker.current?.click()} disabled={isSending} className="gap-1.5" data-assistant-attach=""><Paperclip aria-hidden="true" className="size-4" />{t('studio.assistant.documents.add')}</SecondaryButton>
        <input
          ref={picker} type="file" multiple accept={DOCUMENT_ACCEPT} hidden tabIndex={-1}
          onChange={({ target }) => {
            const files = [...(target.files ?? [])]
            // The same file can be chosen again
            target.value = ''
            if (files.length > 0) onDocuments(files)
          }}
          data-assistant-files=""
        />
        <p id={`${id}-hint`} className={`min-w-0 flex-1 basis-40 text-label-sm ${mistake ? 'text-destructive' : 'text-secondary'}`} {...(mistake && { role: 'alert' })}>{mistake ?? hint}</p>
      </div>
      {isFirst && isEmpty && documents.length === 0 && (
        <section aria-labelledby={`${id}-examples`} className="mt-1 flex min-w-0 flex-col gap-1.5" data-assistant-examples="">
          <h3 id={`${id}-examples`} className="text-label-sm text-secondary">{t('studio.assistant.examples.title')}</h3>
          <ul role="list" className="grid min-w-0 gap-3 lg:grid-cols-3">
            {EXAMPLES.map((key) => (
              <li key={key} className="min-w-0">
                <button type="button" onClick={() => { onText(t(key)); box.current?.focus() }} className={`h-full w-full rounded-lg border border-border bg-sunken px-4 py-3 text-start text-label-sm wrap-anywhere hover:border-accent hover:bg-accent-tint ${FOCUS}`} data-assistant-example="">{t(key)}</button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </form>
  )
}
