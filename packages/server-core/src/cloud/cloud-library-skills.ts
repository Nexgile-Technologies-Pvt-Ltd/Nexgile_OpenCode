/**
 * The desktop's Skills Library entries (SAG-03 step 6, the desktop half): one `LibrarySkillsClient` per organisation
 * of the signed-in cloud account (the `organisations` of HND-03's profile), over `@nexgile/platform-client`:
 * `skills.library.mine` (`GET /api/v1/orgs/:orgId/me/library-skills`) for the list, and the signed address
 * `skills.library.bundle` answers (`redirectUrl`) for a version's tar, downloaded without the account's token.
 * `@nexgile/shared/skills` `org-skills.ts` does the rest: the SHA-256 and bundle checks, the layout under
 * `<config dir>/org-skills/library-<orgId>/`, loading the skills with source `org`.
 *
 * - **At start** (`startCloudLibrarySkills`): the entries of the account as this computer last saw it (its saved
 *   profile, no request), with `prune`, so after a sign-out the library entries and their checkouts are gone; then a
 *   sync of the library entries. SKL-06's own sync (at start, every six hours, Sync now) covers them from then on.
 * - **When the account changes** (`accountChanged`): signed in, the profile's organisations, then a sync; signed out,
 *   no entry (the skills stop loading at once, the checkouts go at the next start); Needs sign-in, the entries stay
 *   without a client (the copies keep loading, nothing is fetched).
 * - **Sync now** (`refreshCloudLibrarySkills`) reads the profile again (cached 10 minutes), so an organisation the
 *   person joined since is listed.
 *
 * A host whose entries come from elsewhere (the cloud runner, `apps/cloud-runner/src/library-skills.ts`) passes
 * `skillsLibrary: 'host'` in its handler deps, and this is never started there.
 *
 * Logs (`[skills-library]`) name the address, organisation ids and outcomes, never a token or a signed address.
 */
import type { PlatformClient, Routes } from '@nexgile/platform-client'
import type { CloudProfile } from '@nexgile/shared/cloud/types'
import type { LibrarySkillListing, LibrarySkillsClient, LibrarySource, OrgSkillsEnvironment } from '@nexgile/shared/skills'
import type { NexgileCloudAccount } from './cloud-account'

/** The most a bundle download may be: PLT-17's `skill_bundle` class keeps tars of at most 10 MB. */
export const LIBRARY_DOWNLOAD_MAX_BYTES = 10 * 1024 * 1024
/** A bundle download that has not ended by then is given up (the next sync tries again). */
export const LIBRARY_DOWNLOAD_TIMEOUT_MS = 60_000

/** The account as this module reads it. */
export type CloudLibraryAccount = Pick<NexgileCloudAccount, 'status' | 'getProfile' | 'getSkillsToken'>

/** The organisation's Skills Library page in the web app, as Settings shows the entry. */
export function cloudLibraryAddress(address: string, orgSlug: string): string {
  return `${address.replace(/\/+$/, '')}/o/${encodeURIComponent(orgSlug)}/specs/skills-library`
}

