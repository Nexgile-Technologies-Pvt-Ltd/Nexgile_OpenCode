/** What a connected Runtime does in a test database for this page (DAT-4). */
import type { StudioTablesAsk, StudioTablesWork } from '@nexgile/platform-client'
import type { StudioClient } from '../../home-store'
import { OrderStore, type OrderSnapshot, type OrderStoreOptions } from '../../runtimes/order-store'

export { isOver } from '../../runtimes/order-store'
export type WorkSnapshot = OrderSnapshot<StudioTablesWork>

export interface WorkStoreDeps extends OrderStoreOptions {
  client: StudioClient
  params: { orgId: string; projectId: string }
}

export class WorkStore extends OrderStore<StudioTablesAsk, StudioTablesWork> {
  constructor({ client, params, ...options }: WorkStoreDeps) {
    super({
      ask: (body, idempotencyKey) => client.call('studio.tables.ask', { params, body }, { idempotencyKey }),
      look: (workId, signal) => client.call('studio.tables.work', { params: { ...params, workId } }, { signal }),
      stop: (workId) => client.call('studio.tables.stop', { params: { ...params, workId } }),
    }, options)
  }
}
