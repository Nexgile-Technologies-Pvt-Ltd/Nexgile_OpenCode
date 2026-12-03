/**
 * What the Git settings page (WEB-07 step 5) shows and offers, apart from its components.
 *
 * - Every member sees the installations and their repositories (`repo.list`); owners and admins
 *   (`git.installation.manage`) also install on another account, remove an installation and refresh its repositories.
 * - PLT-05's install callback lands on `/o/<slug>/settings/git` with `?installed=1`, or `?error=<code>` (and
 *   `&account=` for `already_attached`): the page says so once, then takes the query out of the address.
 */
import { GIT_INSTALL_ERRORS, roleAllows, type GitInstallation, type GitInstallError, type OrgRole } from '@nexgile/platform-client'
import { reasonOf } from '../../shell/errors'
import { settingsProblem, type SettingsProblem } from '../settings-errors'

export const INSTALL_ERROR_KEYS: Readonly<Record<GitInstallError, string>> = {
  not_owner: 'cloud.github.installError.not_owner',
  already_attached: 'cloud.github.installError.already_attached',
  state_invalid: 'cloud.github.installError.state_invalid',
  github_unavailable: 'cloud.github.installError.github_unavailable',
}
export const INSTALL_ERROR_OTHER_KEY = 'cloud.github.installError.other'

/** The query parameters PLT-05's callback adds, taken out of the address once shown. */
export const INSTALL_RETURN_PARAMS = ['installed', 'error', 'account'] as const

export type InstallReturn =
  | { kind: 'installed' }
  | { kind: 'error'; key: string; account: string | null }
  | { kind: 'none' }

/** What the page says for its query string. An unknown error code is never shown as it came. */
export function installReturnOf(search: string): InstallReturn {
  const params = new URLSearchParams(search)
  const error = params.get('error')
  if (error !== null) {
    const known = (GIT_INSTALL_ERRORS as readonly string[]).includes(error)
    const account = known && error === 'already_attached' ? params.get('account')?.slice(0, 255) || null : null
    return { kind: 'error', key: known ? INSTALL_ERROR_KEYS[error as GitInstallError] : INSTALL_ERROR_OTHER_KEY, account }
  }
  if (params.get('installed') === '1') return { kind: 'installed' }
  return { kind: 'none' }
}

/** The address without PLT-05's callback parameters (other parameters and the fragment stay), or null if it has none. */
export function withoutInstallReturn(href: string): string | null {
  const url = new URL(href)
  if (!INSTALL_RETURN_PARAMS.some(name => url.searchParams.has(name))) return null
  for (const name of INSTALL_RETURN_PARAMS) url.searchParams.delete(name)
  return `${url.pathname}${url.search}${url.hash}`
}

export interface GitControls {
  /** Install on another account, Remove, Refresh list. */
  canManage: boolean
}

export function gitControls(role: OrgRole): GitControls {
  return { canManage: roleAllows(role, 'git.installation.manage') }
}

/** The words for an installation's account type and host. */
export function installationTypeKey(inst: Pick<GitInstallation, 'provider' | 'accountType'>): string {
  if (inst.provider === 'gitlab') return 'web.settings.git.type.gitlab'
  if (inst.provider === 'generic') return 'web.settings.git.type.generic'
  return inst.accountType.toLowerCase() === 'organization' ? 'web.settings.git.type.githubOrganization' : 'web.settings.git.type.githubUser'
}

/** The words for "all or selected repositories", or null when the host has no such choice. */
export function selectionKey(selection: GitInstallation['repositorySelection']): string | null {
  if (selection === 'all') return 'web.settings.git.selection.all'
  if (selection === 'selected') return 'web.settings.git.selection.selected'
  return null
}

/**
 * Where an owner of the GitHub account sees the App's installation, to unsuspend it: GitHub's installation settings
 * of the account, on the host its repositories are on (the web app is not told GitHub's address any other way). Null
 * without a repository to read the host from, or for a host that is not GitHub.
 */
export function suspendedFixUrl(inst: Pick<GitInstallation, 'provider' | 'accountType' | 'accountLogin'>, repositoryHtmlUrl: string | undefined): string | null {
  if (inst.provider !== 'github' || !repositoryHtmlUrl) return null
  let origin: string
  try {
    const url = new URL(repositoryHtmlUrl)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    origin = url.origin
  } catch {
    return null
  }
  return inst.accountType.toLowerCase() === 'organization'
    ? `${origin}/organizations/${encodeURIComponent(inst.accountLogin)}/settings/installations`
    : `${origin}/settings/installations`
}

/** The removal's answer link: only an http(s) address is shown as a link. */
export function safeExternalUrl(value: string): string | null {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null
  } catch {
    return null
  }
}

/** PLT-05's refusals, worded; anything else as on every settings page. */
export function gitProblem(error: unknown): SettingsProblem {
  const found = settingsProblem(error)
  if (found.key === 'web.settings.general.confirmMismatch') return { key: 'web.settings.git.confirmMismatch' }
  if (reasonOf(error) === 'installation_suspended') return { key: 'web.settings.git.suspendedRefused' }
  return found
}
