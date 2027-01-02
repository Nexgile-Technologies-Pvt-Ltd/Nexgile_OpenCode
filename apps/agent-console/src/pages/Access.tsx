/** Who has which role in the area and had it before (`access/roles`), who answers for its agents, when its people work, when its agents may disturb somebody, the access keys of programs, and whether the traces hold the values of the cases. */
import { WhoAnswers } from '../identities/pages/WhoAnswers.tsx'
import { Keys } from '../keys/pages/Keys.tsx'
import { WorkingTime } from '../work-time/pages/WorkingTime.tsx'
import { NightRest } from '../night-rest/pages/NightRest.tsx'
import { Telephones } from '../telephones/pages/Telephones.tsx'
import { RealPeople } from '../tests-reach/pages/RealPeople.tsx'
import { People } from '../people/pages/People.tsx'
import { RolesAsked } from '../people/pages/RolesAsked.tsx'
import { RoleTimes } from '../people/pages/RoleTimes.tsx'
import { askedOf, searchFor } from '../people/asked.ts'
import { areaPath } from '../state/address.ts'
import { useConsole, usePlace, useTexts } from '../state/console.tsx'
import { Page } from '../ui/Page.tsx'
import type { ConsolePageProps } from './index.ts'
import { TraceContent } from './TraceContent.tsx'

export function Access({ area, me, rest: [part] }: ConsolePageProps) {
  usePlace()
  return part === 'roles' ? <RoleTimes key={area.id} area={area} /> : <Everything area={area} me={me} />
}

function Everything({ area, me }: Pick<ConsolePageProps, 'area' | 'me'>) {
  const { t } = useTexts()
  const { address } = useConsole()
  const { people, keys } = askedOf(address.query())
  const go = (asked: { people?: typeof people; keys?: typeof keys }): void => address.go(areaPath(area.id, 'access') + searchFor(asked.people ?? people, asked.keys ?? keys))
  return (
    <Page title={t('access.title')}>
      <People key={`people-${area.id}`} area={area} me={me.id} asked={people} go={(asked) => go({ people: asked })} />
      <RolesAsked key={`roles-${area.id}`} area={area} />
      <WhoAnswers key={`answers-${area.id}`} area={area} me={me.id} />
      {(area.features?.includes('flows') ?? false) && <WorkingTime key={`time-${area.id}`} area={area} me={me} />}
      {(area.features?.includes('flows') ?? false) && <NightRest key={`night-${area.id}`} area={area} me={me} />}
      {(area.features?.includes('flows') ?? false) && <Telephones key={`telephones-${area.id}`} area={area} me={me} />}
      <RealPeople key={`tests-${area.id}`} area={area} me={me} />
      <Keys key={area.id} area={area} asked={keys} go={(asked) => go({ keys: asked })} />
      <TraceContent area={area} />
    </Page>
  )
}
