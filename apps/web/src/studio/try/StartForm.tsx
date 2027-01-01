/**
 * The start of a try (STU-10): what is tried, where, with which input and which models. A try that has another before it takes its input,
 * and can begin at one of its steps.
 */
import { useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_TEST_RUNTIME_LIMITS, STUDIO_TRY_LIMITS, type StudioNewTry, type StudioRuntime, type StudioRuntimeList, type StudioTry, type StudioTryFile } from '@nexgile/platform-client'
import type { PackageModel } from '@nexgile/agent-spec/files'
import { fieldPlaces } from '@nexgile/agent-spec/make-tests'
import type { Json, ObjectData, PackageTest, Step } from '@nexgile/agent-spec/schema'
import { inputOfStep } from '@nexgile/agent-spec/step-shapes'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { reasonOf } from '../../shell/errors'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, Reading } from '../changes/parts'
import { useGap } from '../gaps'
import type { StudioClient } from '../home-store'
import { usePress, type TakeFocus } from '../meanwhile'
import { useOnce } from '../once'
import { studioRuntimesPath } from '../paths'
import { FIELD, LABEL } from '../tests/parts'
import { isGroup, isText, keepUnsent, unsentOf } from '../unsent'
import { withGiven, withNumbers } from '../given/given'
import { HandedIn } from '../given/HandedIn'
import { FileDeskContext, isSending, useFileDesk, useKeptFiles } from '../given/kept-files'
import { draftOf, isKeptInput, isToKeep, readInput, type FilesHere, type InputDraft, type ReadInput } from './input'
import { InputForm } from './InputForm'
import { Refused, Section } from './parts'
import { chosenPins, PinChoice } from './Pins'
import { usePinDesk } from './use-pins'
import { areasFor, keyOfStart as keyOf, NOTHING, startOfThing, testsLike, thingsOf, type OutOfUse, type Thing, type TryArea } from './start'
import { NOT_READY, tryProblem } from './words'

/** The try before the new one, with its input and, when the new one begins at a step, what this step got. */
export interface Before {
  one: StudioTry
  input: unknown
  /** Those of the input, whose places are empty in it. */
  files: readonly StudioTryFile[]
  /** `input`: undefined when the Runtime told only the beginning of it, or nothing. `files`: the names of the files in it, by their number. */
  step: { step: Step; input: unknown; files: Readonly<Record<string, string>> } | null
  /** The address names a step that the package does not have any more. */
  isStepGone: boolean
}

export interface StartFormProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  orgSlug: string
  model: PackageModel
  /** The version of `model`: the one that is tried. */
  version: number
  runtimes: StudioRuntimeList
  /** Whether a Runtime belongs to another unit than the project, so that it cannot be tried there. */
  isApart?: (runtime: StudioRuntime) => boolean
  before: Before | null
  /** The newest try of the project: a new one begins in the same area, and not in the first of the list, which may have no way to the systems. */
  last?: Pick<StudioTry, 'runtime' | 'area'> | null
  mayManageRuntimes: boolean
  heading?: RefObject<HTMLHeadingElement>
  onStarted(tries: readonly StudioTry[], focus: TakeFocus): void
  /** What stands in the way may have changed meanwhile. */
  onRefused(): void
}

const GROUPS = [['workflow', 'studio.try.start.workflows'], ['agent', 'studio.try.start.agents'], ['step', 'studio.try.start.steps']] as const
const NONE_LEFT: ReadonlySet<string> = new Set()
const placeKey = ({ runtimeId, area }: Pick<TryArea, 'runtimeId' | 'area'>) => `${runtimeId} ${area}`

/** What stands in the form: the workflow or the agent, and what goes into each that somebody typed something for. */
interface Written { chosen: string; inputs: Readonly<Record<string, InputDraft>> }
const isWritten = (kept: unknown): kept is Written => isGroup(kept) && isText(kept.chosen) && isGroup(kept.inputs) && Object.values(kept.inputs).every(isKeptInput)

