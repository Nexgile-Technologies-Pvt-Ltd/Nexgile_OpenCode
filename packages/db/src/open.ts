import { AsyncLocalStorage } from 'node:async_hooks'

const OPEN = new AsyncLocalStorage<{ name: string; isOver: boolean }>()

/** Runs `fn` as the work of a transaction, so that `openTransaction` finds it. */
export async function inTransaction<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const here = { name, isOver: false }
  try {
    return await OPEN.run(here, fn)
  } finally {
    // what the work left running does not hold the connection any more
    here.isOver = true
  }
}

/**
 * The name of the transaction in which the code runs that asks, or null. Such code holds one of the connections that all organisations
 * share. Whoever lets it wait for something else than the database asks here first.
 */
export function openTransaction(): string | null {
  const here = OPEN.getStore()
  return here && !here.isOver ? here.name : null
}
