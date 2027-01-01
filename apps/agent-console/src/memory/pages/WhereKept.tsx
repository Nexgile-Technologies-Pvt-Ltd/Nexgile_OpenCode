/**
 * Where the memory of the area is kept: in the database of the Runtime, or in a service of another company. With such a service texts leave the network,
 * so this says so for as long as it is used, with who said yes to it, when and why. On the list of the memory it is short, and on the page "Where
 * memories lie" (`WherePage.tsx`) an administrator changes it too.
 */
import { type ReactNode, useId } from 'react'
import { NoSettingsHere } from '../../new-parts/NoSettingsHere.tsx'
import { type AreaOfMe, isHere, maySee } from '../../pages/index.ts'
import { Dot } from '../../runs/pages/StateMark.tsx'
import { SHARED_SECRET } from '../../secrets/shared.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { personName } from '../../settings/words.ts'
import { areaPath } from '../../state/address.ts'
import { type Shown, useAnswer, useTexts } from '../../state/console.tsx'
import { LinkButton } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { dateIn, momentIn } from '../../ui/time.ts'
import { everyMs, isServiceUsed, type Kept, mayGiveUp, type Offer, servicesOf, usedOf, type WhereKept as Known } from '../service.ts'
import { CARD, SOON_MS } from './AroundMemory.tsx'
import { BringBack, GiveKey, GiveUp, KeepTalks } from './ServiceDialogs.tsx'

export const useWhereKept = (area: string): Shown<Known> => useAnswer('memory.service', { params: { area } }, { every: (last) => everyMs(last, SOON_MS, 30_000) })

/** Beside the list of what agents remember. */
export function WhereKept({ area }: { area: AreaOfMe }) {
  const { t } = useTexts()
  const id = useId()
  const known = useWhereKept(area.id)
  return (
    <section aria-labelledby={id} className={CARD}>
      <h2 id={id} tabIndex={-1} className="text-label-lg font-semibold">
        {t('memoryService.title')}
      </h2>
      <KnownPart known={known} isSecond>
        {known.data && (
          <>
            <HowItStands area={area} now={known.data} />
            <p className="mt-3">
              <LinkButton to={areaPath(area.id, 'memory', 'where')}>{t('memoryService.page')}</LinkButton>
            </p>
          </>
        )}
      </KnownPart>
    </section>
  )
}

/** The same on the page about it, with what an administrator may do. `id`: of its heading. */
export function HowItIsNow({ area, known, id }: { area: AreaOfMe; known: Shown<Known>; id: string }) {
  const { t } = useTexts()
  const { data } = known
  const isAdministrator = maySee({ needs: 'memory.connect_service' }, area.roles)
  const dialog = { area, known, toCard: () => document.getElementById(id) }
  const mayMove = isAdministrator && data !== undefined && data.canChange && data.waits === null
  /** Whether their button switches them on. Null: there is none. */
  const talksOf = ({ id, state, isBroken, key, talks }: Kept): { offer: Offer; isOn: boolean } | null => {
    const offer = data?.offers.find((one) => one.id === id)
    if (!offer || !mayMove || state === 'leaving' || isBroken || key === 'missing') return null
    return talks?.state === 'on' ? { offer, isOn: false } : offer.talks && offer.whyNot === null ? { offer, isOn: true } : null
  }
  const open = data ? servicesOf(data).filter(({ state }) => state !== 'leaving') : []
  return (
    <section aria-labelledby={id} className={CARD}>
      <h2 id={id} tabIndex={-1} className="text-label-lg font-semibold">
        {t('memoryService.now')}
      </h2>
      {data && (
        <HowItStands
          area={area}
          now={data}
          buttonsOf={(service) =>
            isAdministrator && (
              <>
                {/* of a setting that does not hold nobody can say how it signs in, and no key would help */}
                {!service.isBroken && service.key !== 'elsewhere' && service.secret === null && service.key !== 'none' && (service.state !== 'leaving' || service.key === 'missing') && <GiveKey {...dialog} now={data} service={service} />}
                {!service.isBroken && service.state !== 'leaving' && (service.secret !== null || service.key === 'kept' || service.key === 'missing') && (
                  <div className="basis-full empty:hidden">
                    <OpenPage
                      page={SHARED_SECRET}
                      area={area}
                      place={`memoryServices.${service.id}`}
                      title={service.title}
                      named={service.secret}
                      hasOwn={service.key === 'kept'}
                      mayChange={mayMove}
                      at={known.at}
                      refresh={() => void known.refresh()}
                    >
                      {service.secret !== null && mayMove && <GiveKey {...dialog} now={data} service={service} />}
                    </OpenPage>
                  </div>
                )}
                {/* each is a button of its own, and it goes when that is so */}
                {talksOf(service) && <KeepTalks key={String(talksOf(service)!.isOn)} {...dialog} service={service} {...talksOf(service)!} />}
                {mayMove && service.state === 'moving' && <BringBack {...dialog} now={data} services={[service]} stays={usedOf(data)} />}
                {mayMove && service.state === 'used' && open.length === 1 && <BringBack {...dialog} now={data} services={[service]} />}
                {mayGiveUp(service, known.at ?? 0) && <GiveUp {...dialog} service={service} />}
              </>
            )
          }
        >
          {mayMove && open.length > 1 && <BringBack {...dialog} now={data} services={open} />}
        </HowItStands>
      )}
    </section>
  )
}

