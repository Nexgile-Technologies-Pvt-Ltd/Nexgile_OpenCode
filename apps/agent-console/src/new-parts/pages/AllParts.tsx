/** `areas/<area>/new-parts`: every part in one table, with the search and the switch of each. */
import { type ReactNode, useEffect, useState } from 'react'
import { areaPath } from '../../state/address.ts'
import { useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { Cell, type Column, Row, RowName, Table } from '../../ui/Table.tsx'
import { useHeard } from '../../ui/Voice.tsx'
import { partOf, titleOf, wordsIn } from '../title.ts'
import { type PartNow, stageOf, triedShort } from '../words.ts'
import { NeedsInShort } from './Needs.tsx'
import { StateOfPart, type StateProps } from './State.tsx'

const SHOWS = ['all', 'on', 'ready', 'missing'] as const
type Show = (typeof SHOWS)[number]
const showIn = (query: URLSearchParams): Show => SHOWS.find((one) => one === query.get('show')) ?? 'all'
/** The address follows a moment later: a browser takes only so many changes of it in a minute. */
const PAUSE_MS = 400

const plain = (text: string): string => text.toLocaleLowerCase().normalize('NFKD').replace(/\p{M}/gu, '')

export type AllPartsProps = Omit<StateProps, 'part' | 'goesTo'>

export function AllParts(props: AllPartsProps) {
  const texts = useTexts()
  const { t } = texts
  const { address } = useConsole()
  const { all, waiting, area } = props
  const [search, setSearch] = useState(() => address.query().get('search') ?? '')
  const [show, setShow] = useState<Show>(() => showIn(address.query()))
  const place = usePlace()
  // the link to this page in the navigation, which names no filter
  useEffect(() => {
    const there = address.query().get('search') ?? ''
    setSearch((now) => (now.trim() === there ? now : there))
    setShow(showIn(address.query()))
  }, [address, place])
  // "back" and a link come to the same list
  useEffect(() => {
    const timer = setTimeout(() => {
      const query = address.query()
      const wanted = { search: search.trim(), show: show === 'all' ? '' : show }
      if (Object.entries(wanted).every(([name, value]) => (query.get(name) ?? '') === value)) return
      for (const [name, value] of Object.entries(wanted)) {
        if (value === '') query.delete(name)
        else query.set(name, value)
      }
      address.go(areaPath(area.id, 'new-parts') + (query.size > 0 ? `?${query.toString()}` : ''), { replace: true })
    }, PAUSE_MS)
    return () => clearTimeout(timer)
  }, [search, show])

  const words = plain(search).split(/\s+/).filter(Boolean)
  const fits = (part: PartNow): boolean => {
    const known = partOf(part.name)
    const text = plain([part.name, titleOf(texts, part.name), known ? wordsIn(texts, known.does) : ''].join(' '))
    return words.every((word) => text.includes(word))
  }
  const found = [...all.values()].filter(fits).sort((one, other) => titleOf(texts, one.name).localeCompare(titleOf(texts, other.name), texts.language))
  const stages = new Map(found.map((part) => [part.name, stageOf(part, all, waiting)]))
  const count = (one: Show): number => (one === 'all' ? found.length : [...stages.values()].filter((stage) => stage === one).length)
  // one that was just turned stays where it is until somebody chooses another list: its row does not go away under the hand of the person
  const [stays, setStays] = useState<ReadonlySet<string>>(new Set())
  const shown = found.filter(({ name }) => show === 'all' || stages.get(name) === show || stays.has(name))
  useHeard(() => (shown.length === 0 ? t('newParts.nothing') : t('newParts.found', { count: shown.length })), { when: JSON.stringify([words, show]) })

  const columns: Column[] = [
    { id: 'part', name: t('newParts.part'), className: '@4xl:w-[33%]' },
    { id: 'tried', name: t('newParts.tried'), className: '@4xl:w-[25%]' },
    { id: 'needs', name: t('newParts.needs'), className: '@4xl:w-[23%]' },
    { id: 'state', name: t('newParts.state'), isUnseen: true },
  ]
  return (
    <section aria-label={t('newParts.title')} className="min-w-0">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <input type="search" aria-label={t('newParts.find')} placeholder={t('newParts.find')} maxLength={200} value={search} onChange={(event) => (setSearch(event.target.value), setStays(new Set()))} className={`${FIELD} max-w-72`} />
        <Segments label={t('newParts.show')} field="show" options={SHOWS.map((id) => ({ id, name: t(`newParts.show.${id}`, { count: count(id) }) }))} chosen={show} onChoose={(one) => (setShow(one), setStays(new Set()))} />
        <p className="ms-auto text-label text-secondary">{t('newParts.within')}</p>
      </div>
      {shown.length === 0 ? (
        <Notice>{t('newParts.nothing')}</Notice>
      ) : (
        <Table label={t('newParts.title')} columns={columns} look="many">
          {shown.map((part) => (
            <OneRow key={part.name} {...props} part={part} refresh={() => (setStays((before) => new Set([...before, part.name, ...part.lacks])), props.refresh())} />
          ))}
        </Table>
      )}
    </section>
  )
}

function OneRow({ part, ...props }: AllPartsProps & { part: PartNow }): ReactNode {
  const texts = useTexts()
  const { area } = props
  const known = partOf(part.name)
  const id = `part-${part.name}`
  return (
    <Row data-part={part.name}>
      <RowName>
        <Link id={id} to={areaPath(area.id, 'new-parts', part.name)} className="font-semibold underline-offset-2 hover:underline">
          {titleOf(texts, part.name)}
        </Link>
        {known && <p className="text-secondary">{wordsIn(texts, known.does)}</p>}
      </RowName>
      <Cell of="tried">{known && <Pill tone={known.tried.with === 'made_up' ? 'info' : 'good'}>{triedShort(texts, known.tried)}</Pill>}</Cell>
      <Cell of="needs">
        <NeedsInShort area={area} part={part} />
      </Cell>
      <Cell>
        <StateOfPart {...props} part={part} goesTo={() => document.getElementById(id)} />
      </Cell>
    </Row>
  )
}
