/**
 * An area as it is now, in one line for the program that runs the tests of a draft: what its administrators have changed on pages stands in no settings file.
 * Each half says in its own file what it holds: `models-for-tests.ts` and `connections-for-tests.ts`.
 */
import { z } from 'zod'
import { connectionsForTests, type ConnectionsForTestsDeps, connectionsSent, withConnections } from './connections-for-tests.ts'
import { modelsForTests, modelsSent, withModels } from './models-for-tests.ts'
import type { Settings } from './settings.ts'

const Sent = z.strictObject({ models: modelsSent, connections: connectionsSent })
export type AreaForTests = z.output<typeof Sent>

/** `withModelsOf`: another area, whose models are asked, because somebody there wants to know what they do. */
export async function areaForTests(deps: Parameters<typeof modelsForTests>[0] & ConnectionsForTestsDeps, area: string, withModelsOf: string): Promise<string> {
  const [models, connections] = await Promise.all([modelsForTests(deps, withModelsOf), connectionsForTests(deps, area)])
  return JSON.stringify({ models, connections } satisfies z.input<typeof Sent>)
}

export const readAreaForTests = (line: string): AreaForTests => Sent.parse(JSON.parse(line))

/** The models come last: whether they have values of their own is said by the area that they are of. */
export const withAreaNow = (settings: Settings, area: string, { models, connections }: AreaForTests): Settings => withModels(withConnections(settings, area, connections), area, models)
