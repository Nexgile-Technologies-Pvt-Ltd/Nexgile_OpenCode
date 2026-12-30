export interface Kept {
  id: string
}

/** The records of one kind. A service keeps them in PostgreSQL (postgres-table.ts), a test in memory. */
export interface Table<T extends Kept> {
  get(id: string): Promise<T | null>
  /** Every record that has these values, the oldest first. */
  all(having?: Partial<T>): Promise<T[]>
  put(record: T): Promise<void>
  /** Writes a new record; false when there is one with this id already. */
  add(record: T): Promise<boolean>
  /** Changes one record while nobody else can. When `how` throws, nothing is changed. */
  change(id: string, how: (record: T) => T): Promise<T | null>
  /** Takes a record out and returns it. Of two who ask at the same time, one gets it. */
  remove(id: string): Promise<T | null>
}

export function memoryTable<T extends Kept>(records: readonly T[] = []): Table<T> {
  const kept = new Map(records.map(r => [r.id, structuredClone(r)]))
  const copy = (record: T | undefined): T | null => (record ? structuredClone(record) : null)
  return {
    get: async id => copy(kept.get(id)),
    all: async (having = {}) => [...kept.values()]
      .filter(r => Object.entries(having).every(([key, value]) => r[key as keyof T] === value))
      .map(r => structuredClone(r)),
    put: async record => { kept.set(record.id, structuredClone(record)) },
    add: async record => {
      if (kept.has(record.id)) return false
      kept.set(record.id, structuredClone(record))
      return true
    },
    change: async (id, how) => {
      const record = copy(kept.get(id))
      if (!record) return null
      const changed = how(record)
      kept.set(id, structuredClone(changed))
      return changed
    },
    remove: async id => {
      const record = copy(kept.get(id))
      kept.delete(id)
      return record
    },
  }
}
