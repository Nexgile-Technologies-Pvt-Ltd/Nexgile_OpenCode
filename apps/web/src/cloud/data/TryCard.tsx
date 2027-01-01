/** Try it as somebody (ACR-5): how many rows a person would get in each database, and what these have to have. Never a row. Each try stands in the audit log. */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { UserSearch } from 'lucide-react'
import type { DataConnection, DataPerson } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { ListSearch } from '../../settings/components/SettingsList'
import { useSettled } from '../../settings/components/use-settled'
import { nameProps, shortName } from '../../shell/display'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { FIELD } from '../looks'
import { useAnswer } from '../use-answer'
import { useStep } from '../use-step'
import { NotRead, Pill, Refused } from './parts'
import { inOrder, linesOf, openAndClosed, type Holds, type Tried, type TryLine } from './try-rows'
import { dataProblem, listOf, namesOf, type Said } from './words'

/** People in the choice at once. Of more, a part of the name finds them. */
const PEOPLE = 100
/** Databases that are tried at the same time. */
const AT_ONCE = 2
/** Databases that are named in the sentence below the list. */
const NAMED = 3

const nameOf = ({ name, email }: Pick<DataPerson, 'name' | 'email'>): string => name || email || ''

export function TryCard({ connection, connections }: { connection: DataConnection; connections: readonly DataConnection[] }) {
  const { t } = useTranslation()
  const id = useId()
  const { orgId } = useCurrentOrg()
  const [text, setText] = useState('')
  const query = useSettled(text.trim(), 250)
  const [personId, setPersonId] = useState('')
  const [tried, setTried] = useState<{ name: string; all: Tried[]; isDone: boolean } | null>(null)
  const { busy, error, run, clear } = useStep()
  const stop = useRef<AbortController | null>(null)
  useEffect(() => () => stop.current?.abort(), [])
  const people = useAnswer(`${orgId}|${query}`, async (signal) => platform.call('data.people', { params: { orgId }, query: { limit: PEOPLE, ...(query && { query }) } }, { signal }))
  const items = people.value?.items ?? []
  const isMany = query !== '' || text !== '' || people.value?.nextCursor != null
  const person = items.find((one) => one.id === personId)
  const choose = (next: string) => { clear(); setPersonId(next) }
  const tryIt = () => person && run(async () => {
    const { signal } = (stop.current = new AbortController())
    const waiting = inOrder(connections, connection.id)
    const all: Array<Tried | undefined> = new Array(waiting.length)
    const show = (isDone: boolean) => setTried({ name: nameOf(person), all: all.filter((one) => one !== undefined), isDone })
    show(false)
    let next = 0
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, waiting.length) }, async () => {
      while (next < waiting.length) {
        const at = next++
        const one = waiting[at]!
        const found = await platform.call('data.tryRows', { params: { orgId, connectionId: one.id }, body: { personId: person.id } }, { signal }).then((answer) => answer.try, (refused: unknown) => {
          // the same for all of them: the person is gone, or the right of whoever looks
          if (signal.aborted || (!dataProblem(refused).gone && dataProblem(refused).key !== 'cloud.common.offline')) throw refused
          return null
        })
        if (signal.aborted) return
        all[at] = { connection: one, found }
        show(false)
      }
    }))
    show(true)
  })
  return (
    <SettingsCard
      id="data-try" title={t('web.data.try.title')} subtitle={t('web.data.try.about')} icon={UserSearch}
      toolbar={(
        <form className="flex min-w-0 flex-wrap items-center gap-2" onSubmit={(event) => { event.preventDefault(); tryIt() }}>
          {isMany && <ListSearch label={t('web.data.try.search')} value={text} onChange={setText} />}
          <label htmlFor={`${id}-person`} className="sr-only">{t('web.data.try.person')}</label>
          <select id={`${id}-person`} value={person ? personId : ''} disabled={busy || !people.value} onChange={({ target }) => choose(target.value)} className={`${FIELD} h-9 max-sm:h-11 w-52 max-w-full max-sm:flex-1`} data-try-person="">
            <option value="">{t('web.data.try.choose')}</option>
            {items.map((one) => <option key={one.id} value={one.id}>{shortName(nameOf(one), 60)}</option>)}
          </select>
          <SecondaryButton type="submit" disabled={busy || !person} data-try="">{t(busy ? 'web.data.try.trying' : 'web.data.try.button')}</SecondaryButton>
        </form>
      )}
    >
      {people.error !== null && <NotRead error={people.error} reading={people.reading} onRetry={people.again} />}
      {people.value?.nextCursor != null && <p className="text-label-sm text-secondary">{t('web.data.try.more')}</p>}
      <Refused error={error} />
      {tried && (tried.all.length > 0 || tried.isDone) && <Found tried={tried.all} name={tried.name} isDone={tried.isDone} />}
      <p role="status" className="sr-only">{tried?.isDone ? t('web.data.try.done', { name: tried.name }) : busy ? t('web.data.try.trying') : ''}</p>
    </SettingsCard>
  )
}

