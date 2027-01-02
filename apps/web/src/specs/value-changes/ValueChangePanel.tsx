/**
 * SOU-3: the panel **A value changed**: what is another one now and who decided it, every other place that still has the old one with its
 * sentence, and what a person does about them. What means the same is ticked; nobody has to press anything. Its words are `model.ts`.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Check } from 'lucide-react'
import { focusSoon, isFocusLost } from '@nexgile/ui/focus-soon'
import type { ValueChange, ValueChangeAction, ValueChangePlace, ValueChangeSummary } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { navigateShell } from '../../shell/router'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { SpecDocumentContext } from '../editor/registries'
import { workItemPath } from '../paths'
import {
  canTick, codeFiles, codePlaces, countWords, decidedWords, filePlaces, firstTicks, flagIds, goesOut, inOrder, isAsking, isBusy, otherIds, otherWriting, placeHref, placeName, ruleIs, sentenceParts, stateOf, textPlaces, ticksAfter,
  titleOf, wayWords, withValueChange, type ProjectAt,
} from './model'
import { useValueChange, type OpenValueChange, type ValuesClient } from './use-value-changes'
import './value-changes.css'

export const VALUE_TITLE_ID = 'value-change-title'

interface PanelProps {
  client: ValuesClient
  ctx: SpecDocumentContext
  at: ProjectAt
  changeId: string
  /** What else changed on this page and waits. */
  others: readonly ValueChangeSummary[]
  /** So many more wait and are not among them. */
  more: number
  /** The place whose words are not in the text any more. */
  missed: string | null
  onPick(changeId: string): void
  onActed(): void
  /** The person did something here: this one stays, also when nothing of it waits any more. */
  onUse(): void
  onGo(place: ValueChangePlace): void
}

export function ValueChangePanel({ client, ctx, at, changeId, others, more, missed, onPick, onActed, onUse, onGo }: PanelProps) {
  const { t } = useTranslation()
  const open = useValueChange(client, ctx, changeId, onActed)
  const { state } = open
  return (
    <section className="value-change" aria-labelledby={VALUE_TITLE_ID} data-value-change={changeId}>
      {others.length > 0 && <Others others={others} more={more} onPick={onPick} />}
      {state.status === 'ready' ? (
        <Change open={open} change={state.change} ctx={ctx} at={at} missed={missed} onUse={onUse} onGo={onGo} />
      ) : (
        <>
          <h2 id={VALUE_TITLE_ID} tabIndex={-1}>{t('specs.frame.value')}</h2>
          {state.status === 'loading' ? <SkeletonRows rows={5} label={t('specs.valueChange.loading')} /> : <SpecsProblemNotice problem={state.problem} onRetry={state.problem.gone ? undefined : open.retry} />}
        </>
      )}
    </section>
  )
}

/** More than one thing changed on this page. */
function Others({ others, more, onPick }: { others: readonly ValueChangeSummary[]; more: number; onPick(id: string): void }) {
  const { t } = useTranslation()
  return (
    <nav aria-label={t('specs.valueChange.others')} className="value-change-others">
      <p>{t('specs.valueChange.others')}</p>
      <ul>
        {others.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              onClick={() => {
                onPick(c.id)
                focusSoon(() => document.getElementById(VALUE_TITLE_ID))
              }}
            >
              <bdi>{titleOf(c, t)}</bdi>
              {c.counts.open > 0 && <span>{t('specs.valueChange.count.open', { count: c.counts.open, number: formatNumber(c.counts.open) })}</span>}
            </button>
          </li>
        ))}
      </ul>
      {more > 0 && <p data-value-changes-more={more}>{t('specs.valueChange.othersMore', { count: more, number: formatNumber(more) })}</p>}
    </nav>
  )
}

const NOTHING: ReadonlySet<string> = new Set()

