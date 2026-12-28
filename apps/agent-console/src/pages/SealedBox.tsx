/** `areas/<area>/sealed-box`: where code of agents and steps runs, what it can do there, and whether this area allows it (docs/agents/sealed-box.md). */
import { Now } from '../boxes/pages/Now.tsx'
import { Permission } from '../boxes/pages/Permission.tsx'
import { Trials } from '../boxes/pages/Trials.tsx'
import { Walls } from '../boxes/pages/Walls.tsx'
import { standingOf } from '../boxes/standing.ts'
import { useAnswer, usePlace, useTexts } from '../state/console.tsx'
import { Notice } from '../ui/Notice.tsx'
import { Page } from '../ui/Page.tsx'
import { Said } from '../ui/Voice.tsx'
import type { ConsolePageProps } from './index.ts'

export function SealedBox({ area }: ConsolePageProps) {
  const { t } = useTexts()
  usePlace()
  const known = useAnswer('box.get', { params: { area: area.id } })
  const { data } = known
  const standing = data && standingOf(data)
  return (
    <Page title={t('box.title')} known={known} actions={standing && <p className={`rounded-full px-3 py-1 text-label font-medium ${standing === 'works' ? 'bg-success-tint' : 'bg-destructive-tint'}`}>{t(`box.standing.${standing}`)}</p>}>
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('box.what')}</p>
      {data && standing && (
        <>
          <Said when={standing} className="mb-6 max-w-6xl empty:hidden">
            {standing !== 'works' && (
              <Notice kind="bad" title={t(`box.standing.${standing}.more`)}>
                {data.state?.why && <p>{data.state.why}</p>}
              </Notice>
            )}
          </Said>
          <div className="grid max-w-6xl items-start gap-6 xl:grid-cols-[minmax(0,1fr)_23rem]">
            <div className="grid min-w-0 gap-6">
              {data.state && <Trials state={data.state} />}
              <Walls way={data.state?.way ?? null} />
            </div>
            <div className="grid min-w-0 gap-6">
              {data.state && <Now state={data.state} brokenOff={data.brokenOff} />}
              <Permission key={area.id} area={area} box={data} known={known} />
            </div>
          </div>
        </>
      )}
    </Page>
  )
}
