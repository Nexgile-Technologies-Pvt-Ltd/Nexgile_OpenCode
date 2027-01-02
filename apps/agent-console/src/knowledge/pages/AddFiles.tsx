/**
 * How documents come into a knowledge base: by a button for files, by one for a whole folder, or dropped anywhere on the page. Then each file says how far it is, and why one
 * is not taken. It goes on while its person is on another page of the Console (`knowledge/adding.ts`).
 */
import { useEffect, useRef, useState } from 'react'
import { useMoreLines } from '@nexgile/ui/page-search'
import type { ClassFieldProps } from '../../classes/ClassField.tsx'
import type { NamedClass } from '../../classes/words.ts'
import { limitOf, problemOfFile } from '../../files/sending-words.ts'
import { withLateTexts } from '../../i18n/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { sizeOf } from '../../ui/size.ts'
import { Icon } from '../../ui/Icon.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { useHeard } from '../../ui/Voice.tsx'
import { type AddedFile, type Adding, type Arrived, type BaseDesk, limitsOf } from '../adding.ts'
import { type Choice, fromDrop, fromInput } from '../choosing.ts'
import { isSaved } from '../saved-base.ts'
import { whyUnreadable } from '../words.ts'
import { Refused } from './Refused.tsx'

/** In an area with rules for classes of information. */
const CLASS = { path: 'bases/class', load: async () => (await withLateTexts(import('../../classes/ClassField.tsx'), 'classes')).ClassField }

/** Files that fall anywhere on the page. Without this, the browser opens one of them in the place of the page. */
function useDropped(onDrop: (choice: Choice) => void): boolean {
  const [isOver, setOver] = useState(false)
  const take = useRef(onDrop)
  take.current = onDrop
  useEffect(() => {
    const hasFiles = (event: globalThis.DragEvent): boolean => event.dataTransfer?.types.includes('Files') === true
    const over = (event: globalThis.DragEvent): void => {
      if (!hasFiles(event)) return
      event.preventDefault()
      // for whoever drags it, `ui/writing.ts` says elsewhere that nothing takes it
      event.dataTransfer!.dropEffect = 'copy'
      setOver(true)
    }
    const left = (event: globalThis.DragEvent): void => {
      // from one part of the page to the next one is no way out
      if (event.relatedTarget === null) setOver(false)
    }
    const drop = (event: globalThis.DragEvent): void => {
      if (!hasFiles(event)) return
      event.preventDefault()
      setOver(false)
      void fromDrop(event.dataTransfer!.items).then((choice) => take.current(choice))
    }
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', left)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragover', over)
      window.removeEventListener('dragleave', left)
      window.removeEventListener('drop', drop)
    }
  }, [])
  return isOver
}

