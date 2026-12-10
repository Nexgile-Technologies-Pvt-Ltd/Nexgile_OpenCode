/**
 * A call the cloud's gateway refused because an operator turned the feature off (OPS-16's kill switches; PLT-08
 * answers the request with `FEATURE_DISABLED`, for example `cloud.tasks.start` on `sessions:sendMessage`). WEB-05
 * step 3: the composer shows `web.flags.disabled` and keeps what the person typed; it is not a connection error.
 * The desktop's own server never answers it.
 */
export const FEATURE_DISABLED_CODE = 'FEATURE_DISABLED'

/** The toast's text key. */
export const FEATURE_DISABLED_KEY = 'web.flags.disabled'

export function isFeatureDisabled(error: unknown): boolean {
  return !!error && typeof error === 'object' && (error as { code?: unknown }).code === FEATURE_DISABLED_CODE
}

/**
 * A change a workspace viewer's screens still sent, which RUN-10's guard refused (`FORBIDDEN_ROLE`, WEB-05 step 5).
 * The web host already shows `cloud.workspace.viewOnlyRefused` for every such call, so a composer shows nothing of its
 * own (no second toast, no error turn) and keeps what the person typed. The desktop's own server never answers it.
 */
export const FORBIDDEN_ROLE_CODE = 'FORBIDDEN_ROLE'

export function isForbiddenRole(error: unknown): boolean {
  return !!error && typeof error === 'object' && (error as { code?: unknown }).code === FORBIDDEN_ROLE_CODE
}
