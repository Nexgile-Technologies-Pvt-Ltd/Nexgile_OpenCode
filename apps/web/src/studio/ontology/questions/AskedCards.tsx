/**
 * What agents may be asked, as it was drawn (DAT-4): a table with its columns and what may be done with each, the numbers that are worked out
 * from its rows, and which rows each role sees. Everything of the entry that is not here stands in the part "As it stands in the file".
 */
import { useId, useMemo, useRef, type ReactNode, type Ref } from 'react'
import { Check, TriangleAlert } from 'lucide-react'
import { KNOWN_ANSWER } from '@nexgile/agent-ontology/entry'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioAsked, StudioAskedNumber } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { formatDay, formatNumber } from '../../../format'
import { ShellLink } from '../../../shell/ShellLink'
import { MoreButton } from '../../changes/parts'
import { useKeptOpen } from '../../kept-place'
import { CARD, SECTION_TITLE } from '../../layout'
import { titlesOfColumns } from '../entry-words'
import { entryName } from '../entry-name'
import type { MapEntry, MapKey } from '../map-entry'
import { useMapText } from '../map-text'
import { LINK } from '../parts'
import { isWaiting } from './asked-store'
import { clockWords, columnsOf, numberWords, placeOfTable, rolesOf, rowsWords, wordsTwice, type ColumnRow } from './asked-words'

/** More columns than this are folded in, so that what comes behind them is found. */
const MOST_COLUMNS = 40
const NUMBERS = 6
const HEAD = 'px-3 py-2 text-start text-label-sm font-medium text-secondary'
const CELL = 'px-3 py-2.5 align-top'

export interface CardsProps {
  entry: MapEntry
  asked: StudioAsked | null
  heading: Ref<HTMLHeadingElement>
  hrefOf(key: MapKey): string
  /** The state of the entry and the button that approves it. */
  beside: ReactNode
  /** Opens the form at this field. Missing for whoever may not change the entry. */
  onAnswer?: ((field: string | null) => void) | undefined
}

export function TableCards({ entry, asked, heading, hrefOf, beside, onAnswer }: CardsProps) {
  const t = useMapText()
  const id = useId()
  const { table, connection, rows } = placeOfTable(entry)
  const titles = titlesOfColumns(entry.content)
  const numbers = (asked?.numbers ?? []).filter(({ object }) => object === entry.id)
  const description = typeof entry.content.description === 'string' ? entry.content.description : null
  return (
    <>
      <section aria-labelledby={id} className={CARD} data-asked-table={entry.id}>
        <header className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
            <h2 id={id} ref={heading} tabIndex={-1} dir="auto" className="text-title font-semibold outline-none wrap-anywhere">{entryName(entry)}</h2>
            <p className="text-label-sm text-secondary wrap-anywhere" data-table-place="">
              {table !== null && <bdi dir="ltr">{written(table)}</bdi>} {connection !== null && t('studio.map.questions.table.in', { connection: written(connection) })}{rows && <span data-table-rows={rows.rows}> · {rowsWords(t, rows)}</span>}
            </p>
            <Standing content={entry.content} owner={entry.owner} />
          </div>
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{beside}</div>
        </header>
        {asked?.tables.find((one) => one.id === entry.id)?.checks === 'failed' && <NotRight text={t('studio.map.questions.list.wrongTable')} />}
        {description && <p dir="auto" className="whitespace-pre-line text-label wrap-anywhere">{written(description)}</p>}
        <TwoMeanings entry={entry} asked={asked} />
        <Columns entry={entry} asked={asked} hrefOf={hrefOf} onAnswer={onAnswer} />
      </section>
      <div className="grid min-w-0 items-start gap-4 @[54rem]:grid-cols-2">
        <Numbers numbers={numbers} titles={titles} table={entryName(entry)} hrefOf={hrefOf} />
        <Roles entry={entry} titles={titles} />
      </div>
    </>
  )
}

