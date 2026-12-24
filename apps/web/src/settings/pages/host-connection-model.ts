/**
 * What the Git settings page's connections to Azure DevOps (RPO-3), Bitbucket (RPO-4), GitLab and other Git servers (PLT-06) have in common, without React:
 * the words for a refusal, under the field it is about, and what a connection's card says first.
 */
import type { GitConnection } from '@nexgile/platform-client'
import { codeOf } from '../../shell/errors'
import type { FieldProblems } from '../components/use-checked-form'
import type { SettingsProblem } from '../settings-errors'
import { gitProblem } from './git-model'

export interface HostRefusal<K extends string> extends SettingsProblem {
  fieldProblems?: FieldProblems<K>
}

/** The words for a reason of the server's (`AZURE_DEVOPS_PROBLEMS`, `BITBUCKET_PROBLEMS`, `GIT_HOST_PROBLEMS`); an unknown one is worded in general. */
export const problemKeyOf = (words: Readonly<Record<string, string>>, reason: string | null): string => (reason && Object.hasOwn(words, reason) ? words[reason]! : 'web.settings.connections.problem.other')

/** Nothing the person typed is wrong: a word about it does not belong under a field. */
const NOT_THE_FORM = new Set(['too_many_requests', 'unreachable'])

/** The words for a refused connection or credential; `fieldOf` names the form's field for a path of a 400. */
export function hostRefusal<K extends string>(error: unknown, words: Readonly<Record<string, string>>, fieldOf: (path: string) => K | null): HostRefusal<K> {
  const details = (error as { details?: unknown } | null)?.details
  if (codeOf(error) === 'validation_failed' && Array.isArray(details)) {
    const fieldProblems: FieldProblems<K> = {}
    for (const issue of details as Array<{ path?: unknown; reason?: unknown; url?: unknown }>) {
      const reason = typeof issue?.reason === 'string' ? issue.reason : null
      if (reason && NOT_THE_FORM.has(reason)) return { key: problemKeyOf(words, reason) }
      const field = typeof issue?.path === 'string' ? fieldOf(issue.path.replace(/^body\./, '')) : null
      // of several repositories, the refused one
      if (field) fieldProblems[field] ??= { key: reason ? problemKeyOf(words, reason) : 'web.settings.connections.form.refused', ...(typeof issue.url === 'string' ? { values: { url: issue.url } } : {}) }
    }
    if (Object.keys(fieldProblems).length > 0) return { key: 'web.settings.invalid', fieldProblems }
  }
  return gitProblem(error)
}

/** Words that send people to a relay, and those for an organisation where it is not turned on: there no button of the page leads to one. */
const WITHOUT_RELAY: Readonly<Record<string, string>> = {
  'web.settings.git.host.problem.addressPrivate': 'web.settings.git.host.problem.addressPrivateNoRelay',
  'web.settings.git.bitbucket.problem.serverUnreachable': 'web.settings.git.bitbucket.problem.serverUnreachableNoRelay',
}
const withoutRelay = (key: string): string => (Object.hasOwn(WITHOUT_RELAY, key) ? WITHOUT_RELAY[key]! : key)

/** The refusal with advice that the page can keep: `offered` says whether it has **Connect through a relay**. */
export function relayAdvice<K extends string>(refusal: HostRefusal<K>, offered: boolean): HostRefusal<K> {
  if (offered) return refusal
  const { fieldProblems } = refusal
  if (!fieldProblems) return { ...refusal, key: withoutRelay(refusal.key) }
  const entries = Object.entries(fieldProblems) as Array<[K, NonNullable<FieldProblems<K>[K]>]>
  return { ...refusal, key: withoutRelay(refusal.key), fieldProblems: Object.fromEntries(entries.map(([field, problem]) => [field, { ...problem, key: withoutRelay(problem.key) }])) as FieldProblems<K> }
}

/** Its credential ends within this time: the card says so (the notices come 14 and 3 days before). */
const ENDS_SOON_MS = 14 * 24 * 3_600_000

export type ConnectionState = 'ok' | 'ends_soon' | 'expired' | 'refused' | 'unreachable'

/** What the card says first of a connection. A credential whose end has come counts as ended before the next daily check. */
export function connectionState(connection: Pick<GitConnection, 'credentialState' | 'tokenExpiresAt' | 'lastError'>, now: number): ConnectionState {
  const left = connection.tokenExpiresAt === null ? null : Date.parse(connection.tokenExpiresAt) - now
  if (connection.credentialState === 'expired' || (left !== null && left <= 0)) return 'expired'
  if (connection.credentialState !== 'valid') return 'refused'
  if (connection.lastError) return 'unreachable'
  return left !== null && left <= ENDS_SOON_MS ? 'ends_soon' : 'ok'
}
