/**
 * One call of the program in the terminal to the platform, with the sign-in of this computer (CLI-2, USE-2). What came of it is said in states, and the token stays here.
 */
import { PlatformApiError } from '@nexgile/platform-client/errors'
import type { CloudThreadsAnswer } from '@nexgile/shared/cloud/threads'
import { CloudNotSignedInError, type NexgileCloudAccount } from './cloud-account'

export async function callCloud({ account, has, offers }: {
  account: Pick<NexgileCloudAccount, 'status' | 'forgetApiToken'>
  /** The sign-in may do this. */
  has(address: string): boolean
  /** The cloud lets our programs do this. Asked only when the sign-in may not. */
  offers(address: string): Promise<boolean>
}, ask: (address: string) => Promise<unknown>): Promise<CloudThreadsAnswer> {
  const { address, signedIn } = account.status()
  if (!address || !signedIn) return { state: 'signed_out', address }
  try {
    if (!has(address)) return { state: (await offers(address)) ? 'sign_in_again' : 'not_offered', address }
    const value = await ask(address).catch((error: unknown) => {
      // the token that this computer holds counts no more: a new one says whether the sign-in does
      if (!(error instanceof PlatformApiError) || error.status !== 401) throw error
      account.forgetApiToken(address)
      return ask(address)
    })
    return { state: 'ok', address, value }
  } catch (error) {
    if (error instanceof CloudNotSignedInError) return { state: 'signed_out', address }
    if (!(error instanceof PlatformApiError) || error.code === 'network' || error.code === 'timeout') return { state: 'unreachable', address }
    const { status, code, message, details, requestId, retryAfterSeconds } = error
    return {
      state: 'refused', address,
      refusal: { status, code, message, ...(details === undefined ? {} : { details }), ...(requestId === undefined ? {} : { requestId }), ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }) },
    }
  }
}
