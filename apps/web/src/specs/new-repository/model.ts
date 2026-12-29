/**
 * The logic of a new repository from a template (SCP-9), apart from React so that the unit tests check it: where a new
 * repository can go, what is wrong with a name before the host is asked, what the host said, and the words for a
 * refusal (by `details.reason`, never the English message). The rules of names are the server's
 * (`repositoryNameFits`, `isRepositoryName`).
 */
import {
  isRepositoryName,
  REPOSITORY_NAME_LIMITS,
  REPOSITORY_TEMPLATE_LIMITS,
  repositoryNameFits,
  repositoryNamePatterns,
  type HostProblem,
  type RepositoryCreationCheck,
  type RepositoryOwnerChoice,
  type RepositoryTemplate,
  type RepositoryTemplateList,
} from '@nexgile/platform-client'
import { codeOf, reasonOf } from '../../shell/errors'
import { limitWords } from '../refusal-words'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export interface Words {
  key: string
  values?: Record<string, string | number>
}

/** The host as people call it. */
export const hostName = (provider: RepositoryTemplate['provider']): string => (provider === 'github' ? 'GitHub' : 'GitLab')

/** The templates the person may start from. */
export const usableTemplates = (list: RepositoryTemplateList): RepositoryTemplate[] => list.items.filter(t => t.mayUse)

/** Where a repository from this template can go: an account or group on the template's own host. */
export const ownersFor = (list: RepositoryTemplateList, template: Pick<RepositoryTemplate, 'provider' | 'host'> | null): RepositoryOwnerChoice[] =>
  template ? list.owners.filter(o => o.provider === template.provider && o.host === template.host) : []

/** Why the typed name cannot be one, or null. */
export function nameFault(name: string, rule: string | null): Words | null {
  const typed = name.trim()
  if (typed === '') return { key: 'specs.newRepository.errors.nameRequired' }
  if (typed.length > REPOSITORY_NAME_LIMITS.nameChars) return { key: 'specs.newRepository.errors.nameTooLong', values: { max: REPOSITORY_NAME_LIMITS.nameChars } }
  if (!isRepositoryName(typed)) return { key: 'specs.newRepository.errors.nameInvalid' }
  if (!repositoryNameFits(rule, typed)) return { key: 'specs.newRepository.errors.nameRule', values: { rule: rule ?? '' } }
  return null
}

/** GitLab: the group or a group in it; GitHub's account is chosen, not typed. */
export function groupFault(group: string, choice: Pick<RepositoryOwnerChoice, 'owner'>): Words | null {
  const typed = group.trim().toLowerCase()
  const top = choice.owner.toLowerCase()
  const parts = group.trim().split('/')
  if ((typed === top || typed.startsWith(`${top}/`)) && parts.every(p => /^[A-Za-z0-9_.-]+$/.test(p) && p !== '.' && p !== '..')) return null
  return { key: 'specs.newRepository.errors.group', values: { group: choice.owner } }
}

/** A name that follows the rule, to show beside it: the first choice of each brace, a word for each star. */
export function exampleName(rule: string, word: string): string | null {
  const read = repositoryNamePatterns(rule)
  if ('fault' in read) return null
  const name = read.patterns[0]!.replace(/\*+/g, word)
  return isRepositoryName(name) ? name : null
}

export const HOST_PROBLEM_KEYS: Readonly<Record<HostProblem, string>> = {
  rate_limited: 'specs.newRepository.host.busy',
  unavailable: 'specs.newRepository.host.unavailable',
  credential_invalid: 'specs.newRepository.host.credentialInvalid',
  suspended: 'specs.newRepository.host.suspended',
  connection_removed: 'specs.newRepository.host.connectionRemoved',
  not_configured: 'specs.newRepository.host.notConfigured',
}

