/**
 * Where memories lie: the database of the Runtime and the services of other companies, what each of them does of all that the page Memory promises and what
 * the Runtime does in its place, and how far the entries are on their way. The address has the service that somebody looks at in it.
 */
import { useId } from 'react'
import type { Texts } from '../../i18n/index.ts'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { type Shown, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { dateIn } from '../../ui/time.ts'
import { isServiceUsed, type Kept, type Offer, type Promised, promisesOf, servicesOf, titleOf, usedOf, type WhereKept as Known } from '../service.ts'
import { CARD } from './AroundMemory.tsx'
import { ConnectService } from './ConnectService.tsx'
import { ServerTools } from './ServerTools.tsx'
import { LastTrial, OwnService, WithoutCalls } from './ServiceTrial.tsx'
import { HowItIsNow, OnTheWay, useWhereKept } from './WhereKept.tsx'

const HERE = 'here'

export function WherePage({ area }: { area: AreaOfMe }) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const nowId = useId()
  const known = useWhereKept(area.id)
  const { data } = known
  const asked = address.query().get('service')
  // whoever comes without a wish sees what is used, or what begins now
  const shown = asked ?? (data ? (data.others.find(({ state }) => state === 'moving') ?? data.service)?.id : undefined) ?? HERE
  const offer = data?.offers.find(({ id }) => id === shown)
  return (
    <Page
      title={t('memoryService.page')}
      above={
        <p className="mb-2 text-label">
          <Link to={areaPath(area.id, 'memory')} className="inline-flex min-h-6 items-center text-secondary underline-offset-2 hover:underline pointer-coarse:min-h-11">
            ← {t('memory.title')}
          </Link>
        </p>
      }
    >
      <p className="mb-4 max-w-prose text-secondary">{t('memoryService.page.what')}</p>
      <KnownPart known={known}>
        {data && (
          <>
            <Places area={area.id} now={data} shown={offer ? shown : HERE} />
            <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
              {offer ? <OneService key={offer.id} area={area} known={known} now={data} offer={offer} toNow={() => document.getElementById(nowId)} /> : <InTheRuntime isUsed={usedOf(data) === null} />}
              <div className="space-y-6">
                <HowItIsNow area={area} known={known} id={nowId} />
                {offer?.id === 'own' && <OwnService area={area} known={known} now={data} offer={offer} />}
                {offer?.joins && <ServerTools area={area} known={known} now={data} offer={offer} />}
              </div>
            </div>
            <AreaClock timeZone={data.timeZone} />
          </>
        )}
      </KnownPart>
    </Page>
  )
}

