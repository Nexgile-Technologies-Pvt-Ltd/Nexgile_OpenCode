/**
 * "Fields of your company" (CNX-8, docs/agents/connect-studio.md): a connected Runtime says which fields the company has in one of its systems, and
 * the person chooses which of them go in and come back. Without a Runtime, or for one that it does not name, they write a field themselves.
 */
import { useDeferredValue, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { whyNotOwn, type AppActionFacts, type OwnField, type OwnFieldsFacts, type OwnWay } from '@nexgile/agent-spec/apps'
import { fieldNameProblem, PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { written } from '@nexgile/agent-spec/signs'
import type { CompanyKinds } from '@nexgile/agent-spec/studio-link'
import { STUDIO_SYSTEMS_LIMITS, type StudioSystemsPlaces } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { Notice, SecondaryButton, TextField } from '../../pages/page-parts'
import { reasonOf } from '../../shell/errors'
import { LoadingStatus } from '../../shell/LoadingState'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, MoreButton, SaidHere } from '../changes/parts'
import { CONTROL } from '../form/inputs'
import { focusLater, type TakeFocus } from '../meanwhile'
import { Problem } from '../ontology/parts'
import { isOver } from '../runtimes/order-store'
import { studioProblem, type StudioProblem } from '../studio-errors'
import { FieldsStore, isUnread, keptFields, keptKinds, placeKey, type Company, type Place } from './company-fields'
import { chooseOwn, missingOwn, nothingOf, onlyChosen, waysOf, withRead, withWritten, type OwnChoice } from './own-choice'

const LABEL = 'text-label-sm font-medium text-foreground'
const ROWS = 50
/** Choices that are read out for one field. All of them go into the package. */
const SOME_CHOICES = 5
/** Without a line break, so no kind of record has this name. */
const OTHER = '\n'
/** What a person can write by hand. The choices of a list are too many for that: the Runtime says them. */
const BY_HAND = ['text', 'integer', 'decimal', 'boolean', 'date', 'date-time', 'choices', 'record'] as const satisfies readonly OwnField['type'][]

const REASONS: Readonly<Record<string, string>> = {
  no_system: 'studio.ready.own.refused.noSystem', area_unknown: 'studio.ready.own.refused.noSystem', area_not_for_tests: 'studio.ready.own.refused.noSystem', order_not_taken: 'studio.ready.own.refused.notTaken',
  runtime_not_connected: 'studio.map.questions.refused.notConnected', runtime_silent: 'studio.map.questions.refused.silent', runtime_too_old: 'studio.map.questions.refused.tooOld', too_many_orders: 'studio.map.questions.refused.tooMuch',
}
function systemProblem(t: TFunction, error: unknown): StudioProblem | { text: string } {
  const key = REASONS[reasonOf(error) ?? '']
  return key ? { text: t(key) } : studioProblem(error)
}

export interface OwnFieldsProps {
  company: Company
  /** The id of the system, and what people call it. */
  app: string
  system: string
  action: AppActionFacts
  own: OwnFieldsFacts
  choice: OwnChoice
  onChange(choice: OwnChoice): void
  /** The fields of the action itself that go in. */
  takes: ReadonlySet<string>
  /** Why it cannot be added like this. */
  problem: string | null
}

export function OwnFields({ company, app, system, action, own, choice, onChange, takes, problem }: OwnFieldsProps) {
  const { t } = useTranslation()
  const id = useId()
  const [places, setPlaces] = useState<StudioSystemsPlaces | null>(null)
  const [placesError, setPlacesError] = useState<unknown>(null)
  const [reads, setReads] = useState(0)
  useEffect(() => {
    let isGone = false
    company.client.call('studio.systems.places', { params: company.params }).then((answer) => { if (!isGone) { setPlaces(answer); setPlacesError(null) } }, (error: unknown) => { if (!isGone) setPlacesError(error) })
    return () => { isGone = true }
  }, [company, reads])
  const systems = useMemo(() => places?.systems.filter((one) => one.app === app) ?? [], [places, app])
  const [chosenPlace, setChosenPlace] = useState<string | null>(null)
  const place = systems.find((one) => placeKey(one) === chosenPlace) ?? systems.find(({ isThere }) => isThere) ?? systems[0] ?? null

  const [store] = useState(() => new FieldsStore(company))
  useEffect(() => () => store.leave(), [store])
  const { work, asking, stopping, error } = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const isGoing = asking || (work !== null && !isOver(work))
  const box = useRef<HTMLElement>(null)
  const moving = useRef<{ to: 'kinds' | 'fields'; take: TakeFocus } | null>(null)

  const by = 'field' in own.of ? own.of.field : null
  const kinds = place && by !== null ? keptKinds(company, place) : null
  const read = place && choice.kind !== '' ? keptFields(company, place, choice.kind) : null
  const taken = useRef<unknown>(null)
  useEffect(() => {
    if (read === null || taken.current === read) return
    taken.current = read
    onChange(withRead(choice, read.fields, own))
  }, [read, choice, own, onChange])
  // the person goes on where the answer is, unless they do something else by now
  useEffect(() => {
    const [there, to] = [moving.current, moving.current?.to === 'fields' ? read : kinds]
    const target = there && to && box.current?.querySelector<HTMLElement>(there.to === 'fields' ? '[data-own-find]' : '[data-own-kind]')
    if (!target) return
    there.take(target)
    moving.current = null
  }, [read, kinds, choice])

  const at = (one: Place): Place => ({ runtimeId: one.runtimeId, area: one.area, connection: one.connection })
  const ask = (what: 'kinds' | 'fields') => {
    if (!place || isGoing) return
    if (what === 'fields' && choice.kind === '') return box.current?.querySelector<HTMLElement>('[data-own-kind], [data-own-kind-name]')?.focus()
    moving.current = { to: what, take: focusLater() }
    void store.ask(what === 'kinds' ? { do: 'kinds', ...at(place) } : { do: 'fields', kind: choice.kind, ...at(place) })
  }
  const setKind = (kind: string) => {
    if (kind === choice.kind) return
    store.forget()
    taken.current = null
    onChange(nothingOf(kind))
  }
  // the same system with another account can have other fields
  const setPlace = (key: string) => {
    store.forget()
    taken.current = null
    setChosenPlace(key)
    onChange(onlyChosen(choice))
  }
  const missing = missingOwn(choice, own, action, takes)
  const ways = waysOf(own)
  return (
    <section ref={box} aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-sunken p-3" data-own-fields={choice.fields.length} data-wrong={problem === null ? undefined : ''}>
      <div className="flex min-w-0 flex-col gap-1">
        <h3 id={`${id}-title`} className={LABEL}>{t('studio.ready.own.title')}</h3>
        <p className="text-label-sm text-secondary">{t('studio.ready.own.about', { system })}</p>
      </div>

      <SaidHere>{places === null && placesError === null && <LoadingStatus>{t('studio.ready.own.loading')}</LoadingStatus>}</SaidHere>
      <Problem error={placesError} problemOf={systemProblem} onRetry={() => setReads(reads + 1)} />
      {placesError === null && places !== null && place === null && <NoSystem places={places} system={system} runtimesHref={company.runtimesHref} />}
      {placesError === null && place && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-place`} className={LABEL}>{t('studio.ready.own.where')}</label>
          <select id={`${id}-place`} value={placeKey(place)} disabled={isGoing} onChange={({ target }) => setPlace(target.value)} className={`${CONTROL} h-9`} data-own-place="">
            {systems.map((one) => <option key={placeKey(one)} value={placeKey(one)}>{t(one.isThere ? 'studio.map.questions.database.place' : 'studio.map.questions.database.placeSilent', { connection: one.connection, area: one.area, runtime: one.runtime })}</option>)}
          </select>
        </div>
      )}
      {by !== null && <KindOfRecord system={system} title={action.input.properties[by]?.title} kinds={kinds} kind={choice.kind} isAddress={own.byName === true} disabled={isGoing} onKind={setKind} />}
      {place && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {by !== null && kinds === null && !own.byName && <SecondaryButton type="button" disabled={isGoing} onClick={() => ask('kinds')} data-own-look="kinds">{t('studio.ready.own.kinds')}</SecondaryButton>}
          <SecondaryButton type="button" disabled={isGoing} onClick={() => ask('fields')} data-own-look="fields">{t(read ? 'studio.ready.own.readAgain' : 'studio.ready.own.read')}</SecondaryButton>
        </div>
      )}
      <div className="contents" data-own-work={work?.state ?? (asking ? 'asking' : 'none')}>
        <SaidHere>
          {asking && <LoadingStatus>{t('studio.map.questions.work.asking')}</LoadingStatus>}
          {work && isGoing && <LoadingStatus>{work.state === 'waiting' ? t('studio.map.questions.work.waiting', { runtime: work.runtime }) : t(work.do === 'kinds' ? 'studio.ready.own.work.kinds' : 'studio.ready.own.work.fields', { runtime: work.runtime })}</LoadingStatus>}
          {work?.state === 'stopped' && <p className="text-label-sm">{t('studio.map.questions.work.stopped')}</p>}
        </SaidHere>
        {work && isGoing && <div><SecondaryButton type="button" disabled={stopping} onClick={() => void store.stop()} data-own-stop="">{t(stopping ? 'studio.map.questions.work.stopping' : 'studio.map.questions.work.stop')}</SecondaryButton></div>}
        {work?.state === 'failed' && <Notice><span className="wrap-anywhere" data-own-failed="">{t('studio.map.questions.work.failed')} {written(work.message ?? '')}</span></Notice>}
        {isUnread(company, work) && <Notice>{t('studio.ready.own.unread')}</Notice>}
        <Problem error={error} problemOf={systemProblem} />
      </div>

      {choice.fields.length > 0 && ways.map((way) => <FieldList key={way} way={way} choice={choice} own={own} action={action} system={system} left={read?.more ?? 0} isRead={read !== null} onChange={onChange} />)}
      {read && choice.fields.length === 0 && <p className="text-label-sm" data-own-none="">{t('studio.ready.own.noFields', { system })}</p>}
      <SaidHere>{missing.length > 0 && <p className="text-label-sm wrap-anywhere" data-own-missing={missing.length}>{t('studio.ready.own.missing', { system, list: missing.map((title) => written(title)).join(', ') })}</p>}</SaidHere>
      <ByHand system={system} own={own} choice={choice} disabled={choice.kind === '' && by !== null} isOpen={places !== null && place === null} onAdd={(field) => onChange(withWritten(choice, field, ways))} />
      {problem !== null && <p role="alert" className="text-label-sm text-destructive" data-own-problem="">{problem}</p>}
    </section>
  )
}

/** Nobody to ask: what is missing at each Runtime. */
function NoSystem({ places: { systems, others }, system, runtimesHref }: { places: StudioSystemsPlaces; system: string; runtimesHref: string }) {
  const { t } = useTranslation()
  // one that knows other systems lacks this one
  const known = [...new Map(systems.map(({ runtimeId, runtime }) => [runtimeId, { runtimeId, runtime, why: 'no_system' as const }])).values()]
  const all = [...known, ...others]
  return (
    <div className="flex min-w-0 flex-col gap-2 text-label-sm" data-own-no-system={all.length}>
      <p>{t('studio.ready.own.none', { system })}</p>
      {all.length > 0 && <ul role="list" className="flex min-w-0 list-disc flex-col gap-1 ps-5">{all.map(({ runtimeId, runtime, why }) => <li key={runtimeId} className="wrap-anywhere" data-why={why}>{t(`studio.ready.own.runtime.${why}`, { runtime, system })}</li>)}</ul>}
      <p><ShellLink href={runtimesHref} className={LINK}>{t('studio.map.questions.database.runtimes')}</ShellLink></p>
    </div>
  )
}

interface KindOfRecordProps {
  system: string
  title: string | undefined
  kinds: CompanyKinds | null
  kind: string
  /** Nobody can list the kinds: one goes by its address. */
  isAddress: boolean
  disabled: boolean
  onKind(kind: string): void
}
/** An action for any kind of record is made for one of them: its fields belong to no other. */
function KindOfRecord({ system, title, kinds, kind, isAddress, disabled, onKind }: KindOfRecordProps) {
  const { t } = useTranslation()
  const id = useId()
  const isListed = kinds !== null && kinds.kinds.some((one) => one.kind === kind)
  const [isWriting, setWriting] = useState(false)
  const [text, setText] = useState(kind)
  const label = title ?? t('studio.ready.own.kind')
  const byName = kinds === null || isWriting || (kind !== '' && !isListed)
  const commit = () => onKind(text.trim())
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {kinds && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-kind`} className={LABEL}>{label}</label>
          <select id={`${id}-kind`} value={byName ? OTHER : kind} disabled={disabled} onChange={({ target }) => { setWriting(target.value === OTHER); setText(''); onKind(target.value === OTHER ? '' : target.value) }} aria-describedby={`${id}-kind-hint`} className={`${CONTROL} h-9`} data-own-kind="">
            <option value="" disabled>{t('studio.ready.own.kind.first')}</option>
            {kinds.kinds.map((one) => <option key={one.kind} value={one.kind}>{one.title === one.kind ? written(one.kind) : t('studio.ready.own.kind.named', { title: written(one.title), kind: written(one.kind) })}</option>)}
            <option value={OTHER}>{t('studio.ready.own.kind.other')}</option>
          </select>
          <p id={`${id}-kind-hint`} className="text-label-sm text-secondary">{t('studio.ready.own.kind.hint')}{kinds.more > 0 && ` ${t('studio.ready.own.kinds.more', { count: kinds.more, number: formatNumber(kinds.more) })}`}</p>
        </div>
      )}
      {byName && (
        <TextField
          id={`${id}-name`} label={kinds ? t('studio.ready.own.kind.name') : label} dir="ltr" value={text} disabled={disabled} maxLength={STUDIO_SYSTEMS_LIMITS.name} autoComplete="off" autoCapitalize="none" spellCheck={false}
          hint={isAddress ? t('studio.ready.own.kind.hint') : t('studio.ready.own.kind.nameHint', { system })} onChange={({ target }) => setText(target.value)} onBlur={commit} onKeyDown={(event: KeyboardEvent) => { if (event.key === 'Enter') { event.preventDefault(); commit() } }} data-own-kind-name=""
        />
      )}
    </div>
  )
}

