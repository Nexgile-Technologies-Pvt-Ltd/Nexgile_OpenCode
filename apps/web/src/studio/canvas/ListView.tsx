/** The same workflow as a nested list, with the same steps, words, marks and side pages. It fits on a phone, and a screen reader reads it. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { TriangleAlert } from 'lucide-react'
import type { PackageNote } from '@nexgile/agent-spec/schema'
import { isWrong, nameOfStep, type PictureLane, type PictureStep } from '@nexgile/agent-picture'
import { iconOfStep, START_ICON } from '@nexgile/agent-picture/page'
import { stepOf } from '../notes/model'
import { NoteRow } from '../notes/NotesList'
import { factsInWords, kindWord, laneWords, startWords } from './facts'
import { FactIcon, InsertButton, Mark, type StepsViewProps } from './PictureView'
import { isInHand, PullMark, useHeldKey } from './PullMarks'

interface ListProps extends Omit<StepsViewProps, 'active'> {
  /** Everything about a step, below it when it is open. */
  renderDetails(step: PictureStep): ReactNode
  notes?: readonly PackageNote[]
  onNote?(id: string): void
}

/** What people wrote about a step, below it. `isAtEnd`: about no step that is there. */
function Notes({ of, isAtEnd = false, onNote }: { of: readonly PackageNote[]; isAtEnd?: boolean; onNote: ListProps['onNote'] }) {
  const { t } = useTranslation()
  if (of.length === 0 || !onNote) return null
  return (
    <ul role="list" className="ms-2 flex min-w-0 flex-col gap-2 sm:ms-4">
      {of.map((note) => <li key={note.id} className="min-w-0"><NoteRow note={note} place={isAtEnd && 'step' in note.at ? { words: t('studio.notes.stepGoneOf', { step: note.at.step }), isGone: true } : null} onOpen={({ id }) => onNote(id)} /></li>)}
    </ul>
  )
}

/** In the room between two steps, for the step that is pulled. */
const PULL_LINE = 'inset-x-0 -bottom-1.5 h-1'

