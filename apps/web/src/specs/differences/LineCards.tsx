/**
 * DFT-6: the cards of the list with their lines (docs/specs/drift-checks.md, "The list"). A line says the place, the question and what the
 * sides come to, what the agent thinks, and whom it waits for; its question leads to the difference, whose Next goes on through this list.
 *
 * Choosing: a click or Space takes one line; with Shift all from the last one to this one; the arrow keys go from box to box.
 */
import { useId, useLayoutEffect, useRef, type KeyboardEvent, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { DifferenceLine, DifferenceOverview } from '@nexgile/platform-client'
import { formatDate, formatDateTime, formatList, formatNumber, formatRelative } from '../../format'
import { initialsOf } from '../../initials'
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from '../../pages/page-parts'
import { useKeptLines } from '../../shell/kept-place'
import { ShellLink } from '../components/parts'
import { SPECS_LINK, SPECS_LINK_ACTION } from '../components/specs-styles'
import { differencePath, workItemPath } from '../paths'
import { problemKey } from './follows'
import { isChoosable, isWaiting, lineName, lineSays, opinionOf, orderOf, type LineCard, type OpinionTone } from './list-model'
import { becameOf } from './list-words'
import type { Words } from './model'
import { openInTurn, type Queue } from './queue'

type T = (key: string, values?: Record<string, unknown>) => string

export interface LineCardsProps {
  cards: readonly LineCard[]
  may: DifferenceOverview['may']
  chosen: ReadonlySet<string>
  orgSlug: string
  projectKey: string
  /** The reader can answer a single one; else the button of a requirement only opens it. */
  mayAnswer: boolean
  /** What is shown waits: there is something to choose and to decide. */
  isOpenView: boolean
  /** What **Next** goes through on the page of one that is opened here: these lines, and in the views of what waits also what comes. */
  goesThrough: Queue['of']
  /** An answer is on its way: nothing is chosen meanwhile. */
  isStill: boolean
  onChoose(number: number, isRange: boolean): void
  onChooseAll(numbers: readonly number[], isOn: boolean): void
}

/** So many lines of a card are there at once; the others are one press away. */
const FIRST_LINES = 4
const PRESS = 'min-h-8 px-3 py-1 text-label-sm no-underline max-sm:min-h-11 pointer-coarse:min-h-11'

export function LineCards(props: LineCardsProps) {
  const { cards, chosen, onChoose } = props
  const box = useRef<HTMLDivElement>(null)
  const [opened, setOpened] = useKeptLines('cards')
  const lastCard = useRef<number | null>(null)
  const order = orderOf(cards)
  // lines that come above, and the bar that comes when the first one is chosen, do not take away what the person is at
  const hasBar = chosen.size > 0
  useLayoutEffect(() => {
    const at = document.activeElement
    if (at instanceof HTMLInputElement && box.current?.contains(at)) at.scrollIntoView({ block: 'nearest' })
  }, [opened, hasBar])
  const choose = (at: number) => (number: number, isRange: boolean) => {
    // what a range takes in is there to be read
    if (isRange && lastCard.current !== null) {
      const [from, to] = [Math.min(lastCard.current, at), Math.max(lastCard.current, at)]
      if (from < to) setOpened((was) => new Set([...was, ...cards.slice(from, to).map((c) => c.id)]))
    }
    lastCard.current = at
    onChoose(number, isRange)
  }
  return (
    <div ref={box} className="flex min-w-0 flex-col gap-4">
      {cards.map((card, at) => (
        <Card key={card.id} {...props} card={card} order={order} isOpened={opened.has(card.id)} onOpened={() => setOpened((was) => new Set([...was, card.id]))} onChoose={choose(at)} boxes={box} />
      ))}
    </div>
  )
}

type CardProps = Omit<LineCardsProps, 'cards'> & { card: LineCard; order: readonly number[]; isOpened: boolean; onOpened(): void; boxes: RefObject<HTMLDivElement | null> }

function Card({ card, isOpened, onOpened, ...props }: CardProps) {
  const { t } = useTranslation()
  const id = useId()
  const list = useRef<HTMLUListElement>(null)
  const { chosen, isOpenView, may, isStill, onChooseAll } = props
  const hasMore = !isOpened && card.lines.length > FIRST_LINES + 1
  const lines = hasMore ? card.lines.slice(0, FIRST_LINES) : card.lines
  const choosable = isOpenView ? card.lines.filter((l) => isChoosable(l, may)).map((l) => l.number) : []
  const isAll = choosable.length > 0 && choosable.every((n) => chosen.has(String(n)))
  const open = () => {
    onOpened()
    // the button is gone: on to the first line that came
    requestAnimationFrame(() => list.current?.children[FIRST_LINES]?.querySelector<HTMLElement>('input, a')?.focus())
  }
  return (
    <section aria-labelledby={`${id}-title`} className="@container min-w-0 rounded-xl border border-border bg-raised px-4 py-3 text-label-sm shadow-lift-1" data-line-card={card.id} data-count={card.lines.length}>
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1 pb-2">
        <h2 id={`${id}-title`} className="min-w-0 text-label font-semibold wrap-anywhere">{t(card.title.key, { ...card.title.values, n: formatNumber(card.lines.length) })}</h2>
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1 text-foreground/75">
          {card.note && <span data-card-note="">{noteWords(card.note, t)}</span>}
          {choosable.length > 1 && (
            <button type="button" disabled={isStill} onClick={() => onChooseAll(choosable, !isAll)} className={`${SPECS_LINK_ACTION} max-sm:min-h-11 pointer-coarse:min-h-11`} aria-describedby={`${id}-title`} data-choose-all={isAll ? 'none' : 'all'}>
              {t(isAll ? 'specs.differences.list.chooseNone' : 'specs.differences.list.chooseAll')}
            </button>
          )}
        </div>
      </div>
      <ul ref={list} className="min-w-0">
        {lines.map((line) => <Row key={line.number} {...props} line={line} withBox={choosable.length > 0} />)}
      </ul>
      {hasMore && (
        <button type="button" onClick={open} className={`${SPECS_LINK_ACTION} mt-1 min-h-9 border-0 text-foreground/75 max-sm:min-h-11 pointer-coarse:min-h-11`} data-card-more="">
          {t('specs.differences.list.moreLines', { count: card.lines.length - FIRST_LINES, n: formatNumber(card.lines.length - FIRST_LINES) })}
        </button>
      )}
    </section>
  )
}

const TONES: Record<OpinionTone, string> = { code: 'bg-success-tint text-success', text: 'bg-accent-tint text-accent', unsure: 'bg-foreground/[0.06] text-secondary' }

function Row({ line, chosen, order, may, orgSlug, projectKey, mayAnswer, isOpenView, goesThrough, isStill, onChoose, boxes, withBox }: Omit<CardProps, 'card' | 'isOpened' | 'onOpened'> & { line: DifferenceLine; withBox: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  // the box says a click of the mouse and of Space alike; whether Shift was held with Space not every browser tells it
  const isShift = useRef(false)
  const { number, question } = line
  const name = lineName(line) ?? t('specs.differences.list.hidden')
  const says = saysWords(line, t)
  const opinion = isWaiting(line) || line.beforeMerge ? opinionOf(line) : null
  const became = becameOf(line)
  const person = line.asked?.name ?? null
  const canChoose = withBox && isChoosable(line, may)
  const isAlone = isOpenView && line.group !== 'designs'
  const href = differencePath(orgSlug, projectKey, number)
  const follow = (event: React.MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
    event.preventDefault()
    openInTurn(orgSlug, projectKey, { of: goesThrough, numbers: order }, number)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === ' ') isShift.current = event.shiftKey
    if (event.altKey || event.ctrlKey || event.metaKey || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return
    event.preventDefault()
    const all = [...(boxes.current?.querySelectorAll<HTMLInputElement>('[data-line-choose]') ?? [])]
    all[all.indexOf(event.currentTarget) + (event.key === 'ArrowDown' ? 1 : -1)]?.focus()
  }
  return (
    <li className={`flex min-w-0 scroll-mb-40 items-start gap-2.5 border-t border-border py-2 **:scroll-mb-40 @3xl:items-baseline ${chosen.has(String(number)) && canChoose ? 'text-foreground' : ''}`} data-line={number} data-line-state={line.state} data-line-group={line.group}>
      {canChoose ? (
        <label className="-m-1.5 grid shrink-0 cursor-pointer place-items-center p-1.5 max-sm:-my-3 max-sm:-ms-3 max-sm:size-11 pointer-coarse:-my-3 pointer-coarse:-ms-3 pointer-coarse:size-11">
          <input
            type="checkbox"
            className="size-4 accent-accent-solid @3xl:translate-y-[3px]"
            checked={chosen.has(String(number))}
            aria-disabled={isStill || undefined}
            aria-label={t('specs.differences.list.choose1', { name, question })}
            onKeyDown={onKeyDown}
            onChange={() => {}}
            onClick={(event) => {
              const isRange = event.shiftKey || isShift.current
              isShift.current = false
              if (!isStill) onChoose(number, isRange)
            }}
            data-line-choose={number}
          />
        </label>
      ) : (
        withBox && <span aria-hidden="true" className="size-4 shrink-0" />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 @3xl:flex-row @3xl:items-baseline @3xl:gap-4">
        <span id={`${id}-name`} className="min-w-0 shrink-0 font-semibold wrap-anywhere @3xl:w-40 @5xl:w-52" dir="auto" data-line-name="">{name}</span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="min-w-0 wrap-anywhere">
            <ShellLink id={`${id}-question`} href={href} onClick={follow} className="font-normal underline-offset-2 hover:underline" dir="auto" data-line-open="">{question}</ShellLink>
            {says && <span className="text-foreground/80" data-line-says=""> {says}</span>}
          </span>
          {line.problem && isWaiting(line) && <span className="text-foreground/75 wrap-anywhere" data-line-problem={line.problem}>{t('specs.differences.list.failed')} {t(problemKey(line.problem))}</span>}
          {became && <Became became={became} itemKey={line.itemKey} orgSlug={orgSlug} projectKey={projectKey} />}
        </div>
        <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1.5">
          {opinion && (
            <span className="flex min-w-0 items-center gap-2" data-line-opinion={opinion.tone}>
              <span className="text-foreground/75">{t('specs.differences.list.agentThinks')}</span>
              <span className={`rounded-md border border-transparent px-2 py-0.5 font-medium ${TONES[opinion.tone]}`}>{t(opinion.key)}</span>
            </span>
          )}
          {isWaiting(line) && (
            <span className="flex min-w-0 items-center gap-1.5" data-line-asked={person ?? ''}>
              {person ? <span aria-hidden="true" title={person} className="inline-grid size-6 shrink-0 place-items-center rounded-full bg-[var(--accent-tint-strong)] text-[.625rem] font-semibold text-[color:var(--accent-text)]">{initialsOf(person)}</span> : null}
              <span className="sr-only">{person ? t('specs.differences.turn.person', { name: person }) : t('specs.differences.turn.nobody')}</span>
              <span className="text-foreground/75 tabular-nums" title={formatDateTime(line.since)}><span className="sr-only">{t('specs.differences.list.since')} </span>{formatRelative(line.since)}</span>
            </span>
          )}
          {isAlone && isWaiting(line) && (
            <ShellLink href={href} onClick={follow} className={`${line.waitsForMe && mayAnswer ? PRIMARY_BUTTON_CLASS : SECONDARY_BUTTON_CLASS} ${PRESS}`} aria-describedby={`${id}-name ${id}-question`} data-line-decide={mayAnswer ? 'decide' : 'open'}>
              {t(mayAnswer ? 'specs.differences.list.decide' : 'specs.differences.list.open')}
            </ShellLink>
          )}
        </div>
      </div>
    </li>
  )
}

/** "The code has to change. Eddie Editor, 3 Dec 2026. DEMO-12" */
function Became({ became: { words, by, at }, itemKey, orgSlug, projectKey }: { became: NonNullable<ReturnType<typeof becameOf>>; itemKey: string | null; orgSlug: string; projectKey: string }) {
  const { t } = useTranslation()
  return (
    <span className="flex min-w-0 flex-wrap gap-x-2 text-foreground/75" data-line-became={words.key.split('.').at(-1)}>
      <span className="font-medium text-foreground">{t(words.key, words.values)}</span>
      {at && <span title={formatDateTime(at)}>{[by, formatDate(at)].filter(Boolean).join(', ')}</span>}
      {itemKey && <ShellLink href={workItemPath(orgSlug, projectKey, itemKey)} className={SPECS_LINK} data-line-item={itemKey}>{itemKey}</ShellLink>}
    </span>
  )
}

function saysWords(line: DifferenceLine, t: T): string | null {
  const says = lineSays(line)
  if (says === null) return null
  if ('words' in says) return t(says.words.key, says.words.values)
  const values = formatList(says.either, { type: 'disjunction' })
  return says.more > 0 ? t('specs.differences.list.says.eitherMore', { values, count: says.more, n: formatNumber(says.more) }) : t('specs.differences.list.says.either', { values })
}

function noteWords({ key, values }: Words, t: T): string {
  return t(key, typeof values?.numbers === 'string' ? { ...values, numbers: formatList(values.numbers.split(',')) } : values)
}
