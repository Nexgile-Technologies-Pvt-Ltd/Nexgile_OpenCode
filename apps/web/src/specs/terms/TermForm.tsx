/**
 * The form of one term in the Terms tab (DSI-4): the word, what it means, other words that are fine for it, words not
 * to use, phrases that hold one of those and are right, what the code calls it, its language, whom to ask and whether
 * it is agreed. The word lists take one word or phrase a line. What was typed stays when a save is refused.
 */
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { SPEC_TERM_LANGUAGES, SPEC_TERM_LIMITS, type OnCompanyMap, type SpecTermLanguage } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { InMapNotice, KnownWord } from '../../shell/on-company-map'
import { platform } from '../../shell/platform'
import { isGroup, isText, keepUnsent, useUnsentForm } from '../../studio/unsent'
import { NotRead, type Choices } from '../components/choices'
import { SpecsProblemNotice } from '../components/parts'
import { checkTerm, EMPTY_TERM, TERM_LANGUAGE_KEYS, type TermField, type TermProblem, type TermValues } from './terms-model'

export const INPUT = 'min-h-11 w-full min-w-0 rounded-lg border border-border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent'
const TEXTAREA = 'w-full min-w-0 rounded-lg border border-border bg-background px-3 py-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** Whom a term can name as the person to ask. */
export interface TermPerson {
  id: string
  name: string
}

export interface TermFormProps {
  /** `add`, or the word being changed: for tests and the form's own ids. */
  name: string
  initial: TermValues
  /** Where what is typed stays until it is sent or taken back (`forgetTermForm`): the search above the list hides the row, and another row takes its form. */
  place: string
  /** What became of it in the company map (CMP-6): a text that stands there is changed there. */
  map?: OnCompanyMap | undefined
  org: { orgId: string; slug: string }
  people: Choices<TermPerson>
  busy: boolean
  problem: TermProblem | null
  submitLabel: string
  onSubmit(values: TermValues): void
  onCancel(): void
}

const isTermForm = (kept: unknown): kept is TermValues => isGroup(kept) && Object.entries(EMPTY_TERM).every(([field, empty]) => isText(kept[field]) || (empty === null && kept[field] === null))
export const forgetTermForm = (place: string): void => keepUnsent(place, null)

