/** Where the pages of a link from an email (`/invite`, `/guest-invite`, `/setup-step`) and a guest's page send somebody to sign in. */
import type { SignInMethods } from '@nexgile/platform-client'
import { signInStartUrl } from './SignInPage'

/** The sign-in page, with every way in that the site offers, and back to the invitation. */
export const invitationSignInPath = (invitePath: string): string => `/sign-in?returnTo=${encodeURIComponent(invitePath)}`

/**
 * Where "Use another account" leads once the person is signed out: to the sign-in page where the invited address can be
 * typed, else to the account chooser of the only way in.
 */
export function otherAccountUrl(invitePath: string, methods: Pick<SignInMethods, 'email'> | null): string {
  return methods?.email ? invitationSignInPath(invitePath) : signInStartUrl(invitePath, 'select_account')
}
