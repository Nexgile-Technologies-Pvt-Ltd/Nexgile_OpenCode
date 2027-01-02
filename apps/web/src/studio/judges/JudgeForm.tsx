/** What a judge asks and how it counts, as a form (QUA-1). Nothing here decides whether it is right: the format does, and its sentences stand at the fields. */
import { useEffect, useId, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, X } from 'lucide-react'
import { edit } from '@nexgile/agent-spec/edit'
import { bytesOfDraft, valueOfFile, type PackageFiles } from '@nexgile/agent-spec/files'
import { formAt } from '@nexgile/agent-spec/forms'
import { JUDGE_ROLE } from '@nexgile/agent-spec/judges'
import { goodFromOf, JUDGE_SEES, PACKAGE_LIMITS as P, rangeOfScale, USUAL_SCRIPT_LIMITS, type Json, type JudgeScale, type StepPath } from '@nexgile/agent-spec/schema'
import { UNREADABLE } from '@nexgile/ui/typed-number'
import { formatNumber } from '../../format'
import { SecondaryButton, TextField } from '../../pages/page-parts'
import { NumberField, NumberInput } from '../../shell/NumberInput'
import { FOCUS } from '../changes/parts'
import { FieldForm } from '../form/FieldForm'
import { ableWork, badScaleOf, problemsOf, problemWords, realWorkOf, withLines, withRealWork, withScale, withSeverity, type Draft, type Example } from './fields'
import { Lines } from './Lines'
import { FIELD, LABEL, Labelled, saidOf } from './parts'
import { severityProblem } from './severity-fields'
import { SeverityInput } from './SeverityInput'
import { goodFromWords, kindOfScale, resultWords } from './words'

export interface JudgeFormProps {
  draft: Draft
  onChange(draft: Draft): void
  /** The person has pressed the button, so what is missing is said. */
  isSent: boolean
  /** What the service found wrong. */
  refused: ReadonlyMap<string, string>
  disabled: boolean
  /** Roles that a model of this project has. */
  roles: readonly string[]
}

const FILE = 'judges/x.yaml'
const countsOf = (scale: JudgeScale, goodFrom: number) => ({ kind: kindOfScale(scale), ...rangeOfScale(scale), goodFrom })
const range = (from: number, to: number): number[] => Array.from({ length: Math.max(0, to - from + 1) }, (_, index) => from + index)

export function JudgeForm({ draft, onChange, isSent, refused, disabled, roles }: JudgeFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  const found = useMemo(() => problemsOf(draft), [draft])
  const problemAt = (path: string): string | undefined => {
    const own = isSent ? found.get(path) : undefined
    return own ? problemWords(t, own) : refused.get(path)
  }
  // The first field that is wrong gets the focus, also after a refusal of the service
  useEffect(() => {
    if (isSent && found.size > 0) root.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- at the press, and not while the person repairs it
  }, [isSent, refused])
  const bad = badScaleOf(draft)
  return (
    <div ref={root} className="flex min-w-0 flex-col gap-4" data-judge-form={draft.check ? 'program' : draft.code ? 'code' : 'model'}>
      <TextField
        id={`${id}-title`} label={t('studio.judges.form.title')} value={draft.title} maxLength={P.title} dir="auto" autoComplete="off" disabled={disabled} aria-required="true" error={problemAt('title') ?? null}
        onChange={(event) => onChange({ ...draft, title: event.target.value })} data-judge-title=""
      />
      <TextField
        id={`${id}-about`} label={t('studio.judges.form.about')} hint={t('studio.judges.form.aboutHint')} value={draft.description ?? ''} maxLength={P.description} dir="auto" autoComplete="off" disabled={disabled} error={problemAt('description') ?? null}
        onChange={(event) => onChange({ ...draft, description: event.target.value })}
      />
      {draft.check
        ? <Program check={draft.check} disabled={disabled} problemAt={(path) => problemAt(path.join('.')) ?? null} onChange={(check) => onChange({ ...draft, check })} />
        : draft.code ? <OwnProgram {...{ id, draft, disabled, problemAt, onChange }} code={draft.code} />
          : <Model id={id} draft={draft} disabled={disabled} roles={roles} problemAt={problemAt} onChange={onChange} />}
      <RealWork id={`${id}-work`} draft={draft} disabled={disabled} problem={problemAt('real_work')} onChange={onChange} />
      <div className="flex min-w-0 flex-col gap-1">
        <p aria-hidden="true" className={LABEL}>{t('studio.judges.severity.title')}</p>
        <SeverityInput
          id={`${id}-severity`} title={draft.title.trim() || t('studio.judges.new.title')} scale={bad} value={draft.severity} mayBeUnsaid disabled={disabled} problem={(draft.severity && severityProblem(t, draft.severity, bad)) ?? refused.get('severity')}
          onChange={(severity) => { const { severity: _, ...rest } = draft; onChange(severity ? { ...rest, severity } : rest) }}
        />
      </div>
    </div>
  )
}

