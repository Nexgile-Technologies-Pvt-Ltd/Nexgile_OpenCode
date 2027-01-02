/**
 * AUT-4: **Only when …** on the page of a scheduled task, below its address: everything that comes in starts a run, or a sentence for a small model or a file of
 * the workspace says which of it does. It is written in place and tried with the last ten before it is saved.
 *
 * Who may only read or run sees what holds, without the fields.
 */
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { TASK_CHECK_FAILED, TASK_CHECK_LIMITS, TASK_CHECK_UNSURE, type TaskCheck, type TaskCheckFailed, type TaskCheckTried, type TaskCheckUnsure, type TaskOverview } from '@nexgile/platform-client'
import { Info_Alert, Info_Section } from '@/components/info'
import { SettingsSegmentedControl } from '@/components/settings/SettingsSegmentedControl'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/lib/host-toast'
import { amountFault } from '../../../budgets/model'
import { formatDate, formatDollars, formatNumber } from '../../../format'
import { codeOf } from '../../../shell/errors'
import { sessionStore } from '../../../shell/session'
import { NotYet, type TaskPartProps } from '../AddressPart'
import { Problem, StateChip, useChange } from '../parts'
import { useTaskPage } from '../task-page'
import { taskProblem } from '../task-words'
import { asksSame, CHECK_CHOICES, formOf, isSame, keepCheck, readCheck, refusedFields, settingsOf, type CheckField, type CheckForm, type CheckProblems, type KeptCheck } from './check-form'
import { EXAMPLE_FILE, EXAMPLE_SCRIPT, FAILED, NOT_SURE, triedWords } from './check-words'
import { TriedList } from './TriedList'

const KINDS = { always: 'cloud.taskStarts.check.kind.always', sentence: 'cloud.taskStarts.check.kind.sentence', script: 'cloud.taskStarts.check.kind.script' } as const
const signedInId = (): string => sessionStore.snapshot().session?.user.id ?? ''

export function CheckPart({ client, place, store }: TaskPartProps) {
  const { t } = useTranslation()
  const page = useTaskPage(store)
  const { overview } = page
  if (overview?.may.manage) return <Editor client={client} place={place} store={store} overview={overview} />
  return (
    <Info_Section title={t('cloud.taskStarts.check.title')} description={t('cloud.taskStarts.check.hint')}>
      <div className="flex min-w-0 flex-col gap-2 px-3.5 py-3" data-task-check={overview ? (overview.check?.settings.kind ?? 'always') : page.state}>
        {overview ? <Holds check={overview.check} /> : <NotYet page={page} onAgain={() => void store.refresh()} />}
      </div>
    </Info_Section>
  )
}

function Holds({ check }: { check: TaskCheck | null }) {
  const { t } = useTranslation()
  if (!check) return <p className="text-label text-secondary">{t('cloud.taskStarts.check.always')}</p>
  return (
    <>
      <p className="text-label whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]" data-task-check-says=""><bdi>{check.settings.kind === 'sentence' ? check.settings.sentence : <code className="font-mono text-mono-ui">{check.settings.script}</code>}</bdi></p>
      <Follows form={formOf(check.settings)} />
      <Counts check={check} />
    </>
  )
}

/** What becomes of the answers that are neither yes nor no. */
function Follows({ form: { notSure, failed }, children }: { form: Pick<CheckForm, 'notSure' | 'failed'>; children?: ReactNode }) {
  const { t } = useTranslation()
  return <p className="text-label-sm text-secondary" data-task-check-follows="">{t(NOT_SURE[notSure].says)} {t(FAILED[failed].says)}{children}</p>
}

/** What it cost in this month, and from the twentieth decision on how many of them people turned around. */
function Counts({ check: { decided, turned, since, spentUsd, settings } }: { check: TaskCheck }) {
  const { t } = useTranslation()
  const limit = settings.kind === 'sentence' ? settings.monthUsd : null
  const lines = [
    ...(decided >= TASK_CHECK_LIMITS.decided ? [t(turned > 0 ? 'cloud.taskStarts.check.turned' : 'cloud.taskStarts.check.turnedNone', { day: formatDate(since), turned: formatNumber(turned), decided: formatNumber(decided) })] : []),
    ...(spentUsd > 0 ? [t(limit === null ? 'cloud.taskStarts.check.spent' : 'cloud.taskStarts.check.spentOf', { amount: formatDollars(spentUsd), limit: formatDollars(limit ?? 0) })] : []),
  ]
  return lines.length > 0 && <p className="text-label-sm text-secondary" data-task-check-counts="">{lines.join(' ')}</p>
}

