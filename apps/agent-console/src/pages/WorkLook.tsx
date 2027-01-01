/**
 * How the pages for employees look in an area (CHT-4): whose they are, their colour and their sign, and what they say about the data. Everybody with a role sees it.
 * Administrators change it here where the part `settings` is on.
 */
import { useEffect, useId, useRef, useState } from 'react'
import type { Texts } from '../i18n/index.ts'
import { NoSettingsHere } from '../new-parts/NoSettingsHere.tsx'
import { workPath } from '../state/address.ts'
import { useAnswer, useTexts } from '../state/console.tsx'
import { Button } from '../ui/Button.tsx'
import { ErrorNotice } from '../ui/ErrorNotice.tsx'
import { Link } from '../ui/Link.tsx'
import { visible } from '../ui/outside.ts'
import { Choices, Field } from '../ui/PageField.tsx'
import { useFocusAfterDrawing } from '../ui/use-focus.ts'
import { FIELD } from '../ui/field.ts'
import { giveColour, isColour } from '../work/look.ts'
import { Sign } from '../work/Sign.tsx'
import type { ConsolePageProps } from './index.ts'
import { SaveDraft, type SettingDraft, useSettingDraft, WhyNoForm } from './SettingDraft.tsx'
import { signOf } from './sign-picture.ts'
import { changesOfLook, isPicture, isSameLook, type LookField, lookIn, problemsOfLook, valueOfLook, type WorkLook as Look } from './work-look.ts'

type Props = Pick<ConsolePageProps, 'area' | 'me'>

export function WorkLook({ area, me }: Props) {
  const { t } = useTexts()
  const known = useAnswer('work.get', { params: { area: area.id } })
  const mayChange = area.roles.includes('administrator') && (area.features?.includes('settings') ?? false)
  const now = known.data ? lookIn(known.data) : null
  return (
    <section aria-labelledby="look" className="mt-8 max-w-4xl">
      <h2 id="look" className="mb-2 text-label-lg font-semibold">
        {t('look.title')}
      </h2>
      <p className="mb-3 max-w-3xl text-secondary">
        {t('look.about')}{' '}
        <Link to={workPath(area.id)} className="text-accent underline underline-offset-2">
          {t('look.open')}
        </Link>
      </p>
      <div className="rounded-lg border bg-paper px-4 pt-3 pb-4">{mayChange ? <LookForm area={area} me={me} now={now} refresh={() => void known.refresh()} /> : now && (
        <>
          <Facts area={area} look={now} />
          <div className="mt-3 empty:hidden"><NoSettingsHere area={area} /></div>
        </>
      )}</div>
    </section>
  )
}

/** The name of a language as people say it, or for whom the text is that has none. */
const languageName = ({ t, language }: Texts, of: string): string => (of === 'any' ? t('look.data.any') : (new Intl.DisplayNames([language], { type: 'language' }).of(of) ?? of))

function Facts({ area, look }: { area: Props['area']; look: Look }) {
  const texts = useTexts()
  const { t } = texts
  const written = Object.entries(look.about).filter(([, text]) => text !== '')
  return (
    <>
      <Preview look={look} name={area.name} />
      <dl className="mt-3 space-y-3">
        {written.length === 0 && <Fact name={t('look.data')} text={t('look.data.none')} />}
        {written.map(([language, text]) => (
          <Fact key={language} name={`${t('look.data')} (${languageName(texts, language)})`} text={text} />
        ))}
        {look.contact !== '' && <Fact name={t('look.contact')} text={look.contact} />}
      </dl>
    </>
  )
}
const Fact = ({ name, text }: { name: string; text: string }) => (
  <div>
    <dt className="text-label text-secondary">{name}</dt>
    <dd className="max-w-prose break-words whitespace-pre-line">{visible(text)}</dd>
  </div>
)

/** The colour of the preview alone. */
const PREVIEW = 'look-preview'