export function TermForm({ name, place, initial, map, org, people, busy, problem, submitLabel, onSubmit, onCancel }: TermFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const { form: values, change } = useUnsentForm(place, JSON.stringify(initial), initial, isTermForm)
  const [touched, setTouched] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const inMap = map?.state === 'taken_over' ? map : null
  const isSameWord = map !== undefined && values.term.trim() === initial.term
  const faults = touched ? checkTerm(values) : {}
  const errorOf = (field: TermField): string | null => {
    const fault = faults[field]
    if (fault) return t(fault.key, fault.values)
    return problem?.term === field ? t(problem.key, problem.values) : null
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setTouched(true)
    const first = Object.keys(checkTerm(values))[0]
    if (first) form.current?.querySelector<HTMLElement>(`[data-term-field="${first}"]`)?.focus()
    else onSubmit(values)
  }

  const field = (key: TermField, label: string, hint: string | null, control: (props: { id: string; 'aria-invalid'?: true; 'aria-describedby'?: string; 'data-term-field': string; disabled: boolean }) => ReactNode, className = '') => {
    const error = errorOf(key)
    const said = error ? `${id}-${key}-error` : hint ? `${id}-${key}-hint` : undefined
    return (
      <div className={`flex min-w-0 flex-col gap-1 ${className}`}>
        <label htmlFor={`${id}-${key}`} className="text-label-sm font-medium">{label}</label>
        {control({ id: `${id}-${key}`, 'data-term-field': key, disabled: busy, ...(error ? { 'aria-invalid': true as const } : {}), ...(said ? { 'aria-describedby': said } : {}) })}
        {error ? <p id={`${id}-${key}-error`} role="alert" className="text-label-sm text-destructive">{error}</p> : hint ? <p id={`${id}-${key}-hint`} className="text-label-sm text-foreground/70">{hint}</p> : null}
      </div>
    )
  }

  const words = (key: 'allowed' | 'avoid' | 'exceptions', label: string, hint: string) =>
    field(key, label, hint, (props) => <textarea {...props} rows={3} dir="auto" value={values[key]} onChange={(event) => change({ [key]: event.target.value })} className={TEXTAREA} />)

  // whoever is named already stays a choice, also when they are not among the people the form lists
  const listed = initial.ownerUserId === null || people.items?.some((person) => person.id === initial.ownerUserId) === true
  return (
    <form ref={form} className="flex min-w-0 flex-col gap-4" onSubmit={submit} noValidate data-term-form={name}>
      <div className="grid min-w-0 gap-4 @2xl:grid-cols-2">
        {field('term', t('specs.terms.form.term'), t('specs.terms.form.termHint'), (props) => (
          <input {...props} dir="auto" autoComplete="off" maxLength={SPEC_TERM_LIMITS.wordChars + 20} value={values.term} onChange={(event) => change({ term: event.target.value })} className={INPUT} />
        ))}
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-language`} className="text-label-sm font-medium">{t('specs.terms.form.language')}</label>
          <select id={`${id}-language`} aria-describedby={`${id}-language-hint`} disabled={busy} value={values.language} onChange={(event) => change({ language: event.target.value as SpecTermLanguage })} className={INPUT} data-term-field="language">
            {SPEC_TERM_LANGUAGES.map((language) => <option key={language} value={language}>{t(TERM_LANGUAGE_KEYS[language])}</option>)}
          </select>
          <p id={`${id}-language-hint`} className="text-label-sm text-foreground/70">{t('specs.terms.form.languageHint')}</p>
        </div>
        {!isSameWord && <KnownWord client={platform} orgId={org.orgId} orgSlug={org.slug} word={values.term} className="@2xl:col-span-2" />}
        {field('meaning', t('specs.terms.form.meaning'), t('specs.terms.form.meaningHint'), (props) => (
          <textarea {...props} rows={3} dir="auto" readOnly={inMap !== null} value={values.meaning} onChange={(event) => change({ meaning: event.target.value })} className={`${TEXTAREA} read-only:bg-sunken`} />
        ), '@2xl:col-span-2')}
        {inMap && <div className="@2xl:col-span-2"><InMapNotice map={inMap} orgSlug={org.slug} /></div>}
        {words('avoid', t('specs.terms.form.avoid'), t('specs.terms.form.avoidHint'))}
        {words('exceptions', t('specs.terms.form.exceptions'), t('specs.terms.form.exceptionsHint'))}
        {words('allowed', t('specs.terms.form.allowed'), t('specs.terms.form.allowedHint'))}
        <div className="flex min-w-0 flex-col gap-4">
          {field('codeName', t('specs.terms.form.codeName'), t('specs.terms.form.codeNameHint'), (props) => (
            <input {...props} dir="auto" autoComplete="off" spellCheck={false} maxLength={SPEC_TERM_LIMITS.codeNameChars + 20} value={values.codeName} onChange={(event) => change({ codeName: event.target.value })} className={`${INPUT} font-mono`} />
          ))}
          {field('ownerUserId', t('specs.terms.form.owner'), null, (props) => (
            <select {...props} value={values.ownerUserId ?? ''} onChange={(event) => change({ ownerUserId: event.target.value || null })} className={INPUT}>
              <option value="">{t('specs.terms.form.nobody')}</option>
              {!listed && <option value={initial.ownerUserId!}>{t('specs.terms.form.sameOwner')}</option>}
              {people.items?.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
            </select>
          ))}
          <NotRead choices={people} />
        </div>
      </div>
      <label className="flex min-h-9 w-fit items-center gap-2 text-label-sm">
        <input type="checkbox" checked={values.state === 'agreed'} disabled={busy} onChange={(event) => change({ state: event.target.checked ? 'agreed' : 'proposed' })} className="size-4 shrink-0 accent-accent-solid" data-term-field="state" />
        {t('specs.terms.form.agreed')}
      </label>
      {problem && !problem.term && <SpecsProblemNotice problem={problem} />}
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" aria-disabled={busy || undefined} data-term-save={name}>{busy ? t('specs.terms.saving') : submitLabel}</PrimaryButton>
        <SecondaryButton onClick={onCancel} disabled={busy} data-term-cancel={name}>{t('specs.project.cancel')}</SecondaryButton>
      </div>
    </form>
  )
}
