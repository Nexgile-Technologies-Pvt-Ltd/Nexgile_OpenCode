/**
 * `areas/<area>/starts/lists/<list>`: one list of starts. How far it is, why it waits, what came of each line, and the table that comes back. `?state=` and `?after=`: which lines stand below
 * (docs/agents/start-lists.md).
 */
import { useId } from 'react'
import { addressOf, type ApiError } from '../api/client.ts'
import type { ConsolePageProps } from '../pages/index.ts'
import { caseInWords } from '../runs/name.ts'
import { refusalText } from '../starts/refusal.ts'
import { areaPath } from '../state/address.ts'
import { type Shown, useAnswer, useConsole, usePlace, useTexts } from '../state/console.tsx'
import { type ActWords, useActWith } from '../ui/act.tsx'
import { AreaClock } from '../ui/AreaClock.tsx'
import { Button } from '../ui/Button.tsx'
import { CARD } from '../ui/card.ts'
import { dollarsIn } from '../ui/dollars.ts'
import { ErrorWords } from '../ui/ErrorNotice.tsx'
import { FileMenu } from '../ui/FileMenu.tsx'
import { Link } from '../ui/Link.tsx'
import { ListPages } from '../ui/ListPages.tsx'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { KnownPart, Page } from '../ui/Page.tsx'
import { ReasonDialog } from '../ui/ReasonDialog.tsx'
import { separatorFor } from '../ui/spreadsheet.ts'
import { Cell, Row, RowName, Table } from '../ui/Table.tsx'
import { momentIn } from '../ui/time.ts'
import { Progress, State } from './parts.tsx'
import { listPath, listsPath } from './paths.ts'
import { problemText, reasonKey, refusedKey } from './reasons.ts'
import { isState, type LineOfList, nameIn, numberIn, type StartList, STATES, throughOf, WAY } from './words.ts'

/** As long as something moves, and for a list that is over and whose runs still wait for people. */
const SOON_MS = 4_000
const LATER_MS = 30_000
type OneList = { list: StartList; timeZone: string }

/** Why the Runtime did not do it. */
function Refused({ error }: { error: ApiError }) {
  const { t } = useTexts()
  const key = refusedKey(error)
  return key === null ? <ErrorWords error={error} /> : <Notice kind="bad">{t(key)}</Notice>
}
const ACT_WORDS: ActWords = { unsure: 'lists.unsure', refused: (error) => <Refused error={error} /> }

export function StartListPage({ area, rest }: ConsolePageProps) {
  const id = rest[1]!
  const { t } = useTexts()
  usePlace()
  const known = useAnswer('start_lists.get', { params: { area: area.id, list: id } }, { every: (last) => (last && last.list.state !== 'going' && last.list.counts.working === 0 ? LATER_MS : SOON_MS) })
  const isGone = known.error?.status === 404
  return known.data ? <One key={id} area={area.id} known={known} {...known.data} /> : (
    <Page title={t('lists.one')} above={<Ways area={area.id} />} {...(!isGone && { known })}>{isGone && <Notice>{t('lists.gone')}</Notice>}</Page>
  )
}

const Ways = ({ area, start = null }: { area: string; start?: string | null }) => {
  const { t } = useTexts()
  return (
    <p className="mb-3 flex flex-wrap gap-x-4 text-label">
      <Link to={listsPath(area)} className={WAY}>{t('lists.title')}</Link>
      {start !== null && <Link to={areaPath(area, 'starts', start)} className={WAY}>{t('lists.ways.one')}</Link>}
    </p>
  )
}