/** The columns of a table, each with what it means and what may be done with it. */
export function Columns({ entry, asked, hrefOf, onAnswer }: Pick<CardsProps, 'entry' | 'asked' | 'hrefOf' | 'onAnswer'>) {
  const t = useMapText()
  const columns = columnsOf(t, entry, asked)
  const [isWhole, setIsWhole] = useKeptOpen('entry.columns')
  /** The button goes away with its press. */
  const columnsArea = useRef<HTMLDivElement>(null)
  const shown = isWhole || columns.length <= MOST_COLUMNS ? columns : columns.slice(0, MOST_COLUMNS)
  return (
    <>
      <div ref={columnsArea} className="min-w-0 overflow-x-auto rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" tabIndex={0} role="group" aria-label={t('studio.map.questions.table.columns')}>
        <table className="w-full min-w-[38rem] border-collapse text-label-sm" data-asked-columns={columns.length}>
          <thead>
            <tr className="border-b border-border">
              <th scope="col" className={`${HEAD} w-[18%]`}>{t('studio.map.questions.column.name')}</th>
              <th scope="col" className={`${HEAD} w-[22%]`}>{t('studio.map.questions.column.title')}</th>
              <th scope="col" className={HEAD}>{t('studio.map.questions.column.means')}</th>
              <th scope="col" className={`${HEAD} w-[18%]`}>{t('studio.map.questions.column.may')}</th>
            </tr>
          </thead>
          <tbody>{shown.map((column) => <Column key={column.name} column={column} hrefOf={hrefOf} onAnswer={onAnswer} />)}</tbody>
        </table>
      </div>
      {shown.length < columns.length && <MoreButton reading={false} onMore={() => { setIsWhole(true); focusSoon(() => columnsArea.current) }} className="self-start" data-more-columns="">{t('studio.map.questions.table.all', { count: columns.length, number: formatNumber(columns.length) })}</MoreButton>}
    </>
  )
}

/** Who answers for the table, since when, and by which clock its days begin. A number says it with its other words. */
function Standing({ content, owner }: Pick<MapEntry, 'content' | 'owner'>) {
  const t = useMapText()
  const { from } = (content.valid ?? {}) as { from?: unknown }
  const clock = clockWords(t, content)
  if (owner === null && typeof from !== 'string' && clock === null) return null
  return (
    <p className="text-label-sm text-secondary wrap-anywhere" data-table-owner={owner ?? ''}>
      {[owner !== null && t('studio.map.questions.number.owner', { owner: written(owner.replace(/^(role|person):/, '')) }), typeof from === 'string' && t('studio.map.questions.table.from', { day: formatDay(from) }), clock].filter(Boolean).join(' ')}
    </p>
  )
}

/** Whoever asks for such a word gets one of the two, and the answer does not look wrong. The check of the package says it too, and only once the entries are approved. */
function TwoMeanings({ entry, asked }: Pick<CardsProps, 'entry' | 'asked'>) {
  const t = useMapText()
  const words = useMemo(() => (asked ? wordsTwice(entry, asked) : []), [entry, asked])
  if (words.length === 0) return null
  return (
    <ul role="list" className="flex min-w-0 flex-col gap-1 text-label-sm" data-two-meanings={words.length}>
      {words.map(({ word, here, there, isNumber }) => (
        <li key={word} className="flex items-start gap-1.5"><TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-info" /><span dir="auto" className="min-w-0 wrap-anywhere">{t(isNumber ? 'studio.map.questions.list.twoMeaningsNumber' : 'studio.map.questions.list.twoMeaningsTable', { word: written(word), here: written(here), there: written(there) })}</span></li>
      ))}
    </ul>
  )
}

const CHIP = 'inline-flex rounded-full px-2.5 py-0.5 font-medium'
function Rights({ may }: Pick<ColumnRow, 'may'>) {
  const t = useMapText()
  if (may === null) return <span className={`${CHIP} border border-dashed border-[color:var(--border-control)] text-secondary`} data-may="unsaid">{t('studio.map.questions.may.unsaid')}</span>
  if (may === 'never' || may.length === 0) return <span className={`${CHIP} bg-destructive/10 text-destructive`} data-may="never">{t('studio.map.questions.may.never')}</span>
  return <span className={`${CHIP} bg-success-tint text-success`} data-may={may.join(' ')}>{may.map((one, index) => t(index === 0 ? `studio.map.questions.may.${one}` : `studio.map.questions.mayToo.${one}`)).join(', ')}</span>
}

