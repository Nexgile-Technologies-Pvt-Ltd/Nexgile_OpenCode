/** The form in which an administrator says when something starts or which web address is called, on which days not, with what, and what becomes of a start that is missed. Nothing of it needs a new release. */
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { ApiError } from '../../api/client.ts'
import { fieldOfChoice } from '../../choices/later.ts'
import { type TextKey, withLateTexts } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { type SettingButtonProps, useSending, waitsId } from '../../settings/pages/SettingButtons.tsx'
import type { Setting } from '../../settings/words.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { fieldOf } from '../../starts/input.ts'
import { GoAway } from '../../starts/pages/GoAway.tsx'
import { useNewOne } from '../../starts/pages/use-new-one.ts'
import { WhichWorkflow } from '../../starts/pages/WhichWorkflow.tsx'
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
import { type CallDraft, changes, wholeAddress } from '../call.ts'
import { type Choices, draftOf, emptyCallDraft, emptyDraft, isSame, type OneSchedule, placeOf, type Problems, read, type ScheduleDraft, type ScheduleValue, type Workflow } from '../form.ts'
import { CALL, idOf, newName } from '../names.ts'
import { type SafeAgain, triesWords } from '../tries.ts'
import { cityOf, leaveOutWords, whenWords } from '../when.ts'
import { messageKey, nameOf } from '../words.ts'
import { CallAnswer, CallFields, CallMore, TellFields } from './CallFields.tsx'
import { CallNow, SentCall } from './CallNow.tsx'
import { InputPart } from './InputPart.tsx'
import { LeaveOutFields } from './LeaveOutFields.tsx'
import { NextFive } from './NextFive.tsx'
import { TriesFields } from './TriesFields.tsx'
import { useLook } from './use-look.ts'
import { WhenFields } from './WhenFields.tsx'

/** Loaded for a workflow that has something to choose: most have nothing. */
const CHOOSE = { path: 'schedules/choose', load: async () => (await withLateTexts(import('../../choices/pages/ChooseForLater.tsx'), 'choices', 'chosen', 'connect.kind', 'inbox.problem', 'starts.form')).ChooseForLater }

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
  /** A new one that calls a web address, in place of starting a workflow. */
  isNewCall?: boolean
  /** The place beside the form, for what a call shows and asks there: its next times, and whom to tell. */
  beside?: HTMLElement | null
  /** What stands in the form was called. `id`: of the schedule, also of one that nobody has kept yet. */
  onCalled?(id: string): void
  /** When the page heard last what holds. */
  at: number | null
  refresh(): void
  /** `id`: the one that was kept. */
  onSaved(text: TextKey, id: string): void
  onRemoved(text: TextKey): void
  /** Somebody is asked whether to take it away: true, and false when they go back. */
  onGoing?(is: boolean): void
}

