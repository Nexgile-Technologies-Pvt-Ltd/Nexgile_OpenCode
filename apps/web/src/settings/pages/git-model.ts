/**
 * What the Git settings page (WEB-07 step 5) shows and offers, apart from its components.
 *
 * - Every member sees the installations and their repositories (`repo.list`); owners and admins
 *   (`git.installation.manage`) also install on another account, remove an installation and refresh its repositories.
 * - PLT-05's install callback lands on `/o/<slug>/settings/git` with `?installed=1`, or `?error=<code>` (and
 *   `&account=` for `already_attached`): the page says so once, then takes the query out of the address.
 */
import { GIT_INSTALL_ERRORS, memberAllows, type GitConnection, type GitInstallation, type GitInstallError, type MemberStanding } from '@nexgile/platform-client'
import { reasonOf } from '../../shell/errors'
import { settingsProblem, type SettingsProblem } from '../settings-errors'

export const INSTALL_ERROR_KEYS: Readonly<Record<GitInstallError, string>> = {
  cancelled: 'cloud.github.installError.cancelled',
  approval_requested: 'cloud.github.installError.approval_requested',
  not_owner: 'cloud.github.installError.not_owner',
  personal_not_installed: 'cloud.github.installError.personal_not_installed',
  already_attached: 'cloud.github.installError.already_attached',
  state_invalid: 'cloud.github.installError.state_invalid',
  github_unavailable: 'cloud.github.installError.github_unavailable',
}
export const INSTALL_ERROR_OTHER_KEY = 'cloud.github.installError.other'

/** The query parameters PLT-05's callback adds, taken out of the address once shown. */
export const INSTALL_RETURN_PARAMS = ['installed', 'error', 'account'] as const

export type InstallReturn =
  | { kind: 'installed'; account: string | null }
  | { kind: 'error'; key: string; account: string | null }
  /** Nothing went wrong: the owners of the GitHub account have to approve the App first. */
  | { kind: 'waiting'; key: string }
  | { kind: 'none' }

/** What the page says for its query string. An unknown error code is never shown as it came. */
export function installReturnOf(search: string): InstallReturn {
  const params = new URLSearchParams(search)
  const error = params.get('error')
  if (error !== null) {
    if (error === 'approval_requested') return { kind: 'waiting', key: INSTALL_ERROR_KEYS[error] }
    const known = (GIT_INSTALL_ERRORS as readonly string[]).includes(error)
    const account = known && error === 'already_attached' ? params.get('account')?.slice(0, 255) || null : null
    return { kind: 'error', key: known ? INSTALL_ERROR_KEYS[error as GitInstallError] : INSTALL_ERROR_OTHER_KEY, account }
  }
  if (params.get('installed') === '1') return { kind: 'installed', account: params.get('account')?.slice(0, 255) || null }
  return { kind: 'none' }
}

/** The address without PLT-05's callback parameters (other parameters and the fragment stay), or null if it has none. */
export function withoutInstallReturn(href: string): string | null {
  const url = new URL(href)
  if (!INSTALL_RETURN_PARAMS.some(name => url.searchParams.has(name))) return null
  for (const name of INSTALL_RETURN_PARAMS) url.searchParams.delete(name)
  return `${url.pathname}${url.search}${url.hash}`
}

/** How long the first reading of a new connection's repositories may take before an empty list means that there are none. */
export const FIRST_READING_MS = 2 * 60_000

/**
 * Whether the repositories of a connection are still being read: PLT-05 reads them in the background after the App was
 * installed or a host connected, so the list is empty at first, which is not the same as "no repositories". The repositories
 * of another Git server are read while it is connected: its list is empty when the last one was taken out.
 */
export function firstReading(connection: Pick<GitInstallation, 'createdAt' | 'provider'>, repositories: number, now: number): boolean {
  return repositories === 0 && connection.provider !== 'generic' && now - Date.parse(connection.createdAt) < FIRST_READING_MS
}

export interface GitControls {
  /** Install on another account, Remove, Refresh list. */
  canManage: boolean
}

export function gitControls(who: MemberStanding): GitControls {
  return { canManage: memberAllows(who, 'git.installation.manage') }
}

/** How much of Bitbucket a connection has. */
const BITBUCKET_TYPE_KEYS: Readonly<Record<string, string | undefined>> = {
  project: 'web.settings.git.type.bitbucketProject',
  repository: 'web.settings.git.type.bitbucketRepository',
  server: 'web.settings.git.type.bitbucketServer',
}

