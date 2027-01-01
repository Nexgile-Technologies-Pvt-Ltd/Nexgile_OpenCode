/** From a thing in the facts of a base to its records in the systems (USE-7): what the CRM and the ERP have of it now, for whoever looks. Nobody is asked before somebody presses. */
import { rowsOf } from '@nexgile/agent-spec/values'
import { serverNow } from '@nexgile/ui/server-clock'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { type Answer, ApiError } from '../../api/client.ts'
import { One, OutsideBox, Values } from '../../inbox/pages/Values.tsx'
import { timesIn } from '../../runs/times.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { recordText } from '../from-map.ts'
import { countSystems, fieldsOfColumns, type FoundThing, isNowhere, type OfSystem, valueOfRow, whyNothing } from '../in-systems.ts'
import type { OneBase } from '../words.ts'
import { Refused } from './Refused.tsx'

/** A system that does not answer is given up by the Runtime before that. */
const MOST_MS = 60_000
/** Characters of one value in a list. */
const MOST_SIGNS = 120

type Asked<T> = { is: 'asks' } | { is: 'here'; answer: T; at: string } | { is: 'not'; why: ApiError | Lost }
/** Each press asks the systems once. The last press counts, whichever answer comes first. */
function useAsked<T>(ask: (signal: AbortSignal) => Promise<T>, said: (answer: T) => string) {
  const { voice } = useConsole()
  const [asked, setAsked] = useState<Asked<T> | null>(null)
  const last = useRef<AbortController>(undefined)
  useEffect(() => () => last.current?.abort(), [])
  const press = async (): Promise<void> => {
    last.current?.abort()
    const now = (last.current = new AbortController())
    setAsked({ is: 'asks' })
    const end: Asked<T> = await ask(now.signal).then((answer) => ({ is: 'here', answer, at: new Date(serverNow()).toISOString() }) as const, (error: unknown) => ({ is: 'not', why: failureOf(error) }) as const)
    if (now.signal.aborted) return
    setAsked(end)
    if (end.is === 'here') voice.say(said(end.answer))
  }
  return { asked, press: () => void press() }
}

interface OfThing {
  area: string
  base: OneBase
  /** Its number in the facts. */
  thing: string
}

export function InSystems({ area, base, thing }: OfThing) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const id = useId()
  const { asked, press } = useAsked(
    (signal) => client('knowledge_facts.records', { params: { area, base: base.id, thing } }, { signal, timeoutMs: MOST_MS }),
    (answer) => (answer.found.some(({ records }) => records.length > 1) ? t('bases.facts.systems.saidSeveral') : isNowhere(answer) ? t('bases.facts.systems.none') : t('bases.facts.systems.said', { count: countSystems(answer) })),
  )
  const answer = asked?.is === 'here' ? asked.answer : null
  return (
    <section aria-labelledby={id} data-in-systems={asked?.is ?? ''} className="mt-5 space-y-3 rounded-lg border bg-paper px-4 py-3 text-label">
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:justify-between">
        <div className="min-w-0">
          <h3 id={id} className="font-semibold">
            {t('bases.facts.systems')}
          </h3>
          <p className="max-w-prose text-secondary">{t('bases.facts.systems.about')}</p>
        </div>
        <Button className="shrink-0" disabled={asked?.is === 'asks'} onClick={press}>
          {t(asked === null ? 'bases.facts.systems.ask' : 'bases.facts.systems.again')}
        </Button>
      </div>
      {asked && <WhileAsked asked={asked} />}
      {answer && (
        <>
          {isNowhere(answer) && <p>{t('bases.facts.systems.none')}</p>}
          {answer.found.map((one) => (
            <Found key={one.kind} area={area} base={base} thing={thing} one={one} at={asked?.is === 'here' ? asked.at : ''} />
          ))}
          {answer.closed.map(({ title, connection, state }) => (
            <OutsideBox key={`${title} ${connection}`} source={t('bases.facts.systems.in', { name: visible(title), connection })}>
              <Nothing state={state} />
            </OutsideBox>
          ))}
          {asked?.is === 'here' && <p className="text-secondary">{t('bases.facts.systems.asked', { at: timesIn(texts.language, base.timeZone, asked.at, asked.at).time(asked.at) })}</p>}
        </>
      )}
    </section>
  )
}

/** That the systems are being asked, or why no answer came. */
function WhileAsked({ asked }: { asked: Asked<unknown> }) {
  const { t } = useTexts()
  if (asked.is === 'here') return null
  if (asked.is === 'asks') return <p>{t('bases.facts.systems.asks')}</p>
  const { why } = asked
  return <div role="alert">{why instanceof Lost ? <Notice kind="bad">{t('bases.facts.systems.unsure')}</Notice> : why.code === 'not_found' ? <Notice>{t('bases.facts.systems.gone')}</Notice> : <Refused failure={{ error: why, isHeard: true }} />}</div>
}