function Change({ open, change, ctx, at, missed, onUse, onGo }: { open: OpenValueChange; change: ValueChange; ctx: SpecDocumentContext; at: ProjectAt } & Pick<PanelProps, 'missed' | 'onUse' | 'onGo'>) {
  const { t } = useTranslation()
  const places = useMemo(() => inOrder(textPlaces(change), ctx.documentId), [change, ctx.documentId])
  const code = codePlaces(change)
  const files = filePlaces(change)
  /** What the person ticked or cleared stays so; what an agent says meanwhile ticks the others. */
  const [own, setOwn] = useState<{ ticked: ReadonlySet<string>; touched: ReadonlySet<string> }>({ ticked: NOTHING, touched: NOTHING })
  const ticked = useMemo(() => ticksAfter(places, own.ticked, own.touched), [places, own])
  const tick = (id: string, isOn: boolean) => {
    onUse()
    setOwn((was) => ({ ticked: new Set(isOn ? [...was.ticked, id] : [...was.ticked].filter((one) => one !== id)), touched: new Set([...was.touched, id]) }))
  }
  const { allowed } = change
  const isWriting = isBusy(change)
  const isLocked = isWriting || open.busy !== null
  const changes = places.filter((p) => ticked.has(p.id)).map((p) => p.id)
  const flags = flagIds(places, ticked)
  const others = otherIds(places, ticked)
  /** Nobody read them: whoever looked through the list ticks them all at once. */
  const tickable = places.filter((p) => canTick(p) && p.state === 'open' && p.means !== 'other').map((p) => p.id)
  const untold = tickable.filter((id) => !ticked.has(id))
  const act = (action: ValueChangeAction, ids: readonly string[] = []) => {
    onUse()
    void open.act(action, ids).then((isDone) => isDone && setOwn((was) => ({ ticked: was.ticked, touched: new Set([...was.touched].filter((id) => !ids.includes(id))) })))
  }
  // the button that was pressed may be gone with what it did
  const buttons = useRef<HTMLDivElement>(null)
  const wasWriting = useRef(isWriting)
  useEffect(() => {
    if (wasWriting.current && !isWriting && isFocusLost()) focusSoon(() => buttons.current?.querySelector<HTMLElement>('button:not(:disabled)') ?? document.getElementById(VALUE_TITLE_ID))
    wasWriting.current = isWriting
  }, [isWriting])

  const first = firstTicks(places)
  const isAll = changes.length > 1 && changes.length === first.size && changes.every((id) => first.has(id)) && first.size === places.filter((p) => p.means === 'same' && p.state === 'open' && canTick(p)).length
  const n = { count: changes.length, number: formatNumber(changes.length) }
  const isSame = change.state !== 'changing' && change.state !== 'going_back'
  const way = isSame ? wayWords(places, ticked, t) : null
  const outcome = outcomeOf(change, t)
  return (
    <>
      <header className="value-change-head">
        <h2 id={VALUE_TITLE_ID} tabIndex={-1} dir="auto">{titleOf(change, t)}</h2>
        <p>
          <bdi>{decidedWords(change, t)}</bdi>{' '}
          {change.documentId !== ctx.documentId && <><bdi>{t('specs.valueChange.changedOn', { name: change.documentTitle })}</bdi>{' '}</>}
          {countWords(change, t).join(' ')}
        </p>
        {change.kind === 'rule' && <Rule change={change} />}
      </header>
      {outcome && <p role="status" data-press-result="" className="value-change-outcome" data-tone={outcome.tone}>{outcome.words}</p>}
      {change.meaning === 'silent' && allowed.includes('change') && untold.length > 1 && (
        <SecondaryButton
          className="value-change-tick-all" disabled={isLocked} data-value-tick-all
          onClick={() => {
            onUse()
            setOwn((was) => ({ ticked: new Set([...was.ticked, ...untold]), touched: new Set([...was.touched, ...untold]) }))
          }}
        >
          {t('specs.valueChange.act.tickAll', { count: tickable.length, number: formatNumber(tickable.length) })}
        </SecondaryButton>
      )}
      {places.length > 0 && (
        <ul className="value-change-places" aria-label={t('specs.valueChange.places')} aria-busy={isAsking(change)} data-value-places={places.length}>
          {places.map((place) => (
            <Place
              key={place.id} place={place} change={change} ctx={ctx} at={at} isTicked={ticked.has(place.id)} isLocked={isLocked} isMissed={missed === place.id}
              onTick={(isOn) => tick(place.id, isOn)} onGo={onGo}
            />
          ))}
        </ul>
      )}
      {change.more > 0 && <p className="value-change-note">{t('specs.valueChange.more', { count: change.more, number: formatNumber(change.more) })}</p>}
      {change.hidden > 0 && <p className="value-change-note">{t('specs.valueChange.hidden', { count: change.hidden, number: formatNumber(change.hidden) })}</p>}
      <SpecsProblemNotice problem={open.problem} />
      <div ref={buttons} className="value-change-buttons">
        {allowed.includes('change') && (
          <PrimaryButton disabled={isLocked || changes.length === 0} onClick={() => act('change', changes)} data-value-act="change">
            {changes.length === 0 ? t('specs.valueChange.act.changeNone') : t(isAll ? 'specs.valueChange.act.changeAll' : 'specs.valueChange.act.change', n)}
          </PrimaryButton>
        )}
        {allowed.includes('flag') && <SecondaryButton disabled={isLocked || flags.length === 0} onClick={() => act('flag', flags)} data-value-act="flag">{t('specs.valueChange.act.flag', { count: flags.length })}</SecondaryButton>}
        {allowed.includes('back') && <SecondaryButton disabled={isLocked} onClick={() => act('back')} data-value-act="back">{t('specs.valueChange.act.back')}</SecondaryButton>}
        {allowed.includes('other') && others.length > 0 && !isAsking(change) && (
          <SecondaryButton disabled={isLocked} onClick={() => act('other', others)} data-value-act="other">{t('specs.valueChange.act.other', { count: others.length, number: formatNumber(others.length) })}</SecondaryButton>
        )}
      </div>
      {way && allowed.includes('change') && <p className="value-change-note" data-value-way>{way}</p>}
      {files.length > 0 && <Files change={change} places={files} at={at} />}
      {code.length > 0 && <Code change={change} places={code} at={at} isLocked={isLocked} isMaking={open.busy === 'item'} onMake={() => act('item')} />}
    </>
  )
}

