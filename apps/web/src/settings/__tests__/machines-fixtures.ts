/** A machine, a pool, a key and the list of them, for the tests of the page (MCH-9, MCH-10). */
import type { Machine, MachineKeyInfo, MachineList, MachinePool } from '@nexgile/platform-client'

export const NOW = Date.parse('2026-12-31T10:00:00.000Z')
export const id = (n: number) => `0198a000-0000-7000-8000-${String(n).padStart(12, '0')}`

export const machine = (over: Partial<Machine> = {}): Machine => ({
  id: id(1), name: 'build-01', system: 'linux', systemVersion: 'Debian GNU/Linux 13', state: 'works', isReady: true, awaySince: null, lastSeenAt: '2026-12-31T09:59:50.000Z',
  facts: { architecture: 'x64', processors: 32, memoryMiB: 128_600, diskGiB: 2_048, graphicsCards: [] },
  labels: ['data-centre'], load: { processors: 62, memory: 41, disk: 30, diskFreeGiB: 1_400 }, isolation: 'container', trustedOnly: false, version: '1.8.0',
  update: { state: 'current', version: null, at: null, problem: null }, notice: null, workspaces: 4, running: 2,
  pairedBy: { userId: id(90), displayName: 'Olivia Owner' }, pairedAt: '2026-12-01T09:00:00.000Z', pausedAt: null, emptiedAt: null, emptiesAt: null, poolId: null, ...over,
})
export const pool = (over: Partial<MachinePool> = {}): MachinePool => ({
  id: id(70), name: 'Data centre', usedBy: 'asked', onlyHere: false, whenFull: 'wait', repositories: [], people: [], machines: 3, waiting: 0, version: 1, ...over,
})
export const GPU = { name: 'RTX 6000', memoryMiB: 49_152 }
export const withCards = (cards: Array<typeof GPU & { problem?: string | null }>, over: Partial<Machine> = {}): Machine => machine({ facts: { ...machine().facts!, graphicsCards: cards }, ...over })
export const key = (over: Partial<MachineKeyInfo> = {}): MachineKeyInfo => ({
  id: id(50), machineId: null, madeBy: { userId: id(90), displayName: 'Olivia Owner' }, createdAt: '2026-12-31T09:58:00.000Z', expiresAt: '2026-12-31T10:58:00.000Z', ...over,
})
export const list = (over: Partial<MachineList> = {}): MachineList => ({ items: [machine()], pools: [], keys: [], pairings: [], newestVersion: '1.8.0', ...over })
