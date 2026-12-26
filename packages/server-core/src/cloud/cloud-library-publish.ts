/**
 * Publish to organisation (SAG-03 step 5): the desktop's `skills:publishToLibrary`. The skill folder is packed here, in
 * the main process, into the same canonical tar a runner's `skills:exportBundle` makes (`packSkillFolder`), checked
 * against the bundle rules before anything is sent, and sent to `POST /api/v1/orgs/:orgId/skills?source=…` as the raw
 * body with `@nexgile/platform-client`, the cloud account's `/api` token and an `Idempotency-Key` (a retried upload
 * makes one version). The answer is the version and its review state, or a code the skill page words.
 *
 * The desktop never imports `apps/platform-api`: the library's rules come from `@nexgile/shared/skills/library-bundle`.
 *
 * A cloud runner packs the same way for platform-api's `skills` service (`skills:exportBundle`, `exportSkillBundle`):
 * a skill of the workspace, its project folder only inside the workspace's folders.
 */
import { createHash, randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { isAbsolute, relative, resolve } from 'node:path'
import { CodedError } from '@nexgile/shared/protocol'
import type { SkillExportBundleRequest, SkillExportedBundle, SkillPublishRequest, SkillPublishResult } from '@nexgile/shared/skills/library-publish-types'
import { CloudNotSignedInError, type NexgileCloudAccount } from './cloud-account'

const ORG_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SOURCES = new Set(['global', 'workspace', 'project'])

export type PublishAccount = Pick<NexgileCloudAccount, 'status' | 'getProfile' | 'getSkillsToken'>

export interface PublishSkillOptions {
  account: PublishAccount
  /** The workspace whose skills the page shows. */
  workspaceRoot: string
  request: SkillPublishRequest
  fetch?: typeof fetch
  /** Tests: a fixed key (a retry of the same upload). */
  idempotencyKey?: string
  log?: { info(message: string): void; warn(message: string): void }
}

type PackRefusal = Extract<SkillPublishResult, { ok: false }>

const refused = (code: PackRefusal['code'], message: string, extra: { rule?: string; file?: string; findings?: string[] } = {}): PackRefusal =>
  ({ ok: false, code, message, ...extra })

/** `rule (file:line)` for each high finding of a `scan_blocked` answer. */
function findingLines(details: unknown): string[] {
  const list = (details as { findings?: unknown } | undefined)?.findings
  if (!Array.isArray(list)) return []
  return list.slice(0, 20).map((f) => {
    const x = f as { ruleId?: unknown; file?: unknown; line?: unknown }
    const where = typeof x.file === 'string' ? ` (${x.file}${typeof x.line === 'number' && x.line > 0 ? `:${x.line}` : ''})` : ''
    return `${typeof x.ruleId === 'string' ? x.ruleId : 'finding'}${where}`
  })
}

/**
 * A skill of the workspace (`global`, `workspace` or `project` for the session folder `workingDirectory`) packed as the
 * library's canonical tar and checked against the bundle rules, or why not: `not_found`, `bundle_too_large` (over
 * 10 MB), `bundle_invalid` (`rule`, `file`) or `failed` (the folder could not be read).
 */
export async function packSkillForLibrary(
  workspaceRoot: string,
  request: { slug: string; source: SkillPublishRequest['source']; workingDirectory?: string },
): Promise<{ ok: true; tar: Uint8Array } | PackRefusal> {
  const { loadAllSkills } = await import('@nexgile/shared/skills')
  const { existsSync } = await import('node:fs')
  const { slug, source } = request
  const workingDirectory = typeof request.workingDirectory === 'string' && request.workingDirectory && existsSync(request.workingDirectory) ? request.workingDirectory : undefined
  const skill = loadAllSkills(workspaceRoot, workingDirectory).find(s => s.slug === slug && s.source === source)
  if (!skill) return refused('not_found', 'There is no such skill here.')

  const { LIBRARY_BUNDLE_MAX_BYTES, LibraryBundleError, packSkillFolder } = await import('@nexgile/shared/skills/library-bundle')
  let tar: Uint8Array
  try {
    tar = packSkillFolder(skill.path, slug)
  } catch (error) {
    if (error instanceof LibraryBundleError) {
      if (error.rule === 'too_large') return refused('bundle_too_large', error.message)
      return refused('bundle_invalid', error.message, { rule: error.rule, ...(error.file ? { file: error.file } : {}) })
    }
    return refused('failed', `The skill folder could not be read: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (tar.length > LIBRARY_BUNDLE_MAX_BYTES) return refused('bundle_too_large', `The skill comes to more than ${LIBRARY_BUNDLE_MAX_BYTES / (1024 * 1024)} MB: nothing was sent.`)
  return { ok: true, tar }
}

/** A runner's refusal of `skills:exportBundle`: platform-api reads `data.reason` (`runnerRefusalOf`). */
function exportRefusal(reason: 'skill_not_found' | 'bundle_too_large' | 'bundle_invalid', message: string, data: Record<string, string> = {}): CodedError {
  return new CodedError('HANDLER_ERROR', `${reason}: ${message}`, { reason, ...data })
}

/** Whether `child` is `root` or inside it, both resolved through their links. */
function isInside(root: string, child: string): boolean {
  let realRoot: string
  let realChild: string
  try {
    realRoot = realpathSync(root)
    realChild = realpathSync(child)
  } catch {
    return false
  }
  const rel = relative(realRoot, realChild)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/**
 * The folders beside the workspace's own that a skill may be sent from: each project's (a repository's checkout on a
 * runner), and the folder the workspace's chats start in. A cloud workspace's chats work in that one, so a skill the
 * agent saved to "this folder" lies there; its page offers Publish.
 */
export async function skillExportFolders(workspaceRoot: string): Promise<string[]> {
  const [{ loadWorkspaceProjects }, { loadWorkspaceConfig }, { expandPath }] = await Promise.all([
    import('@nexgile/shared/projects'),
    import('@nexgile/shared/workspaces'),
    import('@nexgile/shared/utils'),
  ])
  const start = loadWorkspaceConfig(workspaceRoot)?.defaults?.workingDirectory
  return [
    ...loadWorkspaceProjects(workspaceRoot).flatMap(p => (p.config.workingDirectory ? [p.config.workingDirectory] : [])),
    ...(start ? [expandPath(start)] : []),
  ]
}

/**
 * `skills:exportBundle` on a cloud runner (SAG-03 step 4): a global, workspace or project skill as the library's tar, for
 * platform-api's `skills` service. Refuses with `skill_not_found` (no such skill, or a project folder that is neither
 * in the workspace's folder nor in one of `folders`), `bundle_too_large` (over 10 MB: nothing is sent) or
 * `bundle_invalid` (a bundle rule), before anything is sent.
 *
 * `folders` are the others it may come from (`skillExportFolders`): on a cloud runner a repository's checkout is outside
 * the workspace's own folder.
 */
export async function exportSkillBundle(workspaceRoot: string, request: SkillExportBundleRequest, folders: readonly string[] = []): Promise<SkillExportedBundle> {
  const { slug, source, workingDirectory } = (request ?? {}) as Partial<SkillExportBundleRequest>
  if (typeof slug !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(slug) || typeof source !== 'string' || !SOURCES.has(source)) {
    throw exportRefusal('skill_not_found', 'There is no such skill here.')
  }
  if (workingDirectory !== undefined) {
    const folder = typeof workingDirectory === 'string' ? resolve(workspaceRoot, workingDirectory) : null
    if (!folder || ![workspaceRoot, ...folders].some(root => isInside(root, folder))) {
      throw exportRefusal('skill_not_found', 'The project folder is not in this workspace.')
    }
  }
  if (source === 'project' && !workingDirectory) throw exportRefusal('skill_not_found', 'A project skill needs its project folder.')
  const packed = await packSkillForLibrary(workspaceRoot, { slug, source, ...(workingDirectory ? { workingDirectory: resolve(workspaceRoot, workingDirectory) } : {}) })
  if (!packed.ok) {
    if (packed.code === 'bundle_too_large') throw exportRefusal('bundle_too_large', packed.message)
    if (packed.code === 'bundle_invalid') throw exportRefusal('bundle_invalid', packed.message, { ...(packed.rule ? { rule: packed.rule } : {}), ...(packed.file ? { file: packed.file } : {}) })
    if (packed.code === 'not_found') throw exportRefusal('skill_not_found', packed.message)
    throw new CodedError('HANDLER_ERROR', packed.message)
  }
  return { name: slug, tarBase64: Buffer.from(packed.tar).toString('base64'), sha256: createHash('sha256').update(packed.tar).digest('hex') }
}

export async function publishSkillToLibrary(options: PublishSkillOptions): Promise<SkillPublishResult> {
  const { account, request } = options
  const log = (level: 'info' | 'warn', message: string) => options.log?.[level](`[skills-library] ${message}`)
  if (!request || typeof request !== 'object') return refused('failed', 'Nothing to publish.')
  const { slug, source, orgId } = request
  if (typeof slug !== 'string' || !slug || typeof source !== 'string' || !SOURCES.has(source)) return refused('not_found', 'There is no such skill here.')
  if (typeof orgId !== 'string' || !ORG_ID.test(orgId)) return refused('not_found', 'There is no such organisation.')

  const status = account.status()
  const address = status.address
  if (!address || !status.signedIn) {
    return refused('not_signed_in', status.needsSignIn ? 'Sign in to Nexgile Cloud again to publish.' : 'Sign in to Nexgile Cloud in Settings, Account, to publish.')
  }
  let profile = status.profile
  if (!profile?.organisations.some(o => o.id === orgId)) profile = (await account.getProfile(address, { fresh: true }).catch(() => null)) ?? profile
  const org = profile?.organisations.find(o => o.id === orgId)
  if (!org) return refused('not_found', 'You are not a member of that organisation.')

  // The skill as the page shows it: its folder, of the source the page names
  const packed = await packSkillForLibrary(options.workspaceRoot, { slug, source: source as SkillPublishRequest['source'], ...(request.workingDirectory ? { workingDirectory: request.workingDirectory } : {}) })
  if (!packed.ok) return packed
  const tar = packed.tar

  const { createPlatformClient, LIBRARY_BUNDLE_CONTENT_TYPE, PlatformApiError } = await import('@nexgile/platform-client')
  const client = createPlatformClient({
    baseUrl: address.replace(/\/+$/, ''),
    auth: { type: 'token', token: () => account.getSkillsToken(address) },
    ...(options.fetch ? { fetch: options.fetch } : {}),
    clientName: 'desktop-skills-publish',
  })
  try {
    const { skill: published, version } = await client.call(
      'skills.library.publish',
      { params: { orgId }, query: { source: source as SkillPublishRequest['source'] } },
      { rawBody: { contentType: LIBRARY_BUNDLE_CONTENT_TYPE, bytes: tar }, idempotencyKey: options.idempotencyKey ?? randomUUID() },
    )
    log('info', `published ${slug} to ${orgId} as version ${version.version} (${version.review})`)
    return {
      ok: true,
      orgId,
      orgName: org.name,
      skillId: published.id,
      version: version.version,
      review: version.review,
      scan: version.scan.counts,
    }
  } catch (error) {
    if (error instanceof CloudNotSignedInError) return refused('not_signed_in', error.message)
    if (error instanceof PlatformApiError) {
      log('warn', `publishing ${slug} to ${orgId}: HTTP ${error.status} ${error.code}`)
      const details = error.details as { rule?: unknown; file?: unknown } | undefined
      // The library's own words, without the route id the client puts first
      const message = error.routeId && error.message.startsWith(`${error.routeId}: `) ? error.message.slice(error.routeId.length + 2) : error.message
      switch (error.code) {
        case 'bundle_invalid':
          return refused('bundle_invalid', message, {
            ...(typeof details?.rule === 'string' ? { rule: details.rule } : {}),
            ...(typeof details?.file === 'string' ? { file: details.file } : {}),
          })
        case 'scan_blocked':
          return refused('scan_blocked', message, { findings: findingLines(error.details) })
        case 'feature_disabled':
          return refused('feature_disabled', 'Your organisation has turned the Skills Library off.')
        case 'unauthenticated':
          return refused('not_signed_in', 'Nexgile Cloud refused the sign-in. Sign in again in Settings, Account.')
        case 'forbidden':
          return refused('forbidden', message)
        case 'network':
        case 'timeout':
          return refused('unreachable', `Could not reach Nexgile Cloud at ${address}.`)
        default:
          return refused('failed', message)
      }
    }
    log('warn', `publishing ${slug} to ${orgId} failed: ${error instanceof Error ? error.message : String(error)}`)
    return refused('unreachable', `Could not reach Nexgile Cloud at ${address}.`)
  }
}
