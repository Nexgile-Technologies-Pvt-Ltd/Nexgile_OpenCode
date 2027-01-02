/**
 * Not at night (docs/agents/night-rest.md): from when until when agents of the area may write to telephones and call them. What is ready at another hour waits.
 * Administrators change it here where the part `settings` is on, and let single actions out of it, such as the code for a sign-in.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { NoSettingsHere } from '../../new-parts/NoSettingsHere.tsx'
import type { ConsolePageProps } from '../../pages/index.ts'
import { SaveDraft, type SettingDraft, useSettingDraft, WhyNoForm } from '../../pages/SettingDraft.tsx'
import { areaPath } from '../../state/address.ts'
import { addressOf } from '../../runs/filter.ts'
import { useAnswer, useNow, useTexts } from '../../state/console.tsx'
import { Check } from '../../ui/Check.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Choices, Field } from '../../ui/PageField.tsx'
import { Switch } from '../../ui/Switch.tsx'
import { cityOf, momentIn } from '../../ui/time.ts'
import { type Action, draftOf, FREE_DAYS, isNamed, isSameDraft, nameOf, type NightRestDraft, type NightRestField, type NightRestNow, problemsOfDraft, valueOfDraft, withAction } from '../draft.ts'
import { daysInWords, nameOfDay, titleOf } from '../words.ts'

type Props = Pick<ConsolePageProps, 'area' | 'me'>

export function NightRest({ area, me }: Props) {
  const { t } = useTexts()
  const known = useAnswer('night_rest.get', { params: { area: area.id } })
  const mayChange = area.roles.includes('administrator') && (area.features?.includes('settings') ?? false)
  return (
    <section aria-labelledby="night-rest" className="mt-8 max-w-4xl">
      <h2 id="night-rest" className="mb-2 text-label-lg font-semibold">
        {t('nightRest.title')}
      </h2>
      <p className="mb-3 max-w-3xl text-secondary">{t('nightRest.about')}</p>
      <div className="rounded-lg border bg-paper px-4 pt-3 pb-4">
        <KnownPart known={known} isSecond>
          {known.data && (
            <>
              {mayChange ? <Form area={area} me={me} known={known.data} refresh={() => void known.refresh()} /> : (
                <>
                  <Facts known={known.data} />
                  <div className="mt-3 empty:hidden"><NoSettingsHere area={area} /></div>
                </>
              )}
              <Waiting area={area.id} known={known.data} />
            </>
          )}
        </KnownPart>
      </div>
    </section>
  )
}

/** So that nobody wonders where the messages of this evening are. */
function Waiting({ area, known: { waiting } }: { area: string; known: NightRestNow }) {
  const { t, language } = useTexts()
  if (waiting.count === 0 || waiting.next === null) return null
  return (
    <p className="mt-4 border-t border-subtle pt-3 text-label">
      {t('nightRest.waiting', { count: waiting.count, next: momentIn(language, Date.parse(waiting.next)) })}{' '}
      <Link to={areaPath(area, 'runs') + addressOf({ state: 'waiting' })} className="underline underline-offset-2">
        {t('nightRest.waiting.look')}
      </Link>
    </p>
  )
}

function Facts({ known: { hours, freeDays, emails, always, numbers, actions } }: { known: NightRestNow }) {
  const texts = useTexts()
  const { t } = texts
  if (hours === null) return <p className="max-w-prose text-label">{t('nightRest.nobody')}</p>
  const [from = '', until = ''] = hours.split('-')
  return (
    <div className="max-w-prose space-y-2 text-label">
      <p className="font-medium">{t('nightRest.says', { from, until })}</p>
      <p>{freeDays.length === 0 ? t('nightRest.says.everyDay') : t('nightRest.says.days', { days: daysInWords(texts, freeDays) })}</p>
      <p>{t(emails ? 'nightRest.says.emails' : 'nightRest.says.noEmails')}</p>
      {always.length > 0 && <p className="break-words">{t('nightRest.says.always', { names: always.map((name) => titleOf(texts, name, actions)).join('; ') })}</p>}
      {numbers > 0 && <p>{t('nightRest.says.numbers', { count: numbers })}</p>}
    </div>
  )
}

function Form({ area, me, known, refresh }: Props & { known: NightRestNow; refresh(): void }) {
  const { form, isLocked, error } = useSettingDraft<NightRestDraft>({ area: area.id, me: me.id, name: 'nightRest', read: draftOf, isSame: isSameDraft, refresh })
  if (form) return <Fields form={form} known={known} />
  return (
    <>
      <Facts known={known} />
      <WhyNoForm isLocked={isLocked} error={error} />
    </>
  )
}

