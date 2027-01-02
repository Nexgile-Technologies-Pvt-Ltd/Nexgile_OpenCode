/** The page of a note at the side of the picture (FLW-8): what it says, what others answered, its colour, its place, and whether it is done. */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, CircleCheck, Pencil, RotateCcw, StickyNote, Trash2 } from 'lucide-react'
import { NOTE_COLOURS, PACKAGE_LIMITS, type NoteColour, type PackageNote } from '@nexgile/agent-spec/schema'
import { formatDay, formatNumber } from '../../format'
import { Notice } from '../../pages/page-parts'
import { CommentComposer } from '../../specs/comments/MentionPicker'
import { sessionDrafts, type DraftStore } from '../../specs/comments/model'
import { isMac } from '@/lib/platform'
import type { Picture } from '@nexgile/agent-picture'
import { FOCUS } from '../changes/parts'
import { Panel, PANEL_BUTTON, PANEL_LABEL, type PanelProps } from '../edit/panel'
import { FILTER_FIELD } from '../layout'
import { colourOf, isOwn, stepOf } from './model'
import { PAPER, paperOf } from './NoteCards'
import type { NotePeople } from './note-people'
import { NoteText } from './NoteText'

const drafts: DraftStore = sessionDrafts()

function Colours({ value, disabled, onChange }: { value: NoteColour; disabled: boolean; onChange(colour: NoteColour): void }) {
  const { t } = useTranslation()
  const name = useId()
  return (
    <fieldset disabled={disabled} className="flex min-w-0 flex-col gap-1.5">
      <legend className={`mb-1.5 ${PANEL_LABEL}`}>{t('studio.notes.colour')}</legend>
      <div className="flex min-w-0 flex-wrap gap-2">
        {NOTE_COLOURS.map((colour) => (
          <label key={colour} title={t(`studio.notes.colours.${colour}`)} className={`relative grid size-9 cursor-pointer place-items-center rounded-lg border-2 ${PAPER} has-checked:border-accent! has-focus-visible:ring-2 has-focus-visible:ring-accent has-disabled:cursor-default has-disabled:opacity-60`} style={paperOf(colour)}>
            <input type="radio" name={name} value={colour} checked={value === colour} onChange={() => onChange(colour)} aria-label={t(`studio.notes.colours.${colour}`)} className="absolute inset-0 size-full cursor-pointer appearance-none rounded-lg opacity-0 outline-none" data-note-colour-choice={colour} />
            {value === colour && <Check aria-hidden="true" className="size-4 text-accent" />}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

/** A step by its title, or a free place. For whoever pulls no note with a mouse. */
function PlaceField({ picture, isHere = true, note, disabled, hint, onStep, onFree }: { picture: Picture; /** The picture is the one of its workflow. */ isHere?: boolean; note: Pick<PackageNote, 'at'>; disabled: boolean; hint: string; onStep(id: string): void; onFree(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const step = isHere ? stepOf(picture, note) : null
  const isGone = !isHere || (step === null && 'step' in note.at)
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className={PANEL_LABEL}>{t('studio.notes.place')}</label>
      <select
        id={id} value={isGone ? 'gone' : step ? `step ${step.id}` : 'free'} disabled={disabled} aria-describedby={`${id}-hint`}
        onChange={({ target }) => (target.value === 'free' ? onFree() : onStep(target.value.slice('step '.length)))}
        className={`${FILTER_FIELD} h-9 min-w-0 truncate text-label-sm`} data-note-place=""
      >
        {isGone && <option value="gone" disabled>{isHere && 'step' in note.at ? t('studio.notes.stepGoneOf', { step: note.at.step }) : t('studio.notes.workflowGone', { workflow: note.at.workflow })}</option>}
        <option value="free">{t('studio.notes.free')}</option>
        {picture.steps.filter((one) => one.id).map((one) => <option key={one.key} value={`step ${one.id}`}>{t('studio.notes.atStep', { step: one.title || one.id })}</option>)}
      </select>
      <p id={`${id}-hint`} className="text-label-sm text-secondary">{hint}</p>
    </div>
  )
}

function Said({ text, by, on, children }: { text: string; by: string; on: string; children?: ReactNode }) {
  return (
    <>
      <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-label-sm"><span dir="auto" className="min-w-0 font-semibold wrap-anywhere">{by}</span><span className="text-secondary">{formatDay(on)}</span>{children}</p>
      <div dir="auto" className="min-w-0 text-label wrap-anywhere"><NoteText text={text} /></div>
    </>
  )
}

/** What the person can do with notes. A page that only shows them has none of it. */
export interface NoteChanges extends NotePeople {
  /** The name of the person, as it stands at what they write. */
  me: string
  /** Something has to be decided first. */
  isLocked: boolean
  /** False: it was refused, and the page says why. Then what was typed stays. */
  write(note: { text: string; colour: NoteColour }): boolean
  answer(note: PackageNote, text: string): boolean
  rewrite(note: PackageNote, text: string): boolean
  colour(note: PackageNote, colour: NoteColour): void
  toStep(note: PackageNote, step: string): void
  toFree(note: PackageNote): void
  close(note: PackageNote): void
  openAgain(note: PackageNote): void
  remove(note: PackageNote): void
}

interface Frame extends Pick<PanelProps, 'onClose' | 'back'> {
  picture: Picture
  /** The person and the project, for the drafts of what is typed here. */
  draftsOf: string
}

/** Closed by a person or by somebody else: said to who has the page open. */
export function NotePanel({ note, picture, isHere, draftsOf, changes, onClose, back }: Frame & { note: PackageNote; isHere: boolean; changes: NoteChanges | null }) {
  const { t } = useTranslation()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])
  const [isWriting, setWriting] = useState(false)
  const answers = note.answers ?? []
  const isDisabled = !changes || changes.isLocked
  const isFull = answers.length >= PACKAGE_LIMITS.noteAnswers
  return (
    <Panel ref={heading} kind={<><StickyNote aria-hidden="true" className="size-4" />{t('studio.notes.one')}</>} title={t('studio.notes.of', { name: note.by })} onClose={onClose} back={back} data-note-page={note.id}>
      <SaidWhenClosed note={note} />
      <div className={`flex min-w-0 flex-col gap-2 rounded-lg border p-3 ${PAPER}`} style={paperOf(colourOf(note))} data-note-text="">
        {isWriting && changes ? (
          <CommentComposer
            label={t('studio.notes.text')} sendLabel={t('studio.notes.save')} people={changes.people} onMention={changes.onMention} drafts={drafts} draftKey={`studio-note.text.${draftsOf}.${note.id}`} initial={note.text}
            busy={changes.isLocked} mac={isMac} autoFocus onCancel={() => { setWriting(false); heading.current?.focus() }}
            onSend={async (text) => {
              if (text !== note.text && !changes.rewrite(note, text)) return false
              setWriting(false)
              heading.current?.focus()
              return true
            }}
          />
        ) : (
          <Said text={note.text} by={note.by} on={note.on}>
            {changes && isOwn(note, changes.me) && <button type="button" onClick={() => setWriting(true)} disabled={isDisabled} className={`ms-auto inline-flex min-h-7 items-center gap-1 rounded-md px-1.5 text-label-sm font-medium text-secondary hover:bg-fill-hover hover:text-foreground ${FOCUS}`} data-note-rewrite=""><Pencil aria-hidden="true" className="size-3.5" />{t('studio.notes.change')}</button>}
          </Said>
        )}
      </div>
      <section aria-label={t('studio.notes.answersOf')} className="flex min-w-0 flex-col gap-3" data-note-answers-of={answers.length}>
        {answers.length > 0 && <h4 className={PANEL_LABEL}>{t('studio.notes.answers', { count: answers.length, number: formatNumber(answers.length) })}</h4>}
        {answers.length > 0 && (
          <ol role="list" className="flex min-w-0 flex-col gap-3 border-s-2 border-border ps-3">
            {answers.map((answer, index) => <li key={index} className="flex min-w-0 flex-col gap-1" data-note-answer=""><Said {...answer} /></li>)}
          </ol>
        )}
        {changes && (isFull
          ? <Notice tone="info">{t('studio.notes.answersFull', { most: formatNumber(PACKAGE_LIMITS.noteAnswers) })}</Notice>
          : (
              <CommentComposer
                key={note.id} label={t('studio.notes.answerTo')} sendLabel={t('studio.notes.answer')} people={changes.people} onMention={changes.onMention} drafts={drafts} draftKey={`studio-note.answer.${draftsOf}.${note.id}`}
                busy={changes.isLocked} mac={isMac} onSend={async (text) => changes.answer(note, text)}
              />
            ))}
      </section>
      {changes && (
        <>
          <PlaceField picture={picture} isHere={isHere} note={note} disabled={isDisabled} hint={t('studio.notes.placeHint')} onStep={(id) => changes.toStep(note, id)} onFree={() => changes.toFree(note)} />
          <Colours value={colourOf(note)} disabled={isDisabled} onChange={(colour) => changes.colour(note, colour)} />
          <div className="flex min-w-0 flex-wrap gap-2 border-t border-border pt-3">
            {note.closed
              ? <button type="button" onClick={() => changes.openAgain(note)} disabled={isDisabled} className={PANEL_BUTTON} data-note-open-again=""><RotateCcw aria-hidden="true" className="size-4" />{t('studio.notes.openAgain')}</button>
              : <button type="button" onClick={() => changes.close(note)} disabled={isDisabled} className={PANEL_BUTTON} data-note-close=""><CircleCheck aria-hidden="true" className="size-4" />{t('studio.notes.close')}</button>}
            <button type="button" onClick={() => changes.remove(note)} disabled={isDisabled} className={`${PANEL_BUTTON} text-destructive`} data-note-delete=""><Trash2 aria-hidden="true" className="size-4" />{t('studio.notes.delete')}</button>
          </div>
        </>
      )}
    </Panel>
  )
}

function SaidWhenClosed({ note }: { note: PackageNote }) {
  const { t } = useTranslation()
  return (
    <div role="status" className="min-w-0 empty:sr-only">
      {note.closed && <p className="flex min-w-0 items-start gap-1.5 text-label-sm font-medium" data-note-closed=""><CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-[color:var(--success-text)]" /><span dir="auto" className="min-w-0 wrap-anywhere">{t('studio.notes.closedBy', { name: note.closed.by, day: formatDay(note.closed.on) })}</span></p>}
    </div>
  )
}

/** The place is chosen on the picture, or here. Nothing is saved before the person says so, and what is typed stays when the page closes. */
export function NewNotePanel({ draft, isFull, picture, draftsOf, changes, onColour, onStep, onFree, onClose }: Omit<Frame, 'back'> & {
  draft: Pick<PackageNote, 'at' | 'colour'>
  /** The project has all the notes that it can have. */
  isFull: boolean
  changes: NoteChanges
  onColour(colour: NoteColour): void
  onStep(id: string): void
  onFree(): void
}) {
  const { t } = useTranslation()
  return (
    <Panel kind={<><StickyNote aria-hidden="true" className="size-4" />{t('studio.notes.one')}</>} title={t('studio.notes.new')} onClose={onClose} data-new-note="">
      {isFull ? <Notice tone="info">{t('studio.notes.full', { most: formatNumber(PACKAGE_LIMITS.notes) })}</Notice> : (
        <>
          <div className="flex min-w-0 flex-col gap-1.5">
            <p className="text-label-sm text-secondary">{t('studio.notes.textHint')}</p>
            <CommentComposer
              label={t('studio.notes.text')} sendLabel={t('studio.notes.write')} people={changes.people} onMention={changes.onMention} drafts={drafts} draftKey={`studio-note.new.${draftsOf}`}
              busy={changes.isLocked} mac={isMac} autoFocus onCancel={onClose} onSend={async (text) => changes.write({ text, colour: colourOf(draft) })}
            />
          </div>
          <PlaceField picture={picture} note={draft} disabled={changes.isLocked} hint={t('studio.notes.newPlaceHint')} onStep={onStep} onFree={onFree} />
          <Colours value={colourOf(draft)} disabled={changes.isLocked} onChange={onColour} />
        </>
      )}
    </Panel>
  )
}

/** A link to a note that somebody deleted, or that they delete while it is open. `broken`: its file is there, and has a mistake in it. */
export function NoteGonePanel({ broken, onClose }: { broken: string | null } & Pick<PanelProps, 'onClose'>) {
  const { t } = useTranslation()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])
  return (
    <Panel ref={heading} kind={<><StickyNote aria-hidden="true" className="size-4" />{t('studio.notes.one')}</>} title={t(broken ? 'studio.notes.brokenTitle' : 'studio.notes.goneTitle')} onClose={onClose} data-note-not-there={broken ? 'broken' : 'gone'}>
      <p className="text-label-sm wrap-anywhere">{broken ? t('studio.notes.brokenText', { file: broken }) : t('studio.notes.goneText')}</p>
    </Panel>
  )
}
