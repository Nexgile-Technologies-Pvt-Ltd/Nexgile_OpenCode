/**
 * "Choose from Jira" (CNX-7, docs/agents/connect-studio.md): the states, projects and lists that a company has in one of its systems, for a field of
 * a step, a start, a read or an action. A connected Runtime says which there are. Whoever has none writes the name, as before.
 */
import { useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AppFacts } from '@nexgile/agent-spec/apps'
import type { ChoiceHere } from '@nexgile/agent-spec/forms'
import { lookedFor, written } from '@nexgile/agent-spec/signs'
import type { CompanyChoices } from '@nexgile/agent-spec/studio-link'
import type { StudioSystem } from '@nexgile/platform-client'
import { useMoreLines } from '@nexgile/ui/page-search'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { MoreButton, SaidHere } from '../changes/parts'
import { CONTROL } from '../form/inputs'
import { focusLater, type TakeFocus } from '../meanwhile'
import { HowItGoes, placeOf, useAsked, WhoIsAsked } from './asked'
import { askedFor, chooseOne, chosenIn, isSame, knownWith, neededFor, notNamed } from './choosing'
import { keptChoices, placeKey, type ChoiceAsked, type Company } from './company-fields'

const LABEL = 'text-label-sm font-medium text-foreground'
const ROWS = 50

export interface ChooseDialogProps {
  company: Company
  here: ChoiceHere
  facts: AppFacts
  /** What stands in the field. */
  value: unknown
  onTake(chosen: string[]): void
  onClose(): void
}

