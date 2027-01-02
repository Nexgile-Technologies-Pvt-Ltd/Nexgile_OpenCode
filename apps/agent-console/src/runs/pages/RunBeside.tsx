/**
 * One run beside the list (SEE-2, #2195): what it began with, what came out, what the judges say and its numbers, without leaving the list. The arrow keys go
 * through the runs of the list. In a narrow window it lies over the page, as a dialog.
 */
import type { Json } from '@nexgile/agent-runtime/contracts'
import { serverNow } from '@nexgile/ui/server-clock'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import type { Texts } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { resultText, scoreIn, worstFirst } from '../../quality/results.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Icon } from '../../ui/Icon.tsx'
import { Link } from '../../ui/Link.tsx'
import { openDialog } from '../../ui/open-dialog.ts'
import { visible } from '../../ui/outside.ts'
import { KnownPart, MayCome } from '../../ui/Page.tsx'
import { SeverityMark } from '../../ui/SeverityMark.tsx'
import { sizeOf } from '../../ui/size.ts'
import { useHeard } from '../../ui/Voice.tsx'
import { type ColumnId, columnName, type Row } from '../arranged.ts'
import type { Filter } from '../filter.ts'
import { nameOfRun } from '../name.ts'
import { timesIn } from '../times.ts'
import type { RunEventView } from '../types.ts'
import type { Fact, Words } from '../words.ts'
import { RunCell } from './RunCell.tsx'
import { useWords } from './useWords.ts'

const EVERY_MS = 5_000
/** An event never changes. */
const NEVER_MS = 86_400_000
/** What stands below each other, when the run has it. */
const FACTS = ['state', 'error', 'worked', 'waited', 'first_word', 'tokens', 'tokens_thinking', 'cost', 'tools', 'models', 'begun', 'started_by', 'person', 'mark', 'tags', 'cost_centre', 'choices', 'channel', 'language', 'files'] as const satisfies readonly ColumnId[]
const OF_ALL_ROLES: ReadonlySet<ColumnId> = new Set(['cost', 'person', 'mark', 'tags', 'cost_centre'])
/** Here an arrow key does something of its own. */
const OWN_KEYS = 'input, select, textarea, dialog:not([data-run-beside]), [role="separator"], [data-scrolls], [contenteditable]'

export interface RunBesideProps {
  area: AreaOfMe
  run: string
  isBeside: boolean
  /** It sees the runs of everybody, with their costs and their tags. */
  seesAll: boolean
  /** Judges look at the runs of this area, and this person may read what they say. */
  hasScores: boolean
  timeZone: string
  /** Null: none any more. `isOther`: another one in its place, so "back" does not go through all of them. */
  onOpen(run: string | null, isOther?: boolean): void
  /** The row of the list that it stands for adds up so many runs: a conversation, or a case. */
  ofMany: number
  /** The list of the runs that this filter finds. */
  pathOf(filter: Filter): string
}