export function ScheduleForm({ area, me, choices, one, isNewCall = false, beside = null, onCalled, at, refresh, onSaved, onRemoved, onGoing }: ScheduleFormProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const box = useRef<HTMLDivElement>(null)
  const focusOn = useFocusAfterDrawing()
  const isCall = one ? one.schedule.call !== null : isNewCall
  const place = `${area.id}/${one?.schedule.id ?? (isCall ? CALL : '')}`
  const { ofPackage = null, setting = null } = one ?? {}
  const saved = useMemo(() => (one ? draftOf(one, inputOfWorkflow(choices.workflows, `${one.schedule.package}/${one.schedule.workflow}`)) : isCall ? emptyCallDraft(choices) : emptyDraft(choices.timeZone)), [JSON.stringify([one?.schedule.at, one?.schedule.version, one?.ofPackage, one?.setting?.change?.number]), choices])
  const [edit, setKept] = useState<Edit | null>(() => kept.get(place) ?? null)
  const [wrong, setWrong] = useState<Wrong>(NONE)
  const [isAsking, setAsking] = useState(false)

  const draft = edit?.draft ?? saved
  const input = inputOfWorkflow(choices.workflows, draft.workflow)
  const number = setting?.change?.number ?? null
  const isChanged = edit !== null && !isSame(saved, draft)

  // the name of a new one is made here once, so the same request sent again makes no second one
  const names = useRef(new Map<string, string>())
  const whose = isCall ? CALL : draft.workflow
  if (one === null && whose !== '' && !names.current.has(whose)) names.current.set(whose, newName(whose))
  const name = one?.schedule.name ?? names.current.get(whose) ?? ''

  const its = choices.workflows.find((each) => `${each.package}/${each.workflow}` === draft.workflow)
  const safe = one ? one.schedule.safeAgain : (its?.safeAgain ?? null)
  const found = read(draft, input, ofPackage, safe, { connections: choices.connections, times: choices.timeValues.map(({ id }) => id), mayChangeOutside: choices.mayChangeOutside }, its?.connections)
  const isCallWrong = [...found.problems.keys()].some((field) => field.startsWith('call.'))
  const isShown = name !== '' && !found.problems.has('when')
  // a new one can be looked at before it has a title
  const value = !isShown && !(isCall && name !== '') ? undefined : found.value && {
    ...found.value, ...(one === null && found.value.title === '' && { title: '-' }),
    // its times stand there also while somebody still writes what it calls
    // and whoever calls now sees what goes out, whatever is wrong with its times
    ...(!isShown && { at: ['0 7 * * *'] }),
    ...(isCallWrong && { call: { connection: found.value.call!.connection || 'none', method: 'GET' as const, path: '' } }),
  }
  const { look, isNow } = useLook(area.id, name, value)

  const setCall = (field: string, part: Partial<CallDraft>): void => set(field, { call: { ...draft.call!, ...part } })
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
    if (problems.size > 0) focusOn(() => [box.current, beside].map((part) => part?.querySelector<HTMLElement>('[aria-invalid="true"]:is(input, select, textarea), [aria-invalid="true"] :is(input, select, textarea, button), [data-wrong] :is(input, select, button)')).find(Boolean))
  }
  /** False: something is missing, and the form says what. `only`: of what is called alone, because the times do not matter to who calls it now. */
  const isReady = (only?: 'call'): boolean => {
    const all: Wrong = new Map([...(isNow && look ? ofRuntime(look.problems) : []), ...ofForm(found.problems)])
    const problems: Wrong = only ? new Map([...all].filter(([field]) => field.startsWith(`${only}.`))) : all
    show(problems)
    return problems.size === 0
  }

  const heard = useNewOne(area.id, `schedules.${name}`, () => client('schedules.get', { params: { area: area.id, schedule: idOf(name) } }))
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
  const address = choices.connections.find((each) => each.name === draft.call?.connection)?.address ?? ''
  /** Of a call, the next times and whom to tell stand beside the form. */
  const inTheirPlace = (part: ReactNode): ReactNode => (isCall && beside ? createPortal(part, beside) : part)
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
      {one === null && !isCall && (
        <WhichWorkflow
          workflows={choices.workflows}
          chosen={draft.workflow}
          error={wrongOf('workflow')}
          // the title of the workflow, as long as nobody has written another one. Its fields are others
          onChoose={(workflow, title, before) => set('workflow', { workflow, fields: {}, connections: {}, ...((draft.title.trim() === '' || draft.title === before) && { title }) })}
        />
      )}
      {(one === null || isCall) && <Title draft={draft} ofPackage={ofPackage} isOwn={isOwn} error={wrongOf('title')} set={(part) => set('title', part)} />}
      {draft.call && <CallFields draft={draft.call} choices={choices} wrongOf={wrongOf} set={setCall} />}
      {isCall && <p aria-hidden className="text-label font-medium">{t('schedules.form.when')}</p>}
      <WhenFields when={draft.when} timeZone={draft.timeZone} areaZone={choices.timeZone} error={wrongOf('when')} zoneError={wrongOf('timeZone')} onWhen={(when) => set('when', { when })} onZone={(timeZone) => set('timeZone', { timeZone })} />
      {draft.call && <CallAnswer draft={draft.call} wrongOf={wrongOf} set={setCall} />}
      {draft.call && (
        <More title={t('schedules.call.more')} isSet={draft.call.headers.length > 0 || draft.call.contains !== '' || draft.call.isSameTwice} isWrong={['call.headers', 'call.contains', 'call.sameTwice'].some((field) => wrong.has(field))}>
          <CallMore draft={draft.call} wrongOf={wrongOf} set={setCall} />
        </More>
      )}
      <MoreOfTimes isFolded={isCall} isSet={draft.isHolidays || draft.isDays || draft.tries.times > 0 || saved.catchUp !== 'last' || saved.whileRunning !== 'leave_out'} isWrong={[...wrong.keys()].some((field) => /^(leaveOut|days|catchUp|whileRunning|tryAgain)/.test(field))}>
      <div className="space-y-2">
        <LeaveOutFields draft={draft} calendars={choices.calendars} timeZone={draft.timeZone} error={wrongOf('leaveOut')} daysError={wrongOf('days')} set={set} />
        <CatchUp draft={draft} error={wrongOf('catchUp')} set={(part) => set('catchUp', part)} />
        <WhileRunning draft={draft} error={wrongOf('whileRunning')} set={(part) => set('whileRunning', part)} />
      </div>
      <TriesFields draft={draft.tries} safe={safe} isCall={isCall} isOnce={draft.call !== null && changes(draft.call.method) && !draft.call.isSameTwice} wrongOf={wrongOf} set={(field, part) => set(field, { tries: { ...draft.tries, ...part } })} />
      </MoreOfTimes>
      {draft.workflow !== '' && !isCall && (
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
      {draft.workflow !== '' && !isCall && ((its?.connections ?? []).length > 0 || Object.keys(draft.connections).length > 0) && <OpenPage page={CHOOSE} all={its?.connections ?? []} chosen={draft.connections} wrongOf={(name) => wrongOf(fieldOfChoice(name))} set={(name, connections) => set(fieldOfChoice(name), { connections })} hint={t('chosen.later.schedule')} />}
      {isOwn && !isCall && (draft.eachTime || look?.isSameCase || wrong.has('case')) && (
        <label data-field="case" data-wrong={wrong.has('case') ? '' : undefined} className="flex min-h-7 items-start gap-2 text-label pointer-coarse:min-h-11">
          <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={draft.eachTime} onChange={(event) => set('case', { eachTime: event.target.checked })} />
          <span className="min-w-0">
            {t('schedules.form.eachTime')}
            {wrong.has('case') && <span className="block font-medium text-destructive">{wrongOf('case')}</span>}
          </span>
        </label>
      )}
      {one !== null && !isCall && <Title draft={draft} ofPackage={ofPackage} isOwn={isOwn} error={wrongOf('title')} set={(part) => set('title', part)} />}

      {inTheirPlace(<NextFive
        look={look}
        isOld={!isNow && isShown}
        timeZone={draft.timeZone}
        {...(isCall && { sent: isCallWrong ? null : <SentCall sent={look?.first?.input} address={address} /> })}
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
      />)}
      {draft.call && inTheirPlace(
        <section aria-labelledby="call-tell" className="min-w-0 rounded-lg border bg-paper p-4">
          <h2 id="call-tell" className="mb-2 text-label-lg font-semibold">
            {t('schedules.call.tell')}
          </h2>
          <TellFields draft={draft.call} wrongOf={wrongOf} set={setCall} />
        </section>,
      )}
      {isCall && <p className="text-label text-secondary">{t('schedules.call.from')}</p>}
      <div role="alert" className="empty:hidden">
        {wrong.has('input') && <Notice kind="bad">{wrongOf('input')}</Notice>}
        {one !== null && wrong.has('workflow') && <Notice kind="bad">{wrongOf('workflow')}</Notice>}
      </div>
      <div className={isChanged && one ? 'space-y-3 rounded-lg border border-info/40 bg-info-tint p-3' : 'space-y-3'}>
        {isChanged && one && <p className="text-label font-medium">{t('schedules.unsaved')}</p>}
        {!isAsking && other}
        <div className="flex flex-wrap items-center gap-3">
          {found.value?.call && (
            <CallNow area={area.id} name={name} value={{ title: found.value.title || t('schedules.call.title'), at: ['0 7 * * *'], timeZone: draft.timeZone, call: found.value.call }} look={isNow ? look : null} address={address} offBecause={null} mayOpen={() => isReady('call')} onDone={() => onCalled?.(idOf(name))} />
          )}
          <ReasonDialog
            label={t('schedules.keep')}
            look="main"
            offBecause={sending.offBecause ?? (one !== null && !isChanged && !isAsking ? 'schedule-same' : null)}
            title={t(one ? 'schedules.keep.title' : 'schedules.keep.title.new', { title: one ? nameOf(one.schedule) : visible(draft.title.trim()) })}
            confirm={t('schedules.keep.now')}
            reasonLabel={t('changes.reason')}
            mayOpen={() => isReady()}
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
            {draft.call && <p className="font-mono text-mono-ui wrap-anywhere">{`${draft.call.method} ${visible(wholeAddress(address, draft.call.path.trim()))}`}</p>}
            <Summary draft={draft} choices={choices} lines={found.lines} tryAgain={found.value?.tryAgain ?? ofPackage?.tryAgain ?? (saved.tries.times > 0 ? { times: 0 } : null)} safe={safe} setting={forSending.setting} />
          </ReasonDialog>
          <span id="schedule-same" className="text-label text-secondary">
            {t(one !== null && !isChanged ? 'schedules.keep.same' : 'schedules.keep.noRelease')}
          </span>
          {isChanged && <Button onClick={undo}>{t(one === null ? 'schedules.clear' : isBehind ? 'schedules.takeNew' : 'schedules.undo')}</Button>}
        </div>
      </div>
      {one && setting && <GoAway {...forSending} setting={setting} title={nameOf(one.schedule)} isOwn={isOwn} more={MORE} onGoing={onGoing} onDone={() => {
        undo()
        refresh()
        if (isOwn && setting.file === null) onRemoved('schedules.said.removed')
        else onSaved('schedules.said.back', one.schedule.id)
      }} />}
    </div>
  )
}

