/** What arrived at an address: each event, what the other system was answered, and the run that came of it. Below it stands the message of the one that is looked at. */
import { useState } from 'react'
import { Dot } from '../../runs/pages/StateMark.tsx'
import { nameOfRun } from '../../runs/name.ts'
import { None } from '../../schedules/pages/None.tsx'
import { useAfter } from '../../schedules/pages/use-soon.ts'
import { areaPath } from '../../state/address.ts'
import { EVERY_MS, useAnswer, useNow, useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { ListField, ListForm } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { type Asked, pathTo } from '../asked.ts'
import type { Address } from '../form.ts'
import { answerWords, type Arrival, arrivedAt, eventWords, FILTERS, nameOf, shortEvent, toneOf } from '../words.ts'
import { TakeAgain, type TakenAgain } from './TakeAgain.tsx'

/** So many stand beside the form. */
const PAGE = 10
/** Somebody who sets up the other system looks here for its first event. */
const SOON_MS = 5000

interface ArrivedProps {
  area: string
  address: Address
  asked: Asked
  /** The line whose message is shown, or empty. */
  open: string
  mayAct: boolean
  changes: number
  onTaken(done: TakenAgain): void
}

export function Arrived({ area, address, asked, open, mayAct, changes, onTaken }: ArrivedProps) {
  const { t } = useTexts()
  const [{ only, find, before }, setQuery] = useState({ only: '', find: '', before: '' })
  const query = { limit: PAGE, ...(only !== '' && { only: only as (typeof FILTERS)[number] }), ...(find !== '' && { find }), ...(before !== '' && { before }) }
  const known = useAnswer('event_addresses.arrivals', { params: { area, address: address.id }, query }, { every: before === '' ? SOON_MS : EVERY_MS })
  useAfter(changes, known.refresh)
  const { arrivals = [], next = null } = known.data ?? {}
  const isSearched = only !== '' || find !== ''
  const nothing = t(before !== '' ? 'addresses.arrived.noMore' : isSearched ? 'addresses.arrived.nothing' : 'addresses.arrived.none')
  return (
    <section aria-labelledby="arrived" className="min-w-0 rounded-lg border bg-paper p-4">
      <h2 id="arrived" tabIndex={-1} className="mb-3 text-title">
        {t('addresses.arrived')}
      </h2>
      {(isSearched || before !== '' || arrivals.length > 0) && (
        <ListForm
          values={{ only, find }}
          from={before}
          found={known.data ? { count: arrivals.length, hasMore: next !== null, nothing } : null}
          send={t('runs.list.find')}
          onSend={({ only = '', find = '' }) => setQuery({ only, find: find.trim(), before: '' })}
        >
          <ListField label={t('addresses.arrived.filter')} className="basis-44">
            <select name="only" className={FIELD}>
              <option value="">{t('addresses.arrived.filter.all')}</option>
              {FILTERS.map((one) => (
                <option key={one} value={one}>
                  {t(`addresses.arrived.filter.${one}`)}
                </option>
              ))}
            </select>
          </ListField>
          <ListField label={t('addresses.arrived.find')} className="min-w-0 flex-1 basis-44">
            <input name="find" type="search" maxLength={200} className={FIELD} />
          </ListField>
        </ListForm>
      )}
      <KnownPart known={known} isSecond>
        {arrivals.length === 0 ? (
          <p className="text-label">{nothing}</p>
        ) : (
          <Table
            label={t('addresses.arrived.of', { title: nameOf(address) })}
            columns={[
              { id: 'time', name: t('addresses.column.time'), className: 'w-[6rem]' },
              { id: 'event', name: t('addresses.column.event'), className: 'w-[25%]' },
              { id: 'answer', name: t('addresses.column.answer') },
              { id: 'run', name: t('addresses.column.run'), className: 'w-[4.75rem]' },
              { id: 'do', name: t('addresses.column.do'), isUnseen: true, className: 'w-[7.75rem]' },
            ]}
          >
            {arrivals.map((one) => (
              <OneArrival key={one.id} area={area} address={address} arrival={one} asked={asked} isOpen={one.id === open} mayAct={mayAct} onTaken={onTaken} />
            ))}
          </Table>
        )}
        <ListPages
          label={t('addresses.arrived.pages')}
          back={before !== '' ? { text: t('addresses.arrived.newest'), go: () => setQuery({ only, find, before: '' }) } : null}
          on={next ? { text: t('addresses.arrived.older'), go: () => setQuery({ only, find, before: next }) } : null}
        />
      </KnownPart>
    </section>
  )
}

function OneArrival({ area, address, arrival, asked, isOpen, mayAct, onTaken }: Pick<ArrivedProps, 'area' | 'address' | 'asked' | 'mayAct' | 'onTaken'> & { arrival: Arrival; isOpen: boolean }) {
  const texts = useTexts()
  const { t } = texts
  const now = useNow()
  const { at, run, by, isExample, hasMessage, outcome } = arrival
  const words = eventWords(texts, arrival)
  const time = arrivedAt(texts, at, now)
  const names = { event: words, at: time }
  const look = pathTo(area, { ...asked, open: { kind: 'address', address: address.id, event: arrival.id } })
  return (
    <Row data-arrival={arrival.id}>
      <RowName>
        <time dateTime={at}>{time}</time>
      </RowName>
      <Cell of="event">
        <Link to={look} title={words} data-more-inside aria-current={isOpen ? 'true' : undefined} className={`wrap-anywhere underline underline-offset-2 hover:no-underline ${isOpen ? 'font-semibold' : ''}`}>
          {shortEvent(texts, arrival)}
        </Link>
        {by && <span className="block text-secondary">{t(isExample ? 'addresses.event.example' : 'addresses.event.again', { who: by.name === null ? t('shell.somebody') : visible(by.name) })}</span>}
      </Cell>
      <Cell of="answer">
        <Dot tone={toneOf(arrival)} className="me-1.5" />
        {answerWords(texts, arrival)}
      </Cell>
      <Cell of="run">
        {run ? (
          <Link to={areaPath(area, 'runs', run.id)} className="wrap-anywhere underline underline-offset-2 hover:no-underline">
            {visible(nameOfRun(run))}
          </Link>
        ) : (
          <None text={t('addresses.run.none')} />
        )}
      </Cell>
      <Cell className="@xl:text-end @max-xl:mt-2">
        {mayAct && outcome === 'refused' && hasMessage ? (
          <TakeAgain area={area} address={address.id} arrival={arrival.id} label={t('addresses.again.of', names)} onTaken={onTaken} />
        ) : (
          <LinkButton to={look} aria-current={isOpen ? 'true' : undefined} aria-label={t('addresses.look.of', names)}>
            {t('addresses.look')}
          </LinkButton>
        )}
      </Cell>
    </Row>
  )
}