function Fields({ form, known }: { form: SettingDraft<NightRestDraft>; known: NightRestNow }) {
  const texts = useTexts()
  const { t, language } = texts
  /** How often somebody wanted to save what cannot be saved. What is wrong stands there from the first time on. */
  const [tries, setTries] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (tries > 0) box.current?.querySelector<HTMLElement>('[aria-invalid=true]:not(fieldset), fieldset[aria-invalid=true] input')?.focus()
  }, [tries])
  const draft = form.draft ?? form.now
  const change = (part: Partial<NightRestDraft>): void => form.change({ ...draft, ...part })
  const problems = problemsOfDraft(draft)
  const wrong = (field: NightRestField): string | null => {
    const problem = tries > 0 ? problems.get(field) : undefined
    return problem ? t(problem.text, { line: visible(problem.line ?? '') }) : null
  }
  const hoursWrong = wrong('hours')
  const id = useId()
  const time = (label: string, value: string, take: (value: string) => void) => (
    <input
      type="time" value={value} aria-label={label} aria-invalid={hoursWrong !== null} aria-describedby={hoursWrong ? `${id}-hours` : undefined} onChange={(event) => take(event.target.value)}
      className="min-h-9 min-w-0 rounded-lg border border-control bg-paper px-2 py-1 text-label-sm pointer-coarse:min-h-11"
    />
  )
  return (
    <div ref={box}>
      <label className="flex min-h-8 items-center gap-3 text-label font-medium pointer-coarse:min-h-11">
        <Switch isOn={draft.isSaid} onTurn={(isSaid) => change({ isSaid })} />
        <span className="min-w-0">{t('nightRest.say')}</span>
      </label>
      <p className="mt-1 max-w-prose text-label text-secondary">{t(draft.isSaid ? 'nightRest.say.then' : 'nightRest.nobody')}</p>
      {draft.isSaid && (
        <div className="mt-4 space-y-5">
          <div>
            <p className="mb-1 text-label font-medium">{t('nightRest.hours')}</p>
            <p className="mb-2 max-w-prose text-label text-secondary">{t('nightRest.hours.clock', { zone: cityOf(known.timeZone) })}</p>
            <div className="flex flex-wrap items-center gap-2">
              {time(t('nightRest.from'), draft.from, (from) => change({ from }))}
              <span aria-hidden>–</span>
              {time(t('nightRest.until'), draft.until, (until) => change({ until }))}
            </div>
            {hoursWrong && <p id={`${id}-hours`} className="mt-1 text-label font-medium text-destructive">{hoursWrong}</p>}
          </div>
          <Choices field="freeDays" label={t('nightRest.days')} hint={known.holidays ? t('nightRest.days.hint.place', { place: known.holidays[language] }) : t('nightRest.days.hint')} error={wrong('freeDays')}>
            <div className="flex flex-wrap gap-x-5 gap-y-1">
              {FREE_DAYS.map((day) => (
                <Check key={day} label={nameOfDay(texts, day)} isOn={draft.freeDays.includes(day)} set={(isOn) => change({ freeDays: isOn ? [...draft.freeDays, day] : draft.freeDays.filter((one) => one !== day) })} />
              ))}
            </div>
          </Choices>
          <div>
            <label className="flex min-h-8 items-center gap-3 text-label pointer-coarse:min-h-11">
              <Switch isOn={draft.isEmails} onTurn={(isEmails) => change({ isEmails })} />
              <span className="min-w-0">{t('nightRest.emails')}</span>
            </label>
            <p className="mt-1 max-w-prose text-label text-secondary">{t('nightRest.emails.hint')}</p>
          </div>
          <Always draft={draft} change={change} actions={known.actions} />
          <Field field="numbers" label={t('nightRest.numbers')} hint={t('nightRest.numbers.hint')} error={wrong('numbers')}>
            {(shared) => <textarea {...shared} rows={2} value={draft.numbers} autoComplete="off" spellCheck={false} placeholder="+49 170 1234567" onChange={(event) => change({ numbers: event.target.value })} />}
          </Field>
        </div>
      )}
      <SaveDraft
        form={form} title={t('nightRest.save.title')} valueWith={valueOfDraft} needsSecond={false} words={{ then: t('nightRest.save.then'), saved: t('nightRest.saved') }}
        onWrong={problems.size > 0 ? () => setTries(tries + 1) : undefined} onDone={() => setTries(0)}
      >
        <Changes was={form.now} is={draft} actions={known.actions} />
      </SaveDraft>
    </div>
  )
}