export function ChooseDialog({ company, here, facts, value, onTake, onClose }: ChooseDialogProps) {
  const { t } = useTranslation()
  const { app, choice: of, isMany, within } = here
  const { name: system, choices = {} } = facts
  const titleOf = (one: string | null) => (one !== null && choices[one]?.title) || one || ''
  const [known, setKnown] = useState<Readonly<Record<string, string>>>(within)
  const [chosen, setChosen] = useState(() => chosenIn(value))
  /** What has to be said first, and what of it the package does not say. */
  const missing = useMemo(() => neededFor(facts, of).filter((one) => !Object.hasOwn(within, one)), [facts, of, within])
  const next = missing.find((one) => !Object.hasOwn(known, one)) ?? of
  const question = useMemo(() => askedFor(facts, next, known), [facts, next, known])

  const canAnswer = useCallback((one: StudioSystem) => one.app === app && [...missing, of].every((id) => one.choices.includes(id)), [app, missing, of])
  const asked = useAsked(company, canAnswer)
  const { place, store, work, isGoing } = asked
  const answerTo = (one: ChoiceAsked | null) => (place && one ? keptChoices(company, place, one) : null)
  const answer = answerTo(question)
  const list = next === of ? answer : null

  const box = useRef<HTMLDivElement>(null)
  const moving = useRef<TakeFocus | null>(null)
  /** Somebody goes through the entries of a field with the keyboard: each one is asked for, and the focus stays where they are. */
  const isAtFirst = useRef(false)
  const ask = useCallback(() => {
    if (!place || !question || isGoing) return
    moving.current = isAtFirst.current ? null : focusLater()
    void store.ask({ do: 'choices', ...placeOf(place), of: question.of, within: { ...question.within } })
  }, [place, question, isGoing, store])
  // Whoever opens this wants to see them. After a failure the person says when to try again, and after they have stopped it too.
  const tried = useRef<string | null>(null)
  const key = place && question && JSON.stringify([placeKey(place), question])
  const isStopped = work?.state === 'stopped'
  useEffect(() => {
    if (key === null || tried.current === key || isGoing) return
    tried.current = key
    if (answer !== null) moving.current = isAtFirst.current ? null : focusLater()
    else if (!isStopped) ask()
  }, [key, answer, ask, isGoing, isStopped])
  // the person goes on where the answer is, unless they do something else by now
  useEffect(() => {
    const target = answer && moving.current && box.current?.querySelector<HTMLElement>(list ? '[data-choose-find]' : `[data-choose-first="${CSS.escape(next)}"]`)
    if (!target) return
    moving.current!(target)
    moving.current = null
  }, [answer, list, next])

  /** Another question. One that is on its way goes on, because its answer is kept, and the new one follows it. */
  const turnTo = (change: () => void) => {
    isAtFirst.current = true
    if (!isGoing) { store.forget(); tried.current = null }
    change()
  }
  const save = () => {
    const before = chosenIn(value)
    if (chosen.length === before.length && chosen.every((one, index) => one === before[index])) onClose()
    else onTake(chosen)
  }
  const says = Object.keys(choices[of]?.within ?? {}).filter((one) => Object.hasOwn(within, one))
  return (
    <SettingsDialog
      name="choose-from" title={t('studio.ready.choose.title', { system, what: titleOf(of) })} description={t('studio.ready.choose.about', { system })} wide="lg" scrollBody onClose={onClose} onSubmit={save}
      actions={<><SecondaryButton onClick={onClose}>{t('common.cancel')}</SecondaryButton>{(asked.places === null || place) && <PrimaryButton type="submit" disabled={list === null} data-choose-take="">{t('studio.ready.choose.take')}</PrimaryButton>}</>}
    >
      <div ref={box} className="flex min-w-0 flex-col gap-3" data-choose={of} data-app={app}>
        <WhoIsAsked asked={{ ...asked, isGoing: false }} app={app} system={system} none={t('studio.ready.choose.none', { system })} runtimesHref={company.runtimesHref} onPlace={(to) => turnTo(() => { setKnown(within); asked.setPlace(to) })} />
        {says.map((one) => <p key={one} className="text-label-sm wrap-anywhere" data-choose-within={one}>{t('studio.ready.choose.within', { what: titleOf(one) })} <bdi className="font-medium">{written(within[one]!)}</bdi></p>)}
        {missing.map((one) => {
          const named = answerTo(askedFor(facts, one, known))
          return named && <First key={one} id={one} title={titleOf(one)} what={titleOf(of)} system={system} named={named} value={known[one] ?? ''} onChoose={(to) => turnTo(() => setKnown(knownWith(facts, known, one, to)))} />
        })}
        <HowItGoes asked={asked} words={(work) => t('studio.ready.choose.work', { runtime: work.runtime, system, what: titleOf(work.of) })} />
        {place && !isGoing && <div><SecondaryButton type="button" onClick={() => { isAtFirst.current = false; ask() }} data-choose-again="">{t('studio.map.questions.database.lookAgain')}</SecondaryButton></div>}
        {list && <Named system={system} what={titleOf(of)} list={list} chosen={chosen} isMany={isMany} onChoose={setChosen} />}
      </div>
    </SettingsDialog>
  )
}

