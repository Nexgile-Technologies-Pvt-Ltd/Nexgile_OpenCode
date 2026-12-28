/**
 * The notes of a project for the page with its pictures (FLW-8): which are open, which one is read or written, and what a person does with
 * them. The address keeps the note that is open (`?note=`), so a link and a message lead to it. A change is one of the package, like every
 * other one on this page: it is saved by itself and can be taken back.
 */
import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { FileDown, FileUp, StickyNote } from 'lucide-react'
import type { Command, Edited } from '@nexgile/agent-spec/edit'
import type { PackageFiles, PackageModel } from '@nexgile/agent-spec/files'
import { notesIn } from '@nexgile/agent-spec/notes'
import { filePath, NOTE_COLOURS, PACKAGE_LIMITS, type Json, type NoteColour, type PackageNote } from '@nexgile/agent-spec/schema'
import type { PlatformClient } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { arrange, type Picture } from '@nexgile/agent-picture'
import type { WorkflowOfPackage } from '@nexgile/agent-picture/files'
import { formatNumber } from '../../format'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useKnownSession } from '../../shell/session'
import { stepTitles } from '../changes/comparison'
import { today } from '../edit/new-things'
import { PANEL_BUTTON } from '../edit/panel'
import { titleOfStep } from '../words'
import { answerNote, closeNote, deleteNote, newNoteId, openNoteAgain, placeIn, placeNotes, setOfNote, stepOf, writeNote, type PlaceOnPicture } from './model'
import type { NotesOnPicture } from './NoteCards'
import { useNotePeople } from './note-people'
import { NewNotePanel, NoteGonePanel, NotePanel, type NoteChanges } from './NotePanel'
import { NotesList, type PlaceWords } from './NotesList'

/** What the canvas shows of them. */
export interface CanvasNotes extends NotesOnPicture {
  /** The open ones of this workflow, and the one that is being written. */
  notes: readonly PackageNote[]
  /** A press on a step or on a free place is the place of the note that is being written. */
  onPlace: ((at: PlaceOnPicture) => void) | null
  /** Begins one. `at`: a free place that the person sees. */
  onNew: ((at: PlaceOnPicture) => void) | null
  /** In the bar above the picture. */
  tool: ReactNode
  /** Below the picture, beside the button for a new note. */
  files: ReactNode
  aside: ReactNode | null
  /** Closes the page at the side. */
  onClose(): void
}

/** How a project becomes a file, and a file a version of it. */
export interface AsFile {
  save(): void
  /** Null: the person only reads. */
  takeIn: (() => void) | null
}

export interface NotesOfPage {
  client: Pick<PlatformClient, 'call'>
  projectId: string
  files: PackageFiles
  model: PackageModel
  workflows: readonly WorkflowOfPackage[]
  /** The workflow that the page shows. */
  workflow: string | undefined
  picture: Picture
  /** The note that the address names. */
  noteId: string | null
  /** Null: the person only reads. */
  editing: { run(commands: Command | readonly Command[], words: string): Extract<Edited, { ok: true }> | null; isLocked: boolean } | null
  asFile: AsFile | undefined
  /** Another place of the page. Any other page at the side closes. */
  go(place: { workflow: string | undefined; note: string | null }): void
}
type Page = { is: 'list' } | { is: 'new'; at: PlaceOnPicture; colour: NoteColour }

const NEW = '+'
const focusCard = (id: string) => focusSoon(() => document.querySelector<HTMLElement>(`[data-note-card="${CSS.escape(id)}"], [data-note-row="${CSS.escape(id)}"]`))
const focusTool = () => focusSoon(() => document.querySelector<HTMLElement>('[data-notes-open]'))