/** The words of the rule: as it was and as it is, or the ones that it has. */
function Rule({ change }: { change: ValueChange }) {
  const { t } = useTranslation()
  if (ruleIs(change) !== 'other') return <blockquote dir="auto">{change.was}</blockquote>
  return (
    <dl className="value-change-rule">
      <div data-value-rule="was"><dt>{t('specs.valueChange.ruleWas')}</dt><dd dir="auto">{change.was}</dd></div>
      <div data-value-rule="now"><dt>{t('specs.valueChange.ruleNow')}</dt><dd dir="auto">{change.now}</dd></div>
    </dl>
  )
}

const OUTCOME_KEYS = { changed: 'specs.valueChange.outcome.changed', suggested: 'specs.valueChange.outcome.suggested', flagged: 'specs.valueChange.outcome.flagged' } as const
/** What became of all of it, in one sentence; null while it only waits. */
function outcomeOf(change: ValueChange, t: TFunction): { words: string; tone: 'good' | 'wait' } | null {
  const { counts } = change
  const said = (key: keyof typeof OUTCOME_KEYS) => (counts[key] > 0 ? t(OUTCOME_KEYS[key], { count: counts[key], number: formatNumber(counts[key]) }) : null)
  const done = [said('changed'), said('suggested'), said('flagged')].filter(Boolean).join(' ')
  if (change.state === 'changing') return { words: [t('specs.valueChange.outcome.changing'), done].filter(Boolean).join(' '), tone: 'wait' }
  if (change.state === 'going_back') return { words: t('specs.valueChange.outcome.goingBack'), tone: 'wait' }
  if (change.error) return { words: [t('specs.valueChange.outcome.stopped'), done].filter(Boolean).join(' '), tone: 'wait' }
  if (change.state === 'back') return { words: t('specs.valueChange.outcome.back'), tone: 'good' }
  if (change.state === 'over') return { words: t('specs.valueChange.outcome.over'), tone: 'good' }
  return done === '' ? null : { words: done, tone: change.state === 'open' ? 'wait' : 'good' }
}

