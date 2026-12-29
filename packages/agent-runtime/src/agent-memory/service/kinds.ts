/** The memory services that this Runtime can talk to. A new one: a class of its own for `MemoryService`, a line here, and a made-up service that passes `__tests__/both.integration.ts`. */
import type { Fetch } from '../../http/index.ts'
import { mem0 } from './mem0.ts'
import type { MemoryService } from './service.ts'

export interface MemoryServiceKind {
  title: string
  /** Its public address. An installation of its own can have another one. */
  address: string
  /** Where people find its key. */
  keyAt: string
  open(options: { address: string; key(): Promise<string>; fetch: Fetch }): MemoryService
}

export const MEMORY_SERVICES = {
  mem0: { title: 'Mem0', address: 'https://api.mem0.ai', keyAt: 'https://app.mem0.ai/dashboard/api-keys', open: mem0 },
} as const satisfies Record<string, MemoryServiceKind>
export type MemoryServiceName = keyof typeof MEMORY_SERVICES
export const MEMORY_SERVICE_NAMES = Object.keys(MEMORY_SERVICES) as [MemoryServiceName, ...MemoryServiceName[]]

export const memoryServiceKind = (name: string): MemoryServiceKind | null => (Object.hasOwn(MEMORY_SERVICES, name) ? MEMORY_SERVICES[name as MemoryServiceName] : null)