interface PartProps {
  id: string
  draft: Draft
  disabled: boolean
  problemAt(path: string): string | undefined
  onChange(draft: Draft): void
}

/** How it counts, and from which result on an answer is good. */
export function ScaleFields({ id, draft, disabled, problemAt, onChange }: PartProps) {
  const { t } = useTranslation()
  const scale = draft.scale ?? 'yes_no'
  const kind = kindOfScale(scale)
  const { least, most } = rangeOfScale(scale)
  const goodFrom = goodFromOf(scale, draft.good_from)
  const lines = typeof scale !== 'object' ? null : 'points' in scale ? { of: 'points' as const, texts: scale.points } : { of: 'levels' as const, texts: scale.levels }
  const wrongFrom = problemAt('good_from')
  return (
    <>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <Labelled id={`${id}-scale`} label={t('studio.judges.form.scale')}>
          <select id={`${id}-scale`} value={kind} disabled={disabled} onChange={(event) => onChange(withScale(draft, event.target.value as typeof kind))} className={`${FIELD} select-long-label h-9 w-full truncate`} data-judge-scale="">
            <option value="points">{kind === 'points' ? t('studio.judges.form.scales.pointsOf', { count: most, number: formatNumber(most) }) : t('studio.judges.form.scales.points')}</option>
            <option value="levels">{kind === 'levels' ? t('studio.judges.kind.levelsAlone', { least: formatNumber(least), most: formatNumber(most) }) : t('studio.judges.form.scales.levels')}</option>
            <option value="yes_no">{t(draft.code ? 'studio.judges.program.scale.yesNo' : 'studio.judges.form.scales.yesNo')}</option>
            <option value="percent">{t('studio.judges.form.scales.percent')}</option>
          </select>
        </Labelled>
        <Labelled id={`${id}-good`} label={t('studio.judges.form.goodFrom')} problem={kind === 'percent' ? undefined : wrongFrom}>
          {kind === 'percent' ? (
            <NumberInput
              id={`${id}-good`} error={wrongFrom} isWhole least={1} most={100} value={draft.good_from} disabled={disabled} className={`${FIELD} h-9 w-full`} data-judge-good-from=""
              onChange={(from) => { const { good_from: _, ...rest } = draft; onChange(from === undefined ? rest : { ...rest, good_from: from }) }}
            />
          ) : (
            <select {...saidOf(`${id}-good`, false, wrongFrom)} value={goodFrom} disabled={disabled || kind === 'yes_no'} onChange={(event) => onChange(withSeverity({ ...draft, good_from: Number(event.target.value) }))} className={`${FIELD} select-long-label h-9 w-full truncate`} data-judge-good-from="">
              {range(least + 1, most).map((from) => <option key={from} value={from}>{goodFromWords(t, countsOf(scale, from))}</option>)}
            </select>
          )}
        </Labelled>
      </div>
      {lines && (
        <Lines
          name={lines.of} label={t(`studio.judges.lines.${lines.of}`)} hint={t(draft.code ? 'studio.judges.program.linesHint' : `studio.judges.lines.${lines.of}Hint`)} addWords={t(`studio.judges.lines.${lines.of}Add`)} nameOf={(place) => t(`studio.judges.lines.${lines.of}One`, { number: formatNumber(place) })}
          value={lines.texts} most={lines.of === 'points' ? P.judgePoints : P.judgeLevels} least={lines.of === 'points' ? 1 : 2} maxLength={P.judgeLine} problem={problemAt('scale')} disabled={disabled}
          onChange={(texts) => onChange(withLines(draft, lines.of === 'points' ? { points: texts } : { levels: texts }))}
        />
      )}
    </>
  )
}

