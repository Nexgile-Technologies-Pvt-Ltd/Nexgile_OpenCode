/** AUT-2: the fields of a trigger's form. Each kind of field of `trigger-form.ts` has its part here; what can be chosen comes from the platform. */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check as Tick, X } from 'lucide-react'
import { AUTOMATION_LIMITS, hasEvent, isRepositoryEventType, TASK_TRIGGER_LIMITS, type TaskTriggerChoice, type TriggerSystem } from '@nexgile/platform-client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { PLACE_NAMES, SYSTEM_NAMES } from '../../../shell/trigger-names'
import { Problem } from '../parts'
import type { TaskPlace, TasksClient } from '../task-page'
import { taskProblem } from '../task-words'
import { Hosts, Rules, Writers } from './RepositoryFields'
import { rulesOf, withRule, withWords, type Draft, type Field, type FlagField, type MinutesField, type OneField, type PlaceField, type Releases, type ReleasesField, type SetField, type WordsField } from './trigger-form'
import { useChoices, type Chosen } from './use-choices'

export interface Asks {
  client: TasksClient
  place: TaskPlace
}
interface FieldProps<F extends Field> extends Asks {
  draft: Draft
  field: F
  values: Readonly<Record<string, unknown>>
  /** The names of the ids that were chosen, for this form and as the platform told them. */
  names: Readonly<Record<string, string>>
  problem: string | undefined
  onChange(name: string, value: unknown): void
  onNamed(id: string, name: string): void
  /** What stands in a field of words, before it is one of them. */
  typed: Readonly<Record<string, string>>
  onTyped(name: string, text: string): void
  /** What stands there is a word now. */
  onSettled(name: string): void
  /** Another host, whose repositories are offered then. */
  onSystem(system: TriggerSystem): void
  /** What is wrong with the rows of a filter, by their names. */
  problems: Readonly<Record<string, string>>
}

const BOX = 'max-h-56 min-w-0 overflow-y-auto rounded-md border border-border'
/** From so many on a search helps more than it stands in the way. */
const SEARCH_FROM = 8

function Hint({ id, field, problem }: { id: string; field: Field; problem: string | undefined }) {
  const { t } = useTranslation()
  return (
    <>
      {field.hint && <p id={`${id}-hint`} className="mt-1 text-label-sm text-secondary">{t(field.hint)}</p>}
      {problem && <p id={`${id}-problem`} role="alert" className="mt-1 text-label-sm text-destructive" data-trigger-problem={field.name}>{t(problem, { max: TASK_TRIGGER_LIMITS.values, from: AUTOMATION_LIMITS.quietMinutesMin, to: AUTOMATION_LIMITS.quietMinutesMax })}</p>}
    </>
  )
}
const describedBy = (id: string, field: Field, problem: string | undefined): { 'aria-describedby'?: string; 'aria-invalid'?: true } => {
  const by = [...(field.hint ? [`${id}-hint`] : []), ...(problem ? [`${id}-problem`] : [])].join(' ')
  return { ...(by ? { 'aria-describedby': by } : {}), ...(problem ? { 'aria-invalid': true as const } : {}) }
}

export function TriggerField(props: FieldProps<Field>) {
  const { t } = useTranslation()
  const { client, place, draft, field, problems, values, onChange, onSystem } = props
  const { type, system } = draft
  switch (field.kind) {
    case 'place':
      return field.hasHosts && isRepositoryEventType(type) ? (
        <>
          <Hosts client={client} place={place} type={type} system={system} onSystem={onSystem} />
          {/* another host is another list, with a search of its own */}
          <PickOne key={system ?? ''} {...props} field={field} />
        </>
      ) : <PickOne {...props} field={field} />
    case 'one':
      return <PickOne {...props} field={field} />
    case 'rules':
      return isRepositoryEventType(type) ? <Rules type={type} system={system} label={t(field.label)} rules={rulesOf(draft)} problems={problems} onChange={(rules) => onChange(field.name, rules)} onAdd={() => onChange(field.name, rulesOf(withRule(draft)))} /> : null
    case 'writers':
      return <Writers label={t(field.label)} isOn={values[field.name] !== false} onChange={(isOn) => onChange(field.name, isOn)} />
    case 'words':
      return <Words {...props} field={field} />
    case 'set':
      return <SomeOf {...props} field={field} />
    case 'flag':
      return <Flag {...props} field={field} />
    case 'minutes':
      return <Minutes {...props} field={field} />
    case 'releases':
      return <ReleaseBranches {...props} field={field} />
  }
}

