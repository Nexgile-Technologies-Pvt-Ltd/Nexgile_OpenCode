/** Small pieces of the page about the content rules (SAF-1). */
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CONTENT_PLACES, type ContentPlace } from '@nexgile/agent-spec/content'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { RequestError } from '../../notifications/RequestError'
import { Notice } from '../../pages/page-parts'
import { CARD, SECTION_TITLE } from '../layout'
import type { ProblemOf } from '../meanwhile'
import { FIELD, LABEL, useStep } from '../release/parts'
import type { RulesPage } from './use-rules'
import { rulesProblem } from './words'
import type { Change, Rules } from './rules'

export const SELECT = `${FIELD} h-9 w-full text-label-sm max-md:h-11`
export const SMALL_BUTTON = 'h-8 shrink-0 text-label-sm max-md:h-11'

/** What each card of rules gets. */
export interface CardProps {
  rules: Rules
  /** Null: the person only reads, or the version waits for somebody else. */
  edit: (Pick<RulesPage, 'choose' | 'save'> & { orgId: string }) | null
}

/** `isResult`: it shows what came of a press, so it is brought into the window (`@nexgile/ui/answer-in-sight`). */
export function Card({ title, name, aside, isResult, children }: { title: string; name: string; aside?: ReactNode; isResult?: boolean; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className={CARD} data-rules-card={name} data-press-result={isResult ? '' : undefined}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h2 id={id} className={`${SECTION_TITLE} min-w-0`}>{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  )
}

/** A refusal as a notice in the page, and a lost connection as everywhere else. `stays`: that too, because the button to try again stands beside it. */
export function Refused({ error, problemOf = rulesProblem, stays = false }: { error: unknown; problemOf?: ProblemOf; stays?: boolean }) {
  const { t } = useTranslation()
  if (error === null) return null
  const problem = problemOf(t, error)
  if ('text' in problem) return <Notice><p data-rules-refused="">{problem.text}</p></Notice>
  if (problem.silent) return null
  return stays ? <Notice><p data-rules-refused="">{t(problem.key, problem.values)}</p></Notice> : <RequestError problem={problem} />
}

/** Where the texts of a dialog are kept until they are sent (`unsent.ts`): a sign-in that ends in the middle of a sentence takes nothing away. */
export const placeOf = (edit: NonNullable<CardProps['edit']>, name: string, of = ''): string => `rules.${name}.${edit.orgId}.${of}`

/** A dialog that changes one part of the rules. `press`: the words of its button, when the change does not go into the draft. `change`: null when something is wrong with it, and then the dialog has said so. `forget`: of its texts, when they are saved or taken back. */
export function ChangeDialog<T = Change>({ name, title, about, wide = 'lg', press, save, change, forget, problemOf = rulesProblem, onClose, children }: { name: string; title: string; about?: ReactNode; wide?: boolean | 'lg' | 'xl'; press?: string; save(change: T): Promise<void>; change(): T | null; forget?(): void; problemOf?: ProblemOf; onClose(): void; children: ReactNode }) {
  const { t } = useTranslation()
  const { busy, error, run } = useStep(undefined, problemOf)
  const close = () => { forget?.(); onClose() }
  return (
    <SettingsDialog
      name={`rules-${name}`} title={title} {...(about !== undefined && { description: about })} wide={wide} busy={busy !== null} onClose={close}
      onSubmit={() => {
        const next = change()
        if (next) void run('save', async () => { await save(next); close() })
      }}
      actions={<><SecondaryButton onClick={close} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy !== null} data-rules-save="">{busy ? t('studio.contentRules.saving') : press ?? t('studio.contentRules.saveInDraft')}</PrimaryButton></>}
    >
      {children}
      <Refused error={error} problemOf={problemOf} />
    </SettingsDialog>
  )
}

/** In which of the four places. */
export function Places({ label, hint, places, problem, onChange }: { label: string; hint?: string; places: readonly ContentPlace[]; problem?: string | null; onChange(places: ContentPlace[]): void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5" aria-describedby={[hint ? `${id}-hint` : '', problem ? `${id}-problem` : ''].filter(Boolean).join(' ') || undefined} data-rules-places={places.join(' ')}>
      <legend className={`${LABEL} mb-1.5`}>{label}</legend>
      {hint && <p id={`${id}-hint`} className="text-label-sm text-secondary">{hint}</p>}
      <div className="grid min-w-0 gap-x-4 sm:grid-cols-2">
        {CONTENT_PLACES.map((place) => (
          <label key={place} className="flex min-h-9 min-w-0 cursor-pointer items-center gap-2 rounded-md px-1 text-label-sm hover:bg-fill-hover has-focus-visible:ring-2 has-focus-visible:ring-accent max-md:min-h-11" data-rules-place={place}>
            <input
              type="checkbox" checked={places.includes(place)} aria-invalid={problem ? true : undefined} className="size-4 shrink-0 accent-[var(--accent-solid)] outline-none"
              onChange={() => onChange(CONTENT_PLACES.filter((one) => (one === place ? !places.includes(place) : places.includes(one))))}
            />
            <span className="min-w-0 wrap-anywhere">{t(`studio.contentRules.at.${place}`)}</span>
          </label>
        ))}
      </div>
      {problem && <p id={`${id}-problem`} role="alert" className="text-label-sm text-destructive" data-rules-problem="">{problem}</p>}
    </fieldset>
  )
}

/** What a version says, for whoever only reads it. */
export const Fact = ({ name, label, children }: { name: string; label: string; children: ReactNode }) => (
  <div className="min-w-0 text-label-sm" data-rules-fact={name}><p className="font-medium">{label}</p><p className="text-secondary">{children}</p></div>
)

/** A list of one field, with its name above it. */
export function Choice<T extends string>({ label, value, options, onChange, name, hidesLabel = false, disabled = false, isLong = false, className = '' }: { label: string; value: T | ''; options: ReadonlyArray<readonly [value: T | '', words: string]>; onChange(value: T): void; name: string; hidesLabel?: boolean; disabled?: boolean; /** Its words can be longer than the field. */ isLong?: boolean; className?: string }) {
  const id = useId()
  return (
    <div className={`flex min-w-0 flex-col gap-1 ${className}`}>
      <label htmlFor={id} className={hidesLabel ? 'sr-only' : LABEL}>{label}</label>
      <select id={id} value={value} onChange={(event) => { if (event.target.value !== '') onChange(event.target.value as T) }} className={`${SELECT} ${isLong ? 'select-long-label max-md:[--select-line:2.625rem]' : ''}`} disabled={disabled} data-rules-choice={name}>
        {options.map(([one, words]) => <option key={one} value={one} disabled={one === '' ? true : undefined}>{words}</option>)}
      </select>
    </div>
  )
}
