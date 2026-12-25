/** Who has which role in the area, who answers for its agents, the access keys of programs, and whether the traces hold the values of the cases. */
import { WhoAnswers } from '../identities/pages/WhoAnswers.tsx'
import { Keys } from '../keys/pages/Keys.tsx'
import { People } from '../people/pages/People.tsx'
import { useAnswer, useTexts } from '../state/console.tsx'
import { Page } from '../ui/Page.tsx'
import type { ConsolePageProps } from './index.ts'
import { TraceContent } from './TraceContent.tsx'

export function Access({ area, me }: ConsolePageProps) {
  const { t } = useTexts()
  const people = useAnswer('people.list', { params: { area: area.id } })
  return (
    <Page title={t('access.title')} known={people}>
      <People key={`people-${area.id}`} area={area} me={me.id} known={people.data} refresh={people.refresh} />
      <WhoAnswers key={`answers-${area.id}`} area={area} />
      <Keys key={area.id} area={area} />
      <TraceContent area={area} />
    </Page>
  )
}
