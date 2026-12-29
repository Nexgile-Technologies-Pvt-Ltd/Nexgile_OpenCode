/**
 * A signed-in connection to a document system, as the readers use one. Who signs in, how calls leave and which hosts may be called is the
 * product's: `openSession` of Specs, the relay in a company's network, and the connections of an area in the agent Runtime each give one.
 */

/** The answer to a call. */
export interface SystemAnswer {
  status: number
  headers: Headers
  body: Uint8Array
  /** Only with `stream: true` and a 2xx status; the caller reads it or cancels it. */
  stream?: ReadableStream<Uint8Array>
  text(): string
  json(): unknown
}

export type SignedFor = 'site' | 'organisation' | 'members' | 'users' | 'bot'

export interface SystemRequest {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD'
  headers?: Record<string, string>
  body?: string | Uint8Array
  timeoutMs?: number
  maxBytes?: number
  /** false: the answer's body is not read (an empty `body`); only its status and headers count. Default true. */
  readBody?: boolean
  /** true: the body of a 2xx answer comes as `stream`, without a cap and without `timeoutMs`; `signal` ends it. */
  stream?: boolean
  /** Redirects followed, each checked like the first address: 0 (the default) refuses every one. */
  maxRedirects?: number
  signal?: AbortSignal
  /** An address that carries its own right, such as an upload's: the token is not sent to it. */
  unsigned?: boolean
  /**
   * SRC-6.3, for who may read a file. `site`: a full address on the host of a chosen site, signed for SharePoint's own
   * service, which takes it only from an app with a certificate. `organisation`: one of Atlassian's organisation, signed
   * with its key. `members`, `users`: one of Google's Directory API, signed for reading who is in a group, or who the users
   * of the company are, and nothing else. A connection works without any of them: what is refused is `rights_missing`, and no
   * problem of the connection. `bot`: one of Microsoft's Bot Connector, for the app of a bot in Teams, which signs in there as it does
   * at Graph.
   */
  signedFor?: SignedFor
}

/** A place that a connection was given: a site, a shared drive, a page. */
export interface SystemPlace {
  /** Its address. */
  ref: string
  /** Its id there; null until it was read once. */
  id: string | null
  name: string | null
  /** Whether the last look could read it; `unknown` before the first. */
  access: 'read' | 'none' | 'unknown'
}

export interface SystemConfig {
  /** Confluence: the base address (Cloud: `https://<site>.atlassian.net/wiki`). */
  address?: string
  /** SharePoint: what the app signs in with. SharePoint's own service, unlike Graph, takes no token that was got with a secret. */
  credential?: string
  /** Confluence Cloud: whether the token may read the status of a page, which it need not; absent before anybody looked. */
  readsStates?: boolean
  /** SharePoint: the sites that were named. */
  places: readonly SystemPlace[]
}

export interface SystemSession {
  readonly kind: string
  readonly config: SystemConfig
  /** Whether it has a key of the Atlassian organisation (`signedFor`). */
  readonly organisationKey: boolean
  /**
   * The answer to a path below Graph's `/v1.0`, Drive's `/v3`, Notion's API or the base address of Confluence, or to a full address on a
   * host of the connection. A refused sign-in, a host that cannot be reached and a server error are a `ConnectionProblem`; any other
   * status is the caller's to read.
   */
  request(path: string, init?: SystemRequest): Promise<SystemAnswer>
}