/** What few people need stays folded, unless something is said in it or is wrong in it. */
function More({ title, isSet, isWrong, children }: { title: string; isSet: boolean; isWrong: boolean; children: ReactNode }) {
  const [isOpen, setOpen] = useState(isSet)
  return (
    <details open={isOpen || isWrong} onToggle={(event) => setOpen(event.currentTarget.open)} className="text-label">
      <summary className="inline-block min-h-7 cursor-pointer underline underline-offset-2 pointer-coarse:min-h-11 pointer-coarse:pt-2.5">{title}</summary>
      <div className="mt-3 space-y-4">{children}</div>
    </details>
  )
}
function MoreOfTimes({ isFolded, ...rest }: { isFolded: boolean; isSet: boolean; isWrong: boolean; children: ReactNode }) {
  const { t } = useTexts()
  return isFolded ? <More title={t('schedules.call.moreTimes')} {...rest} /> : rest.children
}

const MORE = { toFile: 'schedules.toFile.more', remove: 'schedules.remove.more', toPackage: 'schedules.toPackage.more' } as const satisfies Record<string, TextKey>

const asSentence = (message: string): string => `${/^[a-z]/.test(message) ? 'This ' : ''}${message}${/[.!?]$/.test(message) ? '' : '.'}`

/** What the person is about to keep, in the words of the list. */
function Summary({ draft, choices, lines, tryAgain, safe, setting }: { draft: ScheduleDraft; choices: Choices; lines: readonly string[]; /** What holds from now on. Null: nobody has said anything, and nobody does. */ tryAgain: ScheduleValue['tryAgain'] | null; safe: SafeAgain; setting: Setting }) {
  const texts = useTexts()
  const { t } = texts
  const place = choices.calendars.flatMap(({ regions, ...one }) => [one, ...regions.map((region) => ({ id: region.id, en: `${one.en}, ${region.en}`, de: `${one.de}, ${region.de}` }))]).find(({ id }) => id === draft.place)
  const tried = triesWords(texts, tryAgain, safe)
  const not = leaveOutWords(texts, { ...(draft.isHolidays && { holidays: draft.place, ...(place && { place }) }), ...(draft.isDays && { days: [...draft.days] }) })
  return (
    <>
      <p className="text-label wrap-anywhere">
        {[t('schedules.when.in', { when: whenWords(texts, lines) ?? lines.join('; '), city: cityOf(draft.timeZone) }), ...not].join(', ')}
      </p>
      {tried !== null && <p className="text-label wrap-anywhere">{t('schedules.keep.tries', { how: tried })}</p>}
      <ul className="list-disc space-y-1 ps-5 text-label">
        <li>{t('schedules.keep.more')}</li>
        {setting.second !== 'never' && <li>{t('changes.rule.second')}</li>}
      </ul>
    </>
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