function Model({ id, draft, disabled, roles, problemAt, onChange }: PartProps & { roles: readonly string[] }) {
  const { t } = useTranslation()
  const scale = draft.scale ?? 'yes_no'
  const role = draft.model ?? JUDGE_ROLE
  const isOwn = draft.own_model === 'allowed'
  const problem = { question: problemAt('question'), model: problemAt('model') }
  return (
    <>
      <Labelled id={`${id}-question`} label={t('studio.judges.form.question')} hint={t('studio.judges.form.questionHint')} problem={problem.question}>
        <textarea {...saidOf(`${id}-question`, true, problem.question)} rows={4} dir="auto" value={draft.question ?? ''} maxLength={P.judgeQuestion} disabled={disabled} aria-required="true" onChange={(event) => onChange({ ...draft, question: event.target.value })} className={`${FIELD} w-full resize-y py-1.5`} data-judge-question="" />
      </Labelled>
      <ScaleFields {...{ id, draft, disabled, problemAt, onChange }} />
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <Labelled id={`${id}-model`} label={t('studio.judges.form.model')} problem={problem.model}>
          <select {...saidOf(`${id}-model`, false, problem.model)} value={role} disabled={disabled} onChange={(event) => onChange({ ...draft, model: event.target.value === JUDGE_ROLE ? undefined : event.target.value })} className={`${FIELD} select-long-label h-9 w-full truncate`} data-judge-model="">
            {[...new Set([JUDGE_ROLE, ...roles, role])].map((one) => <option key={one} value={one}>{t(isOwn ? 'studio.judges.form.roleAny' : 'studio.judges.form.role', { role: one })}</option>)}
          </select>
        </Labelled>
        <Labelled id={`${id}-many`} label={t('studio.judges.form.howOften')}>
          <select id={`${id}-many`} value={draft.judges ?? 1} disabled={disabled} onChange={(event) => onChange({ ...draft, judges: Number(event.target.value) })} className={`${FIELD} select-long-label h-9 w-full truncate`} data-judge-many="">
            <option value={1}>{t('studio.judges.form.one')}</option>
            <option value={2}>{t('studio.judges.form.two')}</option>
          </select>
        </Labelled>
      </div>
      <details className="group min-w-0" data-judge-more="">
        <summary className={`w-fit cursor-pointer rounded-md py-1 text-label-sm font-medium text-accent ${FOCUS}`}>{t('studio.judges.form.more')}</summary>
        <div className="mt-2 flex min-w-0 flex-col gap-4">
          <SeesField draft={draft} disabled={disabled} onChange={onChange} />
          <fieldset className="flex min-w-0 flex-col gap-1" disabled={disabled}>
            <legend className="sr-only">{t('studio.judges.form.model')}</legend>
            <Check
              label={t('studio.judges.form.ownModel')} isOn={isOwn} name="own"
              onChange={(isOn) => { const { own_model: _, ...rest } = draft; onChange(isOn ? { ...rest, own_model: 'allowed' } : rest) }}
            />
            <p className="text-label-sm text-secondary">{t('studio.judges.form.ownModelHint')}</p>
          </fieldset>
          <Examples examples={draft.examples ?? []} scale={scale} disabled={disabled} problemAt={problemAt} onChange={(examples) => onChange({ ...draft, examples: examples.length > 0 ? examples : undefined })} />
        </div>
      </details>
    </>
  )
}

/** What a program of one's own gets, how it counts, and what it may use (EVA-5). The program itself and its values stand on the page. */
function OwnProgram({ id, draft, code, disabled, problemAt, onChange }: PartProps & { code: NonNullable<Draft['code']> }) {
  const { t } = useTranslation()
  const limit = (name: 'seconds' | 'memory_mb', most: number | undefined) => {
    const { [name]: _, ...others } = code.limits ?? {}
    onChange({ ...draft, code: { ...code, limits: most === undefined ? others : { ...others, [name]: most } } })
  }
  return (
    <>
      <ScaleFields {...{ id, draft, disabled, problemAt, onChange }} />
      <TextField
        id={`${id}-of`} label={t('studio.judges.program.of')} hint={t('studio.judges.program.ofHint', { example: '${output.letter}' })} value={draft.of ?? ''} dir="ltr" autoComplete="off" spellCheck={false} disabled={disabled} error={problemAt('of') ?? null}
        onChange={(event) => onChange({ ...draft, of: event.target.value })} data-judge-of=""
      />
      <SeesField draft={draft} disabled={disabled} onChange={onChange} />
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <NumberField
          id={`${id}-seconds`} label={t('studio.judges.program.seconds')} hint={t('studio.judges.program.usual', { number: formatNumber(USUAL_SCRIPT_LIMITS.seconds) })} error={problemAt('code.limits.seconds') ?? null} disabled={disabled}
          isWhole least={1} most={P.judgeSeconds} value={code.limits?.seconds} onChange={(most) => limit('seconds', most)}
        />
        <NumberField
          id={`${id}-memory`} label={t('studio.judges.program.memory')} hint={t('studio.judges.program.usual', { number: formatNumber(USUAL_SCRIPT_LIMITS.memory_mb) })} error={problemAt('code.limits.memory_mb') ?? null} disabled={disabled}
          isWhole least={P.scriptLeastMemoryMb} most={P.scriptMemoryMb} value={code.limits?.memory_mb} onChange={(most) => limit('memory_mb', most)}
        />
      </div>
    </>
  )
}

