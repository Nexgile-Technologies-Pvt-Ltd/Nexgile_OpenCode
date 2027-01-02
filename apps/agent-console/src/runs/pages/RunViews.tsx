/**
 * The filters that a person keeps, and those that others share with the area. A view keeps what is asked for and how the table is arranged, never the runs:
 * everybody finds their own with it. Beside that, what the filter finds can be saved as a file.
 */
import { type MouseEvent, useEffect, useId, useRef, useState } from 'react'
import { ApiError, type Answer } from '../../api/client.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { useConsole, useTexts, type Shown } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Menu } from '../../ui/Menu.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { useOpensLater } from '../../ui/opens-later.ts'
import { visible } from '../../ui/outside.ts'
import { Asking, ReasonDialog, type Failure } from '../../ui/ReasonDialog.tsx'
import { useSaw } from '../../ui/use-saw.ts'
import { arrangedBy, isSameLook, type ViewLook } from '../arranged.ts'
import { type Filter, keptOf } from '../filter.ts'
import { type Choices, filterWords, isUnchanged } from '../find-words.ts'

type View = Answer<'run_views.list'>['views'][number]
type Views = Shown<Answer<'run_views.list'>>

const LONGEST = 100

/** How the table is arranged now, as a view and a file take it. */
export type LookNow = Omit<ViewLook, 'hidden' | 'columns'> & { columns: NonNullable<ViewLook['columns']> }

/** `lot`: some of the rows, drawn for an audit. */
export type WantedFile = 'csv' | 'jsonl' | 'lot'

export interface RunViewsProps {
  area: AreaOfMe
  views: Views
  /** The one that the filter came from, as the address has it. */
  chosen: View | undefined
  /** The table is arranged in another way than the chosen one says. */
  isChanged: boolean
  filter: Filter
  look: LookNow
  choices: Choices | undefined
  timeZone: string
  /** `look`: how the view arranges the table. Without it, the table stays as it is. */
  onView(filter: Filter, view: string, look?: ViewLook | null): void
  /** What the filter finds is wanted as a file, or some of it, drawn by lot. */
  onFile(what: WantedFile): void
}

export function RunViews({ area, views, chosen, isChanged: isArranged, filter, look, choices, timeZone, onView, onFile }: RunViewsProps) {
  const texts = useTexts()
  const { t } = texts
  const [isKeeping, setKeeping] = useState(false)
  const all = views.data?.views ?? []
  const [own, others] = [all.filter(({ owner }) => owner.isMe), all.filter(({ owner }) => !owner.isMe)]
  const isChanged = chosen !== undefined && (isArranged || !isUnchanged(chosen, filter))
  const shared = { area: area.id, views, filter, words: filterWords(texts, { ...filter, search: undefined }, choices, timeZone), onView }
  const option = (view: View) => (
    <option key={view.id} value={view.id}>
      {visible(view.name)}
      {view === chosen && isChanged && ` ${t('runs.views.isChanged')}`}
      {!view.owner.isMe && ` (${visible(view.owner.name)})`}
    </option>
  )
  const opens = useOpensLater<void>(() => setKeeping(true))
  /** From the menu, which closes: the focus stands on its button, and comes back to it when what it opens is closed. */
  const save = (what: 'view' | WantedFile, close: () => void) => ({ currentTarget }: MouseEvent<HTMLElement>): void => {
    close()
    currentTarget.closest('details')?.querySelector('summary')?.focus()
    if (what === 'view') opens.press()
    else onFile(what)
  }
  return (
    <>
      <select
        aria-label={t('runs.views')} value={chosen?.id ?? ''} className={`${FIELD} min-w-44 max-sm:flex-1 sm:w-56`}
        onChange={({ target: { value } }) => {
          const view = all.find(({ id }) => id === value)
          if (view) onView(view.filter as Filter, view.id, view.look)
          else onView(filter, '')
        }}
      >
        <option value="">{t(all.length === 0 ? 'runs.views.none' : 'runs.views.choose')}</option>
        {own.length > 0 && <optgroup label={t('runs.views.own')}>{own.map(option)}</optgroup>}
        {others.length > 0 && <optgroup label={t('runs.views.shared')}>{others.map(option)}</optgroup>}
      </select>
      <Menu label={t('runs.views.save')} hasArrow className="w-72">
        {(close) =>
          (['view', 'csv', 'jsonl', 'lot'] as const).map((what) => (
            <Button key={what} aria-haspopup={what === 'view' ? 'dialog' : undefined} className="justify-start border-transparent text-start" onClick={save(what, close)}>
              {t(`runs.views.save.${what}`)}
            </Button>
          ))
        }
      </Menu>
      {isKeeping && <KeepView {...shared} look={look} chosen={isChanged && chosen.mayChange ? chosen : undefined} close={() => setKeeping(false)} />}
      {chosen?.mayChange && (
        <>
          <EditView key={chosen.id} {...shared} chosen={chosen} />
          <DeleteView {...shared} chosen={chosen} />
        </>
      )}
    </>
  )
}

