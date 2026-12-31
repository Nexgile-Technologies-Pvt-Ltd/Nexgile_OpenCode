/**
 * The rules of the form in which an Owner or Admin enters the application with which people sign in at a Git server that is not GitHub
 * (PRQ-6), without React: each server's own words for its fields and steps, what is wrong with what is typed, and what goes out.
 *
 * An access works only with the application that asked for it. So another application, or the same one in another tenant, needs its
 * secret and unlinks everybody there, which the form says before it is sent; a new secret of the same one changes nothing for them.
 */
import type { GitSignInProblem, GitSignInServer, SaveGitSignInBody } from '@nexgile/platform-client'
import type { GuideId } from '../../guides/guides'
import type { FieldProblems } from '../components/use-checked-form'
import { hostRefusal, type HostRefusal } from './host-connection-model'

export interface SignInForm {
  clientId: string
  clientSecret: string
  /** Azure DevOps only. */
  tenant: string
}
export type SignInField = keyof SignInForm

/** Bitbucket has two products, which register an application in different ways. */
export type SignInKind = 'gitlab' | 'azure_devops' | 'bitbucket' | 'bitbucket_server'
export const kindOf = ({ provider, product }: Pick<GitSignInServer, 'provider' | 'product'>): SignInKind => (provider === 'bitbucket' && product === 'data_center' ? 'bitbucket_server' : provider)

interface KindWords {
  /** What the server calls the address that it sends people back to. */
  address: string
  clientId: string
  clientSecret: string
  steps: readonly string[]
  guide: GuideId
}

/** The names that the fields have at each server, and what to do there. */
export const SIGN_IN_WORDS: Readonly<Record<SignInKind, KindWords>> = {
  gitlab: {
    address: 'web.settings.git.signIns.address.redirectUri',
    clientId: 'web.settings.git.signIns.clientId.gitlab',
    clientSecret: 'web.settings.git.signIns.secret.plain',
    steps: ['web.settings.git.signIns.steps.gitlabOpen', 'web.settings.git.signIns.steps.gitlabFields', 'web.settings.git.signIns.steps.gitlabSave'],
    guide: 'connect-gitlab',
  },
  azure_devops: {
    address: 'web.settings.git.signIns.address.redirectUri',
    clientId: 'web.settings.git.signIns.clientId.azure',
    clientSecret: 'web.settings.git.azure.secret',
    steps: ['web.settings.git.signIns.steps.azureOpen', 'web.settings.git.signIns.steps.azurePermission', 'web.settings.git.signIns.steps.azureSecret'],
    guide: 'connect-azure-devops',
  },
  bitbucket: {
    address: 'web.settings.git.signIns.address.callbackUrl',
    clientId: 'web.settings.git.signIns.clientId.bitbucket',
    clientSecret: 'web.settings.git.signIns.secret.plain',
    steps: ['web.settings.git.signIns.steps.bitbucketOpen', 'web.settings.git.signIns.steps.bitbucketFields', 'web.settings.git.signIns.steps.bitbucketSave'],
    guide: 'connect-bitbucket',
  },
  bitbucket_server: {
    address: 'web.settings.git.signIns.address.redirectUrl',
    clientId: 'web.settings.git.signIns.clientId.bitbucketServer',
    clientSecret: 'web.settings.git.azure.secret',
    steps: ['web.settings.git.signIns.steps.bitbucketServerOpen', 'web.settings.git.signIns.steps.bitbucketServerFields', 'web.settings.git.signIns.steps.bitbucketServerSave'],
    guide: 'connect-bitbucket-server',
  },
}

const TENANT = 'web.settings.git.signIns.tenant'
/** The labels in the form's order; `tenant` only where the form has it. */
export function signInLabels(kind: SignInKind): Readonly<Record<SignInField, string>> {
  const { clientId, clientSecret } = SIGN_IN_WORDS[kind]
  return kind === 'azure_devops' ? { tenant: TENANT, clientId, clientSecret } : { clientId, clientSecret, tenant: TENANT }
}

