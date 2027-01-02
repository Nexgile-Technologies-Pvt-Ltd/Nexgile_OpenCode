/**
 * Which telephones agents reach (docs/agents/telephone-numbers.md): in which country a number is at home that says none, to which countries messages and calls go,
 * and what happens with a number that costs more than an ordinary call. Administrators change it here where the part `settings` is on.
 */
import { countryIn } from '@nexgile/agent-spec/content'
import { useEffect, useId, useRef, useState } from 'react'
import { NoSettingsHere } from '../../new-parts/NoSettingsHere.tsx'
import type { ConsolePageProps } from '../../pages/index.ts'
import { SaveDraft, type SettingDraft, useSettingDraft, WhyNoForm } from '../../pages/SettingDraft.tsx'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Choices, Field } from '../../ui/PageField.tsx'
import { Switch } from '../../ui/Switch.tsx'
import { draftOf, isSameDraft, problemsOfDraft, reachedOf, type Say, type TelephonesDraft, type TelephonesField, type TelephonesNow, valueOfDraft } from '../draft.ts'
import { byName, countriesInWords } from '../words.ts'

type Props = Pick<ConsolePageProps, 'area' | 'me'>
const SAYS = ['ask', 'refuse'] as const satisfies readonly Say[]

export function Telephones({ area, me }: Props) {
  const { t } = useTexts()
  const known = useAnswer('telephones.get', { params: { area: area.id } })
  const mayChange = area.roles.includes('administrator') && (area.features?.includes('settings') ?? false)
  return (
    <section aria-labelledby="telephones" className="mt-8 max-w-4xl">
      <h2 id="telephones" className="mb-2 text-label-lg font-semibold">
        {t('telephones.title')}
      </h2>
      <p className="mb-3 max-w-3xl text-secondary">{t('telephones.about')}</p>
      <div className="rounded-lg border bg-paper px-4 pt-3 pb-4">
        <KnownPart known={known} isSecond>
          {known.data &&
            (mayChange ? <Form area={area} me={me} known={known.data} refresh={() => void known.refresh()} /> : (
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

function Facts({ known: { home, usualHome, countries, beyond, costly, numbers } }: { known: TelephonesNow }) {
  const { t, language } = useTexts()
  return (
    <div className="max-w-prose space-y-2 text-label">
      <p>{home !== null ? t('telephones.says.home', { country: countryIn(language, home) }) : usualHome !== null ? t('telephones.says.usualHome', { country: countryIn(language, usualHome) }) : t('telephones.says.noHome')}</p>
      <p className="break-words">{countries === null ? t('telephones.says.all') : `${t('telephones.says.some', { countries: countriesInWords(language, countries) })} ${t(`telephones.says.beyond.${beyond}`)}`}</p>
      <p>{t(`telephones.says.costly.${costly}`)}</p>
      {numbers > 0 && <p>{t('telephones.says.numbers', { count: numbers })}</p>}
    </div>
  )
}

function Form({ area, me, known, refresh }: Props & { known: TelephonesNow; refresh(): void }) {
  const { form, isLocked, error } = useSettingDraft<TelephonesDraft>({ area: area.id, me: me.id, name: 'telephones', read: draftOf, isSame: isSameDraft, refresh })
  if (form) return <Fields form={form} known={known} />
  return (
    <>
      <Facts known={known} />
      <WhyNoForm isLocked={isLocked} error={error} />
    </>
  )
}

function Fields({ form, known }: { form: SettingDraft<TelephonesDraft>; known: TelephonesNow }) {
  const { t, language } = useTexts()
  /** How often somebody wanted to save what cannot be saved. What is wrong stands there from the first time on. */
  const [tries, setTries] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (tries > 0) box.current?.querySelector<HTMLElement>('[aria-invalid=true]:not(fieldset), fieldset[aria-invalid=true] select')?.focus()
  }, [tries])
  const draft = form.draft ?? form.now
  const change = (part: Partial<TelephonesDraft>): void => form.change({ ...draft, ...part })
  const problems = problemsOfDraft(draft)
  const wrong = (field: TelephonesField): string | null => {
    const problem = tries > 0 ? problems.get(field) : undefined
    return problem ? t(problem.text, { line: visible(problem.line ?? '') }) : null
  }
  const choices = byName(language, known.choices)
  const say = (field: 'beyond' | 'costly', label: string, hint?: string) => (
    <Field field={field} label={label} {...(hint !== undefined && { hint })} error={null}>
      {(shared) => (
        <select {...shared} value={draft[field]} onChange={(event) => change({ [field]: event.target.value as Say })}>
          {SAYS.map((one) => (
            <option key={one} value={one}>
              {t(`telephones.say.${one}`)}
            </option>
          ))}
        </select>
      )}
    </Field>
  )
  return (
    <div ref={box}>
      <div className="space-y-5">
        <Field field="home" label={t('telephones.home')} hint={t('telephones.home.hint')} error={null}>
          {(shared) => (
            // the country that was the home stays one that is reached: whoever takes another one has not said that nothing goes there any more
            <select {...shared} value={draft.home} onChange={({ target: { value: home } }) => change({ home, countries: reachedOf(draft).filter((one) => one !== home) })}>
              <option value="">{known.usualHome === null ? t('telephones.home.none') : t('telephones.home.none.usual', { country: countryIn(language, known.usualHome) })}</option>
              {choices.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <div>
          <label className="flex min-h-8 items-center gap-3 text-label font-medium pointer-coarse:min-h-11">
            <Switch isOn={draft.isSome} onTurn={(isSome) => change({ isSome })} />
            <span className="min-w-0">{t('telephones.reaches.some')}</span>
          </label>
          <p className="mt-1 max-w-prose text-label text-secondary">{t('telephones.reaches.hint')}</p>
          {draft.isSome && (
            <div className="mt-3 space-y-4">
              <Reached draft={draft} change={change} choices={choices} error={wrong('countries')} />
              {say('beyond', t('telephones.beyond'))}
            </div>
          )}
        </div>
        {say('costly', t('telephones.costly'), t('telephones.costly.hint'))}
        <Field field="numbers" label={t('telephones.numbers')} hint={t('telephones.numbers.hint')} error={wrong('numbers')}>
          {(shared) => <textarea {...shared} rows={2} value={draft.numbers} autoComplete="off" spellCheck={false} placeholder="+49 180 1234567" onChange={(event) => change({ numbers: event.target.value })} />}
        </Field>
      </div>
      <SaveDraft
        form={form} title={t('telephones.save.title')} valueWith={valueOfDraft} needsSecond={false} words={{ then: t('telephones.save.then'), saved: t('telephones.saved') }}
        onWrong={problems.size > 0 ? () => setTries(tries + 1) : undefined} onDone={() => setTries(0)}
      >
        <Changes was={form.now} is={draft} />
      </SaveDraft>
    </div>
  )
}

/** The countries to which messages and calls go. */
function Reached({ draft, change, choices, error }: { draft: TelephonesDraft; change(part: Partial<TelephonesDraft>): void; choices: readonly { id: string; name: string }[]; error: string | null }) {
  const { t, language } = useTexts()
  const id = useId()
  const add = useRef<HTMLSelectElement>(null)
  const reached = new Set(reachedOf(draft))
  return (
    <Choices field="countries" label={t('telephones.reaches')} error={error}>
      <ul className="mb-2 flex flex-wrap gap-2 empty:hidden">
        {draft.home !== '' && <li className="inline-flex min-h-8 items-center rounded-lg border px-2.5 text-label">{t('telephones.reaches.home', { country: countryIn(language, draft.home) })}</li>}
        {byName(language, draft.countries).map(({ id: country, name }) => (
          <li key={country} className="inline-flex min-h-8 items-center gap-2 rounded-lg border px-2.5 text-label">
            <span id={`${id}-${country}`}>{name}</span>
            <button
              type="button" aria-describedby={`${id}-${country}`} className="min-h-7 text-secondary underline underline-offset-2 pointer-coarse:min-h-11"
              onClick={() => {
                change({ countries: draft.countries.filter((one) => one !== country) })
                // the button is gone with its country
                add.current?.focus()
              }}
            >
              {t('telephones.reaches.remove')}
            </button>
          </li>
        ))}
      </ul>
      <select ref={add} aria-label={t('telephones.reaches.add')} value="" className="min-h-9 max-w-full rounded-lg border border-control bg-paper px-2 py-1 text-label-sm pointer-coarse:min-h-11" onChange={(event) => event.target.value !== '' && change({ countries: [...draft.countries, event.target.value] })}>
        <option value="">{t('telephones.reaches.add')}</option>
        {choices.filter((one) => !reached.has(one.id)).map((one) => (
          <option key={one.id} value={one.id}>
            {one.name}
          </option>
        ))}
      </select>
    </Choices>
  )
}

/** What will be different, in words. */
function Changes({ was, is }: { was: TelephonesDraft; is: TelephonesDraft }) {
  const { t, language } = useTexts()
  const line = (name: string, of: (draft: TelephonesDraft) => string) => ((before, now) => (before === now ? [] : [t('workTime.change', { name, before, now })]))(of(was), of(is))
  const lines = [
    ...line(t('telephones.home'), ({ home }) => (home === '' ? t('telephones.home.none') : countryIn(language, home))),
    ...line(t('telephones.reaches'), (draft) => (draft.isSome ? countriesInWords(language, reachedOf(draft)) : t('telephones.reaches.all'))),
    ...(is.isSome ? line(t('telephones.beyond'), ({ beyond }) => t(`telephones.say.${beyond}`)) : []),
    ...line(t('telephones.costly'), ({ costly }) => t(`telephones.say.${costly}`)),
    ...line(t('telephones.numbers'), (draft) => valueOfDraft(draft).numbers?.map(visible).join('; ') ?? t('workTime.change.none')),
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
