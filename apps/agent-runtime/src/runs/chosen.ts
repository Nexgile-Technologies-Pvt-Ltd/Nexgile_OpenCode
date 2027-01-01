import { type ConnectionChoices, keysOf, type RunConnections } from '@nexgile/agent-runtime/connection-choices'
import { z } from 'zod'
import { titlesOfChoice } from '../area-settings/connection-choices.ts'

/** What stands in a run, for whoever sees the run. */
export const RunChoiceToSee = z.object({
  /** As the package calls the connection. */
  name: z.string(),
  nameTitle: z.string().nullable(),
  key: z.string(),
  /** Null: the area has no words for it, or it can not be chosen any more. */
  title: z.string().nullable(),
})
export const choicesOfRun = (all: ConnectionChoices, { package: name, connections }: { package: string; connections: RunConnections | null }): Array<z.output<typeof RunChoiceToSee>> =>
  Object.entries(keysOf(connections)).map(([connection, key]) => ({ name: connection, key, ...titlesOfChoice(all, { package: name, connection, key }) }))
