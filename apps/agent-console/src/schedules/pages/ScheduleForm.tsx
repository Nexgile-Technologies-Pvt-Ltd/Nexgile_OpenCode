/** The form in which an administrator says when something starts, on which days not, with what, and what becomes of a start that is missed. Nothing of it needs a new release. */
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { ApiError } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { GoBack, type SettingButtonProps, useSending, waitsId } from '../../settings/pages/SettingButtons.tsx'
import type { Setting } from '../../settings/words.ts'
import { fieldOf } from '../../starts/input.ts'
import { areaPath } from '../../state/address.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { Switch } from '../../ui/Switch.tsx'
import { momentIn } from '../../ui/time.ts'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { useHeard } from '../../ui/Voice.tsx'
import { type Choices, draftOf, emptyDraft, idOf, isSame, newName, type OneSchedule, placeOf, type Problems, read, type ScheduleDraft, type Workflow } from '../form.ts'
import { cityOf, leaveOutWords, whenWords } from '../when.ts'
import { messageKey, nameOf } from '../words.ts'
import { InputPart } from './InputPart.tsx'
import { LeaveOutFields } from './LeaveOutFields.tsx'
import { NextFive } from './NextFive.tsx'
import { useLook } from './use-look.ts'
import { WhenFields } from './WhenFields.tsx'

export const SCHEDULE_HEADING = 'schedule-heading'

interface Edit {
  draft: ScheduleDraft
  /** The number of the change on which it was made. Null: there was none. */
  base: number | null
}
/** What nobody has saved yet stays while the person looks at another page. */
const kept = new Map<string, Edit>()

const NOTHING: ObjectData = { type: 'object', properties: {} } as unknown as ObjectData
const inputOfWorkflow = (all: readonly Workflow[], id: string): ObjectData => (all.find((one) => `${one.package}/${one.workflow}` === id)?.input as ObjectData | undefined) ?? NOTHING
type Wrong = ReadonlyMap<string, ReactNode>
const NONE: Wrong = new Map()

interface ScheduleFormProps {
  area: AreaOfMe
  me: { id: string }
  choices: Choices
  /** Null: a new one. */
  one: OneSchedule | null
  /** When the page heard last what holds. */
  at: number | null
  refresh(): void
  /** `id`: the one that was kept. */
  onSaved(text: TextKey, id: string): void
  onRemoved(text: TextKey): void
  /** Somebody is asked whether to take it away: true, and false when they go back. */
  onGoing?(is: boolean): void
}