function Editor({ client, place, store, overview }: TaskPartProps & { overview: TaskOverview }) {
  const { t } = useTranslation()
  const { check } = overview
  const userId = useSyncExternalStore(sessionStore.subscribe, signedInId)
  /** Null while nothing differs from what is saved. */
  const [kept, setKept] = useState<KeptCheck | null>(() => readCheck(userId, place))
  /** The version that the page showed after a save was refused: the next save goes from it. */
  const [seen, setSeen] = useState<number | null | undefined>(undefined)
  /** What stands in the fields of the kinds that are not saved, for as long as the page is open. */
  const typed = useRef<CheckForm | null>(kept?.form ?? null)
  const [problems, setProblems] = useState<CheckProblems>({})
  const [tried, setTried] = useState<{ form: CheckForm; answer: TaskCheckTried } | null>(null)
  const [isOpen, setOpen] = useState(false)
  const saving = useChange()
  const trying = useChange()
  const box = useRef<HTMLFormElement>(null)
  /** The button that was pressed is gone once it is saved, and its form takes the focus again when it can. */
  const leavesFocus = useRef(false)
  useEffect(() => {
    if (saving.busy || !leavesFocus.current) return
    leavesFocus.current = false
    box.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus()
  }, [saving.busy])
  useEffect(() => {
    // a sign-in that ended has no person: what was typed waits for the next one
    if (userId) keepCheck(userId, place, kept)
  }, [userId, place, kept])

  const saved = formOf(check?.settings ?? null)
  const form = kept?.form ?? saved
  const version = check?.version ?? null
  // somebody else saved another one since this form was begun
  const isOld = kept !== null && kept.from !== version && !isSame(saved, kept.form)
  const isSaved = kept !== null && isSame(kept.form, saved)
  useEffect(() => {
    // another tab saved the same
    if (isSaved) setKept(null)
  }, [isSaved])
  const models = useModels({ client, place }, form.kind === 'sentence')

  const change = (to: Partial<CheckForm>) => {
    const next = { ...form, ...(to.kind && typed.current ? { sentence: form.sentence || typed.current.sentence, script: form.script || typed.current.script } : {}), ...to }
    typed.current = next
    if (!kept) setSeen(undefined)
    setKept(isSame(next, saved) ? null : { from: kept ? kept.from : version, form: next })
    setProblems((now) => Object.fromEntries(Object.entries(now).filter(([name]) => !(name in to) && !('kind' in to))))
    saving.clear()
    trying.clear()
  }
  /** The first field that something is wrong with gets the focus, so that it is seen and read out. */
  const show = (next: CheckProblems) => {
    setProblems(next)
    const first = (['sentence', 'script', 'model', 'month'] as const).find((name) => next[name])
    if (first === 'model' || first === 'month') setOpen(true)
    if (first) requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(`[data-check-field="${first}"] :is(input, textarea, button)`)?.focus())
  }
  const read = () => {
    const made = settingsOf(form)
    show(made.problems ?? {})
    return made
  }
  const onRefused = (error: unknown) => {
    const refused = refusedFields(error)
    if (refused) show(refused)
    if (codeOf(error) === 'stale') void store.refresh().then(() => setSeen(store.get().overview?.check?.version ?? null))
  }
  const done = (next: TaskCheck | null, asked: CheckForm) => {
    // what was typed while it was saved is not in it
    setKept((now) => (now && !isSame(now.form, asked) ? { form: now.form, from: next?.version ?? null } : null))
    setSeen(undefined)
    setOpen(false)
    store.setCheck(next)
    toast.success(t('cloud.taskStarts.check.saved'))
    leavesFocus.current = true
  }
  const save = () => {
    const made = read()
    if (made.problems || !kept) return
    void saving.run(async () => {
      if (made.check) return done((await client.call('tasks.check.save', { params: place, body: { version: seen === undefined ? kept.from : seen, check: made.check } })).check, form)
      try {
        await client.call('tasks.check.remove', { params: place })
      } catch (error) {
        // somebody else took it away: that is what was asked for
        if (codeOf(error) !== 'not_found') throw error
      }
      done(null, form)
    }, onRefused)
  }
  const attempt = () => {
    const made = read()
    if (!made.check) return
    const asked = made.check
    setTried(null)
    void trying.run(async () => setTried({ form, answer: await client.call('tasks.check.try', { params: place, body: { check: asked } }) }), onRefused)
  }

  const answer = tried && asksSame(tried.form, form) ? tried.answer : null
  const hasProblems = Object.keys(problems).length > 0
  return (
    <Info_Section
      title={t('cloud.taskStarts.check.title')}
      description={t('cloud.taskStarts.check.hint')}
      actions={kept && <StateChip tone="warning" data-task-check-unsaved="">{t('cloud.taskStarts.check.notSaved')}</StateChip>}
    >
      <form
        ref={box}
        className="@container flex min-w-0 flex-col gap-3 px-3.5 py-3"
        data-task-check={form.kind}
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          if (!saving.busy) save()
        }}
      >
        <SettingsSegmentedControl aria-label={t('cloud.taskStarts.check.kind.label')} className="self-start" value={form.kind} onValueChange={(kind) => change({ kind })} options={CHECK_CHOICES.map((kind) => ({ value: kind, label: t(KINDS[kind]), disabled: saving.busy }))} />

        {isOld && (
          <Info_Alert variant="warning" inline role="status" data-task-check-changed="">
            <Info_Alert.Title>{t('cloud.taskStarts.check.changedTitle')}</Info_Alert.Title>
            <Info_Alert.Description>
              <span className="[overflow-wrap:anywhere]">{t('cloud.taskStarts.check.changedTo', { what: saved.kind === 'always' ? t(KINDS.always) : saved[saved.kind] })}</span>
            </Info_Alert.Description>
            <Button type="button" size="sm" variant="secondary" className="mt-1.5 self-start" onClick={() => { typed.current = null; setKept(null); setProblems({}); saving.clear() }} data-task-check-take="">{t('cloud.taskStarts.check.take')}</Button>
          </Info_Alert>
        )}

        {form.kind === 'always' ? (
          <p className="text-label text-secondary">{t('cloud.taskStarts.check.always')}</p>
        ) : (
          <>
            {form.kind === 'sentence' ? <Sentence form={form} problem={problems.sentence} onChange={change} /> : <Script form={form} problem={problems.script} onChange={change} />}
            <Follows form={form}>
              {' '}
              {answer?.usdEach != null && <span data-task-check-each="">{t('cloud.taskStarts.check.each', { amount: formatDollars(answer.usdEach) })} </span>}
              <Button type="button" variant="link" className="min-h-6 text-label-sm pointer-coarse:min-h-8" aria-expanded={isOpen} onClick={() => setOpen(!isOpen)} data-task-check-more="">{t('cloud.taskStarts.check.more')}</Button>
            </Follows>
            {isOpen && <More models={models} form={form} problems={problems} onChange={change} />}
            {form.kind === 'sentence' && models?.length === 0 && !answer && !(saving.problem ?? trying.problem) && <p role="status" className="text-label-sm text-destructive" data-task-check-no-model="">{t('cloud.taskStarts.check.noModel')}</p>}
            {check && !isOld && check.settings.kind === form.kind && <Counts check={check} />}
          </>
        )}

        <div role="status" className="min-w-0 empty:hidden">
          {trying.busy ? <p className="text-label-sm text-secondary">{t('cloud.taskStarts.check.trying')}</p> : answer && form.kind !== 'always' && (
            <div className="flex min-w-0 flex-col gap-2" data-task-check-tried={answer.from}>
              <p className="text-label-sm text-secondary">{triedWords(answer, t)}{answer.results.length > 0 && ` ${t('cloud.taskStarts.triggers.tried.nothingStarted')}`}</p>
              {answer.results.length > 0 && <TriedList results={answer.results} />}
            </div>
          )}
        </div>
        {!hasProblems && <Problem problem={saving.problem ?? trying.problem} />}

        {(kept || form.kind !== 'always') && (
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {form.kind !== 'always' && (
              <Button type="button" size="sm" variant="secondary" disabled={trying.busy || saving.busy} aria-busy={trying.busy || undefined} onClick={attempt} data-task-check-try="">{t(trying.busy ? 'cloud.taskStarts.check.trying' : 'cloud.taskStarts.check.try')}</Button>
            )}
            {kept && (
              <>
                <Button type="submit" size="sm" variant="primary" disabled={saving.busy} aria-busy={saving.busy || undefined} data-task-check-save="">{t(saving.busy ? 'cloud.taskStarts.saving' : 'cloud.taskStarts.save')}</Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={saving.busy}
                  onClick={() => {
                    typed.current = null
                    setKept(null)
                    setProblems({})
                    saving.clear()
                    trying.clear()
                    box.current?.querySelector<HTMLElement>('[role="radio"]')?.focus()
                  }}
                  data-task-check-cancel=""
                >
                  {t('common.cancel')}
                </Button>
              </>
            )}
          </div>
        )}
      </form>
    </Info_Section>
  )
}

