/** The whole graph as a table (KNW-5): everything that the picture has, for whoever does not see it, does not use a mouse, or wants to read. The same filters give the same numbers. */
import { type ReactNode, useEffect, useState } from 'react'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Failed, Waiting } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { dateIn } from '../../ui/time.ts'
import { factsPath } from '../address.ts'
import { kindName, linkWords } from '../facts.ts'
import { type List, type Listed, listedIn, listIn, LISTS } from '../whole/listed.ts'
import { factsText, thingsText } from '../whole/words.ts'
import { FactSourceLink, Sentence } from './fact-parts.tsx'
import { NotAsked } from './NotAsked.tsx'
import type { OfWhole } from './WholeFacts.tsx'

const EVERY_MS = 120_000
const LINK = 'font-medium underline decoration-control underline-offset-2 wrap-anywhere hover:decoration-current pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center'

export function WholeTable(of: OfWhole) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const query = address.query()
  const [list, listed] = [listIn(query), listedIn(query)]
  /** Another list, or the same one with other words. */
  const go = (next: List, shows: Partial<Listed> = {}, isNew = true): void => address.go(of.tableAt(next, shows), isNew ? {} : { replace: true, isByPerson: false })
  const parts: Record<List, ReactNode> = {
    kinds: <Kinds {...of} />, relations: <Relations {...of} />, things: <Things {...of} listed={listed} go={go} />, facts: <Facts {...of} listed={listed} go={go} />,
  }
  return (
    // no part of its own: "Facts" is the name of the whole page as well
    <div data-list={list} className="space-y-3">
      <h2 className="sr-only">
        {t(`bases.whole.list.${list}`)}
      </h2>
      <Segments label={t('bases.whole.list')} field="list" options={LISTS.map((id) => ({ id, name: t(`bases.whole.list.${id}`) }))} chosen={list} onChoose={(next) => go(next)} />
      {parts[list]}
    </div>
  )
}

/** What the picture shows at first sight, for the two short lists. */
function useCounted({ area, base, query }: OfWhole) {
  return useAnswer('knowledge_facts.whole', { params: { area: area.id, base: base.id }, query }, { every: EVERY_MS })
}

function Kinds(of: OfWhole) {
  const texts = useTexts()
  const { t } = texts
  const known = useCounted(of)
  const { data } = known
  const number = (value: number): string => new Intl.NumberFormat(texts.language).format(value)
  if (!data) return known.error ? <Failed {...known} /> : <Waiting isLost={known.isLost} />
  if (data.circles.length === 0) return <p className="text-label text-secondary">{t(of.isAll ? 'bases.whole.empty' : 'bases.whole.none')}</p>
  return (
    <>
      <p className="text-label text-secondary">{[thingsText(texts, data.things), factsText(texts, data.facts)].join(' · ')}</p>
      {data.isPart && <Notice>{t('bases.whole.part')}</Notice>}
      <Table label={t('bases.whole.list.kinds')} look="short" columns={[{ id: 'kind', name: t('bases.whole.column.kind') }, { id: 'things', name: t('bases.whole.column.things') }, { id: 'facts', name: t('bases.whole.column.facts') }]}>
        {data.circles.filter(({ inside }) => inside === null).map(({ kind, things, facts }) => (
          <Row key={kind}>
            <RowName>
              <Link to={of.tableAt('things', { of: kind })} className={LINK}>
                {kindName(of.view, kind)}
              </Link>
            </RowName>
            <Cell of="things" className="tabular-nums">{number(things)}</Cell>
            <Cell of="facts" className="tabular-nums">{number(facts)}</Cell>
          </Row>
        ))}
      </Table>
    </>
  )
}