function Column({ column: { name, column, title, may, isPersonal, links, says, open }, hrefOf, onAnswer }: { column: ColumnRow } & Pick<CardsProps, 'hrefOf' | 'onAnswer'>) {
  const t = useMapText()
  return (
    <tr className="border-b border-border last:border-b-0" data-asked-column={name}>
      <th scope="row" dir="ltr" className={`${CELL} text-start font-normal wrap-anywhere`}>{column}</th>
      <td dir="auto" className={`${CELL} wrap-anywhere`}>{title}</td>
      <td dir="auto" className={`${CELL} wrap-anywhere`}>
        {links.map(({ id, title: other }) => <span key={id} className="me-1">{t('studio.map.questions.column.linkTo')} <ShellLink href={hrefOf({ kind: 'object', id })} className={LINK}><bdi>{other}</bdi></ShellLink>.</span>)}
        {isPersonal && <span className="me-1 font-medium">{t('studio.map.questions.column.personal')}</span>}
        {says.join(' ')}
        {open.map((point, index) => <span key={index} className="mt-1 block text-secondary" data-column-point={point.kind}>{written(point.text)}{onAnswer && point.kind !== 'warning' && <button type="button" onClick={() => onAnswer(point.field ?? null)} className={`${LINK} ms-1`} data-answer-point={point.field ?? ''}>{t(point.kind === 'question' ? 'studio.map.point.answer' : 'studio.map.point.correct')}</button>}</span>)}
      </td>
      <td className={CELL}><Rights may={may} /></td>
    </tr>
  )
}

function Roles({ entry, titles }: { entry: MapEntry; titles: ReadonlyMap<string, string> }) {
  const t = useMapText()
  const id = useId()
  const roles = rolesOf(t, entry.content, titles)
  return (
    <section aria-labelledby={id} className={CARD} data-asked-roles={roles.length}>
      <h3 id={id} className={SECTION_TITLE}>{t('studio.map.questions.rows.title')}</h3>
      <table className="w-full border-collapse text-label-sm">
        <thead><tr className="border-b border-border"><th scope="col" className={`${HEAD} w-1/2`}>{t('studio.map.questions.rows.who')}</th><th scope="col" className={HEAD}>{t('studio.map.questions.rows.rows')}</th></tr></thead>
        <tbody>
          {roles.map(({ who, rows, sees }, index) => (
            <tr key={index} className="border-b border-border" data-role-sees={sees}><th scope="row" dir="auto" className={`${CELL} text-start font-normal wrap-anywhere`}>{who}</th><td dir="auto" className={`${CELL} wrap-anywhere`}>{rows}</td></tr>
          ))}
          <tr data-role-sees="none"><th scope="row" className={`${CELL} text-start font-normal`}>{t(roles.length === 0 ? 'studio.map.questions.rows.everybody' : 'studio.map.questions.rows.others')}</th><td className={CELL}>{t('studio.map.questions.rows.none')}</td></tr>
        </tbody>
      </table>
    </section>
  )
}

function Numbers({ numbers, titles, table, hrefOf }: { numbers: readonly StudioAskedNumber[]; titles: ReadonlyMap<string, string>; table: string; hrefOf: CardsProps['hrefOf'] }) {
  const t = useMapText()
  const [many, setMany] = useKeptOpen('entry.numbers')
  if (numbers.length === 0) {
    return <section className={CARD} data-asked-numbers="0"><h3 className={SECTION_TITLE}>{t('studio.map.questions.list.numbers')}</h3><p className="text-label-sm text-secondary">{t('studio.map.questions.number.none')}</p></section>
  }
  const shown = many ? numbers : numbers.slice(0, NUMBERS)
  return (
    <div className="flex min-w-0 flex-col gap-4" data-asked-numbers={numbers.length}>
      {shown.map((number) => (
        <article key={number.id} aria-label={written(number.title)} className={CARD} data-asked-number={number.id}>
          <header className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <h3 dir="auto" className={SECTION_TITLE}><ShellLink href={hrefOf({ kind: 'number', id: number.id })} className="hover:text-accent">{written(number.title)}</ShellLink></h3>
            <span className="flex flex-wrap items-center gap-2"><OneMeaning /><span className={`text-label-sm ${number.state === 'approved' ? 'text-success' : 'text-secondary'}`} data-number-state={number.state}>{t(isWaiting(number) && number.state !== 'outdated' ? 'studio.map.questions.waits' : `studio.map.state.${number.state}`)}</span></span>
          </header>
          <NumberSays number={number} titles={titles} table={table} />
        </article>
      ))}
      {shown.length < numbers.length && <MoreButton reading={false} onMore={() => setMany(true)} className="self-start">{t('studio.map.more', { number: formatNumber(numbers.length - shown.length) })}</MoreButton>}
    </div>
  )
}

