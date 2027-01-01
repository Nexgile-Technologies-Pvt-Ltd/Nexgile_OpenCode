/** The files that a person gives: chosen or dropped, read one after the other, looked at, and then documents of the project. */
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type DragEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { CircleAlert, FilePlus2, FileText, X } from 'lucide-react'
import { PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import type { StudioReadDocument } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, TextField } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { nameProps } from '../../shell/display'
import { readingNoteKeys } from '../../specs/knowledge/ReadingNotes'
import { acceptOf, DOCUMENT_ACCEPT } from '../assistant/attached'
import { FOCUS, LINK, Reading, SaidHere } from '../changes/parts'
import type { Editing } from '../edit/use-editing'
import { useGap } from '../gaps'
import type { StudioClient } from '../home-store'
import { CARD, SUMMARY } from '../layout'
import { ReadingStore, type GivenDocument, WITH_ARCHIVES } from './reading-store'
import { addCommands, cameFrom } from './shelf'

/** So much of a text is shown before it is saved. The rest is there afterwards. */
const SHOWN = 5_000

const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files')

/** How long it is, and what is not in it. */
function readWords(t: TFunction, { pages, scanned, unseen, notes = [], text }: StudioReadDocument): string[] {
  const number = (count: number) => ({ count, number: formatNumber(count) })
  return [
    pages === null ? t('studio.documents.chars', number(text.length)) : t('studio.documents.pages', number(pages)),
    ...(scanned > 0 ? [t('studio.documents.scanned', number(scanned))] : []),
    ...(unseen > 0 ? [t('studio.documents.unseen', number(unseen))] : []),
    ...notes.map(({ code, count }) => t(readingNoteKeys(code).said, { total: count })),
  ]
}

/** `room`: so many documents more the project can have. */
export function AddDocuments({ client, projectId, editing, room }: { client: StudioClient; projectId: string; editing: Editing; room: number }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const takesMore = useGap('fil', orgId)
  const store = useMemo(() => new ReadingStore(client, { orgId, projectId }, takesMore ? { types: WITH_ARCHIVES } : {}), [client, orgId, projectId, takesMore])
  useEffect(() => () => store.leave(), [store])
  const given = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const [isOver, setOver] = useState(false)
  const [done, setDone] = useState<string | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const { model, isLocked } = editing

  const ready = given.filter(({ state }) => state === 'ready')
  const isReading = given.some(({ state }) => state === 'reading')
  const made = useMemo(
    () => addCommands(t, model, given.flatMap(({ state, read, title, name, replaces }) => (state === 'ready' && read ? [{ title, source: name, text: read.text, replaces: replaces ?? true }] : []))),
    [t, model, given],
  )
  const isTooMany = made.added > room
  const give = (files: readonly File[]) => {
    if (files.length === 0) return
    setDone(null)
    store.add(files)
  }
  const save = () => {
    if (ready.length === 0 || isTooMany) return
    const titles = ready.map(({ title, name }) => title.trim() || name)
    const words = titles.length === 1 ? t('studio.documents.did.added', { title: titles[0] }) : t('studio.documents.did.addedMany', { count: titles.length, number: formatNumber(titles.length), title: titles[0] })
    if (!editing.run(made.commands, words)) return
    store.taken(new Set(ready.map(({ key }) => key)))
    setDone(words)
    button.current?.focus()
  }
  return (
    <section
      aria-label={t('studio.documents.add.title')}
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
        give([...event.dataTransfer.files])
      }}
      className={`${CARD} ${isOver ? 'outline-2 outline-offset-2 outline-dashed outline-accent' : ''}`}
      data-add-documents={given.length}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <PrimaryButton ref={button} onClick={() => picker.current?.click()} disabled={isLocked} className="gap-1.5" data-choose-documents=""><FilePlus2 aria-hidden="true" className="size-4 shrink-0" />{t('studio.documents.add.choose')}</PrimaryButton>
        <p className="min-w-0 flex-1 basis-56 text-label-sm text-secondary">{t(takesMore ? 'studio.documents.add.hintOffice' : 'studio.documents.add.hint')}</p>
        <input
          ref={picker} type="file" multiple accept={takesMore ? acceptOf(WITH_ARCHIVES) : DOCUMENT_ACCEPT} hidden tabIndex={-1} data-document-files=""
          onChange={({ target }) => {
            const files = [...(target.files ?? [])]
            // The same file can be chosen again
            target.value = ''
            give(files)
          }}
        />
      </div>
      <SaidHere isResult>{done !== null && <p dir="auto" className="text-label-sm font-medium wrap-anywhere" data-documents-added="">{done}</p>}</SaidHere>
      {given.length > 0 && (
        <>
          <ul role="list" aria-label={t('studio.documents.add.list')} className="flex min-w-0 flex-col gap-3">
            {given.map((one) => (
              <Given
                key={one.key} given={one} known={cameFrom(model, one.name).length}
                onAgain={() => store.again(one.key)} onChange={(next) => store.change(one.key, next)}
                onRemove={() => {
                  store.remove(one.key)
                  button.current?.focus()
                }}
              />
            ))}
          </ul>
          {isTooMany && <p role="alert" className="text-label-sm text-destructive" data-too-many-documents="">{t('studio.documents.add.tooMany', { max: formatNumber(PACKAGE_LIMITS.documents), room: formatNumber(Math.max(0, room)) })}</p>}
          {ready.length > 0 && (
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              <PrimaryButton onClick={save} disabled={isLocked || isTooMany} data-save-documents="">{t('studio.documents.add.save', { count: ready.length, number: formatNumber(ready.length) })}</PrimaryButton>
              {isReading && <p className="text-label-sm text-secondary">{t('studio.documents.add.others')}</p>}
            </div>
          )}
        </>
      )}
    </section>
  )
}

