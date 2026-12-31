import { Cache } from './cache'

export interface Settings {
  currency: string
  /** Null: the tenant has no limit. */
  creditLimit: number | null
}

const cache = new Cache<Settings>(60_000)

export function settingsOf(tenant: string, read: (tenant: string) => Promise<Settings>): Promise<Settings> {
  return cache.get(tenant, 'settings', () => read(tenant))
}

/** Whether an order of this size may go out on credit. A limit of 0 means that nothing may. */
export async function mayOrder(tenant: string, open: number, order: number, read: (tenant: string) => Promise<Settings>): Promise<boolean> {
  const { creditLimit } = await settingsOf(tenant, read)
  if (creditLimit === null) return true
  return open + order <= creditLimit
}
