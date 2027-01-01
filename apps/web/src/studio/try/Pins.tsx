/** Pinned answers on the pages of a project (FLW-10): the button at a step or a read of a try, the list in the form of the next one, and what the picture says. */
import { useId, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Pin } from 'lucide-react'
import type { PackageModel } from '@nexgile/agent-spec/files'
import type { TryStep, TryTool } from '@nexgile/agent-spec/studio-link'
import type { StudioTryPin, StudioTryStart } from '@nexgile/platform-client'
import type { StepMarks } from '@nexgile/agent-picture'
import { formatDateTime } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { Problem } from '../changes/parts'
import { SUMMARY } from '../tests/parts'
import { whoWords } from '../who'
import { Refused, Shown } from './parts'
import { isSame, keyOfPinned, pinnableOf, pinsAtStep, pinsInDraft, placeOfPin, titleOfPinned, type PinInDraft } from './pin-model'
import { fieldsOfStep, namesOf, wordsOfTool } from './steps'
import { usePinDesk, type PinDesk } from './use-pins'

const SMALL = 'h-8 px-2 text-label-sm'

/** Whose tries have it. */
function aboutPin(t: TFunction, { for: holder, pinnedBy }: StudioTryPin): string {
  if (holder === 'me') return t('studio.try.pins.ofMe')
  return pinnedBy?.name ? t('studio.try.pins.ofProject', { name: whoWords(t, pinnedBy, '') }) : t('studio.try.pins.ofProjectSomebody')
}
/** When the try gave it. */
const timeOf = ({ from }: StudioTryPin): string => formatDateTime(from.at)

/** Takes one out, at `at` of the page. */
function TakeOut({ desk, pin, at, title }: { desk: PinDesk; pin: StudioTryPin; at: string; title: string }) {
  const { t } = useTranslation()
  if (!desk.mayEdit) return null
  const isGoing = desk.busy === at
  return (
    <SecondaryButton className={SMALL} disabled={desk.busy !== null} aria-label={isGoing ? undefined : t('studio.try.pins.takeOutOf', { title })} onClick={() => void desk.takeOut(at, pin.id)} data-take-out={pin.id}>
      {t(isGoing ? 'studio.try.pins.takingOut' : 'studio.try.pins.takeOut')}
    </SecondaryButton>
  )
}

/** At a step of a try that is over, or at a read in it: whether its answer is pinned, and the buttons that pin it. */
export function PinHere({ tryId, start, step, tool = null, model }: { tryId: string; start: StudioTryStart; step: TryStep; tool?: TryTool | null; model: PackageModel }) {
  const { t } = useTranslation()
  const desk = usePinDesk()
  const can = useMemo(() => (desk ? pinnableOf(model, start, step, tool) : null), [desk, model, start, step, tool])
  if (!desk?.pins || !can) return null
  const key = keyOfPinned(can.what)
  const at = `${step.key} ${tool?.key ?? ''}`
  const title = titleOfPinned(t, model, can.what)
  const there = desk.pins.filter((pin) => keyOfPinned(pin.what) === key).toSorted((a, b) => Number(b.for === 'me') - Number(a.for === 'me'))
  const isThis = (pin: StudioTryPin) => isSame(pin.output, can.output)
  const pinFor = (holder: 'me' | 'project') => void desk.pin(at, { tryId, step: step.key, ...(tool && { read: tool.key }), for: holder })
  const missing = (['me', 'project'] as const).filter((holder) => !there.some((pin) => pin.for === holder && isThis(pin)))
  if (!desk.mayEdit && there.length === 0) return null
  return (
    <div className="flex min-w-0 flex-col items-start gap-1.5 rounded-md border border-border p-2 text-label-sm" data-pin-here={key} data-pinned={there.length}>
      <p className="flex min-w-0 items-start gap-1.5"><Pin aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-secondary" /><span className="min-w-0 wrap-anywhere">{t(tool ? 'studio.try.pins.aboutRead' : 'studio.try.pins.aboutStep')}</span></p>
      {there.map((pin) => (
        <div key={pin.id} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1" data-pin={pin.id}>
          <span className="min-w-0 wrap-anywhere">{isThis(pin) ? aboutPin(t, pin) : t('studio.try.pins.another', { time: timeOf(pin), about: aboutPin(t, pin) })}</span>
          <TakeOut desk={desk} pin={pin} at={pin.id} title={title} />
        </div>
      ))}
      {desk.mayEdit && missing.length > 0 && (
        <div role="group" aria-label={t('studio.try.pins.pinOf', { title })} className="flex min-w-0 flex-wrap gap-2">
          {missing.map((holder) => (
            <SecondaryButton key={holder} className={SMALL} disabled={desk.busy !== null} onClick={() => pinFor(holder)} data-pin-for={holder}>{t(holder === 'me' ? 'studio.try.pins.pinForMe' : 'studio.try.pins.pinForProject')}</SecondaryButton>
          ))}
        </div>
      )}
      {desk.refused && [at, ...there.map(({ id }) => id)].includes(desk.refused.at) && <Refused error={desk.refused.error} />}
    </div>
  )
}