function One({ area, known, list, timeZone }: OneList & { area: string; known: Shown<OneList> }) {
  const texts = useTexts()
  const { t, language } = texts
  const { address, client } = useConsole()
  const id = useId()
  const act = useActWith(known, ACT_WORDS)
  const params = { area, list: list.id }
  const asked = address.query()
  const state = isState(asked.get('state')) ? (asked.get('state') as (typeof STATES)[number]) : null
  const moment = (at: string): string => momentIn(language, Date.parse(at), timeZone)
  const file = (as: 'csv' | 'xlsx'): string => address.base + addressOf('start_lists.file', params, { as, language, ...(as === 'csv' && { separator: separatorFor(language) }) })
  const change = (route: 'start_lists.hold' | 'start_lists.go_on', wanted: StartList['state'], said: string): void => void act.run(() => client(route, { params }), { isDone: ({ list: now }) => now.state === wanted || now.state === 'over', said })
  const left = list.counts.not_begun
  return (
    <Page
      title={visible(list.name)} above={<Ways area={area} start={list.start} />}
      actions={
        <div className="flex flex-wrap gap-2">
          <FileMenu label={t('lists.file')} files={[{ href: file('xlsx'), name: t('lists.file.xlsx') }, { href: file('csv'), name: t('lists.file.csv') }]} />
          {list.may.includes('hold') && <Button disabled={act.isBusy} onClick={() => change('start_lists.hold', 'held', t('lists.hold.said'))}>{t('lists.hold')}</Button>}
          {list.may.includes('stop') && (
            <ReasonDialog
              label={t('lists.stop')} title={t('lists.stop.title')} confirm={t('lists.stop.now')} look="danger" reasonLabel={null} at={known.at} refresh={() => void known.refresh()} said={() => t('lists.stop.said')}
              send={() => client('start_lists.stop', { params })} hasArrived={() => list.state === 'over'} onDone={() => void known.refresh()} goesAway
              failed={({ error, isHeard }) => (error === null ? <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'lists.unsure')}</Notice> : <Refused error={error} />)}
            >
              <p className="text-label">{t('lists.stop.what', { count: left, lines: numberIn(texts, left) })}</p>
              <p className="text-label">{t('lists.stop.runs')}</p>
            </ReasonDialog>
          )}
        </div>
      }
    >
      <p className="-mt-2 mb-6 max-w-4xl text-label text-secondary wrap-anywhere sm:-mt-5">
        {t('lists.by', { title: visible(list.workflowTitle ?? list.workflow), who: nameIn(texts, list.by), at: moment(list.at) })}
      </p>
      <KnownPart known={known}>
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
          <section aria-labelledby={`${id}-numbers`} className={CARD}>
            <h2 id={`${id}-numbers`} className="mb-2 flex flex-wrap items-center gap-2 text-label-lg font-semibold">{t('lists.numbers', { count: list.lines, lines: numberIn(texts, list.lines) })} <State list={list} /></h2>
            <Progress list={list} />
            <ul data-numbers className="mt-3 divide-y divide-subtle text-label">
              {STATES.filter((one) => list.counts[one] > 0 || one === 'done').map((one) => (
                <li key={one} data-number={one} className="flex items-baseline gap-3 py-1.5">
                  <strong className="min-w-8 shrink-0 text-end font-semibold tabular-nums">{numberIn(texts, list.counts[one])}</strong>
                  <span className="min-w-0">{list.counts[one] > 0 ? <Link to={listPath(area, list.id, { state: one })} className="underline underline-offset-2">{t(`lists.line.${one}`)}</Link> : t(`lists.line.${one}`)}</span>
                </li>
              ))}
            </ul>
          </section>
          <div className="min-w-0 space-y-6">
            <div className="empty:hidden">{act.trouble}</div>
            <Why list={list} moment={moment} onGoOn={() => change('start_lists.go_on', 'going', t('lists.goOn.said'))} isBusy={act.isBusy} />
            <Lines area={area} list={list} state={state} asked={asked} />
          </div>
        </div>
        <AreaClock timeZone={timeZone} />
      </KnownPart>
    </Page>
  )
}

/** Why it waits, or was over before its last line. Nothing where it goes on, or is through. */
function Why({ list, moment, onGoOn, isBusy }: { list: StartList; moment(at: string): string; onGoOn(): void; isBusy: boolean }) {
  const texts = useTexts()
  const { t } = texts
  const { why, counts, refusal, changedBy, endsAt, first } = list
  if (why === null) return null
  const isHeld = list.state === 'held'
  const mayGoOn = list.may.includes('go_on')
  const refused = refusal === null ? null : refusalText({ code: 'conflict', reason: refusal }, false)
  return (
    <div data-why={why}>
      <Notice kind={isHeld && why !== 'first' && why !== 'person' ? 'bad' : 'info'} title={t(`lists.why.${why}`, { count: first ?? 0, who: changedBy === null ? t('shell.somebody') : nameIn(texts, changedBy), at: moment(list.since) })}>
        <p>{t(`lists.why.${why}.what`, { count: counts.not_begun, lines: numberIn(texts, counts.not_begun) })}</p>
        {refused !== null && <p>{t(refused)}</p>}
        {refusal !== null && refused === null && <p>{t('lists.why.refused.word')} <code className="font-mono text-mono-ui">{visible(refusal)}</code></p>}
        {isHeld && endsAt !== null && <p className="text-secondary">{t('lists.why.ends', { at: moment(endsAt) })}</p>}
        {isHeld && (mayGoOn ? <Button look="main" className="mt-2" disabled={isBusy} onClick={onGoOn}>{t('lists.goOn')}</Button> : list.may.length > 0 && <p>{t('lists.why.theirs', { who: nameIn(texts, list.by) })}</p>)}
      </Notice>
    </div>
  )
}