/** Large while nothing is in the base, and one line above the list later. `everyKind`: the area has the part `files`, so an Excel file is read here too. */
export function DropPlace({ desk, most, isFirst, everyKind, classes, onSaved }: { desk: BaseDesk; most: number; isFirst: boolean; everyKind: boolean; /** What somebody can say of the class of a file here. */ classes: readonly NamedClass[]; /** They are a saved knowledge base, and not documents. */ onSaved(files: readonly File[]): void }) {
  const { t, language } = useTexts()
  const files = useRef<HTMLInputElement>(null)
  const folder = useRef<HTMLInputElement | null>(null)
  const saved = useRef<HTMLInputElement>(null)
  const [note, setNote] = useState<string | null>(null)
  const [ofClass, setOfClass] = useState(desk.ofClass)
  const add = (choice: Choice): void => {
    setNote(choice.chosen.length === 0 ? t(choice.leftOut > 0 || choice.lost > 0 ? 'bases.add.nothingLeft' : 'bases.add.nothing') : null)
    void (async () => {
      // whoever drops a saved knowledge base means what is in it
      const whole = new Set<File>()
      for (const { file } of choice.chosen) if (await isSaved(file)) whole.add(file)
      const chosen = choice.chosen.filter(({ file }) => !whole.has(file))
      if (chosen.length > 0) desk.add({ ...choice, chosen }, most)
      if (whole.size > 0) onSaved([...whole])
    })()
  }
  const isOver = useDropped(add)
  const input = {
    type: 'file', multiple: true, className: 'hidden', tabIndex: -1,
    onChange: ({ currentTarget }: { currentTarget: HTMLInputElement }) => {
      add(fromInput(currentTarget.files ?? []))
      // the same files once more are a choice too
      currentTarget.value = ''
    },
  }
  useHeard(() => note ?? '', { when: note })
  return (
    <div data-drop data-tour-at="add-files" className={`mb-4 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-lg border border-dashed px-4 ${isFirst ? 'justify-center py-10 text-center' : 'py-3'} ${isOver ? 'border-accent bg-fill-selected' : 'border-control bg-sunken'}`}>
      {!isFirst && <Icon name="into" className="size-5 text-accent" />}
      <div className={isFirst ? 'basis-full' : 'min-w-48 flex-1'}>
        {isFirst && <Icon name="into" className="mx-auto mb-2 size-8 text-accent" />}
        <p className="font-semibold">{t(isOver ? 'bases.add.drop' : isFirst ? 'bases.add.first' : 'bases.add')}</p>
        <p className="text-label text-secondary">{t(everyKind ? 'bases.add.moreKinds' : 'bases.add.more', { most: limitOf(language, most) })}</p>
        {note !== null && <p className="mt-1 text-label font-medium">{note}</p>}
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <Button look={isFirst ? 'main' : 'usual'} onClick={() => files.current?.click()}>
          {t('bases.add.files')}
        </Button>
        {/* a phone has no folders to choose */}
        <Button className="max-sm:pointer-coarse:hidden" onClick={() => folder.current?.click()}>
          {t('bases.add.folder')}
        </Button>
        <Button onClick={() => saved.current?.click()}>{t('bases.add.saved')}</Button>
      </div>
      {classes.length > 0 && (
        <div className="basis-full text-start">
          <OpenPage<ClassFieldProps>
            page={CLASS} of="documents" choices={classes} value={ofClass}
            onChoose={(chosen) => {
              desk.ofClass = chosen
              setOfClass(chosen)
            }}
          />
        </div>
      )}
      <input {...input} ref={files} data-chooser="files" />
      <input
        {...input}
        ref={(field) => {
          folder.current = field
          // React does not know this one
          field?.setAttribute('webkitdirectory', '')
        }}
        data-chooser="folder"
      />
      <input
        ref={saved} type="file" accept=".zip,application/zip" multiple className="hidden" tabIndex={-1} data-chooser="saved"
        onChange={({ currentTarget }) => {
          const chosen = [...(currentTarget.files ?? [])]
          currentTarget.value = ''
          onSaved(chosen)
        }}
      />
    </div>
  )
}

/** So many files are named at first: those with something to do come before the others. */
const FIRST_ROWS = 50
const ORDER: ReadonlyArray<AddedFile['state']> = ['refused', 'unreadable', 'broken', 'sends', 'there', 'waits', 'reads', 'added']

/** What becomes of the files that this browser is adding. */
export function AddingCard({ desk, adding, needsApproval }: { desk: BaseDesk; adding: Adding; needsApproval: boolean }) {
  const texts = useTexts()
  const { t, language } = texts
  const [most, setMost] = useMoreLines(FIRST_ROWS)
  const { files, count, leftOut, lost, same, toRead, error, isOver } = adding
  const isWrong = count.refused + count.unreadable
  const given = count.reads + count.added + count.unreadable
  const open = count.waits + count.sends + count.broken + count.there
  const all = files.length - count.refused
  const title = isOver ? (count.added > 0 ? t('bases.adding.over', { count: count.added }) : t('bases.adding.overNone')) : open > 0 ? t('bases.adding.sends', { done: count.there + given, count: all }) : t('bases.adding.reads', { count: toRead || count.reads })
  const broken = t(files.some(({ state, isNoRoom }) => state === 'broken' && isNoRoom) ? 'sending.noRoom' : 'sending.broken')
  const wrong = isWrong > 0 ? t('bases.adding.wrong', { count: isWrong }) : ''
  // the numbers count up in the sight of the person, and are not read out one by one
  useHeard(() => (isOver ? [title, wrong].filter(Boolean).join(' ') : count.broken > 0 ? broken : t('bases.adding.begun', { count: all })), { when: isOver ? 'over' : count.broken > 0 ? 'broken' : `goes ${files.length}`, isAnswer: true })
  const sorted = files.toSorted((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state))
  // when all is done, only what is left to do is worth a line
  const rows = isOver ? sorted.filter(({ state }) => state === 'refused' || state === 'unreadable') : sorted
  const part = all === 0 ? 1 : (files.reduce((sum, { state, sent, size }) => sum + (state === 'refused' ? 0 : state === 'waits' || state === 'sends' || state === 'broken' ? (size === 0 ? 0 : sent / size) : 1), 0) + given) / (2 * all)
  return (
    <section aria-label={t('bases.adding')} data-adding={isOver ? 'over' : 'goes'} className="mb-4 rounded-lg border bg-paper p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-60">
          <p className="font-semibold">
            {title} {isOver && wrong && <span className="text-destructive">{wrong}</span>}
          </p>
          <div className="text-label text-secondary">
            {isOver && count.added > 0 && needsApproval && <p>{t('bases.adding.waits')}</p>}
            {isOver && same > 0 && <p>{t('bases.adding.same', { count: same })}</p>}
            {leftOut > 0 && <p>{t('bases.adding.leftOut', { count: leftOut })}</p>}
            {lost > 0 && <p>{t('bases.adding.lost', { count: lost })}</p>}
            {!isOver && <p>{t('bases.adding.more')}</p>}
          </div>
        </div>
        {isOver ? <Button onClick={() => desk.close()}>{t('bases.adding.close')}</Button> : open > 0 && <Button onClick={() => desk.stop()}>{t('bases.adding.stop')}</Button>}
      </div>
      {!isOver && (
        <div aria-hidden className="mt-3 h-1.5 overflow-hidden rounded-full bg-fill-selected">
          <div className="h-full bg-accent-solid motion-safe:transition-[width]" style={{ width: `${Math.round(part * 100)}%` }} />
        </div>
      )}
      {count.broken > 0 && <GoOn desk={desk} text={broken} />}
      {error && (
        <div role="alert" className="mt-3 space-y-2">
          <Refused failure={{ error, isHeard: true }} />
          <Button onClick={() => desk.goOn()}>{t('shell.again')}</Button>
        </div>
      )}
      {rows.length > 0 && (
        <ul className="mt-3 max-h-96 divide-y divide-subtle overflow-y-auto">
          {rows.slice(0, most).map((file) => (
            <FileRow key={file.key} file={file} language={language} onTakeOut={() => desk.takeOut(file.key)} />
          ))}
        </ul>
      )}
      {rows.length > most && (
        <Button className="mt-2" onClick={() => setMost(most + 200)}>
          {t('bases.adding.rest', { count: rows.length - most })}
        </Button>
      )}
    </section>
  )
}