/** The tool stands there where several are mixed. Below their host the repositories of Bitbucket's second product are told apart. */
const besides = ({ system, more, place }: TaskTriggerChoice, isOfHost: boolean): string =>
  [isOfHost ? (place === 'bitbucket_server' ? PLACE_NAMES[place] : null) : system ? SYSTEM_NAMES[system] : null, more].filter(Boolean).join(' · ')

function Answers({ chosen, none }: { chosen: Chosen; none: ReactNode }) {
  const { t } = useTranslation()
  if (chosen.error !== null) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Problem problem={taskProblem(chosen.error)} />
        <Button type="button" size="sm" variant="secondary" onClick={chosen.again}>{t('cloud.taskStarts.tryAgain')}</Button>
      </div>
    )
  }
  if (chosen.choices === null) return chosen.isLoading ? <p role="status" className="text-label-sm text-secondary">{t('cloud.taskStarts.loading')}</p> : null
  return chosen.choices.length === 0 ? <p role="status" className="text-label-sm text-secondary">{none}</p> : null
}

/** One of what there is: chosen it stands alone, with a button to choose another one. */
function PickOne({ client, place, draft, field, values, names, problem, onChange, onNamed }: FieldProps<PlaceField | OneField>) {
  const { t } = useTranslation()
  const id = useId()
  const value = typeof values[field.name] === 'string' ? (values[field.name] as string) : null
  const [isOpen, setOpen] = useState(value === null)
  const [q, setQ] = useState('')
  /** Null: the host is not chosen yet. */
  const host = field.kind === 'place' && field.hasHosts ? (draft.system ?? null) : undefined
  const at = field.kind === 'one' ? ((values[field.in] as string | undefined) ?? null) : host === null ? null : undefined
  const shown = isOpen || (value === null && field.kind === 'place')
  const chosen = useChoices(client, place, field.of, shown ? at : null, q, host ?? undefined)
  const { choices } = chosen
  const box = useRef<HTMLDivElement>(null)
  /** Whoever chose, or presses "Change", goes on here: what they pressed is gone. */
  const goesOn = useRef(false)
  useEffect(() => {
    if (!goesOn.current || (shown && choices === null && chosen.error === null)) return
    goesOn.current = false
    const next = box.current?.querySelector<HTMLElement>('[data-trigger-choose], [aria-pressed="true"]') ?? box.current?.querySelector<HTMLElement>('input, [data-trigger-option]')
    next?.focus()
  })
  if (field.kind === 'one' && at === null) return null
  const pick = (choice: TaskTriggerChoice | null) => {
    if (choice) onNamed(choice.value, choice.name)
    onChange(field.name, choice?.value)
    goesOn.current = true
    setOpen(false)
    setQ('')
  }
  /** The arrows go through the list, from the search too. */
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const all = [...event.currentTarget.querySelectorAll<HTMLElement>('input, [data-trigger-option]:not(:disabled)')]
    all[Math.min(Math.max(all.indexOf(document.activeElement as HTMLElement) + (event.key === 'ArrowDown' ? 1 : -1), 0), all.length - 1)]?.focus()
  }
  const label = <span className="text-label font-medium text-foreground">{t(field.label)}</span>
  /** There is none of them yet: no list of one line. */
  const isOnlyAny = field.kind === 'one' && value === null && q === '' && choices?.length === 0
  if (!shown || isOnlyAny) {
    return (
      <div ref={box} className="min-w-0" data-trigger-field={field.name}>
        <div className="mb-1.5">{label}</div>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-label">
          <bdi className="min-w-0 text-foreground [overflow-wrap:anywhere]" data-trigger-chosen="">{value === null ? t((field as OneField).any) : (names[value] ?? t('cloud.taskStarts.triggers.found.other'))}</bdi>
          {!isOnlyAny && <Button type="button" variant="link" className="min-h-6 pointer-coarse:min-h-8" aria-label={t('cloud.taskStarts.triggers.chooseAnother', { name: t(field.label) })} onClick={() => { goesOn.current = true; setOpen(true) }} data-trigger-choose={field.name}>{t('cloud.taskStarts.change')}</Button>}
        </div>
        <Hint id={id} field={field} problem={problem} />
      </div>
    )
  }
  return (
    <div ref={box} className="min-w-0" data-trigger-field={field.name} onKeyDown={onKeyDown}>
      <fieldset className="min-w-0" {...describedBy(id, field, problem)}>
        <legend className="mb-1.5">{label}</legend>
        {(q !== '' || chosen.more || (choices?.length ?? 0) >= SEARCH_FROM) && (
          <Input type="search" className="mb-1.5" value={q} maxLength={200} placeholder={t('cloud.taskStarts.triggers.searchChoices')} aria-label={t('cloud.taskStarts.triggers.searchChoicesOf', { name: t(field.label) })} onChange={(event) => setQ(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }} data-trigger-search={field.name} />
        )}
        {((choices?.length ?? 0) > 0 || field.kind === 'one') && (
          <ul className={BOX}>
            {field.kind === 'one' && q === '' && <Option isChosen={value === null} onPick={() => pick(null)} title={t(field.any)} />}
            {choices?.map((choice) => {
              const lacks = choice.place && !hasEvent(choice.place, draft.type) ? t('cloud.taskStarts.triggers.lacks.place', { system: PLACE_NAMES[choice.place] }) : null
              return <Option key={choice.value} isChosen={choice.value === value} isOff={lacks !== null} onPick={() => pick(choice)} title={choice.name} more={lacks ?? besides(choice, host !== undefined)} />
            })}
          </ul>
        )}
        <Answers chosen={chosen} none={q !== '' ? t('cloud.taskStarts.triggers.nothingFound') : field.kind === 'place' ? t(field.none ?? 'cloud.taskStarts.triggers.nothingToChoose') : null} />
        {chosen.more && <p className="mt-1 text-label-sm text-secondary">{t('cloud.taskStarts.triggers.moreChoices')}</p>}
        <Hint id={id} field={field} problem={problem} />
      </fieldset>
    </div>
  )
}