interface FieldListProps extends Pick<OwnFieldsProps, 'choice' | 'own' | 'action' | 'system' | 'onChange'> {
  way: OwnWay
  /** Fields that had no room in the answer. */
  left: number
  isRead: boolean
}
function FieldList({ way, choice, own, action, system, left, isRead, onChange }: FieldListProps) {
  const { t } = useTranslation()
  const id = useId()
  const [words, setWords] = useState('')
  const [rows, setRows] = useState(ROWS)
  const chosen = way === 'input' ? choice.takes : choice.gives
  const all = useMemo(() => {
    const needs = (one: OwnField) => way === 'input' && own.isNew === true && one.isNeeded === true
    return choice.fields
      .map((field) => ({ field, why: whyNotOwn(field, way, own), isNeeded: needs(field), text: `${field.title}\n${field.name}`.normalize('NFC').toLowerCase() }))
      // what a new record needs first, and what nobody can choose at the end
      .toSorted((a, b) => Number(b.isNeeded && b.why === null) - Number(a.isNeeded && a.why === null) || Number(a.why !== null) - Number(b.why !== null) || a.field.title.localeCompare(b.field.title))
  }, [choice.fields, own, way])
  const wanted = useDeferredValue(words).normalize('NFC').trim().toLowerCase()
  const found = wanted === '' ? all : all.filter(({ text }) => text.includes(wanted))
  const filledBy = (name: string) => { const by = Object.entries(own.filled ?? {}).find(([, there]) => there === name)?.[0]; return by === undefined ? '' : (action.input.properties[by]?.title ?? by) }
  return (
    <fieldset aria-describedby={`${id}-count`} className="flex min-w-0 flex-col gap-2" data-own-list={way}>
      <legend className={`${LABEL} mb-1.5`}>{t(way === 'input' ? 'studio.ready.own.choose.input' : 'studio.ready.own.choose.output')}</legend>
      <label htmlFor={`${id}-find`} className="sr-only">{t('studio.ready.own.find')}</label>
      <input
        id={`${id}-find`} type="search" dir="auto" value={words} maxLength={200} autoComplete="off" placeholder={t('studio.ready.own.find')} className={`${CONTROL} h-9`} data-own-find=""
        onChange={({ target }) => { setWords(target.value); setRows(ROWS) }} onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }}
      />
      <p id={`${id}-count`} role="status" className="text-label-sm text-secondary" data-own-found={found.length}>
        {t('studio.ready.own.found', { count: found.length, number: formatNumber(found.length) })} {t('studio.ready.own.chosen', { count: chosen.size, number: formatNumber(chosen.size) })}
      </p>
      <ul role="list" className="flex max-h-80 min-w-0 flex-col divide-y divide-border overflow-y-auto rounded-lg border border-border bg-background empty:hidden">
        {found.slice(0, rows).map(({ field, why, isNeeded }) => (
          <li key={field.name} data-own-field={field.name} data-why-not={why ?? undefined}>
            <label className="flex min-w-0 cursor-pointer items-start gap-2 px-3 py-2 text-label-sm hover:bg-fill-hover has-disabled:cursor-default">
              <input type="checkbox" checked={chosen.has(field.name)} disabled={why !== null} value={field.name} onChange={({ target }) => onChange(chooseOwn(choice, way, field.name, target.checked))} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]" />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="wrap-anywhere"><span dir="auto" className="font-medium">{written(field.title)}</span>{isNeeded && <span className="text-secondary"> {t('studio.ready.needed')}</span>}</span>
                <span className="text-secondary wrap-anywhere">{aboutField(t, field)}{field.name !== field.title && <> · <bdi dir="ltr">{written(field.name)}</bdi></>}</span>
                {field.about && <span dir="auto" className="text-secondary wrap-anywhere">{written(field.about)}</span>}
                {why !== null && <span className="text-secondary">{t(`studio.ready.own.why.${why}`, { field: filledBy(field.name) })}</span>}
              </span>
            </label>
          </li>
        ))}
      </ul>
      {found.length > rows && <MoreButton type="button" reading={false} onMore={() => setRows(rows + ROWS)} className="self-start" data-own-more="">{t('studio.ready.own.more', { number: formatNumber(found.length - rows) })}</MoreButton>}
      {left > 0 && <p className="text-label-sm text-secondary" data-own-left={left}>{t('studio.ready.own.left', { count: left, number: formatNumber(left), system })}</p>}
      {!isRead && <p className="text-label-sm text-secondary">{t('studio.ready.own.notRead', { system })}</p>}
    </fieldset>
  )
}

