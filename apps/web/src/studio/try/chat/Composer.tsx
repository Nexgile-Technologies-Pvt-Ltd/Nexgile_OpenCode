/** The box in which a person writes to the agent of a draft, gives it files, and stops an answer (CHT-6). */
import { useEffect, useId, useState, type FormEvent, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { LoaderCircle, Paperclip, SendHorizontal, Square } from 'lucide-react'
import { STUDIO_TRY_FILE_LIMITS, STUDIO_TRY_LIMITS } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { FOCUS } from '../../changes/parts'
import { FilesField } from '../../given/FilesField'
import { problemOf, type GivenFile, type Takes } from '../../given/given'
import { isSending as isFileOnItsWay, useKeptFiles, type FileDesk } from '../../given/kept-files'
import { OFF } from '../../not-now'
import { useSaidOf } from '../../use-said-of'

export const MESSAGE_TAKES: Takes = { most: STUDIO_TRY_LIMITS.chatFiles, types: null, maxBytes: STUDIO_TRY_FILE_LIMITS.fileBytes }

export interface ComposerProps {
  text: string
  onText(text: string): void
  files: readonly GivenFile[]
  onFiles(files: readonly GivenFile[]): void
  /** Null: nobody gives files here. */
  desk: FileDesk | null
  /** The area takes no files, although others do. */
  isWithoutFiles: boolean
  /** The role of the person who writes. */
  who: string
  /** What stands in the way of a message now, for the one who presses Enter. Null: nothing. */
  notNow: string | null
  /** An answer is being written. */
  isWriting: boolean
  isSending: boolean
  isStopping: boolean
  box: RefObject<HTMLTextAreaElement>
  onSend(): void
  onStop(): void
}

export function Composer({ text, onText, files, onFiles, desk, isWithoutFiles, who, notNow, isWriting, isSending, isStopping, box, onSend, onStop }: ComposerProps) {
  const { t } = useTranslation()
  const id = useId()
  const [hasFiles, setHasFiles] = useState(files.length > 0)
  const [said, setSaid] = useSaidOf<string>([text, files, notNow, isWriting])
  const kept = useKeptFiles(desk?.kept ?? null)
  const count = text.length
  const isTooLong = count > STUDIO_TRY_LIMITS.chatText
  // after a message was sent, and when the draft of another conversation has some
  useEffect(() => setHasFiles(files.length > 0), [files.length])
  const send = (event: { preventDefault(): void }) => {
    event.preventDefault()
    if (isSending) return
    const wrong = isWriting ? t('studio.try.chat.write.busy')
      : notNow ?? (isTooLong ? null
      : isFileOnItsWay(kept) ? t('studio.files.waits')
      : files.some((file) => problemOf(file, MESSAGE_TAKES, kept.files) !== null) ? t('studio.try.chat.write.wrongFile')
      : text.trim() === '' && files.length === 0 ? t('studio.try.chat.write.empty') : null)
    if (wrong !== null || isTooLong) {
      setSaid(wrong)
      box.current?.focus()
      return
    }
    onSend()
  }
  const mistake = isTooLong ? t('studio.try.chat.write.tooLong', { count: formatNumber(count), max: formatNumber(STUDIO_TRY_LIMITS.chatText) }) : said
  const isOff = isWriting || isSending || notNow !== null
  return (
    <form onSubmit={(event: FormEvent) => send(event)} className="flex min-w-0 flex-col gap-1" data-chat-form="">
      <div className={`flex min-w-0 flex-col gap-2 rounded-lg border bg-background p-2 focus-within:ring-2 focus-within:ring-accent ${mistake ? 'border-destructive' : 'border-[color:var(--border-control)]'}`}>
        {hasFiles && desk && (
          <div className="min-w-0 border-b border-border pb-2" data-chat-files="">
            <FilesField desk={desk} field="message" title={t('studio.try.chat.files.label')} takes={MESSAGE_TAKES} value={files} onChange={onFiles} disabled={isSending} />
          </div>
        )}
        <div className="flex min-w-0 flex-wrap items-end gap-2">
          <label htmlFor={id} className="sr-only">{t('studio.try.chat.write.label')}</label>
          <textarea
            ref={box} id={id} dir="auto" rows={2} enterKeyHint="send" value={text} placeholder={t('studio.try.chat.write.as', { who })}
            // what is on its way is not changed any more
            readOnly={isSending}
            onChange={(event) => onText(event.target.value)}
            onKeyDown={(event) => {
              // while somebody writes with an input method, such as for Japanese, Enter chooses a word
              if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
              send(event)
            }}
            aria-invalid={mistake !== null || undefined} aria-describedby={`${id}-hint`}
            className="field-sizing-content max-h-[40dvh] min-h-12 min-w-0 flex-1 basis-40 resize-none bg-transparent px-1 py-1 text-label outline-none" data-chat-text=""
          />
          <div className="ms-auto flex shrink-0 items-center gap-2">
            {desk && (
              <button
                type="button" aria-expanded={hasFiles} aria-label={t('studio.try.chat.files.add')} title={t('studio.try.chat.files.add')} onClick={() => setHasFiles(!hasFiles || files.length > 0)}
                className={`grid size-9 place-items-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground ${FOCUS}`} data-chat-clip=""
              ><Paperclip aria-hidden="true" className="size-4" /></button>
            )}
            {isWriting && <SecondaryButton onClick={onStop} disabled={isStopping} className="min-h-9 gap-1.5 px-3" data-chat-stop=""><Square aria-hidden="true" className="size-3.5" />{t(isStopping ? 'studio.try.page.stopping' : 'studio.try.chat.stop')}</SecondaryButton>}
            <PrimaryButton type="submit" aria-disabled={isOff || undefined} aria-label={t('studio.try.chat.write.send')} title={t('studio.try.chat.write.send')} className={`min-h-9 ${OFF}`} data-chat-send="">
              {isSending ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" /> : <SendHorizontal aria-hidden="true" className="size-4 rtl:rotate-180" />}
            </PrimaryButton>
          </div>
        </div>
      </div>
      <p id={`${id}-hint`} className={`min-w-0 text-label-sm wrap-anywhere ${mistake ? 'text-destructive' : 'text-secondary'}`} {...(mistake && { role: 'alert' })} data-chat-hint="">
        {/* A phone has no such keys */}
        {mistake ?? <><span className="pointer-coarse:hidden">{t('studio.try.chat.write.hint')}</span>{isWithoutFiles && ` ${t('studio.files.askNotHere')}`}</>}
      </p>
    </form>
  )
}
