/**
 * RUN-23 tests: provider hosts answered by local stand-ins (`NEXGILE_TEST_PROVIDER_STANDINS`, read only when
 * `NEXGILE_ENV` is `test` or `development`; `providers/runner-settings.ts`). The agent and the runner use the provider's real address
 * (`europe-west4-aiplatform.googleapis.com`, `oauth2.googleapis.com`) and only the last hop, from the key proxy or the
 * runner's token requests, goes to `http://127.0.0.1:<port>` (from a container of the local stack `host.docker.internal`) instead, so a test checks the path the cloud takes.
 */

/** Provider host (`name` or `name:port`, lower case) → the stand-in's origin (`http://127.0.0.1:<port>`, `http://host.docker.internal:<port>`). */
export type StandIns = ReadonlyMap<string, string>

export const NO_STAND_INS: StandIns = new Map()

/** `fetchFn` with each request to a stood-in host sent to its stand-in, path and query kept. */
export function withStandIns(fetchFn: typeof fetch, standIns: StandIns): typeof fetch {
  if (standIns.size === 0) return fetchFn
  const wrapped = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url)
    const origin = url.protocol === 'https:' ? standIns.get(url.host.toLowerCase()) : undefined
    if (!origin) return fetchFn(input, init)
    const target = `${origin}${url.pathname}${url.search}`
    return input instanceof Request ? fetchFn(new Request(target, input), init) : fetchFn(target, init)
  }
  return wrapped as typeof fetch
}