function GoOn({ desk, text }: { desk: BaseDesk; text: string }) {
  const { t } = useTexts()
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-label">
      <p className="min-w-40 flex-1">{text}</p>
      <Button onClick={() => desk.goOn()}>{t('sending.again')}</Button>
    </div>
  )
}

function FileRow({ file, language, onTakeOut }: { file: AddedFile; language: 'en' | 'de'; onTakeOut(): void }) {
  const texts = useTexts()
  const { t } = texts
  const { name, size, most, state, sent, isNoRoom, problem, why, requestId } = file
  const isWrong = state === 'refused' || state === 'unreadable'
  const shown = visible(name)
  const percent = size === 0 ? 0 : Math.floor((sent / size) * 100) / 100
  return (
    <li data-file={name} data-state={state} className="flex items-start gap-2 py-2 text-label">
      <Icon name={isWrong ? 'warning' : state === 'added' ? 'check' : 'file'} className={`mt-0.5 ${isWrong ? 'text-destructive' : ''}`} />
      <div className="min-w-0 flex-1">
        <p className="wrap-anywhere">
          <bdi className="font-medium">{shown}</bdi> <span className="text-secondary">{sizeOf(language, size)}</span>
        </p>
        {isWrong && (
          <p className="font-medium wrap-anywhere text-destructive">
            {state === 'unreadable' ? whyUnreadable(texts, why ?? 'other') : problemOfFile(texts, { problem, size }, limitsOf(most))}
            {problem === 'other' && requestId && <span className="block font-normal text-secondary">{t('shell.error.number', { number: requestId })}</span>}
          </p>
        )}
      </div>
      {!isWrong && <span className="shrink-0 text-secondary tabular-nums">{state === 'sends' ? new Intl.NumberFormat(language, { style: 'percent' }).format(percent) : t(state === 'broken' && isNoRoom ? 'bases.file.noRoom' : `bases.file.${state}`)}</span>}
      {(state === 'waits' || state === 'sends' || state === 'broken' || state === 'there' || state === 'refused') && (
        <Button aria-label={t('shell.takeOut.of', { title: shown })} title={t('shell.takeOut')} className="-my-1 shrink-0 border-transparent bg-transparent px-2" onClick={onTakeOut}>
          <Icon name="cross" />
        </Button>
      )}
    </li>
  )
}

/** After the page was loaded anew: what had arrived of a folder, which the browser cannot open again by itself. */
export function ArrivedCard({ desk, arrived }: { desk: BaseDesk; arrived: readonly Arrived[] }) {
  const { t } = useTexts()
  return (
    <div className="mb-4">
      <Notice title={t('bases.arrived', { count: arrived.length })}>
        <p>{t('bases.arrived.more')}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button onClick={() => desk.addArrived()}>{t('bases.arrived.add', { count: arrived.length })}</Button>
          <Button onClick={() => desk.dropArrived()}>{t('bases.arrived.drop')}</Button>
        </div>
      </Notice>
    </div>
  )
}
