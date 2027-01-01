/**
 * `areas/<area>/new-parts`: what an administrator turns on and off for this area alone, with what each part needs and how it was tried; and `new-parts/<part>`, everything
 * that is known of one of them (RDY-1, #2127; docs/agents/new-parts.md). It has no switch itself: it is the switch.
 */
import { serverNow } from '@nexgile/ui/server-clock'
import { useRef } from 'react'
import { AllOn } from '../new-parts/pages/AllOn.tsx'
import { AllParts, type AllPartsProps } from '../new-parts/pages/AllParts.tsx'
import { FromStart } from '../new-parts/pages/FromStart.tsx'
import { History } from '../new-parts/pages/History.tsx'
import { OnePart } from '../new-parts/pages/OnePart.tsx'
import { WaitingParts } from '../new-parts/pages/WaitingParts.tsx'
import { titleOf } from '../new-parts/title.ts'
import { type PartNow, stageOf } from '../new-parts/words.ts'
import { timesIn } from '../runs/times.ts'
import { areaPath } from '../state/address.ts'
import { useAnswer, usePlace, useTexts } from '../state/console.tsx'
import { Link } from '../ui/Link.tsx'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { Page } from '../ui/Page.tsx'
import { Pill } from '../ui/Pill.tsx'
import { type ConsolePageProps, maySee } from './index.ts'

const NONE: readonly never[] = []

export function NewParts({ area, me, rest: [name] }: ConsolePageProps) {
  const texts = useTexts()
  const { t, language } = texts
  usePlace()
  const known = useAnswer('new_parts.list', { params: { area: area.id } })
  // the pages of a part stand in the navigation as soon as it is on
  const roles = useAnswer('me.get')
  const refresh = (): void => {
    void known.refresh()
    void roles.refresh()
  }
  const parts = known.data?.parts ?? NONE
  const all: ReadonlyMap<string, PartNow> = new Map(parts.map((one) => [one.name, one]))
  const newest = useRef(all)
  newest.current = all
  const waiting = known.data?.waiting ?? NONE
  const timeZone = known.data?.timeZone ?? 'UTC'
  const mayChange = maySee({ needs: 'new_parts.turn' }, area.roles)
  const shared: AllPartsProps = { area, me, all, waiting, timeZone, mayChange, at: known.at, refresh }
  const open = name === undefined ? undefined : all.get(name)
  const now = new Date(serverNow()).toISOString()
  const times = timesIn(language, timeZone, waiting[0]?.at ?? now, now)
  const lastChange = Math.max(0, ...parts.filter((one) => name === undefined || one.name === name).map(({ change }) => change?.number ?? 0))
  const waits = waiting.filter((one) => name === undefined || one.part === name)
  const wait = waits.length > 0 && <WaitingParts area={area.id} me={me} waiting={waits} partsNow={() => newest.current} times={times} mayChange={mayChange} at={known.at} refresh={refresh} />
  if (name !== undefined)
    return (
      <Page
        key={name}
        title={titleOf(texts, name)}
        known={known}
        above={
          <p className="mb-2 text-label">
            <Link to={areaPath(area.id, 'new-parts')} className="underline underline-offset-2">
              {t('newParts.toList')}
            </Link>
          </p>
        }
      >
        {open ? (
          <div className="max-w-3xl space-y-6">
            {wait}
            <OnePart {...shared} part={open} />
            <History area={area.id} part={open.name} path={['new-parts', open.name]} timeZone={timeZone} newest={lastChange} />
          </div>
        ) : (
          <Notice kind="bad" title={t('newParts.gone')}>
            <p className="wrap-anywhere">{visible(name)}</p>
          </Notice>
        )}
      </Page>
    )
  const began = known.data?.began ?? NONE
  // no real work is there, so nobody has to think about each part by itself
  const canTurnAll = mayChange && known.data?.isForTests === true && parts.some((part) => stageOf(part, all, waiting) === 'ready')
  const count = known.data && (
    <div className="flex flex-wrap items-center gap-3">
      <Pill tone="none">{t('newParts.count', { on: parts.filter(({ state }) => state === 'on').length, all: parts.length })}</Pill>
      {canTurnAll && <AllOn {...shared} />}
    </div>
  )
  return (
    <Page title={t('newParts.title')} known={known} actions={count}>
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t(began.length > 0 ? 'newParts.explained.began' : 'newParts.explained')}</p>
      <div className="max-w-6xl space-y-8">
        {wait}
        <AllParts {...shared} />
        <FromStart all={all} began={began} />
        <History area={area.id} path={['new-parts']} timeZone={timeZone} newest={lastChange} />
      </div>
    </Page>
  )
}
