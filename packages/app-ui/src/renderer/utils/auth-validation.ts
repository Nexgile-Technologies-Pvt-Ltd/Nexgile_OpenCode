/**
 * Shared authentication validation utilities
 * Used by both CredentialRequest and AuthRequestCard components
 */

import type { AuthRequestType, AuthStatus } from '@nexgile/core/types'
import i18n from 'i18next'

/**
 * Validate basic auth credentials based on whether password is required
 *
 * @param username - The username/API key value
 * @param password - The password value
 * @param passwordRequired - Whether password field is required (defaults to true for backward compatibility)
 * @returns true if credentials are valid, false otherwise
 */
export function validateBasicAuthCredentials(
  username: string,
  password: string,
  passwordRequired: boolean = true
): boolean {
  const hasUsername = username.trim().length > 0
  const hasPassword = password.trim().length > 0

  return passwordRequired
    ? hasUsername && hasPassword  // Both required
    : hasUsername                  // Only username required
}

/**
 * Get the password value to submit based on whether it's required
 * When password is not required, always submit empty string regardless of field content
 *
 * @param password - The password field value
 * @param passwordRequired - Whether password is required
 * @returns The password value to submit (trimmed or empty string)
 */
export function getPasswordValue(
  password: string,
  passwordRequired: boolean = true
): string {
  return passwordRequired ? password.trim() : ''
}

/**
 * Get the password label with optional suffix
 *
 * @param baseLabel - The base label (e.g., "Password")
 * @param passwordRequired - Whether password is required
 * @returns The label with " (optional)" suffix if not required
 */
export function getPasswordLabel(
  baseLabel: string,
  passwordRequired: boolean = true
): string {
  return passwordRequired ? baseLabel : `${baseLabel} (optional)`
}

/**
 * "Enter API key", "Enter bearer token": a label in the middle of a sentence. A word in capitals is an abbreviation and
 * stays as it is, unless the whole label is in capitals. So does the name of a header, "X-Api-Key".
 */
export function getFieldPlaceholder(label: string): string {
  const shouted = label === label.toUpperCase() && !label.includes('-')
  return i18n.t('credentialRequest.enter2', { toLowerCase: shouted ? label.toLowerCase() : label.replace(/(?<![\w-])[A-Z][a-z]+(?![\w-])/g, word => word.toLowerCase()) })
}

/**
 * Get the password placeholder text
 *
 * @param baseLabel - The base label (e.g., "Password")
 * @param passwordRequired - Whether password is required
 * @returns Appropriate placeholder text
 */
export function getPasswordPlaceholder(
  baseLabel: string,
  passwordRequired: boolean = true
): string {
  return passwordRequired
    ? getFieldPlaceholder(baseLabel)
    : i18n.t('credentialRequest.optionalLeaveBlank')
}

/**
 * The words for a finished request. A key that was entered is only stored, nobody has asked the service yet: it is
 * "saved", and the source's test says whether it is connected. A sign-in that came back is connected.
 */
export function authOutcomeTitleKey(status: AuthStatus | undefined, type: AuthRequestType | undefined) {
  if (status === 'completed') return type === 'credential' ? 'chat.authCard.saved' : 'chat.authCard.connected'
  return status === 'cancelled' ? 'chat.authCard.cancelled' : 'chat.authCard.failed'
}
