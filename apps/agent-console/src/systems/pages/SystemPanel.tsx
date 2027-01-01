/** One system below the catalogue: its connections in this area, whose account each has, and what they may do. */
import { type AppSummary, loadApp } from '@nexgile/agent-connectors/late'
import { type ReactNode, type RefObject, useMemo } from 'react'
import { addPath } from '../../connections/address.ts'
import { mayConnect } from '../../http-services/address.ts'
import { SettingsOff } from '../../new-parts/SettingsOff.tsx'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useAnswer, useNow, useTexts, type Shown } from '../../state/console.tsx'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { agoIn, dayIn, momentIn } from '../../ui/time.ts'
import { systemPath } from '../address.ts'
import { Mark, StatePill, triedWords, WithOthers } from '../parts.tsx'
import { askedBefore, isAllowed, type Connected, isFree, type PackageUse, stateOf } from '../state.ts'
import { mayTest, TestConnection } from '../TestConnection.tsx'
import { ConnectNow } from './ConnectNow.tsx'
import { FactsAndLetIn } from './Facts.tsx'

export interface SystemPanelProps {
  heading: RefObject<HTMLHeadingElement>
  area: AreaOfMe
  app: AppSummary
  connections: readonly Connected[]
  known: Pick<Shown<unknown>, 'refresh'>
  /** Of the area. */
  timeZone: string | undefined
}