export function ScheduleForm({ area, me, choices, one, at, refresh, onSaved, onRemoved, onGoing }: ScheduleFormProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const box = useRef<HTMLDivElement>(null)
  const focusOn = useFocusAfterDrawing()
  const place = `${area.id}/${one?.schedule.id ?? ''}`
  const { ofPackage = null, setting = null } = one ?? {}
  const saved = useMemo(() => (one ? draftOf(one, inputOfWorkflow(choices.workflows, `${one.schedule.package}/${one.schedule.workflow}`)) : emptyDraft(choices.timeZone)), [JSON.stringify([one?.schedule.at, one?.schedule.version, one?.ofPackage, one?.setting?.change?.number]), choices])
  const [edit, setKept] = useState<Edit | null>(() => kept.get(place) ?? null)
  const [wrong, setWrong] = useState<Wrong>(NONE)
  const [isAsking, setAsking] = useState(false)

  const draft = edit?.draft ?? saved
  const input = inputOfWorkflow(choices.workflows, draft.workflow)
  const number = setting?.change?.number ?? null
  const isChanged = edit !== null && !isSame(saved, draft)

  // the name of a new one is made here once, so the same request sent again makes no second one
  const names = useRef(new Map<string, string>())
  if (one === null && draft.workflow !== '' && !names.current.has(draft.workflow)) names.current.set(draft.workflow, newName(draft.workflow))
  const name = one?.schedule.name ?? names.current.get(draft.workflow) ?? ''

  const found = read(draft, input, ofPackage)
  const isShown = name !== '' && !found.problems.has('when')
  // a new one can be looked at before it has a title
  const value = !isShown ? undefined : found.value && one === null && found.value.title === '' ? { ...found.value, title: '-' } : found.value
  const { look, isNow } = useLook(area.id, name, value)

  const setEdit = (next: Edit | null): void => {
    if (next) kept.set(place, next)
    else kept.delete(place)
    setKept(next)
  }
  /** What stood there as wrong at this field is not any more. */
  const heal = (field: string): void => setWrong((before) => (before.size === 0 ? before : new Map([...before].filter(([one]) => one !== field && !one.startsWith(`${field}.`)))))
  const set = (field: string, part: Partial<ScheduleDraft>): void => {
    heal(field)
    setEdit({ draft: { ...draft, ...part }, base: edit ? edit.base : number })
  }
  const undo = (): void => {
    setEdit(null)
    setWrong(NONE)
  }
  useEffect(() => {
    if (!isChanged) return
    // the browser asks before it throws away what nobody has saved
    const stay = (event: BeforeUnloadEvent): void => event.preventDefault()
    window.addEventListener('beforeunload', stay)
    return () => window.removeEventListener('beforeunload', stay)
  }, [isChanged])
  useHeard(() => (one !== null && isChanged ? t('schedules.unsaved') : ''))

  const said = (message: string): ReactNode => {
    const key = messageKey(message)
    return key ? t(key) : <span lang="en">{asSentence(visible(message))}</span>
  }
  const ofForm = (problems: Problems): Wrong => new Map([...problems].map(([field, key]) => [field, t(key)]))
  const ofRuntime = (problems: ReadonlyArray<{ field: string; message: string }>): Wrong => new Map(problems.toReversed().map(({ field, message }) => [placeOf(field), said(message)]))
  const show = (problems: Wrong): void => {
    setWrong(problems)
    if (problems.size > 0) focusOn(() => box.current?.querySelector<HTMLElement>('[aria-invalid="true"]:is(input, select, textarea), [aria-invalid="true"] :is(input, select, textarea, button), [data-wrong] :is(input, select)'))
  }
  /** False: something is missing, and the form says what. */
  const isReady = (): boolean => {
    const problems: Wrong = new Map([...(isNow && look ? ofRuntime(look.problems) : []), ...ofForm(found.problems)])
    show(problems)
    return problems.size === 0
  }

  const heard = useNewOne(area.id, one === null ? name : '')
  const forSending: SettingButtonProps = {
    area: area.id, me: me.id, at: one ? at : heard.at, refresh: one ? refresh : heard.ask,
    setting: setting ?? { name: `schedules.${name}`, value: null, from: 'nothing', file: null, may: 'free', second: choices.twoPeople ? 'always' : 'never', forRuns: 'at_once', change: null, problem: null },
    proposals: one?.waits && setting ? [{ name: setting.name, by: one.waits.by, reason: one.waits.reason }] : [],
  }
  const sending = useSending(forSending)
  const became = useRef<'changed' | 'waits'>('changed')
  const send = async (reason: string): Promise<void> => {
    const { value } = found
    const params = { area: area.id, name: forSending.setting.name }
    try {
      await sending.send((replaces) =>
        value === null && forSending.setting.file === null
          ? client('settings.back', { params, body: { to: 0, replaces, reason } })
          : // where the settings file says something else than the package, the page has to say what the package says
            client('settings.set', { params, body: { value: value ?? { at: found.lines }, replaces, reason } }),
      )
      became.current = sending.waits() ? 'waits' : 'changed'
    } catch (error) {
      // nobody else knows this name: it is there from the request whose answer got lost
      if (one === null && error instanceof ApiError && (error.reason === 'behind' || error.reason === 'waits_already')) return void (became.current = error.reason === 'behind' ? 'changed' : 'waits')
      if (error instanceof ApiError && error.fields.length > 0) show(ofRuntime(error.fields))
      throw error
    }
  }
  const isBehind = edit !== null && one !== null && number !== edit.base
  const other = isBehind && setting?.change && (
    <Notice title={t('schedules.behind', { who: setting.change.by.name === null ? t('shell.somebody') : visible(setting.change.by.name), at: momentIn(language, Date.parse(setting.change.at), choices.timeZone) })}>
      <p className="wrap-anywhere">{t('changes.reason.is', { reason: visible(setting.change.reason) })}</p>
      <p>{t('schedules.behind.next')}</p>
    </Notice>
  )
  const isOwn = one === null || one.schedule.isOwn
  const waits = sending.offBecause !== null
  const wrongOf = (field: string): ReactNode => wrong.get(field) ?? null
  const inInput = [...wrong].filter(([field]) => field.startsWith('input.')).map(([field, text]) => [field.slice('input.'.length), text] as const)
  const ofFields: ReadonlyMap<string, ReactNode> = new Map(inInput)
  const problems = look?.problems ?? []
  return (
    <div ref={box} className="space-y-4">
      {waits && one?.waits && (
        <Notice>
          <span id={waitsId(forSending.setting.name)}>{t('changes.waits')}</span>{' '}
          <Link to={areaPath(area.id, 'changes')} className="font-medium underline underline-offset-2">
            {t('schedules.toChanges')}
          </Link>
        </Notice>
      )}
      {one === null && <WhichWorkflow choices={choices} draft={draft} error={wrongOf('workflow')} set={(part) => set('workflow', part)} />}
      {one === null && <Title draft={draft} ofPackage={ofPackage} isOwn={isOwn} error={wrongOf('title')} set={(part) => set('title', part)} />}
      <WhenFields when={draft.when} timeZone={draft.timeZone} areaZone={choices.timeZone} error={wrongOf('when')} zoneError={wrongOf('timeZone')} onWhen={(when) => set('when', { when })} onZone={(timeZone) => set('timeZone', { timeZone })} />
      <div className="space-y-2">
        <LeaveOutFields draft={draft} calendars={choices.calendars} timeZone={draft.timeZone} error={wrongOf('leaveOut')} daysError={wrongOf('days')} set={set} />
        <CatchUp draft={draft} error={wrongOf('catchUp')} set={(part) => set('catchUp', part)} />
        <WhileRunning draft={draft} error={wrongOf('whileRunning')} set={(part) => set('whileRunning', part)} />
      </div>
      {draft.workflow !== '' && (
        <InputPart
          input={input}
          ofPackage={ofPackage}
          fields={draft.fields}
          timeValues={choices.timeValues}
          wrong={ofFields}
          wrongText={new Map(inInput.map(([field, text]) => [field, typeof text === 'string' ? text : t('schedules.wrong.value')]))}
          set={(field, next) => set(`input.${field}`, { fields: { ...draft.fields, [field]: next } })}
          forget={(field) => heal(`input.${field}`)}
        />
      )}
      {isOwn && (draft.eachTime || look?.isSameCase || wrong.has('case')) && (
        <label data-field="case" data-wrong={wrong.has('case') ? '' : undefined} className="flex min-h-7 items-start gap-2 text-label pointer-coarse:min-h-11">
          <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={draft.eachTime} onChange={(event) => set('case', { eachTime: event.target.checked })} />
          <span className="min-w-0">
            {t('schedules.form.eachTime')}
            {wrong.has('case') && <span className="block font-medium text-destructive">{wrongOf('case')}</span>}
          </span>
        </label>
      )}
      {one !== null && <Title draft={draft} ofPackage={ofPackage} isOwn={isOwn} error={wrongOf('title')} set={(part) => set('title', part)} />}

      <NextFive
        look={look}
        isOld={!isNow && isShown}
        timeZone={draft.timeZone}
        nameOfField={(field) => (Object.hasOwn(input.properties, field) ? visible(fieldOf(field, input.properties[field]!, false).title) : visible(field))}
        instead={
          !isShown ? (
            <p className="mt-1 text-secondary">{t(name === '' ? 'schedules.next.choose' : 'schedules.next.missing')}</p>
          ) : look === null ? (
            <p className="mt-1 text-secondary">{t('shell.loading')}</p>
          ) : look.next.length === 0 && problems.length > 0 ? (
            <p className="mt-1 font-medium">{said(problems[0]!.message)}</p>
          ) : null
        }
      />
      <div role="alert" className="empty:hidden">
        {wrong.has('input') && <Notice kind="bad">{wrongOf('input')}</Notice>}
        {one !== null && wrong.has('workflow') && <Notice kind="bad">{wrongOf('workflow')}</Notice>}
      </div>
      <div className={isChanged && one ? 'space-y-3 rounded-lg border border-info/40 bg-info-tint p-3' : 'space-y-3'}>
        {isChanged && one && <p className="text-label font-medium">{t('schedules.unsaved')}</p>}
        {!isAsking && other}
        <div className="flex flex-wrap items-center gap-3">
          <ReasonDialog
            label={t('schedules.keep')}
            look="main"
            offBecause={sending.offBecause ?? (one !== null && !isChanged && !isAsking ? 'schedule-same' : null)}
            title={t(one ? 'schedules.keep.title' : 'schedules.keep.title.new', { title: one ? nameOf(one.schedule) : visible(draft.title.trim()) })}
            confirm={t('schedules.keep.now')}
            reasonLabel={t('changes.reason')}
            mayOpen={isReady}
            onOpen={() => {
              sending.open()
              setAsking(true)
            }}
            onClose={() => setAsking(false)}
            send={send}
            failed={(failure) => (
              <div className="space-y-3">
                {sending.failed(failure)}
                {other}
              </div>
            )}
            refresh={forSending.refresh}
            at={forSending.at}
            hasArrived={(failure) => {
              if (one === null) {
                if (heard.state) became.current = heard.state
                return heard.state !== null
              }
              if (!sending.hasArrived(failure)) return false
              became.current = sending.waits() ? 'waits' : 'changed'
              return true
            }}
            said={() => ''}
            onDone={() => {
              undo()
              refresh()
              onSaved(became.current === 'waits' ? 'schedules.said.waits' : one ? 'schedules.said.kept' : 'schedules.said.made', one?.schedule.id ?? idOf(name))
            }}
          >
            <Summary draft={draft} choices={choices} lines={found.lines} setting={forSending.setting} />
          </ReasonDialog>
          <span id="schedule-same" className="text-label text-secondary">
            {t(one !== null && !isChanged ? 'schedules.keep.same' : 'schedules.keep.noRelease')}
          </span>
          {isChanged && <Button onClick={undo}>{t(one === null ? 'schedules.clear' : isBehind ? 'schedules.takeNew' : 'schedules.undo')}</Button>}
        </div>
      </div>
      {one && setting && <Away {...forSending} setting={setting} title={nameOf(one.schedule)} isOwn={isOwn} onGoing={onGoing} onDone={() => {
        undo()
        refresh()
        if (isOwn && setting.file === null) onRemoved('schedules.said.removed')
        else onSaved('schedules.said.back', one.schedule.id)
      }} />}
    </div>
  )
}