interface FieldProps {
  form: CheckForm
  problem: string | undefined
  onChange(to: Partial<CheckForm>): void
}

/** A field with its name above it, and what is wrong with it, or what it means, below. */
function Field({ name, label, hint, problem, values, children }: { name: CheckField | 'notSure' | 'failed'; label: string; hint?: ReactNode; problem?: string | undefined; values?: Record<string, string> | undefined; children(ids: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: true }): ReactNode }) {
  const { t } = useTranslation()
  const id = useId()
  const says = problem ? t(problem, { example: EXAMPLE_FILE, ...values }) : hint
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-check-field={name}>
      <label htmlFor={id} className="text-label font-medium text-foreground">{label}</label>
      {children({ id, ...(says ? { 'aria-describedby': `${id}-says` } : {}), ...(problem ? { 'aria-invalid': true } : {}) })}
      {says && <p id={`${id}-says`} {...(problem ? { role: 'alert', 'data-check-problem': name } : {})} className={`text-label-sm ${problem ? 'text-destructive' : 'text-secondary'}`}>{says}</p>}
    </div>
  )
}

function Sentence({ form, problem, onChange }: FieldProps) {
  const { t } = useTranslation()
  return (
    <Field name="sentence" label={t('cloud.taskStarts.check.sentence.label')} hint={t('cloud.taskStarts.check.sentence.hint')} problem={problem}>
      {(ids) => (
        <Textarea
          {...ids}
          rows={1}
          className="max-h-60 min-h-control-lg"
          value={form.sentence}
          maxLength={TASK_CHECK_LIMITS.sentence}
          placeholder={t('cloud.taskStarts.check.sentence.placeholder')}
          onChange={(event) => onChange({ sentence: event.target.value })}
          data-keeps-itself=""
        />
      )}
    </Field>
  )
}