function Places({ area, now, shown }: { area: string; now: Known; shown: string }) {
  const { t } = useTexts()
  const services = servicesOf(now)
  const path = areaPath(area, 'memory', 'where')
  const all = [
    { id: HERE, title: t('memoryService.place.here'), below: t('memoryService.place.here.where'), service: undefined },
    ...now.offers.map((offer) => ({ id: offer.id, ...namesOf(t, offer), service: services.find((one) => one.id === offer.id) })),
  ]
  return (
    <nav aria-label={t('memoryService.places')}>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {all.map(({ id, title, below, service }) => {
          const isUsed = id === HERE ? usedOf(now) === null : service !== undefined && isServiceUsed(service)
          return (
            <li key={id} className="min-w-0">
              <Link
                to={`${path}?${new URLSearchParams({ service: id }).toString()}`}
                aria-current={id === shown ? 'true' : undefined}
                className={`flex h-full min-h-16 items-center gap-3 rounded-lg border px-4 py-3 ${id === shown ? 'border-accent bg-fill-selected' : 'bg-paper hover:bg-fill-selected'}`}
              >
                <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-lg bg-success-tint text-label font-semibold">
                  {title.slice(0, 1)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold wrap-anywhere">{title}</span>
                  <span className="block text-label text-secondary wrap-anywhere">{below}</span>
                  {isUsed ? (
                    <span className="mt-1 block">
                      <Pill tone="good">{t('memoryService.usedNow')}</Pill>
                    </span>
                  ) : (
                    service && (
                      <span className="mt-1 block empty:hidden">
                        <OnTheWay service={service} />
                      </span>
                    )
                  )}
                </span>
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

/** On its tile: what it is called, and whose it is. */
function namesOf(t: Texts['t'], offer: Offer): { title: string; below: string } {
  const named = titleOf(offer)
  return { title: 'key' in named ? t(named.key) : visible(named.title), below: offer.vendor === null ? t(offer.joins ? 'memoryService.server.join' : 'memoryService.own.calls') : offer.vendor === offer.title ? t('memoryService.place.cloud') : visible(offer.vendor) }
}

function InTheRuntime({ isUsed }: { isUsed: boolean }) {
  const { t } = useTexts()
  const id = useId()
  return (
    <section aria-labelledby={id} className={CARD}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={id} className="min-w-0 text-label-lg font-semibold wrap-anywhere">
          {t('memoryService.here')}
        </h2>
        {isUsed && <Pill tone="good">{t('memoryService.usedNow')}</Pill>}
      </div>
      <p className="mt-2 text-label">{t('memoryService.here.what')}</p>
      <p className="mt-2 text-label text-secondary">{t('memoryService.here.choose')}</p>
    </section>
  )
}

function OneService({ area, known, now, offer, toNow }: { area: AreaOfMe; known: Shown<Known>; now: Known; offer: Offer; toNow(): HTMLElement | null }) {
  const { t } = useTexts()
  const id = useId()
  const service = servicesOf(now).find((one) => one.id === offer.id)
  const moving = servicesOf(now).find(({ state }) => state === 'moving')
  const isAdministrator = maySee({ needs: 'memory.connect_service' }, area.roles)
  const isWell = service !== undefined && service.state !== 'leaving' && !service.isBroken && service.away === null && service.key !== 'missing'
  return (
    <section aria-labelledby={id} className={`${CARD} space-y-4`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={id} className="min-w-0 text-label-lg font-semibold wrap-anywhere">
          {namesOf(t, offer).title}
        </h2>
        {isWell ? <Pill tone={service.tried?.problem ? 'bad' : 'good'}>{t(service.tried?.problem ? 'memoryService.worksNot' : 'memoryService.works')}</Pill> : service ? null : <Pill>{t('memoryService.notConnected')}</Pill>}
      </div>
      {service && !service.isBroken && <Facts service={service} timeZone={now.timeZone} />}
      {/* for one that no company sells it stands beside, with every line of the check */}
      {service && offer.vendor !== null && service.key !== 'missing' && <LastTrial area={area} known={known} service={service} timeZone={now.timeZone} />}
      {service && service.without.length > 0 && (
        <div className="space-y-1 text-label">
          <p>{t('memoryService.without')}</p>
          <WithoutCalls calls={service.without} />
        </div>
      )}
      <Promises offer={offer} promises={service?.promises ?? offer.promises} hasTalks={service?.talks?.state === 'on'} />
      {!service && offer.forbiddenBy !== null && <Notice>{t(`memoryService.notAllowed.${offer.forbiddenBy}`)}</Notice>}
      {!service && offer.whyNot === null && isAdministrator && now.canChange && now.waits === null && (
        <>
          {moving ? <p className="text-label text-secondary">{t('memoryService.connect.busy', { service: visible(moving.title) })}</p> : <ConnectService area={area} known={known} toCard={toNow} now={now} offer={offer} />}
        </>
      )}
    </section>
  )
}

/** Where it is, and how the Runtime signs in. */
function Facts({ service, timeZone }: { service: Kept; timeZone: string }) {
  const { t, language } = useTexts()
  const { address, place, signIn, key, keyGivenAt } = service
  const facts: Array<[name: string, value: string]> = [
    ...(Object.entries(place) as Array<[keyof typeof place, string]>).map(([name, value]): [string, string] => [t(`memoryService.field.${name}`), visible(value)]),
    ...(signIn === null ? [] : [[t('memoryService.signIn'), t(`memoryService.signIn.${signIn}`)] as [string, string]]),
    ...(key === 'kept' && keyGivenAt !== null ? [[t('memoryService.key'), t('memoryService.key.since', { at: dateIn(language, Date.parse(keyGivenAt), timeZone) })] as [string, string]] : []),
    ...(key === 'named' ? [[t('memoryService.key'), t('memoryService.key.named', { name: visible(service.secret ?? '') })] as [string, string]] : []),
    ...(key === 'elsewhere' ? [[t('memoryService.key'), t('memoryService.key.elsewhere')] as [string, string]] : []),
    ...(address === null ? [] : [[t('memoryService.address'), visible(address)] as [string, string]]),
  ]
  return (
    <dl className="grid gap-x-6 gap-y-2 text-label sm:grid-cols-2">
      {facts.map(([name, value]) => (
        <div key={name} className="min-w-0">
          <dt className="text-secondary">{name}</dt>
          <dd className="font-medium wrap-anywhere">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Promises({ offer, promises, hasTalks }: { offer: Offer; promises: Offer['promises']; hasTalks: boolean }) {
  const { t } = useTexts()
  const there = ({ there: does }: Promised) => {
    if (typeof does === 'object') return <Pill tone="info">{t('memoryService.promise.after', { count: Math.max(1, Math.round(does.after / 60)) })}</Pill>
    return <Pill tone={does === 'yes' ? 'good' : 'none'}>{t(`memoryService.does.${does}`)}</Pill>
  }
  return (
    <div>
      <Table
        label={t('memoryService.promises')}
        look="short"
        columns={[
          { id: 'promise', name: t('memoryService.promises') },
          { id: 'there', name: t('memoryService.promises.there') },
          { id: 'here', name: t('memoryService.promises.here') },
        ]}
      >
        {promisesOf(promises).map((one) => (
          <Row key={one.id}>
            <RowName>{t(`memoryService.promise.${one.id}`)}</RowName>
            <Cell of="there">{there(one)}</Cell>
            <Cell of="here">{one.here === null ? '' : one.here === 'does' ? <Pill tone="info">{t('memoryService.promise.does')}</Pill> : t('memoryService.promise.checks')}</Cell>
          </Row>
        ))}
      </Table>
      {promises.ownFacts !== null && <p className="mt-2 text-label text-secondary">{t('memoryService.ownFacts', { name: promises.ownFacts })}</p>}
      {offer.talks && !hasTalks && <p className="mt-2 text-label text-secondary">{t('memoryService.talks.can', { service: visible(offer.talks.title) })}</p>}
    </div>
  )
}
