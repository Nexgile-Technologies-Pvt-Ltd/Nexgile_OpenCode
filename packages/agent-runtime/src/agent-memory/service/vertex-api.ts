/** What Memory Bank and Sessions of Vertex AI have in common (REM-1): both belong to an instance of Agent Engine, sign in alike, and answer a change with an operation. */
import type { Fetch } from '../../http/index.ts'
import { askCloud, isObject, type Json, problemOf, type ServiceAnswer, wordIn } from './http.ts'
import type { SignIn } from './identities.ts'
import { ServiceProblem } from './service.ts'

/** So long one question about an operation waits for its end there. */
const WAITS = '10s'
/** What the codes of an operation mean as a status. https://github.com/googleapis/googleapis/blob/master/google/rpc/code.proto */
const STATUS_OF: Readonly<Record<number, number>> = { 3: 400, 5: 404, 7: 403, 8: 429, 9: 400, 11: 400, 13: 500, 14: 503, 16: 401 }

export interface VertexOptions {
  address: string
  project: string
  region: string
  /** The id of the instance of Agent Engine. */
  engine: string
  signIn: SignIn
  fetch: Fetch
}

export const engineOf = ({ project, region, engine }: Pick<VertexOptions, 'project' | 'region' | 'engine'>): string => `projects/${project}/locations/${region}/reasoningEngines/${engine}`
export const noEngine = (): ServiceProblem => new ServiceProblem('refused', 'There is no instance of Agent Engine with this id in this project and region (404).')

export interface VertexApi {
  send(method: string, path: string, body: Json | null, signal: AbortSignal): Promise<ServiceAnswer>
  /** Null: 404. */
  ask(method: string, path: string, body: Json | null, signal: AbortSignal): Promise<Json | null>
  /** Waits until the change is done. */
  done(operation: Json, signal: AbortSignal): Promise<void>
  problem(answer: ServiceAnswer): ServiceProblem
}

/** `forbidden`: what to say when the account lacks its role. */
export function vertexApi({ address, signIn, fetch, forbidden }: Pick<VertexOptions, 'address' | 'signIn' | 'fetch'> & { forbidden: string }): VertexApi {
  const send: VertexApi['send'] = (method, path, body, signal) => askCloud(fetch, signIn, { method, url: `${address}/v1/${path}`, body }, signal)
  const problem: VertexApi['problem'] = (answer) => problemOf(answer, isObject(answer.json?.error) ? wordIn(answer.json.error.status) : '', forbidden)
  const ask: VertexApi['ask'] = async (method, path, body, signal) => {
    const answer = await send(method, path, body, signal)
    if (answer.status === 404) return null
    if (answer.status < 200 || answer.status > 299) throw problem(answer)
    return answer.json ?? {}
  }
  return {
    send, ask, problem,
    async done(operation, signal) {
      for (let now = operation; ; ) {
        if (isObject(now.error)) throw problemOf({ status: STATUS_OF[Number(now.error.code)] ?? 500, headers: new Headers() }, '', forbidden)
        if (now.done === true || typeof now.name !== 'string') return
        const next = await ask('POST', `${now.name}:wait?timeout=${WAITS}`, {}, signal)
        // it is not kept for ever, and whoever does not find it any more is not late
        if (next === null) return
        now = next
      }
    },
  }
}
