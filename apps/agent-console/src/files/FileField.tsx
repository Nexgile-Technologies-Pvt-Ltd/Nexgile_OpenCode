/**
 * A field that takes a file, or several: drop them, choose them, or take a photo on a phone. Each stands in a row of its own, which says how far it is, what a look
 * into it has found, and why it is not taken. The page never shows what is in a file: a drawing or a web page from outside could be a program (docs/agents/files.md).
 */
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ComponentType, type DragEvent } from 'react'
import type { FormField } from '@nexgile/agent-spec/answers'
import { takesType } from '@nexgile/agent-spec/file-kinds'
import { withLateTexts } from '../i18n/index.ts'
import { OpenPage } from '../shell/OpenPage.tsx'
import { useConsole, useTexts } from '../state/console.tsx'
import { Button } from '../ui/Button.tsx'
import { sizeOf } from '../ui/size.ts'
import { Icon } from '../ui/Icon.tsx'
import { visible } from '../ui/outside.ts'
import { useFocusAfterDrawing } from '../ui/use-focus.ts'
import { Said } from '../ui/Voice.tsx'
import { type FileLimits, FilesOnTheirWay, type FilesOnTheirWayOptions, isOnItsWay, type SentFile } from './sending.ts'
import type { LinkedFile } from './LinkToFile.tsx'
import { howFarText, limitsText, problemOfFile, wentOnText } from './sending-words.ts'
import { iconOf, isArchive, kindName } from './words.ts'

/** How an area takes files, as `starts.form` says it. */
export interface FileRules {
  most: number
  /** The largest one that the area takes, whatever a field says. */
  ofArea: number
  /** So many bytes all files of one start may have. Null: nobody counts them. */
  together: number | null
  lookedBy: string | null
  /** The systems from which it takes a link to a file. */
  links: ReadonlyArray<{ place: string; title: string }>
}
/** What a field takes, and never more than its area. Without a field, what the area takes of its own accord. */
export const limitsOf = ({ most, ofArea, together, links }: FileRules, field?: Pick<FormField, 'types' | 'maxBytes'>): FileLimits => {
  const least = Math.min(field?.maxBytes ?? most, ofArea)
  // a field with the largest number that it can have takes a file of any size, as long as only a part of it is read
  return { types: field?.types ?? null, most: least, isOfArea: least === ofArea, together, ...(links.length > 0 && { mostOfLink: (field?.maxBytes ?? MOST_OF_FIELD) < MOST_OF_FIELD ? field!.maxBytes! : Infinity }) }
}
const MOST_OF_FIELD = 100 * 1024 * 1024
/** Whoever has given one that is too large need not look for the other way. */
export const wantsLink = (own: readonly SentFile[], { mostOfLink = 0 }: FileLimits): boolean => own.some(({ problem, linked, size }) => problem === 'too_large' && linked === null && size <= mostOfLink)
export const LINK = { path: 'files/link', load: async () => (await withLateTexts(import('./LinkToFile.tsx'), 'sending', 'sending.link')).LinkToFile }

export interface FileDesk {
  area: string
  rules: FileRules
  files: FilesOnTheirWay
  /** All files of the page, by their key. */
  known: ReadonlyMap<string, SentFile>
  /** A field for files. It comes with the desk: of all the pages with a form, only the one that takes files loads it. */
  Field: ComponentType<FileFieldProps>
}