function Option({ isChosen, isOff = false, onPick, title, more }: { isChosen: boolean; isOff?: boolean; onPick(): void; title: string; more?: string }) {
  return (
    <li className="border-b border-separator last:border-b-0">
      <button
        type="button"
        className="flex min-h-control w-full cursor-pointer items-start gap-2 px-3 py-1.5 text-left -outline-offset-2 hover:bg-fill-hover disabled:cursor-not-allowed disabled:hover:bg-transparent max-sm:min-h-11"
        aria-pressed={isChosen}
        disabled={isOff}
        onClick={onPick}
        data-trigger-option=""
      >
        <span className="min-w-0 flex-1 text-label [overflow-wrap:anywhere]">
          <bdi className={`block ${isOff ? 'text-secondary' : 'text-foreground'}`}>{title}</bdi>
          {more && <bdi className="block text-label-sm text-secondary">{more}</bdi>}
        </span>
        {isChosen && <Tick aria-hidden className="mt-0.5 size-4 shrink-0 text-accent" />}
      </button>
    </li>
  )
}

/**
 * Runs something once the mouse is up again. A word that is added while a button is pressed moves what stands below it, and the press would land
 * beside the button.
 */
function useAfterPress(): (then: () => void) => void {
  const isDown = useRef(false)
  useEffect(() => {
    const down = () => void (isDown.current = true)
    const up = () => void (isDown.current = false)
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', up, true)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', up, true)
    }
  }, [])
  return (then) => {
    if (!isDown.current) return then()
    // the click of the press comes first
    const released = () => {
      window.removeEventListener('pointerup', released, true)
      window.removeEventListener('pointercancel', released, true)
      setTimeout(then)
    }
    window.addEventListener('pointerup', released, true)
    window.addEventListener('pointercancel', released, true)
  }
}