/** The project whose states are wanted. It is asked for here only, and does not go into the package. */
function First({ id: of, title, what, system, named, value, onChoose }: { id: string; title: string; what: string; system: string; named: CompanyChoices; value: string; onChoose(value: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  if (named.choices.length === 0) return <p className="text-label-sm" data-choose-empty={of}>{t('studio.ready.choose.empty', { system, what: title })}</p>
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className={LABEL}>{title}</label>
      <select id={id} value={value} onChange={({ target }) => onChoose(target.value)} aria-describedby={`${id}-hint`} className={`${CONTROL} select-long-label h-9`} data-choose-first={of}>
        <option value="" disabled>{t('studio.ready.own.kind.first')}</option>
        {named.choices.map((one) => <option key={one.value} value={one.value}>{one.about ? t('studio.ready.own.kind.named', { title: written(one.title), kind: written(one.about) }) : written(one.title)}</option>)}
      </select>
      <p id={`${id}-hint`} className="text-label-sm text-secondary">{t('studio.ready.choose.first', { what })}{named.more > 0 && ` ${t('studio.ready.choose.left', { count: named.more, number: formatNumber(named.more), system })}`}</p>
    </div>
  )
}

interface NamedProps {
  system: string
  what: string
  list: CompanyChoices
  chosen: readonly string[]
  isMany: boolean
  onChoose(chosen: string[]): void
}
function Named({ system, what, list: { choices, more }, chosen, isMany, onChoose }: NamedProps) {
  const { t } = useTranslation()
  const id = useId()
  const [words, setWords] = useState('')
  const [rows, setRows] = useMoreLines(ROWS)
  const wanted = lookedFor(useDeferredValue(words).trim())
  const all = useMemo(() => choices.map((one) => ({ ...one, text: lookedFor(`${one.title}\n${one.value}\n${one.about ?? ''}`) })), [choices])
  const found = wanted === '' ? all : all.filter(({ text }) => text.includes(wanted))
  // They stay in the list after they are taken out, so that a wrong click can be taken back
  const [others] = useState(() => notNamed(chosen, choices))
  const row = (value: string, title: string, about: string) => {
    const isChosen = chosen.some((one) => isSame(one, value))
    return (
      <li key={value} data-choice={value}>
        <label className="flex min-w-0 cursor-pointer items-start gap-2 px-3 py-2 text-label-sm hover:bg-fill-hover">
          <input
            type={isMany ? 'checkbox' : 'radio'} name={`${id}-choice`} value={value} checked={isChosen} onChange={({ target }) => onChoose(isMany ? chooseOne(chosen, value, target.checked) : [value])}
            className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]"
          />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span dir="auto" className="font-medium wrap-anywhere">{written(title)}</span>
            {(about !== '' || value !== title) && <span className="text-secondary wrap-anywhere">{about !== '' && <bdi>{written(about)}</bdi>}{about !== '' && value !== title && ' · '}{value !== title && <bdi dir="ltr">{written(value)}</bdi>}</span>}
          </span>
        </label>
      </li>
    )
  }
  return (
    <fieldset aria-describedby={`${id}-count`} className="flex min-w-0 flex-col gap-2" data-choose-list={choices.length}>
      <legend className={`${LABEL} mb-1.5`}>{what}</legend>
      {choices.length === 0 ? <p id={`${id}-count`} role="status" className="text-label-sm" data-choose-empty="">{t('studio.ready.choose.empty', { system, what })}</p> : (
        <>
          <label htmlFor={`${id}-find`} className="sr-only">{t('studio.ready.choose.find')}</label>
          <input
            id={`${id}-find`} type="search" dir="auto" value={words} maxLength={200} autoComplete="off" placeholder={t('studio.ready.choose.find')} className={`${CONTROL} h-9`} data-choose-find=""
            onChange={({ target }) => { setWords(target.value); setRows(ROWS) }} onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }}
          />
          <p id={`${id}-count`} role="status" className="text-label-sm text-secondary" data-choose-found={found.length}>
            {t('studio.ready.choose.found', { count: found.length, number: formatNumber(found.length) })}{isMany && ` ${t('studio.ready.own.chosen', { count: chosen.length, number: formatNumber(chosen.length) })}`}
          </p>
        </>
      )}
      <ul role="list" className="flex max-h-80 min-w-0 flex-col divide-y divide-border overflow-y-auto rounded-lg border border-border bg-background empty:hidden">
        {wanted === '' && others.map((one) => row(one, one, t('studio.ready.choose.notNamed', { system })))}
        {found.slice(0, rows).map(({ value, title, about }) => row(value, title, about ?? ''))}
      </ul>
      {found.length > rows && <MoreButton type="button" reading={false} onMore={() => setRows(rows + ROWS)} className="self-start" data-choose-more="">{t('studio.ready.own.more', { number: formatNumber(found.length - rows) })}</MoreButton>}
      <SaidHere>{more > 0 && <p className="text-label-sm text-secondary" data-choose-left={more}>{t('studio.ready.choose.left', { count: more, number: formatNumber(more), system })}</p>}</SaidHere>
    </fieldset>
  )
}