/** Undefined while this part of Studio is off. `closePage` is for another page that opens at the side. */
export function useNotes({ client, projectId, files, model, workflows, workflow, picture, noteId, editing, asFile, go }: NotesOfPage): { canvas: CanvasNotes; closePage(): void } | undefined {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const user = useKnownSession().session?.user
  const me = user?.displayName?.trim() || user?.email || ''
  const people = useNotePeople(client, orgId, projectId)
  const all = useMemo(() => notesIn(files), [files])
  const [page, setPage] = useState<Page | null>(null)
  /** The note was opened in the list, and leads back to it. */
  const [isFromList, setFromList] = useState(false)
  const shown = noteId === null ? null : (all.find(({ id }) => id === noteId) ?? null)

  const open = useCallback((note: PackageNote, fromList = false) => {
    setPage(null)
    setFromList(fromList)
    go({ workflow: workflows.some(({ id }) => id === note.at.workflow) ? note.at.workflow : workflow, note: note.id })
  }, [go, workflows, workflow])
  const closePage = useCallback(() => {
    setPage(null)
    setFromList(false)
  }, [])
  const close = useCallback(() => {
    closePage()
    if (noteId !== null) go({ workflow, note: null })
    if (shown) focusCard(shown.id)
    else focusTool()
  }, [closePage, go, workflow, noteId, shown])

  const here = useMemo(() => all.filter((note) => !note.closed && note.at.workflow === workflow), [all, workflow])
  const draft = useMemo((): PackageNote | null => (page?.is === 'new' && workflow !== undefined
    ? { id: NEW, text: t('studio.notes.new'), colour: page.colour, at: placeIn(workflow, page.at), by: me, on: today() }
    : null), [page, workflow, me, t])
  // One that is closed stands on the picture only while somebody reads it
  const onPicture = useMemo(() => [...here, ...(shown?.closed && shown.at.workflow === workflow ? [shown] : []), ...(draft ? [draft] : [])], [here, shown, workflow, draft])

  const titles = useMemo(() => stepTitles(model), [model])
  const placeOf = useCallback(({ at }: PackageNote): PlaceWords => {
    const flow = workflows.find(({ id }) => id === at.workflow)
    if (!flow) return { words: t('studio.notes.workflowGone', { workflow: at.workflow }), isGone: true }
    if (!('step' in at)) return { words: flow.title, isGone: false }
    const step = flow.id === workflow ? stepOf(picture, { at })?.title : titleOfStep(titles(flow.id), at.step)
    // A workflow with a mistake in it says nothing about its steps
    if (step === undefined && (flow.id === workflow || Object.hasOwn(model.workflows, flow.id))) return { words: t('studio.notes.stepGoneIn', { workflow: flow.title }), isGone: true }
    return { words: t('studio.notes.stepIn', { step: step || at.step, workflow: flow.title }), isGone: false }
  }, [workflows, workflow, picture, titles, model, t])

  /** Where the corner of a note is now, for one that leaves its step without a hand that says where to. */
  const cornerOf = (note: PackageNote): PlaceOnPicture => {
    const { x, y } = placeNotes(arrange(picture), picture, onPicture).notes.find((one) => one.note.id === note.id) ?? { x: 0, y: 0 }
    return { x, y }
  }
  const run = editing?.run
  const author = () => ({ name: me, day: today() })
  const short = (note: Pick<PackageNote, 'by'>) => ({ name: note.by })
  const move = (note: PackageNote, at: PlaceOnPicture) => {
    if (workflow === undefined) return
    const place = placeIn(workflow, at)
    if (JSON.stringify(place) === JSON.stringify(note.at)) return
    const step = stepOf(picture, { at: place })
    run?.(setOfNote(note, 'at', place as Json), step ? t('studio.notes.did.toStep', { ...short(note), step: step.title || step.id }) : t('studio.notes.did.moved', short(note)))
  }
  const remove = (note: PackageNote) => {
    if (!run?.(deleteNote(note), t('studio.notes.did.deleted', short(note)))) return
    const next = here[here.findIndex(({ id }) => id === note.id) + 1] ?? here.findLast(({ id }) => id !== note.id)
    closePage()
    if (noteId !== null) go({ workflow, note: null })
    if (next) focusCard(next.id)
    else focusTool()
  }
  const changes: NoteChanges | null = editing && run ? {
    ...people, me, isLocked: editing.isLocked,
    write({ text, colour }) {
      if (page?.is !== 'new' || workflow === undefined) return false
      const id = newNoteId(files)
      if (!run(writeNote(id, { text, colour, at: placeIn(workflow, page.at) }, author()), t('studio.notes.did.written'))) return false
      closePage()
      focusCard(id)
      return true
    },
    answer: (note, text) => run(answerNote(note, text, author()), t('studio.notes.did.answered', short(note))) !== null,
    rewrite: (note, text) => run(setOfNote(note, 'text', text), t('studio.notes.did.changed', short(note))) !== null,
    colour: (note, colour) => void run(setOfNote(note, 'colour', colour), t('studio.notes.did.coloured', short(note))),
    toStep: (note, step) => move(note, { step }),
    toFree: (note) => move(note, cornerOf(note)),
    close: (note) => void run(closeNote(note, author()), t('studio.notes.did.closed', short(note))),
    openAgain: (note) => void run(openNoteAgain(note), t('studio.notes.did.opened', short(note))),
    remove,
  } : null

  if (!asFile) return undefined
  const draftsOf = `${user?.id ?? ''}.${projectId}`
  const setPlace = (at: PlaceOnPicture) => setPage((now) => (now?.is === 'new' ? { ...now, at } : now))
  const openCount = all.filter((note) => !note.closed).length
  const aside = page?.is === 'new' && changes && draft
    ? (
        <NewNotePanel
          draft={draft} isFull={all.length >= PACKAGE_LIMITS.notes} picture={picture} draftsOf={draftsOf} changes={changes} onClose={close}
          onColour={(colour) => setPage({ ...page, colour })} onStep={(step) => setPlace({ step })} onFree={() => setPlace(cornerOf(draft))}
        />
      )
    : page?.is === 'list'
      ? <NotesList notes={all} placeOf={placeOf} mayWrite={changes !== null} onOpen={(note) => open(note, true)} onClose={close} />
      : shown
        ? <NotePanel key={shown.id} note={shown} picture={picture} isHere={shown.at.workflow === workflow} draftsOf={draftsOf} changes={changes} onClose={close} back={isFromList ? { title: t('studio.notes.all'), go: () => { setPage({ is: 'list' }); setFromList(false); go({ workflow, note: null }) } } : null} />
        : noteId !== null ? <NoteGonePanel broken={files.has(filePath('notes', noteId)) ? filePath('notes', noteId) : null} onClose={close} /> : null
  const canWrite = changes !== null && !changes.isLocked
  return {
    closePage,
    canvas: {
      notes: onPicture, open: noteId, aside, onClose: close,
      isNew: ({ id }) => id === NEW,
      onOpen: (id) => {
        const note = all.find((one) => one.id === id)
        if (id === noteId && page === null) close()
        else if (note) open(note)
      },
      onMove: canWrite ? move : null,
      onRemove: canWrite ? remove : null,
      onPlace: page?.is === 'new' ? setPlace : null,
      onNew: canWrite && workflow !== undefined ? (at) => {
        if (noteId !== null) go({ workflow, note: null })
        setFromList(false)
        setPage({ is: 'new', at, colour: NOTE_COLOURS[0] })
      } : null,
      tool: (
        <button
          type="button" aria-expanded={page?.is === 'list'} className={PANEL_BUTTON} data-notes-open={openCount}
          onClick={() => {
            if (page?.is === 'list') return close()
            if (noteId !== null) go({ workflow, note: null })
            setPage({ is: 'list' })
          }}
        >
          <StickyNote aria-hidden="true" className="size-4" />{t('studio.notes.all')}
          {openCount > 0 && <span className="rounded-full border border-border bg-sunken px-1.5 text-xs text-secondary tabular-nums"><span aria-hidden="true">{formatNumber(openCount)}</span><span className="sr-only">{t('studio.notes.open', { count: openCount, number: formatNumber(openCount) })}</span></span>}
        </button>
      ),
      files: (
        <>
          {asFile.takeIn && <button type="button" onClick={asFile.takeIn} className={PANEL_BUTTON} data-take-in-open=""><FileUp aria-hidden="true" className="size-4" />{t('studio.asFile.take.title')}</button>}
          <button type="button" onClick={asFile.save} className={PANEL_BUTTON} data-save-as-file-open=""><FileDown aria-hidden="true" className="size-4" />{t('studio.asFile.save.title')}</button>
        </>
      ),
    },
  }
}