function Relations(of: OfWhole) {
  const { t, language } = useTexts()
  const known = useCounted(of)
  const { data } = known
  if (!data) return known.error ? <Failed {...known} /> : <Waiting isLost={known.isLost} />
  if (data.lines.length === 0) return <p className="text-label text-secondary">{t(of.isAll ? 'bases.whole.empty' : 'bases.whole.none')}</p>
  return (
    <>
      {data.isPart && <Notice>{t('bases.whole.part')}</Notice>}
      <Table label={t('bases.whole.list.relations')} look="few" columns={[{ id: 'link', name: t('bases.whole.column.link') }, { id: 'from', name: t('bases.whole.column.from') }, { id: 'to', name: t('bases.whole.column.to') }, { id: 'facts', name: t('bases.whole.column.facts') }]}>
        {data.lines.map(({ from, to, link, facts }) => (
          <Row key={`${from} ${link} ${to}`}>
            <RowName>
              <Link to={of.tableAt('facts', { from, to }, { links: [link] })} className={LINK}>
                {linkWords(of.view, link)}
              </Link>
            </RowName>
            <Cell of="from">{kindName(of.view, from)}</Cell>
            <Cell of="to">{kindName(of.view, to)}</Cell>
            <Cell of="facts" className="tabular-nums">{new Intl.NumberFormat(language).format(facts)}</Cell>
          </Row>
        ))}
      </Table>
    </>
  )
}

interface ListProps extends Omit<OfWhole, 'go'> {
  listed: Listed
  go(list: List, shows?: Partial<Listed>, isNew?: boolean): void
}

const REST_MS = 300
function Things({ area, base, view, query, tableAt, listed, go }: ListProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { place, of, search, sort, after } = listed
  const [written, setWritten] = useState(search)
  useEffect(() => {
    if (written.trim() === search) return
    const timer = setTimeout(() => go('things', { ...listed, search: written.trim(), after: null }, false), REST_MS)
    return () => clearTimeout(timer)
  }, [written])
  const known = useAnswer('knowledge_facts.whole_things', { params: { area: area.id, base: base.id }, query: { ...query, ...(place !== null && { place }), ...(of !== null && { of }), ...(search !== '' && { search }), sort, ...(after !== null && { after }) } }, { every: EVERY_MS })
  const { data } = known
  return (
    <>
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-48 flex-1 text-label sm:max-w-72">
          <span className="mb-1 block text-secondary">{t('bases.facts.find')}</span>
          <input type="search" value={written} maxLength={200} onChange={({ target }) => setWritten(target.value)} className={FIELD} />
        </label>
        <label className="text-label">
          <span className="mb-1 block text-secondary">{t('bases.whole.column.kind')}</span>
          <select value={of ?? ''} onChange={({ target }) => go('things', { ...listed, of: target.value || null, place: null, after: null }, false)} className={FIELD}>
            <option value="">{t('bases.whole.filter.all')}</option>
            {view.kinds.map(({ id }) => (
              <option key={id} value={id}>
                {kindName(view, id)}
              </option>
            ))}
          </select>
        </label>
        <label className="text-label">
          <span className="mb-1 block text-secondary">{t('bases.whole.sort')}</span>
          <select value={sort} onChange={({ target }) => go('things', { ...listed, sort: target.value === 'name' ? 'name' : 'facts', after: null }, false)} className={FIELD}>
            <option value="facts">{t('bases.whole.sort.facts')}</option>
            <option value="name">{t('bases.whole.sort.name')}</option>
          </select>
        </label>
      </div>
      {place !== null && (
        <p className="text-label text-secondary">
          {t('bases.whole.list.ofPlace')}{' '}
          <Link to={tableAt('things')} className="underline underline-offset-2">
            {t('bases.whole.list.allThings')}
          </Link>
        </p>
      )}
      {!data && (known.error ? <Failed {...known} /> : <Waiting isLost={known.isLost} />)}
      {data && (
        <>
          <p className="text-label text-secondary">{thingsText(texts, data.count)}</p>
          {data.isPart && <Notice>{t('bases.whole.part')}</Notice>}
          {data.things.length === 0 ? (
            <p className="text-label text-secondary">{nothingOn(t, after ?? '', t('bases.whole.find.none'))}</p>
          ) : (
            <Table label={t('bases.whole.list.things')} look="short" columns={[{ id: 'thing', name: t('bases.whole.column.thing') }, { id: 'kind', name: t('bases.whole.column.kind') }, { id: 'facts', name: t('bases.whole.column.facts') }]}>
              {data.things.map(({ id, kind, name, facts }) => (
                <Row key={id}>
                  <RowName>
                    <Link to={factsPath(area.id, base.id, '', { thing: id })} className={LINK}>
                      <bdi>{visible(name)}</bdi>
                    </Link>
                  </RowName>
                  <Cell of="kind">{kindName(view, kind)}</Cell>
                  <Cell of="facts" className="tabular-nums">{new Intl.NumberFormat(language).format(facts)}</Cell>
                </Row>
              ))}
            </Table>
          )}
          <ListPages label={t('bases.facts.pages')} back={after === null ? null : { text: t('bases.facts.first'), go: () => go('things', { ...listed, after: null }) }} on={data.next === null ? null : { text: t('bases.whole.next'), go: () => go('things', { ...listed, after: data.next }) }} />
        </>
      )}
    </>
  )
}

