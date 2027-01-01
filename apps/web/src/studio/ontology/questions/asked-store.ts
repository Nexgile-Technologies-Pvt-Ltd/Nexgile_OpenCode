/**
 * The tables that agents may ask and the numbers with one meaning (DAT-4, docs/agents/questions.md), for the page that shows them as groups.
 * They come in one answer, so a column is found while the person types.
 */
import type { StudioAsked, StudioAskedNumber, StudioAskedTable, StudioMapState } from '@nexgile/platform-client'
import type { StudioClient } from '../../home-store'
import type { MapKey } from '../map-entry'

export interface AskedSnapshot {
  asked: StudioAsked | null
  error: unknown
  reading: boolean
}

export class AskedStore {
  private snapshot: AskedSnapshot = { asked: null, error: null, reading: false }
  private readonly listeners = new Set<() => void>()
  private turn = 0

  constructor(private readonly client: StudioClient, private readonly params: { orgId: string; projectId: string }) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  readonly getSnapshot = (): AskedSnapshot => this.snapshot

  /** What is shown stays until the newer answer is there, and also when it does not come. */
  async read(): Promise<void> {
    const turn = ++this.turn
    this.set({ ...this.snapshot, reading: true })
    try {
      const asked = await this.client.call('studio.tables.asked', { params: this.params })
      if (turn === this.turn) this.set({ asked, error: null, reading: false })
    } catch (error) {
      if (turn === this.turn) this.set({ ...this.snapshot, error, reading: false })
    }
  }

  private set(next: AskedSnapshot): void {
    this.snapshot = next
    for (const listener of [...this.listeners]) listener()
  }
}

// --- Finding --------------------------------------------------------------------------------------------------------------------------------

export interface FoundTable {
  table: StudioAskedTable
  /** The columns that have the words, when the table itself does not. */
  columns: StudioAskedTable['columns']
}
export interface FoundAsked {
  tables: FoundTable[]
  numbers: StudioAskedNumber[]
}

const small = (text: string): string => text.normalize('NFC').toLowerCase()
const textOf = (...parts: (string | null)[]): string => small(parts.filter((part) => part !== null).join('\n'))

/** Makes the search over what is there. The texts are made once, so that a letter costs little also with 5,000 columns. */
export function searchIn({ tables, numbers }: Pick<StudioAsked, 'tables' | 'numbers'>): (words: string) => FoundAsked {
  const everything: FoundAsked = { tables: tables.map((table) => ({ table, columns: [] })), numbers }
  const ofTables = tables.map((table) => ({ table, text: textOf(table.title, table.id, table.table, ...table.also), columns: table.columns.map((column) => ({ column, text: textOf(column.title, column.name, column.column) })) }))
  const ofNumbers = numbers.map((number) => ({ number, text: textOf(number.title, number.id, ...number.also) }))
  return (words) => {
    const wanted = small(words).trim()
    if (wanted === '') return everything
    return {
      tables: ofTables.flatMap(({ table, text, columns }) => {
        if (text.includes(wanted)) return [{ table, columns: [] }]
        const found = columns.filter((one) => one.text.includes(wanted)).map(({ column }) => column)
        return found.length > 0 ? [{ table, columns: found }] : []
      }),
      numbers: ofNumbers.filter(({ text }) => text.includes(wanted)).map(({ number }) => number),
    }
  }
}

// --- What waits -----------------------------------------------------------------------------------------------------------------------------

export const isWaiting = ({ state }: { state: StudioMapState }): boolean => state === 'draft' || state === 'tested' || state === 'outdated'
const keysOf = ({ tables, numbers }: StudioAsked) => [...tables.map((one) => ({ key: { kind: 'object', id: one.id } as const, one })), ...numbers.map((one) => ({ key: { kind: 'number', id: one.id } as const, one }))]
export const waitingIn = (asked: StudioAsked): MapKey[] => keysOf(asked).filter(({ one }) => isWaiting(one)).map(({ key }) => key)

/** Where the person goes on after a decision: the next one in the order of the page that waits, or the first one again. */
export function nextAsked(asked: StudioAsked, from: MapKey): MapKey | null {
  const all = keysOf(asked)
  const at = all.findIndex(({ key }) => key.kind === from.kind && key.id === from.id)
  return [...all.slice(at + 1), ...all.slice(0, Math.max(at, 0))].find(({ one }) => isWaiting(one))?.key ?? null
}