export function StartForm({ client, params, orgSlug, model, version, runtimes, isApart, before, last = null, mayManageRuntimes, heading, onStarted, onRefused }: StartFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const hasScripts = useGap('sbx', params.orgId)
  const isEasy = useGap('lib', params.orgId)
  const things = useMemo(() => thingsOf(model).filter((one) => one.kind !== 'step' || hasScripts || before?.one.start.kind === 'step'), [model, hasScripts, before])
  const { ready, notReady } = useMemo(() => areasFor(runtimes, isApart), [runtimes, isApart])
  const begin = before?.step ?? null
  const unsent = `try.start.${params.projectId}.${before?.one.id ?? 'new'}.${begin?.step.id ?? ''}`
  const [{ chosen, inputs }, setWritten] = useState<Written>(() => unsentOf(unsent, isWritten) ?? { chosen: before ? keyOf(before.one.start) : '', inputs: {} })
  const write = (next: Partial<Written>) => {
    const written = { chosen, inputs, ...next }
    setWritten(written)
    keepUnsent(unsent, { ...written, inputs: Object.fromEntries(Object.entries(written.inputs).filter(([, draft]) => isToKeep(draft))) })
  }
  const thing = things.find((one) => keyOf(one) === chosen) ?? (before ? undefined : things[0])
  // A step's results are known only where its try was
  const areas = begin ? ready.filter((one) => one.runtimeId === before!.one.runtime.id && one.area === before!.one.area) : ready
  const [place, setPlace] = useState(() => (before ? placeKey({ runtimeId: before.one.runtime.id, area: before.one.area }) : ''))
  const area = areas.find((one) => placeKey(one) === place) ?? areas.find((one) => one.runtimeId === last?.runtime.id && one.area === last.area) ?? areas[0]

  const schema: ObjectData | null = begin ? inputOfStep(model, begin.step) : (thing?.input ?? NOTHING)
  const fields = useMemo(() => (schema ? fieldPlaces(schema) : []), [schema])
  const first = useMemo((): InputDraft => {
    const shape = schema ?? NOTHING
    const given = before === null ? undefined
      : begin ? (begin.input === undefined ? undefined : withNumbers(shape, begin.input as Json, begin.files))
      : keyOf(before.one.start) === chosen ? withGiven(shape, before.input, before.files) : undefined
    return draftOf(shape, fields, given, t('studio.try.input.earlier'))
  }, [before, begin, chosen, schema, fields, t])
  // another workflow has another form: what was typed for each stays with it
  const input = (thing && Object.hasOwn(inputs, keyOf(thing)) ? inputs[keyOf(thing)] : undefined) ?? first
  const [read, setRead] = useState<ReadInput | null>(null)
  const desk = useFileDesk()
  const stands = useKeptFiles(desk?.kept ?? null)
  const here: FilesHere = desk === null ? null : area?.takesFiles ? { kept: stands.files } : 'texts'
  const [isTooEarly, setTooEarly] = useState(false)
  /** Null: as the package says. */
  const [models, setModels] = useState<readonly (string | null)[]>(() => [before?.one.model ?? null])
  const known = models.filter((role) => role === null || area?.models.some((one) => one.role === role))
  const taken: (string | null)[] = known.length > 0 ? known : [null]

  const pinDesk = usePinDesk()
  const [left, setLeft] = useState<ReadonlySet<string>>(NONE_LEFT)
  const pinning = thing && area ? { model, start: startOfThing(thing), from: begin?.step.id ?? null, isTaken: area.takesPins, left } : null

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const form = useRef<HTMLFormElement>(null)
  const [asked, setAsked] = useState(0)
  useEffect(() => {
    if (asked > 0) form.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-wrong] :is(select, button)')?.focus()
  }, [asked])
  const once = useOnce()
  const press = usePress(tryProblem)

  const change = (next: InputDraft) => {
    if (thing) write({ inputs: { ...inputs, [keyOf(thing)]: next } })
    setRead(null)
    setError(null)
  }
  const start = async () => {
    if (!area || !thing) return
    if (isSending(stands)) return setTooEarly(true)
    // A step whose input nobody changed gets the one it had. The page may not even know all of it
    const isAsBefore = begin !== null && (schema === null || input === first)
    const given: ReadInput = isAsBefore || !schema ? { ok: true, input: {}, files: [] } : readInput(schema, fields, input, here)
    if (!given.ok) {
      setRead(given)
      setAsked((count) => count + 1)
      return
    }
    const files = given.files.length > 0 && { files: given.files }
    const pins = pinning ? chosenPins(pinDesk, pinning) : []
    const body: StudioNewTry = {
      runtimeId: area.runtimeId, area: area.area, version, start: startOfThing(thing), models: taken,
      ...(begin ? { from: { tryId: before!.one.id, step: begin.step.id, ...(!isAsBefore && { input: { ...given.input }, ...files }) } } : { input: given.input, ...files }), ...(pins.length > 0 && { pins }),
    }
    const now = press()
    setBusy(true)
    setError(null)
    try {
      const { tries } = await once(body, (idempotencyKey) => client.call('studio.tries.start', { params, body }, { idempotencyKey }))
      keepUnsent(unsent, null)
      onStarted(tries, now.focus)
    } catch (caught) {
      setError(caught)
      now.failed(caught)
      if (reasonOf(caught)) onRefused()
      if (reasonOf(caught) === 'pin_gone') pinDesk?.again()
    }
    setBusy(false)
  }

  const title = begin ? t('studio.try.start.fromStep', { step: begin.step.title }) : before ? t('studio.try.start.again') : t('studio.try.start.title')
  return (
    <Section title={title} name="start" heading={heading}>
      <p className="text-secondary">{t('studio.try.start.about')}</p>
      {things.length === 0 && <p data-nothing-to-try="">{t('studio.try.start.nothing')}</p>}
      {before?.isStepGone && <p data-step-gone="">{t('studio.try.start.stepGone')}</p>}
      {before && !thing && <p data-start-gone="">{t('studio.try.start.gone', { id: before.one.start.id })}</p>}
      {areas.length === 0 && <NoArea notReady={notReady} before={before} orgSlug={orgSlug} mayManage={mayManageRuntimes} />}
      {thing && area && (
        <form ref={form} noValidate onSubmit={(event) => { event.preventDefault(); void start() }} className="flex min-w-0 flex-col gap-4" data-try-start={version}>
          <div className="grid min-w-0 gap-4 sm:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor={`${id}-what`} className={LABEL}>{t('studio.try.start.what')}</label>
              <select id={`${id}-what`} value={keyOf(thing)} disabled={busy || begin !== null} onChange={(event) => { write({ chosen: event.target.value }); setRead(null); setError(null) }} className={`${FIELD} h-9 w-full`} data-try-what="">
                {GROUPS.map(([kind, label]) => things.some((one) => one.kind === kind) && (
                  <optgroup key={kind} label={t(label)}>
                    {things.filter((one) => one.kind === kind).map((one) => <option key={keyOf(one)} value={keyOf(one)}>{one.of === undefined ? one.title : t('studio.try.start.stepOf', { title: one.title, workflow: one.of })}</option>)}
                  </optgroup>
                ))}
              </select>
            </div>
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor={`${id}-where`} className={LABEL}>{t('studio.try.start.where')}</label>
              <select id={`${id}-where`} value={placeKey(area)} disabled={busy || begin !== null} onChange={(event) => { setPlace(event.target.value); setError(null) }} className={`${FIELD} h-9 w-full`} data-try-where="">
                {areas.map((one) => <option key={placeKey(one)} value={placeKey(one)}>{t(one.isOurs ? 'studio.try.start.placeOfOurs' : 'studio.try.start.place', { runtime: one.runtime, area: one.area })}</option>)}
              </select>
            </div>
          </div>
          {area.isOurs && <Ours hasOwn={ready.some(({ isOurs }) => !isOurs)} orgSlug={orgSlug} mayManage={mayManageRuntimes} />}
          <fieldset className="flex min-w-0 flex-col gap-3">
            <legend className="mb-2 font-medium">{begin ? t('studio.try.start.inputOfStep', { step: begin.step.title }) : t('studio.try.start.input')}</legend>
            {begin && <p className="text-secondary" data-step-input="">{t(!schema ? 'studio.try.start.stepHasNoInput' : begin.input === undefined ? 'studio.try.start.stepInputUnknown' : 'studio.try.start.stepInput')}</p>}
            {isEasy && !begin && schema && <FromTest key={keyOf(thing)} tests={testsLike(model, thing)} input={input} disabled={busy} read={(given) => draftOf(schema, fields, given, t('studio.try.input.earlier'))} onChange={change} />}
            {schema && <InputForm schema={schema} fields={fields} draft={input} onChange={change} read={read} disabled={busy} here={here} hasBoxes={isEasy} />}
          </fieldset>
          {desk?.kept && area.takesFiles && <HandedIn kept={desk.kept} />}
          {area.models.length > 0 && <Models area={area} taken={taken} disabled={busy} onChange={(next) => { setModels(next); setError(null) }} />}
          {pinning && <PinChoice {...pinning} disabled={busy} onLeave={(next) => { setLeft(next); setError(null) }} />}
          <ul className="flex list-disc flex-col gap-1 ps-5 text-label-sm text-secondary">
            <li>{t('studio.try.start.onlyTests')}</li>
            <li data-try-days="">{t('studio.try.start.deleted', { count: STUDIO_TRY_LIMITS.days })}</li>
          </ul>
          <Refused error={error} />
          <p role="status" data-press-result="" className="text-secondary empty:sr-only" data-too-early="">{isTooEarly && isSending(stands) && t('studio.files.waits')}</p>
          <PrimaryButton type="submit" disabled={busy} className="w-fit" data-start-try="">
            {busy ? t('studio.try.start.starting') : taken.length > 1 ? t('studio.try.start.goSeveral', { count: taken.length, number: formatNumber(taken.length) }) : t('studio.try.start.go')}
          </PrimaryButton>
        </form>
      )}
      {notReady.length > 0 && areas.length > 0 && (
        <details className="text-label-sm" data-not-ready={notReady.length}>
          <summary className="w-fit cursor-pointer rounded-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('studio.try.where.others', { count: notReady.length })}</summary>
          <Reasons notReady={notReady} />
        </details>
      )}
    </Section>
  )
}

