/** A service that keeps tries, for whoever reads the last one of them. */
import { createPlatformClient, type StudioTry } from '@nexgile/platform-client'
import type { TryStep } from '@nexgile/agent-spec/studio-link'
import { errorAnswer, fakeFetch, IDS, type Answer } from '../../../shell/__tests__/fake-fetch'
import { DONE, INPUT, look, result, step, tried } from '../../try/__tests__/made-up'

export const PARAMS = { orgId: IDS.acme, projectId: IDS.created }
export const id = (number: number) => `00000000-0000-4000-8000-0000000b${String(number).padStart(4, '0')}`
export interface Kept { try: StudioTry; steps: TryStep[] }
/** A service with these tries, the newest first, and `each` of them on one page of the list. */
export function triesService(tries: Kept[], { each = 50, instead }: { each?: number; instead?: (path: string) => Answer | null } = {}) {
  const { fetch, requests } = fakeFetch(({ path }) => {
    const other = instead?.(path)
    if (other) return other
    const url = new URL(path, 'http://localhost')
    const [, named, isInput] = /\/tries\/([^/]+)(\/input)?$/.exec(url.pathname) ?? []
    if (named === undefined) {
      const from = url.searchParams.has('before') ? tries.findIndex((one) => one.try.id === url.searchParams.get('before')) + 1 : 0
      return { status: 200, body: { tries: tries.slice(from, from + each).map((one) => one.try), more: tries.length > from + each } }
    }
    const kept = tries.find((one) => one.try.id === named)
    if (!kept) return errorAnswer(404, 'not_found')
    if (isInput) return { status: 200, body: { input: { ...INPUT, of: named }, files: [] } }
    return { status: 200, body: look({ try: kept.try, together: [named], steps: kept.steps.map((one, place) => ({ place, step: one })), at: 1, result: result() }) }
  })
  const client = createPlatformClient({ baseUrl: '', auth: { type: 'cookie' }, clientName: 'web', retryDelaysMs: [], fetch: fetch as unknown as typeof globalThis.fetch })
  return { requests, client }
}
export const one = (number: number, more: object = {}, steps: TryStep[] = [step({ key: 'invoice', output: { value: { number } } })]): Kept => ({ try: tried({ ...DONE, id: id(number), ...more }), steps })