export function OneMeaning() {
  const t = useMapText()
  return <span className="rounded-full bg-accent-tint px-2.5 py-0.5 text-label-sm font-medium text-accent">{t('studio.map.kind.number')}</span>
}

/** The last checks did not pass for the entry as it is now. What they found stands below, with the automatic checks. */
const NotRight = ({ text }: { text: string }) => (
  <p className="flex items-start gap-1.5 text-label-sm font-medium text-destructive" data-not-right=""><TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />{text}</p>
)

/** How a number is worked out, and what else is said about it. */
function NumberSays({ number, titles, table, isRight = false }: { /** The last check worked the known answer out, and the database gave the same. */ isRight?: boolean;  number: Pick<StudioAskedNumber, 'says' | 'also' | 'owner' | 'checks'>; titles: ReadonlyMap<string, string>; table: string }) {
  const t = useMapText()
  const { formula, where, also, owner, day, known, unit } = numberWords(t, number, titles)
  return (
    <>
      <p dir="auto" className="min-w-0 rounded-md border border-border bg-sunken px-3 py-2.5 font-mono text-label-sm whitespace-pre-line wrap-anywhere" data-number-formula="">
        {t('studio.map.questions.number.of', { formula, table })}{where !== null && `\n${t('studio.map.questions.number.where', { condition: where })}`}
      </p>
      <p dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-number-says="">
        {[
          also && t('studio.map.questions.number.also', { words: also }),
          unit && known === null && t('studio.map.questions.number.unit', { unit }),
          day && t('studio.map.questions.number.day', { day }),
          owner && t('studio.map.questions.number.owner', { owner }),
          known ? t('studio.map.questions.number.known', { answer: known }) : t('studio.map.questions.number.knownNone'),
        ].filter(Boolean).join(' ')}
      </p>
      {isRight && known && <p className="flex items-start gap-1.5 text-label-sm font-medium text-success" data-known-right=""><Check aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth={2.5} />{t('studio.map.questions.number.right')}</p>}
      {number.checks === 'failed' && <NotRight text={t('studio.map.questions.list.wrongNumber')} />}
    </>
  )
}

/** A number that is open: what the drawing shows beside its table, with the table that it is worked out from. */
export function NumberCard({ entry, asked, heading, hrefOf, beside }: CardsProps) {
  const t = useMapText()
  const id = useId()
  const { content } = entry
  const object = typeof content.object === 'string' ? content.object : null
  const table = asked?.tables.find((one) => one.id === object)
  const titles = new Map(table?.columns.flatMap(({ name, title }) => (title === null ? [] : [[name, title] as const])))
  const number = { says: content, also: Array.isArray(content.also) ? content.also.filter((one): one is string => typeof one === 'string') : [], owner: entry.owner, checks: asked?.numbers.find((one) => one.id === entry.id)?.checks ?? null }
  const description = typeof content.description === 'string' ? content.description : null
  return (
    <section aria-labelledby={id} className={CARD} data-asked-number={entry.id}>
      <header className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
          <h2 id={id} ref={heading} tabIndex={-1} dir="auto" className="text-title font-semibold outline-none wrap-anywhere">{entryName(entry)}</h2>
          {object !== null && <p className="text-label-sm text-secondary wrap-anywhere">{t('studio.map.questions.number.from')} {table ? <ShellLink href={hrefOf({ kind: 'object', id: table.id })} className={LINK}><bdi>{written(table.title)}</bdi></ShellLink> : <bdi>{written(object)}</bdi>}</p>}
        </div>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2"><OneMeaning />{beside}</div>
      </header>
      {description && <p dir="auto" className="whitespace-pre-line text-label wrap-anywhere">{written(description)}</p>}
      <TwoMeanings entry={entry} asked={asked} />
      <NumberSays number={number} titles={titles} table={written(table?.title ?? object ?? '…')} isRight={entry.checks?.results.some(({ name, outcome }) => name === KNOWN_ANSWER && outcome === 'passed')} />
    </section>
  )
}