/** Takes the input of a test into the form. What stood there before can be put back. */
export function FromTest({ tests, input, read, disabled, onChange }: { tests: readonly PackageTest[]; input: InputDraft; read(input: PackageTest['input']): InputDraft; disabled: boolean; onChange(draft: InputDraft): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [taken, setTaken] = useState<{ test: string; draft: InputDraft; before: InputDraft } | null>(null)
  const choice = useRef<HTMLSelectElement>(null)
  if (tests.length === 0) return null
  // somebody who changes a field afterwards goes on with an input of their own
  const isTaken = taken !== null && taken.draft === input
  const take = (test: PackageTest | undefined) => {
    if (!test) return
    const draft = read(test.input)
    setTaken({ test: test.id, draft, before: isTaken ? taken.before : input })
    onChange(draft)
  }
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-md border border-border p-3" data-from-test={isTaken ? taken.test : ''}>
      <label htmlFor={`${id}-test`} className={LABEL}>{t('studio.try.examples.label')}</label>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <select ref={choice} id={`${id}-test`} aria-describedby={`${id}-about`} disabled={disabled} value={isTaken ? taken.test : ''} onChange={({ target }) => take(tests.find((one) => one.id === target.value))} className={`${FIELD} h-9 min-w-0 flex-1 basis-56`} data-test-input="">
          <option value="">{t('studio.try.examples.none', { count: tests.length, number: formatNumber(tests.length) })}</option>
          {tests.map(({ id: test, title }) => <option key={test} value={test}>{title}</option>)}
        </select>
        {isTaken && !isEmpty(taken.before) && (
          <SecondaryButton disabled={disabled} onClick={() => { onChange(taken.before); setTaken(null); choice.current?.focus() }} data-put-back="">{t('studio.try.examples.putBack')}</SecondaryButton>
        )}
      </div>
      <p id={`${id}-about`} className="text-label-sm text-secondary">{t('studio.try.examples.about')}</p>
    </div>
  )
}
const isEmpty = (draft: InputDraft): boolean =>
  draft.as === 'fields' ? Object.values(draft.typed).every((text) => text.trim() === '') && Object.values(draft.files ?? {}).every((files) => files.length === 0) : draft.as === 'json' && draft.text.trim() === ''