function Script({ form, problem, onChange }: FieldProps) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <>
      <Field name="script" label={t('cloud.taskStarts.check.script.label')} hint={t('cloud.taskStarts.check.script.hint')} problem={problem}>
        {(ids) => <Input {...ids} className="font-mono" value={form.script} maxLength={TASK_CHECK_LIMITS.script} autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder={EXAMPLE_FILE} onChange={(event) => onChange({ script: event.target.value })} data-keeps-itself="" />}
      </Field>
      <details className="min-w-0">
        <summary className="cursor-pointer text-label-sm text-accent">{t('cloud.taskStarts.check.script.example')}</summary>
        <p className="mt-1.5 text-label-sm text-secondary">{t('cloud.taskStarts.check.script.how', { seconds: TASK_CHECK_LIMITS.scriptSeconds })}</p>
        <pre tabIndex={0} aria-label={t('cloud.taskStarts.check.script.example')} className="mt-1.5 max-w-full overflow-x-auto rounded-md bg-fill-hover p-3 font-mono text-mono-ui text-foreground">{EXAMPLE_SCRIPT}</pre>
        <p className="mt-1.5 text-label-sm text-secondary">{t('cloud.taskStarts.check.script.exampleText', { file: EXAMPLE_FILE, name: '{{check.severity}}' })}</p>
      </details>
      <div className="flex min-w-0 items-start gap-3">
        <Switch id={id} checked={form.network} onCheckedChange={(network) => onChange({ network })} aria-describedby={`${id}-hint`} data-task-check-network="" />
        <div className="min-w-0">
          <label htmlFor={id} className="cursor-pointer text-label text-foreground">{t('cloud.taskStarts.check.network.label')}</label>
          <p id={`${id}-hint`} className="text-label-sm text-secondary">{t(form.network ? 'cloud.taskStarts.check.network.on' : 'cloud.taskStarts.check.network.off')}</p>
        </div>
      </div>
    </>
  )
}

