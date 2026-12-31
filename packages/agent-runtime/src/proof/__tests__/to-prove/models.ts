/** Each kind of a connection to a model for its check (RDY-4), with made-up vendors behind it that answer as a good model does. */
import { connections, KINDS, type Kind, madeUpEnv, modelAt, quickClock } from '../../../models/__tests__/setup.ts'
import { askOne, localSecrets, type ModelChoice, type ModelSettings, readModelSettings } from '../../../models/index.ts'
import { modelDoor } from '../../models/connected.ts'
import type { ModelDoor } from '../../models/plan.ts'
import { goodAtTheTest, type MadeUpUsage, type MadeUpVendors, type SeenRequest, type VendorPlan } from '../../../testing/vendors.ts'

export { KINDS, type Kind }

/** The model reads 8,000 tokens, one and a half for each word. */
export const CONTEXT = 8_000
const tokensOf = ({ body }: SeenRequest): number => 200 + Math.ceil(JSON.stringify(body).split(/\s+/).length * 1.5)
export const usageOf = (request: SeenRequest): MadeUpUsage => ({ input: tokensOf(request) - 100, output: 12, cacheRead: 100, cacheWrite: 0 })
const TOO_LONG: VendorPlan = { kind: 'error', status: 400, code: 'context_length_exceeded', message: 'prompt is too long: 10400 tokens > 8000 maximum' }

/** Give it to `vendors.otherwise`. */
export function goodModel(request: SeenRequest): VendorPlan {
  if (tokensOf(request) > CONTEXT) return TOO_LONG
  const known = goodAtTheTest(request)
  const usage = usageOf(request)
  if (known?.kind === 'text' || known?.kind === 'tool') return { ...known, usage }
  return { kind: 'text', text: JSON.stringify(request.body).includes('Remember the word') ? ['ce', 'dar'] : ['yes'], usage }
}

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
