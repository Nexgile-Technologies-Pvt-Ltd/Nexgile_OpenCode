/** `areas/<area>/programs`: how other programs follow runs, and which addresses are called. `programs/<id>`: one of them. `programs/calls`: what was sent (docs/agents/programs.md). */
import { Calls } from '../programs/pages/Calls.tsx'
import { Follow } from '../programs/pages/Follow.tsx'
import { HookCard } from '../programs/pages/Hooks.tsx'
import { Libraries } from '../programs/pages/Libraries.tsx'
import { OneHook } from '../programs/pages/OneHook.tsx'
import { useAnswer, usePlace, useTexts } from '../state/console.tsx'
import { Page } from '../ui/Page.tsx'
import { type AreaOfMe, type ConsolePageProps, maySee } from './index.ts'

export function Programs({ area, rest: [id] }: ConsolePageProps) {
  usePlace()
  if (id === undefined) return <All area={area} />
  return id === 'calls' ? <Calls key={area.id} area={area} /> : <OneHook key={`${area.id}/${id}`} area={area} id={id} />
}

function All({ area }: { area: AreaOfMe }) {
  const { t } = useTexts()
  const known = useAnswer('webhooks.list', { params: { area: area.id } })
  const { data: hooks } = known
  return (
    <Page title={t('programs.title')} known={known}>
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('programs.what')}</p>
      {hooks && (
        <div className="grid max-w-7xl items-start gap-6 xl:grid-cols-[minmax(0,7fr)_minmax(0,6fr)]">
          <div className="grid min-w-0 gap-6">
            <Libraries area={area} />
            <Follow area={area.id} />
          </div>
          <HookCard key={area.id} area={area.id} hooks={hooks} known={known} mayChange={maySee({ needs: 'webhooks.add' }, area.roles)} mayTest={maySee({ needs: 'webhooks.test' }, area.roles)} />
        </div>
      )}
    </Page>
  )
}