export function SystemPanel({ heading, area, app, connections, known, timeZone }: SystemPanelProps) {
  const { t, language } = useTexts()
  const columns = ['account', 'whose', 'allowed', 'last'] as const
  const isTester = mayTest(area.roles)
  const mayAdd = mayConnect(area)
  const isOnePress = mayAdd && connections.length === 0 && isFree(app)
  // the list knows what the systems can do. How one signs in, and what waits for a person, stands in the whole description of this one
  const facts = useMemo(() => ({ path: `connections/facts/${app.id}`, load: async () => {
    const whole = await loadApp(app.id)
    return () => whole && <FactsAndLetIn app={whole} />
  } }), [app.id])
  return (
    <section aria-labelledby="system" className="mt-6 rounded-xl border bg-paper">
      <div className="flex flex-wrap items-center gap-3 px-4 pt-4">
        <Mark name={app.name} />
        <div className="min-w-0 grow">
          <h2 ref={heading} id="system" tabIndex={-1} className="text-title break-words">
            {app.name}
          </h2>
          <p className="text-label break-words text-secondary">{app.short[language]}</p>
        </div>
        {mayAdd && !isOnePress && (
          <LinkButton look={connections.length === 0 ? 'main' : 'usual'} to={addPath(area.id, { kind: 'app', app: app.id })} aria-label={t('connect.app.here.of', { system: app.name })}>
            {t('connect.app.here')}
          </LinkButton>
        )}
        <LinkButton look={connections.length === 0 && !mayAdd ? 'main' : 'usual'} to={systemPath(area.id, app.id)} aria-label={t('connections.open.of', { system: app.name })}>
          {t('connections.open')}
        </LinkButton>
      </div>
      <div className="space-y-2 px-4 pt-3">
        <OpenPage page={facts} />
        <WithOthers area={area.id} app={app.id} />
      </div>
      {connections.length === 0 ? (
        <div className="space-y-1 px-4 py-4">
          <p>{t('connections.none', { system: app.name })}</p>
          {isOnePress && (
            <div className="space-y-3 text-label">
              <p>{t('connections.now.more', { system: app.name })}</p>
              <ConnectNow area={area.id} app={app} onDone={() => heading.current?.focus()} />
            </div>
          )}
          {!mayAdd && (
            <div className="text-label text-secondary">
              {maySee({ needs: 'connections.save' }, area.roles) ? <SettingsOff area={area} says="connect.closed.off" /> : <p>{t('connections.none.ask')}</p>}
              <Link to={systemPath(area.id, app.id, { tab: 'accounts' })} className="inline-flex min-h-6 items-center underline underline-offset-2 pointer-coarse:min-h-11">
                {t('connections.setUp.title')}
              </Link>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* where the place is too narrow for the columns, as on a phone, each connection is a block, and the roles say that it is a table all the same */}
          <div className="@container">
            <table role="table" aria-labelledby="system" className="mt-3 w-full border-collapse text-start text-label @max-2xl:block">
              <thead role="rowgroup" className="@max-2xl:sr-only">
                <tr role="row" className="text-secondary">
                  {[...columns, ...(isTester ? (['test'] as const) : [])].map((column) => (
                    <th key={column} role="columnheader" scope="col" className="border-0 px-4 py-1.5 text-start font-normal">
                      {t(column === 'test' ? 'connections.test' : `connections.column.${column}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody role="rowgroup" className="@max-2xl:block">
                {connections.map((one) => (
                  <Row key={one.name} area={area.id} app={app} connection={one} isAsking={connections.length <= MOST_ASKED} timeZone={timeZone} test={isTester ? <Tests area={area.id} connection={one} refresh={known.refresh} /> : null} />
                ))}
              </tbody>
            </table>
          </div>
          <p className="border-t border-subtle px-4 py-3 text-label text-secondary">{t('connections.account.several')}</p>
        </>
      )}
      <p className="border-t border-subtle px-4 py-3 text-label text-secondary">
        {app.tried ? t(triedWords(isFree(app)), { day: dayIn(language, app.tried.on) }) : `${t('connections.tried.made_up_service')}. ${t('connections.tried.made_up_service.more')}`}
      </p>
    </section>
  )
}

/** For each of them the Runtime is asked who works with it. */
const MOST_ASKED = 20

const Tests = ({ area, connection, refresh }: { area: string; connection: Connected; refresh(): Promise<void> }) =>
  connection.ready.way === 'person' ? <span className="text-secondary">{'–'}</span> : <TestConnection area={area} connection={connection} refresh={refresh} />

const CELL = 'border-0 px-4 py-3 align-top @max-2xl:flex @max-2xl:flex-wrap @max-2xl:gap-x-2 @max-2xl:p-0 @max-2xl:py-0.5'

function Row({ area, app, connection, isAsking, timeZone, test }: { area: string; app: AppSummary; connection: Connected; isAsking: boolean; timeZone: string | undefined; test: ReactNode }) {
  const { t, language } = useTexts()
  const now = useNow()
  const { name, ready } = connection
  const used = ready.usedAt === null ? null : Date.parse(ready.usedAt)
  const cell = (column: 'whose' | 'allowed' | 'last', content: ReactNode): ReactNode => (
    <td role="cell" className={CELL}>
      <span aria-hidden className="text-secondary @2xl:hidden">
        {t(`connections.column.${column}`)}:
      </span>
      {content}
    </td>
  )
  return (
    <tr role="row" className="border-t border-subtle @max-2xl:block @max-2xl:space-y-1 @max-2xl:px-4 @max-2xl:py-3">
      <th role="rowheader" scope="row" className="border-0 px-4 py-3 text-start align-top font-normal @max-2xl:block @max-2xl:p-0">
        <Link to={systemPath(area, app.id, { tab: 'accounts' })} className="block font-medium break-words underline-offset-2 hover:underline">
          {name}
        </Link>
        {ready.look?.account && <span className="block wrap-anywhere text-secondary">{visible(ready.look.account.name)}</span>}
        <span className="mt-1 block">
          <StatePill state={stateOf(connection)} isFree={ready.way === 'none'} />
        </span>
      </th>
      {cell('whose', <Whose connection={connection} />)}
      {cell('allowed', isAsking ? <AllowedWithUses area={area} app={app} connection={connection} /> : <Allowed area={area} app={app} connection={connection} uses={[]} />)}
      {cell('last', <span>{used === null ? t('connections.last.never') : now - used < DAY_MS ? agoIn(language, now - used) : momentIn(language, used, timeZone)}</span>)}
      {test !== null && (
        <td role="cell" className="border-0 px-4 py-3 align-top @max-2xl:block @max-2xl:p-0 @max-2xl:pt-1">
          {test}
        </td>
      )}
    </tr>
  )
}
const DAY_MS = 24 * 60 * 60_000

export function Whose({ connection: { ready: { way, isInstalled, people, actsFor } } }: { connection: Connected }) {
  const { t } = useTexts()
  if (way === 'service_account') return <span>{t('connections.whose.service_account', { count: actsFor!.length })}</span>
  if (isInstalled) return <span>{t('connections.whose.installed')}</span>
  return <span>{way === 'person' ? people ? t('connections.whose.people', { count: people }) : t('connections.whose.nobody') : t(way === 'area' ? 'connections.whose.area' : `connections.whose.${way}`)}</span>
}

function AllowedWithUses({ connection, ...rest }: Omit<AllowedProps, 'uses'>) {
  const known = useAnswer('connections.uses', { params: { area: rest.area, connection: connection.name } }, { every: USES_MS })
  return <Allowed connection={connection} uses={known.data?.packages ?? []} {...rest} />
}
/** Who works with a connection changes with a release. */
const USES_MS = 5 * 60_000

interface AllowedProps {
  area: string
  app: AppSummary
  connection: Connected
  uses: readonly PackageUse[]
}
/** So many stand there. The others are behind the link. */
const MOST = 4

/** First what a person has to agree to, then what changes something, then what only reads. */
function Allowed({ area, app, connection: { name, ready: { allows } }, uses }: AllowedProps) {
  const { t, language } = useTexts()
  const actions = app.actions
    .filter(({ id }) => isAllowed(allows.actions, id))
    .map((action) => ({ ...action, asks: askedBefore(uses, action.id) }))
  const rank = ({ changes, asks }: (typeof actions)[number]): number => (asks === 'always' || asks === 'sometimes' ? 0 : changes ? 1 : 2)
  const sorted = actions.toSorted((a, b) => rank(a) - rank(b))
  const shown = sorted.length <= MOST + 1 ? sorted : sorted.slice(0, MOST)
  if (actions.length === 0) return <span>{t('connections.actions.none')}</span>
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1">
      {shown.map(({ id, title, asks }) => (
        <Pill key={id} tone={asks === 'always' || asks === 'sometimes' ? 'info' : 'none'}>
          {asks === 'always' || asks === 'sometimes' ? t(`connections.actions.asks.${asks}.short`, { action: title[language] }) : title[language]}
        </Pill>
      ))}
      {shown.length < sorted.length && (
        <Link to={systemPath(area, app.id, { connection: name })} className="px-1 underline underline-offset-2">
          {t('connections.actions.more', { count: sorted.length - shown.length })}
        </Link>
      )}
    </span>
  )
}