const asSentence = (message: string): string => `${/^[a-z]/.test(message) ? 'This ' : ''}${message}${/[.!?]$/.test(message) ? '' : '.'}`

/** After the answer to a new one got lost: whether it is there, or waits for a second administrator. */
function useNewOne(area: string, name: string): { at: number | null; state: 'changed' | 'waits' | null; ask(): void } {
  const { client, connection } = useConsole()
  const [heard, setHeard] = useState<{ at: number; state: 'changed' | 'waits' | null } | null>(null)
  const isWanted = useRef(false)
  const ask = async (): Promise<void> => {
    isWanted.current = true
    let state: 'changed' | 'waits' | null = 'changed'
    try {
      try {
        await client('schedules.get', { params: { area, schedule: idOf(name) } })
      } catch (error) {
        if (!(error instanceof ApiError) || error.code !== 'not_found') return
        state = (await client('settings.proposals', { params: { area } })).proposals.some((one) => one.name === `schedules.${name}`) ? 'waits' : null
      }
    } catch {
      // it is asked again as soon as the Runtime answers
      return
    }
    isWanted.current = false
    setHeard({ at: Date.now(), state })
  }
  const now = useRef(ask)
  now.current = ask
  useEffect(() => connection.onBack(() => void (isWanted.current && now.current())), [connection])
  return { at: heard?.at ?? null, state: heard?.state ?? null, ask: () => void ask() }
}

