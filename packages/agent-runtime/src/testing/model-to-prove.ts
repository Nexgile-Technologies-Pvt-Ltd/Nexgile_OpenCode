/** What made-up vendors answer when a check asks a model that does everything well (RDY-4). */
import { goodAtTheTest, type MadeUpUsage, type SeenRequest, type VendorPlan } from './vendors.ts'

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