/** Reads a response's body, refusing one past `max` bytes before keeping more than that. */
export async function readCapped(res: Response, max: number): Promise<Uint8Array> {
  const declared = Number(res.headers.get('content-length') ?? Number.NaN)
  if (Number.isFinite(declared) && declared > max) throw new Error(`The bundle is larger than ${max} bytes.`)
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
      throw new Error(`The bundle is larger than ${max} bytes.`)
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

/**
 * One organisation's library over platform-api. `bundle` asks for the version's signed address (the route answers a
 * redirect; the token goes only there) and downloads it with a plain GET that follows no further redirect.
 */
export function createCloudLibraryClient(options: {
  address: string
  orgId: string
  token: () => Promise<string>
  fetch?: typeof fetch
}): LibrarySkillsClient {
  const fetchFn = options.fetch ?? fetch
  const baseUrl = options.address.replace(/\/+$/, '')
  /** name → skill id, from the last list (the bundle route names the skill by id). */
  const ids = new Map<string, string>()
  let platform: Promise<PlatformClient<Routes>> | undefined
  const client = () => (platform ??= import('@nexgile/platform-client').then(({ createPlatformClient }) =>
    createPlatformClient({ baseUrl, auth: { type: 'token', token: options.token }, fetch: fetchFn, clientName: 'desktop-skills-library' })))

  return {
    orgId: options.orgId,
    async list(): Promise<LibrarySkillListing> {
      const list = await (await client()).call('skills.library.mine', { params: { orgId: options.orgId } })
      ids.clear()
      for (const skill of list.skills) ids.set(skill.name, skill.skillId)
      return list
    },
    async bundle(name: string, version: number): Promise<Uint8Array> {
      const skillId = ids.get(name)
      if (!skillId) throw new Error('not in the library\'s list')
      const url = await (await client()).redirectUrl('skills.library.bundle', { params: { orgId: options.orgId, skillId, version } })
      const res = await fetchFn(url, { redirect: 'error', signal: AbortSignal.timeout(LIBRARY_DOWNLOAD_TIMEOUT_MS) })
      if (!res.ok) {
        await res.body?.cancel().catch(() => {})
        throw new Error(`the download answered HTTP ${res.status}`)
      }
      return readCapped(res, LIBRARY_DOWNLOAD_MAX_BYTES)
    },
  }
}

export interface CloudLibraryOptions {
  account: CloudLibraryAccount
  fetch?: typeof fetch
  log?: { info(message: string): void; warn(message: string): void }
  /** Tests: the org-skills environment (its root and policy). */
  env?: OrgSkillsEnvironment
}

export class CloudLibrarySkills {
  /** One configure at a time, in the order asked. */
  private chain: Promise<unknown> = Promise.resolve()

  constructor(private readonly opts: CloudLibraryOptions) {}

  private log(level: 'info' | 'warn', message: string): void {
    this.opts.log?.[level](`[skills-library] ${message}`)
  }

  /**
   * The entries of the account now: none signed out; the organisations of its profile, each with a client, signed in
   * (`readProfile` asks the cloud, else the saved profile); without clients while it needs a sign-in.
   */
  private async sources(readProfile: boolean): Promise<Array<LibrarySource & { client?: LibrarySkillsClient }>> {
    const { account } = this.opts
    const status = account.status()
    const address = status.address
    if (!address) return []
    let profile: CloudProfile | undefined = status.profile
    let signedIn = status.signedIn
    if (signedIn && (readProfile || !profile)) {
      try {
        const read = await account.getProfile(address)
        if (read) profile = read
        else signedIn = false
      } catch (error) {
        this.log('warn', `the profile at ${address} could not be read (${error instanceof Error ? error.message : String(error)}): using the one saved`)
      }
    }
    return (profile?.organisations ?? []).map(org => ({
      orgId: org.id,
      orgName: org.name,
      shownUrl: cloudLibraryAddress(address, org.slug),
      ...(signedIn ? { client: createCloudLibraryClient({ address, orgId: org.id, token: () => account.getSkillsToken(address), ...(this.opts.fetch ? { fetch: this.opts.fetch } : {}) }) } : {}),
    }))
  }

  /** Sets the library entries from the account (`prune` at start removes the copies of entries no longer in force). */
  configure(options: { prune?: boolean; readProfile?: boolean } = {}): Promise<void> {
    const run = this.chain.then(async () => {
      const { configureLibrarySkills } = await import('@nexgile/shared/skills')
      const sources = await this.sources(options.readProfile === true)
      await configureLibrarySkills(sources, { prune: options.prune === true }, this.opts.env)
      this.log('info', `${sources.length} organisation(s) in force${sources.some(s => s.client) ? '' : ' (not synced: not signed in)'}`)
    })
    this.chain = run.catch(() => {})
    return run
  }

  /** Syncs the library entries now (beside a repositories' sync that may be running). Never throws. */
  async sync(): Promise<void> {
    try {
      const { syncLibraryEntries } = await import('@nexgile/shared/skills')
      for (const result of await syncLibraryEntries(this.opts.env)) {
        if (result.outcome === 'error') this.log('warn', `${result.id}: ${result.error?.code ?? 'error'}${result.error?.values?.reason ? `: ${result.error.values.reason}` : ''}`)
        else this.log('info', `${result.id}: ${result.outcome}${result.sha ? ` at ${result.sha.slice(0, 12)}` : ''}`)
      }
    } catch (error) {
      this.log('warn', `sync failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /** App start: the entries as last known, pruned, then a sync. */
  async start(): Promise<void> {
    await this.configure({ prune: true })
    await this.sync()
  }

  /** Signed in, signed out or refused: the entries follow, and a sign-in syncs at once. */
  async accountChanged(): Promise<void> {
    await this.configure({ readProfile: true })
    if (this.opts.account.status().signedIn) await this.sync()
  }

  /** Before Sync now: the organisations read again. */
  refresh(): Promise<void> {
    return this.configure({ readProfile: true })
  }
}

let started: CloudLibrarySkills | null = null

/** Starts the desktop's library entries once for the life of the process (later calls get the same). */
export function startCloudLibrarySkills(options: CloudLibraryOptions): CloudLibrarySkills {
  if (started) return started
  const library = new CloudLibrarySkills(options)
  started = library
  void library.start().catch(error => options.log?.warn(`[skills-library] start failed: ${error instanceof Error ? error.message : String(error)}`))
  return library
}

/** Sync now: the organisations read again first (nothing when not started, as on the cloud runner). */
export async function refreshCloudLibrarySkills(): Promise<void> {
  await started?.refresh().catch(() => {})
}

/** The process's library, when started. */
export function cloudLibrarySkills(): CloudLibrarySkills | null {
  return started
}

/** Tests: forget the started instance. */
export function setCloudLibrarySkillsForTests(next: CloudLibrarySkills | null): void {
  started = next
}
