/** NXT-1: the form for a person's own account in a connected system. No React. */
import { OUTSIDE_ACTION_RIGHTS, type KnowledgeConnectionKind, type OutsideActionAccount, type OutsideActionAccountBody } from '@nexgile/platform-client'
import { codeOf, reasonOf } from '../../shell/errors'
import type { FieldProblems } from '../../settings/components/use-checked-form'
import { connectionProblem, endsProblem, secretProblem } from '../../settings/pages/connection-model'
import { expiresAtOf } from '../../settings/pages/secret-rules'
import type { SettingsProblem } from '../../settings/settings-errors'

export interface AccountForm {
  email: string
  token: string
  ends: string
}
export type AccountField = keyof AccountForm
export const emptyAccount = (): AccountForm => ({ email: '', token: '', ends: '' })
export const withoutToken = (form: AccountForm): AccountForm => ({ ...form, token: '' })

/** Atlassian's cloud takes a token together with the address that somebody signs in there with. */
export const takesEmail = (kind: KnowledgeConnectionKind): boolean => kind === 'jira_cloud' || kind === 'confluence_cloud'
/** The rights that the token needs, as the other system calls them. */
export const rightsOf = (kind: KnowledgeConnectionKind): readonly string[] => (OUTSIDE_ACTION_RIGHTS as Partial<Record<KnowledgeConnectionKind, readonly string[]>>)[kind] ?? []

const EMAIL = /^[^\s@]+@[^\s@]+$/
export function accountProblems(form: AccountForm, kind: KnowledgeConnectionKind, now: Date): FieldProblems<AccountField> {
  const token = secretProblem(form.token, 'specs.outsideActions.account.tokenMissing')
  const ends = endsProblem(form.ends, now)
  return {
    ...(takesEmail(kind) && !EMAIL.test(form.email.trim()) ? { email: { key: 'specs.outsideActions.account.emailMissing' } } : {}),
    ...(token ? { token } : {}),
    ...(ends ? { ends } : {}),
  }
}

export const accountBody = (form: AccountForm, kind: KnowledgeConnectionKind): OutsideActionAccountBody => ({
  credential: { token: form.token.trim(), ...(takesEmail(kind) ? { email: form.email.trim() } : {}) },
  expiresAt: expiresAtOf(form.ends),
})

export interface AccountProblem extends SettingsProblem {
  fieldProblems?: FieldProblems<AccountField>
}
/** The words of the connections for what the other system says of a token, under the field that it is about. */
export function accountProblem(error: unknown, kind: KnowledgeConnectionKind): AccountProblem {
  if (codeOf(error) === 'conflict' && reasonOf(error) === 'not_yours') return { key: 'web.settings.invalid', fieldProblems: { token: { key: 'specs.outsideActions.refused.notYours' } } }
  if (codeOf(error) === 'conflict' && reasonOf(error) === 'connection_paused') return { key: 'specs.outsideActions.reason.connectionPausedAccount' }
  const { fieldProblems, ...found } = connectionProblem(error, { kind, proof: 'token', places: '', reach: 'internet' })
  if (!fieldProblems) return found
  return { ...found, fieldProblems: { ...(fieldProblems.token ? { token: fieldProblems.token } : {}), ...(fieldProblems.ends ? { ends: fieldProblems.ends } : {}) } }
}

/** What stands beside a system in the list of accounts. */
const STATE_KEYS: Readonly<Record<OutsideActionAccount['state'], string>> = { needed: 'specs.outsideActions.account.needed', valid: 'specs.outsideActions.account.valid', ended: 'specs.outsideActions.account.ended' }
export const accountStateKey = (a: Pick<OutsideActionAccount, 'state'>): string => STATE_KEYS[a.state]
