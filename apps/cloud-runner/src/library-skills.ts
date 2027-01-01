/**
 * The organisation's Skills Library in a cloud workspace (SAG-03 step 6, the runner's half). The runner holds one
 * library entry, its organisation's (`library-<orgId>` under `<config>/org-skills/`, the desktop's layout), whose
 * client reads PLT-15's two internal routes with the runner's session token:
 *
 * - `GET /internal/v1/runner/library-skills` (`RunnerLibrarySkillList`) through RUN-01's `createPlatformApi` (retried
 *   on 5xx and network errors): what this workspace loads, and the organisation's name and library page;
 * - `GET /internal/v1/runner/library-skills/:name/versions/:version/bundle`: the tar, which platform-api streams from
 *   PLT-17's store, read here up to `RUNNER_LIBRARY_BUNDLE_MAX_BYTES` (10 MB) with no redirect followed and retried
 *   as the helper's calls are. A runner never gets a signed address.
 *
 * `@nexgile/shared/skills` `org-skills.ts` does the rest, as on the desktop: the SHA-256 and bundle checks, the copy in
 * use kept until a new one is whole (a 5xx, a wrong SHA-256 or a bad bundle keeps it, and the error shows in the
 * Organisation skills panel), loading the skills with source `org`.
 *
 * - **At start** (`start`, in the background once the engine runs): one list; the entry configured with the
 *   organisation's name and library page, `prune` (no other library entry stays on the volume); then a sync from that
 *   same list (no second call). A list that fails configures the entry as the volume last held it, so its copy keeps
 *   loading, and the next sync tries again.
 * - **Then**: core's organisation skills sync every 6 hours (`ORG_SKILLS_SYNC_INTERVAL_MS`), and `skills:syncLibrary`
 *   (server-core's handler), which platform-api's `skills.library_changed` job calls after a change. A list naming the
 *   organisation otherwise (renamed, a new slug) configures the entry again.
 * - The desktop's library start (`startCloudLibrarySkills`) never runs here: the runner passes `skillsLibrary: 'host'`
 *   in its handler deps.
 *
 * Log: `skills.library_sync` once per sync, whatever started it (`result`, `changed`, `revision`: its first 12
 * characters or `disabled`, `skills`: how many load, `code` of a failure, `step` `list` for a start whose list
 * failed); never a skill's name, a file, a token or a reason's text.
 */
import {
  LIBRARY_SKILLS_ROUTE,
  RUNNER_LIBRARY_BUNDLE_CONTENT_TYPE,
  RUNNER_LIBRARY_BUNDLE_MAX_BYTES,
  RunnerLibrarySkillList,
} from '@nexgile/platform-client/internal'
import {
  configureLibrarySkills,
  libraryEntryId,
  onLibrarySynced,
  orgSkillsRoot,
  readLibraryEntries,
  syncLibraryEntries,
  type LibrarySkillListing,
  type LibrarySkillsClient,
  type OrgSkillsEnvironment,
  type OrgSkillsSyncResult,
} from '@nexgile/shared/skills'
import { logEvent } from './log.ts'
import { errorCode, INTERNAL_RUNNER_PREFIX, PlatformApiError, type PlatformApi } from './platform-api.ts'

/** A bundle download that has not ended by then is given up (per attempt). */
export const LIBRARY_BUNDLE_TIMEOUT_MS = 60_000
/** The bundle route as the log names it (never a skill's name). */
export const LIBRARY_BUNDLE_LOG_ROUTE = `GET ${INTERNAL_RUNNER_PREFIX}${LIBRARY_SKILLS_ROUTE}/:name/versions/:version/bundle`

export type RunnerLibraryOrganisation = RunnerLibrarySkillList['organisation']

type Fetch = (url: string, init: RequestInit) => Promise<Response>

export interface RunnerLibraryClientOptions {
  api: PlatformApi
  orgId: string
  /** The runner's session token now (`nrs_`). */
  token: () => string
  fetch?: Fetch
  /** Per bundle attempt (default 60 s). */
  timeoutMs?: number
  /** Retries of a bundle download after the first attempt, on a 5xx or a network error (default 3). */
  retries?: number
  backoffMs?: number
  sleep?: (ms: number) => Promise<void>
  /** Every list the platform answered (the organisation in it may have changed). */
  onListed?: (list: RunnerLibrarySkillList) => void
}