/** The top of these pages, as the colour of the company makes it. */
function Preview({ look, name }: { look: Look; name: string }) {
  const { t } = useTexts()
  useEffect(() => giveColour(look.colour, PREVIEW), [look.colour])
  const shown = visible(look.name.trim() || name)
  return (
    <div className={`${PREVIEW} flex min-h-14 flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-subtle bg-paper px-3 py-2`} role="img" aria-label={t('look.preview', { name: shown })}>
      <span aria-hidden className="flex max-w-full min-w-0 items-center gap-2 text-label-lg font-semibold">
        <Sign sign={look.sign.trim() || null} name={shown} />
        <span className="truncate">{shown}</span>
      </span>
      <span aria-hidden className="text-label text-accent underline underline-offset-2">{t('look.preview.link')}</span>
      <span aria-hidden className="ms-auto rounded-lg bg-accent-solid px-3 py-1.5 text-label-sm font-medium text-on-accent">{t('look.preview.button')}</span>
    </div>
  )
}

function LookForm({ area, me, now, refresh }: Props & { now: Look | null; refresh(): void }) {
  const { t } = useTexts()
  const { form, isLocked, error } = useSettingDraft<Look>({ area: area.id, me: me.id, name: 'work', read: lookIn, isSame: isSameLook, refresh })
  if (form) return <Fields form={form} area={area} />
  return (
    <>
      {now && <Facts area={area} look={now} />}
      <WhyNoForm isLocked={isLocked} error={error} />
    </>
  )
}

function Fields({ form, area }: { form: SettingDraft<Look>; area: Props['area'] }) {
  const texts = useTexts()
  const { t } = texts
  /** How often somebody wanted to save what cannot be saved. */
  const [tries, setTries] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (tries > 0) box.current?.querySelector<HTMLElement>('[data-field] :is(input, textarea)[aria-invalid=true], fieldset[aria-invalid=true] input:not([type=file])')?.focus()
  }, [tries])
  const look = form.draft ?? form.now
  const change = (part: Partial<Look>): void => form.change({ ...look, ...part })
  const problems = problemsOfLook(look)
  const wrong = (field: LookField): string | null => {
    const problem = problems.get(field)
    return problem ? t(problem.text, { count: problem.count }) : null
  }
  return (
    <div ref={box}>
      <Preview look={look} name={area.name} />
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Field field="name" label={t('look.name')} hint={t('look.name.hint', { area: visible(area.name) })} error={wrong('name')}>
          {(shared) => <input {...shared} autoComplete="off" value={look.name} onChange={(event) => change({ name: event.target.value })} />}
        </Field>
        <Colour look={look} error={wrong('colour')} change={change} />
        <SignChoice look={look} error={wrong('sign')} change={change} />
        <Field field="contact" label={t('look.contact')} hint={t('look.contact.hint')} error={wrong('contact')}>
          {(shared) => <input {...shared} autoComplete="off" value={look.contact} onChange={(event) => change({ contact: event.target.value })} />}
        </Field>
      </div>
      <fieldset className="mt-4 min-w-0">
        <legend className="text-label font-medium">{t('look.data')}</legend>
        <p className="mb-2 max-w-prose text-label text-secondary">{t('look.data.hint')}</p>
        <div className="space-y-3">
          {Object.entries(look.about).map(([language, text]) => (
            <Field key={language} field={`about.${language}`} label={languageName(texts, language)} error={wrong(`about.${language}`)}>
              {(shared) => <textarea {...shared} rows={3} lang={language === 'any' ? undefined : language} value={text} onChange={(event) => change({ about: { ...look.about, [language]: event.target.value } })} />}
            </Field>
          ))}
        </div>
      </fieldset>
      <SaveDraft form={form} title={t('look.save.title')} valueWith={valueOfLook} needsSecond={false} onWrong={problems.size > 0 ? () => setTries(tries + 1) : undefined} onDone={() => setTries(0)}>
        <Changes was={form.now} is={look} />
      </SaveDraft>
    </div>
  )
}

interface PartProps {
  look: Look
  error: string | null
  change(part: Partial<Look>): void
}