export function Reasons({ notReady }: { notReady: readonly OutOfUse[] }) {
  const { t } = useTranslation()
  return (
    <ul className="mt-1 flex list-disc flex-col gap-1 ps-5">
      {notReady.map(({ runtime, why }) => <li key={runtime.id} dir="auto" className="wrap-anywhere" data-why-not={why}>{t(NOT_READY[why], { name: runtime.name })}</li>)}
    </ul>
  )
}

/** What is different in our test Runtime, before somebody types something in. */
export function Ours({ hasOwn, orgSlug, mayManage }: { hasOwn: boolean; orgSlug: string; mayManage: boolean }) {
  const { t } = useTranslation()
  const { open, perDay, minutes } = STUDIO_TEST_RUNTIME_LIMITS
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-3" data-in-ours="">
      <p>{t('studio.try.ours.about')}</p>
      <p className="font-medium">{t('studio.try.ours.data')}</p>
      <p className="text-secondary">{t('studio.try.ours.limits', { open: formatNumber(open), perDay: formatNumber(perDay), minutes: formatNumber(minutes) })}</p>
      {!hasOwn && mayManage && <p><ShellLink href={studioRuntimesPath(orgSlug)} className={LINK} data-to-runtimes="">{t('studio.try.ours.connect')}</ShellLink></p>}
    </div>
  )
}