function Given({ given: { name, state, read, problem, canRetry, title, replaces }, known, onAgain, onChange, onRemove }: { given: GivenDocument; known: number; onAgain(): void; onChange(next: Partial<GivenDocument>): void; onRemove(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const Icon = state === 'failed' ? CircleAlert : FileText
  return (
    <li className={`flex min-w-0 items-start gap-2 rounded-lg border bg-background px-3 py-2 ${state === 'failed' ? 'border-destructive/40' : 'border-border'}`} data-given-document={state}>
      <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${state === 'failed' ? 'text-destructive' : 'text-secondary'}`} />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <p id={`${id}-file`} className="text-label-sm font-medium wrap-anywhere"><bdi>{name}</bdi></p>
        {problem && <p role="alert" className="text-label-sm text-destructive">{t(problem.key, problem.values)}</p>}
        {canRetry && <button type="button" aria-describedby={`${id}-file`} onClick={onAgain} className={`${LINK} w-fit`} data-read-again="">{t('common.retry')}</button>}
        {state === 'reading' && <Reading text={t('studio.documents.add.reading')} />}
        {state === 'ready' && read && (
          <>
            <p role="status" className="text-label-sm text-secondary" data-was-read="">{readWords(t, read).join(' ')}</p>
            <TextField id={`${id}-title`} label={t('studio.documents.add.name')} dir="auto" value={title} maxLength={PACKAGE_LIMITS.title} autoComplete="off" onChange={({ target }) => onChange({ title: target.value })} hint={t('studio.documents.add.nameHint')} data-document-title="" />
            {known > 0 && (
              <label className="flex min-w-0 items-start gap-2 text-label-sm">
                <input type="checkbox" checked={replaces ?? true} onChange={({ target }) => onChange({ replaces: target.checked })} className="mt-0.5 size-4 shrink-0 accent-accent" data-replaces="" />
                <span className="min-w-0">{t('studio.documents.add.replaces')}</span>
              </label>
            )}
            <details className="min-w-0">
              <summary aria-describedby={`${id}-file`} className={SUMMARY}>{t('studio.documents.add.look')}</summary>
              <pre dir="auto" tabIndex={0} role="group" aria-label={t('studio.documents.add.look')} className={`mt-2 max-h-72 min-w-0 overflow-auto rounded-md border border-border bg-sunken p-2 font-mono text-[0.75rem] leading-5 whitespace-pre-wrap wrap-anywhere ${FOCUS}`} data-document-text="">{read.text.slice(0, SHOWN).toWellFormed()}{read.text.length > SHOWN ? '…' : ''}</pre>
            </details>
          </>
        )}
      </div>
      <button type="button" onClick={onRemove} aria-label={t('studio.documents.add.remove', { name: nameProps(name).children })} className={`-me-1 inline-flex size-7 shrink-0 items-center justify-center rounded-md hover:bg-fill-hover ${FOCUS}`} data-remove-given="">
        <X aria-hidden="true" className="size-4" />
      </button>
    </li>
  )
}

