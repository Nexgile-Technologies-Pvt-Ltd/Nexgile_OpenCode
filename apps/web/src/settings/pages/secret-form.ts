/**
 * The Add secret and Replace value dialog's state and its calls (WEB-07 step 6), apart from its components, so
 * `secret-dialog.test.ts` checks them without a browser.
 *
 * - The value lives only in this state. `reset` (after a save, and when the dialog closes) empties it; a failed save
 *   keeps it, so the person can retry.
 * - Replace asks first (`confirm`) and sends nothing until the person confirms.
 * - Add sends its `PUT` with `If-None-Match: *` (`ifNoneMatch: '*'`), so PLT-09 only creates: a name that exists
 *   answers 412 and changes nothing. Replace sends it without, and the last write wins.
 * - The value goes only into the `PUT` body. An unexpected failure is reported with codes only
 *   (`reportSettingsProblem`), never the error or the request.
 */
import type { PlatformClient, SecretKind, SecretMeta } from '@nexgile/platform-client'
import {
  expiresAtOf,
  isProviderVariable,
  isUnexpectedProblem,
  secretExpiresCheck,
  secretNameCheck,
  secretsProblem,
  secretValueCheck,
  type FieldProblem,
  type SecretField,
  type SecretProblem,
  type SecretScope,
  typedSecretName,
} from './secret-rules'

export type SecretFormMode = 'add' | 'replace'

export interface SecretFormState {
  name: string
  value: string
  /** The value field is a `textarea` (PEM keys). */
  multiline: boolean
  /** Organisation scope: given to every workspace's runner too. */
  share: boolean
  /** MCH-3: a build of an environment may use it. Shown only where `cloud.environments` is on. */
  forBuilds: boolean
  /** `YYYY-MM-DD`, or empty for no expiry. */
  expires: string
  /** Fields the person has left once: "required" messages show from then on (every field after Save). */
  touched: Readonly<Record<SecretField, boolean>>
  /** `confirm`: Replace asks before sending. */
  step: 'edit' | 'confirm' | 'saving'
  /** The last failed save's words. */
  problem: SecretProblem | null
}

export type SecretFormAction =
  | { type: 'name'; text: string; kind: SecretKind }
  | { type: 'value'; value: string }
  | { type: 'multiline'; on: boolean }
  | { type: 'share'; on: boolean }
  | { type: 'forBuilds'; on: boolean }
  | { type: 'expires'; date: string }
  | { type: 'touch'; field: SecretField | 'all' }
  | { type: 'confirm' }
  | { type: 'back' }
  | { type: 'saving' }
  | { type: 'failed'; problem: SecretProblem }
  | { type: 'reset' }

const UNTOUCHED: Record<SecretField, boolean> = { name: false, value: false, expires: false }

/** A new dialog: empty for Add; for Replace, the row's name, what it is given to and its expiry day. */
export function initialSecretForm(replacing?: Pick<SecretMeta, 'name' | 'shareWithWorkspaces' | 'forBuilds' | 'expiresAt'> | null): SecretFormState {
  return {
    name: replacing?.name ?? '',
    value: '',
    multiline: false,
    share: replacing?.shareWithWorkspaces ?? false,
    forBuilds: replacing?.forBuilds ?? false,
    expires: replacing?.expiresAt ? localDay(replacing.expiresAt) : '',
    touched: UNTOUCHED,
    step: 'edit',
    problem: null,
  }
}

/** `YYYY-MM-DD` of an ISO time in the person's time zone. */
function localDay(iso: string): string {
  const at = new Date(iso)
  if (!Number.isFinite(at.getTime())) return ''
  return `${String(at.getFullYear()).padStart(4, '0')}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`
}

/** The server's word on a field is dropped once the person changes that field. */
function withoutFieldProblem(problem: SecretProblem | null, field: SecretField): SecretProblem | null {
  if (!problem) return null
  if (problem.field === field) return null
  if (problem.fieldProblems?.[field]) {
    const { [field]: _dropped, ...rest } = problem.fieldProblems
    return Object.keys(rest).length > 0 ? { ...problem, fieldProblems: rest } : null
  }
  return problem
}

export function secretFormReducer(state: SecretFormState, action: SecretFormAction): SecretFormState {
  switch (action.type) {
    case 'name':
      return { ...state, name: typedSecretName(action.text, action.kind), problem: withoutFieldProblem(state.problem, 'name'), step: 'edit' }
    case 'value':
      return { ...state, value: action.value, problem: withoutFieldProblem(state.problem, 'value'), step: 'edit' }
    case 'multiline':
      return { ...state, multiline: action.on }
    case 'share':
      return { ...state, share: action.on, step: 'edit' }
    case 'forBuilds':
      return { ...state, forBuilds: action.on, step: 'edit' }
    case 'expires':
      return { ...state, expires: action.date, problem: withoutFieldProblem(state.problem, 'expires'), step: 'edit' }
    case 'touch':
      return { ...state, touched: action.field === 'all' ? { name: true, value: true, expires: true } : { ...state.touched, [action.field]: true } }
    case 'confirm':
      return { ...state, step: 'confirm', problem: null }
    case 'back':
      return { ...state, step: 'edit' }
    case 'saving':
      return { ...state, step: 'saving', problem: null }
    case 'failed':
      return { ...state, step: 'edit', problem: action.problem }
    case 'reset':
      return initialSecretForm()
  }
}

