/** Where somebody signs in with another account. Loaded with the press (`OtherAccount.tsx`): the page that everybody loads first has no room for the ways to sign in, nor for the names of their files twice. */
import { loadSignInMethods } from '../pages/email-sign-in'
import { otherAccountUrl } from '../pages/invitation-link'
import { platform } from './platform'

export const urlForOtherAccount = async (returnTo: Parameters<typeof otherAccountUrl>[0]): Promise<string> => otherAccountUrl(returnTo, await loadSignInMethods(platform))
