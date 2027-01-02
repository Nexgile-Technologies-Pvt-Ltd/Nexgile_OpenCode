/**
 * "Watch this number" (USE-6): when its value is not good, when it is looked at, and what happens then. The three lines say what is chosen, and open what can be chosen. A try asks the sources
 * once and tells nobody.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { LoaderCircle } from 'lucide-react'
import { NUMBER_WATCH_IS, NUMBER_WATCH_LIMITS, type NumberWatch, type NumberWatchTried } from '@nexgile/platform-client'
import { notesInWords } from '@nexgile/shared/databases/answer-notes'
import { isPercent, unitBeside } from '@nexgile/shared/databases/answer-words'
import { numberKeys } from '@nexgile/ui/number-keys'
import { DaysChoice } from '../../cloud/data/DaysChoice'
import { useStep } from '../../cloud/use-step'
import { activeLanguage, formatNumber, timeZones, zoneName } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useMapText } from '../../studio/ontology/map-text'
import { bodyOf, changesOf, DAYS, draftOf, EVERY, mayBeTwice, mergedWith, startsOf, tryOf, wrongIn, type Draft, type Every, type Wrong } from './draft'
import { keepWatch, keptWatch, type KeptWatch } from './kept'
import { Part, SELECT, Tick, type PartName } from './parts'
import { Tells } from './Tells'
import type { WatchPlace } from './WatchRow'
import { daysWords, messageWords, overDays, overWords, roomName, thenWords, triedWords, watchProblem, whenWords } from './words'

export interface WatchedNumber { id: string; title: string; unit: string | null; noDays: string | null; hasRows: boolean }
const PART_OF: Readonly<Record<Wrong, PartName | null>> = { limit: null, limitMany: null, percent: null, least: 'over', weekDays: 'look', time: 'look', nobody: 'then', quiet: 'then' }
const MONTH_DAYS = Array.from({ length: 28 }, (_, at) => at + 1)
const MINUTES = Array.from({ length: 12 }, (_, at) => at * 5)
const twoDigits = (n: number): string => String(n).padStart(2, '0')

/** The watch is there, and one of its tasks could not be told to wait for it. */
class TaskRefused extends Error {
  constructor(readonly of: unknown, readonly task: string) { super('task refused') }
}