/** The runs that stand in the list, from the top to the bottom. */
const runsOfList = (): string[] => [...new Set([...document.querySelectorAll<HTMLElement>('[data-run]')].map(({ dataset }) => dataset.run!))]
const lookButton = (run: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-look="${CSS.escape(run)}"]`)

function aroundOf(run: string): { before: string | null; after: string | null } {
  const all = runsOfList()
  const at = all.indexOf(run)
  // it stands on another page of the list, or below a row that is closed: then the way goes in from the top
  return at < 0 ? { before: null, after: all[0] ?? null } : { before: all[at - 1] ?? null, after: all[at + 1] ?? null }
}

export function RunBeside(props: RunBesideProps) {
  const { run, isBeside, onOpen } = props
  const [around, setAround] = useState(aroundOf(run))
  // the list goes on while the run stands here
  useEffect(() => {
    const now = aroundOf(run)
    if (now.before !== around.before || now.after !== around.after) setAround(now)
  })
  const go = (way: 'before' | 'after'): void => {
    const next = aroundOf(run)[way]
    if (next === null) return
    const button = lookButton(next)
    // whoever goes through the list with the keyboard stands in the row that they see
    if (document.activeElement?.closest('[data-row]')) button?.focus({ preventScroll: true })
    button?.closest('[data-row]')?.scrollIntoView({ block: 'nearest' })
    onOpen(next, true)
  }
  const close = (): void => {
    onOpen(null, true)
    lookButton(run)?.focus()
  }
  const keys = useRef({ go, close })
  keys.current = { go, close }
  useEffect(() => {
    const press = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      const isUp = event.key === 'ArrowUp'
      if (event.key === 'Escape' && isBeside && !document.querySelector('dialog[open], details[open]')) return keys.current.close()
      if ((!isUp && event.key !== 'ArrowDown') || (event.target as Element).closest?.(OWN_KEYS) || document.querySelector('dialog:modal:not([data-run-beside])')) return
      event.preventDefault()
      keys.current.go(isUp ? 'before' : 'after')
    }
    document.addEventListener('keydown', press)
    return () => document.removeEventListener('keydown', press)
  }, [isBeside])
  const inside = (id: string, leave: () => void) => <Inside key={run} {...props} id={id} around={around} onGo={go} onClose={leave} />
  return isBeside ? <Aside inside={inside} onClose={close} /> : <Over inside={inside} onClose={close} />
}

interface PlaceProps {
  inside(id: string, close: () => void): ReactNode
  onClose(): void
}

function Aside({ inside, onClose }: PlaceProps) {
  const id = useId()
  return (
    <section aria-labelledby={id} data-run-beside className="flex max-h-[calc(100dvh-2rem)] min-w-0 flex-col rounded-lg border bg-paper">
      {inside(id, onClose)}
    </section>
  )
}

function Over({ inside, onClose }: PlaceProps) {
  const id = useId()
  const { voice } = useConsole()
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => openDialog(dialog.current, voice), [])
  return (
    <dialog ref={dialog} data-run-beside aria-labelledby={id} onClose={onClose} className="my-auto ms-auto me-2 w-[calc(100%-1rem)] max-w-md overflow-hidden rounded-xl border border-subtle bg-floating p-0 text-foreground shadow-elev-3">
      <div className="flex max-h-[calc(var(--seen,100dvh)-1rem)] flex-col">{inside(id, () => dialog.current?.close())}</div>
    </dialog>
  )
}

interface InsideProps extends RunBesideProps {
  id: string
  around: { before: string | null; after: string | null }
  onGo(way: 'before' | 'after'): void
  onClose(): void
}

function Inside({ area, run, ofMany, seesAll, hasScores, timeZone, id, around, onGo, onClose, pathOf }: InsideProps) {
  const texts = useTexts()
  const { t, language } = texts
  const params = { area: area.id }
  const facts = useAnswer('runs.rows', { params, query: { search: run, limit: 1 } }, { every: EVERY_MS })
  const row = facts.data?.rows.find((one) => one.run.id === run)
  const known = useAnswer('runs.get', { params: { ...params, run } }, { every: EVERY_MS })
  const name = known.data && visible(nameOfRun(known.data))
  const now = new Date(serverNow()).toISOString()
  const times = timesIn(language, timeZone, known.data?.createdAt ?? now, known.data?.lastEventAt ?? now)
  useHeard(() => (name === undefined ? null : t('runs.panel.heard', { name, state: t(`runs.state.${known.data!.state}`) })), { when: run, isAnswer: true })
  return (
    <>
      <div className="flex shrink-0 items-start gap-1 border-b border-subtle py-3 ps-4 pe-2">
        <h2 id={id} className="min-w-0 flex-1 pt-1.5 text-label-lg font-semibold wrap-anywhere">
          <span className="sr-only">{t('runs.panel.title')} </span>
          <bdi>{name ?? '…'}</bdi>
        </h2>
        {(['before', 'after'] as const).map((way) => (
          <Button key={way} title={t(`runs.panel.${way}`)} aria-label={t(`runs.panel.${way}`)} aria-disabled={around[way] === null || undefined} onClick={() => onGo(way)} className={`shrink-0 border-transparent bg-transparent px-2 ${around[way] === null ? 'cursor-default opacity-40' : ''}`}>
            <Icon name="down" className={way === 'before' ? 'rotate-180' : ''} />
          </Button>
        ))}
        <Button title={t('runs.panel.close')} aria-label={t('runs.panel.close')} onClick={onClose} className="shrink-0 border-transparent bg-transparent px-2">
          <Icon name="cross" />
        </Button>
      </div>
      <div data-scrolls tabIndex={0} role="group" aria-labelledby={id} className="min-h-0 space-y-4 overflow-y-auto overscroll-contain px-4 py-3 text-label">
        {ofMany > 1 && <p className="text-secondary">{t('runs.panel.newest', { count: ofMany })}</p>}
        <KnownPart known={known} isSecond>
          {known.data && <Values area={area.id} run={known.data} times={times} conversation={row?.conversation ?? null} />}
        </KnownPart>
        {row ? (
          <dl className="grid grid-cols-[minmax(6rem,auto)_minmax(0,1fr)] gap-x-4 gap-y-1.5">
            {FACTS.filter((fact) => (seesAll || !OF_ALL_ROLES.has(fact)) && isTold(row, fact)).map((fact) => (
              <div key={fact} className="contents">
                <dt className="text-secondary">{columnName(texts, fact)}</dt>
                <dd className="min-w-0 break-words tabular-nums">
                  <RunCell column={fact} row={row} by="run" times={times} others={NONE_ELSE} />
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <MayCome known={facts} />
        )}
        {hasScores && <Judges area={area.id} run={run} />}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-t border-subtle px-4 py-3 text-label">
        <Link to={areaPath(area.id, 'runs', run)} className="inline-flex min-h-9 items-center font-semibold underline underline-offset-2 pointer-coarse:min-h-11">
          {t('runs.panel.open')}
        </Link>
        {row && (
          <Link to={pathOf(row.conversation ? { conversation: row.conversation.id } : { case: row.caseId })} className="inline-flex min-h-9 items-center underline underline-offset-2 pointer-coarse:min-h-11">
            {t(row.conversation ? 'runs.panel.conversation' : 'runs.panel.case')}
          </Link>
        )}
      </div>
    </>
  )
}
const NONE_ELSE: ReadonlySet<ColumnId> = new Set()

/** What is not there needs no line here. In the table it needs its place. */
function isTold({ run, numbers, ...row }: Row, fact: (typeof FACTS)[number]): boolean {
  switch (fact) {
    case 'state': case 'begun': case 'started_by': return true
    case 'error': return row.errorCodes.length > 0
    case 'worked': return numbers.worked !== null
    case 'waited': return (numbers.waited ?? 0) > 0
    case 'first_word': case 'tokens': return row.models.length > 0
    case 'tokens_thinking': return (numbers.tokens_thinking ?? 0) > 0
    case 'cost': return Number(row.costUsd ?? 0) > 0
    case 'tools': return row.tools.length > 0
    case 'models': return row.models.length > 0
    // whoever has started it is said already
    case 'person': return row.people.some(({ id }) => id !== run.startedBy.id)
    case 'mark': return row.marks !== null && row.marks.good + row.marks.bad > 0
    case 'tags': return row.tags.length > 0
    case 'cost_centre': return row.costCentres.length > 0
    case 'choices': return row.choices.length > 0
    case 'channel': return row.channels.some((one) => one !== '-')
    case 'language': return row.languages.some((one) => one !== '-')
    case 'files': return row.files > 0
  }
}

type Got = Parameters<typeof useWords>[1] & { id: string; package: string; events: number; state: string; endedAt: string | null }

/** What the run began with, and what came out of it: from its first event and its last one. */
function Values({ area, run, times, conversation }: { area: string; run: Got; times: Parameters<typeof useWords>[3]; conversation: Row['conversation'] }) {
  const texts = useTexts()
  const params = { area, run: run.id }
  const isOver = run.endedAt !== null
  const first = useAnswer('runs.events', { params, query: { limit: 1 } }, { every: NEVER_MS })
  const last = useAnswer('runs.events', { params, query: { after: Math.max(run.events - 1, 0), limit: 1 } }, { every: NEVER_MS, waits: !isOver || run.events < 2 })
  const words = useWords(area, run, { people: {}, keys: {} } as never, times)
  const [began, ended] = [first.data?.events[0], last.data?.events[0]] as Array<RunEventView | undefined>
  // an answer in a conversation begins with the numbers of its messages, which say nothing to a person
  const ofTalk = ({ title, agentTitle }: NonNullable<Row['conversation']>): Fact => ({ label: columnName(texts, 'conversation'), values: [{ name: '', value: title ?? agentTitle }] })
  // whoever may not read a conversation hears that once, not once for the question and once for the answer
  const isSaid = began?.event.type === 'run.started' && ended !== undefined && notShown(texts, began) !== null && notShown(texts, began) === notShown(texts, ended)
  return (
    <>
      <MayCome known={first} />
      {isOver && run.events > 1 && <MayCome known={last} />}
      {began?.event.type === 'run.started' && <Shown view={began} words={words} fact={(event) => (conversation === null ? words.fact('runs.fact.input', event.input) : ofTalk(conversation))} isQuote />}
      {ended?.event.type === 'run.finished' && !isSaid && <Shown view={ended} words={words} fact={(event) => words.fact('runs.fact.output', event.output)} />}
    </>
  )
}

const notShown = ({ t, language }: Texts, { values, bytes }: RunEventView): string | null => (values === 'shown' ? null : t(`runs.values.${values}`, { size: sizeOf(language, bytes ?? 0) }))

function Shown({ view, words, fact: factOf, isQuote = false }: { view: RunEventView; words: Words; fact(event: { input: Json; output: Json }): Fact | null; isQuote?: boolean }) {
  const texts = useTexts()
  const fact = view.values === 'shown' ? factOf(view.event as never) : null
  const hidden = notShown(texts, view)
  if (hidden !== null) return <p className="text-secondary">{hidden}</p>
  if (fact === null) return null
  return (
    <div>
      <h3 className="mb-1 font-semibold">{fact.label}</h3>
      {fact.values.length === 1 ? (
        <p className={`wrap-anywhere whitespace-pre-line ${isQuote ? 'border-s-2 border-subtle ps-3' : ''}`}>
          <bdi>{visible(fact.values[0]!.value)}</bdi>
        </p>
      ) : (
        <dl className="grid grid-cols-[minmax(6rem,auto)_minmax(0,1fr)] gap-x-4 gap-y-1">
          {fact.values.map(({ name, value }) => (
            <div key={name} className="contents">
              <dt className="text-secondary wrap-anywhere">{visible(name)}</dt>
              <dd className="min-w-0 wrap-anywhere">
                <bdi>{visible(value)}</bdi>
              </dd>
            </div>
          ))}
        </dl>
      )}
      {fact.more && <p className="text-secondary">{fact.more}</p>}
    </div>
  )
}

/** What the judges say about it, the worst first. */
function Judges({ area, run }: { area: string; run: string }) {
  const texts = useTexts()
  const { t, language } = texts
  const { data } = useAnswer('quality.run', { params: { area, run } })
  const judged = data?.judged.filter(({ judges }) => judges.length > 0) ?? []
  if (judged.length === 0) return null
  return (
    <div>
      <h3 className="mb-1 font-semibold">{t('runs.panel.judges')}</h3>
      {judged.map(({ package: name, agent, agentTitle, score, judges }) => (
        <div key={`${name}/${agent}`} className="mb-2 last:mb-0">
          <p>
            {judged.length > 1 && `${visible(agentTitle ?? agent)}: `}
            {score !== null && t('quality.result.score', { score: scoreIn(language, score) })}
          </p>
          <ul>
            {worstFirst(judges).map((judge) => (
              <li key={judge.id} className="wrap-anywhere">
                {visible(judge.title)}: <span className="font-medium">{resultText(texts, judge)}</span> {judge.severity !== null && <SeverityMark severity={judge.severity} />}
                {judge.reason !== null && <bdi className="block text-secondary">{visible(judge.reason)}</bdi>}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}
