/**
 * `areas/<area>/sealed-box`: where code and browsers of agents run now and what leaves the network with them, a search of the web to try, what code can do in
 * the own box, and whether this area allows it (docs/agents/sealed-box.md, docs/agents/outside-places.md).
 */
import { Now } from '../boxes/pages/Now.tsx'
import { Permission } from '../boxes/pages/Permission.tsx'
import { Trials } from '../boxes/pages/Trials.tsx'
import { Walls } from '../boxes/pages/Walls.tsx'
import { WhereItRuns } from '../boxes/pages/WhereItRuns.tsx'
import { SearchCard } from '../boxes/search/SearchCard.tsx'
import { type Box, standingOf, whyNot } from '../boxes/standing.ts'
import { inUse } from '../boxes/where.ts'
import { NoSettingsHere } from '../new-parts/NoSettingsHere.tsx'
import { type Shown, useAnswer, usePlace, useTexts } from '../state/console.tsx'
import { AreaClock } from '../ui/AreaClock.tsx'
import { Notice } from '../ui/Notice.tsx'
import { Page } from '../ui/Page.tsx'
import { Said } from '../ui/Voice.tsx'
import { type AreaOfMe, type ConsolePageProps, isHere, maySee } from './index.ts'

export function SealedBox({ area, me }: ConsolePageProps) {
  const { t } = useTexts()
  usePlace()
  const params = { area: area.id }
  const known = useAnswer('outside_places.get', { params })
  const hasBox = isHere({ feature: 'sealed_box' }, area) && maySee({ needs: 'box.get' }, area.roles)
  const box = useAnswer('box.get', { params }, { waits: !hasBox })
  const now = known.data
  return (
    <Page title={t('places.title')} known={known}>
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('places.what')}</p>
      {now && (
        <div className="space-y-6">
          <div className="max-w-4xl empty:hidden"><NoSettingsHere area={area} /></div>
          <WhereItRuns key={area.id} area={area} me={me} known={known} now={now} way={box.data?.state?.way ?? null} />
          {now.searches !== null && <SearchCard key={`${area.id} search`} area={area} known={known} searches={now.searches} isForTests={now.isForTests} timeZone={now.timeZone} />}
          {box.data && <OwnBox area={area} box={box.data} known={box} timeZone={now.timeZone} isAlone={inUse(now.places.filter(({ runs }) => runs === 'code')) === null} />}
        </div>
      )}
      <AreaClock timeZone={now?.timeZone} />
    </Page>
  )
}

/** `isAlone`: nothing else takes the code of the area, so it stands still when the own box does. */
function OwnBox({ area, box, known, timeZone, isAlone }: { area: AreaOfMe; box: Box; known: Shown<Box>; timeZone: string; isAlone: boolean }) {
  const { t } = useTexts()
  const standing = standingOf(box)
  return (
    <section aria-labelledby="own-box" className="space-y-4">
      <div className="flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2">
        <h2 id="own-box" className="text-title">
          {t('places.own.code')}
        </h2>
        <p className={`rounded-full px-3 py-1 text-label font-medium ${standing === 'works' ? 'bg-success-tint' : 'bg-destructive-tint'}`}>{t(`box.standing.${standing}`)}</p>
      </div>
      <p className="max-w-4xl text-secondary">{t('box.what')}</p>
      <Said when={standing} className="max-w-6xl empty:hidden">
        {standing !== 'works' && (
          <Notice kind="bad" title={t(`box.standing.${standing}.more`)}>
            {whyNot(box) && <p>{whyNot(box)}</p>}
            {!isAlone && <p>{t('places.instead')}</p>}
          </Notice>
        )}
      </Said>
      <div className="grid max-w-6xl items-start gap-6 xl:grid-cols-[minmax(0,1fr)_23rem]">
        <div className="grid min-w-0 gap-6">
          {box.state && <Trials state={box.state} timeZone={timeZone} />}
          <Walls way={box.state?.way ?? null} />
        </div>
        <div className="grid min-w-0 gap-6">
          {box.state && <Now state={box.state} brokenOff={box.brokenOff} />}
          <Permission key={area.id} area={area} box={box} known={known} timeZone={timeZone} />
        </div>
      </div>
    </section>
  )
}