interface DialogProps {
  area: string
  views: Views
  filter: Filter
  /** What it asks for, in a line. */
  words: string
  onView: RunViewsProps['onView']
}

/** What the Runtime says no to, in the words of the page. */
function Failed({ failure: { error, isHeard } }: { failure: Failure }) {
  const { t } = useTexts()
  if (error === null) return <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'runs.views.unsure')}</Notice>
  if (error.reason === 'name_taken') return <Notice kind="bad">{t('runs.views.nameTaken')}</Notice>
  if (error.reason === 'too_many_views') return <Notice kind="bad">{t('runs.views.tooMany')}</Notice>
  if (error.reason === 'changed') return <Notice kind="bad">{t('runs.views.changedMeanwhile')}</Notice>
  return <ErrorWords error={error} />
}

interface Written {
  name: string
  isShared: boolean
}

function Fields({ written, isMissing, onWrite }: { written: Written; isMissing: boolean; onWrite(change: Partial<Written>): void }) {
  const { t } = useTexts()
  const id = useId()
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (isMissing) field.current?.focus()
  }, [isMissing])
  return (
    <>
      <div>
        <label htmlFor={id} className="mb-1 block text-label font-medium">
          {t('runs.views.name')}
        </label>
        <input ref={field} id={id} value={written.name} maxLength={LONGEST} autoComplete="off" aria-invalid={isMissing} aria-describedby={isMissing ? `${id}-missing` : undefined} onChange={(event) => onWrite({ name: event.target.value })} className={FIELD} />
        {isMissing && (
          <p id={`${id}-missing`} role="alert" className="text-label font-medium text-destructive">
            {t('runs.views.name.missing')}
          </p>
        )}
      </div>
      <label className="flex min-h-8 items-start gap-2 text-label pointer-coarse:min-h-11">
        <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={written.isShared} onChange={(event) => onWrite({ isShared: event.target.checked })} />
        <span>
          {t('runs.views.share')} <span className="text-secondary">{t('runs.views.share.more')}</span>
        </span>
      </label>
    </>
  )
}

