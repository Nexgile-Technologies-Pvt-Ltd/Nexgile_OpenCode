/**
 * Install for me on the desktop (SAG-03 step 7): Settings, Skills, Organisation skills lists the active skills of each
 * Skills Library entry's organisation (`skills:libraryCatalog`, `skills.library.list` with `state=active`), and installs
 * or uninstalls one for the person's own desktop apps (`skills:libraryInstallForMe`, `skills.library.meInstall` and
 * `meUninstall`), with the cloud account's `/api` token (`skills:read`, `skills:write`). After a change the library
 * entries sync at once, so the skill loads (or stops loading) without waiting for the six-hourly sync.
 *
 * Only an organisation of the signed-in account's profile is asked; the desktop never imports `apps/platform-api`.
 * Logs (`[skills-library]`) name organisation and skill ids and HTTP statuses, never a token.
 */
import type { LibraryCatalogResult, LibraryCatalogSkill, LibraryInstallErrorCode, LibraryInstallForMeResult } from '@nexgile/shared/skills/library-install-types'
import { CloudNotSignedInError, type NexgileCloudAccount } from './cloud-account'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type LibraryInstallAccount = Pick<NexgileCloudAccount, 'status' | 'getProfile' | 'getSkillsToken'>

export interface LibraryInstallOptions {
  account: LibraryInstallAccount
  fetch?: typeof fetch
  log?: { info(message: string): void; warn(message: string): void }
  /** Runs after an install or uninstall (the desktop: a sync of the library entries). */
  afterChange?: () => Promise<void>
}

type Refusal = { ok: false; code: LibraryInstallErrorCode }

/** The account's address once it is signed in and `orgId` is one of its organisations, else the refusal. */
async function signedInTo(account: LibraryInstallAccount, orgId: string): Promise<{ address: string } | Refusal> {
  if (typeof orgId !== 'string' || !UUID.test(orgId)) return { ok: false, code: 'not_found' }
  const status = account.status()
  const address = status.address
  if (!address || !status.signedIn) return { ok: false, code: 'not_signed_in' }
  let profile = status.profile
  if (!profile?.organisations.some(o => o.id === orgId)) profile = (await account.getProfile(address, { fresh: true }).catch(() => null)) ?? profile
  if (!profile?.organisations.some(o => o.id === orgId)) return { ok: false, code: 'not_found' }
  return { address }
}

async function clientFor(account: LibraryInstallAccount, address: string, fetchFn: typeof fetch | undefined) {
  const { createPlatformClient } = await import('@nexgile/platform-client')
  return createPlatformClient({
    baseUrl: address.replace(/\/+$/, ''),
    auth: { type: 'token', token: () => account.getSkillsToken(address) },
    ...(fetchFn ? { fetch: fetchFn } : {}),
    clientName: 'desktop-skills-library',
  })
}

/** A failed call as Settings words it. */
async function refusalOf(error: unknown): Promise<Refusal> {
  if (error instanceof CloudNotSignedInError) return { ok: false, code: 'not_signed_in' }
  const { PlatformApiError } = await import('@nexgile/platform-client')
  if (!(error instanceof PlatformApiError)) return { ok: false, code: 'unreachable' }
  switch (error.code) {
    case 'unauthenticated':
      return { ok: false, code: 'not_signed_in' }
    case 'forbidden':
      return { ok: false, code: 'forbidden' }
    case 'not_found':
      return { ok: false, code: 'not_found' }
    case 'feature_disabled':
      return { ok: false, code: 'feature_disabled' }
    case 'conflict':
      return { ok: false, code: (error.details as { reason?: unknown } | undefined)?.reason === 'skill_deprecated' ? 'deprecated' : 'failed' }
    case 'network':
    case 'timeout':
    case 'unavailable':
      return { ok: false, code: 'unreachable' }
    default:
      return { ok: false, code: 'failed' }
  }
}

const statusOf = (error: unknown) => (error as { status?: unknown })?.status ?? 'none'
const codeOf = (error: unknown) => (error as { code?: unknown })?.code ?? (error instanceof Error ? error.name : 'error')

/** The organisation's active skills, sorted by name, with whether each is installed for the person. */
export async function libraryCatalog(options: LibraryInstallOptions, orgId: string): Promise<LibraryCatalogResult> {
  const target = await signedInTo(options.account, orgId)
  if ('ok' in target) return target
  try {
    const client = await clientFor(options.account, target.address, options.fetch)
    const { skills } = await client.call('skills.library.list', { params: { orgId }, query: { state: 'active' } })
    const list: LibraryCatalogSkill[] = skills
      .map(s => ({ id: s.id, name: s.name, description: s.description, approvedVersion: s.approvedVersion, forEveryone: s.forEveryone, installedForMe: s.installedForMe }))
      .sort((a, b) => a.name.localeCompare(b.name))
    return { ok: true, orgId, skills: list }
  } catch (error) {
    options.log?.warn(`[skills-library] the library of ${orgId} could not be listed: HTTP ${String(statusOf(error))} ${String(codeOf(error))}`)
    return refusalOf(error)
  }
}

/** Installs or uninstalls a skill for the person's own desktop apps, then syncs (`afterChange`). */
export async function setLibraryInstallForMe(options: LibraryInstallOptions, orgId: string, skillId: string, installed: boolean): Promise<LibraryInstallForMeResult> {
  if (typeof skillId !== 'string' || !UUID.test(skillId)) return { ok: false, code: 'not_found' }
  const target = await signedInTo(options.account, orgId)
  if ('ok' in target) return target
  try {
    const client = await clientFor(options.account, target.address, options.fetch)
    if (installed) await client.call('skills.library.meInstall', { params: { orgId, skillId } })
    else await client.call('skills.library.meUninstall', { params: { orgId, skillId } })
  } catch (error) {
    options.log?.warn(`[skills-library] ${installed ? 'install' : 'uninstall'} of ${skillId} in ${orgId}: HTTP ${String(statusOf(error))} ${String(codeOf(error))}`)
    return refusalOf(error)
  }
  options.log?.info(`[skills-library] ${installed ? 'installed' : 'uninstalled'} ${skillId} for this person in ${orgId}`)
  await options.afterChange?.().catch(error => options.log?.warn(`[skills-library] sync after the change failed: ${error instanceof Error ? error.message : String(error)}`))
  return { ok: true, installed }
}