/** "One of a list: Gold, Silver, Bronze and 4 more". */
function aboutField(t: TFunction, { type, choices = [], hasMoreChoices, most, to = [] }: OwnField): string {
  const kind = t(`studio.ready.own.type.${type}`)
  if (type === 'text' && most !== undefined && most > 0) return t('studio.ready.own.type.textUpTo', { count: most, number: formatNumber(most) })
  const names = type === 'record' ? to : choices.map(({ title }) => title)
  if (names.length === 0) return kind
  const [list, more] = [names.slice(0, SOME_CHOICES).map((name) => written(name)).join(', '), names.length - SOME_CHOICES]
  const named = t('studio.ready.own.choices', { kind, list })
  return hasMoreChoices ? t('studio.ready.own.choicesMany', { named }) : more > 0 ? t('studio.ready.own.choicesMore', { named, count: more, number: formatNumber(more) }) : named
}

interface ByHandProps {
  system: string
  own: OwnFieldsFacts
  choice: OwnChoice
  /** Nobody has said yet for which kind of record. */
  disabled: boolean
  /** There is no other way. */
  isOpen: boolean
  onAdd(field: OwnField): void
}
function ByHand({ system, own, choice, disabled, isOpen, onAdd }: ByHandProps) {
  const { t } = useTranslation()
  const id = useId()
  const [name, setName] = useState('')
  const [title, setTitle] = useState('')
  const [type, setType] = useState<(typeof BY_HAND)[number]>('text')
  const [isAsked, setIsAsked] = useState(false)
  const first = useRef<HTMLDivElement>(null)
  const field: OwnField = { name: name.trim(), title: title.trim() || name.trim(), type }
  const filled = waysOf(own).includes('input') && whyNotOwn(field, 'input', own) === 'filled'
  const wrong = field.name === '' ? null : fieldNameProblem(field.name) ?? (choice.fields.some((one) => one.name === field.name) ? t('studio.ready.own.write.there') : filled ? t('studio.ready.own.write.filled') : null)
  const add = () => {
    if (disabled) return
    if (field.name === '' || wrong !== null) {
      setIsAsked(true)
      first.current?.querySelector('input')?.focus()
      return
    }
    onAdd(field)
    setName('')
    setTitle('')
    setIsAsked(false)
    first.current?.querySelector('input')?.focus()
  }
  // this form is part of another one, which Enter would send
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement) || event.nativeEvent.isComposing) return
    event.preventDefault()
    add()
  }
  return (
    <details open={isOpen || undefined} className="min-w-0" data-own-by-hand="">
      <summary className={`${LABEL} cursor-pointer rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-accent`}>{t('studio.ready.own.write')}</summary>
      <div ref={first} onKeyDown={onKeyDown} className="mt-3 flex min-w-0 flex-col gap-3">
        {disabled && <p className="text-label-sm text-secondary">{t('studio.ready.own.write.kindFirst')}</p>}
        <TextField
          id={`${id}-name`} label={t('studio.ready.own.write.name')} hint={t('studio.ready.own.write.nameHint', { system })} dir="ltr" value={name} disabled={disabled} maxLength={PACKAGE_LIMITS.fieldName + 1} autoComplete="off" autoCapitalize="none" spellCheck={false}
          onChange={({ target }) => setName(target.value)} error={wrong ?? (isAsked && field.name === '' ? t('studio.ready.own.write.noName') : null)} data-own-write-name=""
        />
        <TextField id={`${id}-title`} label={t('studio.ready.own.write.title')} dir="auto" value={title} disabled={disabled} maxLength={PACKAGE_LIMITS.title} autoComplete="off" onChange={({ target }) => setTitle(target.value)} data-own-write-title="" />
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-type`} className={LABEL}>{t('studio.ready.own.write.type')}</label>
          <select id={`${id}-type`} value={type} disabled={disabled} onChange={({ target }) => setType(target.value as typeof type)} className={`${CONTROL} h-9`} data-own-write-type="">
            {BY_HAND.map((one) => <option key={one} value={one}>{t(`studio.ready.own.type.${one}`)}</option>)}
          </select>
        </div>
        <div><SecondaryButton type="button" disabled={disabled} onClick={add} data-own-write-add="">{t('studio.ready.own.write.add')}</SecondaryButton></div>
      </div>
    </details>
  )
}
