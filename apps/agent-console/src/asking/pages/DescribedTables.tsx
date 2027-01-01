/** What the packages of the area say about the tables of the database: one card for the one that is open, and the names of the others above it. */
import { useLinesShown } from '@nexgile/ui/page-search'
import { type Shown, useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { useOpened } from '../../state/use-opened.ts'
import type { Answer } from '../../api/client.ts'
import { Button } from '../../ui/Button.tsx'
import { CARD } from '../../ui/card.ts'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { maySee } from '../../pages/index.ts'
import { useFound } from '../../work/useFound.tsx'
import { openedAt, questionsPath } from '../address.ts'
import { described, type Described, linesOf, together } from '../fields.ts'
import type { OfDatabase } from './AskPage.tsx'
import { FieldTable } from './FieldTable.tsx'

/** So many names stand there at once. */
const AT_ONCE = 50

export function DescribedTables({ area, connection, database: { tables, isOfDocuments, studio } }: OfDatabase) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const [asked, setMost] = useOpened('tables', AT_ONCE)
  const most = useLinesShown(asked)
  // the same place can be described by two packages
  const places = [...new Map(together(tables).map((all) => [all[0]!.place, all])).entries()].map(([place, all]) => ({ place, title: all[0]!.title, lists: all.length - 1 }))
  const { found, field } = useFound(places, { textsOf: ({ place, title }) => [place, title], label: isOfDocuments ? 'asking.find.documents' : 'asking.find', said: 'asking.found' })
  const query = address.query()
  const wanted = query.get('table')
  const open = places.find(({ place }) => place === wanted)?.place ?? (wanted === null ? places[0]?.place : undefined)
  if (places.length === 0) {
    return (
      <Notice title={t(isOfDocuments ? 'asking.none.documents' : 'asking.none')}>
        <p>{t(maySee({ needs: 'connections.questions.look' }, area.roles) ? 'asking.none.look' : 'asking.none.wait')}</p>
      </Notice>
    )
  }
  return (
    <section aria-label={t('asking.described')} className="min-w-0 space-y-4">
      {places.length > 1 && (
        <div className="space-y-2">
          {field}
          {found.length === 0 && <p className="text-label text-secondary">{t('asking.notFound')}</p>}
          <ul aria-label={t(isOfDocuments ? 'asking.tables.documents' : 'asking.tables')} className="flex flex-wrap gap-2">
            {found.slice(0, most).map(({ place, title }) => (
              <li key={place} className="max-w-full min-w-0">
                <Link
                  to={openedAt(questionsPath(area.id, connection), query, { table: place })}
                  aria-current={place === open ? 'true' : undefined}
                  className="inline-flex min-h-8 max-w-full items-center rounded-full border border-subtle bg-paper px-3 py-1 text-label wrap-anywhere hover:bg-fill-hover aria-[current]:border-accent aria-[current]:bg-accent-tint aria-[current]:font-semibold pointer-coarse:min-h-11"
                >
                  <span>
                    <bdi>{visible(place)}</bdi>
                    {title !== place && <bdi className="text-secondary"> {visible(title)}</bdi>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {found.length > most && <Button onClick={() => setMost(most + AT_ONCE)}>{t('asking.more', { count: found.length - most })}</Button>}
        </div>
      )}
      {open === undefined ? <Notice>{t('asking.gone', { table: visible(wanted ?? '') })}</Notice> : <OpenTable key={open} area={area.id} connection={connection} place={open} studio={studio} />}
    </section>
  )
}

function OpenTable({ area, connection, place, studio }: { area: string; connection: string; place: string; studio: string | null }) {
  const known: Shown<Answer<'connections.questions.table'>> = useAnswer('connections.questions.table', { params: { area, connection }, query: { place } })
  // each package says what it means there
  const packages = [...Map.groupBy(known.data?.tables ?? [], (table) => table.package).values()]
  return (
    <KnownPart known={known} isSecond>
      <div className="space-y-4">
        {packages.map((tables) => (
          <Card key={tables[0]!.package} place={place} tables={tables} studio={studio} />
        ))}
      </div>
    </KnownPart>
  )
}

function Card({ place, tables, studio }: { place: string; tables: readonly Described[]; studio: string | null }) {
  const { t } = useTexts()
  const [first] = tables
  const { packageTitle, version, whyNot, also, zone } = first!
  const inWords = tables.map(described)
  const numbers = tables.flatMap((table) => table.numbers)
  const hasTimes = inWords.some(({ fields }) => fields.some(({ kind }) => kind === 'moment'))
  return (
    <article aria-label={visible(place)} data-described={place} className={`${CARD} space-y-3`}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <h2 className="min-w-0 text-title wrap-anywhere">
          <bdi>{visible(place)}</bdi>
        </h2>
        <Pill tone="good" hasName>{t('asking.from', { package: visible(packageTitle), version: visible(version) })}</Pill>
      </div>
      <p className="break-words">
        <span className="font-medium">{visible(first!.title)}</span>
        {first!.description !== null && <span className="text-secondary">: {visible(first!.description)}</span>}
      </p>
      {also.length > 0 && <p className="text-label break-words text-secondary">{t('asking.also', { words: also.map(visible).join(', ') })}</p>}
      {whyNot !== null && <Notice>{visible(whyNot)}</Notice>}
      <FieldTable label={t('asking.fields', { table: visible(place) })} lines={linesOf(inWords)} />
      <WhoSees tables={tables} />
      {numbers.length > 0 && (
        <section className="space-y-1 text-label">
          <h3 className="font-semibold">{t('asking.numbers')}</h3>
          <ul className="space-y-1">
            {numbers.map(({ id, title, formula, where, unit }) => (
              <li key={id} className="break-words">
                {visible(title)}{unit !== null && `, ${visible(unit)}`}: <bdi className="font-mono text-secondary">{visible(formula)}{where !== null && ` · ${visible(where)}`}</bdi>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="text-label text-secondary">
        {hasTimes && `${t('asking.day', { zone: zone === null ? 'UTC' : visible(zone) })} `}{t('asking.inStudio')}{' '}
        {studio !== null && (
          <a href={studio} target="_blank" rel="noreferrer" className="underline underline-offset-2">
            {t('asking.toStudio')}
          </a>
        )}
      </p>
    </article>
  )
}

/** Whose rows a role sees, for the table and for each list in its documents that says it in another way. */
function WhoSees({ tables }: { tables: readonly Described[] }) {
  const { t } = useTexts()
  const wayOf = ({ rows }: Described): string => JSON.stringify(rows)
  const [first, ...lists] = tables
  const shown = [first!, ...lists.filter((list) => wayOf(list) !== wayOf(first!))]
  return (
    <section className="space-y-1 text-label" data-who-sees>
      <h3>
        <Pill tone="good">{t('asking.who')}</Pill>
      </h3>
      {shown.map((table) => (
        <div key={table.id}>
          {shown.length > 1 && <p className="mt-1 text-secondary wrap-anywhere">{visible(table.place)}</p>}
          {table.rows.length === 0 ? (
            <p>{t('asking.who.nobody')}</p>
          ) : (
            <ul className="space-y-0.5">
              {table.rows.map(({ role, where }, index) => (
                <li key={index} className="break-words">
                  <bdi className="font-medium">{visible(role)}</bdi>: {where === null ? t('asking.who.every') : <>{t('asking.who.where')} <bdi className="font-mono wrap-anywhere">{visible(whereWords(where, t))}</bdi></>}
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </section>
  )
}

/** A condition as the package has it, and who asks in words: `region == "DE"`, `sales_person == the email address of the person`. */
export const whereWords = (where: string, t: (key: 'asking.who.email' | 'asking.who.id') => string): string => where.replaceAll('${person.email}', t('asking.who.email')).replaceAll('${person.id}', t('asking.who.id'))