function Nothing({ state }: { state: OfSystem['state'] }) {
  const { t } = useTexts()
  const why = whyNothing(state)
  return why && <p>{t(why)}</p>
}

/** What a name means in one thing of the map: one record with what each system has of it, or several of which nobody knows which one is meant. */
function Found({ area, base, thing, one: { kind, title, records, hasMore, sources, lists }, at }: OfThing & { one: FoundThing; at: string }) {
  const texts = useTexts()
  const { t, language } = texts
  const times = timesIn(language, base.timeZone, at, at)
  if (records.length !== 1 || hasMore) {
    return (
      <div className="space-y-2">
        <p>{t('bases.facts.systems.several', { thing: visible(title) })}</p>
        <ul className="list-disc space-y-1 ps-5">
          {records.map((record, place) => (
            <li key={place} className="wrap-anywhere">
              <bdi>{recordText(texts, record)}</bdi>
            </li>
          ))}
        </ul>
        {hasMore && <p className="text-secondary">{t('bases.facts.systems.more')}</p>}
      </div>
    )
  }
  return (
    <div className="space-y-3">
      <p className="wrap-anywhere">
        {visible(title)}: <bdi className="font-semibold">{recordText(texts, records[0]!)}</bdi>
      </p>
      {sources.map(({ title: name, connection, state, columns, rows }) => (
        <OutsideBox key={`${name} ${connection}`} source={t('bases.facts.systems.in', { name: visible(name), connection })}>
          <Nothing state={state} />
          <div className="space-y-4">
            {rows.map((row, place) => (
              <div key={place}>
                <Values value={valueOfRow(columns, row)} fields={fieldsOfColumns(columns)} times={times} />
              </div>
            ))}
          </div>
        </OutsideBox>
      ))}
      {lists.length > 0 && (
        <div className="space-y-2">
          <h4 className="font-semibold">{t('bases.facts.systems.lists')}</h4>
          <ul className="space-y-2">
            {lists.map((list) => (
              <ListOfIt key={list.link} area={area} base={base} thing={thing} kind={kind} of={title} list={list} />
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

/** A list whose rows name the record, such as the invoices of a customer. Its system is asked when somebody wants to see it. */
function ListOfIt({ area, base, thing, kind, of, list }: OfThing & { kind: string; of: string; list: FoundThing['lists'][number] }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const name = visible(list.title)
  const { asked, press } = useAsked<Answer<'knowledge_facts.records_list'>>(
    (signal) => client('knowledge_facts.records_list', { params: { area, base: base.id, thing, kind, link: list.link } }, { signal, timeoutMs: MOST_MS }),
    (answer) => t('shell.list.shows', { count: answer.rows.length }),
  )
  return (
    <li data-list={list.link} className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p id={id} className="min-w-0 wrap-anywhere">
          {t('bases.facts.systems.in', { name, connection: list.connection })} <span className="text-secondary">· {visible(list.how)} · {visible(of)}</span>
        </p>
        <Button disabled={asked?.is === 'asks'} aria-describedby={id} onClick={press}>
          {t(asked === null ? 'bases.facts.systems.list.show' : 'bases.facts.systems.again')}
        </Button>
      </div>
      {asked && <WhileAsked asked={asked} />}
      {asked?.is === 'here' && <Rows at={asked.at} timeZone={base.timeZone} of={asked.answer} />}
    </li>
  )
}

function Rows({ of: { title, connection, state, columns, rows, hasMore }, timeZone, at }: { of: OfSystem; timeZone: string; at: string }): ReactNode {
  const { t, language } = useTexts()
  const source = t('bases.facts.systems.in', { name: visible(title), connection })
  const times = timesIn(language, timeZone, at, at)
  const fields = fieldsOfColumns(columns)
  const cell = (row: OfSystem['rows'][number], name: string): ReactNode => {
    // of the whole row, because the currency of an amount can stand beside it
    const one = rowsOf(valueOfRow(columns, row), fields).rows[columns.findIndex((column) => column.name === name)]
    return one && <One row={one} times={times} most={MOST_SIGNS} />
  }
  if (rows.length === 0) return <OutsideBox source={source}>{state === 'none' ? <p>{t('bases.facts.systems.list.none')}</p> : <Nothing state={state} />}</OutsideBox>
  return (
    <OutsideBox source={source} note={hasMore ? t('bases.facts.systems.list.first', { count: rows.length }) : undefined}>
      <div className="-mx-3 -my-2 overflow-x-auto">
        <Table label={source} isInCard look={columns.length > 5 ? 'many' : 'few'} columns={columns.map(({ name, title: head }) => ({ id: name, name: visible(head) }))}>
          {rows.map((row, place) => (
            <Row key={place}>
              {columns.map(({ name }, column) => (column === 0 ? <RowName key={name}>{cell(row, name)}</RowName> : <Cell key={name} of={name}>{cell(row, name)}</Cell>))}
            </Row>
          ))}
        </Table>
      </div>
    </OutsideBox>
  )
}