/** The way back: to what the package or the settings file says, or away with one that a page has made. */
function Away({ title, isOwn, onDone, onGoing, ...props }: SettingButtonProps & { title: string; isOwn: boolean; onDone(): void; onGoing?(is: boolean): void }) {
  const { t } = useTexts()
  const { setting } = props
  if (setting.change === null || setting.value === null || setting.may === 'locked') return isOwn && setting.file !== null ? <p className="text-label text-secondary">{t('schedules.ofFile')}</p> : null
  const kind = setting.file !== null ? 'toFile' : isOwn ? 'remove' : 'toPackage'
  return (
    <GoBack
      {...props}
      to={0}
      words={{ label: t(`schedules.${kind}`), title: t(`schedules.${kind}.title`, { title }), confirm: t(`schedules.${kind}.now`), more: <p className="text-label">{t(`schedules.${kind}.more`)}</p>, said: '' }}
      onOpen={() => onGoing?.(true)}
      onClose={() => onGoing?.(false)}
      onDone={onDone}
    />
  )
}

/** What the person is about to keep, in the words of the list. */
function Summary({ draft, choices, lines, setting }: { draft: ScheduleDraft; choices: Choices; lines: readonly string[]; setting: Setting }) {
  const texts = useTexts()
  const { t } = texts
  const place = choices.calendars.flatMap(({ regions, ...one }) => [one, ...regions.map((region) => ({ id: region.id, en: `${one.en}, ${region.en}`, de: `${one.de}, ${region.de}` }))]).find(({ id }) => id === draft.place)
  const not = leaveOutWords(texts, { ...(draft.isHolidays && { holidays: draft.place, ...(place && { place }) }), ...(draft.isDays && { days: [...draft.days] }) })
  return (
    <>
      <p className="text-label wrap-anywhere">
        {[t('schedules.when.in', { when: whenWords(texts, lines) ?? lines.join('; '), city: cityOf(draft.timeZone) }), ...not].join(', ')}
      </p>
      <ul className="list-disc space-y-1 ps-5 text-label">
        <li>{t('schedules.keep.more')}</li>
        {setting.second !== 'never' && <li>{t('changes.rule.second')}</li>}
      </ul>
    </>
  )
}