/** Keeps the filter and the table as a new view, or in the one that they came from. */
function KeepView({ area, views, filter, words, onView, look, chosen, close }: DialogProps & { look: LookNow; chosen: View | undefined; close(): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [written, setWritten] = useState<Written>({ name: '', isShared: false })
  /** As the person has seen it. What somebody else makes of it while the dialog is open, the Runtime has to notice. */
  const [seen] = useState(chosen)
  const [isNew, setNew] = useState(seen === undefined)
  const [isMissing, setMissing] = useState(false)
  const kept = useRef({ id: '', name: '', look: { ...look, hidden: 0 } })
  const before = useRef<ReadonlySet<string>>(new Set())
  const change = isNew ? undefined : seen
  const name = change?.name ?? written.name.trim().normalize()
  const send = async (): Promise<void> => {
    before.current = new Set(views.data?.views.map(({ id }) => id))
    const params = { area }
    const { id } = change
      ? await client('run_views.change', { params: { ...params, view: change.id }, body: { version: change.version, name: change.name, isShared: change.isShared, filter: keptOf(filter), look } })
      : await client('run_views.add', { params, body: { name, isShared: written.isShared, filter: keptOf(filter), look } })
    kept.current = { id, name, look: { ...look, hidden: 0 } }
  }
  /** After an answer that got lost, the list says it. */
  const hasArrived = (): boolean => {
    const found = views.data?.views.find((one) => one.owner.isMe && (change ? one.id === change.id && one.version > change.version && isUnchanged(one, filter) && isSameLook(one.look, arrangedBy(kept.current.look)) : one.name === name && !before.current.has(one.id)))
    if (found) kept.current = { ...kept.current, id: found.id, name }
    return found !== undefined
  }
  return (
    <Asking
      look="main" title={t('runs.views.keep')} confirm={t('runs.views.keep.now')} reasonLabel={null} close={close}
      isReady={() => {
        setMissing(name === '')
        return name !== ''
      }}
      send={send} failed={(failure) => <Failed failure={failure} />} refresh={() => void views.refresh()} at={views.at} hasArrived={hasArrived}
      said={() => t('runs.views.kept', { name: kept.current.name })}
      onDone={() => {
        void views.refresh()
        onView(filter, kept.current.id, kept.current.look)
      }}
    >
      <p className="text-label break-words text-secondary">{words}</p>
      <p className="text-label text-secondary">{t('runs.views.keep.look')}</p>
      {filter.search !== undefined && <Notice>{t('runs.views.noSearch', { search: visible(filter.search) })}</Notice>}
      {seen && (
        <fieldset className="text-label">
          <legend className="sr-only">{t('runs.views.keep')}</legend>
          {[false, true].map((asNew) => (
            <label key={String(asNew)} className="flex min-h-8 items-center gap-2 pointer-coarse:min-h-11">
              <input type="radio" name="as" className="size-4 shrink-0" checked={isNew === asNew} onChange={() => setNew(asNew)} />
              <span className="min-w-0 break-words">{asNew ? t('runs.views.keep.new') : t('runs.views.keep.change', { name: visible(seen.name) })}</span>
            </label>
          ))}
        </fieldset>
      )}
      {isNew && <Fields written={written} isMissing={isMissing && name === ''} onWrite={(more) => setWritten({ ...written, ...more })} />}
    </Asking>
  )
}

/** Another name, or shared with others or not. Its filter stays. */
function EditView({ area, views, onView, filter, chosen }: DialogProps & { chosen: View }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [written, setWritten] = useState<Written>(chosen)
  const [isMissing, setMissing] = useState(false)
  const [seen, setSeen] = useState(chosen)
  const name = written.name.trim().normalize()
  return (
    <ReasonDialog
      label={t('runs.views.edit')} title={t('runs.views.edit.title', { name: visible(chosen.name) })} confirm={t('runs.views.keep.now')} confirmLook="main" reasonLabel={null}
      onOpen={() => {
        setSeen(chosen)
        setWritten({ name: chosen.name, isShared: chosen.isShared })
        setMissing(false)
      }}
      isReady={() => {
        setMissing(name === '')
        return name !== ''
      }}
      send={() => client('run_views.change', { params: { area, view: seen.id }, body: { version: seen.version, name, isShared: written.isShared, filter: seen.filter } })}
      failed={(failure) => <Failed failure={failure} />} refresh={() => void views.refresh()} at={views.at}
      hasArrived={() => chosen.version > seen.version && chosen.name === name && chosen.isShared === written.isShared}
      said={() => t('runs.views.edited', { name })}
      onDone={() => {
        void views.refresh()
        onView(filter, chosen.id)
      }}
    >
      {!chosen.owner.isMe && <Notice>{t('runs.views.ofOther', { name: visible(chosen.owner.name) })}</Notice>}
      <Fields written={written} isMissing={isMissing && name === ''} onWrite={(more) => setWritten({ ...written, ...more })} />
    </ReasonDialog>
  )
}

function DeleteView({ area, views, onView, filter, chosen }: DialogProps & { chosen: View }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const saw = useSaw(chosen.version)
  const send = async (): Promise<void> => {
    try {
      await saw.send((version) => client('run_views.delete', { params: { area, view: chosen.id }, query: { version } }))
    } catch (error) {
      // somebody else was faster: it is gone, and that is what was wanted
      if (!(error instanceof ApiError && error.code === 'not_found')) throw error
    }
  }
  return (
    <ReasonDialog
      label={t('runs.views.delete')} title={t('runs.views.delete.title', { name: visible(chosen.name) })} confirm={t('runs.views.delete.now')} confirmLook="danger" reasonLabel={null}
      onOpen={saw.open} send={send} failed={(failure) => <Failed failure={failure} />} refresh={() => void views.refresh()} at={views.at}
      goesAway said={() => t('runs.views.deleted', { name: visible(chosen.name) })}
      onDone={() => {
        void views.refresh()
        onView(filter, '')
      }}
    >
      <p className="text-label">{t(chosen.isShared ? 'runs.views.delete.shared' : 'runs.views.delete.own')}</p>
    </ReasonDialog>
  )
}
