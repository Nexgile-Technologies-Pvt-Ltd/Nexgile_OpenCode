/**
 * For whom work is done, for everything below it that waits in a line for something of which there is little, such as a connection to the database. Each of them has its turns, however much one
 * of them has to do (docs/agents/engine.md#many-runs-at-once). A run says it once, at its beginning. Work that says nothing is done for the program itself.
 */
import { AsyncLocalStorage } from 'node:async_hooks'

const whom = new AsyncLocalStorage<string>()

export const workFor = <T>(name: string, work: () => T): T => whom.run(name, work)
export const forWhom = (): string => whom.getStore() ?? ''