/** The words for an installation's account type and host. */
export function installationTypeKey(inst: Pick<GitInstallation, 'provider' | 'accountType'>): string {
  if (inst.provider === 'gitlab') return 'web.settings.git.type.gitlab'
  if (inst.provider === 'azure_devops') return 'web.settings.git.type.azureDevOps'
  if (inst.provider === 'bitbucket') return BITBUCKET_TYPE_KEYS[inst.accountType] ?? 'web.settings.git.type.bitbucketWorkspace'
  if (inst.provider === 'generic') return 'web.settings.git.type.generic'
  return inst.accountType.toLowerCase() === 'organization' ? 'web.settings.git.type.githubOrganization' : 'web.settings.git.type.githubUser'
}

/**
 * What a connection is called where its card does not stand beside it, such as in the question before it is removed. A
 * company has the same name at each of its hosts, so of two with one name each says where it is: "contoso (Azure DevOps organisation)".
 */
export function connectionName(inst: Pick<GitInstallation, 'id' | 'provider' | 'accountType' | 'accountLogin'>, all: ReadonlyArray<Pick<GitInstallation, 'id' | 'accountLogin'>>, t: (key: string, values?: Record<string, unknown>) => string): string {
  const namesake = all.some(other => other.id !== inst.id && other.accountLogin.toLowerCase() === inst.accountLogin.toLowerCase())
  return namesake ? t('web.settings.git.accountAt', { account: inst.accountLogin, host: t(installationTypeKey(inst)) }) : inst.accountLogin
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

/** What a person still does at the host after a connection was removed here: the words of the answer's link. */
export function removedLinkKey(inst: Pick<GitInstallation, 'provider' | 'connection'>): string {
  if (inst.provider === 'github') return 'web.settings.git.uninstallLink'
  // the page of the organisation's users: a service principal is one of them
  if (inst.provider === 'azure_devops' && inst.connection?.signIn !== 'token') return 'web.settings.git.azure.removeUserLink'
  return 'web.settings.git.revokeTokenLink'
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

// ── what a connection can do (GitLab: RPO-2.1, Azure DevOps: RPO-3.3, Bitbucket: RPO-4) ───

/** What a connection's row says of one thing Nexgile does: it works, or what it needs. */
export interface ConnectionFunction {
  /** The words of the thing. */
  key: string
  /** `later`: it works without the webhook, but not at once (RPO-2.2). */
  state: 'works' | 'later' | 'scope' | 'webhook' | 'both' | 'token'
  /** GitLab: the scope a new token must have, for `scope` and `both`. Of the other hosts these two mean the right to push. */
  scope?: string
  /** The words of what it needs, where those of its state name something else. */
  needs?: string
}

/** What the webhook is for one thing: it needs it, or is only faster with it (every 15 minutes without it, or every hour). */
export type WebhookUse = 'needed' | 'faster' | 'hourly'

/** The state of a thing that the token allows: `later` without a webhook that would make it faster, in its own words when that is an hour. */
export function hookState(use: WebhookUse | undefined, hasWebhook: boolean, hourly = 'web.settings.git.functions.worksHourly'): Pick<ConnectionFunction, 'state' | 'needs'> {
  if (hasWebhook || !use) return { state: 'works' }
  return use === 'needed' ? { state: 'webhook' } : use === 'hourly' ? { state: 'later', needs: hourly } : { state: 'later' }
}

/** PRQ-8: the jobs of a failed check and their logs, which need a right of their own at Azure DevOps and Bitbucket. */
const CHECKS = 'web.settings.git.functions.checks'

/** Each thing with the scopes of which its token needs one (the first is the one to ask for), and whether it needs the webhook or is only faster with it. */
const GITLAB_FUNCTIONS: ReadonlyArray<{ key: string; scopes: readonly string[]; webhook?: WebhookUse }> = [
  { key: 'web.settings.git.functions.clone', scopes: ['read_repository'] },
  { key: 'web.settings.git.functions.push', scopes: ['write_repository'] },
  { key: 'web.settings.git.functions.code', scopes: ['read_api', 'api'] },
  { key: 'web.settings.git.functions.pushes', scopes: ['read_api', 'api'], webhook: 'faster' },
  { key: 'web.settings.git.functions.follow', scopes: ['read_api', 'api'], webhook: 'hourly' },
  { key: CHECKS, scopes: ['read_api', 'api'] },
  { key: 'web.settings.git.functions.export', scopes: ['api'] },
  { key: 'web.settings.git.functions.drift', scopes: ['api'], webhook: 'needed' },
]

/** What works with a GitLab connection's token and webhook, and what each other thing needs. */
export function gitlabFunctions(connection: Pick<GitConnection, 'scopes' | 'webhook' | 'credentialState'>): ConnectionFunction[] {
  return GITLAB_FUNCTIONS.map(({ key, scopes, webhook }) => {
    if (connection.credentialState !== 'valid') return { key, state: 'token' }
    const scope = scopes.some(s => connection.scopes.includes(s)) ? null : scopes[0]!
    if (scope) return { key, state: webhook === 'needed' && !connection.webhook ? 'both' : 'scope', scope }
    return { key, ...hookState(webhook, connection.webhook) }
  })
}

/**
 * PRQ-3: the automatic review with this connection, where it is switched on: its comments and its check. Without a webhook Nexgile looks for new commits
 * every five minutes. A token of Bitbucket that may read pull requests may comment too; at Azure DevOps this is a right of its own, which nobody tells us.
 */
export function reviewFunction(provider: string, connection: Pick<GitConnection, 'host' | 'scopes' | 'canPush' | 'webhook' | 'credentialState' | 'relay'>): ConnectionFunction {
  const key = provider === 'gitlab' ? 'web.settings.git.review.functionMergeRequests' : 'web.settings.git.review.function'
  const { relay, scopes } = connection
  if (relay ? relay.problem : connection.credentialState !== 'valid') return { key, state: 'token' }
  if (relay && !connection.canPush) return { key, state: 'scope' }
  if (!relay && provider === 'gitlab' && !scopes.includes('api')) return { key, state: 'scope', scope: 'api' }
  if (!relay && provider === 'bitbucket' && connection.host === 'bitbucket.org' && scopes.length > 0 && !scopes.includes('pullrequest')) return { key, state: 'scope', needs: 'web.settings.git.bitbucket.functions.needsRequests' }
  const isTold = relay ? relay.webhooks === true : connection.webhook
  if (provider === 'azure_devops') return { key, state: isTold ? 'works' : 'later', needs: isTold ? 'web.settings.git.review.worksAzure' : 'web.settings.git.review.worksAzureLater' }
  return isTold ? { key, state: 'works' } : { key, state: 'later', needs: 'web.settings.git.review.worksLater' }
}

/** DOR-9: commands in comments with this connection. They need what the comments of the review need, and the webhook: nobody looks for a command by itself. */
export function commandFunction(provider: string, connection: Parameters<typeof reviewFunction>[1]): ConnectionFunction {
  const key = provider === 'gitlab' ? 'web.settings.git.commands.functionMergeRequests' : 'web.settings.git.commands.function'
  const { state, scope, needs } = reviewFunction(provider, connection)
  if (state === 'token' || state === 'scope') return { key, state, ...(scope ? { scope } : {}), ...(needs ? { needs } : {}) }
  if (!(connection.relay ? connection.relay.webhooks === true : connection.webhook)) return { key, state: 'webhook' }
  return provider === 'azure_devops' ? { key, state: 'works', needs: 'web.settings.git.review.worksAzure' } : { key, state: 'works' }
}

/**
 * Whether the right to push is the person's, and their personal token needs a scope besides, which Azure DevOps tells nobody:
 * the first push would say it.
 */
export const pushesByScope = (connection: Pick<GitConnection, 'canPush'> & Partial<Pick<GitConnection, 'signIn'>>): boolean => connection.canPush && connection.signIn === 'token'

/** RPO-3.3: the same of an Azure DevOps connection, which has rights instead of scopes: whether it may push, and the service hooks. */
const AZURE_FUNCTIONS: ReadonlyArray<{ key: string; push?: true; webhook?: WebhookUse }> = [
  { key: 'web.settings.git.functions.clone' },
  { key: 'web.settings.git.azure.functions.push', push: true },
  { key: 'web.settings.git.functions.code' },
  { key: 'web.settings.git.functions.pushes', webhook: 'faster' },
  { key: 'web.settings.git.azure.functions.follow', webhook: 'hourly' },
  { key: CHECKS },
  { key: 'web.settings.git.azure.functions.export', push: true },
  { key: 'web.settings.git.azure.functions.drift', push: true, webhook: 'needed' },
]

/** `scopes` holds what the last check found out: it names Code always, and Build when builds can be read. A connection checked before that has none. */
export function azureFunctions(connection: Pick<GitConnection, 'canPush' | 'webhook' | 'credentialState'> & Partial<Pick<GitConnection, 'signIn' | 'scopes'>>): ConnectionFunction[] {
  return AZURE_FUNCTIONS.map(({ key, push, webhook }) => {
    if (connection.credentialState !== 'valid') return { key, state: 'token' }
    if (key === CHECKS && !connection.scopes?.includes('build:read')) {
      const isToken = connection.signIn === 'token'
      return connection.scopes?.length
        ? { key, state: 'scope', needs: isToken ? 'web.settings.git.azure.functions.needsBuildScope' : 'web.settings.git.azure.functions.needsBuild' }
        : { key, state: 'works', needs: isToken ? 'web.settings.git.azure.functions.worksWithBuildScope' : 'web.settings.git.azure.functions.worksWithBuild' }
    }
    if (push && !connection.canPush) return { key, state: webhook === 'needed' && !connection.webhook ? 'both' : 'scope' }
    const hook = hookState(webhook, connection.webhook, 'web.settings.git.azure.functions.worksHourly')
    if (hook.state === 'works' && push && pushesByScope(connection)) return { key, state: 'works', needs: 'web.settings.git.azure.functions.worksWithScope' }
    return { key, ...hook }
  })
}

/**
 * RPO-4: the same of a Bitbucket connection, by the permissions of its token. `requests`: writing needs two permissions, because
 * Nexgile pushes a branch and opens a pull request; a drift check only reads pull requests, for which Bitbucket lets it write
 * its status and its comment too. `follow`: work items only read them, which a token of a server may with its one permission. `scopes` is empty when Bitbucket does not tell them: the token is taken to have what it needs.
 * A token of a Data Center server has one permission for its repositories and their pull requests, and writes about them only
 * with the one to write.
 */
const BITBUCKET_FUNCTIONS: ReadonlyArray<{ key: string; requests?: 'follow' | 'read' | 'write'; pipelines?: true; webhook?: WebhookUse }> = [
  { key: 'web.settings.git.functions.clone' },
  { key: 'web.settings.git.azure.functions.push', requests: 'write' },
  { key: 'web.settings.git.functions.code' },
  { key: 'web.settings.git.functions.pushes', webhook: 'faster' },
  { key: 'web.settings.git.azure.functions.follow', requests: 'follow', webhook: 'hourly' },
  { key: CHECKS, pipelines: true },
  { key: 'web.settings.git.azure.functions.export', requests: 'write' },
  { key: 'web.settings.git.azure.functions.drift', requests: 'read', webhook: 'needed' },
]

export function bitbucketFunctions(connection: Pick<GitConnection, 'host' | 'canPush' | 'scopes' | 'webhook' | 'credentialState'>): ConnectionFunction[] {
  const server = connection.host !== 'bitbucket.org'
  const may = (scope: string) => connection.scopes.length === 0 || connection.scopes.includes(scope)
  const has = server ? { follow: true, read: connection.canPush, write: connection.canPush } : { follow: may('pullrequest'), read: may('pullrequest'), write: connection.canPush && may('pullrequest:write') }
  // the builds of a server run in another program, which a pull request links to
  return BITBUCKET_FUNCTIONS.filter(({ pipelines }) => !pipelines || !server).map(({ key, requests, pipelines, webhook }) => {
    if (connection.credentialState !== 'valid') return { key, state: 'token' }
    if (pipelines && !may('pipeline')) return { key, state: 'scope', needs: 'web.settings.git.bitbucket.functions.needsPipelines' }
    const hook = webhook === 'needed' && !connection.webhook
    if (requests && !has[requests]) {
      if (server) return hook ? { key, state: 'both', needs: 'web.settings.git.bitbucket.functions.needsServerWriteAndWebhook' } : { key, state: 'scope', needs: 'web.settings.git.bitbucket.functions.needsServerWrite' }
      if (requests === 'write') return { key, state: 'scope' }
      return hook ? { key, state: 'both', needs: 'web.settings.git.bitbucket.functions.needsRequestsAndWebhook' } : { key, state: 'scope', needs: 'web.settings.git.bitbucket.functions.needsRequests' }
    }
    return { key, ...hookState(webhook, connection.webhook) }
  })
}