function Step({ step, lane, insert, ...props }: ListProps & { step: PictureStep; lane: string; insert: ReactNode }) {
  const { context, words, came, open, found, onActive, onOpen, renderDetails, notes, onNote, picture } = props
  const word = words.get(step.key)
  const Icon = iconOfStep(step)
  const wrong = isWrong(step)
  const isHeld = isInHand(useHeldKey(), step.key)
  return (
    <li className="relative flex min-w-0 flex-col gap-2">
      <button
        type="button"
        aria-expanded={step.key === open}
        onFocus={() => onActive(step.key)}
        onClick={() => onOpen(step.key)}
        className={`flex w-full min-w-0 flex-col items-start gap-1 rounded-lg border p-3 text-start outline-none focus-visible:ring-2 focus-visible:ring-accent ${wrong ? 'border-destructive' : 'border-[color:var(--border-control)]'} ${isHeld ? 'border-dashed bg-sunken' : found.has(step.key) ? 'bg-[color-mix(in_srgb,var(--accent-solid)_14%,var(--surface-raised))]' : 'bg-raised hover:bg-sunken'} ${step.key === open ? 'ring-2 ring-accent' : ''}`}
        data-step={step.id}
        data-step-key={step.key}
        data-step-kind={step.known ?? 'unknown'}
        data-found={found.has(step.key) || undefined}
        data-in-hand={isHeld || undefined}
      >
        <span className="flex min-w-0 items-center gap-1.5 text-label-sm font-medium text-secondary">
          <Icon aria-hidden="true" className="size-4 shrink-0" />{kindWord(context.t, step)}
          {word && <Mark word={word} />}
          {wrong && <TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-destructive" />}
        </span>
        <span dir="auto" className="w-full min-w-0 text-label font-semibold wrap-anywhere">{step.title || context.t('studio.canvas.noTitle')}</span>
        {factsInWords(context, step).map(({ name, text }) => (
          <span key={name} dir="auto" className={`w-full min-w-0 text-label-sm wrap-anywhere ${name === 'circle' || name === 'finding' ? 'text-destructive' : 'text-secondary'}`} data-fact={name}><FactIcon name={name} />{(name === 'what' && came.get(step.key)) || text}</span>
        ))}
      </button>
      {step.key === open && renderDetails(step)}
      {notes && <Notes of={notes.filter((note) => stepOf(picture, note) === step)} onNote={onNote} />}
      {[...step.lanes, ...(step.failure ? [step.failure] : [])].map((lane) => <Lane key={lane.key} {...props} lane={lane} />)}
      {insert}
      <PullMark lane={lane} after={step.key} className={PULL_LINE} />
    </li>
  )
}

function Lane({ lane, isWhole = false, ...props }: ListProps & { lane: PictureLane; isWhole?: boolean }) {
  const { title, when } = laneWords(props.context, lane, isWhole)
  return (
    // No landmark: a workflow can have many of them, and several with the same name such as "Otherwise"
    <div role="group" aria-label={[title, when].filter(Boolean).join(', ') || props.context.t('studio.canvas.lane.inside')} className={`ms-2 flex min-w-0 flex-col gap-2 border-s-2 ps-3 sm:ms-4 sm:ps-4 ${lane.kind === 'failure' ? 'border-dashed border-destructive' : 'border-[color:var(--border-control)]'}`} data-lane={lane.kind}>
      {title && (
        <div dir="auto" className="min-w-0 wrap-anywhere">
          <p className="text-label font-semibold">{title}</p>
          {when && <p className="text-label-sm text-secondary">{when}</p>}
        </div>
      )}
      <Steps {...props} lane={lane} />
    </div>
  )
}

/** The "+" after a step, or before the first one of a lane. */
function Insert({ places, onInsert, lane, after }: Pick<ListProps, 'places' | 'onInsert'> & { lane: string; after: string | null }) {
  const place = onInsert && places?.find((one) => one.lane === lane && one.after === after)
  return place ? <InsertButton place={place} onInsert={onInsert} className="self-center" /> : null
}

function Steps({ lane, ...props }: ListProps & { lane: PictureLane }) {
  const { places, onInsert, picture } = props
  const { steps, key } = lane
  const isMain = lane === picture.main
  if (steps.length === 0) {
    return (
      <>
        <p className="relative text-label-sm text-secondary">{props.context.t('studio.canvas.lane.empty')}<PullMark lane={key} after={null} className={PULL_LINE} /></p>
        <Insert places={places} onInsert={onInsert} lane={key} after={null} />
      </>
    )
  }
  return (
    <>
      {isMain && <Insert places={places} onInsert={onInsert} lane={key} after={null} />}
      <ol role="list" className="relative flex min-w-0 flex-col gap-2">
        <PullMark lane={key} after={null} className="inset-x-0 -top-1.5 h-1" />
        {steps.map((step) => <Step key={nameOfStep(picture, step)} {...props} step={step} lane={key} insert={<Insert places={places} onInsert={onInsert} lane={key} after={step.key} />} />)}
      </ol>
    </>
  )
}

export function ListView(props: ListProps) {
  const { t } = useTranslation()
  const { picture, onStart, notes = [], onNote } = props
  const free = notes.filter((note) => stepOf(picture, note) === null)
  return (
    <div role="group" aria-label={t('studio.canvas.listOf', { title: picture.title })} data-keeps-place="page" className="min-w-0 flex-1 bg-navigator p-3 sm:p-4 min-[50rem]:min-h-0 min-[50rem]:overflow-y-auto" data-canvas-list="">
      <div className="flex w-full max-w-full min-w-0 flex-col gap-3">
        <div className="min-w-0 rounded-lg border border-[color:var(--border-control)] bg-raised p-3">
          <p className="flex items-center gap-1.5 text-label-sm font-medium text-secondary"><START_ICON aria-hidden="true" className="size-4" />{t('studio.canvas.start.word')}</p>
          {startWords(t, picture.value).map((words) => <p key={words} dir="auto" className="text-label wrap-anywhere">{words}</p>)}
          {onStart && <button type="button" onClick={onStart} className="mt-1 rounded-sm text-label-sm font-medium text-accent underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent" data-canvas-start="">{t('studio.edit.openWorkflow')}</button>}
        </div>
        <Steps {...props} lane={picture.main} />
        {picture.failure && <Lane {...props} lane={picture.failure} isWhole />}
        {free.length > 0 && (
          <section aria-label={t('studio.notes.elsewhere')} className="flex min-w-0 flex-col gap-2 border-t border-border pt-3" data-free-notes={free.length}>
            <h3 className="text-label-sm font-medium text-secondary">{t('studio.notes.elsewhere')}</h3>
            <Notes of={free} isAtEnd onNote={onNote} />
          </section>
        )}
      </div>
    </div>
  )
}
