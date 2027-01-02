/**
 * The rules of the Secrets page and of a workspace's Secrets tab (WEB-07 step 6), checked before any request. They
 * are PLT-09 step 4's, imported from `@nexgile/platform-client` (`secretNameProblem`, `utf8Length`, the limits), and
 * the server checks them again:
 *
 * - An `env` name matches `^[A-Z_][A-Z0-9_]{0,127}$`; the Name field upper-cases what the person types.
 * - Names the platform sets for runners are refused (`NEXGILE_*`, `GH_*`, `GITHUB_*`, `GIT_*`, `BUN_*`, `LD_*`,
 *   `PATH`, `HOME`, `NODE_OPTIONS`).
 * - The value is not empty and at most 64 KiB counted in UTF-8 bytes, so text with non-ASCII characters cannot pass
 *   here and fail on the server.
 * - Expires is a day after today; the secret stops reaching workspaces at the start of that day, in the person's
 *   time zone.
 * - A name an AI connection sets (`ANTHROPIC_API_KEY`, …; the list RUN-04's runner skips, from
 *   `@nexgile/shared/agent/connection-env-keys`) is allowed but ignored, so the Name field warns.
 *
 * `secretsProblem` words PLT-09's refusals: 412 `precondition_failed` (Add found the name taken), 402
 * `quota_exceeded` (`secrets_per_org` 500, `secrets_per_workspace` 200), a 404 on a workspace's tab (the workspace was
 * deleted), and the fields of a 400 `validation_failed`.
 */
import {
  ENV_SECRET_NAME,
  OTHER_SECRET_NAME,
  SECRET_VALUE_MAX_BYTES,
  SECRETS_PER_ORG,
  SECRETS_PER_WORKSPACE,
  secretNameProblem,
  utf8Length,
  type SecretKind,
  type SecretMeta,
} from '@nexgile/platform-client'
import { isConnectionEnvKey } from '@nexgile/shared/agent/connection-env-keys'
import { codeOf, detailNumber, detailString, statusOf } from '../../shell/errors'
import { settingsProblem, type SettingsProblem } from '../settings-errors'
import { holdsWords } from '../../shell/find-words'

/** Whose secrets: the organisation's (Secrets page) or one workspace's (its owner's Secrets tab). */
export type SecretScope = { kind: 'org' } | { kind: 'workspace'; workspaceId: string }

export const ORG_SCOPE: SecretScope = { kind: 'org' }

/** Every secret this page adds: given to the workspace's runner as an environment variable. */
export const NEW_SECRET_KIND: SecretKind = 'env'

/** A field's message: an i18n key and its values. */
export interface FieldProblem {
  key: string
  values?: Record<string, string | number>
}

export type SecretField = 'name' | 'value' | 'expires'

/** What the Name field holds for what the person typed: `env` names are upper-cased as they type. */
export function typedSecretName(text: string, kind: SecretKind): string {
  return kind === 'env' ? text.toUpperCase() : text
}

/** The Name field's message, or null. `taken`: the names already in the loaded list (Add only). */
export function secretNameCheck(name: string, kind: SecretKind, taken: readonly string[] = []): FieldProblem | null {
  if (name === '') return { key: 'web.settings.secrets.nameRequired' }
  const pattern = kind === 'env' ? ENV_SECRET_NAME : OTHER_SECRET_NAME
  if (!pattern.test(name)) return { key: kind === 'env' ? 'web.settings.secrets.nameRule' : 'web.settings.secrets.nameRuleOther' }
  // The pattern passed, so PLT-09's own check can only refuse a reserved name
  if (secretNameProblem(name, kind) !== null) return { key: 'web.settings.secrets.reserved' }
  if (taken.includes(name)) return { key: 'web.settings.secrets.nameExists' }
  return null
}

/** Whether the runner ignores a secret of this name because an AI connection sets it (the Name field's warning). */
export function isProviderVariable(name: string, kind: SecretKind): boolean {
  return kind === 'env' && isConnectionEnvKey(name)
}

/** The Value field's message, or null: not empty, at most 64 KiB in UTF-8 bytes. */
export function secretValueCheck(value: string): FieldProblem | null {
  if (value === '') return { key: 'web.settings.secrets.valueRequired' }
  // Count bytes only when the text could pass the limit: one UTF-16 unit is at most 3 bytes in UTF-8
  if (value.length * 3 > SECRET_VALUE_MAX_BYTES) {
    const bytes = utf8Length(value)
    if (bytes > SECRET_VALUE_MAX_BYTES) return { key: 'web.settings.secrets.valueTooLarge', values: { bytes, max: SECRET_VALUE_MAX_BYTES } }
  }
  return null
}

/** A date field's `YYYY-MM-DD` as the start of that day in the person's time zone, or null when it is not a date. */
export function startOfLocalDay(date: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!match) return null
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const at = new Date(year, month - 1, day)
  // `new Date` rolls 2026-02-30 over to March: refuse a day that does not exist
  if (at.getFullYear() !== year || at.getMonth() !== month - 1 || at.getDate() !== day) return null
  return at
}