/** What may go out at any hour: a list of what the packages of the area can send, so that nobody has to know how an action is called. */
function Always({ draft, change, actions }: { draft: NightRestDraft; change(part: Partial<NightRestDraft>): void; actions: readonly Action[] }) {
  const texts = useTexts()
  const { t } = texts
  const isNow = (action: Action): boolean => isNamed(draft.counts, action) || (action.reaches !== null && (action.reaches !== 'email' || draft.isEmails))
  const id = useId()
  const shown = actions.filter(isNow)
  // a package that was taken away comes back with the next version, and whoever wonders can take its name out
  const gone = draft.always.filter((name) => !actions.some((one) => nameOf(one) === name || one.package === name))
  const others = actions.filter((one) => one.reaches === null && !isNamed(draft.counts, one))
  return (
    <div className="space-y-3">
      <Choices field="always" label={t('nightRest.always')} hint={t(shown.length === 0 ? 'nightRest.always.nothing' : 'nightRest.always.hint')} error={null}>
        <ul className="space-y-1">
          {shown.map((action, index) => (
            <li key={nameOf(action)} className="flex flex-wrap items-center gap-x-3">
              <div id={`${id}-${index}`}><Check label={titleOf(texts, nameOf(action), actions)} isOn={isNamed(draft.always, action)} set={(isOn) => change({ always: withAction(draft.always, action, isOn, actions) })} /></div>
              {action.reaches === null ? (
                <button type="button" aria-describedby={`${id}-${index}`} className="min-h-7 text-label text-secondary underline underline-offset-2 pointer-coarse:min-h-11" onClick={() => change({ counts: withAction(draft.counts, action, false, actions) })}>
                  {t('nightRest.counts.remove')}
                </button>
              ) : <span className="text-label text-secondary">{t(`nightRest.reaches.${action.reaches}`)}</span>}
            </li>
          ))}
          {gone.map((name) => (
            <li key={name}>
              <Check label={titleOf(texts, name, actions)} isOn set={() => change({ always: draft.always.filter((one) => one !== name) })} />
            </li>
          ))}
        </ul>
      </Choices>
      {others.length > 0 && (
        <Field field="counts" label={t('nightRest.counts')} hint={t('nightRest.counts.hint')} error={null}>
          {(shared) => (
            <select {...shared} value="" onChange={(event) => event.target.value !== '' && change({ counts: [...draft.counts, event.target.value] })}>
              <option value="">{t('nightRest.counts.choose')}</option>
              {others.map((action) => (
                <option key={nameOf(action)} value={nameOf(action)}>
                  {titleOf(texts, nameOf(action), actions)}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
    </div>
  )
}

/** What will be different, in words. */
function Changes({ was, is, actions }: { was: NightRestDraft; is: NightRestDraft; actions: readonly Action[] }) {
  const texts = useTexts()
  const { t } = texts
  const none = t('workTime.change.none')
  const line = (name: string, before: string, now: string) => (before === now ? [] : [t('workTime.change', { name, before, now })])
  const names = (list: readonly string[]): string => (list.length === 0 ? none : [...list].sort().map((name) => titleOf(texts, name, actions)).join('; '))
  const hours = ({ isSaid, from, until }: NightRestDraft): string => (isSaid ? t('workTime.hours', { from, until }) : t('nightRest.hours.any'))
  const numbers = (draft: NightRestDraft): string => valueOfDraft(draft).numbers?.map(visible).join('; ') ?? none
  const lines = !is.isSaid ? [t('nightRest.nobody')] : [
    ...line(t('nightRest.hours'), hours(was), hours(is)),
    ...(was.isSaid ? line(t('nightRest.days'), daysInWords(texts, was.freeDays), daysInWords(texts, is.freeDays)) : [t('nightRest.says.days', { days: daysInWords(texts, is.freeDays) })]),
    ...(was.isEmails === is.isEmails ? [] : [t(is.isEmails ? 'nightRest.says.emails' : 'nightRest.says.noEmails')]),
    ...line(t('nightRest.always'), names(was.always), names(is.always)),
    ...line(t('nightRest.counts'), names(was.counts), names(is.counts)),
    ...line(t('nightRest.numbers'), numbers(was), numbers(is)),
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