/** The files of one form. Null: the area takes none. They go with the page, unless a run has begun with them. */
/** `classOf`: what the person says of the class of a file when they choose it. */
export function useFileDesk(area: string, rules: FileRules | null, classOf?: FilesOnTheirWayOptions['classOf']): FileDesk | null {
  const asked = useRef(classOf)
  asked.current = classOf
  const { client, connection } = useConsole()
  const files = useMemo(() => new FilesOnTheirWay({ client, connection, area, classOf: () => asked.current?.() }), [client, connection, area])
  const known = useSyncExternalStore(files.subscribe, files.get, files.get)
  useEffect(() => () => files.removeAll(), [files])
  const isBusy = [...known.values()].some(({ state }) => state === 'waits' || state === 'sends' || state === 'broken')
  useEffect(() => {
    if (!isBusy) return
    // the browser asks before the page is closed or loaded again: a large file may be almost there
    const ask = (event: BeforeUnloadEvent): void => event.preventDefault()
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [isBusy])
  const isOn = rules !== null
  useEffect(() => {
    if (!isOn) return
    // a file that falls beside its field would open in the place of the page, and everything that was written would be gone
    const stay = (event: globalThis.DragEvent): void => {
      if (event.dataTransfer?.types.includes('Files')) event.preventDefault()
    }
    window.addEventListener('dragover', stay)
    window.addEventListener('drop', stay)
    return () => {
      window.removeEventListener('dragover', stay)
      window.removeEventListener('drop', stay)
    }
  }, [isOn])
  return rules && { area, rules, files, known, Field: FileField }
}

interface FileFieldProps {
  desk: FileDesk
  field: FormField
  place: string
  /** So many fit. */
  count: number
  /** The files that stand in the field. */
  keys: readonly string[]
  error: string | null
  isOff: boolean
  onKeys(keys: readonly string[]): void
}

export function FileField({ desk: { area, rules, files, known }, field, place, count, keys, error, isOff, onKeys }: FileFieldProps) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const [note, setNote] = useState<string | null>(null)
  const [isOver, setIsOver] = useState(false)
  const [isLinking, setLinking] = useState(false)
  const box = useRef<HTMLFieldSetElement>(null)
  const [chooser, camera] = [useRef<HTMLInputElement>(null), useRef<HTMLInputElement>(null)]
  const focusOn = useFocusAfterDrawing()
  const limits = limitsOf(rules, field)
  const own = keys.flatMap((key) => known.get(key) ?? [])
  const used = own.filter(({ state }) => state !== 'refused').length
  const isMany = count > 1
  const title = visible(field.title)
  useEnds(own, limits)
  const links = limits.mostOfLink !== undefined && used < count
  const canLink = isLinking || wantsLink(own, limits)

  const take = (chosen: readonly File[], hasFolder = false): void => {
    const isThere = ({ name, size, lastModified }: File): boolean => own.some((one) => one.state !== 'refused' && one.name === name && one.size === size && one.changedAt === lastModified)
    const twice = chosen.filter(isThere)
    const fresh = chosen.filter((file) => !isThere(file))
    const taken = fresh.slice(0, Math.max(0, count - used))
    setNote(
      hasFolder ? t('sending.note.folder')
      : taken.length < fresh.length ? (isMany ? t('sending.note.tooMany', { count }) : t('sending.note.one'))
      : twice.length > 0 ? t('sending.note.twice', { names: new Intl.ListFormat(texts.language).format(twice.map(({ name }) => visible(name))) })
      : null,
    )
    if (taken.length > 0) put(taken.map((file) => () => files.add(file, limits)))
  }
  const put = (fresh: ReadonlyArray<() => string>): void => {
    // of a field for one file, the one that was not taken makes room
    if (!isMany) keys.forEach((key) => files.remove(key))
    const added = fresh.map((add) => add())
    onKeys([...(isMany ? keys : []), ...added])
    // the button that had the keyboard goes when nothing more fits
    if (used + added.length >= count) focusOn(() => box.current?.querySelector<HTMLElement>(`[data-file="${CSS.escape(added.at(-1)!)}"] button`))
  }
  const remove = (key: string): void => {
    files.remove(key)
    onKeys(keys.filter((one) => one !== key))
    setNote(null)
    focusOn(() => box.current?.querySelector<HTMLElement>('button'))
  }
  const drop = (event: DragEvent): void => {
    event.preventDefault()
    setIsOver(false)
    if (isOff) return
    const items = [...event.dataTransfer.items].filter(({ kind }) => kind === 'file')
    const isFolder = items.map((item) => item.webkitGetAsEntry?.()?.isDirectory ?? false)
    take([...event.dataTransfer.files].filter((_, index) => !isFolder[index]), isFolder.includes(true))
  }
  const hint = [field.description && visible(field.description), rules.lookedBy === null ? t('sending.lookedBy.nobody') : t('sending.lookedBy', { name: visible(rules.lookedBy) })].filter(Boolean).join(' ')
  const choose = t(isMany ? 'sending.choose.many' : 'sending.choose')
  const input = { type: 'file', className: 'hidden', tabIndex: -1, onChange: ({ currentTarget }: { currentTarget: HTMLInputElement }) => {
    take([...(currentTarget.files ?? [])])
    // the same file once more, after it was not taken, is a choice too
    currentTarget.value = ''
  } }
  return (
    <fieldset ref={box} data-field={place} aria-describedby={[`${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ')} aria-invalid={error !== null} className="min-w-0">
      <legend className="mb-1 text-label font-medium wrap-anywhere">
        {title} {!field.isRequired && <span className="font-normal text-secondary">{t('inbox.field.optional')}</span>}
      </legend>
      <p id={`${id}-hint`} className="mb-1 text-label break-words text-secondary">
        {hint}
      </p>
      {used < count && (
        <div
          data-drop
          onDragOver={(event) => {
            event.preventDefault()
            setIsOver(true)
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsOver(false)
          }}
          onDrop={drop}
          className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-dashed px-4 py-3 ${isOver ? 'border-accent bg-fill-selected' : error ? 'border-destructive bg-sunken' : 'border-control bg-sunken'}`}
        >
          <Icon name="into" className="size-5 text-accent" />
          <div className="min-w-40 flex-1">
            <p className="font-semibold pointer-coarse:hidden">{t(isMany ? 'sending.drop.many' : 'sending.drop')}</p>
            <p id={`${id}-limits`} className="text-label break-words text-secondary">
              {limitsText(texts, limits, count)}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button aria-label={t('sending.choose.of', { choose, title })} aria-describedby={[`${id}-limits`, error && `${id}-error`].filter(Boolean).join(' ')} disabled={isOff} onClick={() => chooser.current?.click()}>
              {choose}
            </Button>
            {takesType(field.types, 'image/jpeg') && (
              <span className="hidden pointer-coarse:contents">
                <Button aria-label={t('sending.choose.of', { choose: t('sending.photo'), title })} disabled={isOff} onClick={() => camera.current?.click()}>
                  {t('sending.photo')}
                </Button>
              </span>
            )}
          </div>
          <input {...input} ref={chooser} multiple={isMany} accept={field.types?.join(',')} data-chooser />
          <input {...input} ref={camera} accept="image/*" capture="environment" />
        </div>
      )}
      <Said className="mt-1 text-label break-words empty:hidden">{note}</Said>
      {own.length > 0 && (
        <ul className="mt-2 space-y-2">
          {own.map((file) => (
            <FileRow key={file.key} file={file} limits={limits} isOff={isOff} onRemove={() => remove(file.key)} onGoOn={() => files.goOn(file.key)} />
          ))}
        </ul>
      )}
      {links && (canLink ? (
        <OpenPage page={LINK} area={area} links={rules.links} of={title} isOff={isOff} isAsked={isLinking} classOf={files.classOf} onTaken={(there: LinkedFile) => put([() => files.addLinked(there, limits)])} />
      ) : (
        <Button aria-label={t('sending.choose.of', { choose: t('sending.byLink'), title })} disabled={isOff} className="mt-2" onClick={() => setLinking(true)}>
          {t('sending.byLink')}
        </Button>
      ))}
      {error && (
        <p id={`${id}-error`} className="mt-1 text-label font-medium text-destructive">
          {error}
        </p>
      )}
    </fieldset>
  )
}

