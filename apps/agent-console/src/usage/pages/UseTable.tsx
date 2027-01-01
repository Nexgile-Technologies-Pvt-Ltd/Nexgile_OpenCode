/**
 * The report as a table: a line for each cost centre, agent or whatever somebody chose, which opens and shows what is in it by the second one. Where there
 * is no room for columns, such as on a phone, the lines stand below each other. The roles say that it is a table all the same.
 */
import { lookedFor } from '@nexgile/agent-spec/signs'
import { type ReactNode, useDeferredValue, useLayoutEffect, useRef, useState } from 'react'
import { dollarsIn } from '../../agents/words.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { useOpened } from '../../state/use-opened.ts'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import type { Asked, Column } from '../asked.ts'
import { type AcrossPackages, type Across as AcrossLine, acrossOf, monthOf } from '../across.ts'
import { cellOf, changeOf, columnName, daysIn, groupedIn, isUsed, type Key, type Line, nameOf, peopleInSeveral, type Report, type Sums, timeIn } from '../report.ts'
import { pathOfLine } from '../runs.ts'
import { RunsOf } from './RunsOf.tsx'

/** With less room than this, the lines stand below each other: in points of the screen. */
const COLUMNS_FROM = 640
/** Before somebody asks for the others. */
const FIRST_LINES = 20
/** What adds up stands out in a line that has others in it. A time or a share of it is no sum of theirs. */
const ADDS_UP: readonly Column[] = ['runs', 'all_runs', 'talks', 'people', 'tokens', 'cost', 'time_saved']

/** How wide the box is, and whether the table is wider than that. */
function useRoom() {
  const box = useRef<HTMLDivElement>(null)
  const [{ room, isWider }, setRoom] = useState({ room: 0, isWider: false })
  useLayoutEffect(() => {
    const outer = box.current
    if (!outer) return
    const measure = (): void => setRoom((last) => {
      const next = { room: outer.clientWidth, isWider: outer.scrollWidth > outer.clientWidth + 1 }
      return next.room === last.room && next.isWider === last.isWider ? last : next
    })
    measure()
    const seen = new ResizeObserver(measure)
    seen.observe(outer)
    // another column makes it wider, and the box stays as it is
    seen.observe(outer.firstElementChild!)
    return () => seen.disconnect()
  }, [])
  return { box, hasColumns: room >= COLUMNS_FROM, isWider: isWider && room >= COLUMNS_FROM }
}

export interface UseTableProps {
  area: AreaOfMe
  asked: Asked
  columns: readonly Column[]
  report: Report
}

