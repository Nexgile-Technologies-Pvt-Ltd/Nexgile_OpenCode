/**
 * Route definitions shared by apps/platform-api (which binds them to handlers) and the typed client (PLT-13).
 *
 * Rules every route follows (checked by the server's route binder at startup):
 * - every object schema is `z.strictObject` (unknown keys are rejected) and every string has a `.max()`;
 * - a route that is not one JSON body declares one of the `NonJsonResponse` kinds below;
 * - `auth` says who may call it; `runner` and `operator` routes exist only on the internal listener;
 * - `scope` says whose data it is about, and `idempotency` whether a create route accepts `Idempotency-Key`
 *   (`route-rules.ts` checks both, with the path rules, in `test/routes.test.ts`).
 */
import type { z } from 'zod'

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

export const HTTP_METHODS: readonly HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']

/** Methods that change state: they need an audit action (or a reason why they change nothing) and CSRF checks. */
export const UNSAFE_METHODS: readonly HttpMethod[] = ['POST', 'PUT', 'PATCH', 'DELETE']

/**
 * `oauth` (HND-06): only an OAuth access token for the route's resource (`/mcp` for a path under `/mcp`, else `/api`)
 * holding one of the route's `scopes`; `session_or_token` routes also take one for `/api` (first-party clients).
 */
export type RouteAuth = 'public' | 'session' | 'session_or_token' | 'runner' | 'webhook' | 'operator' | 'oauth'

export const ROUTE_AUTH_KINDS: readonly RouteAuth[] = ['public', 'session', 'session_or_token', 'runner', 'webhook', 'operator', 'oauth']

/** Responses that are not one JSON body. Later issues use these kinds instead of inventing their own. */
export type NonJsonResponse =
  /**
   * Handler returns `{ location }`; answered 302 (or the route's `status`, 303 for a redirect that must turn into a
   * GET) after the binder checks the target (no open redirects).
   */
  | { kind: 'redirect' }
  /** Handler returns `{ body: ReadableStream, contentType }` with one of these content types. */
  | { kind: 'stream'; contentTypes: readonly string[] }
  /** text/event-stream; handler returns `{ body: ReadableStream }`. */
  | { kind: 'sse' }
  /** Documents a WebSocket path for the client; bound through `registerWebSocketRoute`, never through Hono. */
  | { kind: 'websocket' }
  /** Development-only HTML pages; never bound in staging or production. */
  | { kind: 'html' }

export type NonJsonResponseKind = NonJsonResponse['kind']

/**
 * Whose data a route is about (the route rules of packages/platform-client/README.md):
 * - `org`: anything an organisation owns; the path starts with `/api/v1/orgs/:orgId/` (or is `/api/v1/orgs/:orgId`),
 *   so the server scopes every request from the path;
 * - `user`: the signed-in person across organisations (`/api/v1/me/...`, `/api/v1/auth/...`, `GET` and
 *   `POST /api/v1/orgs`, `/api/v1/invitations/...`);
 * - `none`: no person (health, webhooks, the waitlist, legal pages).
 */
export type RouteScope = 'org' | 'user' | 'none'

export const ROUTE_SCOPES: readonly RouteScope[] = ['org', 'user', 'none']

/**
 * The `Idempotency-Key` rule of a create route: `'supported'` stores the first answer for 24 hours and replays it to a
 * retry with the same key and body; `{ refuse: reason }` answers 400 to the header because the response holds a
 * secret (a token, a secret value, a runner bootstrap), which must never be stored; `{ byHandler: reason }` (webhook
 * routes only, PLT-06: GitLab sends the header on every delivery) leaves the header to the handler, which deduplicates
 * by it itself, so the binder neither stores an answer nor refuses it. Every `POST` answering 201 or 202 declares one;
 * `PATCH` and `PUT` may declare `'supported'`: one that names the version it was made on (`was`, `version`) is refused the second time, as
 * if somebody else had been faster, although its own first answer got lost. So may a `DELETE` that answers something: asked again it finds
 * nothing, and nobody hears what it had to say. One that answers nothing (204) needs no key.
 */
export type RouteIdempotency = 'supported' | { refuse: string } | { byHandler: string }