/** Why a pin has no place in the next try. */
const WHY: Readonly<Record<NonNullable<PinInDraft['problem']>, string>> = {
  gone: 'studio.try.pins.why.gone', changes: 'studio.try.pins.why.changes', documents: 'studio.try.pins.why.documents', file: 'studio.try.pins.why.file', shape: 'studio.try.pins.why.shape',
}

export interface PinChoiceProps {
  model: PackageModel
  start: StudioTryStart
  /** The step at which the try begins, when it goes on from an earlier one. */
  from: string | null
  /** The area is of a Runtime that is new enough. */
  isTaken: boolean
  disabled: boolean
  /** Those that the person leaves out of this one try, by their ids. */
  left: ReadonlySet<string>
  onLeave(left: ReadonlySet<string>): void
}

/** The ids of the pins that the next try takes: all that have a place in it, but for those that the person left out. */
export function chosenPins(desk: PinDesk | null, { model, start, from, isTaken, left }: Pick<PinChoiceProps, 'model' | 'start' | 'from' | 'isTaken' | 'left'>): string[] {
  if (!desk?.pins || !isTaken) return []
  return pinsInDraft(model, desk.pins).pins.filter(({ pin, problem }) => problem === null && !left.has(pin.id) && placeOfPin(pin, start, from) === 'takes').map(({ pin }) => pin.id)
}

/** "Pinned answers" of the form: each one that this try can take has a box, and each one can be taken out for good. */
export function PinChoice({ model, start, from, isTaken, disabled, left, onLeave }: PinChoiceProps) {
  const { t } = useTranslation()
  const desk = usePinDesk()
  const id = useId()
  const { pins: all, behind } = useMemo(() => pinsInDraft(model, desk?.pins ?? []), [model, desk?.pins])
  if (!desk) return null
  if (desk.error !== null && desk.pins === null) return <Problem error={desk.error} onRetry={desk.again} />
  if (all.length === 0) return null
  const placed = all.map((one) => ({ ...one, place: placeOfPin(one.pin, start, from), title: titleOfPinned(t, model, one.pin.what) }))
  const here = placed.filter(({ place, problem }) => place !== 'elsewhere' && problem === null)
  const others = placed.filter((one) => !here.includes(one))
  const toggle = (pinId: string) => onLeave(new Set(left.has(pinId) ? [...left].filter((one) => one !== pinId) : [...left, pinId]))
  const line = ({ pin, title, place, problem }: (typeof placed)[number]) => {
    const canTake = isTaken && place === 'takes' && problem === null
    const words = (
      <span className="flex min-w-0 flex-col">
        <span dir="auto" className="font-medium wrap-anywhere">{t(canTake ? 'studio.try.pins.always' : 'studio.try.pins.one', { title, time: timeOf(pin) })}</span>
        <span className="text-label-sm text-secondary wrap-anywhere">{aboutPin(t, pin)}{pin.for === 'me' && behind.has(keyOfPinned(pin.what)) && ` ${t('studio.try.pins.mineFirst')}`}</span>
        {!canTake && isTaken && <span className="text-label-sm wrap-anywhere" data-pin-why={problem ?? place}>{problem !== null ? t(WHY[problem]) : place === 'begins_here' ? t('studio.try.pins.why.beginsHere') : t('studio.try.pins.why.elsewhere', { title: elsewhere(model, pin) })}</span>}
      </span>
    )
    const isRead = pin.what.kind === 'read'
    const fields = pin.what.kind === 'read' ? wordsOfTool(model, { kind: 'read', id: pin.what.read }).output : fieldsOfStep(model, namesOf(model, { kind: 'workflow', id: pin.what.workflow })({ key: pin.what.step, id: pin.what.step.split(/[>/]/).findLast((part) => !/^\d+$/.test(part)) ?? '' })).output
    return (
      <li key={pin.id} className="flex min-w-0 flex-col gap-1.5 rounded-md border border-border p-2" data-pin-line={pin.id} data-pin-of={isRead ? 'read' : 'step'} data-pin-taken={canTake && !left.has(pin.id) ? '' : undefined}>
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
          {canTake ? (
            <label className="flex min-w-0 flex-1 basis-60 items-start gap-2">
              <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={!left.has(pin.id)} disabled={disabled} onChange={() => toggle(pin.id)} data-take-pin={pin.id} />
              {words}
            </label>
          ) : <div className="min-w-0 flex-1 basis-60">{words}</div>}
          <TakeOut desk={desk} pin={pin} at={pin.id} title={title} />
        </div>
        <details className="min-w-0">
          <summary aria-label={`${t('studio.try.pins.answer')}: ${title}`} className={`${SUMMARY} text-label-sm`}>{t('studio.try.pins.answer')}</summary>
          <div className="mt-2"><Shown label={title} value={{ value: pin.output }} fields={fields} name="pin" /></div>
        </details>
        {desk.refused?.at === pin.id && <Refused error={desk.refused.error} />}
      </li>
    )
  }
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby={`${id}-about`} data-try-pins={all.length}>
      <legend className="mb-1 flex items-center gap-1.5 font-medium"><Pin aria-hidden="true" className="size-4 text-secondary" />{t('studio.try.pins.title')}</legend>
      {!isTaken && <p data-pins-too-old="">{t('studio.try.pins.tooOld')}</p>}
      {here.length > 0 && <ul role="list" className="flex min-w-0 flex-col gap-2">{here.map(line)}</ul>}
      {others.length > 0 && (
        <details className="min-w-0" open={here.length === 0 || undefined} data-pins-elsewhere={others.length}>
          <summary className={SUMMARY}>{t('studio.try.pins.others', { count: others.length })}</summary>
          <ul role="list" className="mt-2 flex min-w-0 flex-col gap-2">{others.map(line)}</ul>
        </details>
      )}
      <p id={`${id}-about`} className="text-label-sm text-secondary">{t('studio.try.pins.about')}</p>
    </fieldset>
  )
}

