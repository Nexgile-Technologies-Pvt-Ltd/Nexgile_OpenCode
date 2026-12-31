/** `areas/<area>/programs`: how other programs follow runs, and which addresses are called. `programs/<id>`: one of them. `programs/calls`: what was sent (docs/agents/programs.md). `programs/grpc`: the same calls as REST in another form (docs/agents/grpc.md). `programs/guard`: guardrails as a service (docs/agents/checks-for-programs.md). */
import { Guard, GuardCard, mayMakePolicies } from '../guard/pages/Guard.tsx'
import { GuardCalls } from '../guard/pages/GuardCalls.tsx'
import { NewPolicy, OnePolicy } from '../guard/pages/OnePolicy.tsx'
import { Calls } from '../programs/pages/Calls.tsx'
import { Follow } from '../programs/pages/Follow.tsx'
import { Grpc, GrpcCard } from '../programs/pages/Grpc.tsx'
import { HookCard } from '../programs/pages/Hooks.tsx'
import { Libraries, LibraryVersions } from '../programs/pages/Libraries.tsx'
import { OneHook } from '../programs/pages/OneHook.tsx'
import { useAnswer, usePlace, useTexts } from '../state/console.tsx'
import { Page } from '../ui/Page.tsx'
import { type AreaOfMe, type ConsolePageProps, isHere, maySee } from './index.ts'

/** This part has a switch and roles of its own. */
const mayGuard = (area: AreaOfMe): boolean => isHere({ feature: 'organization_rules' }, area) && maySee({ needs: 'guard.use' }, area.roles)

export function Programs({ area, me, rest: [id, sub, ...more] }: ConsolePageProps) {
  usePlace()
  const isAlone = !isHere({ feature: 'programs' }, area) || !maySee({ needs: 'webhooks.list' }, area.roles)
  if (id === 'guard' && mayGuard(area)) return <GuardPart key={area.id} area={area} me={me} sub={sub} rest={more} />
  if (isAlone) return <GuardAlone area={area} />
  if (id === undefined) return <All area={area} />
  if (id === 'grpc') return <Grpc key={area.id} area={area} />
  return id === 'calls' ? <Calls key={area.id} area={area} /> : <OneHook key={`${area.id}/${id}`} area={area} id={id} />
}

function GuardPart({ area, me, sub, rest: [name, change] }: { sub: string | undefined } & Pick<ConsolePageProps, 'area' | 'me' | 'rest'>) {
  if (sub === 'calls') return <GuardCalls area={area} />
  if (sub === 'new' && mayMakePolicies(area)) return <NewPolicy area={area} me={me} />
  if (sub === 'policies' && name !== undefined) return <OnePolicy key={name} area={area} me={me} name={name} isChange={change === 'change'} />
  return <Guard area={area} me={me} />
}

/** For whoever may see nothing else here. */
function GuardAlone({ area }: { area: AreaOfMe }) {
  const { t } = useTexts()
  return (
    <Page title={t('programs.title')}>
      <div className="max-w-4xl">
        <GuardCard area={area} />
      </div>
    </Page>
  )
}

function All({ area }: { area: AreaOfMe }) {
  const { t } = useTexts()
  const known = useAnswer('webhooks.list', { params: { area: area.id } })
  const { data: hooks } = known
  // it changes with the Runtime alone. The page waits for it, so that nothing moves under somebody's hand when it comes
  const { data: found = null, error, isLost } = useAnswer('libraries.get', { params: { area: area.id } }, { every: 3_600_000 })
  const grpc = useAnswer('grpc.look', { params: { area: area.id } }, { every: 3_600_000 })
  const isThere = (found !== null || error !== null || isLost) && (grpc.data !== undefined || grpc.error !== null || grpc.isLost)
  return (
    <Page title={t('programs.title')} known={isThere ? known : { ...known, data: undefined }}>
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('programs.what')}</p>
      {hooks && (
        <div className="grid max-w-7xl items-start gap-6 xl:grid-cols-[minmax(0,7fr)_minmax(0,6fr)]">
          <div className="grid min-w-0 gap-6">
            <Libraries area={area} found={found} />
            <Follow area={area.id} />
            {grpc.data?.on && <GrpcCard area={area} on={grpc.data.on} />}
          </div>
          <div className="grid min-w-0 gap-6">
            {mayGuard(area) && <GuardCard area={area} />}
            {found !== null && found.versions.length > 0 && <LibraryVersions versions={found.versions} />}
            <HookCard key={area.id} area={area.id} hooks={hooks} known={known} mayChange={maySee({ needs: 'webhooks.add' }, area.roles)} mayTest={maySee({ needs: 'webhooks.test' }, area.roles)} />
          </div>
        </div>
      )}
    </Page>
  )
}