/** The colour of the Console, which the field of the browser shows until somebody chooses one. */
const OWN_COLOUR = '#00857a'

/** Written, as the company has it in its rules, or chosen from the field of the browser. */
function Colour({ look, error, change }: PartProps) {
  const { t } = useTexts()
  return (
    <Field field="colour" label={t('look.colour')} hint={t('look.colour.hint')} error={error}>
      {(shared) => (
        <div className="flex gap-2">
          <input {...shared} autoComplete="off" spellCheck={false} placeholder={OWN_COLOUR} value={look.colour} onChange={(event) => change({ colour: event.target.value.trim() })} />
          <input type="color" aria-label={t('look.colour.choose')} value={isColour(look.colour) ? look.colour.toLowerCase() : OWN_COLOUR} onChange={(event) => change({ colour: event.target.value })} className="h-9 w-12 shrink-0 cursor-pointer rounded-lg border border-control bg-paper p-1 pointer-coarse:h-11" />
        </div>
      )}
    </Field>
  )
}

/** One or two letters, or a picture that the browser makes small. */
function SignChoice({ look, error, change }: PartProps) {
  const { t } = useTexts()
  const id = useId()
  const [problem, setProblem] = useState<string | null>(null)
  const chooser = useRef<HTMLInputElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const focusOn = useFocusAfterDrawing()
  /** What the person did last: a picture that is ready later does not take the place of what they have written meanwhile. */
  const last = useRef(0)
  const set = (sign: string): void => {
    last.current += 1
    setProblem(null)
    change({ sign })
  }
  const take = async (file: File): Promise<void> => {
    const mine = (last.current += 1)
    setProblem(null)
    const sign = await signOf(file).catch(() => null)
    if (mine !== last.current) return
    if (sign === null) setProblem(t('look.sign.noPicture'))
    else set(sign)
  }
  const has = isPicture(look.sign)
  return (
    <Choices field="sign" label={t('look.sign')} hint={t('look.sign.hint')} error={problem ?? error}>
      <div ref={box} className="flex flex-wrap items-center gap-2">
        {has ? (
          <>
            <Sign sign={look.sign} name="" />
            <Button
              onClick={() => {
                set('')
                focusOn(() => box.current?.querySelector('input'))
              }}
            >
              {t('look.sign.remove')}
            </Button>
          </>
        ) : (
          <input id={id} aria-label={t('look.sign.letters')} autoComplete="off" value={look.sign} onChange={(event) => set(event.target.value)} className={`${FIELD} max-w-20`} />
        )}
        <Button onClick={() => chooser.current?.click()}>{t(has ? 'look.sign.other' : 'look.sign.choose')}</Button>
        <input
          ref={chooser}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/svg+xml"
          tabIndex={-1}
          aria-hidden
          className="hidden"
          onChange={(event) => {
            const [file] = event.target.files ?? []
            if (file) void take(file)
            event.target.value = ''
          }}
        />
      </div>
    </Choices>
  )
}

/** What will be different, in words. */
function Changes({ was, is }: { was: Look; is: Look }) {
  const texts = useTexts()
  const { t } = texts
  const shown = (text: string): string => (text.trim() === '' ? t('look.nothing') : isPicture(text) ? t('look.sign.picture') : `“${visible(text.trim())}”`)
  const lineOf = (field: LookField): { name: string; before: string; now: string } => {
    if (field === 'name' || field === 'colour' || field === 'sign' || field === 'contact') return { name: t(`look.${field}`), before: was[field], now: is[field] }
    const language = field.slice('about.'.length)
    return { name: `${t('look.data')} (${languageName(texts, language)})`, before: was.about[language] ?? '', now: is.about[language] ?? '' }
  }
  return (
    <ul className="ms-4 list-disc space-y-1 text-label">
      {changesOfLook(was, is).map((field) => {
        const { name, before, now } = lineOf(field)
        return (
          <li key={field} className="break-words">
            {t('look.change', { name, before: shown(before), now: shown(now) })}
          </li>
        )
      })}
    </ul>
  )
}