export function FileRow({ file, limits, isOff, onRemove, onGoOn }: { file: SentFile; limits: FileLimits; isOff: boolean; onRemove(): void; onGoOn(): void }) {
  const texts = useTexts()
  const { t, language } = texts
  const { key, state, sent, size, type } = file
  const name = visible(file.name)
  const isRefused = state === 'refused'
  const isComing = state === 'sends' || state === 'broken'
  const part = size === 0 ? 0 : Math.min(1, sent / size)
  return (
    <li data-file={key} data-state={state} className="flex flex-wrap items-start gap-2">
      <Icon name={isRefused ? 'warning' : iconOf(type)} className={`mt-1 ${isRefused ? 'text-destructive' : ''}`} />
      <div className="min-w-0 flex-1 basis-36">
        <p className="wrap-anywhere">
          <bdi className="font-semibold">{name}</bdi> <span className="text-label text-secondary">{[sizeOf(language, size), type && !isRefused && kindName(t, type)].filter(Boolean).join(' · ')}</span>
        </p>
        {isRefused && (
          <p className="text-label font-medium break-words text-destructive">
            {problemOfFile(texts, file, limits)}
            {file.problem === 'other' && file.requestId && <span className="block font-normal wrap-anywhere text-secondary">{t('shell.error.number', { number: file.requestId })}</span>}
          </p>
        )}
        {isComing && (
          <div aria-hidden className="my-1 h-1.5 overflow-hidden rounded-full bg-fill-selected">
            <div className="h-full bg-accent-solid motion-safe:transition-[width]" style={{ width: `${part * 100}%` }} />
          </div>
        )}
        {file.linked?.stays && <p className="text-label break-words text-secondary">{t('sending.stays', { place: visible(file.linked.place) })}</p>}
        {state === 'sends' && file.wentOnAt !== null && <p className="text-label break-words text-secondary">{wentOnText(texts, file.wentOnAt, file.isFromBefore)}</p>}
        {state === 'broken' && (
          <div className="flex flex-wrap items-center gap-2 text-label">
            <p className="min-w-40 flex-1 break-words">{t(file.isNoRoom ? 'sending.noRoom' : 'sending.broken')}</p>
            <Button aria-label={t('sending.again.of', { name })} onClick={onGoOn}>
              {t('sending.again')}
            </Button>
          </div>
        )}
        {file.hasPassword && !isRefused && <p className="text-label break-words text-secondary">{t(file.type !== null && isArchive({ type: file.type }) ? 'files.password.inside' : 'files.password')}</p>}
      </div>
      {/* on a narrow phone they stand below the name, and not where its letters would have to be */}
      <div className="ms-auto flex shrink-0 items-start gap-2">
        {state === 'ready' ? (
          <p className={`mt-0.5 shrink-0 rounded-full px-2.5 py-0.5 text-label font-medium ${file.lookedBy === null ? 'bg-sunken' : 'bg-success-tint'}`}>{t(file.lookedBy === null ? 'files.state.here' : 'files.state.clean')}</p>
        ) : (
          !isRefused && <p className="mt-0.5 shrink-0 text-label text-secondary tabular-nums">{isComing ? howFarText(texts, file) : t(state === 'looks' ? 'files.state.looks' : 'files.state.waits')}</p>
        )}
        <Button aria-label={t('sending.takeOut.of', { title: name })} title={t('sending.takeOut')} disabled={isOff} className="shrink-0 border-transparent bg-transparent px-2" onClick={onRemove}>
          <Icon name="cross" />
        </Button>
      </div>
    </li>
  )
}

