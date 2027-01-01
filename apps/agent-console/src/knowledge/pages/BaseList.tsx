/** The knowledge bases of an area: whose each is, how much is in it, which agents search in it, and how it stands. */
import { lookedFor } from '@nexgile/agent-spec/signs'
import { type ReactNode, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { AreaOfMe } from '../../pages/index.ts'
import { useAnswer, useConsole, useNow, usePlace, useTexts } from '../../state/console.tsx'
import { useOpened } from '../../state/use-opened.ts'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { momentIn, sinceIn } from '../../ui/time.ts'
import { useHeard } from '../../ui/Voice.tsx'
import { desksOf } from '../adding.ts'
import { asOnePath, basePath, basesPath } from '../address.ts'
import { stillAsked } from '../settings.ts'
import { agentsOf, type Base, fromText, standsOutside, stateOf, STATES } from '../words.ts'
import { NewBase } from './NewBase.tsx'

/** Before somebody asks for the others. */
const FIRST_ROWS = 50
/** After the last key, the address gets what somebody looks for. */
const REST_MS = 300

interface Look {
  search: string
  owner: string
  label: string
  state: string
}
const lookIn = (query: URLSearchParams): Look => ({ search: query.get('search') ?? '', owner: query.get('owner') ?? '', label: query.get('label') ?? '', state: query.get('state') ?? '' })

export function BaseList({ area, me }: { area: AreaOfMe; me: string }) {
  const { t } = useTexts()
  const { client, connection } = useConsole()
  const known = useAnswer('knowledge_bases.list', { params: { area: area.id } }, { every: (last) => (last?.bases.some(({ state }) => state === 'reads') ? 5_000 : 30_000) })
  const desks = desksOf({ client, connection })
  useSyncExternalStore(desks.subscribe, desks.getRound, desks.getRound)
  const { bases = [], mayMake = false, timeZone } = known.data ?? {}
  return (
    <Page title={t('bases.title')} known={known} actions={<Actions area={area.id} bases={bases}>{mayMake && <NewBase area={area} bases={bases} at={known.at} refresh={() => void known.refresh()} />}</Actions>}>
      <p className="-mt-3 mb-4 max-w-prose text-secondary sm:-mt-5">{t('bases.about')}</p>
      {bases.length === 0 ? (
        <div data-tour-at={mayMake ? 'first-base' : 'no-base'} className="max-w-prose rounded-lg border bg-paper px-4 py-6">
          <p className="font-semibold">{t('bases.none')}</p>
          <p className="mt-1 text-secondary">{t(mayMake ? 'bases.none.make' : 'bases.none.others')}</p>
        </div>
      ) : (
        <>
          <Bases area={area} bases={bases} timeZone={timeZone!} addingTo={(base) => desks.get(area.id, base, me)} />
          <AreaClock timeZone={timeZone} />
        </>
      )}
    </Page>
  )
}

/** The way to a search in several bases stands there for whoever may search in more than one, or looks after them. */
function Actions({ area, bases, children }: { area: string; bases: readonly Base[]; children: ReactNode }) {
  const { t } = useTexts()
  const isWay = bases.filter(({ may }) => may.search || may.change).length > 1
  return (
    <div className="flex flex-wrap gap-2">
      {isWay && <LinkButton to={asOnePath(area, null)}>{t('bases.tab.test')}</LinkButton>}
      {children}
    </div>
  )
}

function Bases({ area, bases, timeZone, addingTo }: { area: AreaOfMe; bases: readonly Base[]; timeZone: string; addingTo(base: string): ReturnType<ReturnType<typeof desksOf>['get']> }) {
  const texts = useTexts()
  const { t, language } = texts
  const { address } = useConsole()
  const place = usePlace()
  const now = useNow(60_000)
  const [look, setLook] = useState<Look>(() => lookIn(address.query()))
  const [isAll, setAll] = useOpened('all', false)
  // the link to this page in the navigation, which names no filter
  useEffect(() => {
    const there = lookIn(address.query())
    setLook((now) => (basesPath(area.id, { ...now }) === basesPath(area.id, { ...there }) ? now : there))
  }, [address, area.id, place])
  useEffect(() => {
    // "back" and a link come to the same list, and each letter is no address of its own
    const to = (): string => basesPath(area.id, { ...look, ...stillAsked(address.query(), bases) })
    if (address.here() === `/${to()}`) return
    const timer = setTimeout(() => address.go(to(), { replace: true }), REST_MS)
    return () => clearTimeout(timer)
  }, [address, area.id, bases, look])
  const owners = useMemo(() => [...new Set(bases.map(({ owner }) => owner))].toSorted((a, b) => a.localeCompare(b, language)), [bases, language])
  const labels = useMemo(() => [...new Set([...bases.flatMap((base) => base.labels), ...(look.label === '' ? [] : [look.label])])].toSorted((a, b) => a.localeCompare(b, language)), [bases, language, look.label])
  const words = lookedFor(look.search.trim())
  const found = useMemo(
    () =>
      bases
        .filter(({ id, title, about, owner, state, labels: those }) => (look.owner === '' || owner === look.owner) && (look.label === '' || those.includes(look.label)) && (look.state === '' || state === look.state) && (words === '' || lookedFor(`${title} ${id} ${about}`).includes(words)))
        .toSorted((a, b) => a.title.localeCompare(b.title, language) || a.id.localeCompare(b.id)),
    [bases, language, look, words],
  )
  const shown = isAll ? found : found.slice(0, FIRST_ROWS)
  const isNarrow = words !== '' || look.owner !== '' || look.label !== '' || look.state !== ''
  useHeard(() => (isNarrow ? t('bases.found', { count: found.length }) : ''), { when: JSON.stringify(look) })
  // whoever only searches in a base does not hear which agents do
  const seesAgents = bases.some(({ users }) => users.length > 0) || area.roles.some((role) => ['administrator', 'builder', 'operator', 'auditor'].includes(role))
  return (
    <>
      <div role="search" className="mb-4 flex flex-wrap gap-3">
        <input type="search" aria-label={t('bases.find')} placeholder={t('bases.find')} value={look.search} maxLength={200} onChange={(event) => setLook({ ...look, search: event.target.value })} className={`${FIELD} sm:w-90`} />
        <select aria-label={t('bases.column.owner')} value={look.owner} onChange={(event) => setLook({ ...look, owner: event.target.value })} className={`${FIELD} max-sm:flex-1 max-sm:basis-32 sm:w-45`}>
          <option value="">{t('bases.owner.any')}</option>
          {[...new Set([...owners, ...(look.owner === '' ? [] : [look.owner])])].map((owner) => (
            <option key={owner}>{owner}</option>
          ))}
        </select>
        {labels.length > 0 && (
          <select aria-label={t('bases.label')} value={look.label} onChange={(event) => setLook({ ...look, label: event.target.value })} className={`${FIELD} max-sm:flex-1 max-sm:basis-32 sm:w-45`}>
            <option value="">{t('bases.label.any')}</option>
            {labels.map((label) => (
              <option key={label}>{label}</option>
            ))}
          </select>
        )}
        <select aria-label={t('bases.column.state')} value={look.state} onChange={(event) => setLook({ ...look, state: event.target.value })} className={`${FIELD} max-sm:flex-1 max-sm:basis-32 sm:w-45`}>
          <option value="">{t('bases.state.any')}</option>
          {STATES.map((state) => (
            <option key={state} value={state}>
              {t(`bases.state.of.${state}`)}
            </option>
          ))}
        </select>
      </div>
      {found.length === 0 ? (
        <p className="flex flex-wrap items-center gap-3 text-label">
          {t('bases.found', { count: 0 })}
          <Button onClick={() => setLook({ search: '', owner: '', label: '', state: '' })}>{t('bases.showAll')}</Button>
        </p>
      ) : (
        <Table
          label={t('bases.title')}
          look="many"
          columns={[
            { id: 'name', name: t('bases.column.name') },
            // a long title beside them does not break them in the middle of a word
            { id: 'owner', name: t('bases.column.owner'), className: 'lg:min-w-28' },
            { id: 'documents', name: t('bases.column.documents') },
            { id: 'from', name: t('bases.column.from'), className: 'lg:min-w-28' },
            ...(seesAgents ? [{ id: 'agents', name: t('bases.column.agents'), className: 'lg:min-w-28' }] : []),
            { id: 'changed', name: t('bases.column.changed') },
            { id: 'state', name: t('bases.column.state') },
          ]}
        >
          {shown.map((base) => {
            const { id, title, owner, documents, inUse, changedAt } = base
            const state = stateOf(texts, base, addingTo(id))
            const changed = Date.parse(changedAt)
            return (
              <Row key={id} data-base={id}>
                <RowName>
                  <Link to={basePath(area.id, id)} className="inline-flex min-h-6 items-center font-semibold underline-offset-2 hover:underline pointer-coarse:min-h-11">
                    <bdi>{visible(title)}</bdi>
                  </Link>
                  <span className="block text-secondary">{inUse === 0 ? id : t('bases.version.of', { id, version: inUse })}</span>
                </RowName>
                <Cell of="owner">{owner}</Cell>
                <Cell of="documents">{standsOutside(base) ? t('bases.from.nothing') : new Intl.NumberFormat(language).format(documents)}</Cell>
                <Cell of="from">{standsOutside(base) ? visible(base.index!.title) : fromText(texts, base)}</Cell>
                {seesAgents && <Cell of="agents">{agentsOf(texts, base) || <span className="text-secondary">{t('bases.agents.none')}</span>}</Cell>}
                <Cell of="changed">
                  <time dateTime={changedAt} title={momentIn(language, changed, timeZone)}>
                    {sinceIn(language, changed, now, timeZone)}
                  </time>
                </Cell>
                <Cell className="@max-xl:pt-1.5">
                  <Pill tone={state.tone}>{state.text}</Pill>
                </Cell>
              </Row>
            )
          })}
        </Table>
      )}
      {shown.length < found.length && (
        <Button className="mt-3" onClick={() => setAll(true)}>
          {t('bases.all', { count: found.length })}
        </Button>
      )}
    </>
  )
}