/** The models that a sentence can be asked with, the usual one first; null while nobody knows. They are asked for when a sentence is chosen. */
function useModels({ client, place }: Pick<TaskPartProps, 'client' | 'place'>, isAsked: boolean): readonly string[] | null {
  const [models, setModels] = useState<readonly string[] | null>(null)
  const isWanted = isAsked && models === null
  useEffect(() => {
    if (!isWanted) return
    let isGone = false
    // without them the smallest one is still there to choose, and saving says what is wrong
    client.call('tasks.check.read', { params: place }).then((read) => isGone || setModels(read.models), () => undefined)
    return () => {
      isGone = true
    }
  }, [client, place, isWanted])
  return models
}

/** The smallest model has no name of its own in the list: it is another one when the settings of the organisation change. */
const SMALLEST = '-'

function More({ models, form, problems, onChange }: { models: readonly string[] | null; form: CheckForm; problems: CheckProblems; onChange(to: Partial<CheckForm>): void }) {
  const { t } = useTranslation()
  const month = problems.month === undefined ? null : amountFault(form.month, problems.month)
  const choice = <T extends string>(name: 'notSure' | 'failed', label: string, value: T, options: ReadonlyArray<{ value: T; label: string }>, set: (value: T) => void) => (
    <Field name={name} label={label}>
      {(ids) => <Choice {...ids} value={value} options={options} onChange={set} />}
    </Field>
  )
  const names = [...new Set([...(models ?? []), ...(form.model === null ? [] : [form.model])])]
  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-md bg-fill-hover p-3" data-task-check-settings="">
      <div className="grid min-w-0 gap-3 @xs:grid-cols-2">
        {choice<TaskCheckUnsure>('notSure', t('cloud.taskStarts.check.notSure.label'), form.notSure, TASK_CHECK_UNSURE.map((value) => ({ value, label: t(NOT_SURE[value].choice) })), (notSure) => onChange({ notSure }))}
        {choice<TaskCheckFailed>('failed', t('cloud.taskStarts.check.failed.label'), form.failed, TASK_CHECK_FAILED.map((value) => ({ value, label: t(FAILED[value].choice) })), (failed) => onChange({ failed }))}
        {form.kind === 'sentence' && (
          // the name of a model is long
          <div className="flex min-w-0 flex-col gap-3 @xs:col-span-2">
            <Field name="model" label={t('cloud.taskStarts.check.model.label')} problem={problems.model}>
              {(ids) => (
                <Choice
                  {...ids}
                  value={form.model ?? SMALLEST}
                  options={[{ value: SMALLEST, label: models?.[0] ? t('cloud.taskStarts.check.model.smallestOf', { name: models[0] }) : t('cloud.taskStarts.check.model.smallest') }, ...names.map((name) => ({ value: name, label: name }))]}
                  onChange={(value) => onChange({ model: value === SMALLEST ? null : value })}
                />
              )}
            </Field>
            <Field name="month" label={t('cloud.taskStarts.check.month.label')} hint={t('cloud.taskStarts.check.month.hint')} problem={month?.key} values={month?.values}>
              {(ids) => <Input {...ids} inputMode="decimal" autoComplete="off" maxLength={20} value={form.month} onChange={(event) => onChange({ month: event.target.value })} data-keeps-itself="" />}
            </Field>
          </div>
        )}
      </div>
    </div>
  )
}

function Choice<T extends string>({ value, options, onChange, ...ids }: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: true; value: T; options: ReadonlyArray<{ value: T; label: string }>; onChange(value: T): void }) {
  return (
    <Select value={value} onValueChange={(next) => onChange(next as T)}>
      <SelectTrigger {...ids} className="h-auto min-h-control-lg min-w-0 bg-raised py-1 text-left whitespace-normal [&>span]:line-clamp-2 [&>span]:[overflow-wrap:anywhere]"><SelectValue /></SelectTrigger>
      <SelectContent className="z-floating-menu">
        {options.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
      </SelectContent>
    </Select>
  )
}