/** Words, one after the other. Enter or a comma adds what stands in the field; so does leaving it, so that nothing typed is lost. */
function Words({ client, place, field, values, problem, onChange, typed: allTyped, onTyped, onSettled }: FieldProps<WordsField>) {
  const { t } = useTranslation()
  const id = useId()
  const list = (values[field.name] as readonly string[] | undefined) ?? []
  const typed = allTyped[field.name] ?? ''
  const input = useRef<HTMLInputElement>(null)
  const afterPress = useAfterPress()
  /** The button that was pressed is gone in a moment; a full field can be written in again by then. */
  const focus = () => requestAnimationFrame(() => input.current?.focus())
  const at = field.in ? ((values[field.in] as string | undefined) ?? null) : null
  const seen = useChoices(client, place, field.of ?? 'labels', field.of ? at : null, typed)
  const has = (word: string) => list.some((one) => one.toLowerCase() === word.toLowerCase())
  const isFull = list.length >= TASK_TRIGGER_LIMITS.values
  const pick = (word: string) => {
    onTyped(field.name, '')
    onChange(field.name, withWords(list, [word]))
  }
  const offered = (seen.choices ?? []).filter((choice) => !has(choice.name)).slice(0, OFFERED)
  return (
    <div className="min-w-0" data-trigger-field={field.name}>
      <label htmlFor={id} className="mb-1.5 block text-label font-medium text-foreground">{t(field.label)}</label>
      {list.length > 0 && (
        <ul className="mb-1.5 flex min-w-0 flex-wrap gap-1.5" aria-label={t(field.label)}>
          {list.map((word) => (
            <li key={word} className="inline-flex max-w-full min-w-0 items-center rounded-xs bg-accent-tint text-label text-accent">
              <bdi className="min-w-0 py-0.5 pl-2 [overflow-wrap:anywhere]">{word}</bdi>
              <button type="button" className="inline-flex min-h-6 min-w-6 items-center justify-center rounded-xs hover:bg-fill-hover pointer-coarse:min-h-9 pointer-coarse:min-w-9" aria-label={t('cloud.taskStarts.triggers.removeWord', { name: word })} onClick={() => { onChange(field.name, list.filter((one) => one !== word)); focus() }}>
                <X aria-hidden className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <Input
        ref={input}
        id={id}
        value={typed}
        disabled={isFull}
        maxLength={TASK_TRIGGER_LIMITS.valueChars}
        placeholder={field.placeholder}
        enterKeyHint="done"
        autoComplete="off"
        aria-required={field.isNeeded || undefined}
        {...describedBy(id, field, problem)}
        onChange={(event) => onTyped(field.name, event.target.value)}
        onBlur={(event) => {
          // a press on an offered word is meant, not the letters that found it
          if (typed.trim() && !(event.relatedTarget as HTMLElement | null)?.dataset.triggerOffered) afterPress(() => onSettled(field.name))
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || !typed.trim()) return
          // Enter adds what stands here; in an empty field it saves, as everywhere
          event.preventDefault()
          onSettled(field.name)
        }}
        data-trigger-words={field.name}
      />
      {offered.length > 0 && !isFull && (
        <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-1.5" role="group" aria-label={t('cloud.taskStarts.triggers.seenOf', { name: t(field.label) })}>
          <span aria-hidden className="text-label-sm text-secondary">{t('cloud.taskStarts.triggers.seen')}</span>
          {offered.map((choice) => (
            <button key={choice.value} type="button" data-trigger-offered={choice.name} className="inline-flex min-h-6 max-w-full items-center rounded-xs bg-fill-hover px-2 text-left text-label-sm text-foreground [overflow-wrap:anywhere] hover:bg-accent-tint pointer-coarse:min-h-9" onClick={() => { pick(choice.name); focus() }}>
              <bdi>{choice.name}</bdi>
            </button>
          ))}
        </div>
      )}
      <Hint id={id} field={field} problem={problem} />
    </div>
  )
}
/** Words that are offered beside a field; the ones that are typed find the others. */
const OFFERED = 8

function Check({ isChecked, onChange, title, hint, name }: { isChecked: boolean; onChange(isChecked: boolean): void; title: string; hint?: string; name?: string }) {
  return (
    <label className="flex min-h-control cursor-pointer items-start gap-2.5 rounded-md py-1.5 max-sm:min-h-11">
      <input type="checkbox" checked={isChecked} onChange={(event) => onChange(event.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]" data-trigger-check={name} />
      <span className="min-w-0 text-label text-foreground">
        {title}
        {hint && <span className="block text-label-sm text-secondary">{hint}</span>}
      </span>
    </label>
  )
}

function SomeOf({ field, values, problem, onChange }: FieldProps<SetField>) {
  const { t } = useTranslation()
  const id = useId()
  const list = (values[field.name] as readonly string[] | undefined) ?? []
  return (
    <fieldset className="min-w-0" data-trigger-field={field.name} {...describedBy(id, field, problem)}>
      <legend className="mb-1 text-label font-medium text-foreground">{t(field.label)}</legend>
      <div className="grid gap-x-4 sm:grid-cols-2">
        {field.options.map((option) => (
          <Check
            key={option.value}
            name={option.value}
            title={option.key ? t(option.key) : option.text!}
            isChecked={list.includes(option.value)}
            // in the order of the form, whatever was ticked first
            onChange={(isChecked) => onChange(field.name, field.options.map((one) => one.value).filter((one) => (one === option.value ? isChecked : list.includes(one))))}
          />
        ))}
      </div>
      <Hint id={id} field={field} problem={problem} />
    </fieldset>
  )
}

function Flag({ field, values, onChange }: FieldProps<FlagField>) {
  const { t } = useTranslation()
  return (
    <div data-trigger-field={field.name}>
      <Check name={field.name} title={t(field.label)} {...(field.hint ? { hint: t(field.hint) } : {})} isChecked={values[field.name] === true} onChange={(isChecked) => onChange(field.name, isChecked || undefined)} />
    </div>
  )
}

function Minutes({ field, values, problem, onChange }: FieldProps<MinutesField>) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div data-trigger-field={field.name}>
      <label htmlFor={id} className="mb-1.5 block text-label font-medium text-foreground">{t(field.label)}</label>
      <Input id={id} inputMode="numeric" className="w-28" value={String(values[field.name] ?? '')} maxLength={4} {...describedBy(id, field, problem)} onChange={(event) => onChange(field.name, event.target.value)} />
      <Hint id={id} field={field} problem={problem} />
    </div>
  )
}

/** An example as git writes it, the same in every language. */
const PATTERN = 'release/*'

function ReleaseBranches({ field, values, problem, onChange }: FieldProps<ReleasesField>) {
  const { t } = useTranslation()
  const id = useId()
  const releases = (values[field.name] as Releases | undefined) ?? { ofReleases: false, patterns: [] }
  const [typed, setTyped] = useState(releases.patterns.join(', '))
  const read = (text: string) => [...new Set(text.split(/[\s,]+/).filter(Boolean))]
  return (
    <fieldset className="min-w-0" data-trigger-field={field.name} {...describedBy(id, field, problem)}>
      <legend className="mb-1 text-label font-medium text-foreground">{t(field.label)}</legend>
      <Check name="ofReleases" title={t('cloud.taskStarts.triggers.field.ofReleases')} isChecked={releases.ofReleases} onChange={(ofReleases) => onChange(field.name, { ...releases, ofReleases })} />
      <label htmlFor={id} className="mt-1 mb-1.5 block text-label-sm text-secondary">{t('cloud.taskStarts.triggers.field.releasePatterns')}</label>
      <Input id={id} value={typed} placeholder={PATTERN} maxLength={1000} autoComplete="off" spellCheck={false} onChange={(event) => { setTyped(event.target.value); onChange(field.name, { ...releases, patterns: read(event.target.value) }) }} />
      <Hint id={id} field={field} problem={problem} />
    </fieldset>
  )
}
