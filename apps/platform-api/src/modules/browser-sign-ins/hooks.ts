/** SHW-9 (#2347): a person leaves the organisation: a sign-in that was their own, and not one of a test account, ends for everybody. */
import { registerOnUserDisabled } from '../identity/hooks.ts'
import { registerOnMemberLeaving } from '../orgs/hooks.ts'
import type { BrowserSignIns } from './service.ts'

export function registerBrowserSignInHooks(signIns: BrowserSignIns): () => void {
  const removers = [
    // while the row still says whose it was
    registerOnMemberLeaving('browser_sign_ins', async (tx, { userId }) => {
      await signIns.personLeaves(tx, userId)
      return null
    }),
    registerOnUserDisabled('browser_sign_ins', async (_tx, event) => async () => signIns.personDisabled(event.userId)),
  ]
  return () => {
    for (const remove of removers) remove()
  }
}
