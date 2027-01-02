/**
 * Where the person writes, and gives files along: with the button, dropped on the page, or pasted. What they have written stays until the Runtime has taken it, also
 * when they look at another conversation meanwhile, and the same message counts once, however often it is sent.
 */
import { useEffect, useId, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { ApiError, Unreachable } from '../../api/client.ts'
import { newUuid } from '../../api/names-of-requests.ts'
import { FileRow, type FileRules, limitsOf, LINK, useEnds, useFileDesk, wantsLink } from '../../files/FileField.tsx'
import { type FileLimits, isOnItsWay } from '../../files/sending.ts'
import { problemOfCode } from '../../files/sending.ts'
import type { LinkedFile } from '../../files/LinkToFile.tsx'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { Icon } from '../../ui/Icon.tsx'
import { Said } from '../../ui/Voice.tsx'
import { NotTaken } from './NotTaken.tsx'

/** So many files go with one message. */
const MOST_FILES = 10

export interface OwnMessage {
  text: string
  files?: string[]
}

export interface ComposerProps<Taken> {
  area: string
  /** With whom the person talks. */
  agent: string
  /** How the area takes files. Null: it takes none. */
  files: FileRules | null
  /** The name of the request: the same one again is the same message. */
  send(message: OwnMessage, key: string): Promise<Taken>
  /** The newest message of the person in the conversation. After an answer that got lost, it says whether the message has come. */
  newest: { number: number; text: string; files: number } | null
  /** When the conversation was heard last. */
  at: number | null
  /** Under this name the text is kept that was not sent yet, as long as the page is open. */
  draft: string
  /** A text that the person has chosen for the field. */
  wanted?: { text: string } | null
  /** A file that the person has chosen beside the field, for the next message. */
  given?: { file: File } | null
  /** The person has come here to write. */
  isFirst?: boolean
  /** False: something else on the page is missing before a message can go, and the page says what. */
  isReady?(): boolean
  /** Null: it was taken, and only the conversation says so. */
  onTaken(taken: Taken | null): void
  /** Looks what holds now. */
  onFailed(): void
  /** What stands beside the button that sends. */
  children?: ReactNode
}

const drafts = new Map<string, string>()

/** The place where the words for a new conversation with this agent wait. */
export const draftOfNew = (agent: { package: string; agent: string }): string => `new ${agent.package} ${agent.agent}`
/** What waits in one place goes on to wait in another, behind what stands there already. */
export function moveDraft(from: string, to: string): void {
  const words = drafts.get(from)
  drafts.delete(from)
  if (words !== undefined) drafts.set(to, [drafts.get(to)?.trimEnd(), words].filter(Boolean).join('\n'))
}
export const hasDraft = (place: string): boolean => (drafts.get(place) ?? '').trim() !== ''

export function Composer<Taken>({ area, agent, files: rules, send, newest, at, draft, wanted = null, given = null, isFirst = false, isReady, onTaken, onFailed, children }: ComposerProps<Taken>) {
  const { t } = useTexts()
  const { voice } = useConsole()
  const id = useId()
  const field = useRef<HTMLTextAreaElement>(null)
  const chooser = useRef<HTMLInputElement>(null)
  const [text, setText] = useState(() => drafts.get(draft) ?? '')
  const [isSending, setSending] = useState(false)
  const [error, setError] = useState<ApiError | Lost | null>(null)
  const desk = useFileDesk(area, rules)
  const [keys, setKeys] = useState<readonly string[]>([])
  const [note, setNote] = useState<string | null>(null)
  const [isLinking, setLinking] = useState(false)
  /** Of the message as it stands there. Another text is another message. `behind`: the newest one before it. */
  const sent = useRef<{ text: string; files: string[]; key: string; behind: number } | null>(null)
  const isBusy = useRef(false)
  const words = text.trim()
  const limits: FileLimits = rules ? limitsOf(rules) : { types: null, most: 0 }
  const own = keys.flatMap((key) => desk?.known.get(key) ?? [])
  const isComing = own.some(isOnItsWay)
  useEnds(own, limits)

  const write = (next: string): void => {
    setText(next)
    if (next === '') drafts.delete(draft)
    else drafts.set(draft, next)
  }
  /** What stands in the field because it was chosen, and nobody has written on in it. */
  const filled = useRef('')
  useEffect(() => {
    if (!wanted) return
    write(words === '' || text === filled.current ? wanted.text : `${text.trimEnd()}\n${wanted.text}`)
    filled.current = wanted.text
    field.current?.focus()
  }, [wanted])
  useEffect(() => {
    // on a phone the keyboard would cover what stands above the field. A computer without a mouse has no pointer at all, and whoever sits there has only the keys
    if (isFirst && !matchMedia('(pointer: coarse)').matches) field.current?.focus()
  }, [])

  const taken = (what: Taken | null): void => {
    sent.current = null
    write('')
    setError(null)
    desk?.files.handOver()
    setKeys([])
    setNote(null)
    setLinking(false)
    voice.say(t('chat.sent'))
    onTaken(what)
  }
  const hasCome = error instanceof Lost && sent.current !== null && newest !== null && newest.number > sent.current.behind && newest.text === sent.current.text && newest.files === sent.current.files.length
  useEffect(() => {
    if (hasCome) taken(null)
  }, [hasCome])

  const go = async (): Promise<void> => {
    if (isBusy.current) return
    if (isComing) return voice.say(t('chat.files.wait'))
    const ready = own.flatMap((file) => (file.state === 'ready' && file.id !== null ? [{ key: file.key, id: file.id }] : []))
    if (words === '' && ready.length === 0) return field.current?.focus()
    if (isReady && !isReady()) return
    const files = ready.map((file) => file.id)
    if (sent.current?.text !== words || sent.current.files.join() !== files.join()) sent.current = { text: words, files, key: newUuid(), behind: newest?.number ?? 0 }
    isBusy.current = true
    setSending(true)
    setError(null)
    try {
      taken(await send({ text: words, ...(files.length > 0 && { files }) }, sent.current.key))
    } catch (why) {
      if (!(why instanceof ApiError || why instanceof Unreachable)) throw why
      // what is wrong with a file stands in its row
      if (why instanceof ApiError) {
        for (const { field: place, code } of why.fields) {
          const file = ready[Number(/^files\.(\d+)/.exec(place)?.[1] ?? Number.NaN)]
          if (file && code !== undefined) desk?.files.refuse(file.key, problemOfCode(code))
        }
      }
      setError(failureOf(why))
      onFailed()
    } finally {
      isBusy.current = false
      setSending(false)
      field.current?.focus()
    }
  }

  const take = (chosen: readonly File[], hasFolder = false): void => {
    if (!desk || isSending) return
    const room = MOST_FILES - own.filter(({ state }) => state !== 'refused').length
    const fitting = chosen.slice(0, Math.max(0, room))
    setNote(hasFolder ? t('sending.note.folder') : fitting.length < chosen.length ? t('sending.note.tooMany', { count: MOST_FILES }) : null)
    setKeys([...keys, ...fitting.map((file) => desk.files.add(file, limits))])
  }
  const hasTaken = useRef<{ file: File } | null>(null)
  useEffect(() => {
    if (!given || !desk || hasTaken.current === given) return
    hasTaken.current = given
    take([given.file])
    field.current?.focus()
  }, [given, desk])
  const remove = (key: string): void => {
    desk?.files.remove(key)
    setKeys(keys.filter((one) => one !== key))
    setNote(null)
    field.current?.focus()
  }
  const paste = (event: ClipboardEvent): void => {
    // a table of a spreadsheet comes with a picture of itself: whoever pastes it means the words
    const files = [...event.clipboardData.files]
    if (!desk || files.length === 0 || event.clipboardData.getData('text/plain') !== '') return
    event.preventDefault()
    take(files)
  }
  const isOver = useDropped(desk !== null, take)

  const submit = (event: FormEvent): void => {
    event.preventDefault()
    void go()
  }
  const press = (event: KeyboardEvent): void => {
    // while somebody writes with an input method, such as for Japanese, Enter chooses a word
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    void go()
  }
  return (
    <form onSubmit={submit} data-tour-at="ask" className="space-y-2">
      <NotTaken error={error} at={at} />
      {own.length > 0 && (
        <ul aria-label={t('chat.files')} className="max-h-60 space-y-2 overflow-y-auto">
          {own.map((file) => (
            <FileRow key={file.key} file={file} limits={limits} isOff={isSending} onRemove={() => remove(file.key)} onGoOn={() => desk?.files.goOn(file.key)} area={area} onOpened={(now) => desk?.files.opened(file.key, now)} />
          ))}
        </ul>
      )}
      <Said className="text-label break-words empty:hidden">{note}</Said>
      {desk && rules && (isLinking || wantsLink(own, limits)) && <OpenPage page={LINK} area={area} links={rules.links} of={t('chat.files')} isOff={isSending || own.length >= MOST_FILES} isAsked={isLinking} classOf={desk.files.classOf} onTaken={(there: LinkedFile) => setKeys((before) => [...before, desk.files.addLinked(there, limits)])} />}
      <div data-drop={desk ? '' : undefined} className={`rounded-xl border bg-paper has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-offset-1 has-[textarea:focus-visible]:outline-focus ${isOver ? 'border-accent bg-fill-selected' : 'border-control'}`}>
        <label htmlFor={id} className="sr-only">
          {t('chat.write', { agent })}
        </label>
        <textarea
          ref={field}
          id={id}
          rows={2}
          enterKeyHint="send"
          value={text}
          readOnly={isSending}
          placeholder={isOver ? t('chat.files.drop') : t('chat.write', { agent })}
          aria-describedby={`${id}-how`}
          onChange={(event) => write(event.target.value)}
          onKeyDown={press}
          onPaste={paste}
          className="block field-sizing-content max-h-[40dvh] min-h-14 w-full resize-none bg-transparent px-3 pt-2 text-label-sm outline-none"
        />
        <div className="flex flex-wrap items-center justify-end gap-2 px-2 pb-2">
          {isComing && (
            <p id={`${id}-wait`} className="me-auto text-label text-secondary">
              {t('chat.files.wait')}
            </p>
          )}
          {children}
          {desk && (
            <>
              <Button title={t('chat.files.add')} aria-label={t('chat.files.add')} disabled={isSending} onClick={() => chooser.current?.click()} className="shrink-0 border-transparent bg-transparent px-2.5">
                <Icon name="clip" />
              </Button>
              {limits.mostOfLink !== undefined && (
                <Button title={t('sending.byLink')} aria-label={t('sending.byLink')} aria-expanded={isLinking} disabled={isSending} onClick={() => setLinking(!isLinking)} className="shrink-0 border-transparent bg-transparent px-2.5">
                  <Icon name="link" />
                </Button>
              )}
              <input
                ref={chooser}
                type="file"
                multiple
                data-chooser
                tabIndex={-1}
                className="hidden"
                onChange={({ currentTarget }) => {
                  take([...(currentTarget.files ?? [])])
                  // the same file once more, after it was not taken, is a choice too
                  currentTarget.value = ''
                }}
              />
            </>
          )}
          <Button type="submit" look="main" title={t('chat.send')} aria-label={t('chat.send')} className="shrink-0" disabled={isSending} {...(isComing && { 'aria-disabled': true, 'aria-describedby': `${id}-wait` })}>
            {isSending ? <span aria-hidden="true" className="size-4 shrink-0 rounded-full border-2 border-current border-t-transparent motion-safe:animate-spin" /> : <Icon name="send" />}
          </Button>
        </div>
      </div>
      <p className="text-center text-label text-secondary">
        {t('chat.wrong')} <span id={`${id}-how`} className="sr-only">{t('chat.send.how')}</span>
      </p>
    </form>
  )
}

/** Files that fall anywhere on the page belong to the message. True while some are held over it. */
function useDropped(isOn: boolean, take: (files: File[], hasFolder: boolean) => void): boolean {
  const [isOver, setOver] = useState(false)
  const now = useRef(take)
  now.current = take
  useEffect(() => {
    if (!isOn) return
    const hasFiles = (event: DragEvent): boolean => event.dataTransfer?.types.includes('Files') ?? false
    const enter = (event: DragEvent): void => {
      if (hasFiles(event)) setOver(true)
    }
    // the browser gives a file only to a page that says all the time that it takes it. `ui/writing.ts` says elsewhere that nothing does
    const over = (event: DragEvent): void => {
      if (!hasFiles(event)) return
      event.preventDefault()
      event.dataTransfer!.dropEffect = 'copy'
    }
    // it has gone out of the window, and not only to another part of the page
    const away = (event: DragEvent): void => {
      if (event.relatedTarget === null) setOver(false)
    }
    const drop = (event: DragEvent): void => {
      setOver(false)
      if (!hasFiles(event)) return
      event.preventDefault()
      const items = [...event.dataTransfer!.items].filter(({ kind }) => kind === 'file')
      const isFolder = items.map((item) => item.webkitGetAsEntry?.()?.isDirectory ?? false)
      now.current([...event.dataTransfer!.files].filter((_, index) => !isFolder[index]), isFolder.includes(true))
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', away)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragover', over)
      window.removeEventListener('dragleave', away)
      window.removeEventListener('drop', drop)
    }
  }, [isOn])
  return isOver
}