export const signInForm = ({ app, suggestedTenant }: Pick<GitSignInServer, 'app' | 'suggestedTenant'>): SignInForm => ({ clientId: app?.clientId ?? '', clientSecret: '', tenant: app?.tenant ?? suggestedTenant ?? '' })
export const withoutSecret = (form: SignInForm): SignInForm => ({ ...form, clientSecret: '' })

const isAzure = ({ provider }: Pick<GitSignInServer, 'provider'>) => provider === 'azure_devops'

/** What is typed names another application than the one that is there. */
export function isAnotherApp(server: Pick<GitSignInServer, 'provider' | 'app'>, { clientId, tenant }: SignInForm): boolean {
  const { app } = server
  return app !== null && (clientId.trim() !== app.clientId || (isAzure(server) && tenant.trim() !== app.tenant))
}

// as the platform takes them (SaveGitSignInBody)
const PRINTABLE = /^[\x21-\x7e]+$/
const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const DOMAIN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i
const CLIENT_ID_MAX = 300
const SECRET_MAX = 1000
const TENANT_MAX = 253

export function signInProblems(server: Pick<GitSignInServer, 'provider' | 'app'>, form: SignInForm): FieldProblems<SignInField> {
  const problems: FieldProblems<SignInField> = {}
  const clientId = form.clientId.trim()
  const clientSecret = form.clientSecret.trim()
  const tenant = form.tenant.trim()
  if (isAzure(server)) {
    if (!tenant) problems.tenant = { key: 'web.settings.git.signIns.problem.tenantMissing' }
    else if (tenant.length > TENANT_MAX || !(ID.test(tenant) || DOMAIN.test(tenant))) problems.tenant = { key: 'web.settings.git.signIns.problem.tenantInvalid' }
  }
  if (!clientId) problems.clientId = { key: 'web.settings.git.signIns.problem.clientIdMissing' }
  else if (clientId.length > CLIENT_ID_MAX || !PRINTABLE.test(clientId)) problems.clientId = { key: 'web.settings.git.signIns.problem.notCopied' }
  else if (isAzure(server) && !ID.test(clientId)) problems.clientId = { key: 'web.settings.git.signIns.problem.clientIdAzure' }
  // the one that is there stays, with the application that it belongs to
  if (!clientSecret) {
    if (server.app === null) problems.clientSecret = { key: 'web.settings.git.signIns.problem.secretMissing' }
    else if (isAnotherApp(server, form)) problems.clientSecret = { key: 'web.settings.git.signIns.problem.secretOfAnother' }
  } else if (clientSecret.length > SECRET_MAX || !PRINTABLE.test(clientSecret)) problems.clientSecret = { key: 'web.settings.git.signIns.problem.notCopied' }
  return problems
}

export function signInBody(server: Pick<GitSignInServer, 'provider' | 'baseUrl'>, form: SignInForm): SaveGitSignInBody {
  const clientSecret = form.clientSecret.trim()
  return { baseUrl: server.baseUrl, clientId: form.clientId.trim(), ...(clientSecret ? { clientSecret } : {}), ...(isAzure(server) ? { tenant: form.tenant.trim() } : {}) }
}

export const SIGN_IN_PROBLEM_KEYS: Readonly<Record<GitSignInProblem, string>> = {
  app_refused: 'web.settings.git.signIns.problem.appRefused',
  unreachable: 'web.settings.git.signIns.problem.unreachable',
}

const FIELDS = new Set<string>(['clientId', 'clientSecret', 'tenant'] satisfies SignInField[])
/** The words for a refusal. A server that does not answer is no field's fault. */
export function signInRefusal(error: unknown): HostRefusal<SignInField> {
  const found = hostRefusal<SignInField>(error, SIGN_IN_PROBLEM_KEYS, path => (FIELDS.has(path) ? (path as SignInField) : null))
  // the server went, or somebody changed its application, while this was open
  if (found.gone) return { ...found, key: 'web.settings.git.signIns.problem.gone' }
  return (error as { code?: unknown } | null)?.code === 'conflict' ? { key: 'web.settings.git.signIns.problem.changed' } : found
}