export interface RouteDef<P = unknown, Q = unknown, B = unknown, R = unknown> {
  /** Stable id, used in logs, metrics and the client: 'health.ready', 'orgs.create'. */
  id: string
  method: HttpMethod
  /** Path with `:name` parameters, for example '/api/v1/orgs/:orgId'. */
  path: string
  params?: z.ZodType<P>
  query?: z.ZodType<Q>
  body?: z.ZodType<B>
  /** One JSON body by default; the other kinds are `NonJsonResponse`. */
  response: z.ZodType<R> | NonJsonResponse
  /** Success status; 200 when not set (302 for redirects, which may give 303 instead). */
  status?: 200 | 201 | 202 | 204 | 302 | 303
  auth: RouteAuth
  /** Whose data the route is about; `org` routes live under `/api/v1/orgs/:orgId`. */
  scope: RouteScope
  /** `Idempotency-Key` support: required on every `POST` answering 201 or 202. */
  idempotency?: RouteIdempotency
  /**
   * The same request at once again, from the same person, changes nothing more and gets the same answer (a `DELETE`: 204, or 404 `not_found`). When no
   * answer comes, the client then asks again by itself, as it does for a `GET`. A route that needs a key for that has `idempotency: 'supported'`.
   */
  repeatable?: true
  /** API token scopes (PLT-14) of a `session_or_token` route, or OAuth scopes (HND-06) of an `oauth` route or a `session_or_token` one. */
  scopes?: readonly string[]
  /** Why no API token reaches a `session` route of Studio: one of `STUDIO_PEOPLE_ONLY` (schemas/studio-rights.ts, OPN-1). */
  peopleOnly?: string
  /**
   * A route on its way out (PLT-14 step 12): answers carry `Deprecation: @<unix seconds of since>` (RFC 9745),
   * `Sunset: <HTTP date of sunset>` (RFC 8594) and `Link: <link>; rel="deprecation"`. `sunset` is never before
   * `since`, and a route that takes API tokens gets at least 180 days between them. Dates are UTC ISO 8601.
   */
  deprecated?: { since: string; sunset: string; link: string }
  /** Request body limit in bytes; PLATFORM_MAX_BODY_BYTES when not set. */
  maxBodyBytes?: number
  /** Streamed raw body instead of JSON (no `body` schema): allowed content types and the time limit that replaces the 30 s default. */
  rawBody?: { contentTypes: readonly string[]; timeoutSeconds: number }
  /**
   * The body is a form (`multipart/form-data`) with one file, so that a program sends it in one step: `curl -F package=@refund.tar.gz`.
   * `file` is the name of its field, whose bytes the handler finds in `input.file`, and `contentType` says what it holds (for the OpenAPI
   * file). `body` checks the other fields, each of them a text. An `Idempotency-Key` counts for the fields and for the bytes of the file.
   */
  form?: { file: string; contentType: string }
  /** A JSON route whose handler also needs the body exactly as received (`rawBody`), for a signature over it. */
  keepRawBody?: true
  /**
   * The time limit that replaces the 30 s default where an answer can take longer: the route starts a workspace that
   * sleeps, or reads a whole package of Studio. The client waits 5 s more than that. At most 110: a connection that is silent for 120 s is closed.
   */
  answerSeconds?: number
  /** The answer of a `GET` can be megabytes: it goes out as gzip to whoever takes that. Nothing secret may stand in it beside something that the caller sends. */
  packed?: true
  /**
   * `'any'`: every origin may call it from a browser. Answers carry `Access-Control-Allow-Origin: *` without
   * credentials, and the preflight answers any origin. Only for `auth: 'public'` routes, which read no cookie (the
   * OAuth protocol endpoints and discovery documents of HND-06, which browser-based MCP clients call). Other routes
   * answer CORS only to the exact origins of PLATFORM_ALLOWED_ORIGINS.
   */
  cors?: 'any'
}

export type AnyRouteDef = RouteDef<any, any, any, any>

/** A table of routes keyed by route id. */
export type RouteTable = Readonly<Record<string, AnyRouteDef>>

/**
 * True for the wide `AnyRouteDef` (code that handles any route, such as the binder), false for a route made with
 * `defineRoute`. The helpers below give `unknown` for a wide route instead of guessing from optional fields.
 */
export type IsAnyRoute<R> = AnyRouteDef extends R ? true : false

/** Parsed path parameters of a route (`undefined` when it has none). */
export type RouteParams<R> = IsAnyRoute<R> extends true ? unknown : R extends { params: infer S extends z.ZodType } ? z.output<S> : undefined
/** Parsed query of a route (`undefined` when it has no query schema). */
export type RouteQuery<R> = IsAnyRoute<R> extends true ? unknown : R extends { query: infer S extends z.ZodType } ? z.output<S> : undefined
/** Parsed JSON body of a route (`undefined` when it has no body schema). */
export type RouteBody<R> = IsAnyRoute<R> extends true ? unknown : R extends { body: infer S extends z.ZodType } ? z.output<S> : undefined
/** JSON response of a route, as the server sends it and the client parses it (`never` for non-JSON kinds). */
export type RouteResponse<R> = IsAnyRoute<R> extends true ? unknown : R extends { response: infer S extends z.ZodType } ? z.output<S> : never

const NON_JSON_KINDS = new Set<string>(['redirect', 'stream', 'sse', 'websocket', 'html'])

/** True when a route's `response` is one of the `NonJsonResponse` kinds rather than a Zod schema. */
export function isNonJsonResponse(response: unknown): response is NonJsonResponse {
  return (
    typeof response === 'object' &&
    response !== null &&
    !('safeParse' in response) &&
    typeof (response as { kind?: unknown }).kind === 'string' &&
    NON_JSON_KINDS.has((response as { kind: string }).kind)
  )
}

/** The `NonJsonResponse` kind of a route, or 'json'. */
export function responseKind(route: AnyRouteDef): NonJsonResponseKind | 'json' {
  return isNonJsonResponse(route.response) ? route.response.kind : 'json'
}

/** Names of the `:param` segments of a path, in order. */
export function pathParamNames(path: string): string[] {
  const names: string[] = []
  for (const segment of path.split('/')) {
    if (segment.startsWith(':')) names.push(segment.slice(1))
  }
  return names
}

/**
 * Declare a route. The object is frozen so a route table cannot be changed after it is built. The literal type of the
 * definition is kept, so `RouteParams`, `RouteBody`, `RouteResponse` and the response kind are known to TypeScript.
 */
export function defineRoute<const D extends AnyRouteDef>(def: D): Readonly<D> {
  return Object.freeze({ ...def })
}
