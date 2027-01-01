/** The parts of the messages on phones and computers (EVR-1) that a process has: http/deps.ts makes them, main.ts gives the sender what it calls. */
import { createJobQueue, type Db, type JobQueue } from '@nexgile/db'
import type { Authorizer } from '../../authz/authorize.ts'
import type { PlatformConfig } from '../../config.ts'
import type { FlagService } from '../../flags/flags.ts'
import { speaksFor } from '../../languages/index.ts'
import type { AddressLists } from '../../modules/address-lists/address-lists.ts'
import type { KeyProvider } from '../../modules/keys/provider.ts'
import type { RunnerCalls } from '../../modules/runners/call-runner.ts'
import type { Logger } from '../../observability/logger.ts'
import type { MetricsRegistry } from '../../observability/metrics.ts'
import { PushKeys } from './keys.ts'
import { createPushMetrics, type PushMetrics } from './metrics.ts'
import { PUSH_FLAG, PushQueue } from './queue.ts'
import { PushSender } from './sender.ts'
import { tellThread, threadNow } from './threads.ts'
import { pushTransport } from './transport.ts'
import { VapidTokens } from './web-push.ts'

export interface PushServices {
  keys: PushKeys
  queue: PushQueue
  jobs: Pick<JobQueue, 'enqueue'>
  metrics: PushMetrics
  isOn(orgId: string, userId?: string): boolean
  sender(calls: Pick<RunnerCalls, 'callRunner'>): PushSender
}

export function createPushServices(o: { config: PlatformConfig; db: Db; keys: KeyProvider; authorizer: Authorizer; flags: FlagService; addressLists: Pick<AddressLists, 'holdsPeople'>; logger: Logger; registry: MetricsRegistry; now: () => number }): PushServices {
  const keys = new PushKeys(o.db, o.keys, o.now)
  const jobs = createJobQueue(o.db)
  const metrics = createPushMetrics(o.registry)
  const isOn = (orgId: string, userId?: string) => o.flags.isEnabled(PUSH_FLAG, { orgId, ...(userId ? { userId } : {}) })
  // whom a push service writes to when something is wrong with what we send: it takes an https address or an email address
  const contact = o.config.publicUrl.startsWith('https://') ? o.config.publicUrl : 'mailto:push@nexgile.test'
  const tokens = new VapidTokens(contact, o.now)
  const transport = pushTransport({ testOrigin: o.config.notifications.pushTestOrigin, now: o.now })
  let sender: PushSender | null = null
  return {
    keys,
    queue: new PushQueue({ jobs, isOn, now: o.now }),
    jobs,
    metrics,
    isOn,
    sender: (calls) =>
      (sender ??= new PushSender({
        db: o.db, jobs, keys, tokens, transport, authorizer: o.authorizer, isOn, isHeld: (orgId) => o.addressLists.holdsPeople(orgId), publicUrl: o.config.publicUrl, log: o.logger, metrics, now: o.now,
        speaks: speaksFor(o.flags),
        threadNow: (t) => threadNow(calls, t),
        tellThread: (t, a) => tellThread(calls, t, a),
      })),
  }
}
