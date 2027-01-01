/** The side page of a step for who may change it: what can be done with it, its form, and below it the same in words. */
import { forwardRef, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, CopyPlus, MoveRight, Trash2 } from 'lucide-react'
import { lookAt } from '@nexgile/agent-spec/files'
import { partOfPath, type PartName } from '@nexgile/agent-spec/schema'
import type { Picture, PictureStep } from '@nexgile/agent-picture'
import { iconOfStep } from '@nexgile/agent-picture/page'
import { isOfOther, kindAbout, kindWord, type Context } from '../canvas/facts'
import { ShowInCode } from '../canvas/in-code'
import { StepFindings, StepInWords } from '../canvas/StepDetails'
import { SUMMARY } from '../layout'
import { ResultsForm } from '../reshape/ResultsForm'
import type { TriesOf } from '../reshape/use-values'
import { ASKED_HERE, OtherFlow } from '../others/OtherFlow'
import { ASKED_OF_PROTECT } from '../protect/protect'
import { ProtectForm } from '../protect/ProtectForm'
import { ScriptForm } from '../script/ScriptForm'
import { AllowIt } from './AllowIt'
import { ASKED_OF_STEP, FourQuestions } from './FourQuestions'
import { Panel, PANEL_BUTTON } from './panel'
import { oneUpOrDown, stepAt } from './places'
import { type OnNew, ThingForm } from './ThingForm'
import type { Editing } from './use-editing'

export interface StepPanelProps {
  editing: Editing
  context: Context
  picture: Picture
  step: PictureStep
  /** The file of the workflow. */
  path: string
  onClose(): void
  onMove(by: 1 | -1): void
  onMoveTo(): void
  onCopy(): void
  onRemove(): void
  onOpenThing(part: PartName, id: string): void
  onNewThing: OnNew
  onRenamed(id: string): void
  /** Where the tries are: their last values, for a step that reshapes data, and the place to try a script. Without it a step that reshapes data has the general form only. */
  tries?: TriesOf | null
  /** What another part says about the step (`StepMarks`), such as its pinned answer. */
  more?: ReactNode
}

/** Whoever chose the kind of a step does not choose it again: another kind has other fields. `others`: fields that the page asks for in its own way. */
const isHidden = (at: number, others: readonly string[]) => (path: readonly (string | number)[]) => path.length === at + 1 && ['kind', ...others].includes(String(path.at(-1)))
const RESULTS = ['results'] as const
/** A document in a knowledge base: where, under which key, what it is called, what is in it. What the step waits for stands below. */
const KEPT = { first: ['title', 'connection', 'key', 'name', 'file', 'text'], opened: ['name', 'file', 'text', 'then'] } as const
/** What it works on, and what belongs to it. How a partner writes it is asked by few. */
const PROTECTED = { first: ['title', 'value', 'signature', 'fields', 'signed_by', 'sign_with', 'more_keys', 'output', 'bound_to', 'file_name'], opened: ['signature', 'signed_by', 'sign_with'] } as const

