/**
 * Where the memory of the area is kept: in the database of the Runtime, or in a service of another company. With such a service texts leave the network,
 * so the card says so for as long as it is used, with who said yes to it, when and why. An administrator connects it here, and brings the memory back.
 */
import { type ReactNode, useId } from 'react'
import { type AreaOfMe, isHere, maySee } from '../../pages/index.ts'
import { Dot } from '../../runs/pages/StateMark.tsx'
import { personName } from '../../settings/words.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { LinkButton } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { dateIn, momentIn } from '../../ui/time.ts'
import { everyMs, isServiceUsed, type Kept, mayGiveUp, type WhereKept as Known } from '../service.ts'
import { CARD, SOON_MS } from './AroundMemory.tsx'
import { BringBack, ConnectService, GiveKey, GiveUp } from './ServiceDialogs.tsx'

export function WhereKept({ area }: { area: AreaOfMe }) {
  const { t } = useTexts()
  const id = useId()
  const known = useAnswer('memory.service', { params: { area: area.id } }, { every: (last) => everyMs(last?.service, SOON_MS, 30_000) })
  const { data } = known
  const isAdministrator = maySee({ needs: 'memory.connect_service' }, area.roles)
  const dialog = { area: area.id, known, toCard: () => document.getElementById(id) }
  return (
    <section aria-labelledby={id} className={CARD}>
      <h2 id={id} tabIndex={-1} className="text-label-lg font-semibold">
        {t('memoryService.title')}
      </h2>
      <KnownPart known={known} isSecond>
        {data && (
          <>
            <ul className="mt-2 space-y-2 text-label">
              <Place isUsed={!data.service || !isServiceUsed(data.service)} name={t('memoryService.here')} />
              <Place
                isUsed={data.service !== null && isServiceUsed(data.service)}
                name={data.service ? visible(data.service.title) : t('memoryService.other')}
                beside={data.service ? <OnTheWay service={data.service} /> : isAdministrator && data.canChange && data.waits === null && data.offers.length > 0 ? <ConnectService {...dialog} now={data} /> : null}
              />
            </ul>
            {data.waits && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <p className="min-w-0 text-label wrap-anywhere">{t('memoryService.waits', { who: personName({ t }, data.waits.by) })}</p>
                {isHere({ feature: 'settings' }, area) && maySee({ needs: 'settings.proposals' }, area.roles) && <LinkButton to={areaPath(area.id, 'changes')}>{t('memoryService.waits.look')}</LinkButton>}
              </div>
            )}
            {data.service ? (
              <OfService area={area.id} now={data} service={data.service}>
                {isAdministrator && (
                  <>
                    {data.service.key !== 'elsewhere' && data.service.state !== 'leaving' && <GiveKey {...dialog} now={data} service={data.service} />}
                    {data.service.key === 'missing' && data.service.state === 'leaving' && <GiveKey {...dialog} now={data} service={data.service} />}
                    {data.service.state !== 'leaving' && data.canChange && data.waits === null && <BringBack {...dialog} now={data} service={data.service} />}
                    {mayGiveUp(data.service, known.at ?? 0) && <GiveUp {...dialog} service={data.service} />}
                  </>
                )}
              </OfService>
            ) : (
              <>
                <p className="mt-3 text-label text-secondary">{t('memoryService.leaves')}</p>
                {isAdministrator && !data.canChange && <p className="mt-2 text-label text-secondary">{t('memoryService.onlyFile')}</p>}
                <LastOne now={data} />
              </>
            )}
          </>
        )}
      </KnownPart>
    </section>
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
function OnTheWay({ service: { state, isBroken } }: { service: Kept }) {
  const { t } = useTexts()
  if (state === 'leaving') return <Pill tone="info">{t('memoryService.deleting')}</Pill>
  return isBroken ? null : <Pill tone="info">{t('memoryService.onTheWay')}</Pill>
}

function OfService({ area, now: { entries, timeZone }, service, children }: { area: string; now: Known; service: Kept; children: ReactNode }) {
  const texts = useTexts()
  const { t, language } = texts
  const { state, counts, change, away, key, isBroken } = service
  const name = visible(service.title)
  const moment = (at: string): string => momentIn(language, Date.parse(at), timeZone)
  const number = (count: number): string => count.toLocaleString(language)
  const isLeaving = state === 'leaving'
  /** Who said yes, or brought it back, with their own words. */
  const said = change && {
    who: personName(texts, change.by),
    at: moment(change.at),
    reason: visible(change.reason),
  }
  return (
    <div className="mt-3 space-y-2 text-label">
      {isBroken ? (
        <Notice kind="bad">{t('memoryService.notHolding', { service: name })}</Notice>
      ) : (
        <>
          {!isLeaving && <p className="wrap-anywhere">{t('memoryService.leave.now', { service: name })}</p>}
          {said && <p className="wrap-anywhere text-secondary">{isLeaving ? t('memoryService.broughtBack', said) : change.approvedBy ? t('memoryService.saidYes.two', { ...said, second: personName(texts, change.approvedBy) }) : t('memoryService.saidYes', said)}</p>}
          {isLeaving && <p>{t('memoryService.leaving', { count: counts.deleting, service: name })}</p>}
          {state === 'moving' && <p>{t('memoryService.moving', { there: number(counts.there), all: number(entries) })}</p>}
          {state === 'used' && (
            <p>
              {t('memoryService.there', { count: counts.there })} {counts.waiting > 0 && t('memoryService.waiting', { count: counts.waiting })}
            </p>
          )}
          {!isLeaving && counts.kept > 0 && <p>{t('memoryService.kept', { count: counts.kept })}</p>}
        </>
      )}
      {key === 'missing' ? (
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
      {!isLeaving && counts.changed > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 flex-1 basis-40 font-medium">{t('memoryService.changed', { count: counts.changed })}</p>
          <LinkButton to={areaPath(area, 'memory', 'service')}>{t('memoryService.changed.look')}</LinkButton>
        </div>
      )}
      <div className="flex flex-wrap gap-2 empty:hidden">{children}</div>
    </div>
  )
}

function LastOne({ now: { last, timeZone } }: { now: Known }) {
  const { t, language } = useTexts()
  if (!last) return null
  const said = { service: visible(last.title), at: dateIn(language, Date.parse(last.overAt), timeZone) }
  return <p className="mt-2 text-label wrap-anywhere text-secondary">{last.left ? t('memoryService.last.left', { ...said, count: last.left }) : t('memoryService.last', said)}</p>
}