function Found({ tried, name, isDone }: { tried: readonly Tried[]; name: string; isDone: boolean }) {
  const { t } = useTranslation()
  const more = tried.reduce((sum, { found }) => sum + (found?.more ?? 0), 0)
  return (
    <div className="flex min-w-0 flex-col gap-3" data-tried={isDone ? 'done' : 'on'}>
      <table className="w-full border-collapse text-start text-label">
        <caption className="sr-only">{t('web.data.try.title')}: {name}</caption>
        <thead>
          <tr className="border-b border-border text-label-sm text-secondary">
            <th scope="col" className="py-2 pe-3 text-start font-medium">{t('web.data.try.source')}</th>
            <th scope="col" className="py-2 pe-3 text-start font-medium">{t('web.data.try.rows')}</th>
            <th scope="col" className="py-2 text-start font-medium">{t('web.data.try.holds')}</th>
          </tr>
        </thead>
        {tried.map((one) => <tbody key={one.connection.id} data-tried-source={one.connection.name}>{linesOf(one).map((line, at) => <Line key={line.key} line={line} isFirst={at === 0} />)}</tbody>)}
      </table>
      {more > 0 && <p className="text-label-sm text-secondary">{t('web.data.try.moreTables', { count: more, number: formatNumber(more) })}</p>}
      {isDone && <Means tried={tried} name={name} />}
    </div>
  )
}

function Line({ line: { source, table, rows, of, holds, message }, isFirst }: { line: TryLine; isFirst: boolean }) {
  const { t } = useTranslation()
  return (
    <tr className="border-b border-border align-top" data-try-table={table ?? ''} data-try-holds={holds.is}>
      <th scope="row" className="min-w-0 py-2.5 pe-3 text-start font-normal">
        <span className={isFirst ? 'block font-semibold wrap-anywhere' : 'sr-only'} {...nameProps(source)} />
        {table !== null && <span className="block font-mono text-label-sm text-secondary wrap-anywhere" dir="auto">{table}</span>}
      </th>
      <td className="py-2.5 pe-3 tabular-nums" data-try-rows={rows ?? ''}>{rows === null ? t('web.data.try.none') : of === null ? formatNumber(rows) : t('web.data.try.of', { rows: formatNumber(rows), all: formatNumber(Math.round(of)) })}</td>
      <td className="min-w-0 py-2.5">
        <HoldsPill holds={holds} />
        {message && <span className="mt-1 block text-label-sm text-secondary wrap-anywhere">{message}</span>}
      </td>
    </tr>
  )
}

const WORDS: Readonly<Record<Exclude<Holds['is'], 'only'>, Said>> = {
  only_theirs: { key: 'web.data.try.onlyTheirs', tone: 'busy' }, same: { key: 'web.data.try.same', tone: 'quiet' }, may_not: { key: 'web.data.try.mayNot', tone: 'bad' }, refused: { key: 'web.data.try.refused', tone: 'bad' },
  own_account: { key: 'web.data.try.ownAccount', tone: 'quiet' }, not_ready: { key: 'web.data.try.notReady', tone: 'warn' }, not_tried: { key: 'web.data.try.notRead', tone: 'warn' },
}
function HoldsPill({ holds }: { holds: Holds }) {
  const { t } = useTranslation()
  if (holds.is !== 'only') return <Pill said={WORDS[holds.is]} name="holds" />
  return <span className="inline-block max-w-full rounded-full bg-accent-tint px-2.5 py-0.5 text-caption font-medium text-accent wrap-anywhere" data-said="holds"><bdi>{t('web.data.try.only', { column: holds.column, values: namesOf(holds.values, t) })}</bdi></span>
}

/** What it means for a question over several of them. */
function Means({ tried, name }: { tried: readonly Tried[]; name: string }) {
  const { t } = useTranslation()
  const { open, closed } = openAndClosed(tried)
  const named = (names: readonly string[]) => listOf(names.slice(0, NAMED).map((one) => shortName(one)))
  const key = closed.length === 0 ? 'saysOpen' : open.length === 0 ? 'saysRefusedAlone' : 'saysRefused'
  if (closed.length === 0 && !tried.some(({ found }) => found?.state === 'counted')) return null
  return <Notice tone="info"><span className="wrap-anywhere" data-try-means={key}>{t(`web.data.try.${key}`, { name: shortName(name), open: named(open.slice(0, 1)), closed: named(closed.slice(0, 1)) })}</span></Notice>
}