function Facts({ area, base, view, query, isAll, tableAt, listed, go }: ListProps) {
  const texts = useTexts()
  const { address } = useConsole()
  const { t, language } = texts
  const { from, to, after } = listed
  const known = useAnswer('knowledge_facts.whole_facts', { params: { area: area.id, base: base.id }, query: { ...query, ...(from !== null && { from }), ...(to !== null && { to }), ...(after !== null && { after }) } }, { every: EVERY_MS })
  const { data } = known
  if (!data) return known.error ? <Failed {...known} /> : <Waiting isLost={known.isLost} />
  const isBetween = from !== null || to !== null
  return (
    <>
      {isBetween && (
        <p className="text-label text-secondary">
          {t('bases.whole.list.between', { from: from === null ? t('bases.whole.filter.all') : kindName(view, from), to: to === null ? t('bases.whole.filter.all') : kindName(view, to) })}{' '}
          <Link to={tableAt('facts')} className="underline underline-offset-2">
            {t('bases.whole.list.allFacts')}
          </Link>
        </p>
      )}
      {data.count !== null && <p className="text-label text-secondary">{factsText(texts, data.count)}</p>}
      <NotAsked sources={data.notAsked} />
      {data.facts.length === 0 ? (
        <p className="text-label text-secondary">{nothingOn(t, after ?? '', t(isAll && !isBetween ? 'bases.whole.empty' : 'bases.whole.none'))}</p>
      ) : (
        <Table label={t('bases.whole.list.facts')} look="few" columns={[{ id: 'fact', name: t('bases.whole.column.fact') }, { id: 'document', name: t('bases.whole.column.document'), className: 'w-1/4' }, { id: 'sure', name: t('bases.whole.column.sure'), className: 'w-24' }, { id: 'found', name: t('bases.whole.column.found'), className: 'w-32' }]}>
          {data.facts.map((fact) => (
            <Row key={fact.id} data-fact={fact.id}>
              <RowName>
                <Sentence map={view} fact={fact} onPress={(thing) => address.go(factsPath(area.id, base.id, '', { thing }))} /> {fact.state !== 'approved' && <Pill tone="info">{t(`bases.facts.state.${fact.state}`)}</Pill>} {fact.contradicts && <Pill tone="bad">{t('bases.facts.contradicts')}</Pill>}
                <span dir="auto" className="mt-1 block text-secondary">
                  {t('bases.quoted', { name: visible(fact.words) })}
                </span>
              </RowName>
              <Cell of="document">
                <FactSourceLink area={area.id} base={base} version={view.version} fact={fact} />
              </Cell>
              <Cell of="sure" className="tabular-nums">{fact.sure === null ? t('bases.whole.sure.unknown') : new Intl.NumberFormat(language, { style: 'percent' }).format(fact.sure / 100)}</Cell>
              <Cell of="found">{dateIn(language, Date.parse(fact.foundAt), base.timeZone)}</Cell>
            </Row>
          ))}
        </Table>
      )}
      <ListPages label={t('bases.facts.pages')} back={after === null ? null : { text: t('bases.facts.first'), go: () => go('facts', { ...listed, after: null }) }} on={data.next === null ? null : { text: t('bases.whole.next'), go: () => go('facts', { ...listed, after: data.next }) }} />
    </>
  )
}
