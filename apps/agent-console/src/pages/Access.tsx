/** Who has which role in the area, who answers for its agents, the access keys of programs, and whether the traces hold the values of the cases. */
import { WhoAnswers } from '../identities/pages/WhoAnswers.tsx'
import { Keys } from '../keys/pages/Keys.tsx'
import { People } from '../people/pages/People.tsx'
import { askedOf, searchFor } from '../people/asked.ts'
import { areaPath } from '../state/address.ts'
import { useConsole, usePlace, useTexts } from '../state/console.tsx'
import { Page } from '../ui/Page.tsx'
import type { ConsolePageProps } from './index.ts'
import { TraceContent } from './TraceContent.tsx'

export function Access({ area, me }: ConsolePageProps) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const { people, keys } = askedOf(address.query())
  const go = (asked: { people?: typeof people; keys?: typeof keys }): void => address.go(areaPath(area.id, 'access') + searchFor(asked.people ?? people, asked.keys ?? keys))
  return (
    <Page title={t('access.title')}>
      <People key={`people-${area.id}`} area={area} me={me.id} asked={people} go={(asked) => go({ people: asked })} />
      <WhoAnswers key={`answers-${area.id}`} area={area} me={me.id} />
      <Keys key={area.id} area={area} asked={keys} go={(asked) => go({ keys: asked })} />
      <TraceContent area={area} />
    </Page>
  )
}