export function UseTable({ area, asked, columns, report }: UseTableProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { then } = asked
  const { total } = report
  const { box, hasColumns, isWider } = useRoom()
  const [isAll, setAll] = useOpened('all', false)
  const [wanted, setWanted] = useOpened('find a line', '')
  const looked = lookedFor(useDeferredValue(wanted).trim())
  const across = useAcross(area.id, asked, report)
  const has = ({ about }: { about: Key }): boolean => {
    const { name, of } = nameOf(texts, about)
    return lookedFor(`${name} ${of} ${about.by === 'person' ? (about.email ?? '') : ''}`).includes(looked)
  }
  const lines = report.lines.filter(isUsed)
  // what somebody looks for can be the line, or something in it
  const found = looked === '' ? lines : lines.flatMap((line) => {
    if (has(line)) return [line]
    const within = line.lines.filter(has)
    return within.length > 0 ? [{ ...line, lines: within, more: 0 }] : []
  })
  const shown = isAll ? found : found.slice(0, FIRST_LINES)
  const [changed, setChanged] = useOpened<Readonly<Record<string, boolean>>>('lines', {})
  const firstKey = lines[0] && nameOf(texts, lines[0].about).key
  const isOpen = (key: string, line: Line): boolean => then !== null && (changed[key] ?? (looked === '' ? key === firstKey : line.lines.length < (lines.find(({ about }) => nameOf(texts, about).key === key)?.lines.length ?? 0)))
  const look = { columns, hasColumns, isWider }
  const several = peopleInSeveral(asked.by, { ...report, lines })
  return (
    <div className="space-y-4">
      {lines.length > FIRST_LINES && (
        <label className="block text-label">
          <span className="mb-1 block text-secondary">{t('usage.find')}</span>
          <input type="search" autoComplete="off" value={wanted} onChange={(event) => setWanted(event.target.value)} className={`${FIELD} w-full max-w-sm`} />
        </label>
      )}
      <div ref={box} className="relative overflow-x-auto rounded-lg border bg-paper" {...(isWider && { tabIndex: 0, role: 'group', 'aria-label': t('usage.sideways') })}>
        <table role="table" aria-label={t('usage.table', { time: timeIn(texts, asked.time), by: groupedIn(texts, asked) })} className={`w-full border-collapse text-start text-label ${hasColumns ? '' : 'block'}`}>
          <thead role="rowgroup" className={hasColumns ? '' : 'sr-only'}>
            <tr role="row" className="text-secondary">
              <th role="columnheader" scope="col" className={`border-0 py-2 ps-4 pe-3 text-start align-bottom font-normal ${isWider ? `${STAYS} bg-(--surface-sunken)` : ''}`}>
                <span className="sr-only">{groupedIn(texts, asked)}</span>
              </th>
              {columns.map((column) => (
                <th key={column} role="columnheader" scope="col" className="border-0 px-2.5 py-2 text-start align-bottom font-normal last:pe-4">
                  {columnName(texts, column)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody role="rowgroup" className={hasColumns ? '' : 'block'}>
            {shown.map((line) => {
              const { key } = nameOf(texts, line.about)
              const isThere = isOpen(key, line)
              return (
                <Group key={key} {...look} area={area} report={report} line={line} across={across} isOpen={then === null ? null : isThere} onOpen={() => setChanged({ ...changed, [key]: !isThere })} />
              )
            })}
            {shown.length === 0 && (
              <tr role="row" className={`border-t border-subtle ${hasColumns ? '' : 'block'}`}>
                <td role="cell" colSpan={columns.length + 1} className={`border-0 px-4 py-3 text-secondary ${hasColumns ? '' : 'block'}`}>
                  {t('usage.find.nothing')}
                </td>
              </tr>
            )}
            <OneLine
              {...look} sums={total} total={total} days={report} runs={(runs) => <RunsOf runs={runs} to={pathOfLine(area, report.days, [])} of={t('agents.cost.total')} />} level="total"
              several={several && (several.count === null ? t('usage.people.several') : t('usage.people.both', { count: several.count }))}
              name={<span className="font-semibold">{t('agents.cost.total')}</span>}
            />
          </tbody>
        </table>
      </div>
      {shown.length < found.length && <Button onClick={() => setAll(true)}>{t('agents.cost.all', { count: found.length })}</Button>}
      {across && Object.values(across).some(({ others }) => others.length > 0) && <p className="text-label text-secondary">{t('usage.across.once')}</p>}
    </div>
  )
}

/** The first column stays where it is while the others are moved. */
const STAYS = 'sticky start-0 z-[1] print:static'

interface Look {
  columns: readonly Column[]
  hasColumns: boolean
  isWider: boolean
}

interface GroupProps extends Look {
  area: AreaOfMe
  report: Report
  line: Line
  across: AcrossPackages | null
  /** Null: there is nothing in it. */
  isOpen: boolean | null
  onOpen(): void
}

/** A line, and what is in it. */
function Group({ area, report, line, across, isOpen, onOpen, ...look }: GroupProps) {
  const texts = useTexts()
  const { t } = texts
  const { name, key } = nameOf(texts, line.about)
  const [isAll, setAll] = useOpened(`all in ${key}`, false)
  const within = line.lines.filter(isUsed)
  const shown = isAll ? within : within.slice(0, FIRST_LINES)
  const runsOf = (lines: Key[], of: string) => (runs: number) => <RunsOf runs={runs} to={pathOfLine(area, report.days, lines)} of={of} />
  const about = line.about.by === 'package' ? across?.[line.about.package] : undefined
  return (
    <>
      <OneLine
        {...look} sums={line} total={report.total} days={report} level={isOpen === null ? 'only' : 'outer'} runs={runsOf([line.about], name)}
        name={
          <span className="flex min-w-0 items-start gap-x-1.5">
            {isOpen !== null && (
              <button
                type="button" aria-expanded={isOpen} aria-label={t('usage.open', { name })} onClick={onOpen}
                className="-my-0.5 -ms-1.5 inline-flex size-6 shrink-0 items-center justify-center rounded-md hover:bg-fill-selected pointer-coarse:-my-2.5 pointer-coarse:-ms-3 pointer-coarse:size-11"
              >
                <span aria-hidden className={`text-[0.65em] ${isOpen ? 'rotate-90' : 'rtl:rotate-180'}`}>
                  ▶
                </span>
              </button>
            )}
            <span className="min-w-0">
              <Name area={area.id} about={line.about} isStrong />
              {about && <Across across={about} />}
            </span>
          </span>
        }
      />
      {isOpen && shown.map((one) => {
        const inner = nameOf(texts, one.about)
        return <OneLine key={inner.key} {...look} sums={one} total={report.total} days={report} level="inner" runs={runsOf([line.about, one.about], `${name}, ${inner.name}`)} name={<Name area={area.id} about={one.about} />} />
      })}
      {isOpen && shown.length < within.length && (
        <tr role="row" className={`border-t border-subtle ${look.hasColumns ? '' : 'block'}`}>
          <td role="cell" colSpan={look.columns.length + 1} className={`border-0 py-2 ps-11 pe-4 ${look.hasColumns ? '' : 'block'}`}>
            <Button onClick={() => setAll(true)}>{t('agents.cost.all', { count: within.length })}</Button>
          </td>
        </tr>
      )}
    </>
  )
}

/** What a line is about, with the page of an agent behind its name. */
function Name({ area, about, isStrong = false }: { area: string; about: Key; isStrong?: boolean }) {
  const { name, of, agent } = nameOf(useTexts(), about)
  const look = `wrap-anywhere ${isStrong ? 'font-semibold' : ''}`
  return (
    <>
      {agent ? (
        <Link to={areaPath(area, 'agents', agent.package, agent.id)} className={`${look} underline-offset-2 hover:underline`}>
          <bdi>{name}</bdi>
        </Link>
      ) : (
        <span className={look}>
          <bdi>{name}</bdi>
        </span>
      )}
      {of !== '' && <span className="text-secondary wrap-anywhere"> · <bdi>{of}</bdi></span>}
    </>
  )
}

interface OneLineProps extends Look {
  name: ReactNode
  sums: Sums
  total: Sums
  days: Pick<Report, 'beside'>
  level: 'only' | 'outer' | 'inner' | 'total'
  runs(runs: number): ReactNode
  /** Behind the people: some of them are in more than one line. */
  several?: string | null
}

function OneLine({ columns, hasColumns, isWider, name, sums, total, days: { beside }, level, runs, several }: OneLineProps) {
  const texts = useTexts()
  const { t, language } = texts
  return (
    <tr role="row" className={`border-t border-subtle align-top ${hasColumns ? '' : `grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-x-4 gap-y-1 py-3 pe-4 first:border-t-0 ${level === 'inner' ? 'ps-11' : 'ps-4'}`}`} {...(level === 'total' && { 'data-total': '' })}>
      <th role="rowheader" scope="row" className={`border-0 text-start font-normal ${hasColumns ? `min-w-36 py-2.5 pe-3 ${level === 'inner' ? 'ps-11' : 'ps-4'} ${isWider ? `${STAYS} bg-paper` : ''}` : 'col-span-full block p-0'}`}>
        {name}
        {level !== 'total' && sums.callsWithoutPrice > 0 && <span className="block font-medium text-destructive">{t('agents.cost.noPrice.row', { count: sums.callsWithoutPrice })}</span>}
      </th>
      {columns.map((column) => {
        const value = cellOf(language, column, sums, total)
        const change = changeOf(texts, column, sums)
        const isStrong = level === 'total' || level === 'outer' ? ADDS_UP.includes(column) : false
        return (
          <td key={column} role="cell" data-column={column} className={`border-0 text-start tabular-nums ${hasColumns ? 'px-2.5 py-2.5 last:pe-4' : 'block min-w-0 p-0'}`}>
            {!hasColumns && <span aria-hidden className="text-secondary">{columnName(texts, column)}: </span>}
            {value === null ? (
              <span className="text-secondary">
                <span aria-hidden>–</span>
                <span className="sr-only">{t('usage.unknown')}</span>
              </span>
            ) : (
              <span className={`whitespace-nowrap ${isStrong ? 'font-semibold' : ''}`}>{column === 'runs' && sums.runs !== null ? runs(sums.runs) : value}</span>
            )}
            {change && beside && (
              // where the columns are narrow, it stands below the number
              <span className="text-label-sm text-secondary" title={t('usage.change', { value: change.value, days: daysIn(language, beside.days) })}>
                {' '}
                <span className="whitespace-nowrap">{change.said}</span>
                <span className="sr-only"> ({t('usage.change', { value: change.value, days: daysIn(language, beside.days) })})</span>
              </span>
            )}
            {column === 'people' && several && (
              // its words break, so that they do not push the last column out of sight
              <>
                {' '}
                <span className="inline-block rounded-2xl bg-fill-selected px-2 text-label-sm">{several}</span>
              </>
            )}
          </td>
        )
      })}
    </tr>
  )
}

/** What packages have used of each other. The report of a month has it, by package alone. */
function useAcross(area: string, { by, then, time }: Asked, { days, today }: Report): AcrossPackages | null {
  const month = by === 'package' && then === null ? monthOf(time, days, today) : null
  const { data } = useAnswer('usage.get', { params: { area }, query: { by: 'package', month: month ?? today.slice(0, 7) } }, { waits: month === null, every: 600_000 })
  return month === null || !data ? null : acrossOf(data)
}

/** What a package has used of others, and what others have used of it. */
function Across({ across: { others, calledBy } }: { across: AcrossLine }) {
  const { t, language } = useTexts()
  const say = (key: 'usage.across.in' | 'usage.across.for', list: typeof others) =>
    list.length > 0 && <span className="block text-label-sm text-secondary">{t(key, { list: listOf(list.map(({ package: name, title, costUsd }) => t('usage.across.one', { package: visible(title ?? name), amount: dollarsIn(language, costUsd) }))) })}</span>
  const listOf = (items: readonly string[]): string => new Intl.ListFormat(language).format(items)
  return (
    <>
      {say('usage.across.in', others)}
      {say('usage.across.for', calledBy)}
    </>
  )
}