export const StepPanel = forwardRef<HTMLHeadingElement, StepPanelProps>(function StepPanel({ editing, context, picture, step, path, onClose, onMove, onMoveTo, onCopy, onRemove, onOpenThing, onNewThing, onRenamed, tries = null, more }, heading) {
  const { t } = useTranslation()
  const title = step.title || t('studio.canvas.noTitle')
  const Icon = iconOfStep(step)
  const { isLocked, files } = editing
  const line = useMemo(() => lookAt(files, path)?.linesOf(step.path)?.from, [files, path, step.path])
  const [up, down] = [oneUpOrDown(picture, step, -1), oneUpOrDown(picture, step, 1)]
  const used = step.known === 'action' ? step.value.action : step.known === 'read' ? step.value.read : null
  const tool = typeof used === 'string' ? used : null
  const reshapes = step.known === 'data' && tries !== null
  const starts = step.known === 'workflow' && (editing.groupsOn.has('flw') || isOfOther(step))
  const protects = step.known === 'protect' && editing.groupsOn.has('flw')
  /** A finger and the keyboard see no title, so the page says it when somebody presses. */
  const [asked, setAsked] = useState<{ id: unknown; name: 'up' | 'down' } | null>(null)
  const why = asked && asked.id === step.id && !(asked.name === 'up' ? up : down) ? t(`studio.edit.step.${asked.name}Not`) : null
  const does = [
    { name: 'up', Icon: ArrowUp, act: () => onMove(-1), disabled: !up }, { name: 'down', Icon: ArrowDown, act: () => onMove(1), disabled: !down },
    { name: 'moveTo', Icon: MoveRight, act: onMoveTo, disabled: false }, { name: 'copy', Icon: CopyPlus, act: onCopy, disabled: false }, { name: 'remove', Icon: Trash2, act: onRemove, disabled: false },
  ] as const
  const button = ({ name, Icon: Sign, act, disabled }: (typeof does)[number]) => (
    // Where it cannot go it stays in the order of Tab, and says why
    <button key={name} type="button" aria-disabled={disabled || undefined} disabled={isLocked} onClick={() => { if (!disabled) act(); else if (name === 'up' || name === 'down') setAsked({ id: step.id, name }) }} title={disabled ? t(name === 'up' ? 'studio.edit.step.upNot' : 'studio.edit.step.downNot') : undefined} className={`${PANEL_BUTTON} aria-disabled:opacity-50 ${name === 'moveTo' ? 'col-span-2' : name === 'remove' ? 'text-destructive' : ''}`} data-step-do={name}>
      <Sign aria-hidden="true" className={`size-4 shrink-0 ${name === 'moveTo' ? 'rtl:rotate-180' : ''}`} />{t(`studio.edit.step.${name}`)}
    </button>
  )
  return (
    <Panel ref={heading} kind={<><Icon aria-hidden="true" className="size-4 shrink-0" />{kindWord(t, step)}</>} title={title} onClose={onClose} data-step-details={step.id} data-step-form="">
      <p className="text-secondary">{kindAbout(t, step)}</p>
      <div role="group" aria-label={t('studio.edit.step.label', { title })} className="grid min-w-0 grid-cols-2 gap-2 rounded-xl border border-border bg-sunken p-2">
        {does.slice(0, 2).map(button)}
        {/* Right below the two that it is about: under the last row it would be below a phone's edge */}
        <p role="status" data-press-result="" className="col-span-2 px-1 text-label-sm text-secondary empty:sr-only" data-step-why-not="">{why}</p>
        {does.slice(2).map(button)}
      </div>
      <StepFindings step={step} isFolded />
      {more}
      {tool !== null && <AllowIt editing={editing} who={{ part: 'workflows', id: partOfPath(path)?.id ?? '' }} tools={[tool]} />}
      {step.known === 'action' && <FourQuestions editing={editing} context={context} step={step} at={stepAt(picture, step)} path={path} onOpenThing={onOpenThing} onNewThing={onNewThing} />}
      {reshapes && <ResultsForm editing={editing} context={context} step={step} at={stepAt(picture, step)} file={path} tries={tries!} onOpen={onOpenThing} onNew={onNewThing} />}
      {step.known === 'script' && <ScriptForm editing={editing} step={step} path={path} title={title} tries={tries} />}
      {protects && <ProtectForm editing={editing} step={step} at={stepAt(picture, step)} path={path} title={title} />}
      {starts && <OtherFlow editing={editing} context={context} step={step} at={stepAt(picture, step)} path={path} />}
      <ThingForm editing={editing} file={path} path={step.path} step={stepAt(picture, step)} title={title} isHidden={isHidden(step.path.length, step.known === 'action' ? ASKED_OF_STEP : reshapes ? RESULTS : starts ? ASKED_HERE : protects ? ASKED_OF_PROTECT : [])} {...(step.known === 'keep-in-knowledge' ? KEPT : step.known === 'protect' && PROTECTED)} onOpen={onOpenThing} onNew={onNewThing} onRenamed={onRenamed} />
      {line !== undefined && <div className="border-t border-border pt-3"><ShowInCode file={path} line={line} /></div>}
      <details className="min-w-0" data-in-words="">
        <summary className={SUMMARY}>{t('studio.edit.step.inWords')}</summary>
        <div className="mt-3 flex min-w-0 flex-col gap-4"><StepInWords step={step} context={context} files={editing.files} path={path} hasLink={false} /></div>
      </details>
    </Panel>
  )
})