function Lines({ area, list, state, asked }: { area: string; list: StartList; state: (typeof STATES)[number] | null; asked: URLSearchParams }) {
  const texts = useTexts()
  const { t, language } = texts
  const { address } = useConsole()
  const id = useId()
  const after = /^\d{1,8}$/.test(asked.get('after') ?? '') ? asked.get('after')! : null
  // the numbers of the list say that something has moved, so it is asked as often as they are
  const known = useAnswer('start_lists.lines', { params: { area, list: list.id }, query: { ...(state && { state }), ...(after && { after: Number(after) }) } }, { every: throughOf(list) < list.lines ? SOON_MS : LATER_MS })
  const { data } = known
  const lines = data?.lines ?? []
  const kept: Record<string, string> = state === null ? {} : { state }
  const titles = new Map(list.columns.map(({ field, column }) => [field, column]))
  const hasCost = lines.some(({ costUsd }) => costUsd !== null)
  return (
    <section aria-labelledby={id} data-lines className="min-w-0">
      <h2 id={id} tabIndex={-1} className="mb-2 flex flex-wrap items-baseline gap-x-4 text-label-lg font-semibold">
        {state === null ? t('lists.lines') : t('lists.lines.of', { state: t(`lists.line.${state}`) })}
        {state !== null && <Link to={listPath(area, list.id)} className="text-label font-normal underline underline-offset-2">{t('lists.lines.all')}</Link>}
      </h2>
      <KnownPart known={known} isSecond>
        {data && (lines.length === 0 ? <p className="rounded-lg border bg-paper px-4 py-6 text-label text-secondary">{t(after !== null ? 'shell.list.emptyPage' : 'lists.lines.none')}</p> : (
          <Table label={t('lists.lines')} columns={[{ id: 'line', name: t('lists.line'), className: 'w-20' }, { id: 'case', name: t('lists.column.case') }, { id: 'state', name: t('lists.column.state'), className: 'w-2/5' }, ...(hasCost ? [{ id: 'cost', name: t('lists.column.cost'), className: 'w-28' }] : [])]}>
            {lines.map((one) => (
              <Row key={one.line} data-line={String(one.line)} data-state={one.state}>
                <RowName className="tabular-nums"><span className="@xl:sr-only">{t('lists.line')} </span>{numberIn(texts, one.line)}</RowName>
                <Cell of="case">{one.run === null ? null : <Link to={areaPath(area, 'runs', one.repeat ?? one.run)} className="underline underline-offset-2"><bdi>{visible(caseInWords(t, one, false))}</bdi></Link>}</Cell>
                <Cell of="state"><OfLine line={one} titles={titles} /></Cell>
                {hasCost && <Cell of="cost" className="tabular-nums">{one.costUsd === null ? null : dollarsIn(language, one.costUsd)}</Cell>}
              </Row>
            ))}
          </Table>
        ))}
        <ListPages label={t('lists.lines.pages')} back={after !== null ? { text: t('lists.lines.first'), go: () => address.go(listPath(area, list.id, kept)) } : null} on={data?.next != null ? { text: t('lists.lines.next'), go: () => address.go(listPath(area, list.id, { ...kept, after: String(data.next) })) } : null} />
      </KnownPart>
    </section>
  )
}

/** How a line stands, and why no run of it began. */
function OfLine({ line: { state, wasThere, reason, problems, says, repeat }, titles }: { line: LineOfList; titles: ReadonlyMap<string, string> }) {
  const texts = useTexts()
  const { t } = texts
  return (
    <>
      <span>{t(`lists.line.${state}`)}</span>
      {wasThere && <span className="block text-secondary">{t('lists.line.wasThere')}</span>}
      {repeat !== null && <span className="block text-secondary">{t('lists.line.repeat')}</span>}
      {reason !== null && <span className="block">{t(reasonKey(reason))}</span>}
      {problems.map(({ field, code }) => <span key={`${field} ${code}`} className="block"><bdi>{visible(titles.get(field) ?? field)}</bdi>{': '}{problemText(texts, code)}</span>)}
      {says !== null && <bdi className="block whitespace-pre-wrap wrap-anywhere">{visible(says)}</bdi>}
    </>
  )
}
