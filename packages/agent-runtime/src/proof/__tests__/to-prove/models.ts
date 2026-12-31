/** Each kind of a connection to a model for its check (RDY-4), with made-up vendors behind it that answer as a good model does. */
import { connections, KINDS, type Kind, madeUpEnv, modelAt, quickClock } from '../../../models/__tests__/setup.ts'
import { askOne, localSecrets, type ModelChoice, type ModelSettings, readModelSettings } from '../../../models/index.ts'
import { modelDoor } from '../../models/connected.ts'
import type { ModelDoor } from '../../models/plan.ts'
import { CONTEXT, goodModel, usageOf } from '../../../testing/model-to-prove.ts'
import type { MadeUpVendors } from '../../../testing/vendors.ts'

export { CONTEXT, goodModel, KINDS, type Kind, usageOf }

export async function modelToProve(vendors: MadeUpVendors, kind: Kind, { today = '2027-01-31', chosen = {} }: { today?: string; chosen?: Partial<ModelChoice> } = {}): Promise<ModelDoor> {
  const reading = readModelSettings({ connections: { it: connections(vendors)[kind] }, areas: { finance: { main: { connection: 'it', model: modelAt(kind), sees: true, contextTokens: CONTEXT, maxOutputTokens: 2_000, ...chosen } } } })
  if (!reading.ok) throw new Error(JSON.stringify(reading.problems))
  const { connections: all, areas } = reading.settings as ModelSettings
  return modelDoor({
    connection: all.it!, chosen: areas.finance!.main!, today, fetch: (input, init) => fetch(input, init),
    askWith: ({ fetch: watched, ...heard }) => {
      const ask = askOne({ connectionsOf: () => all, secrets: localSecrets(madeUpEnv(vendors)), network: { fetch: watched, secrets: [] }, stops: { covering: async () => null }, tell: async () => {}, clock: quickClock(), random: () => 0.5, ...heard })
      return (one, signal) => ask('finance', one, signal)
    },
  })
}
