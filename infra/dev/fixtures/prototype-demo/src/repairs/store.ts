import type { Status } from './statuses.ts'

export interface Repair {
  id: number
  code: string
  customerId: number
  bike: string
  what: string
  status: Status
  movedBy: string | null
}

const repairs: Repair[] = []

export const allRepairs = () => repairs
export const repairByCode = (code: string) => repairs.find((r) => r.code === code) ?? null

export function addRepair(customerId: number, bike: string, what: string): Repair {
  const repair: Repair = { id: repairs.length + 1, code: crypto.randomUUID(), customerId, bike, what, status: 'Waiting', movedBy: null }
  repairs.push(repair)
  return repair
}