export interface RunnerLibraryClient extends LibrarySkillsClient {
  /** Asks the platform for the list (no priming). */
  fetchList(): Promise<RunnerLibrarySkillList>
  /** The next `list()` answers this one without a call (the start's list, used by the start's sync); null: none. */
  prime(list: RunnerLibrarySkillList | null): void
}

/** Reads a response's body, refusing one past `max` bytes before keeping more than that. */
export async function readCapped(res: Response, max: number): Promise<Uint8Array> {
  const declared = Number(res.headers.get('content-length') ?? Number.NaN)
  if (Number.isFinite(declared) && declared > max) {
    await res.body?.cancel().catch(() => {})
    throw new Error(`the bundle is larger than ${max} bytes`)
  }
  if (!res.body) return new Uint8Array(await res.arrayBuffer())
  const chunks: Uint8Array[] = []
  let total = 0
  const reader = res.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > max) {
      await reader.cancel().catch(() => {})
      throw new Error(`the bundle is larger than ${max} bytes`)
    }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let at = 0
  for (const chunk of chunks) {
    out.set(chunk, at)
    at += chunk.length
  }
  return out
}

/** The organisation's library over the runner routes, with the runner's session token. */
export function createRunnerLibraryClient(opts: RunnerLibraryClientOptions): RunnerLibraryClient {
  const doFetch: Fetch = opts.fetch ?? ((url, init) => fetch(url, init))
  const timeoutMs = opts.timeoutMs ?? LIBRARY_BUNDLE_TIMEOUT_MS
  const retries = opts.retries ?? 3
  const backoffMs = opts.backoffMs ?? 500
  const sleep = opts.sleep ?? (ms => new Promise<void>(r => setTimeout(r, ms)))
  let primed: RunnerLibrarySkillList | null = null

  async function fetchList(): Promise<RunnerLibrarySkillList> {
    const list = await opts.api.call({ method: 'GET', route: LIBRARY_SKILLS_ROUTE, token: opts.token(), schema: RunnerLibrarySkillList })
    opts.onListed?.(list)
    return list
  }

  async function bundle(name: string, version: number): Promise<Uint8Array> {
    const path = `${INTERNAL_RUNNER_PREFIX}${LIBRARY_SKILLS_ROUTE}/${encodeURIComponent(name)}/versions/${version}/bundle`
    let last: PlatformApiError | null = null
    for (let attempt = 1; attempt <= retries + 1; attempt++) {
      const started = performance.now()
      let response: Response
      try {
        response = await doFetch(`${opts.api.baseUrl}${path}`, {
          method: 'GET',
          headers: { authorization: `Bearer ${opts.token()}`, accept: RUNNER_LIBRARY_BUNDLE_CONTENT_TYPE },
          redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs),
        })
      } catch (error) {
        const reason = error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'network'
        logEvent('runner.platform_call', { route: LIBRARY_BUNDLE_LOG_ROUTE, status: reason, attempt, ms: Math.round(performance.now() - started) }, 'warn')
        last = new PlatformApiError(LIBRARY_BUNDLE_LOG_ROUTE, null, reason, `the bundle download failed (${reason})`)
        if (attempt <= retries) { await sleep(backoff(attempt)); continue }
        throw last
      }
      logEvent('runner.platform_call', { route: LIBRARY_BUNDLE_LOG_ROUTE, status: response.status, attempt, ms: Math.round(performance.now() - started) }, response.ok ? 'info' : 'warn')
      if (!response.ok) {
        const code = await errorCode(response)
        last = new PlatformApiError(LIBRARY_BUNDLE_LOG_ROUTE, response.status, code, `the bundle route answered HTTP ${response.status}${code ? ` ${code}` : ''}`)
        if (response.status >= 500 && attempt <= retries) { await sleep(backoff(attempt)); continue }
        throw last
      }
      const type = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()
      if (type !== RUNNER_LIBRARY_BUNDLE_CONTENT_TYPE) {
        await response.body?.cancel().catch(() => {})
        throw new PlatformApiError(LIBRARY_BUNDLE_LOG_ROUTE, response.status, 'invalid_answer', 'the bundle route answered no tar')
      }
      return readCapped(response, RUNNER_LIBRARY_BUNDLE_MAX_BYTES)
    }
    throw last ?? new PlatformApiError(LIBRARY_BUNDLE_LOG_ROUTE, null, undefined, 'no attempt made')
  }

  function backoff(attempt: number): number {
    return Math.round(backoffMs * 2 ** (attempt - 1) * (0.5 + Math.random()))
  }

  return {
    orgId: opts.orgId,
    fetchList,
    prime(list) {
      primed = list
    },
    async list(): Promise<LibrarySkillListing> {
      const list = primed ?? await fetchList()
      primed = null
      return { revision: list.revision, skills: list.skills.map(({ name, version, sha256, sizeBytes }) => ({ name, version, sha256, sizeBytes })) }
    },
    bundle,
  }
}