/** Reads out what became of the files: each that is not taken with its reason, and the others together when the last one is there. */
export function useEnds(own: readonly SentFile[], limits: FileLimits): void {
  const { voice, texts } = useConsole()
  const { t } = texts
  const said = useRef<ReadonlySet<string>>(new Set())
  const [here, refused] = [useRef({}), useRef({})]
  const ended = own.filter((file) => !isOnItsWay(file))
  useEffect(() => {
    const news = ended.filter(({ key, state }) => !said.current.has(`${key} ${state}`))
    const wrong = news.filter(({ state }) => state === 'refused')
    const right = news.filter(({ state }) => state === 'ready')
    if (wrong.length > 0) voice.say(wrong.map((file) => `${visible(file.name)}: ${problemOfFile(texts, file, limits)}`).join(' '), { from: refused.current })
    const isOver = ended.length === own.length
    if (right.length > 0 && isOver) voice.say([t('sending.heard', { count: right.length, name: visible(right[0]!.name) }), right.every(({ lookedBy }) => lookedBy !== null) && `${t('files.state.clean')}.`].filter(Boolean).join(' '), { from: here.current })
    said.current = new Set([...said.current, ...wrong.map(({ key, state }) => `${key} ${state}`), ...(isOver ? right.map(({ key, state }) => `${key} ${state}`) : [])])
  })
}