function HowItStands({ area, now, buttonsOf, children }: { area: AreaOfMe; now: Known; buttonsOf?(service: Kept): ReactNode; children?: ReactNode }) {
  const { t } = useTexts()
  const services = servicesOf(now)
  const isAdministrator = maySee({ needs: 'memory.connect_service' }, area.roles)
  return (
    <>
      <ul className="mt-2 space-y-2 text-label">
        <Place isUsed={usedOf(now) === null} name={t('memoryService.here')} />
        {services.map((service) => (
          <Place key={service.id} isUsed={isServiceUsed(service)} name={visible(service.title)} beside={<OnTheWay service={service} />} />
        ))}
        {services.length === 0 && <Place isUsed={false} name={t('memoryService.other')} />}
      </ul>
      {now.waits && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 text-label wrap-anywhere">{t('memoryService.waits', { who: personName({ t }, now.waits.by) })}</p>
          {isHere({ feature: 'settings' }, area) && maySee({ needs: 'settings.proposals' }, area.roles) && <LinkButton to={areaPath(area.id, 'changes')}>{t('memoryService.waits.look')}</LinkButton>}
        </div>
      )}
      {/* what happens now comes first */}
      {services.toSorted((one, other) => Number(other.state === 'moving') - Number(one.state === 'moving')).map((service) => (
        <OfService key={service.id} area={area} now={now} service={service} isNamed={services.length > 1}>
          {buttonsOf?.(service)}
        </OfService>
      ))}
      {services.length === 0 && (
        <>
          <p className="mt-3 text-label text-secondary">{t('memoryService.leaves')}</p>
          <div className="mt-3 empty:hidden"><NoSettingsHere area={area} /></div>
          <LastOne now={now} />
        </>
      )}
      <div className="mt-3 flex flex-wrap gap-2 empty:hidden">{children}</div>
    </>
  )
}

function Place({ isUsed, name, beside }: { isUsed: boolean; name: string; beside?: ReactNode }) {
  const { t } = useTexts()
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <span className="flex min-w-0 flex-1 basis-40 items-baseline gap-2">
        <Dot tone={isUsed ? 'good' : 'plain'} />
        <span className="min-w-0 break-words">{name}</span>
      </span>
      {isUsed ? <Pill tone="good">{t('memoryService.usedNow')}</Pill> : beside}
    </li>
  )
}

/** Null: it is not on its way anywhere, because the setting does not hold. */
export function OnTheWay({ service: { state, isBroken } }: { service: Kept }) {
  const { t } = useTexts()
  if (state === 'leaving') return <Pill tone="info">{t('memoryService.deleting')}</Pill>
  return isBroken ? null : <Pill tone="info">{t('memoryService.onTheWay')}</Pill>
}