export interface RunnerLibrarySkillsOptions extends Omit<RunnerLibraryClientOptions, 'onListed'> {
  /** Tests: the org-skills environment (its root and policy); the process's own otherwise. */
  env?: OrgSkillsEnvironment
}

export interface RunnerLibrarySkills {
  /** The start's list, configure and sync. Never throws. */
  start(): Promise<void>
  /** The organisation as the last list named it (null before any). */
  organisation(): RunnerLibraryOrganisation | null
  stop(): void
}

/** A failure's code for the log: the platform's code or status, else `error`. */
function failureCode(error: unknown): string {
  if (error instanceof PlatformApiError) return error.code ?? (error.status !== null ? `http_${error.status}` : 'error')
  return 'error'
}

/** The revision as the log shows it (platform-api's `skills.runner_listed` shows the same 12 characters). */
function shownRevision(revision: string | undefined): string | null {
  if (!revision) return null
  return revision === 'disabled' ? 'disabled' : revision.slice(0, 12)
}

export function createRunnerLibrarySkills(opts: RunnerLibrarySkillsOptions): RunnerLibrarySkills {
  const orgId = opts.orgId.toLowerCase()
  const entryId = libraryEntryId(orgId)
  let organisation: RunnerLibraryOrganisation | null = null
  let stopped = false
  let configuring: Promise<void> = Promise.resolve()
  let unsubscribe: (() => void) | null = null

  const client = createRunnerLibraryClient({
    ...opts,
    onListed(list) {
      const next = list.organisation
      const changed = organisation !== null && (organisation.name !== next.name || organisation.path !== next.path)
      organisation = { name: next.name, path: next.path }
      // A later list naming the organisation otherwise: Settings shows the new name and page
      if (changed && !stopped) void configure(false).catch(() => {})
    },
  })

  /** The entry, named as the last list did, else as the volume holds it, else by the organisation's id. */
  function configure(prune: boolean): Promise<void> {
    const run = configuring.then(async () => {
      const saved = readLibraryEntries(opts.env?.root ?? orgSkillsRoot()).find(e => e.id === entryId)
      await configureLibrarySkills([{
        orgId,
        orgName: organisation?.name ?? saved?.orgName ?? orgId,
        shownUrl: organisation?.path ?? saved?.shownUrl ?? orgId,
        client,
      }], { prune }, opts.env)
    })
    configuring = run.catch(() => {})
    return run
  }

  function logSync(result: OrgSkillsSyncResult): void {
    if (result.id !== entryId) return
    const failed = result.outcome === 'error'
    logEvent('skills.library_sync', {
      result: failed ? 'error' : result.outcome === 'synced' || result.outcome === 'upToDate' ? 'ok' : result.outcome,
      changed: result.outcome === 'synced',
      revision: shownRevision(result.sha),
      skills: result.skills.length,
      ...(result.error ? { code: result.error.code } : {}),
    }, failed ? 'warn' : 'info')
  }

  return {
    async start() {
      if (stopped || unsubscribe) return
      unsubscribe = onLibrarySynced(logSync)
      let listed: RunnerLibrarySkillList | null = null
      try {
        listed = await client.fetchList()
      } catch (error) {
        logEvent('skills.library_sync', { result: 'error', changed: false, step: 'list', code: failureCode(error) }, 'warn')
      }
      try {
        await configure(true)
        if (!listed || stopped) return
        client.prime(listed)
        await syncLibraryEntries(opts.env)
        // A sync the policy did not run leaves no list for a later one
        client.prime(null)
      } catch (error) {
        logEvent('skills.library_sync', { result: 'error', changed: false, step: 'configure', code: failureCode(error) }, 'warn')
      }
    },
    organisation: () => organisation,
    stop() {
      stopped = true
      unsubscribe?.()
      unsubscribe = null
    },
  }
}