export interface SecretFormContext {
  mode: SecretFormMode
  kind: SecretKind
  /** Names in the loaded list (Add refuses them before sending). */
  taken: readonly string[]
  now: Date
}

export interface SecretFormChecks {
  name: FieldProblem | null
  value: FieldProblem | null
  expires: FieldProblem | null
  /** The name is one an AI connection sets: the runner will ignore the secret. */
  providerWarning: boolean
  /** Every check passes: Save can send. */
  valid: boolean
}

/**
 * The fields' messages. A rule a non-empty field breaks shows at once; "required" only once the person left the field
 * or pressed Save. The server's own word (412, `validation_failed`) shows under its field until that field changes.
 */
export function secretFormChecks(state: SecretFormState, ctx: SecretFormContext): SecretFormChecks {
  const nameRule = ctx.mode === 'add' ? secretNameCheck(state.name, ctx.kind, ctx.taken) : null
  const valueRule = secretValueCheck(state.value)
  const expiresRule = secretExpiresCheck(state.expires, ctx.now)
  const shown = (rule: FieldProblem | null, field: SecretField, empty: boolean): FieldProblem | null => {
    const server = state.problem?.field === field ? { key: state.problem.key, values: state.problem.values } : state.problem?.fieldProblems?.[field]
    if (server) return server
    if (!rule) return null
    return empty && !state.touched[field] ? null : rule
  }
  return {
    name: shown(nameRule, 'name', state.name === ''),
    value: shown(valueRule, 'value', state.value === ''),
    expires: shown(expiresRule, 'expires', state.expires === ''),
    providerWarning: isProviderVariable(state.name, ctx.kind),
    valid: nameRule === null && valueRule === null && expiresRule === null,
  }
}

/**
 * What Save (or Enter) does: show every field's problem when one fails, ask first on Replace, else send. In the
 * confirmation the second press sends.
 */
export function submitIntent(state: SecretFormState, checks: Pick<SecretFormChecks, 'valid'>, mode: SecretFormMode): 'show-problems' | 'confirm' | 'save' | 'wait' {
  if (state.step === 'saving') return 'wait'
  if (state.step === 'confirm') return 'save'
  if (!checks.valid) return 'show-problems'
  return mode === 'replace' ? 'confirm' : 'save'
}

export interface SaveSecretInput {
  scope: SecretScope
  mode: SecretFormMode
  name: string
  kind: SecretKind
  value: string
  share: boolean
  /** Undefined where it is not asked: the platform then keeps what the secret has. */
  forBuilds?: boolean
  expires: string
}

export interface SecretCallDeps {
  client: Pick<PlatformClient, 'call'>
  orgId: string
  /** An unexpected failure (codes only; see `reportSettingsProblem`). */
  report(error: unknown): void
}

export type SaveSecretOutcome = { ok: true; secret: SecretMeta } | { ok: false; problem: SecretProblem }

/** The `PUT` of the dialog: create only (Add) or create or replace (Replace). */
export async function saveSecret(deps: SecretCallDeps, input: SaveSecretInput): Promise<SaveSecretOutcome> {
  const body = {
    value: input.value,
    kind: input.kind,
    ...(input.scope.kind === 'org' ? { shareWithWorkspaces: input.share } : {}),
    ...(input.scope.kind === 'org' && input.forBuilds !== undefined ? { forBuilds: input.forBuilds } : {}),
    // Add sends an expiry only when one is chosen; Replace always says, so clearing the field removes it
    ...(input.mode === 'replace' || input.expires !== '' ? { expiresAt: expiresAtOf(input.expires) } : {}),
  }
  const opts = input.mode === 'add' ? { ifNoneMatch: '*' as const } : undefined
  try {
    const answer = input.scope.kind === 'org'
      ? await deps.client.call('secrets.org.put', { params: { orgId: deps.orgId, name: input.name }, body }, opts)
      : await deps.client.call('secrets.workspace.put', { params: { orgId: deps.orgId, workspaceId: input.scope.workspaceId, name: input.name }, body }, opts)
    return { ok: true, secret: answer.secret }
  } catch (error) {
    return { ok: false, problem: describeFailure(deps, error, input.scope) }
  }
}

/** `DELETE …/secrets/:name`. */
export async function deleteSecret(deps: SecretCallDeps, scope: SecretScope, name: string): Promise<{ ok: true } | { ok: false; problem: SecretProblem }> {
  try {
    if (scope.kind === 'org') await deps.client.call('secrets.org.delete', { params: { orgId: deps.orgId, name } })
    else await deps.client.call('secrets.workspace.delete', { params: { orgId: deps.orgId, workspaceId: scope.workspaceId, name } })
    return { ok: true }
  } catch (error) {
    return { ok: false, problem: describeFailure(deps, error, scope) }
  }
}

/** The scope's secrets, by name. */
export async function listSecrets(client: Pick<PlatformClient, 'call'>, orgId: string, scope: SecretScope): Promise<SecretMeta[]> {
  const answer = scope.kind === 'org'
    ? await client.call('secrets.org.list', { params: { orgId } })
    : await client.call('secrets.workspace.list', { params: { orgId, workspaceId: scope.workspaceId } })
  return [...answer.items]
}

function describeFailure(deps: SecretCallDeps, error: unknown, scope: SecretScope): SecretProblem {
  const problem = secretsProblem(error, scope)
  if (isUnexpectedProblem(problem)) deps.report(error)
  return problem
}