interface PlaceProps {
  place: ValueChangePlace
  change: ValueChange
  ctx: SpecDocumentContext
  at: ProjectAt
  isTicked: boolean
  isLocked: boolean
  isMissed: boolean
  onTick(isOn: boolean): void
  onGo(place: ValueChangePlace): void
}
function Place({ place, change, ctx, at, isTicked, isLocked, isMissed, onTick, onGo }: PlaceProps) {
  const { t } = useTranslation()
  const id = useId()
  const name = placeName(place, t, change.documentId)
  const { before, written, after } = sentenceParts(place)
  const now = otherWriting(place, change.kind)
  const state = stateOf(place, t, { isJudged: change.meaning !== 'silent' })
  const href = placeHref(place, change.id, at)
  const isOnThisPage = place.documentId === ctx.documentId && place.foundOn === 'page' && place.state !== 'suggested' && place.state !== 'flagged'
  const box = canTick(place)
  return (
    <li data-value-place={place.foundOn} data-means={place.means} data-state={place.state}>
      {box ? (
        <input type="checkbox" id={`${id}-box`} checked={isTicked} disabled={isLocked} aria-labelledby={`${id}-name`} aria-describedby={`${id}-words ${id}-state`} onChange={(event) => onTick(event.target.checked)} />
      ) : (
        <span className="value-change-no-box" aria-hidden="true">{place.state === 'changed' && <Check />}</span>
      )}
      <div>
        <label id={`${id}-name`} htmlFor={box ? `${id}-box` : undefined}><bdi>{name}</bdi></label>
        <p id={`${id}-words`} dir="auto">{before}<b>{written}</b>{after}</p>
        {now && <p className="value-change-now">{t('specs.valueChange.becomes')} <bdi>{now}</bdi></p>}
        {goesOut(place) && <p className="value-change-now">{t('specs.valueChange.goesOut')}</p>}
        <p id={`${id}-state`} className="value-change-state" data-tone={state?.tone}>{isMissed ? t('specs.valueChange.missed') : state?.words}</p>
      </div>
      {href && (
        <ShellLink
          href={href}
          className={`${SECONDARY_BUTTON_CLASS} value-change-look`}
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
            if (isOnThisPage) {
              event.preventDefault()
              onGo(place)
              return
            }
            // Back leads to this list again
            navigateShell(`${window.location.pathname}${withValueChange(window.location.search, change.id)}${window.location.hash}`, { replace: true })
          }}
        >
          {t('specs.valueChange.look')}<span className="sr-only"> {name}</span>
        </ShellLink>
      )}
    </li>
  )
}

/** The code is changed by whoever builds: here is where it stands, and the work item for it. */
/** The files of Knowledge that say what was true before. Nobody changes them: whoever reads the list knows which ones a later reader has to doubt. */
function Files({ change, places, at }: { change: ValueChange; places: readonly ValueChangePlace[]; at: ProjectAt }) {
  const { t } = useTranslation()
  const count = new Set(places.map((p) => p.objectId)).size
  return (
    <div className="value-change-code" data-value-files={count}>
      <p>{t('specs.valueChange.files.still', { count, number: formatNumber(count), value: change.was })}</p>
      <ul className="value-change-files">
        {places.map((p) => {
          const { before, written, after } = sentenceParts(p)
          const href = placeHref(p, change.id, at)
          const name = placeName(p, t)
          return (
            <li key={p.id}>
              {href ? <ShellLink href={href} className="text-accent underline"><bdi>{name}</bdi></ShellLink> : <bdi>{name}</bdi>}
              <p dir="auto">{before}<b>{written}</b>{after}</p>
              {p.means === 'unsure' && change.meaning !== 'silent' && <p>{t('specs.valueChange.state.unsure')}</p>}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function Code({ change, places, at, isLocked, isMaking, onMake }: { change: ValueChange; places: readonly ValueChangePlace[]; at: ProjectAt; isLocked: boolean; isMaking: boolean; onMake(): void }) {
  const { t } = useTranslation()
  const files = codeFiles(places)
  const { item } = change
  return (
    <div className="value-change-code" data-value-code={files.length}>
      <p>
        {change.kind === 'rule'
          ? t('specs.valueChange.code.rule', { count: files.length, number: formatNumber(files.length) })
          : t('specs.valueChange.code.value', { count: files.length, number: formatNumber(files.length), value: places[0]!.written })}{' '}
        {item?.itemKey
          ? <ShellLink href={workItemPath(at.orgSlug, at.projectKey, item.itemKey)} className="text-accent underline">{t('specs.valueChange.code.made', { key: item.itemKey })}</ShellLink>
          : item && t('specs.valueChange.code.proposed')}
      </p>
      <details>
        <summary>{t('specs.valueChange.code.lines', { count: places.length, number: formatNumber(places.length) })}</summary>
        <ul>{places.map((p) => <li key={p.id}><code dir="ltr">{`${p.path}:${p.line}`}</code> <span dir="auto">{p.sentence}</span></li>)}</ul>
      </details>
      {change.allowed.includes('item') && <SecondaryButton disabled={isLocked} onClick={onMake} data-value-act="item">{t(isMaking ? 'specs.valueChange.code.making' : 'specs.valueChange.code.make')}</SecondaryButton>}
    </div>
  )
}
