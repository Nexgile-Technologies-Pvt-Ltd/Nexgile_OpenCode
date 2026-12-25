import type { Route } from '../http/routes.ts'
import { openApi } from '../http/openapi.ts'

/** The description of the API. It is the same for everybody and stands in the documentation too. */
export function apiFileRoute(routes: () => readonly Route[]): Route {
  let text: string | undefined
  return {
    id: 'api.describe',
    method: 'GET',
    path: '/api/v1/openapi.json',
    who: { kind: 'anyone', why: 'the description is public, and has nothing of this installation in it' },
    summary: 'The description of this API in OpenAPI 3.1.',
    answer: { own: 'The description' },
    handle: async () => new Response((text ??= JSON.stringify(openApi(routes()))), { headers: { 'content-type': 'application/json' } }),
  }
}