/** What the host said about the typed name and the template: what stops the person (`stops`), and what they should know. */
export function checkWords(check: RepositoryCreationCheck, of: { fullName: string; template: Pick<RepositoryTemplate, 'fullName' | 'provider'> }): { stops: { field: 'name' | 'template'; words: Words }[]; notes: Words[] } {
  const host = hostName(of.template.provider)
  const stops: { field: 'name' | 'template'; words: Words }[] = []
  const notes: Words[] = []
  if (check.name === 'taken') stops.push({ field: 'name', words: { key: 'specs.newRepository.errors.nameTaken', values: { name: of.fullName, host } } })
  if (check.template === 'not_a_template') stops.push({ field: 'template', words: { key: 'specs.newRepository.errors.notATemplate', values: { name: of.template.fullName } } })
  if (check.person === 'may_not') stops.push({ field: 'template', words: { key: 'specs.newRepository.errors.templateNotReadable', values: { name: of.template.fullName } } })
  if (check.problem) notes.push({ key: HOST_PROBLEM_KEYS[check.problem], values: { host } })
  else {
    if (check.template === 'not_seen') notes.push({ key: 'specs.newRepository.notes.templateNotSeen', values: { name: of.template.fullName } })
    // a private repository that the connection may not see answers like none: "as far as Nexgile sees"
    if (check.name === 'not_seen' && check.fitsRule) notes.push({ key: 'specs.newRepository.notes.nameFree', values: { name: of.fullName } })
  }
  return { stops, notes }
}

const REASON_KEYS: Readonly<Record<string, string>> = {
  repository_name_rule: 'specs.newRepository.errors.nameRuleChanged',
  repository_name_taken: 'specs.newRepository.errors.nameTakenNow',
  not_a_template: 'specs.newRepository.errors.templateUnmarked',
  template_not_readable: 'specs.newRepository.errors.templateUnreadable',
  template_for_admins: 'specs.newRepository.errors.templateForAdmins',
  repository_not_there: 'specs.newRepository.errors.notThere',
  repository_elsewhere: 'specs.newRepository.errors.elsewhere',
  host_rate_limited: 'specs.newRepository.host.busy',
  host_unavailable: 'specs.newRepository.host.unavailable',
  host_credential_invalid: 'specs.newRepository.host.credentialInvalid',
  host_suspended: 'specs.newRepository.host.suspended',
  host_connection_removed: 'specs.newRepository.host.connectionRemoved',
  host_not_configured: 'specs.newRepository.host.notConfigured',
}
const NAME_REASONS = ['repository_name_rule', 'repository_name_taken']
const RETRY_REASONS = ['repository_not_there', 'host_rate_limited', 'host_unavailable']

export interface NewRepositoryProblem extends SpecsProblem {
  /** 409 `repository_not_there`: the card says what may be the matter. */
  notThere?: boolean
}

/** The words for a refused or failed call of these routes; `host` is the host's name for people. */
export function newRepositoryProblem(error: unknown, host: string): NewRepositoryProblem {
  const reason = reasonOf(error)
  if (reason && Object.hasOwn(REASON_KEYS, reason)) {
    return {
      key: REASON_KEYS[reason]!,
      values: { host },
      ...(NAME_REASONS.includes(reason) ? { field: 'name' as const } : {}),
      ...(RETRY_REASONS.includes(reason) ? { retryable: true } : {}),
      ...(reason === 'repository_not_there' ? { notThere: true } : {}),
    }
  }
  const code = codeOf(error)
  if (code === 'limit_reached') return limitWords(error) ?? { key: 'specs.newRepository.errors.tooMany', values: { max: REPOSITORY_TEMPLATE_LIMITS.openPerProject } }
  if (code === 'feature_disabled') return { key: 'specs.newRepository.errors.off' }
  return specsProblem(error)
}

/** What the address asks to fill in: `list_repository_templates` gives the agent's proposal as such an address. */
export interface Prefill {
  template: string | null
  name: string
}

export const NEW_REPOSITORY_ANCHOR = 'new-repository'

export function prefillOf(search: string, hash: string): Prefill | null {
  const params = new URLSearchParams(search)
  const template = params.get('template')
  const name = params.get('name')
  if (template === null && name === null) return hash === `#${NEW_REPOSITORY_ANCHOR}` ? { template: null, name: '' } : null
  return { template, name: (name ?? '').slice(0, REPOSITORY_NAME_LIMITS.nameChars) }
}

/** The address without what it asked to fill in, once it was used; null when there is nothing to take out. */
export function withoutPrefill(href: string): string | null {
  const url = new URL(href)
  if (!url.searchParams.has('template') && !url.searchParams.has('name')) return null
  url.searchParams.delete('template')
  url.searchParams.delete('name')
  return `${url.pathname}${url.search}`
}

/** The host's page where the protection of a branch is set. */
export function protectionUrl(repositoryUrl: string, provider: RepositoryTemplate['provider']): string {
  return provider === 'github' ? `${repositoryUrl}/settings/branches` : `${repositoryUrl}/-/settings/repository`
}