/** The Expires field's message, or null: empty (no expiry) or a day after today. */
export function secretExpiresCheck(date: string, now: Date): FieldProblem | null {
  if (date === '') return null
  const at = startOfLocalDay(date)
  if (!at) return { key: 'web.settings.secrets.expiresInvalid' }
  if (at.getTime() <= now.getTime()) return { key: 'web.settings.secrets.expiresPast' }
  return null
}

/** What `expiresAt` the request carries for the field: null without a date. */
export function expiresAtOf(date: string): string | null {
  const at = date === '' ? null : startOfLocalDay(date)
  return at ? at.toISOString() : null
}

/** The first day the Expires field accepts (tomorrow, in the person's time zone), for its `min`. */
export function firstExpiryDay(now: Date): string {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  return `${String(next.getFullYear()).padStart(4, '0')}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(next.getDate()).padStart(2, '0')}`
}

/** The table's value column: the last four characters when PLT-09 keeps them (`valueHint`), else dots only. */
export function hintText(valueHint: string | null): string {
  return valueHint ? `••••${valueHint}` : '••••'
}

/** An expired secret no longer reaches workspaces. */
export function isExpired(secret: Pick<SecretMeta, 'expiresAt'>, now: number): boolean {
  if (!secret.expiresAt) return false
  const at = Date.parse(secret.expiresAt)
  return Number.isFinite(at) && at <= now
}

/** The table in a stable order: by name. */
export function sortSecrets(items: readonly SecretMeta[]): SecretMeta[] {
  return [...items].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
}

/** The name filter: part of the name, without case. */
export function secretMatches(secret: Pick<SecretMeta, 'name'>, text: string): boolean {
  return holdsWords(text, secret.name)
}

/** The most secrets the scope may hold, for `limitReached` when the server did not say. */
export function scopeLimit(scope: SecretScope): number {
  return scope.kind === 'org' ? SECRETS_PER_ORG : SECRETS_PER_WORKSPACE
}

/** The words for a refused or failed secrets call, with the field it belongs under when there is one. */
export interface SecretProblem extends SettingsProblem {
  field?: SecretField
  /** The field messages of a 400 `validation_failed`. */
  fieldProblems?: Partial<Record<SecretField, FieldProblem>>
}

/** PLT-09's paths of a `validation_failed` answer, as this dialog's fields. */
const FIELD_OF_PATH: Readonly<Record<string, SecretField>> = {
  'params.name': 'name',
  name: 'name',
  'body.value': 'value',
  value: 'value',
  'body.expiresAt': 'expires',
  expiresAt: 'expires',
}

const SERVER_FIELD_KEYS: Readonly<Record<SecretField, string>> = {
  name: 'web.settings.secrets.nameRefused',
  value: 'web.settings.secrets.valueRefused',
  expires: 'web.settings.secrets.expiresPast',
}

/** The fields a 400 `validation_failed` names, each with its message. */
export function secretFieldProblems(error: unknown): Partial<Record<SecretField, FieldProblem>> {
  if (codeOf(error) !== 'validation_failed') return {}
  const details = (error as { details?: unknown }).details
  if (!Array.isArray(details)) return {}
  const found: Partial<Record<SecretField, FieldProblem>> = {}
  for (const issue of details) {
    const path = issue && typeof issue === 'object' ? (issue as { path?: unknown }).path : undefined
    const field = typeof path === 'string' && Object.hasOwn(FIELD_OF_PATH, path) ? FIELD_OF_PATH[path]! : null
    if (field) found[field] ??= { key: SERVER_FIELD_KEYS[field] }
  }
  return found
}

/** PLT-09's refusals worded; anything else as on every settings page. */
export function secretsProblem(error: unknown, scope: SecretScope): SecretProblem {
  const code = codeOf(error)
  const status = statusOf(error)
  if (code === 'precondition_failed' || status === 412) return { key: 'web.settings.secrets.nameExists', field: 'name' }
  // PLT-09's own refusal (`details.limit` names the secrets limit); one of PLT-11's plan limits (`details.limitKey`)
  // is worded as on every settings page
  if ((code === 'quota_exceeded' || status === 402) && detailString(error, 'limitKey') === undefined) {
    const limit = detailString(error, 'limit')
    const max = detailNumber(error, 'max') ?? (limit === 'secrets_per_workspace' ? SECRETS_PER_WORKSPACE : limit === 'secrets_per_org' ? SECRETS_PER_ORG : scopeLimit(scope))
    return { key: 'web.settings.secrets.limitReached', values: { max } }
  }
  if (scope.kind === 'workspace' && (status === 404 || code === 'not_found')) return { key: 'cloud.workspace.gone', gone: true }
  if (code === 'validation_failed') {
    const fieldProblems = secretFieldProblems(error)
    if (Object.keys(fieldProblems).length > 0) return { key: 'web.settings.secrets.checkFields', fieldProblems }
  }
  return settingsProblem(error)
}

/** A failure nobody expected (a 5xx, an unknown code): the page reports it to the crash reporter. */
export function isUnexpectedProblem(problem: SettingsProblem): boolean {
  return problem.key === 'web.common.unexpected' || problem.key === 'web.common.unexpectedWithId'
}
