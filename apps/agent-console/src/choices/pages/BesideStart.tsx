/** On the page of a start with a choice: the tables of the choices, for whoever looks after connections. */
import type { AreaOfMe } from '../../pages/index.ts'
import { KnownPart } from '../../ui/Page.tsx'
import type { FormChoices } from '../chosen.ts'
import { ChoicesOf, useChoices, WithSettings } from './ChoicesOf.tsx'

export function ChoicesBesideStart({ area, me, from, connections, refresh }: { area: AreaOfMe; me: { id: string }; from: string; connections: readonly FormChoices[]; refresh(): void }) {
  const known = useChoices(area)
  const all = known.data
  const again = (): void => {
    void known.refresh()
    refresh()
  }
  return (
    <KnownPart known={known}>
      {all && (
        <WithSettings area={area} me={me} refresh={again} mayChange={all.mayChange}>
          {(shared) => (
            <div className="space-y-4">
              {connections.flatMap(({ name }) => all.names.filter((one) => one.package === from && one.connection === name)).map((of) => (
                <ChoicesOf key={of.setting.name} of={of} isAlone area={area} me={me} all={all} shared={shared} />
              ))}
            </div>
          )}
        </WithSettings>
      )}
    </KnownPart>
  )
}