/** What it sees beside the answer. */
export function SeesField({ draft, disabled, onChange }: Pick<PartProps, 'draft' | 'disabled' | 'onChange'>) {
  const { t } = useTranslation()
  const sees = draft.sees ?? ['input']
  return (
    <fieldset className="flex min-w-0 flex-col gap-1" disabled={disabled}>
      <legend className={`${LABEL} mb-1`}>{t(draft.code ? 'studio.judges.program.sees' : 'studio.judges.form.sees')}</legend>
      {JUDGE_SEES.map((one) => (
        <Check
          key={one} label={t(`studio.judges.sees.${one}`)} isOn={sees.includes(one)} name={one}
          onChange={(isOn) => onChange({ ...draft, sees: JUDGE_SEES.filter((other) => (other === one ? isOn : sees.includes(other))) })}
        />
      ))}
    </fieldset>
  )
}

/** Which real work it judges (EVA-3). What it cannot look at is not offered. */
export function RealWork({ id, draft, disabled, problem, onChange }: { id: string; draft: Draft; disabled: boolean; problem: string | undefined; onChange(draft: Draft): void }) {
  const { t } = useTranslation()
  const [able, chosen] = [ableWork(draft), realWorkOf(draft)]
  return (
    <fieldset className="flex min-w-0 flex-col gap-1" disabled={disabled} aria-describedby={problem ? `${id}-hint ${id}-problem` : `${id}-hint`} data-judge-real-work="">
      <legend className={`${LABEL} mb-1`}>{t('studio.judges.form.realWork')}</legend>
      <p id={`${id}-hint`} className="text-label-sm text-secondary">{t('studio.judges.form.realWorkHint')}</p>
      <div className="grid min-w-0 gap-x-3 sm:grid-cols-2">
        {able.map((one, index) => (
          <Check
            key={one} label={t(`studio.judges.realWork.${one}`)} isOn={chosen.includes(one)} name={`work-${one}`} isWrong={problem !== undefined && index === 0}
            onChange={(isOn) => onChange(withRealWork(draft, able.filter((other) => (other === one ? isOn : chosen.includes(other)))))}
          />
        ))}
      </div>
      {problem && <p id={`${id}-problem`} className="text-label-sm text-destructive wrap-anywhere">{problem}</p>}
    </fieldset>
  )
}

export function Check({ label, isOn, onChange, name, isWrong = false }: { label: string; isOn: boolean; onChange(isOn: boolean): void; name: string; isWrong?: boolean }) {
  return (
    <label className="flex min-h-8 min-w-0 items-center gap-2 text-label-sm">
      <input type="checkbox" checked={isOn} aria-invalid={isWrong || undefined} onChange={(event) => onChange(event.target.checked)} className="size-4 shrink-0 accent-[var(--accent-solid)]" data-judge-check={name} />
      <span className="min-w-0 wrap-anywhere">{label}</span>
    </label>
  )
}

/** A result on the scale: a choice, or a number for percent. */
function ResultInput({ id, label, scale, value, problem, disabled, onChange }: { id: string; label: string; scale: JudgeScale; value: number; problem: string | undefined; disabled: boolean; onChange(result: number): void }) {
  const { t } = useTranslation()
  const { least, most } = rangeOfScale(scale)
  if (scale === 'percent') return <Labelled id={id} label={label}><NumberInput id={id} disabled={disabled} error={problem} isWhole least={least} most={most} value={value} onChange={(result) => onChange(result ?? UNREADABLE)} className={`${FIELD} h-9 w-full`} /></Labelled>
  return (
    <Labelled id={id} label={label} problem={problem}>
      <select {...saidOf(id, false, problem)} disabled={disabled} value={value} onChange={(event) => onChange(Number(event.target.value))} className={`${FIELD} select-long-label h-9 w-full truncate`}>
        {range(least, most).map((one) => <option key={one} value={one}>{resultWords(t, { kind: kindOfScale(scale) }, one)}</option>)}
      </select>
    </Labelled>
  )
}