/** Why nothing can be started now, and what to do about it. */
export function NoArea({ notReady, before, orgSlug, mayManage }: { notReady: readonly OutOfUse[]; before: Before | null; orgSlug: string; mayManage: boolean }) {
  const { t } = useTranslation()
  const isElsewhere = before?.step != null
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-3" data-no-area={isElsewhere ? 'elsewhere' : notReady.length}>
      <p className="font-medium">{isElsewhere ? t('studio.try.where.elsewhere', { runtime: before!.one.runtime.name, area: before!.one.area }) : t('studio.try.where.none')}</p>
      {notReady.length > 0 && <Reasons notReady={notReady} />}
      {notReady.length === 0 && !isElsewhere && <p>{t(mayManage ? 'studio.try.where.connect' : 'studio.try.where.ask')}</p>}
      <p><ShellLink href={studioRuntimesPath(orgSlug)} className={LINK} data-to-runtimes="">{t('studio.home.runtimes')}</ShellLink></p>
    </div>
  )
}

/** One try for each chosen model. The first choice is the package as it is. */
function Models({ area, taken, disabled, onChange }: { area: TryArea; taken: readonly (string | null)[]; disabled: boolean; onChange(models: (string | null)[]): void }) {
  const { t } = useTranslation()
  const id = useId()
  const all = [null, ...area.models.map(({ role }) => role)]
  const isFull = taken.length >= STUDIO_TRY_LIMITS.models
  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5" aria-describedby={`${id}-about`} data-try-models={taken.length}>
      <legend className="mb-1 font-medium">{t('studio.try.models.title')}</legend>
      <p id={`${id}-about`} className="text-secondary">{t('studio.try.models.about', { count: STUDIO_TRY_LIMITS.models })}</p>
      {all.map((role) => {
        const isTaken = taken.includes(role)
        const model = area.models.find((one) => one.role === role)
        return (
          <label key={role ?? ''} className="flex min-h-7 min-w-0 items-center gap-2">
            <input
              type="checkbox" className="size-4 shrink-0" checked={isTaken} disabled={disabled || (!isTaken && isFull) || (isTaken && taken.length === 1)} data-try-model={role ?? ''}
              onChange={() => onChange(isTaken ? taken.filter((one) => one !== role) : all.filter((one) => one === role || taken.includes(one)))}
            />
            <span dir="auto" className="min-w-0 wrap-anywhere">{role === null ? t('studio.try.models.asPackage') : t('studio.try.models.one', { role, model: model!.model })}</span>
          </label>
        )
      })}
    </fieldset>
  )
}

/** For somebody who may not start one. */
export function NotForRole() {
  const { t } = useTranslation()
  return <p className="text-secondary" data-may-not-try="">{t('studio.try.start.notForRole')}</p>
}

/** While the try before is read. */
export function ReadBefore({ onLeave }: { onLeave(): void }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col items-start gap-2">
      <Reading text={t('studio.try.start.reading')} />
      <SecondaryButton onClick={onLeave}>{t('studio.try.start.anew')}</SecondaryButton>
    </div>
  )
}