function WhichWorkflow({ choices: { workflows }, draft, error, set }: { choices: Choices; draft: ScheduleDraft; error: ReactNode; set(part: Partial<ScheduleDraft>): void }) {
  const { t } = useTexts()
  const byPackage = Map.groupBy(workflows, (one) => one.package)
  const chosen = workflows.find((one) => `${one.package}/${one.workflow}` === draft.workflow)
  const why = new Set(workflows.flatMap(({ whyNot }) => (whyNot ? [whyNot] : [])))
  return (
    <div>
      <Field field="workflow" label={t('schedules.form.workflow')} hint={chosen?.description ? visible(chosen.description) : undefined} error={error}>
        {(shared) => (
          <select
            {...shared}
            value={draft.workflow}
            onChange={(event) => {
              const next = workflows.find((one) => `${one.package}/${one.workflow}` === event.target.value)
              // the title of the workflow, as long as nobody has written another one. Its fields are others
              set({ workflow: event.target.value, fields: {}, ...((draft.title.trim() === '' || draft.title === chosen?.title) && { title: next?.title ?? '' }) })
            }}
          >
            <option value="">{t('schedules.form.workflow.choose')}</option>
            {[...byPackage].map(([id, ones]) => (
              <optgroup key={id} label={visible(ones[0]!.packageTitle)}>
                {ones.map(({ workflow, title, whyNot }) => (
                  <option key={workflow} value={`${id}/${workflow}`} disabled={whyNot !== null}>
                    {visible(title)}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        )}
      </Field>
      {why.size > 0 && (
        <p className="mt-1 text-label text-secondary">
          {[...why].map((one) => t(`schedules.form.whyNot.${one}`)).join(' ')}
        </p>
      )}
    </div>
  )
}

function Title({ draft, ofPackage, isOwn, error, set }: { draft: ScheduleDraft; ofPackage: OneSchedule['ofPackage']; isOwn: boolean; error: ReactNode; set(part: Partial<ScheduleDraft>): void }) {
  const { t } = useTexts()
  return (
    <Field field="title" label={t('schedules.form.title')} hint={!isOwn && ofPackage?.title ? t('schedules.form.title.package', { title: visible(ofPackage.title) }) : undefined} error={error}>
      {(shared) => <input {...shared} type="text" maxLength={200} autoComplete="off" value={draft.title} onChange={(event) => set({ title: event.target.value })} />}
    </Field>
  )
}

const SMALL = 'min-h-9 pointer-coarse:min-h-11 min-w-0 max-w-full rounded-lg border border-control bg-paper px-3 py-1.5 text-label-sm'

function CatchUp({ draft: { catchUp, most }, error, set }: { draft: ScheduleDraft; error: ReactNode; set(part: Partial<ScheduleDraft>): void }) {
  const { t } = useTexts()
  return (
    <div data-field="catchUp">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-label">
        <label className="flex min-h-8 items-center gap-3 pointer-coarse:min-h-11">
          <Switch isOn={catchUp !== 'none'} onTurn={(on) => set({ catchUp: on ? 'last' : 'none' })} />
          <span className="min-w-0">{t('schedules.form.catchUp')}</span>
        </label>
        {catchUp !== 'none' && (
          <select value={catchUp} aria-label={t('schedules.form.catchUp.which')} onChange={(event) => set({ catchUp: event.target.value as ScheduleDraft['catchUp'] })} className={SMALL}>
            <option value="last">{t('schedules.form.catchUp.last')}</option>
            <option value="all">{t('schedules.form.catchUp.all')}</option>
          </select>
        )}
        {catchUp === 'all' && (
          <label className="flex items-center gap-2">
            {t('schedules.form.most')}
            <input inputMode="numeric" maxLength={9} value={most} aria-invalid={error !== null} aria-describedby={error ? 'most-error' : undefined} onChange={(event) => set({ most: event.target.value })} className={`w-20 ${SMALL}`} />
          </label>
        )}
      </div>
      {error && (
        <p id="most-error" className="mt-1 text-label font-medium text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

function WhileRunning({ draft: { whileRunning, catchUp }, error, set }: { draft: ScheduleDraft; error: ReactNode; set(part: Partial<ScheduleDraft>): void }) {
  const { t } = useTexts()
  return (
    <div data-field="whileRunning">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-label">
        <label className="flex min-h-8 items-center gap-3 pointer-coarse:min-h-11">
          <Switch isOn={whileRunning === 'start'} onTurn={(on) => set({ whileRunning: on ? 'start' : catchUp === 'all' ? 'wait' : 'leave_out' })} />
          <span className="min-w-0">{t('schedules.form.alsoRunning')}</span>
        </label>
        {whileRunning !== 'start' && (
          <select value={whileRunning} aria-label={t('schedules.form.running.which')} aria-invalid={error !== null} aria-describedby={error ? 'running-error' : undefined} onChange={(event) => set({ whileRunning: event.target.value as ScheduleDraft['whileRunning'] })} className={SMALL}>
            <option value="leave_out">{t('schedules.form.running.leaveOut')}</option>
            <option value="wait">{t('schedules.form.running.wait')}</option>
          </select>
        )}
      </div>
      {error && (
        <p id="running-error" className="mt-1 text-label font-medium text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