function Examples({ examples, scale, disabled, problemAt, onChange }: { examples: readonly Example[]; scale: JudgeScale; disabled: boolean; problemAt(path: string): string | undefined; onChange(examples: Example[]): void }) {
  const { t } = useTranslation()
  const id = useId()
  const add = useRef<HTMLButtonElement>(null)
  const put = (at: number, change: Partial<Example>) => onChange(examples.map((one, index) => (index === at ? { ...one, ...change } : one)))
  return (
    <fieldset className="flex min-w-0 flex-col gap-3" disabled={disabled}>
      <legend className={`${LABEL} mb-1`}>{t('studio.judges.form.examples')}</legend>
      <p className="text-label-sm text-secondary">{t('studio.judges.form.examplesHint')}</p>
      {examples.map(({ answer, result, because = '' }, index) => {
        const number = formatNumber(index + 1)
        const [wrong, wrongResult] = [problemAt(`examples.${index}.answer`), problemAt(`examples.${index}.result`)]
        return (
          <div key={index} role="group" aria-label={t('studio.judges.form.example', { number })} className="flex min-w-0 flex-col gap-2 rounded-lg border border-border p-3" data-judge-example={index}>
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <Labelled id={`${id}-${index}-answer`} label={t('studio.judges.form.exampleAnswer', { number })} problem={wrong}>
                  <textarea {...saidOf(`${id}-${index}-answer`, false, wrong)} rows={2} dir="auto" value={answer} maxLength={P.quote} onChange={(event) => put(index, { answer: event.target.value })} className={`${FIELD} w-full resize-y py-1.5`} />
                </Labelled>
              </div>
              <button
                type="button" aria-label={t('studio.judges.form.takeAway', { what: t('studio.judges.form.example', { number }) })} className={`grid size-9 shrink-0 place-items-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground ${FOCUS}`}
                onClick={() => { onChange(examples.filter((_, at) => at !== index)); add.current?.focus() }}
              ><X aria-hidden="true" className="size-4" /></button>
            </div>
            <div className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
              <ResultInput id={`${id}-${index}-result`} label={t('studio.judges.form.exampleResult')} problem={wrongResult} scale={scale} value={result} disabled={disabled} onChange={(next) => put(index, { result: next })} />
              <Labelled id={`${id}-${index}-because`} label={t('studio.judges.form.exampleBecause')}><input id={`${id}-${index}-because`} dir="auto" value={because} maxLength={P.judgeLine} onChange={(event) => put(index, { because: event.target.value })} className={`${FIELD} h-9 w-full`} /></Labelled>
            </div>
          </div>
        )
      })}
      {examples.length < P.judgeExamples && (
        <SecondaryButton ref={add} type="button" className="w-fit" onClick={() => onChange([...examples, { answer: '', result: rangeOfScale(scale).most }])} data-add-example=""><Plus aria-hidden="true" className="me-1 inline size-4" />{t('studio.judges.form.addExample')}</SecondaryButton>
      )}
    </fieldset>
  )
}

/** What a program looks at: the same form as everywhere else in Studio, about this one field. */
function Program({ check, disabled, problemAt, onChange }: { check: NonNullable<Draft['check']>; disabled: boolean; problemAt(path: StepPath): string | null; onChange(check: NonNullable<Draft['check']>): void }) {
  const { t } = useTranslation()
  const files: PackageFiles = useMemo(() => new Map([[FILE, bytesOfDraft(FILE, { id: 'x', title: 'x', check })]]), [check])
  const field = useMemo(() => formAt(files, FILE, ['check']), [files])
  if (!field) return null
  const onSet = (path: StepPath, value: Json | undefined): boolean => {
    const done = edit(files, { do: 'setField', file: FILE, path, ...(value !== undefined && { value }) })
    const next = done.ok ? (valueOfFile(FILE, done.files.get(FILE)!) as { check?: Draft['check'] }).check : undefined
    if (!next) return false
    onChange(next)
    return true
  }
  return (
    <div className="flex min-w-0 flex-col gap-1" data-judge-program="">
      <p className="text-label-sm text-secondary">{t('studio.judges.form.programHint')}</p>
      <FieldForm field={field} title={t('studio.judges.form.program')} files={files} file={FILE} part="judges" asksWay asTyped disabled={disabled} onSet={onSet} problemAt={problemAt} />
    </div>
  )
}
