/**
 * When people of an area work (docs/agents/approvals.md#only-while-people-work): the hours of each day, the public holidays and the days on which the company is
 * closed. The time of an answer runs by it where an agent package says so. Administrators change it here where the part `settings` is on.
 */
import { type Weekday, WEEKDAYS } from '@nexgile/agent-spec/work-times'
import { useEffect, useRef, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { NoSettingsHere } from '../../new-parts/NoSettingsHere.tsx'
import type { ConsolePageProps } from '../../pages/index.ts'
import { SaveDraft, type SettingDraft, useSettingDraft, WhyNoForm } from '../../pages/SettingDraft.tsx'
import { LeaveOutFields } from '../../schedules/pages/LeaveOutFields.tsx'
import { cityOf } from '../../schedules/when.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import { Switch } from '../../ui/Switch.tsx'
import { dayIn } from '../../ui/time.ts'
import { draftOf, type DayDraft, isSameDraft, problemsOfDraft, valueOfDraft, weekOf, type WorkTimeDraft, type WorkTimeField } from '../draft.ts'
import { hoursInWords, linesOfWeek, nameOfDay } from '../words.ts'

type Known = Answer<'working_time.get'>
type Props = Pick<ConsolePageProps, 'area' | 'me'>
/** So many of the next holidays stand there: enough to see that it is the right place. */
const NEXT = 3

export function WorkingTime({ area, me }: Props) {
  const { t } = useTexts()
  const known = useAnswer('working_time.get', { params: { area: area.id } })
  const mayChange = area.roles.includes('administrator') && (area.features?.includes('settings') ?? false)
  return (
    <section aria-labelledby="working-time" className="mt-8 max-w-4xl">
      <h2 id="working-time" className="mb-2 text-label-lg font-semibold">
        {t('workTime.title')}
      </h2>
      <p className="mb-3 max-w-3xl text-secondary">{t('workTime.about')}</p>
      <div className="rounded-lg border bg-paper px-4 pt-3 pb-4">
        <KnownPart known={known} isSecond>
          {known.data && (mayChange ? <WorkTimeForm area={area} me={me} known={known.data} refresh={() => void known.refresh()} /> : (
            <>
              <Facts known={known.data} />
              <div className="mt-3 empty:hidden"><NoSettingsHere area={area} /></div>
            </>
          ))}
        </KnownPart>
      </div>
    </section>
  )
}

function Facts({ known: { week, isUsual, holidays, closed, next, timeZone } }: { known: Known }) {
  const texts = useTexts()
  const { t, language } = texts
  return (
    <>
      {isUsual && <p className="mb-3 max-w-prose text-label text-secondary">{t('workTime.nobody')}</p>}
      <dl className="space-y-1 text-label">
        {linesOfWeek(texts, week).map(({ days, hours }) => (
          <div key={days} className="flex flex-wrap items-baseline gap-x-4">
            <dt className="min-w-52">{days}</dt>
            <dd className="font-medium">{hours}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-label text-secondary">{t('workTime.zone', { zone: cityOf(timeZone) })}</p>
      {holidays && (
        <p className="mt-2 text-label">
          {t('workTime.holidays', { place: holidays[language] })}{next.length > 0 && ` ${t('workTime.holidays.next', { days: next.slice(0, NEXT).map((one) => t('workTime.holidays.one', { day: dayIn(language, one.day), name: one[language] })).join('; ') })}`}
        </p>
      )}
      {closed.length > 0 && <p className="mt-2 text-label">{t('workTime.closed', { days: closed.map((day) => dayIn(language, day)).join('; ') })}</p>}
    </>
  )
}

function WorkTimeForm({ area, me, known, refresh }: Props & { known: Known; refresh(): void }) {
  const { form, isLocked, error } = useSettingDraft<WorkTimeDraft>({ area: area.id, me: me.id, name: 'workingTime', read: draftOf, isSame: isSameDraft, refresh })
  if (form) return <Fields form={form} known={known} />
  return (
    <>
      <Facts known={known} />
      <WhyNoForm isLocked={isLocked} error={error} />
    </>
  )
}

function Fields({ form, known }: { form: SettingDraft<WorkTimeDraft>; known: Known }) {
  const { t } = useTexts()
  /** How often somebody wanted to save what cannot be saved. What is wrong stands there from the first time on. */
  const [tries, setTries] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (tries > 0) box.current?.querySelector<HTMLElement>('[aria-invalid=true]')?.focus()
  }, [tries])
  const draft = form.draft ?? form.now
  const change = (part: Partial<WorkTimeDraft>): void => form.change({ ...draft, ...part })
  const problems = problemsOfDraft(draft)
  const wrong = (field: WorkTimeField): string | null => (tries > 0 && problems.has(field) ? t(problems.get(field)!) : null)
  return (
    <div ref={box}>
      <label className="flex min-h-8 items-center gap-3 text-label font-medium pointer-coarse:min-h-11">
        <Switch isOn={draft.isSaid} onTurn={(isSaid) => change({ isSaid })} />
        <span className="min-w-0">{t('workTime.say')}</span>
      </label>
      <p className="mt-1 max-w-prose text-label text-secondary">{t(draft.isSaid ? 'workTime.say.then' : 'workTime.nobody')}</p>
      {draft.isSaid && (
        <>
          <fieldset className="mt-4 min-w-0">
            <legend className="mb-1 text-label font-medium">{t('workTime.week')}</legend>
            <p className="mb-2 text-label text-secondary">{t('workTime.zone', { zone: cityOf(known.timeZone) })}</p>
            <ul className="space-y-1">
              {WEEKDAYS.map((day) => (
                <DayRow key={day} day={day} is={draft.week[day]} error={wrong(day) ?? (day === 'mon' ? wrong('week') : null)} set={(part) => change({ week: { ...draft.week, [day]: { ...draft.week[day], ...part } } })} />
              ))}
            </ul>
          </fieldset>
          <div className="mt-4 space-y-2">
            <LeaveOutFields
              draft={draft} calendars={known.calendars} timeZone={known.timeZone} error={wrong('leaveOut')} daysError={wrong('days')} set={(_field, part) => change(part)}
              words={{ holidays: 'workTime.holidays.free', ownDays: 'workTime.closed.free', day: 'workTime.closed.day' }}
            />
            {!draft.isHolidays || draft.place !== known.holidays?.place || known.next.length === 0 ? null : <NextHolidays known={known} />}
          </div>
        </>
      )}
      <SaveDraft
        form={form} title={t('workTime.save.title')} valueWith={valueOfDraft} needsSecond={false} words={{ then: t('workTime.save.then'), saved: t('workTime.saved') }}
        onWrong={problems.size > 0 ? () => setTries(tries + 1) : undefined} onDone={() => setTries(0)}
      >
        <Changes was={form.now} is={draft} known={known} />
      </SaveDraft>
    </div>
  )
}

/** So that whoever has chosen a place sees that it is the right one. */
function NextHolidays({ known: { next } }: { known: Known }) {
  const { t, language } = useTexts()
  return <p className="text-label text-secondary sm:ps-12">{t('workTime.holidays.next', { days: next.slice(0, NEXT).map((one) => t('workTime.holidays.one', { day: dayIn(language, one.day), name: one[language] })).join('; ') })}</p>
}

function DayRow({ day, is: { isOn, from, until }, error, set }: { day: Weekday; is: DayDraft; error: string | null; set(part: Partial<DayDraft>): void }) {
  const texts = useTexts()
  const { t } = texts
  const name = nameOfDay(texts, day)
  const isNight = from !== '' && until !== '' && until !== '00:00' && until < from
  const time = (label: string, value: string, take: (value: string) => void) => (
    <input
      type="time" value={value} aria-label={label} aria-invalid={error !== null} aria-describedby={error ? `hours-${day}` : undefined} onChange={(event) => take(event.target.value)}
      className="min-h-9 min-w-0 rounded-lg border border-control bg-paper px-2 py-1 text-label-sm pointer-coarse:min-h-11"
    />
  )
  return (
    <li data-field={day}>
      <div className="flex min-h-10 flex-wrap items-center gap-x-4 gap-y-1 text-label pointer-coarse:min-h-12">
        <label className="flex min-w-40 items-center gap-3">
          <Switch isOn={isOn} onTurn={(on) => set({ isOn: on })} />
          <span>{name}</span>
        </label>
        {isOn ? (
          <div className="flex flex-wrap items-center gap-2">
            {time(t('workTime.from', { day: name }), from, (value) => set({ from: value }))}
            <span aria-hidden>–</span>
            {time(t('workTime.until', { day: name }), until, (value) => set({ until: value }))}
            {isNight && <span className="text-secondary">{t('workTime.nextDay')}</span>}
          </div>
        ) : (
          <span className="text-secondary">{t('workTime.free')}</span>
        )}
      </div>
      {error && (
        <p id={`hours-${day}`} className="text-label font-medium text-destructive">
          {error}
        </p>
      )}
    </li>
  )
}

/** What will be different, in words. */
function Changes({ was, is, known: { calendars } }: { was: WorkTimeDraft; is: WorkTimeDraft; known: Known }) {
  const texts = useTexts()
  const { t, language } = texts
  const line = (name: string, before: string, now: string) => (before === now ? [] : [t('workTime.change', { name, before, now })])
  const hours = (draft: WorkTimeDraft, day: Weekday): string => {
    const written = weekOf(draft)[day]
    return written === undefined ? t('workTime.free') : hoursInWords(texts, written)
  }
  const placeOf = ({ isHolidays, place }: WorkTimeDraft): string => {
    if (!isHolidays || place === '') return t('workTime.change.none')
    for (const { id, regions, ...names } of calendars) {
      if (id === place) return names[language]
      const region = regions.find((one) => one.id === place)
      if (region) return t('schedules.form.place.region', { country: names[language], region: region[language] })
    }
    return place
  }
  const closed = ({ isDays, days }: WorkTimeDraft): string => (isDays && days.length > 0 ? days.map((day) => dayIn(language, day)).join('; ') : t('workTime.change.none'))
  const lines = !is.isSaid ? [t('workTime.nobody')] : [
    ...(was.isSaid ? [] : [t('workTime.say.then')]),
    ...WEEKDAYS.flatMap((day) => line(nameOfDay(texts, day), hours(was, day), hours(is, day))),
    ...line(t('workTime.change.holidays'), placeOf(was), placeOf(is)),
    ...line(t('workTime.change.closed'), closed(was), closed(is)),
  ]
  return (
    <ul className="ms-4 list-disc space-y-1 text-label">
      {lines.map((text) => (
        <li key={text} className="break-words">
          {text}
        </li>
      ))}
    </ul>
  )
}