export function WatchForm({ place, number, before, onSaved, onOld, onCancel }: {
  place: WatchPlace
  number: WatchedNumber
  /** Null: a new one. */
  before: NumberWatch | null
  onSaved(watch: NumberWatch): void
  /** Somebody changed it in another window: what is typed stays, and the next press is about the one of now. */
  onOld(isGone: boolean): void
  /** Null: nothing is there to go back to. */
  onCancel: (() => void) | null
}) {
  const t = useMapText()
  const { orgId, client } = place
  const id = useId()
  const form = useRef<HTMLFormElement>(null)
  const keptAt = before?.id ?? number.id
  const [begun] = useState<KeptWatch>(() => keptWatch(orgId, keptAt, before?.version ?? 0) ?? { id: before?.id ?? crypto.randomUUID(), version: before?.version ?? 0, draft: draftOf(before, { noDays: number.noDays !== null }) })
  const watchId = begun.id
  const [draft, setDraft] = useState<Draft>(begun.draft)
  /** What the platform has of it. */
  const saved = useRef<NumberWatch | null>(before)
  /** The one that the fields began with. */
  const first = useRef(before)
  /** What others changed in it stands in the fields too, except where somebody typed here. */
  const take = useCallback((now: NumberWatch) => {
    if (!first.current) return
    const [was, is] = [first.current, now].map((one) => draftOf(one, { noDays: false }))
    first.current = now
    if (now.version > (saved.current?.version ?? 0)) saved.current = now
    setDraft((last) => { const next = mergedWith(last, was!, is!); keepWatch(orgId, keptAt, { id: now.id, version: now.version, draft: next }); return next })
  }, [orgId, keptAt])
  // a list that was asked for before the last press comes with an older one: that is not taken
  useEffect(() => { if (before && before.version > (first.current?.version ?? Infinity)) take(before) }, [before, take])
  const [open, setOpen] = useState<PartName | null>(null)
  const [wrong, setWrong] = useState<{ what: Wrong } | null>(null)
  const [tried, setTried] = useState<{ of: string; answer: NumberWatchTried } | null>(null)
  const saving = useStep()
  const trying = useStep()
  const change = (more: Partial<Draft>) => { const next = { ...draft, ...more }; keepWatch(orgId, keptAt, { id: watchId, version: first.current?.version ?? 0, draft: next }); setDraft(next); setWrong(null); saving.clear() }
  const leave = onCancel && (() => { keepWatch(orgId, keptAt, null); onCancel() })
  useEffect(() => { if (wrong) form.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-wrong] input')?.focus() }, [wrong])

  const fail = (what: Wrong) => { setOpen((last) => PART_OF[what] ?? last); setWrong({ what }) }
  const asked = tryOf(number.id, draft)
  const key = JSON.stringify(asked)
  const tryIt = () => {
    if (asked === null) return fail(wrongIn({ ...draft, me: true, quietDays: '1' })!)
    trying.run(async () => { setTried(null); setTried({ of: key, answer: await client.call('companyMapWatched.try', { params: { orgId }, body: asked }) }) })
  }
  const save = (event: FormEvent) => {
    event.preventDefault()
    const what = wrongIn(draft)
    if (what !== null) return fail(what)
    saving.run(async () => {
      try {
        const watch = await put()
        keepWatch(orgId, keptAt, null)
        onSaved(watch)
      } catch (error) {
        const { isOld, gone } = watchProblem(error)
        // the one of now has a lower number when the platform came back from a backup, so it is asked for and not awaited
        if (isOld && !gone && first.current) await client.call('companyMapWatched.one', { params: { orgId, watchId } }).then(({ watch }) => { saved.current = watch; take(watch) }, () => undefined)
        if (isOld) onOld(gone === true)
        throw error
      }
    })
  }
  const put = async (): Promise<NumberWatch> => {
    const params = { orgId, watchId }
    const read = async () => (saved.current = (await client.call('companyMapWatched.one', { params })).watch)
    const was = saved.current
    // a start of before that is not wanted any more: a watch for oneself alone goes on only without it
    if (was) for (const { workspaceId, taskId, triggerId } of startsOf(was, draft).remove) await client.call('tasks.triggers.remove', { params: { orgId, workspaceId, taskId, triggerId } }).catch(async (error: unknown) => { await read(); throw error })
    if (!was) saved.current = (await client.call('companyMapWatched.add', { params: { orgId }, body: { id: watchId, numberId: number.id, ...bodyOf(draft) } })).watch
    else {
      const isAlone = was.paused === 'own_rows' && draft.people.length + draft.rooms.length + draft.tasks.length === 0
      const more = { ...changesOf(was, draft), ...(isAlone && { isPaused: false }) }
      if (Object.keys(more).length > 0) saved.current = (await client.call('companyMapWatched.change', { params, body: { ...more, expectedVersion: was.version } })).watch
    }
    // what was added before a line broke is there already
    const { add, remove } = startsOf(was ? await read() : saved.current, draft)
    for (const { workspaceId, taskId, name } of add) {
      await client.call('tasks.triggers.add', { params: { orgId, workspaceId, taskId }, body: { trigger: { type: 'number_watched', watchId } } }).catch(async (error: unknown) => { await read().catch(() => null); throw new TaskRefused(error, name) })
    }
    return add.length + remove.length > 0 ? await read() : saved.current!
  }

  const { is } = draft
  const isHourly = draft.every === 'hour'
  const wrongIs = (...what: Wrong[]): boolean => wrong !== null && what.includes(wrong.what)
  const sayWrong = (...what: Wrong[]): ReactNode => wrongIs(...what) && <p id={`${id}-wrong`} role="alert" className="text-label-sm text-destructive" data-watch-wrong={wrong!.what}>{t(`companyMap.watched.wrong.${wrong!.what}`, { days: formatNumber(NUMBER_WATCH_LIMITS.quietDays), percent: formatNumber(NUMBER_WATCH_LIMITS.percent), rows: formatNumber(NUMBER_WATCH_LIMITS.leastRows) })}</p>
  const invalid = (...what: Wrong[]) => (wrongIs(...what) ? { 'aria-invalid': true, 'aria-describedby': `${id}-wrong` } as const : {})
  const least = Number(draft.least)
  const quiet = Number(draft.quietDays)
  const when = draft.every === 'hour' ? { each: 'hour' as const } : draft.every === 'month' ? { monthDay: draft.monthDay } : { days: draft.every === 'day' ? [1, 2, 3, 4, 5, 6, 7] : draft.weekDays }
  const [rooms, setRooms] = useState<ReadonlyMap<string, string>>(() => new Map((before?.rooms ?? []).map((room) => [room.id, roomName(t, room)])))
  const busy = saving.busy
  const part = (name: PartName) => ({ name, label: t(`companyMap.watched.part.${name}`), isOpen: open === name, onToggle: () => setOpen((last) => (last === name ? null : name)) })
  const answer = tried !== null && tried.of === key ? tried.answer : null
  return (
    <form ref={form} noValidate onSubmit={save} className="flex min-w-0 flex-col gap-2.5" data-watch-form={before ? 'change' : 'new'}>
      <div role="group" aria-label={t('companyMap.watched.when')} className="flex min-w-0 flex-wrap items-center gap-2">
        <span dir="auto" className="min-w-0 text-label font-medium wrap-anywhere">{number.title}</span>
        <select aria-label={t('companyMap.watched.isLabel')} value={is} disabled={busy} onChange={({ target }) => change({ is: target.value as Draft['is'] })} className={SELECT} data-watch-is="">
          {NUMBER_WATCH_IS.map((one) => <option key={one} value={one}>{t(`companyMap.watched.is.${one}`)}</option>)}
        </select>
        {is !== 'no_value' && (
          <span className="flex items-center gap-1.5">
            <input
              type="text" {...numberKeys({ least: is === 'changes' ? 0 : null })} autoComplete="off" dir="ltr" aria-label={t(is === 'changes' ? 'companyMap.watched.percentLabel' : 'companyMap.watched.limitLabel')} value={is === 'changes' ? draft.percent : draft.limit} disabled={busy} maxLength={40}
              onChange={({ target }) => change(is === 'changes' ? { percent: target.value } : { limit: target.value })} className={`${SELECT} w-28`} data-watch-limit="" {...invalid('limit', 'limitMany', 'percent')}
            />
            <span dir="auto" className="text-label text-secondary">{is === 'changes' || isPercent(number.unit) ? '%' : (unitBeside(number.unit, activeLanguage()) ?? number.unit)}</span>
          </span>
        )}
      </div>
      {sayWrong('limit', 'limitMany', 'percent')}
      <Part {...part('over')} says={overWords(t, { days: draft.days, leastRows: draft.hasLeast && number.hasRows && least > 0 ? least : null, twice: draft.twice && mayBeTwice(draft), when })}>
        {number.noDays === null ? (
          <label className="flex min-w-0 flex-wrap items-center gap-2 text-label">{t('companyMap.watched.daysLabel')}
            <select value={draft.days ?? 'all'} disabled={busy} onChange={({ target }) => change({ days: target.value === 'all' ? null : Number(target.value) })} className={SELECT} data-watch-days="">
              {[...new Set([...DAYS, ...(draft.days === null ? [] : [draft.days])])].sort((a, b) => a - b).map((days) => <option key={days} value={days}>{daysWords(t, days, isHourly)}</option>)}
              <option value="all">{t('companyMap.watched.days.all')}</option>
            </select>
          </label>
        ) : <p className="text-label-sm text-secondary wrap-anywhere" data-watch-no-days="">{t('companyMap.watched.noDays')}</p>}
        {mayBeTwice(draft) && <Tick name="twice" checked={draft.twice} disabled={busy} onChange={(twice) => change({ twice })} hint={t('companyMap.watched.twiceAbout')}>{t('companyMap.watched.twice')}</Tick>}
        {number.hasRows && (
          <div className="flex min-w-0 flex-col gap-1.5">
            <Tick name="least" checked={draft.hasLeast} disabled={busy} onChange={(hasLeast) => change({ hasLeast })} hint={t('companyMap.watched.leastAbout')}>{t('companyMap.watched.least')}</Tick>
            {draft.hasLeast && (
              <label className="ms-6 flex items-center gap-2 text-label">
                <input type="text" inputMode="numeric" autoComplete="off" dir="ltr" value={draft.least} disabled={busy} maxLength={9} onChange={({ target }) => change({ least: target.value })} className={`${SELECT} w-24`} data-watch-least="" {...invalid('least')} />{t('companyMap.watched.rows')}
              </label>
            )}
            {sayWrong('least')}
          </div>
        )}
      </Part>
      <Part {...part('look')} says={whenWords(t, { when, time: draft.time, timeZone: draft.timeZone })}>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <select aria-label={t('companyMap.watched.everyLabel')} value={draft.every} disabled={busy} onChange={({ target }) => change({ every: target.value as Every })} className={SELECT} data-watch-every="">
            {EVERY.map((every) => <option key={every} value={every}>{t(`companyMap.watched.every.${every}`)}</option>)}
          </select>
          {draft.every === 'month' && (
            <select aria-label={t('web.data.clock.monthDay')} value={draft.monthDay} disabled={busy} onChange={({ target }) => change({ monthDay: Number(target.value) })} className={SELECT} data-watch-month-day="">{MONTH_DAYS.map((day) => <option key={day} value={day}>{formatNumber(day)}</option>)}</select>
          )}
          {isHourly ? (
            <label className="flex items-center gap-2 text-label">{t('companyMap.watched.minute')}
              <select value={Number(draft.time.slice(3))} disabled={busy} onChange={({ target }) => change({ time: `${draft.time.slice(0, 2)}:${twoDigits(Number(target.value))}` })} className={SELECT} data-watch-minute="">
                {[...new Set([...MINUTES, Number(draft.time.slice(3))])].sort((a, b) => a - b).map((minute) => <option key={minute} value={minute}>{twoDigits(minute)}</option>)}
              </select>
            </label>
          ) : <input type="time" aria-label={t('web.data.clock.time')} required value={draft.time} disabled={busy} onChange={({ target }) => change({ time: target.value.slice(0, 5) })} className={SELECT} data-watch-time="" {...invalid('time')} />}
        </div>
        {draft.every === 'week' && <div data-wrong={wrongIs('weekDays') ? '' : undefined}><DaysChoice days={draft.weekDays} label={t('web.data.clock.days')} disabled={busy} onChange={(weekDays) => change({ weekDays })} /></div>}
        {sayWrong('weekDays', 'time')}
        <label className="flex min-w-0 flex-wrap items-center gap-2 text-label">{t('web.data.clock.zone')}<ZoneChoice value={draft.timeZone} disabled={busy} onChange={(timeZone) => change({ timeZone })} /></label>
        <p className="text-label-sm text-secondary">{t(isHourly ? 'companyMap.watched.lookAboutHour' : 'companyMap.watched.lookAbout')}</p>
      </Part>
      <Part {...part('then')} says={thenWords(t, { me: draft.me, people: draft.people.map(({ name }) => name), rooms: draft.rooms.map((room) => rooms.get(room) ?? t('web.data.clock.to.noName')), tasks: draft.tasks.map(({ name }) => name), quietDays: quiet > 0 ? quiet : 1 })}>
        <Tells place={place} numberId={number.id} draft={draft} disabled={busy} onChange={change} known={rooms} onRooms={setRooms} isWrong={wrongIs('nobody')} />
        {sayWrong('nobody')}
        <label className="flex min-w-0 flex-wrap items-center gap-2 text-label">{t('companyMap.watched.quiet')}
          <input type="text" inputMode="numeric" autoComplete="off" dir="ltr" value={draft.quietDays} disabled={busy} maxLength={4} onChange={({ target }) => change({ quietDays: target.value })} className={`${SELECT} w-16`} data-watch-quiet="" {...invalid('quiet')} />
          {t('companyMap.watched.quietDays', { count: quiet > 0 ? quiet : 1 })}
        </label>
        {sayWrong('quiet')}
      </Part>
      <div role="status" data-press-result="" className="empty:sr-only">
        {trying.busy && <p className="flex items-center gap-2 text-label-sm text-secondary" data-watch-trying=""><LoaderCircle aria-hidden="true" className="size-4 shrink-0 text-accent motion-safe:animate-spin" />{t('companyMap.watched.tried.asks')}</p>}
        {answer && !trying.busy && <Tried answer={answer} rule={bodyOf({ ...draft, quietDays: '1' }).rule} />}
      </div>
      {trying.error !== null && <div data-watch-refused="try"><RequestError problem={watchProblem(trying.error)} /></div>}
      {saving.error !== null && (
        <div className="flex min-w-0 flex-col gap-1" data-watch-refused="save">
          {saving.error instanceof TaskRefused && <p className="text-label-sm text-destructive" data-watch-task-refused="">{t('companyMap.watched.refused.task', { task: saving.error.task })}</p>}
          <RequestError problem={saving.error instanceof TaskRefused ? taskProblem(saving.error.of) : watchProblem(saving.error)} />
        </div>
      )}
      <div className="flex min-w-0 flex-wrap items-center gap-2 [&>button]:max-sm:min-h-11">
        <SecondaryButton disabled={busy || trying.busy} onClick={tryIt} data-watch-try="">{t('companyMap.watched.try')}</SecondaryButton>
        <span className="ms-auto flex flex-wrap gap-2 [&>button]:max-sm:min-h-11">
          {leave && <SecondaryButton disabled={busy} onClick={leave} data-watch-cancel="">{t('cloud.common.cancel')}</SecondaryButton>}
          <PrimaryButton type="submit" disabled={busy} data-watch-save="">{t(busy ? 'companyMap.watched.saving' : before ? 'companyMap.watched.save' : 'companyMap.watched.watch')}</PrimaryButton>
        </span>
      </div>
      <p className="text-label-sm text-secondary">{t('companyMap.watched.rights')}</p>
    </form>
  )
}

/** A start that was refused says so in the words of every other one: here only the ones that can be met. */
const taskProblem = (error: unknown) => { const problem = watchProblem(error); return problem.key.startsWith('companyMap.watched.refused.') ? { ...problem, key: 'companyMap.watched.refused.taskAgain' } : problem }

function Tried({ answer, rule }: { answer: NumberWatchTried; rule: NumberWatch['rule'] }) {
  const t = useMapText()
  const { value, would } = triedWords(t, answer, rule)
  const days = overDays(t, answer)
  const { no, sources, notes, rows } = answer
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-md border border-border bg-sunken px-3 py-2 text-label-sm" data-watch-tried={no ? 'no' : answer.holds === null ? 'unknown' : answer.holds ? 'told' : 'fine'}>
      <p className="wrap-anywhere"><span dir="auto" className={no ? '' : 'text-label font-semibold tabular-nums'} data-watch-value="">{value}</span>{!no && days && <span className="text-secondary"> {t('companyMap.watched.tried.over', { days })}</span>}</p>
      {would && <p className="font-medium wrap-anywhere" data-watch-would="">{would}</p>}
      {no && <p dir="auto" className="text-secondary wrap-anywhere" data-watch-why="">{messageWords(t, no.message)}</p>}
      {(sources.length > 0 || rows !== null) && <p className="text-secondary wrap-anywhere">{[...(sources.length > 0 ? [t('companyMap.watched.tried.sources', { sources: sources.join(', ') })] : []), ...(rows !== null ? [t('companyMap.watched.tried.rows', { count: rows, number: formatNumber(rows) })] : [])].join(' ')}</p>}
      {notesInWords(notes, activeLanguage(), (key, values) => t(key, values)).map((note) => <p key={note} dir="auto" className="text-secondary wrap-anywhere">{note}</p>)}
      <p className="text-secondary">{t('companyMap.watched.tried.nobody')}</p>
    </div>
  )
}

function ZoneChoice({ value, disabled, onChange }: { value: string; disabled: boolean; onChange(zone: string): void }) {
  const zones = useMemo(() => timeZones(value), [value])
  return <select value={value} disabled={disabled} onChange={({ target }) => onChange(target.value)} className={SELECT} data-watch-zone="">{zones.map((zone) => <option key={zone} value={zone}>{zoneName(zone)}</option>)}</select>
}
