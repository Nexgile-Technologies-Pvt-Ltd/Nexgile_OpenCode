/**
 * The threads of the cloud for the program in the terminal (CLI-2): its calls go to the API for threads with the sign-in of this computer. Only the
 * routes of `CLOUD_THREAD_ROUTES`, and the token stays here. Rights, limits and switches are the platform's: here nothing is decided.
 */
import type { PlatformClient } from '@nexgile/platform-client'
import { PlatformApiError } from '@nexgile/platform-client/errors'
import { CLOUD_THREAD_ROUTES, type CloudThreadsAnswer } from '@nexgile/shared/cloud/threads'
import { z } from 'zod'
import { CloudNotSignedInError, type NexgileCloudAccount } from './cloud-account'

/** A patch of 8 MB comes over a slow line too, and a call that waits for a change gets its answer after 50 seconds. */
const TIMEOUT_MS = 80_000

/** One that the API does not have any more does not compile. */
const ROUTES = CLOUD_THREAD_ROUTES satisfies ReadonlyArray<keyof PlatformClient['routes']>

const Call = z.strictObject({
  route: z.enum(ROUTES),
  params: z.record(z.string().max(50), z.string().max(300)).optional(),
  query: z.record(z.string().max(50), z.unknown()).optional(),
  body: z.unknown().optional(),
  key: z.string().max(255).optional(),
})

type Account = Pick<NexgileCloudAccount, 'status' | 'getThreadsToken' | 'hasThreads' | 'offersThreads' | 'forgetApiToken'>

export interface CloudThreadsOptions {
  account: Account
  clientName: string
  fetch?: typeof fetch
}

export class CloudThreads {
  constructor(private readonly o: CloudThreadsOptions) {}

  async call(input: unknown): Promise<CloudThreadsAnswer> {
    const { route, params, query, body, key } = Call.parse(input)
    const { address, signedIn } = this.o.account.status()
    if (!address || !signedIn) return { state: 'signed_out', address }
    try {
      if (!this.o.account.hasThreads(address)) return { state: (await this.o.account.offersThreads(address)) ? 'sign_in_again' : 'not_offered', address }
      const client = await this.client(address)
      const ask = () => client.call(route as 'threads.start', { ...(params === undefined ? {} : { params }), ...(query === undefined ? {} : { query }), ...(body === undefined ? {} : { body }) } as never, key === undefined ? {} : { idempotencyKey: key }) as Promise<unknown>
      const value = await ask().catch((error: unknown) => {
        // the token that this computer holds counts no more: a new one says whether the sign-in does
        if (!(error instanceof PlatformApiError) || error.status !== 401) throw error
        this.o.account.forgetApiToken(address)
        return ask()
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

  private async client(address: string): Promise<PlatformClient> {
    const { createPlatformClient } = await import('@nexgile/platform-client')
    return createPlatformClient({
      baseUrl: address.replace(/\/+$/, ''), auth: { type: 'token', token: () => this.o.account.getThreadsToken(address) }, clientName: this.o.clientName, timeoutMs: TIMEOUT_MS,
      ...(this.o.fetch ? { fetch: this.o.fetch } : {}),
    })
  }
}
