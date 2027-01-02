/**
 * The threads of the cloud for the program in the terminal (CLI-2): its calls go to the API for threads with the sign-in of this computer. Only the
 * routes of `CLOUD_THREAD_ROUTES`, and the token stays here. Rights, limits and switches are the platform's: here nothing is decided.
 */
import type { PlatformClient } from '@nexgile/platform-client'
import { CLOUD_THREAD_ROUTES, type CloudThreadsAnswer } from '@nexgile/shared/cloud/threads'
import { z } from 'zod'
import type { NexgileCloudAccount } from './cloud-account'
import { callCloud } from './cloud-call'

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
    const { account } = this.o
    return callCloud({ account, has: (address) => account.hasThreads(address), offers: (address) => account.offersThreads(address) }, async (address) =>
      (await this.client(address)).call(route as 'threads.start', { ...(params === undefined ? {} : { params }), ...(query === undefined ? {} : { query }), ...(body === undefined ? {} : { body }) } as never, key === undefined ? {} : { idempotencyKey: key }) as Promise<unknown>)
  }

  private async client(address: string): Promise<PlatformClient> {
    const { createPlatformClient } = await import('@nexgile/platform-client')
    return createPlatformClient({
      baseUrl: address.replace(/\/+$/, ''), auth: { type: 'token', token: () => this.o.account.getThreadsToken(address) }, clientName: this.o.clientName, timeoutMs: TIMEOUT_MS,
      ...(this.o.fetch ? { fetch: this.o.fetch } : {}),
    })
  }
}