const elsewhere = (model: PackageModel, { what }: StudioTryPin): string => (what.kind === 'step' ? (Object.hasOwn(model.workflows, what.workflow) ? model.workflows[what.workflow]!.title : what.workflow) : '')

/** What the picture of a workflow says about its pinned answers, for `WorkflowCanvas`. Undefined: nothing. */
export function usePinMarks(desk: PinDesk | null, model: PackageModel, workflow: string | undefined): StepMarks | undefined {
  const { t } = useTranslation()
  return useMemo(() => {
    if (!desk?.pins?.length || workflow === undefined) return undefined
    const { pins } = pinsInDraft(model, desk.pins)
    return {
      wordOf: (step) => (pinsAtStep(model, workflow, step, pins).length > 0 ? t('studio.try.pins.mark') : null),
      about: (step) => {
        const here = pinsAtStep(model, workflow, step, pins)
        if (here.length === 0) return null
        return (
          <section aria-label={t('studio.try.pins.title')} className="flex min-w-0 flex-col gap-2 rounded-md border border-accent bg-fill-selected p-3" data-pins-at-step={here.length}>
            <h4 className="flex items-center gap-1.5 text-label-sm font-medium"><Pin aria-hidden="true" className="size-4 shrink-0" />{t('studio.try.pins.inTry')}</h4>
            {here.map(({ pin }) => {
              const title = titleOfPinned(t, model, pin.what)
              return (
                <div key={pin.id} className="flex min-w-0 flex-col items-start gap-1.5" data-pin={pin.id}>
                  <p className="min-w-0 wrap-anywhere"><span dir="auto">{t('studio.try.pins.always', { title, time: timeOf(pin) })}.</span> <span className="text-label-sm text-secondary">{aboutPin(t, pin)}</span></p>
                  <TakeOut desk={desk} pin={pin} at={pin.id} title={title} />
                  {desk.refused?.at === pin.id && <Refused error={desk.refused.error} />}
                </div>
              )
            })}
            <p className="text-label-sm text-secondary">{t('studio.try.pins.about')}</p>
          </section>
        )
      },
    }
  }, [desk, model, workflow, t])
}