/** `isNamed`: there are several of them, so each says which one it is. */
function OfService({ area, now, service, isNamed, children }: { area: AreaOfMe; now: Known; service: Kept; isNamed: boolean; children: ReactNode }) {
  const texts = useTexts()
  const { t, language } = texts
  const { state, counts, change, away, key, isBroken } = service
  const name = visible(service.title)
  const moment = (at: string): string => momentIn(language, Date.parse(at), now.timeZone)
  const isLeaving = state === 'leaving'
  const forbiddenBy = now.offers.find(({ id }) => id === service.id)?.forbiddenBy
  /** The one that agents read from instead of it. Null: they read from the database of the Runtime. */
  const other = state === 'used' ? null : usedOf(now)
  /** Who said yes, or brought it back, with their own words. */
  const said = change && { who: personName(texts, change.by), at: moment(change.at), reason: visible(change.reason) }
  return (
    <div className={`mt-3 space-y-2 text-label ${isNamed ? 'border-t border-subtle pt-3' : ''}`}>
      {isNamed && <h3 className="font-semibold wrap-anywhere">{name}</h3>}
      {isBroken ? (
        <Notice kind="bad">{t(forbiddenBy ? `memoryService.notHolding.${forbiddenBy}` : 'memoryService.notHolding', { service: name })}</Notice>
      ) : (
        <>
          {!isLeaving && <p className="wrap-anywhere">{t(service.id === 'own' ? 'memoryService.leave.own' : service.join ? 'memoryService.leave.server' : 'memoryService.leave.now', { service: name })}</p>}
          {said && (
            <p className="wrap-anywhere text-secondary">
              {isLeaving ? t(other ? 'memoryService.left' : 'memoryService.broughtBack', said) : change.approvedBy ? t('memoryService.saidYes.two', { ...said, second: personName(texts, change.approvedBy) }) : t('memoryService.saidYes', said)}
            </p>
          )}
          {isLeaving && <p>{other ? t('memoryService.leaving.other', { count: counts.deleting, service: name, other: visible(other.title) }) : t('memoryService.leaving', { count: counts.deleting, service: name })}</p>}
          {state === 'moving' && <Moves name={name} from={other && visible(other.title)} there={counts.there} all={now.entries} />}
          {state === 'used' && (
            <p>
              {t('memoryService.there', { count: counts.there })} {counts.waiting > 0 && t('memoryService.waiting', { count: counts.waiting })}
            </p>
          )}
          {!isLeaving && counts.deleting > 0 && <p>{t('memoryService.toDelete', { count: counts.deleting })}</p>}
          {now.isStopped && !isLeaving && (state === 'moving' || counts.waiting > 0) && <p className="font-medium">{t('memoryService.stopped')}</p>}
          {!isLeaving && counts.kept > 0 && <p>{t('memoryService.kept', { count: counts.kept })}</p>}
          {service.talks && <TalksThere talks={service.talks} name={visible(now.offers.find(({ id }) => id === service.id)?.talks?.title ?? service.title)} moment={moment} />}
        </>
      )}
      {isBroken ? null : key === 'missing' ? (
        <Notice kind="bad">{t('memoryService.noKey')}</Notice>
      ) : (
        away && (
          <Notice kind="bad">
            <p>{t(isLeaving ? 'memoryService.away.leaving' : 'memoryService.away', { service: name, at: moment(away.since) })}</p>
            {/* the Runtime says it, and it speaks English */}
            <p lang="en" className="mt-1 wrap-anywhere text-secondary">
              {visible(away.why)}
            </p>
          </Notice>
        )
      )}
      {state === 'used' && counts.changed > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 flex-1 basis-40 font-medium">{t('memoryService.changed', { count: counts.changed })}</p>
          {maySee({ needs: 'memory.service_differences' }, area.roles) ? (
            <LinkButton to={areaPath(area.id, 'memory', 'service')}>{t('memoryService.changed.look')}</LinkButton>
          ) : (
            <p className="w-full max-w-prose text-secondary">{t('memoryService.changed.notYours')}</p>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2 empty:hidden">{children}</div>
    </div>
  )
}

/** The conversations of the area that stand there too. */
function TalksThere({ talks: { state, counts, away }, name, moment }: { talks: NonNullable<Kept['talks']>; name: string; moment(at: string): string }) {
  const { t } = useTexts()
  return (
    <>
      {state === 'on' ? (
        <p className="wrap-anywhere">
          {t('memoryService.talks.there', { count: counts.there, service: name })} {counts.waiting > 0 && t('memoryService.talks.waiting', { count: counts.waiting })}
        </p>
      ) : (
        <p className="wrap-anywhere">{t('memoryService.talks.leaving', { count: counts.deleting, service: name })}</p>
      )}
      {away && (
        <Notice kind="bad">
          <p>{t('memoryService.talks.away', { service: name, at: moment(away.since) })}</p>
          {/* the Runtime says it, and it speaks English */}
          <p lang="en" className="mt-1 wrap-anywhere text-secondary">
            {visible(away.why)}
          </p>
        </Notice>
      )}
    </>
  )
}

/** How far the entries are on their way. `from`: the service that agents read from until then. Null: they read from the database of the Runtime. */
function Moves({ name, from, there, all }: { name: string; from: string | null; there: number; all: number }) {
  const { t, language } = useTexts()
  const number = (count: number): string => count.toLocaleString(language)
  const done = Math.min(there, all)
  const text = t('memoryService.moves', { count: all, there: number(done), all: number(all) })
  return (
    <div className="rounded-lg border border-subtle px-3 py-2">
      <p className="font-semibold">{t('memoryService.move', { count: all })}</p>
      <p className="mt-1 flex flex-wrap items-center gap-2">
        <Pill>{from ?? t('memoryService.here')}</Pill>
        <span aria-hidden>→</span>
        <span className="sr-only">{t('memoryService.move.to')}</span>
        <Pill>{name}</Pill>
      </p>
      <div role="progressbar" aria-label={t('memoryService.move', { count: all })} aria-valuemin={0} aria-valuemax={Math.max(all, 1)} aria-valuenow={done} aria-valuetext={text} className="my-2 h-1.5 overflow-hidden rounded-full bg-fill-selected">
        <div className="h-full rounded-full bg-accent" style={{ width: `${all === 0 ? 100 : (100 * done) / all}%` }} />
      </div>
      <p>
        {text} {from === null ? t('memoryService.moves.here') : t('memoryService.moves.from', { from })}
      </p>
    </div>
  )
}

function LastOne({ now: { last, timeZone } }: { now: Known }) {
  const { t, language } = useTexts()
  if (!last) return null
  const said = { service: visible(last.title), at: dateIn(language, Date.parse(last.overAt), timeZone) }
  return <p className="mt-2 text-label wrap-anywhere text-secondary">{last.left ? t('memoryService.last.left', { ...said, count: last.left }) : t('memoryService.last', said)}</p>
}
