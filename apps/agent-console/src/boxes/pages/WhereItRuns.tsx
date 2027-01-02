/** Two cards: where code of the area runs now and where its browsers do, and what leaves the network with each place. An administrator connects a place outside here, with a reason (APP-4, docs/agents/outside-places.md). */
import { type ReactNode, useId, useMemo } from 'react'
import { inWords } from '../../i18n/in-words.ts'
import { withLateTexts } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { type Shown, useTexts } from '../../state/console.tsx'
import { CARD } from '../../ui/card.ts'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { Cell, type Column, Row, RowName, Table } from '../../ui/Table.tsx'
import { momentIn } from '../../ui/time.ts'
import type { State } from '../standing.ts'
import { DOES, type Does, LEAVES, type Own, ownDoes, type Place, placeDoes, type Runs, TONES, type Where } from '../where.ts'

const FORM = { path: 'boxes/place', load: async () => (await withLateTexts(import('./PlaceForm.tsx'), 'agents.stop', 'agents.stop.covers', 'alerts', 'budgets', 'changes', 'memoryService', 'places', 'reads', 'secrets', 'setting')).PlaceButtons }

interface WhereItRunsProps {
  area: AreaOfMe
  me: { id: string }
  known: Shown<Where>
  now: Where
  /** The walls of the own boxes for code. Null: there is none, or nobody knows. */
  way: State['way'] | null
}

export function WhereItRuns({ now, way, ...rest }: WhereItRunsProps) {
  const { t } = useTexts()
  const { code, browsers, sites, refused } = now
  const placesFor = (runs: Runs): Place[] => now.places.filter((place) => place.runs === runs)
  return (
    <div className="grid max-w-6xl items-start gap-6 lg:grid-cols-2">
      {code && (
        <Card {...rest} runs="code" own={code} places={placesFor('code')} timeZone={now.timeZone} canChange={now.canChange} walls={way === 'gvisor' || way === 'container' ? t(`places.walls.${way}`) : null} />
      )}
      {browsers && (
        <Card {...rest} runs="browsers" own={browsers} places={placesFor('browsers')} timeZone={now.timeZone} canChange={now.canChange} walls={null}>
          {sites !== null && <Pill tone={sites === 0 ? 'none' : 'good'}>{t('places.sites', { count: sites })}</Pill>}
          {refused && <p className="text-label text-secondary wrap-anywhere">{t('places.refused', { site: visible(refused.site), service: refused.place })}</p>}
        </Card>
      )}
    </div>
  )
}

interface CardProps extends Omit<WhereItRunsProps, 'now' | 'way'> {
  runs: Runs
  own: Own
  places: readonly Place[]
  timeZone: string
  canChange: boolean
  walls: string | null
  children?: ReactNode
}

function Card({ area, me, known, runs, own, places, timeZone, canChange, walls, children }: CardProps) {
  const { t } = useTexts()
  const id = useId()
  const columns = useMemo((): Column[] => [{ id: 'place', name: t('places.column.place'), className: 'w-2/5' }, { id: 'state', name: t('places.column.state') }, { id: 'leaves', name: t('places.column.leaves') }], [t])
  return (
    <section aria-labelledby={id} data-runs={runs} className={`space-y-3 ${CARD}`}>
      <h2 id={id} className="text-label-lg font-semibold">
        {t(`places.${runs}`)}
      </h2>
      <div className="-mx-4">
        <Table label={t(`places.${runs}`)} columns={columns} look="small" isInCard>
          <Line data="own" name={t(`places.own.${runs}`)} about={walls} does={ownDoes(own, places)} why={own.why} leaves={t(`places.own.${runs}.leaves`)} />
          {places.map((place) => (
            <Line
              key={place.id} data={place.id} name={place.title} does={placeDoes(place, own)} why={place.forbiddenBy === null ? place.now?.state?.why ?? null : null}
              about={<>{t('places.yours')}{place.now?.region && <>{' · '}<span className="whitespace-nowrap">{place.now.region}</span></>}</>}
              leaves={<Pill tone="info">{inWords(t, LEAVES, place.leaves)}</Pill>}
            />
          ))}
        </Table>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 empty:hidden">{children}</div>
      {places.map((place) => (
        <Connected key={place.id} area={area} me={me} known={known} place={place} timeZone={timeZone} canChange={canChange} />
      ))}
    </section>
  )
}

interface LineProps {
  data: string
  name: string
  about: ReactNode
  does: Does
  /** In the words of the Runtime, or of the place. */
  why: string | null
  leaves: ReactNode
}

function Line({ data, name, about, does, why, leaves }: LineProps) {
  const { t } = useTexts()
  return (
    <Row data-place={data} data-does={does}>
      <RowName>
        <span className="block font-semibold">{name}</span>
        {about && <span className="block text-secondary">{about}</span>}
        {why && (
          <span lang="en" className="mt-1 block">
            {visible(why)}
          </span>
        )}
      </RowName>
      <Cell of="state">
        <Pill tone={TONES[does]}>{inWords(t, DOES, does)}</Pill>
      </Cell>
      <Cell of="leaves">{leaves}</Cell>
    </Row>
  )
}

/** Who said yes to it and why, how much of it is in use, and the buttons of an administrator. */
function Connected({ area, me, known, place, timeZone, canChange }: Pick<CardProps, 'area' | 'me' | 'known' | 'timeZone' | 'canChange'> & { place: Place }) {
  const { t, language } = useTexts()
  const { now, title, forbiddenBy, whyNot } = place
  const isAdministrator = area.roles.includes('administrator')
  return (
    <div data-connect={place.id} className="space-y-2 text-label">
      {now && (
        <>
          <p className="text-secondary wrap-anywhere">{t('places.by', { who: visible(now.by.name ?? now.by.id), at: momentIn(language, Date.parse(now.at), timeZone), service: title, reason: visible(now.reason) })}</p>
          {forbiddenBy === null && <p className="text-secondary">{t(`places.open.${place.runs}`, { open: now.open, most: now.atOnce })}</p>}
        </>
      )}
      {whyNot && (
        <p lang="en" className="wrap-anywhere">
          {visible(whyNot)}
        </p>
      )}
      {isAdministrator && canChange && (forbiddenBy === null || now !== null) ? (
        <OpenPage page={FORM} area={area} me={me} known={known} place={place} />
      ) : (
        forbiddenBy === null && now === null && <p className="text-secondary">{t(canChange ? 'places.who' : 'places.noSettings', { service: title })}</p>
      )}
    </div>
  )
}
